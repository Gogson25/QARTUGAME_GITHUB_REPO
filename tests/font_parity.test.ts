import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { FontBuildManifestEntry, GameFontAsset, UserFontItem } from '../src/shared/types.ts';
import { inspectFontBinary } from '../src/shared/parsers/fontInspector.ts';
import {
  I_HAVE_NO_CHANGE_5UI_FONTS,
  I_HAVE_NO_CHANGE_DATATABLE_PATHS,
  I_HAVE_NO_CHANGE_REFERENCE_20_MISSING,
  I_HAVE_NO_CHANGE_REFERENCE_MANIFEST,
  ENGINE_FONT_FACES,
  LEGACY_SLATE_FONT_PATHS,
  REFERENCE_MISSING_ENGINE_FONTFACES,
  buildPakParityReport,
  detectDuplicateFontBinaries,
  isFiveUiFontPath,
} from '../src/shared/pakParity.ts';
import {
  applyGroupFontIntegration,
  diagnoseFontRendering,
  selectStyleMatchedUserFont,
} from '../src/shared/localizationDiagnostics.ts';
import { QartuDatabase } from '../electron/services/database.ts';
import {
  isFallbackArchiveFontCandidatePath,
  makeFontAssetId,
  readSafeFontPreviewBytes,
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

/**
 * Minimal valid SFNT (.ttf) binary builder with configurable Unicode Format-12 cmap ranges.
 */
function buildSyntheticTtf(options: {
  familyName: string;
  subfamilyName?: string;
  weightClass?: number;
  isItalic?: boolean;
  includeMkhedruli?: boolean;
  includeAsomtavruli?: boolean;
  includeMtavruli?: boolean;
  excludeMtavruliCodePoints?: number[];
  includeNuskhuri?: boolean;
}): Buffer {
  const family = options.familyName;
  const sub = options.subfamilyName ?? 'Regular';
  const weightClass = options.weightClass ?? 400;
  const isItalic = Boolean(options.isItalic);
  const upem = 1000;
  const exclude = new Set(options.excludeMtavruliCodePoints ?? []);

  const codepoints: number[] = [0x0020, 0x0041, 0x0042, 0x0061, 0x0062];
  if (options.includeMkhedruli !== false) {
    for (let cp = 0x10d0; cp <= 0x10f0; cp += 1) codepoints.push(cp); // 33 Mkhedruli letters
  }
  if (options.includeAsomtavruli) {
    for (let cp = 0x10a0; cp <= 0x10c5; cp += 1) codepoints.push(cp); // 38 Asomtavruli
  }
  if (options.includeMtavruli) {
    // Exact 46 assigned Unicode 11+ Mtavruli code points (excluding unassigned U+1CBB and U+1CBC)
    for (let cp = 0x1c90; cp <= 0x1cba; cp += 1) {
      if (!exclude.has(cp)) codepoints.push(cp);
    }
    for (let cp = 0x1cbd; cp <= 0x1cbf; cp += 1) {
      if (!exclude.has(cp)) codepoints.push(cp);
    }
  }
  if (options.includeNuskhuri) {
    for (let cp = 0x2d00; cp <= 0x2d25; cp += 1) codepoints.push(cp); // 38 Nuskhuri
  }
  const uniqueCps = Array.from(new Set(codepoints)).sort((a, b) => a - b);

  // Compress contiguous runs into cmap Format 12 groups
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

  // name table: family (1), subfamily (2), full name (4)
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
    nameTable.writeUInt16BE(3, base); // Windows
    nameTable.writeUInt16BE(1, base + 2); // Unicode BMP
    nameTable.writeUInt16BE(0x0409, base + 4); // en-US
    nameTable.writeUInt16BE(rec.id, base + 6);
    nameTable.writeUInt16BE(rec.bytes.length, base + 8);
    nameTable.writeUInt16BE(strOff, base + 10);
    strOff += rec.bytes.length;
  });
  strBuf.copy(nameTable, headerSize);

  // cmap with Format 12 subtable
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

