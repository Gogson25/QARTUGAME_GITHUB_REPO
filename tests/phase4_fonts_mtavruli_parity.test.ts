import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { GameFontAsset, TranslationEntry, UserFontItem } from '../src/shared/types.ts';
import { inspectFontBinary } from '../src/shared/parsers/fontInspector.ts';
import { analyzeEngineFontFaceLinks, buildPakParityReport } from '../src/shared/pakParity.ts';
import {
  applyBulkFontIntegration,
  diagnoseFontRendering,
  inferUserFontStyleSignature,
  selectStyleMatchedUserFont,
} from '../src/shared/localizationDiagnostics.ts';
import { diagnoseFontInventory } from '../src/shared/fontDiagnostics.ts';
import { QartuDatabase } from '../electron/services/database.ts';
import {
  inspectUserFontsForProjectTexts,
  makeFontAssetId,
  rebuildAssignedFontsForBuild,
} from '../electron/services/fontService.ts';
import { safeRemoveTempDir } from './helpers/cleanup.ts';

function encodeNameString(str: string): Buffer {
  const buf = Buffer.alloc(str.length * 2);
  for (let i = 0; i < str.length; i += 1) {
    buf.writeUInt16BE(str.charCodeAt(i), i * 2);
  }
  return buf;
}