test('fontInspector enforces exact 46 assigned Mtavruli code points (excludes U+1CBB/U+1CBC) and detects missing U+1C93/U+1C95', () => {
  const completeTtf = buildSyntheticTtf({
    familyName: 'BPG SF DG',
    includeMkhedruli: true,
    includeAsomtavruli: true,
    includeMtavruli: true,
    includeNuskhuri: true,
  });
  const completeInfo = inspectFontBinary(completeTtf, ['\u1C93\u1C95 ქართული']);
  assert.equal(completeInfo.valid, true);
  assert.equal(completeInfo.mkhedruliCount, 33);
  assert.equal(completeInfo.asomtavruliCount, 38);
  assert.equal(completeInfo.mtavruliCount, 46);
  assert.equal(completeInfo.nuskhuriCount, 38);
  assert.equal(completeInfo.mtavruliComplete, true);
  assert.equal(completeInfo.asomtavruliComplete, true);
  assert.deepEqual(completeInfo.missingMtavruliCodePoints, []);
  assert.deepEqual(completeInfo.projectMissingMtavruli, []);

  // Font missing U+1C93 (Დ) and U+1C95 (Ვ)
  const missingMtavTtf = buildSyntheticTtf({
    familyName: 'IncompleteMtav',
    includeMkhedruli: true,
    includeMtavruli: true,
    excludeMtavruliCodePoints: [0x1c93, 0x1c95],
  });
  const partialInfo = inspectFontBinary(missingMtavTtf, ['\u1C93\u1C95']);
  assert.equal(partialInfo.mtavruliCount, 44);
  assert.equal(partialInfo.mtavruliComplete, false);
  assert.deepEqual(partialInfo.missingMtavruliCodePoints, ['U+1C93', 'U+1C95']);
  assert.deepEqual(partialInfo.projectMissingMtavruli, ['U+1C93', 'U+1C95']);
});

test('isFallbackArchiveFontCandidatePath discovers all 11 5_UI fonts, all 7 EngineFontFaces, and legacy Slate Roboto-Bold', () => {
  for (const p of I_HAVE_NO_CHANGE_5UI_FONTS) {
    assert.equal(isFallbackArchiveFontCandidatePath(p), true, `Expected .ufont candidate: ${p}`);
    assert.equal(
      isFallbackArchiveFontCandidatePath(p.replace(/\.ufont$/i, '.uasset'), true),
      true,
      `Expected .uasset companion candidate: ${p}`,
    );
  }
  for (const p of ENGINE_FONT_FACES) {
    assert.equal(isFallbackArchiveFontCandidatePath(p), true, `Expected EngineFontFace candidate: ${p}`);
  }
  for (const p of LEGACY_SLATE_FONT_PATHS) {
    assert.equal(isFallbackArchiveFontCandidatePath(p), true, `Expected legacy Slate candidate: ${p}`);
  }
  assert.equal(isFiveUiFontPath('IHaveNoChange/Content/5_UI/Wadik.ufont'), true);
  assert.equal(isFiveUiFontPath('Engine/Content/Slate/Fonts/Roboto-Regular.ttf'), false);
});

test('makeFontAssetId is deterministic across slash normalization and casing', () => {
  const a = makeFontAssetId('proj_ihc', 'IHaveNoChange/Content/5_UI/Wadik.ufont');
  const b = makeFontAssetId('proj_ihc', '/IHaveNoChange\\Content\\5_UI\\wadik.ufont');
  const c = makeFontAssetId('proj_ihc', 'IHaveNoChange/Content/5_UI/PTSans-Bold.ufont');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^gfont_[0-9a-f]{12}$/);
});