function buildSyntheticTtf(options: {
  familyName: string;
  subfamilyName?: string;
  weightClass?: number;
  isItalic?: boolean;
  includeMkhedruli?: boolean;
  includeAsomtavruli?: boolean;
  includeMtavruli?: boolean;
  includeNuskhuri?: boolean;
  excludeMtavruliCodePoints?: number[];
  extraCodePoints?: number[];
}): Buffer {
  const family = options.familyName;
  const sub = options.subfamilyName ?? 'Regular';
  const weightClass = options.weightClass ?? 400;
  const isItalic = Boolean(options.isItalic);
  const upem = 1000;
  const exclude = new Set(options.excludeMtavruliCodePoints ?? []);

  const codepoints: number[] = [0x0020, 0x0041, 0x0042, 0x0061, 0x0062, ...(options.extraCodePoints ?? [])];
  if (options.includeMkhedruli !== false) {
    for (let cp = 0x10d0; cp <= 0x10f0; cp += 1) codepoints.push(cp);
  }
  if (options.includeAsomtavruli) {
    for (let cp = 0x10a0; cp <= 0x10c5; cp += 1) codepoints.push(cp);
  }
  if (options.includeMtavruli) {
    for (let cp = 0x1c90; cp <= 0x1cba; cp += 1) {
      if (!exclude.has(cp)) codepoints.push(cp);
    }
    for (let cp = 0x1cbd; cp <= 0x1cbf; cp += 1) {
      if (!exclude.has(cp)) codepoints.push(cp);
    }
  }
  if (options.includeNuskhuri) {
    for (let cp = 0x2d00; cp <= 0x2d25; cp += 1) codepoints.push(cp);
  }
  const uniqueCps = Array.from(new Set(codepoints)).sort((a, b) => a - b);

  const groups: Array<{ start: number; end: number; startGid: number }> = [];
  let gid = 1;
  for (const cp of uniqueCps) {
    const prev = groups[groups.length - 1];
    if (prev && cp === prev.end + 1) {
      prev.end = cp;
    } else {
      groups.push({ start: cp, end: cp, startGid: gid });
    }
    gid += 1;
  }

  const head = Buffer.alloc(54);
  head.writeUInt32BE(0x00010000, 0);
  head.writeUInt32BE(0x5f0f3cf5, 12);
  head.writeUInt16BE(upem, 18);
  head.writeInt16BE(0, 36);
  head.writeInt16BE(-200, 38);
  head.writeInt16BE(600, 40);
  head.writeInt16BE(800, 42);
  head.writeUInt16BE(isItalic ? 2 : 0, 44);

  const hhea = Buffer.alloc(36);
  hhea.writeUInt32BE(0x00010000, 0);
  hhea.writeInt16BE(800, 4);
  hhea.writeInt16BE(-200, 6);
  hhea.writeInt16BE(0, 8);
  hhea.writeUInt16BE(uniqueCps.length + 1, 34);

  const maxp = Buffer.alloc(6);
  maxp.writeUInt32BE(0x00005000, 0);
  maxp.writeUInt16BE(uniqueCps.length + 1, 4);

  const hmtx = Buffer.alloc((uniqueCps.length + 1) * 4);
  for (let i = 0; i <= uniqueCps.length; i += 1) {
    hmtx.writeUInt16BE(520, i * 4);
  }

  const os2 = Buffer.alloc(96);
  os2.writeUInt16BE(4, 0);
  os2.writeInt16BE(520, 2);
  os2.writeUInt16BE(weightClass, 4);
  os2.writeUInt16BE(5, 6);
  os2.writeUInt16BE(isItalic ? 0x0001 : weightClass >= 700 ? 0x0020 : 0x0040, 62);
  os2.writeInt16BE(800, 68);
  os2.writeInt16BE(-200, 70);
  os2.writeInt16BE(0, 72);

  const nameRecordsData: Array<{ id: number; bytes: Buffer }> = [
    { id: 1, bytes: encodeNameString(family) },
    { id: 2, bytes: encodeNameString(sub) },
    { id: 4, bytes: encodeNameString(`${family} ${sub}`) },
  ];
  const headerSize = 6 + nameRecordsData.length * 12;
  const strBuf = Buffer.concat(nameRecordsData.map((r) => r.bytes));
  const nameTable = Buffer.alloc(headerSize + strBuf.length);
  nameTable.writeUInt16BE(0, 0);
  nameTable.writeUInt16BE(nameRecordsData.length, 2);
  nameTable.writeUInt16BE(headerSize, 4);
  let strOff = 0;
  nameRecordsData.forEach((rec, idx) => {
    const base = 6 + idx * 12;
    nameTable.writeUInt16BE(3, base);
    nameTable.writeUInt16BE(1, base + 2);
    nameTable.writeUInt16BE(0x0409, base + 4);
    nameTable.writeUInt16BE(rec.id, base + 6);
    nameTable.writeUInt16BE(rec.bytes.length, base + 8);
    nameTable.writeUInt16BE(strOff, base + 10);
    strOff += rec.bytes.length;
  });
  strBuf.copy(nameTable, headerSize);

  const f12Len = 16 + groups.length * 12;
  const cmap = Buffer.alloc(4 + 8 + f12Len);
  cmap.writeUInt16BE(0, 0);
  cmap.writeUInt16BE(1, 2);
  cmap.writeUInt16BE(3, 4);
  cmap.writeUInt16BE(10, 6);
  cmap.writeUInt32BE(12, 8);
  cmap.writeUInt16BE(12, 12);
  cmap.writeUInt16BE(0, 14);
  cmap.writeUInt32BE(f12Len, 16);
  cmap.writeUInt32BE(0, 20);
  cmap.writeUInt32BE(groups.length, 24);
  groups.forEach((g, idx) => {
    const b = 28 + idx * 12;
    cmap.writeUInt32BE(g.start, b);
    cmap.writeUInt32BE(g.end, b + 4);
    cmap.writeUInt32BE(g.startGid, b + 8);
  });

  const tables: Array<{ tag: string; data: Buffer }> = [
    { tag: 'OS/2', data: os2 },
    { tag: 'cmap', data: cmap },
    { tag: 'head', data: head },
    { tag: 'hhea', data: hhea },
    { tag: 'hmtx', data: hmtx },
    { tag: 'maxp', data: maxp },
    { tag: 'name', data: nameTable },
  ].sort((a, b) => a.tag.localeCompare(b.tag));

  const dirSize = 12 + tables.length * 16;
  const chunks: Buffer[] = [];
  const header = Buffer.alloc(dirSize);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(tables.length, 4);
  let offset = dirSize;
  tables.forEach((t, idx) => {
    const pad = (4 - (t.data.length % 4)) % 4;
    const padded = pad > 0 ? Buffer.concat([t.data, Buffer.alloc(pad)]) : t.data;
    const entryOff = 12 + idx * 16;
    header.write(t.tag, entryOff, 4, 'ascii');
    header.writeUInt32BE(0, entryOff + 4);
    header.writeUInt32BE(offset, entryOff + 8);
    header.writeUInt32BE(t.data.length, entryOff + 12);
    chunks.push(padded);
    offset += padded.length;
  });

  return Buffer.concat([header, ...chunks]);
}