test('applyGroupFontIntegration assigns all 5_UI fonts while preserving custom Wadik.ufont assignment and noReplacementNeeded', () => {
  const projectId = 'proj_ihc';
  const fonts = I_HAVE_NO_CHANGE_5UI_FONTS.map((p) => makeGameFont(projectId, p));
  const wadikIdx = fonts.findIndex((f) => f.name === 'Wadik.ufont');
  const qahiriIdx = fonts.findIndex((f) => f.name === 'Qahiri-Regular.ufont');
  fonts[wadikIdx].replacementFontId = 'custom_bpg_sf_dg';
  fonts[qahiriIdx].noReplacementNeeded = true;

  const userFonts: UserFontItem[] = [
    {
      id: 'noto_reg',
      projectId: 'global',
      name: 'Noto Sans Georgian Regular',
      fileName: 'NotoSansGeorgian-Regular.ttf',
      storedPath: '/tmp/reg.ttf',
      format: 'ttf',
      sha256: '111',
      sizeBytes: 1000,
      license: 'SIL OFL',
      redistributable: true,
      addedAt: new Date().toISOString(),
      inspection: inspectFontBinary(
        buildSyntheticTtf({ familyName: 'Noto Sans Georgian', subfamilyName: 'Regular', weightClass: 400, includeMtavruli: true }),
      ),
    },
    {
      id: 'noto_bold',
      projectId: 'global',
      name: 'Noto Sans Georgian Bold',
      fileName: 'NotoSansGeorgian-Bold.ttf',
      storedPath: '/tmp/bold.ttf',
      format: 'ttf',
      sha256: '222',
      sizeBytes: 1000,
      license: 'SIL OFL',
      redistributable: true,
      addedAt: new Date().toISOString(),
      inspection: inspectFontBinary(
        buildSyntheticTtf({ familyName: 'Noto Sans Georgian', subfamilyName: 'Bold', weightClass: 700, includeMtavruli: true }),
      ),
    },
  ];

  const res = applyGroupFontIntegration(fonts, (f) => isFiveUiFontPath(f.internalPath), 'noto_reg', userFonts);
  assert.equal(res.appliedCount, 9);
  assert.equal(res.preservedCustomCount, 2);
  assert.equal(res.distinctReplacementIdsUsed, 2);
  assert.equal(res.singleBinaryCollapseWarning, false);

  const updatedWadik = res.updated.find((f) => f.name === 'Wadik.ufont');
  const updatedQahiri = res.updated.find((f) => f.name === 'Qahiri-Regular.ufont');
  const updatedPtBold = res.updated.find((f) => f.name === 'PTSans-Bold.ufont');
  const updatedHelveticaBold = res.updated.find((f) => f.name === 'helvetica_bold.ufont');
  assert.equal(updatedWadik?.replacementFontId, 'custom_bpg_sf_dg');
  assert.equal(updatedQahiri?.noReplacementNeeded, true);
  assert.equal(updatedQahiri?.replacementFontId, undefined);
  assert.equal(updatedPtBold?.replacementFontId, 'noto_bold');
  assert.equal(updatedHelveticaBold?.replacementFontId, 'noto_bold');

  // Verify Times New Roman / ofont_ru normalization does not break style matching
  const matched = selectStyleMatchedUserFont(
    makeGameFont(projectId, 'IHaveNoChange/Content/5_UI/ofont_ru_Times_New_Roman.ufont'),
    'noto_reg',
    userFonts,
  );
  assert.equal(matched?.id, 'noto_reg');
});

test('detectDuplicateFontBinaries catches 15-Engine-font single-binary collapse and passes distinct style builds', () => {
  const sameHash = '4cc3a0294144d7194e1ab9be8603690d2059b2b66b9106896e1b1bf0ac542347';
  const collapsedEntries: FontBuildManifestEntry[] = [
    'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
    'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
    'Engine/Content/Slate/Fonts/Roboto-Italic.ttf',
    'Engine/Content/Slate/Fonts/Roboto-Light.ttf',
    'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont',
  ].map((p, idx) => ({
    gameFontId: `gf_${idx}`,
    gameFontName: path.posix.basename(p),
    originalInternalPath: p,
    originalFormat: p.endsWith('.ufont') ? 'ufont' : 'ttf',
    replacementFontId: 'firago_extrabold',
    replacementFontName: 'FiraGO ExtraBold',
    replacementFormat: 'ttf',
    outputRelativePath: p,
    rebuiltMethod: p.endsWith('.ufont') ? 'ufont_sfnt_replace' : 'sfnt_direct',
    outputSha256: sameHash,
    status: 'validated',
    validated: true,
  }));

  const detected = detectDuplicateFontBinaries(collapsedEntries);
  assert.equal(detected.length, 1);
  assert.equal(detected[0].isCollapse, true);
  assert.equal(detected[0].paths.length, 5);
  assert.ok(detected[0].distinctStyleCount >= 3);

  const distinctEntries: FontBuildManifestEntry[] = collapsedEntries.map((e, i) => ({
    ...e,
    outputSha256: crypto.createHash('sha256').update(`variant_${i}`).digest('hex'),
  }));
  assert.equal(detectDuplicateFontBinaries(distinctEntries).length, 0);
});