function makeGameFont(projectId: string, internalPath: string, overrides: Partial<GameFontAsset> = {}): GameFontAsset {
  const fileName = path.posix.basename(internalPath);
  const ext = path.posix.extname(fileName).slice(1).toLowerCase();
  const isEngine = internalPath.toLowerCase().startsWith('engine/');
  return {
    id: makeFontAssetId(projectId, internalPath),
    projectId,
    name: fileName,
    assetName: path.posix.basename(fileName, path.posix.extname(fileName)),
    internalPath,
    format: (ext === 'ttf' || ext === 'otf' || ext === 'ufont' ? ext : 'uasset') as GameFontAsset['format'],
    sizeBytes: 100000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'needs_replacement',
    storageKind: ext === 'ufont' ? 'ufont_container' : ext === 'ttf' || ext === 'otf' ? 'standalone_sfnt' : 'embedded_fontface',
    unrealClass: ext === 'ufont' || ext === 'uasset' ? 'FontFace' : 'SFNT',
    assetCategory: isEngine ? 'engine' : 'game',
    ...overrides,
  };
}

function makeUserFontRecord(
  id: string,
  fileName: string,
  storedPath: string,
  bytes: Buffer,
  projectTexts: string[] = [],
): UserFontItem {
  const insp = inspectFontBinary(bytes, projectTexts);
  return {
    id,
    projectId: 'global',
    name: insp.fullName || fileName,
    fileName,
    storedPath,
    format: 'ttf',
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length,
    license: 'SIL OFL',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: insp,
  };
}

test('absent EngineFonts/Faces asset (e.g. DroidSansMono.ufont in UE 4.18) does not trigger false warning or force partial status, while present unassigned EngineFace still warns and auto-syncs via uasset/companion pkg key', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_phase4_engineface_'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const stageDir = path.join(tmpDir, 'stage');
  const toolsDir = path.join(tmpDir, 'tools');
  fs.mkdirSync(stageDir, { recursive: true });
  fs.mkdirSync(toolsDir, { recursive: true });
  const db = new QartuDatabase(dbPath);
  const projectId = 'proj_maries_room';

  try {
    const regBytes = buildSyntheticTtf({
      familyName: 'Noto Sans Georgian',
      subfamilyName: 'Regular',
      weightClass: 400,
      includeMkhedruli: true,
      includeAsomtavruli: true,
      includeMtavruli: true,
      includeNuskhuri: true,
    });
    const regPath = path.join(tmpDir, 'NotoSansGeorgian-Regular.ttf');
    fs.writeFileSync(regPath, regBytes);
    const ufReg = makeUserFontRecord('uf_reg', 'NotoSansGeorgian-Regular.ttf', regPath, regBytes);
    db.saveUserFont(ufReg);

    // Scenario A: UE 4.18 inventory where DroidSansMono.ttf exists, DroidSansMono.ufont DOES NOT exist,
    // and RobotoRegular exists as a FontFace .uasset with companion .ufont.
    const slateMono = makeGameFont(projectId, 'Engine/Content/Slate/Fonts/DroidSansMono.ttf', {
      replacementFontId: 'uf_reg',
    });
    const slateRoboto = makeGameFont(projectId, 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf', {
      replacementFontId: 'uf_reg',
    });
    const engineRobotoUasset = makeGameFont(projectId, 'Engine/Content/EngineFonts/Faces/RobotoRegular.uasset', {
      storageKind: 'ufont_container',
      companions: ['Engine/Content/EngineFonts/Faces/RobotoRegular.ufont'],
    });
    const fontsScenarioA = [slateMono, slateRoboto, engineRobotoUasset];

    const linksBefore = analyzeEngineFontFaceLinks(fontsScenarioA);
    const monoLink = linksBefore.find((l) => l.engineFacePath.endsWith('DroidSansMono.ufont'));
    assert.equal(monoLink?.slateAssigned, true);
    assert.equal(monoLink?.engineFacePresent, false);
    assert.equal(monoLink?.synced, true, 'Absent EngineFontFace asset must count as synced (not missing)');

    const robotoLinkBefore = linksBefore.find((l) => l.engineFacePath.endsWith('RobotoRegular.ufont'));
    assert.equal(robotoLinkBefore?.engineFacePresent, true);
    assert.equal(robotoLinkBefore?.synced, false, 'Present unassigned companion .ufont must flag unsynced before build');

    // Run rebuildAssignedFontsForBuild: RobotoRegular must auto-sync via companion pkg key; DroidSansMono.ufont is absent so ignored cleanly.
    db.saveFonts(projectId, fontsScenarioA);
    const rebuilt = await rebuildAssignedFontsForBuild({
      dataDir: tmpDir,
      toolsDir,
      stageDir,
      projectId,
      fonts: fontsScenarioA,
      db,
      projectRootPrefix: 'MariesRoom',
      syncEngineFontFaces: true,
    });

    const syncedRoboto = rebuilt.replacements.find((r) =>
      r.originalInternalPath.toLowerCase().includes('robotoregular'),
    );
    assert.equal(syncedRoboto?.validated, true, 'RobotoRegular FontFace companion should auto-sync and validate');

    const parityAfter = buildPakParityReport({
      projectRoot: 'MariesRoom',
      pakPaths: [
        'Engine/Content/Slate/Fonts/DroidSansMono.ttf',
        'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
        'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont',
        'MariesRoom/Content/Localization/Game/en/Game.locres',
      ],
      fonts: fontsScenarioA,
      fontReplacements: rebuilt.replacements,
    });
    assert.equal(parityAfter.warnings.some((w) => w.includes('DroidSansMono')), false);
    assert.equal(parityAfter.warnings.some((w) => w.includes('RobotoRegular')), false);

    const diagAfter = diagnoseFontRendering({
      fonts: fontsScenarioA,
      userFonts: [ufReg],
      replacements: rebuilt.replacements,
      pakVerification: {
        reopened: true,
        pakPath: path.join(tmpDir, 'patch.pak'),
        entryCount: 4,
        locresPaths: ['MariesRoom/Content/Localization/Game/en/Game.locres'],
        fontPaths: [
          'Engine/Content/Slate/Fonts/DroidSansMono.ttf',
          'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
          'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont',
        ],
        duplicatePaths: [],
        unexpectedRoots: [],
        missingExpectedPaths: [],
        pakParity: parityAfter,
      },
    });
    assert.deepEqual(diagAfter.missingEngineFontFaces, []);
    assert.equal(diagAfter.status, 'full', `Expected status='full' when only absent EngineFonts/Faces skipped; warnings=${diagAfter.warningsEn.join('; ')}`);

    // Scenario B: Present unassigned EngineFonts/Faces/RobotoBold.ufont must still warn
    const presentUnassigned = diagnoseFontRendering({
      fonts: [
        makeGameFont(projectId, 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf', { replacementFontId: 'uf_reg' }),
        makeGameFont(projectId, 'Engine/Content/EngineFonts/Faces/RobotoBold.ufont'),
      ],
      userFonts: [ufReg],
      replacements: [
        {
          gameFontId: makeFontAssetId(projectId, 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf'),
          gameFontName: 'Roboto-Bold.ttf',
          originalInternalPath: 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
          originalFormat: 'ttf',
          replacementFontId: 'uf_reg',
          replacementFontName: ufReg.name,
          replacementFormat: 'ttf',
          outputRelativePath: 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
          outputSha256: 'hash_rb',
          rebuiltMethod: 'sfnt_direct',
          validated: true,
        },
      ],
    });
    assert.deepEqual(presentUnassigned.missingEngineFontFaces, ['Engine/Content/EngineFonts/Faces/RobotoBold.ufont']);
    assert.ok(presentUnassigned.warningsEn.some((w) => w.includes('RobotoBold.ufont')));
    assert.equal(presentUnassigned.status, 'partial');
  } finally {
    db.close();
    safeRemoveTempDir(tmpDir);
  }
});