test('rebuildAssignedFontsForBuild tracks unassigned 5_UI fonts honestly, auto-syncs EngineFonts/Faces, and warns on missing Mtavruli', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_font_parity_'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const stageDir = path.join(tmpDir, 'stage');
  const toolsDir = path.join(tmpDir, 'tools');
  fs.mkdirSync(stageDir, { recursive: true });
  fs.mkdirSync(toolsDir, { recursive: true });

  const db = new QartuDatabase(dbPath);
  const projectId = 'proj_ihc_parity';

  try {
    const nowIso = new Date().toISOString();
    db.saveProject({
      id: projectId,
      name: 'I Have No Change',
      executable: 'IHaveNoChange.exe',
      developer: 'Test',
      publisher: 'Test',
      releaseYear: '2025',
      engine: 'UE5',
      engineVersion: '5.3',
      gameDir: tmpDir,
      platform: 'manual',
      installSizeBytes: 0,
      sourceLanguage: 'en',
      targetLanguage: 'ka',
      availableLanguages: ['en'],
      archiveFormats: ['.pak'],
      encryptionDetected: false,
      aesKeyConfigured: false,
      antiCheatDetected: false,
      status: 'translating',
      patchInstallPath: path.join(tmpDir, 'IHaveNoChange', 'Content', 'Paks', '~mods'),
      patchPathVerified: true,
      aiProfile: 'natural_ka',
      aiInstructions: '',
      lastModified: nowIso,
      createdAt: nowIso,
      stats: {
        totalStrings: 0,
        translatedStrings: 0,
        aiDraftStrings: 0,
        needsReviewStrings: 0,
        verifiedStrings: 0,
        skippedStrings: 0,
        errorStrings: 0,
        totalFonts: 5,
        replacedFonts: 2,
        totalAudio: 0,
        localizedAudio: 0,
      },
      extractionReport: {
        extractedTextAssets: 0,
        extractedFonts: 5,
        extractedAudio: 0,
        supportedNotExtracted: 0,
        partiallySupportedFormats: [],
        unsupportedFormats: [],
        encryptedArchives: [],
        requiresGameAdapter: false,
        notes: [],
      },
    });

    const regPath = path.join(tmpDir, 'Noto-Regular.ttf');
    const boldPath = path.join(tmpDir, 'Noto-Bold.ttf');
    const regBytes = buildSyntheticTtf({
      familyName: 'Noto Sans Georgian',
      subfamilyName: 'Regular',
      weightClass: 400,
      includeMtavruli: true,
      excludeMtavruliCodePoints: [0x1c93],
    });
    const boldBytes = buildSyntheticTtf({
      familyName: 'Noto Sans Georgian',
      subfamilyName: 'Bold',
      weightClass: 700,
      includeMtavruli: true,
    });
    fs.writeFileSync(regPath, regBytes);
    fs.writeFileSync(boldPath, boldBytes);

    db.saveUserFont({
      id: 'uf_reg',
      projectId: 'global',
      name: 'Noto Sans Georgian Regular',
      fileName: 'Noto-Regular.ttf',
      storedPath: regPath,
      format: 'ttf',
      sha256: crypto.createHash('sha256').update(regBytes).digest('hex'),
      sizeBytes: regBytes.length,
      license: 'SIL OFL',
      redistributable: true,
      addedAt: new Date().toISOString(),
      inspection: inspectFontBinary(regBytes),
    });
    db.saveUserFont({
      id: 'uf_bold',
      projectId: 'global',
      name: 'Noto Sans Georgian Bold',
      fileName: 'Noto-Bold.ttf',
      storedPath: boldPath,
      format: 'ttf',
      sha256: crypto.createHash('sha256').update(boldBytes).digest('hex'),
      sizeBytes: boldBytes.length,
      license: 'SIL OFL',
      redistributable: true,
      addedAt: new Date().toISOString(),
      inspection: inspectFontBinary(boldBytes),
    });

    const fonts: GameFontAsset[] = [
      makeGameFont(projectId, 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf', { replacementFontId: 'uf_reg' }),
      makeGameFont(projectId, 'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont'), // unassigned -> must auto-sync!
      makeGameFont(projectId, 'Engine/Content/Slate/Fonts/Roboto-Bold.ttf', { replacementFontId: 'uf_bold' }),
      makeGameFont(projectId, 'Engine/Content/EngineFonts/Faces/RobotoBold.ufont'), // unassigned -> must auto-sync with bold!
      makeGameFont(projectId, 'IHaveNoChange/Content/5_UI/Bahnschrift.ufont'), // unassigned -> must NOT vanish silently!
    ];
    db.saveFonts(projectId, fonts);

    const rebuilt = await rebuildAssignedFontsForBuild({
      dataDir: tmpDir,
      toolsDir,
      stageDir,
      projectId,
      fonts,
      db,
      projectRootPrefix: 'IHaveNoChange',
      projectTexts: ['\u1C93 ქართული'],
      syncEngineFontFaces: true,
    });

    // Auto-synced Engine FontFaces must be staged with distinct style-matched hashes
    const regFaceEntry = rebuilt.replacements.find((r) => r.originalInternalPath.endsWith('RobotoRegular.ufont'));
    const boldFaceEntry = rebuilt.replacements.find((r) => r.originalInternalPath.endsWith('RobotoBold.ufont'));
    assert.equal(regFaceEntry?.validated, true);
    assert.equal(boldFaceEntry?.validated, true);
    assert.equal(regFaceEntry?.replacementFontId, 'uf_reg');
    assert.equal(boldFaceEntry?.replacementFontId, 'uf_bold');
    assert.notEqual(regFaceEntry?.outputSha256, boldFaceEntry?.outputSha256);

    // Unassigned 5_UI font must appear honestly in manifest and trigger warning
    const bahnschrift = rebuilt.replacements.find((r) => r.gameFontName === 'Bahnschrift.ufont');
    assert.ok(bahnschrift, 'Unassigned 5_UI font must never be silently dropped from manifest');
    assert.equal(bahnschrift?.rebuiltMethod, 'unassigned');
    assert.equal(bahnschrift?.stageLost, 'assignment');
    assert.ok(rebuilt.warnings.some((w) => w.includes('5_UI')));
    assert.ok(rebuilt.warnings.some((w) => w.includes('U+1C93')));
  } finally {
    db.close();
    safeRemoveTempDir(tmpDir);
  }
});