test('fused CamelCase style tokens and weightClass=400 label fallback match BoldItalic/SemiBoldItalic variants cleanly while single-binary collapse warning remains intact', () => {
  const regBytes = buildSyntheticTtf({
    familyName: 'Noto Sans Georgian',
    subfamilyName: 'Regular',
    weightClass: 400,
    includeMtavruli: true,
  });
  const boldBytes = buildSyntheticTtf({
    familyName: 'Noto Sans Georgian',
    subfamilyName: 'Bold',
    weightClass: 400, // Deliberately 400 in OS/2 metadata to test label fallback!
    includeMtavruli: true,
  });
  const boldItalicBytes = buildSyntheticTtf({
    familyName: 'NotoSansGeorgian-BoldItalic',
    subfamilyName: 'BoldItalic',
    weightClass: 400, // Fused CamelCase + weightClass 400
    isItalic: true,
    includeMtavruli: true,
  });
  const semiBoldItalicBytes = buildSyntheticTtf({
    familyName: 'NotoSansGeorgian-SemiBoldItalic',
    subfamilyName: 'SemiBoldItalic',
    weightClass: 400,
    isItalic: true,
    includeMtavruli: true,
  });

  const ufReg = makeUserFontRecord('uf_reg', 'NotoSansGeorgian-Regular.ttf', '/tmp/reg.ttf', regBytes);
  const ufBold = makeUserFontRecord('uf_bold', 'NotoSansGeorgian-Bold.ttf', '/tmp/bold.ttf', boldBytes);
  const ufBoldItalic = makeUserFontRecord(
    'uf_bold_italic',
    'NotoSansGeorgian-BoldItalic.ttf',
    '/tmp/bi.ttf',
    boldItalicBytes,
  );
  const ufSemiBoldItalic = makeUserFontRecord(
    'uf_semibold_italic',
    'NotoSansGeorgian-SemiBoldItalic.ttf',
    '/tmp/sbi.ttf',
    semiBoldItalicBytes,
  );

  const biSig = inferUserFontStyleSignature(ufBoldItalic);
  const sbiSig = inferUserFontStyleSignature(ufSemiBoldItalic);
  assert.equal(biSig.familyBase, 'noto georgian');
  assert.equal(biSig.weight, 700);
  assert.equal(biSig.isItalic, true);
  assert.equal(sbiSig.familyBase, 'noto georgian');
  assert.equal(sbiSig.weight, 600);
  assert.equal(sbiSig.isItalic, true);

  const gfBoldItalic = makeGameFont('p', 'Engine/Content/Slate/Fonts/Roboto-BoldItalic.ttf');
  const gfMediumItalic = makeGameFont('p', 'Engine/Content/Slate/Fonts/Roboto-SemiBoldItalic.ttf');
  const gfBold = makeGameFont('p', 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf');
  const gfRegular = makeGameFont('p', 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf');

  const variants = [ufReg, ufBold, ufBoldItalic, ufSemiBoldItalic];
  assert.equal(selectStyleMatchedUserFont(gfBoldItalic, 'uf_reg', variants)?.id, 'uf_bold_italic');
  assert.equal(selectStyleMatchedUserFont(gfMediumItalic, 'uf_reg', variants)?.id, 'uf_semibold_italic');
  assert.equal(selectStyleMatchedUserFont(gfBold, 'uf_reg', variants)?.id, 'uf_bold');
  assert.equal(selectStyleMatchedUserFont(gfRegular, 'uf_reg', variants)?.id, 'uf_reg');

  const bulk = applyBulkFontIntegration(
    [gfRegular, gfBold, gfBoldItalic, gfMediumItalic],
    'uf_reg',
    'needs_georgian',
    undefined,
    variants,
  );
  assert.equal(bulk.distinctReplacementIdsUsed, 4);
  assert.equal(bulk.singleBinaryCollapseWarning, false);

  const singleCollapse = applyBulkFontIntegration(
    [gfRegular, gfBold, gfBoldItalic, gfMediumItalic],
    'uf_reg',
    'needs_georgian',
    undefined,
    [ufReg],
  );
  assert.equal(singleCollapse.distinctReplacementIdsUsed, 1);
  assert.equal(singleCollapse.singleBinaryCollapseWarning, true);
});

test('inspectUserFontsForProjectTexts and diagnoseFontInventory detect missing Mtavruli and special project characters even after font import', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_phase4_coverage_'));
  try {
    // Font imported BEFORE translations: has Mkhedruli, misses U+1C93 (Დ), U+1C95 (Ვ), and special symbol № (U+2116) & ₽ (U+20BD)
    const partialFontBytes = buildSyntheticTtf({
      familyName: 'Partial Georgian',
      subfamilyName: 'Regular',
      includeMkhedruli: true,
      includeMtavruli: true,
      excludeMtavruliCodePoints: [0x1c93, 0x1c95],
    });
    const fontPath = path.join(tmpDir, 'PartialGeorgian.ttf');
    fs.writeFileSync(fontPath, partialFontBytes);

    // Initially inspected with no project texts
    const staleUserFont = makeUserFontRecord('uf_partial', 'PartialGeorgian.ttf', fontPath, partialFontBytes, []);
    assert.deepEqual(staleUserFont.inspection.projectMissingChars, []);

    // Now translations appear using Დ, Ვ, ₽, №
    const projectTexts = ['\u1C93\u1C95 ქართული № 50 ₽'];
    const refreshed = inspectUserFontsForProjectTexts([staleUserFont], projectTexts);
    assert.equal(refreshed.length, 1);
    assert.equal(refreshed[0].inspection.mtavruliComplete, false);
    assert.deepEqual(refreshed[0].inspection.projectMissingMtavruli, ['U+1C93', 'U+1C95']);
    assert.ok(refreshed[0].inspection.projectMissingChars.includes('\u1C93'));
    assert.ok(refreshed[0].inspection.projectMissingChars.includes('\u2116'));
    assert.ok(refreshed[0].inspection.projectMissingChars.includes('\u20BD'));

    // Second cached call returns identical coverage data
    const cachedSecond = inspectUserFontsForProjectTexts([staleUserFont], projectTexts);
    assert.deepEqual(cachedSecond[0].inspection.projectMissingMtavruli, ['U+1C93', 'U+1C95']);
    assert.ok(cachedSecond[0].inspection.projectMissingChars.includes('\u20BD'));

    // Even if diagnoseFontInventory receives the stale UserFontItem, live translation entries still trigger warnings for Mtavruli
    const entry: TranslationEntry = {
      id: 'e1',
      projectId: 'proj_cov',
      namespace: '',
      filePath: 'Game/Content/Localization/Game/en/Game.locres',
      sourceKey: 'K1',
      sourceText: 'Hello #50',
      translatedText: '\u1C93\u1C95 გამარჯობა № 50 ₽',
      sourceLang: 'en',
      targetLang: 'ka',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      assetType: 'locres',
      category: 'ui',
      tags: [],
      notes: '',
      bookmarked: false,
      validationWarnings: [],
      lastModified: new Date().toISOString(),
    };
    const gf = makeGameFont('proj_cov', 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf', {
      replacementFontId: 'uf_partial',
    });

    const staleDiag = diagnoseFontInventory({
      fonts: [gf],
      userFonts: [staleUserFont],
      entries: [entry],
    });
    assert.ok(staleDiag.issues.some((i) => i.category === 'missing_mtavruli'));
    const staleCharIssue = staleDiag.issues.find((i) => i.category === 'missing_project_chars');
    assert.ok(staleCharIssue?.evidence?.includes('\u1C93'));

    // With inspectUserFontsForProjectTexts (as run in fontService/main/patchService), rare symbols № / ₽ are also surfaced
    const freshDiag = diagnoseFontInventory({
      fonts: [gf],
      userFonts: refreshed,
      entries: [entry],
    });
    const projCharIssue = freshDiag.issues.find((i) => i.category === 'missing_project_chars');
    assert.ok(projCharIssue, 'diagnoseFontInventory must warn about missing project characters');
    assert.ok(projCharIssue.evidence?.includes('\u20BD') || projCharIssue.evidence?.includes('\u2116'));
  } finally {
    safeRemoveTempDir(tmpDir);
  }
});