test('buildPakParityReport audits all 20 reference paths, fails partial 5_UI / collapse, and passes full parity', () => {
  const projectId = 'proj_ihc';
  assert.equal(I_HAVE_NO_CHANGE_REFERENCE_20_MISSING.length, 20);
  assert.equal(REFERENCE_MISSING_ENGINE_FONTFACES.length, 5);
  assert.equal(I_HAVE_NO_CHANGE_5UI_FONTS.length, 11);

  // Failing case: only 1 of 11 5_UI fonts packaged + single-binary collapse across 3 Slate fonts
  const partialFonts = I_HAVE_NO_CHANGE_5UI_FONTS.map((p, idx) =>
    makeGameFont(projectId, p, idx === 0 ? { replacementFontId: 'uf_1' } : {}),
  );
  const partialReps: FontBuildManifestEntry[] = [
    'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
    'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
    'Engine/Content/Slate/Fonts/Roboto-Italic.ttf',
  ].map((p, idx) => ({
    gameFontId: `s_${idx}`,
    gameFontName: path.posix.basename(p),
    originalInternalPath: p,
    originalFormat: 'ttf',
    replacementFontId: 'single_font',
    replacementFontName: 'Single Font',
    replacementFormat: 'ttf',
    outputRelativePath: p,
    rebuiltMethod: 'sfnt_direct',
    outputSha256: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    status: 'validated',
    validated: true,
  }));
  const failReport = buildPakParityReport({
    projectRoot: 'IHaveNoChange',
    pakPaths: [
      'IHaveNoChange/Content/5_UI/Bahnschrift.ufont',
      'IHaveNoChange/Content/Localization/Game/en/Game.locres',
      ...I_HAVE_NO_CHANGE_DATATABLE_PATHS,
    ],
    fonts: partialFonts,
    fontReplacements: partialReps,
  });
  assert.equal(failReport.referenceProfile, 'IHaveNoChange_36_reference');
  assert.equal(failReport.fiveUiPackagedCount, 1);
  assert.equal(failReport.fiveUiExpectedCount, 11);
  assert.equal(failReport.fiveUiParityPassed, false);
  assert.equal(failReport.engineStyleCollapseDetected, true);
  assert.equal(failReport.fontParityPassed, false);
  assert.ok(failReport.failureReasons.length >= 2);

  // Full parity case: all 11 5_UI + EngineFonts/Faces + Slate + DT_AudioLines + en/Game.locres with unique hashes
  const allPaths = I_HAVE_NO_CHANGE_REFERENCE_MANIFEST.filter((p) => !p.endsWith('/ru/Game.locres'));
  const fullFonts = allPaths
    .filter((p) => /\.(ufont|ttf|otf)$/i.test(p))
    .map((p) => makeGameFont(projectId, p, { replacementFontId: `uf_${path.posix.basename(p)}` }));
  const fullReps: FontBuildManifestEntry[] = fullFonts.map((f, idx) => ({
    gameFontId: f.id,
    gameFontName: f.name,
    originalInternalPath: f.internalPath,
    originalFormat: f.format,
    replacementFontId: f.replacementFontId!,
    replacementFontName: `Variant ${idx}`,
    replacementFormat: 'ttf',
    outputRelativePath: f.internalPath,
    rebuiltMethod: f.format === 'ufont' ? 'ufont_sfnt_replace' : 'sfnt_direct',
    outputSha256: crypto.createHash('sha256').update(f.internalPath).digest('hex'),
    status: 'validated',
    validated: true,
  }));

  const passReport = buildPakParityReport({
    projectRoot: 'IHaveNoChange',
    pakPaths: allPaths,
    fonts: fullFonts,
    fontReplacements: fullReps,
  });
  assert.equal(passReport.fiveUiPackagedCount, 11);
  assert.equal(passReport.fiveUiParityPassed, true);
  assert.equal(passReport.engineStyleCollapseDetected, false);
  assert.equal(passReport.fontParityPassed, true);
  assert.deepEqual(passReport.failureReasons, []);

  // Verify diagnoseFontRendering reflects parity status accurately
  const diag = diagnoseFontRendering({
    fonts: partialFonts,
    replacements: partialReps,
    pakVerification: {
      reopened: true,
      pakPath: '/tmp/test.pak',
      entryCount: 4,
      locresPaths: ['IHaveNoChange/Content/Localization/Game/en/Game.locres'],
      fontPaths: ['IHaveNoChange/Content/5_UI/Bahnschrift.ufont'],
      duplicatePaths: [],
      unexpectedRoots: [],
      missingExpectedPaths: [],
      pakParity: failReport,
    },
  });
  assert.equal(diag.pakParityStatus, 'fail');
  assert.equal(diag.fiveUiTotalCount, 11);
  assert.equal(diag.unreplaced5UiCount, 10);
  assert.equal(diag.status, 'partial');
});

test('readSafeFontPreviewBytes serves workspace extracted SFNT previews and .ufont SFNT slices while blocking traversal', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_preview_bytes_'));
  try {
    const dataDir = path.join(tmpRoot, 'data');
    const wsCacheDir = path.join(dataDir, 'workspaces', 'proj_1', 'extracted', '_font_scan_cache');
    const gameDir = path.join(tmpRoot, 'Game');
    fs.mkdirSync(wsCacheDir, { recursive: true });
    fs.mkdirSync(gameDir, { recursive: true });

    const sfnt = buildSyntheticTtf({ familyName: 'Wadik', includeMkhedruli: false });
    const extractedTtf = path.join(wsCacheDir, 'Wadik_12345678.ttf');
    fs.writeFileSync(extractedTtf, sfnt);

    // 1. Workspace extracted SFNT preview must load successfully
    const loadedTtf = readSafeFontPreviewBytes({
      dataDir,
      storedPath: extractedTtf,
      projectId: 'proj_1',
    });
    assert.ok(loadedTtf && loadedTtf.byteLength === sfnt.byteLength);

    // 2. .ufont container with UE wrapper header inside gameDir slices cleanly to SFNT
    const looseUfont = path.join(gameDir, 'Wadik.ufont');
    const wrapped = Buffer.concat([Buffer.from('QARTU_UE_HEADER'), sfnt, Buffer.from('TRAILING_META')]);
    fs.writeFileSync(looseUfont, wrapped);
    const slicedUfont = readSafeFontPreviewBytes({
      dataDir,
      storedPath: looseUfont,
      projectId: 'proj_1',
      gameDir,
    });
    assert.ok(slicedUfont && slicedUfont.byteLength === sfnt.byteLength);
    assert.equal(Buffer.from(slicedUfont).equals(sfnt), true);

    // 3. Non-font file inside workspace and arbitrary external files remain blocked
    const textInWs = path.join(wsCacheDir, 'secret.json');
    fs.writeFileSync(textInWs, '{"ok":true}');
    assert.equal(readSafeFontPreviewBytes({ dataDir, storedPath: textInWs, projectId: 'proj_1' }), null);

    const outsideTtf = path.join(tmpRoot, 'outside.ttf');
    fs.writeFileSync(outsideTtf, sfnt);
    assert.equal(readSafeFontPreviewBytes({ dataDir, storedPath: outsideTtf, projectId: 'proj_1' }), null);
    assert.ok(
      readSafeFontPreviewBytes({
        dataDir,
        storedPath: outsideTtf,
        projectId: 'proj_1',
        allowedExtraPaths: [outsideTtf],
      }),
    );
  } finally {
    safeRemoveTempDir(tmpRoot);
  }
});
