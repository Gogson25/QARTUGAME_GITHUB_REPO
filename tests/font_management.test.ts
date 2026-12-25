import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { GameFontAsset, GameProject, TranslationEntry } from '../src/shared/types.ts';
import { compareFontMetrics, inspectFontBinary } from '../src/shared/parsers/fontInspector.ts';
import {
  applyBulkFontIntegration,
  computeFontCompatibility,
  computeFontCoveragePct,
  diagnoseFontRendering,
  diagnoseLocalizationActivation,
} from '../src/shared/localizationDiagnostics.ts';
import { QartuDatabase } from '../electron/services/database.ts';
import {
  deleteUserFontSafely,
  getGlobalFontUsage,
  GLOBAL_USER_FONTS_PROJECT_ID,
  importUserFontBuffers,
  importUserFontFilesFromDisk,
  migrateProjectUserFontsToGlobal,
  readSafeFontPreviewBytes,
  rebuildAssignedFontsForBuild,
  scanAndExtractProjectFonts,
} from '../electron/services/fontService.ts';
import { buildRealPatchToDisk, createTestBuildToDisk } from '../electron/services/patchService.ts';
import { createProjectBackup, restoreProjectBackup } from '../electron/services/backupService.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Constructs a valid minimal binary TrueType SFNT (.ttf) buffer with:
 * - head, hhea, maxp, hmtx, OS/2, name, cmap (Format 12) tables
 * - configurable covered codepoint ranges, metrics, fsType, weight, and optional fvar axis
 */
function buildSyntheticTtf(options: {
  familyName: string;
  subfamilyName?: string;
  license?: string;
  includeGeorgian?: boolean;
  includeMtavruli?: boolean;
  includeLatin?: boolean;
  includeDigits?: boolean;
  unitsPerEm?: number;
  ascent?: number;
  descent?: number;
  lineGap?: number;
  avgAdvance?: number;
  weightClass?: number;
  fsType?: number;
  includeFvar?: boolean;
  includeNuskhuri?: boolean;
}): Buffer {
  const family = options.familyName;
  const sub = options.subfamilyName ?? 'Regular';
  const license = options.license ?? 'SIL Open Font License 1.1';
  const upem = options.unitsPerEm ?? 1000;
  const ascent = options.ascent ?? 800;
  const descent = options.descent ?? -200;
  const lineGap = options.lineGap ?? 0;
  const avgAdv = options.avgAdvance ?? 500;
  const weightClass = options.weightClass ?? 400;
  const fsType = options.fsType ?? 0;

  // head (54 bytes)
  const head = Buffer.alloc(54);
  head.writeUInt32BE(0x00010000, 0);
  head.writeUInt16BE(upem, 18);

  // hhea (36 bytes)
  const hhea = Buffer.alloc(36);
  hhea.writeUInt32BE(0x00010000, 0);
  hhea.writeInt16BE(ascent, 4);
  hhea.writeInt16BE(descent, 6);
  hhea.writeInt16BE(lineGap, 8);
  hhea.writeUInt16BE(1, 34); // numberOfHMetrics = 1

  // maxp (6 bytes)
  const maxp = Buffer.alloc(6);
  maxp.writeUInt32BE(0x00005000, 0);
  maxp.writeUInt16BE(256, 4);

  // hmtx (4 bytes: 1 metric * (advanceWidth uint16 + lsb int16))
  const hmtx = Buffer.alloc(4);
  hmtx.writeUInt16BE(avgAdv, 0);
  hmtx.writeInt16BE(0, 2);

  // OS/2 (78 bytes)
  const os2 = Buffer.alloc(78);
  os2.writeUInt16BE(4, 0); // version
  os2.writeInt16BE(avgAdv, 2); // xAvgCharWidth
  os2.writeUInt16BE(weightClass, 4);
  os2.writeUInt16BE(5, 6); // Medium width
  os2.writeUInt16BE(fsType, 8);

  // name table (records for family=1, sub=2, full=4, ver=5, license=13)
  const entries: Array<{ nameId: number; text: string }> = [
    { nameId: 1, text: family },
    { nameId: 2, text: sub },
    { nameId: 4, text: `${family} ${sub}` },
    { nameId: 5, text: 'Version 1.000' },
    { nameId: 13, text: license },
  ];
  const encodedStrings = entries.map((e) => Buffer.from(e.text, 'ascii'));
  const headerLen = 6 + entries.length * 12;
  const totalStringLen = encodedStrings.reduce((s, b) => s + b.length, 0);
  const nameBuf = Buffer.alloc(headerLen + totalStringLen);
  nameBuf.writeUInt16BE(0, 0);
  nameBuf.writeUInt16BE(entries.length, 2);
  nameBuf.writeUInt16BE(headerLen, 4);
  let strOff = 0;
  entries.forEach((e, idx) => {
    const recOff = 6 + idx * 12;
    const strBytes = encodedStrings[idx];
    nameBuf.writeUInt16BE(3, recOff); // Windows
    nameBuf.writeUInt16BE(1, recOff + 2); // Unicode BMP
    nameBuf.writeUInt16BE(0x0409, recOff + 4);
    nameBuf.writeUInt16BE(e.nameId, recOff + 6);
    nameBuf.writeUInt16BE(strBytes.length, recOff + 8);
    nameBuf.writeUInt16BE(strOff, recOff + 10);
    strBytes.copy(nameBuf, headerLen + strOff);
    strOff += strBytes.length;
  });

  // cmap Format 12 groups
  const groups: Array<{ start: number; end: number; gid: number }> = [];
  if (options.includeDigits !== false) {
    groups.push({ start: 0x0030, end: 0x0039, gid: 1 });
  }
  if (options.includeLatin !== false) {
    groups.push({ start: 0x0041, end: 0x005a, gid: 20 });
    groups.push({ start: 0x0061, end: 0x007a, gid: 50 });
  }
  if (options.includeGeorgian) {
    groups.push({ start: 0x10a0, end: 0x10ff, gid: 80 });
  }
  if (options.includeMtavruli) {
    groups.push({ start: 0x1c90, end: 0x1cbf, gid: 180 });
  }
  if (options.includeNuskhuri) {
    groups.push({ start: 0x2d00, end: 0x2d2f, gid: 210 });
  }
  // Punctuation used in GeorgianPunctuation: „ (201E), “ (201C), – (2013), — (2014), … (2026)
  groups.push({ start: 0x2013, end: 0x2026, gid: 230 });

  groups.sort((a, b) => a.start - b.start);
  const subLen = 16 + groups.length * 12;
  const cmap = Buffer.alloc(4 + 8 + subLen);
  cmap.writeUInt16BE(0, 0); // version
  cmap.writeUInt16BE(1, 2); // numTables
  cmap.writeUInt16BE(3, 4); // platform Windows
  cmap.writeUInt16BE(10, 6); // encoding UCS-4
  cmap.writeUInt32BE(12, 8); // offset of subtable
  // Format 12 subtable at offset 12
  cmap.writeUInt16BE(12, 12);
  cmap.writeUInt16BE(0, 14);
  cmap.writeUInt32BE(subLen, 16);
  cmap.writeUInt32BE(0, 20);
  cmap.writeUInt32BE(groups.length, 24);
  groups.forEach((g, idx) => {
    const off = 28 + idx * 12;
    cmap.writeUInt32BE(g.start, off);
    cmap.writeUInt32BE(g.end, off + 4);
    cmap.writeUInt32BE(g.gid, off + 8);
  });

  const tables: Array<{ tag: string; data: Buffer }> = [
    { tag: 'OS/2', data: os2 },
    { tag: 'cmap', data: cmap },
    { tag: 'head', data: head },
    { tag: 'hhea', data: hhea },
    { tag: 'hmtx', data: hmtx },
    { tag: 'maxp', data: maxp },
    { tag: 'name', data: nameBuf },
  ];

  if (options.includeFvar) {
    const fvar = Buffer.alloc(36);
    fvar.writeUInt16BE(1, 0);
    fvar.writeUInt16BE(0, 2);
    fvar.writeUInt16BE(16, 4); // axesArrayOffset
    fvar.writeUInt16BE(2, 6);
    fvar.writeUInt16BE(1, 8); // axisCount
    fvar.writeUInt16BE(20, 10); // axisSize
    fvar.write('wght', 16, 'ascii');
    tables.push({ tag: 'fvar', data: fvar });
  }

  tables.sort((a, b) => a.tag.localeCompare(b.tag));

  const dirLen = 12 + tables.length * 16;
  let curOffset = dirLen;
  const paddedBuffers: Buffer[] = [];
  const header = Buffer.alloc(dirLen);
  header.writeUInt32BE(0x00010000, 0); // TTF sfntVersion
  header.writeUInt16BE(tables.length, 4);

  tables.forEach((t, idx) => {
    const pad = (4 - (t.data.length % 4)) % 4;
    const padded = pad === 0 ? t.data : Buffer.concat([t.data, Buffer.alloc(pad)]);
    const recOff = 12 + idx * 16;
    header.write(t.tag, recOff, 'ascii');
    header.writeUInt32BE(0, recOff + 4);
    header.writeUInt32BE(curOffset, recOff + 8);
    header.writeUInt32BE(t.data.length, recOff + 12);
    paddedBuffers.push(padded);
    curOffset += padded.length;
  });

  return Buffer.concat([header, ...paddedBuffers]);
}

function makeProject(gameDir: string): GameProject {
  const now = new Date().toISOString();
  return {
    id: 'proj_font_test',
    name: 'KaukasusChronicle',
    executable: 'KaukasusChronicle.exe',
    developer: 'Studio',
    publisher: 'Pub',
    releaseYear: '2026',
    engine: 'UE5',
    engineVersion: '5.3.2',
    gameDir,
    platform: 'manual',
    installSizeBytes: 2048,
    sourceLanguage: 'en',
    targetLanguage: 'ka',
    availableLanguages: ['en'],
    archiveFormats: ['.pak'],
    encryptionDetected: false,
    aesKeyConfigured: false,
    antiCheatDetected: false,
    status: 'translating',
    patchInstallPath: '',
    patchPathVerified: false,
    aiProfile: 'natural_ka',
    aiInstructions: '',
    lastModified: now,
    createdAt: now,
    stats: {
      totalStrings: 2,
      translatedStrings: 2,
      aiDraftStrings: 0,
      needsReviewStrings: 0,
      verifiedStrings: 2,
      skippedStrings: 0,
      errorStrings: 0,
      totalFonts: 0,
      replacedFonts: 0,
      totalAudio: 0,
      localizedAudio: 0,
    },
    extractionReport: {
      extractedTextAssets: 1,
      extractedFonts: 0,
      extractedAudio: 0,
      supportedNotExtracted: 0,
      partiallySupportedFormats: [],
      unsupportedFormats: [],
      encryptedArchives: [],
      requiresGameAdapter: false,
      notes: [],
    },
  };
}

test('1. Binary SFNT inspection parses OS/2, hhea, hmtx, fvar, project chars beyond U+2D2F, and metric comparison warnings', () => {
  const origTtf = buildSyntheticTtf({
    familyName: 'OrigGameSans',
    includeGeorgian: false,
    includeLatin: true,
    unitsPerEm: 1000,
    ascent: 800,
    descent: -200,
    avgAdvance: 500,
  });

  const repTtf = buildSyntheticTtf({
    familyName: 'GeorgianUIPro',
    subfamilyName: 'Bold',
    includeGeorgian: true,
    includeMtavruli: true,
    includeLatin: false, // omit Latin intentionally to verify non-Georgian project char check!
    unitsPerEm: 1000,
    ascent: 1020,
    descent: -260,
    lineGap: 40,
    avgAdvance: 660,
    weightClass: 700,
    fsType: 0x0002, // Restricted License embedding
    includeFvar: true,
  });

  const projectTexts = ['გამარჯობა 100 XP €'];
  const origInfo = inspectFontBinary(origTtf, projectTexts);
  const repInfo = inspectFontBinary(repTtf, projectTexts);

  assert.equal(origInfo.valid, true);
  assert.equal(origInfo.mkhedruliComplete, false);
  assert.equal(origInfo.latinComplete, true);
  assert.equal(origInfo.metrics?.weightClass, 400);

  assert.equal(repInfo.valid, true);
  assert.equal(repInfo.mkhedruliComplete, true);
  assert.equal(repInfo.mtavruliComplete, true);
  assert.equal(repInfo.latinComplete, false);
  assert.equal(repInfo.metrics?.weightClass, 700);
  assert.equal(repInfo.metrics?.isBold, true);
  assert.equal(repInfo.metrics?.embeddingAllowed, false);
  assert.equal(repInfo.metrics?.isVariableFont, true);
  assert.deepEqual(repInfo.metrics?.variableAxes, ['wght']);

  // Must flag non-Georgian missing project characters beyond U+2D2F ('X', 'P', '€')
  assert.ok(repInfo.projectMissingChars.includes('X'));
  assert.ok(repInfo.projectMissingChars.includes('P'));
  assert.ok(repInfo.projectMissingChars.includes('€'));
  assert.ok(!repInfo.projectMissingChars.includes('გ'));

  const delta = compareFontMetrics(origInfo, repInfo);
  assert.ok(delta);
  assert.ok(delta.lineHeightChangePct > 15);
  assert.ok(delta.avgWidthChangePct > 15);
  const codes = new Set(delta.warnings.map((w) => w.code));
  assert.ok(codes.has('height_increase'));
  assert.ok(codes.has('width_shift'));
  assert.ok(codes.has('variable_font'));
  assert.ok(codes.has('embedding_restricted'));
  assert.ok(codes.has('weight_mismatch'));
});

test('2. Independent Localization Activation vs Font Rendering diagnostics separate English-text issues from tofu-glyph issues', () => {
  const locNoGeorgian = diagnoseLocalizationActivation({
    targetCulture: 'ka',
    locresBytesWritten: 256,
    locresEntriesWritten: 10,
    georgianEntriesCount: 0,
    pakPath: 'D:/Games/Test/Paks/~mods/Test_999_ka_P.pak',
  });
  assert.equal(locNoGeorgian.status, 'not_loaded');

  const locHealthy = diagnoseLocalizationActivation({
    targetCulture: 'ka',
    locresBytesWritten: 1024,
    locresEntriesWritten: 25,
    georgianEntriesCount: 25,
    pakMountPoint: '../../../',
    pakPath: 'D:/Games/Test/Paks/~mods/Test_999_ka_P.pak',
  });
  assert.equal(locHealthy.status, 'validated');
  assert.equal(locHealthy.cultureActivationStrategy, 'override_all');
  assert.equal(locHealthy.expectedLocresPath, 'Game/Content/Localization/Game/en/Game.locres');

  const locNewCulture = diagnoseLocalizationActivation({
    targetCulture: 'ka',
    locresBytesWritten: 1024,
    locresEntriesWritten: 25,
    georgianEntriesCount: 25,
    pakMountPoint: '../../../',
    pakPath: 'D:/Games/Test/Paks/~mods/Test_999_ka_P.pak',
    cultureActivationStrategy: 'new_culture',
  });
  assert.equal(locNewCulture.expectedLocresPath, 'Game/Content/Localization/Game/ka/Game.locres');
  assert.equal(locNewCulture.status, 'warning');

  const offlineFont: GameFontAsset = {
    id: 'f_offline',
    projectId: 'p1',
    name: 'BitmapHUD.uasset',
    internalPath: 'Content/Fonts/BitmapHUD.uasset',
    format: 'uasset',
    storageKind: 'offline_atlas',
    isOfflineAtlas: true,
    sizeBytes: 1000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'unsupported',
  };
  const runtimeFont: GameFontAsset = {
    id: 'f_runtime',
    projectId: 'p1',
    name: 'Roboto.ufont',
    internalPath: 'Content/Fonts/Roboto.ufont',
    format: 'ufont',
    storageKind: 'ufont_container',
    sizeBytes: 5000,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    status: 'needs_replacement',
  };

  assert.equal(computeFontCompatibility(offlineFont), 'unsupported');
  assert.equal(computeFontCompatibility(runtimeFont), 'full');

  const fDiagMissing = diagnoseFontRendering({ fonts: [runtimeFont, offlineFont] });
  assert.equal(fDiagMissing.status, 'not_applied');
  assert.equal(fDiagMissing.offlineAtlasCount, 1);

  const coverage = computeFontCoveragePct([{ ...runtimeFont, replacementFontId: 'u1' }, offlineFont], []);
  assert.equal(coverage, 100); // offline excluded from replaceable pool denominator
});

test('3. Bulk integration modes (selected, needs_georgian, all_compatible, force_all_compatible) skip Offline atlases and respect fallbacks', () => {
  const fonts: GameFontAsset[] = [
    {
      id: 'f1',
      projectId: 'p',
      name: 'MainUI.ufont',
      internalPath: 'Content/Fonts/MainUI.ufont',
      format: 'ufont',
      storageKind: 'ufont_container',
      sizeBytes: 100,
      usedInGame: true,
      hasGeorgianGlyphs: false,
      georgianCoveragePct: 0,
      missingCharsSample: [],
      status: 'needs_replacement',
    },
    {
      id: 'f2',
      projectId: 'p',
      name: 'FallbackKA.ttf',
      internalPath: 'Content/Fonts/FallbackKA.ttf',
      format: 'ttf',
      storageKind: 'standalone_sfnt',
      sizeBytes: 100,
      usedInGame: true,
      hasGeorgianGlyphs: true,
      georgianCoveragePct: 100,
      missingCharsSample: [],
      status: 'validated',
    },
    {
      id: 'f3',
      projectId: 'p',
      name: 'AtlasOffline.uasset',
      internalPath: 'Content/Fonts/AtlasOffline.uasset',
      format: 'uasset',
      storageKind: 'offline_atlas',
      isOfflineAtlas: true,
      sizeBytes: 100,
      usedInGame: true,
      hasGeorgianGlyphs: false,
      georgianCoveragePct: 0,
      missingCharsSample: [],
      status: 'unsupported',
    },
  ];

  // needs_georgian assigns f1 only, preserves f2 (has Georgian), skips f3 (offline)
  const rNeeds = applyBulkFontIntegration(fonts, 'u_custom', 'needs_georgian');
  assert.equal(rNeeds.appliedCount, 1);
  assert.equal(rNeeds.updated.find((f) => f.id === 'f1')?.replacementFontId, 'u_custom');
  assert.equal(rNeeds.updated.find((f) => f.id === 'f2')?.replacementFontId, undefined);
  assert.equal(rNeeds.updated.find((f) => f.id === 'f3')?.replacementFontId, undefined);
  assert.deepEqual(rNeeds.skippedUnsupported, ['AtlasOffline.uasset']);

  // force_all_compatible assigns f1 AND f2, still never replaces f3 (offline)
  const rForce = applyBulkFontIntegration(fonts, 'u_custom', 'force_all_compatible');
  assert.equal(rForce.appliedCount, 2);
  assert.equal(rForce.updated.find((f) => f.id === 'f1')?.replacementFontId, 'u_custom');
  assert.equal(rForce.updated.find((f) => f.id === 'f2')?.replacementFontId, 'u_custom');
  assert.equal(rForce.updated.find((f) => f.id === 'f3')?.replacementFontId, undefined);
});

test('4. User font library isolates copies, deduplicates SHA-256, rejects WOFF/corrupt, never mutates originals, and clears assignments on safe delete', () => {
  const root = makeTempDir('qg-ufonts-');
  const dataDir = path.join(root, 'data');
  const extDir = path.join(root, 'user-original');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(extDir, { recursive: true });

  const db = new QartuDatabase(dataDir);
  const proj = makeProject(root);
  db.saveProject(proj);

  const validBytes = buildSyntheticTtf({ familyName: 'BPG Arial', includeGeorgian: true, includeMtavruli: true });
  const extTtfPath = path.join(extDir, 'BPG_Arial.ttf');
  fs.writeFileSync(extTtfPath, validBytes);
  const woffPath = path.join(extDir, 'WebFont.woff2');
  fs.writeFileSync(woffPath, Buffer.from('wOF2dummy'));
  const corruptPath = path.join(extDir, 'Broken.ttf');
  fs.writeFileSync(corruptPath, Buffer.from('not-a-font'));

  const imp = importUserFontFilesFromDisk({
    dataDir,
    projectId: proj.id,
    filePaths: [extTtfPath, extTtfPath, woffPath, corruptPath],
    db,
  });

  assert.equal(imp.imported.length, 1);
  assert.equal(imp.skippedDuplicates.length, 1);
  assert.equal(imp.rejected.length, 2);
  assert.ok(imp.imported[0].storedPath.startsWith(path.join(dataDir, 'user-fonts')));

  // Safe preview bytes read inside confined root
  const prevBytes = readSafeFontPreviewBytes({ dataDir, storedPath: imp.imported[0].storedPath });
  assert.ok(prevBytes && prevBytes.byteLength === validBytes.byteLength);
  // Path outside confined roots is rejected cleanly
  assert.equal(readSafeFontPreviewBytes({ dataDir, storedPath: extTtfPath }), null);

  // Assign to a game font and delete user font -> original source untouched, assignment cleared
  db.saveFonts(proj.id, [
    {
      id: 'gf_1',
      projectId: proj.id,
      name: 'HUD.ttf',
      internalPath: 'Content/Fonts/HUD.ttf',
      format: 'ttf',
      sizeBytes: 100,
      usedInGame: true,
      hasGeorgianGlyphs: false,
      georgianCoveragePct: 0,
      missingCharsSample: [],
      status: 'assigned',
      replacementFontId: imp.imported[0].id,
    },
  ]);
  db.setFontAssignment(proj.id, 'gf_1', imp.imported[0].id);

  const delRes = deleteUserFontSafely({
    dataDir,
    projectId: proj.id,
    fontId: imp.imported[0].id,
    db,
  });
  assert.equal(delRes.deleted, true);
  assert.equal(delRes.clearedAssignments, 1);
  assert.equal(fs.existsSync(extTtfPath), true); // original source file preserved!
  assert.equal(db.getFonts(proj.id)[0].replacementFontId, undefined);
  db.close();
});

test('5. Game font rescan preserves assignments; rebuildAssignedFontsForBuild & createTestBuildToDisk produce validated fonts + manifests + backup sync', async () => {
  const root = makeTempDir('qg-fbuild-');
  const dataDir = path.join(root, 'data');
  const toolsDir = path.join(root, 'tools');
  const gameDir = path.join(root, 'GameRoot');
  const fontDir = path.join(gameDir, 'Game', 'Content', 'Fonts');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(toolsDir, { recursive: true });
  fs.mkdirSync(fontDir, { recursive: true });

  // Place real loose .ttf and Unreal .ufont container inside Game/Content/Fonts
  const latinOrig = buildSyntheticTtf({ familyName: 'OrigRoboto', includeGeorgian: false });
  fs.writeFileSync(path.join(fontDir, 'Roboto.ttf'), latinOrig);
  fs.writeFileSync(path.join(fontDir, 'Subtitle.ufont'), Buffer.concat([Buffer.from('UFONT_HDR'), latinOrig]));

  const db = new QartuDatabase(dataDir);
  const proj = makeProject(gameDir);
  db.saveProject(proj);

  const entries: TranslationEntry[] = [
    {
      id: 'e1',
      projectId: proj.id,
      filePath: 'Game.locres',
      namespace: 'UI',
      sourceKey: 'PLAY',
      sourceText: 'Play Game',
      translatedText: 'თამაშის დაწყება',
      sourceLang: 'en',
      targetLang: 'ka',
      assetType: 'locres',
      category: 'ui',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      tags: [],
      notes: '',
      bookmarked: false,
      lastModified: new Date().toISOString(),
      validationWarnings: [],
      history: [],
    },
  ];
  db.saveEntries(proj.id, entries);

  // Import Georgian replacement TTF into My Fonts
  const geoTtf = buildSyntheticTtf({
    familyName: 'NotoSansGeo',
    includeGeorgian: true,
    includeMtavruli: true,
    includeNuskhuri: true,
  });
  const { imported } = importUserFontBuffers({
    dataDir,
    projectId: proj.id,
    files: [{ fileName: 'NotoSansGeorgian.ttf', bytes: geoTtf }],
    projectTexts: ['თამაშის დაწყება'],
    db,
  });
  const userFont = imported[0];
  assert.ok(userFont);

  // Initial scan discovers both game fonts
  const scan1 = await scanAndExtractProjectFonts({
    dataDir,
    toolsDir,
    projectId: proj.id,
    gameDir,
    projectTexts: ['თამაშის დაწყება'],
    db,
  });
  assert.equal(scan1.fonts.length, 2);

  // Assign Georgian replacement to both discovered fonts & persist
  for (const gf of scan1.fonts) {
    db.setFontAssignment(proj.id, gf.id, userFont.id);
  }

  // Rescan must preserve persistent assignments!
  const scan2 = await scanAndExtractProjectFonts({
    dataDir,
    toolsDir,
    projectId: proj.id,
    gameDir,
    projectTexts: ['თამაშის დაწყება'],
    db,
  });
  assert.equal(scan2.fonts.length, 2);
  assert.ok(scan2.fonts.every((f) => f.replacementFontId === userFont.id));

  // Verify rebuildAssignedFontsForBuild writes & validates real SFNT outputs on staging dir
  const stageDir = path.join(root, 'stage');
  fs.mkdirSync(stageDir, { recursive: true });
  const rebuilt = await rebuildAssignedFontsForBuild({
    dataDir,
    db,
    toolsDir,
    projectId: proj.id,
    fonts: scan2.fonts,
    stageDir,
    gameDir,
  });
  assert.equal(rebuilt.replacements.length, 2);
  assert.ok(rebuilt.replacements.every((e) => e.validated));
  assert.ok(fs.existsSync(path.join(stageDir, 'Game', 'Content', 'Fonts', 'Roboto.ttf')));
  assert.ok(fs.existsSync(path.join(stageDir, 'Game', 'Content', 'Fonts', 'Subtitle.ufont')));
  // Re-read rebuilt .ufont confirms valid Georgian SFNT glyphs
  const rebuiltUfontCheck = inspectFontBinary(fs.readFileSync(path.join(stageDir, 'Game', 'Content', 'Fonts', 'Subtitle.ufont')));
  assert.equal(rebuiltUfontCheck.valid, true);
  assert.equal(rebuiltUfontCheck.mkhedruliComplete, true);

  // Full PAK-stage font diagnosis reports 'full' when rebuilt fonts are validated
  const pakFontDiag = diagnoseFontRendering({
    fonts: scan2.fonts,
    replacements: rebuilt.replacements,
    userFonts: [userFont],
    dryRun: false,
  });
  assert.equal(pakFontDiag.status, 'full');
  assert.equal(pakFontDiag.validatedRebuiltCount, 2);

  // Run full createTestBuildToDisk (loose .locres) + buildRealPatchToDisk + backup + restore
  const testRes = await createTestBuildToDisk({
    projectId: proj.id,
    projectName: proj.name,
    testBuildsRoot: path.join(root, 'builds'),
    toolsDir,
    entries,
    config: {
      projectId: proj.id,
      format: 'locres',
      includeAiDrafts: true,
      includeNeedsReview: true,
      deployToGame: false,
      workflowStage: 'build',
    },
    targetLang: 'ka',
    existingBuildsCount: 0,
    dataDir,
    gameDir,
    fonts: scan2.fonts,
    db,
    project: proj,
  });
  assert.equal(testRes.validationPassed, true);
  assert.equal(testRes.localizationDiagnosis?.status, 'validated');
  assert.equal(testRes.fontDiagnosis?.status, 'partial');
  assert.equal(testRes.fontCoveragePct, 100);

  // Also test buildRealPatchToDisk & backup restore assignment preservation
  const realBuild = buildRealPatchToDisk({
    projectId: proj.id,
    buildsRoot: path.join(root, 'real-builds'),
    entries,
    format: 'locres',
    dryRun: false,
    targetLang: 'ka',
    fonts: scan2.fonts,
    userFonts: [userFont],
    project: proj,
  });
  assert.equal(realBuild.validationPassed, true);
  assert.equal(realBuild.fontCoveragePct, 100);
  assert.ok(realBuild.warnings.some((w) => w.includes('.pak')));

  const backupRes = createProjectBackup({
    db,
    projectBackupsRoot: path.join(root, 'backups'),
    projectId: proj.id,
    trigger: 'manual',
    notes: 'font assignment test',
  });
  // Wipe assignments then restore backup -> assignment returns!
  for (const gf of scan2.fonts) db.setFontAssignment(proj.id, gf.id, null);
  restoreProjectBackup({ db, backupId: backupRes.backup.id, projectBackupsRoot: path.join(root, 'backups') });
  const restoredAssigns = db.getFontAssignments(proj.id);
  assert.equal(Object.keys(restoredAssigns).length, 2);

  db.close();
});

test('6. Partial font replacement flags unreplaced font names and uncovered screens (e.g., settings, pause)', () => {
  const menuFont: GameFontAsset = {
    id: 'f_menu',
    projectId: 'p1',
    name: 'MenuSans.ufont',
    internalPath: 'Game/Content/UI/Fonts/MenuSans.ufont',
    format: 'ufont',
    storageKind: 'ufont_container',
    sizeBytes: 2048,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: ['ა'],
    status: 'assigned',
    replacementFontId: 'u_geo_1',
    referencedCategories: ['menu', 'subtitle'],
  };

  const settingsFont: GameFontAsset = {
    id: 'f_settings',
    projectId: 'p1',
    name: 'SettingsMono.ufont',
    internalPath: 'Game/Content/UI/Settings/SettingsMono.ufont',
    format: 'ufont',
    storageKind: 'ufont_container',
    sizeBytes: 2048,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: ['ა'],
    status: 'needs_replacement',
    referencedCategories: ['settings', 'pause'],
  };

  const diag = diagnoseFontRendering({
    fonts: [menuFont, settingsFont],
    replacements: [
      {
        gameFontId: 'f_menu',
        gameFontName: 'MenuSans.ufont',
        originalInternalPath: 'Game/Content/UI/Fonts/MenuSans.ufont',
        originalFormat: 'ufont',
        replacementFontId: 'u_geo_1',
        replacementFontName: 'NotoSansGeorgian.ttf',
        replacementFormat: 'ttf',
        outputRelativePath: 'Game/Content/UI/Fonts/MenuSans.ufont',
        rebuiltMethod: 'ufont_sfnt_replace',
        validated: true,
      },
    ],
    dryRun: false,
  });

  assert.equal(diag.status, 'partial');
  assert.equal(diag.integratedCount, 1);
  assert.equal(diag.remainingOriginalCount, 1);
  assert.deepEqual(diag.unreplacedFontNames, ['SettingsMono.ufont']);
  assert.ok(diag.uncoveredScreens?.includes('settings'));
  assert.ok(diag.uncoveredScreens?.includes('pause'));
  assert.ok(diag.warningsEn.some((w) => w.includes('SettingsMono.ufont')));
  assert.ok(diag.warningsKa.some((w) => w.includes('SettingsMono.ufont')));
});

test('7. CompositeFont never fabricates fake validated .ufont; 8-stage font diagnostics stays honest', async () => {
  const root = makeTempDir('qg-comp-');
  const dataDir = path.join(root, 'data');
  const toolsDir = path.join(root, 'tools');
  const stageDir = path.join(root, 'stage');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(toolsDir, { recursive: true });
  fs.mkdirSync(stageDir, { recursive: true });

  const db = new QartuDatabase(dataDir);
  const proj = makeProject(path.join(root, 'GameRoot'));
  db.saveProject(proj);

  const geoTtf = buildSyntheticTtf({
    familyName: 'NotoSansGeo',
    includeGeorgian: true,
    includeMtavruli: true,
  });
  const { imported } = importUserFontBuffers({
    dataDir,
    projectId: proj.id,
    files: [{ fileName: 'NotoSansGeorgian.ttf', bytes: geoTtf }],
    db,
  });
  const uf = imported[0];
  assert.ok(uf);

  const compositeFont: GameFontAsset = {
    id: 'g_comp',
    projectId: proj.id,
    name: 'Roboto',
    assetName: 'Roboto',
    internalPath: 'IHaveNoChange/Content/5_UI/Roboto.uasset',
    format: 'composite',
    unrealClass: 'CompositeFont',
    storageKind: 'composite_font',
    sizeBytes: 4096,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: ['ა'],
    status: 'assigned',
    replacementFontId: uf.id,
    compositeSubFaces: [{ name: 'Roboto-Regular', isPrimary: true }],
    referencedByAssets: ['IHaveNoChange/Content/5_UI/WBP_Settings.uasset'],
    referencedCategories: ['settings'],
  };

  const rebuilt = await rebuildAssignedFontsForBuild({
    dataDir,
    toolsDir,
    stageDir,
    projectId: proj.id,
    fonts: [compositeFont],
    db,
    project: proj,
    projectRootPrefix: 'IHaveNoChange',
  });

  assert.equal(rebuilt.replacements.length, 1);
  assert.equal(rebuilt.replacements[0].validated, false);
  assert.equal(rebuilt.replacements[0].rebuiltMethod, 'skipped_unsupported');
  assert.equal(rebuilt.stagedRelativeFiles.length, 0);
  assert.equal(fs.existsSync(path.join(stageDir, 'IHaveNoChange', 'Content', '5_UI', 'Roboto.ufont')), false);

  const report = diagnoseFontRendering({
    fonts: [compositeFont],
    replacements: rebuilt.replacements,
    userFonts: [uf],
    pakVerification: {
      reopened: true,
      pakPath: 'zzz_test_P.pak',
      entryCount: 2,
      locresPaths: ['IHaveNoChange/Content/Localization/Game/en/Game.locres'],
      fontPaths: [],
      duplicatePaths: [],
      unexpectedRoots: [],
      missingExpectedPaths: [],
    },
    inGameVerified: false,
    dryRun: false,
  });

  assert.equal(report.status, 'partial');
  assert.equal(report.fontVerificationStages?.length, 8);
  assert.equal(report.inGameVerified, false);
  assert.equal(report.fontVerificationStages?.find((s) => s.id === 'in_game_verified')?.status, 'pending');
  assert.equal(report.fontVerificationStages?.find((s) => s.id === 'archive_verified')?.status, 'warning');
  assert.ok((report.compositeUnmappedWarnings?.length ?? 0) > 0);
  db.close();
});

test('8. Live project compatibility ignores untranslated English source text and catches missing Mtavruli uppercase', async () => {
  const { evaluateLiveProjectCharCoverage, extractTranslatedProjectTexts } = await import('../src/shared/fontAnalyzer.ts');

  const noMtavruliTtf = buildSyntheticTtf({
    familyName: 'MkhedruliOnly',
    includeGeorgian: true,
    includeMtavruli: false,
  });
  const inspNoMtavruli = inspectFontBinary(noMtavruliTtf);

  const entries: TranslationEntry[] = [
    {
      id: 't1',
      projectId: 'p1',
      filePath: 'Game.locres',
      namespace: 'Settings',
      sourceKey: 'HDR',
      sourceText: 'GRAPHICS',
      translatedText: 'ᲒᲠᲐᲤᲘᲙᲐ', // Mtavruli uppercase
      sourceLang: 'en',
      targetLang: 'ka',
      assetType: 'locres',
      category: 'ui',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      tags: [],
      notes: '',
      bookmarked: false,
      lastModified: '',
      validationWarnings: [],
      history: [],
    },
    {
      id: 't2',
      projectId: 'p1',
      filePath: 'Game.locres',
      namespace: 'Debug',
      sourceKey: 'RAW',
      sourceText: 'DebugOnly§¶•',
      translatedText: '',
      sourceLang: 'en',
      targetLang: 'ka',
      assetType: 'locres',
      category: 'ui',
      status: 'untranslated',
      translationSource: 'manual',
      aiGenerated: false,
      tags: [],
      notes: '',
      bookmarked: false,
      lastModified: '',
      validationWarnings: [],
      history: [],
    },
  ];

  const translatedTexts = extractTranslatedProjectTexts(entries);
  assert.deepEqual(translatedTexts, ['ᲒᲠᲐᲤᲘᲙᲐ']);

  const liveNoMtavruli = evaluateLiveProjectCharCoverage(entries, inspNoMtavruli);
  assert.equal(liveNoMtavruli.hasMtavruliCharsInProject, true);
  assert.equal(liveNoMtavruli.mtavruliSupported, false);
  assert.ok(liveNoMtavruli.coveragePct !== null && liveNoMtavruli.coveragePct < 100);
  assert.equal(liveNoMtavruli.affectedEntriesCount, 1);

  const fullTtf = buildSyntheticTtf({
    familyName: 'FullGeo',
    includeGeorgian: true,
    includeMtavruli: true,
  });
  const inspFull = inspectFontBinary(fullTtf, translatedTexts);
  const liveFull = evaluateLiveProjectCharCoverage(entries, inspFull);
  assert.equal(liveFull.coveragePct, 100);
  assert.equal(liveFull.mtavruliSupported, true);
  assert.equal(liveFull.missingChars.length, 0);
});

test('9. 33-font inventory persistence and partial rescan safety test', async () => {
  const tmpDir = makeTempDir('qg-font-inv-');
  const db = new QartuDatabase(tmpDir);
  await db.init();

  const proj = makeProject(tmpDir);
  db.saveProject(proj);

  // Generate 33 synthetic initial fonts
  const initialFonts: GameFontAsset[] = Array.from({ length: 33 }, (_, i) => ({
    id: `gfont_item_${i + 1}`,
    projectId: proj.id,
    name: `FontAsset_${i + 1}`,
    assetName: `FontAsset_${i + 1}`,
    internalPath: `Game/Content/Fonts/Font_${i + 1}.uasset`,
    format: 'uasset' as const,
    sizeBytes: 1024,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: ['ა', 'ბ'],
    status: 'needs_replacement' as const,
    assetCategory: 'game' as const,
    unrealClass: 'FontFace',
    storageKind: 'embedded_fontface',
  }));

  db.saveFonts(proj.id, initialFonts);
  assert.equal(db.getFonts(proj.id).length, 33);

  // Assign replacement to font #1 and #5
  db.setFontAssignment(proj.id, 'gfont_item_1', 'ufont_custom_abc');
  db.setFontAssignment(proj.id, 'gfont_item_5', 'ufont_custom_abc');

  const assignedFonts = db.getFonts(proj.id).map((f) => ({
    ...f,
    replacementFontId: db.getFontAssignments(proj.id)[f.id],
  }));

  // Re-save with partial scan (only 5 fonts rediscovered, e.g. items 1, 2, 3, 4, 5)
  const partialScannedFonts = assignedFonts.slice(0, 5);
  db.saveFonts(proj.id, partialScannedFonts);

  // Inventory count must still be 33 (stale items retained), and assignments preserved
  const finalInventory = db.getFonts(proj.id);
  assert.equal(finalInventory.length, 33);
  assert.equal(finalInventory.find((f) => f.id === 'gfont_item_1')?.replacementFontId, 'ufont_custom_abc');
  assert.equal(finalInventory.find((f) => f.id === 'gfont_item_5')?.replacementFontId, 'ufont_custom_abc');

  db.close();
});

test('10. Global My Fonts migration deduplicates legacy project fonts, survives project deletion, tracks cross-project usage, and restores missing global fonts from backup', async () => {
  const root = makeTempDir('qg-global-fonts-');
  const dataDir = path.join(root, 'data');
  const backupsRoot = path.join(dataDir, 'project_backups');
  const db = new QartuDatabase(dataDir);
  await db.init();

  const projA: GameProject = { ...makeProject(path.join(root, 'GameA')), id: 'proj_A', name: 'Game Alpha' };
  const projB: GameProject = { ...makeProject(path.join(root, 'GameB')), id: 'proj_B', name: 'Game Beta' };
  db.saveProject(projA);
  db.saveProject(projB);

  const sharedBytes = buildSyntheticTtf({ familyName: 'SharedGeo', includeGeorgian: true, includeMtavruli: true });
  const uniqueBytes = buildSyntheticTtf({ familyName: 'UniqueGeo', includeGeorgian: true, includeMtavruli: false });
  const sharedSha = crypto.createHash('sha256').update(sharedBytes).digest('hex').toLowerCase();
  const uniqueSha = crypto.createHash('sha256').update(uniqueBytes).digest('hex').toLowerCase();

  const legacyDirA = path.join(dataDir, 'user-fonts', 'proj_A');
  const legacyDirB = path.join(dataDir, 'user-fonts', 'proj_B');
  fs.mkdirSync(legacyDirA, { recursive: true });
  fs.mkdirSync(legacyDirB, { recursive: true });

  const legacyPathSharedA = path.join(legacyDirA, 'SharedGeo_A.ttf');
  const legacyPathUniqueA = path.join(legacyDirA, 'UniqueGeo_A.ttf');
  const legacyPathSharedB = path.join(legacyDirB, 'SharedGeo_B.ttf');
  fs.writeFileSync(legacyPathSharedA, sharedBytes);
  fs.writeFileSync(legacyPathUniqueA, uniqueBytes);
  fs.writeFileSync(legacyPathSharedB, sharedBytes);

  db.saveUserFont({
    id: 'uf_shared_a',
    projectId: 'proj_A',
    name: 'SharedGeo',
    fileName: 'SharedGeo_A.ttf',
    storedPath: legacyPathSharedA,
    format: 'ttf',
    sha256: sharedSha,
    sizeBytes: sharedBytes.byteLength,
    license: 'OFL',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: inspectFontBinary(sharedBytes),
  });
  db.saveUserFont({
    id: 'uf_unique_a',
    projectId: 'proj_A',
    name: 'UniqueGeo',
    fileName: 'UniqueGeo_A.ttf',
    storedPath: legacyPathUniqueA,
    format: 'ttf',
    sha256: uniqueSha,
    sizeBytes: uniqueBytes.byteLength,
    license: 'OFL',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: inspectFontBinary(uniqueBytes),
  });
  db.saveUserFont({
    id: 'uf_shared_b',
    projectId: 'proj_B',
    name: 'SharedGeo Copy',
    fileName: 'SharedGeo_B.ttf',
    storedPath: legacyPathSharedB,
    format: 'ttf',
    sha256: sharedSha,
    sizeBytes: sharedBytes.byteLength,
    license: 'OFL',
    redistributable: true,
    addedAt: new Date().toISOString(),
    inspection: inspectFontBinary(sharedBytes),
  });

  db.saveFonts('proj_A', [
    {
      id: 'gf_a1',
      projectId: 'proj_A',
      name: 'HUD_A.ttf',
      internalPath: 'GameA/Content/Fonts/HUD.ttf',
      format: 'ttf',
      sizeBytes: 100,
      usedInGame: true,
      hasGeorgianGlyphs: false,
      georgianCoveragePct: 0,
      missingCharsSample: [],
      status: 'assigned',
      replacementFontId: 'uf_shared_a',
    },
  ]);
  db.setFontAssignment('proj_A', 'gf_a1', 'uf_shared_a');

  db.saveFonts('proj_B', [
    {
      id: 'gf_b1',
      projectId: 'proj_B',
      name: 'Subtitle_B.ttf',
      internalPath: 'GameB/Content/Fonts/Subtitle.ttf',
      format: 'ttf',
      sizeBytes: 100,
      usedInGame: true,
      hasGeorgianGlyphs: false,
      georgianCoveragePct: 0,
      missingCharsSample: [],
      status: 'assigned',
      replacementFontId: 'uf_shared_b',
    },
  ]);
  db.setFontAssignment('proj_B', 'gf_b1', 'uf_shared_b');

  // 1. Run idempotent migration to global library
  const mig1 = migrateProjectUserFontsToGlobal({ dataDir, db });
  assert.equal(mig1.migratedCount, 2);
  assert.equal(mig1.deduplicatedCount, 1);
  assert.ok(mig1.remappedAssignments >= 1);

  const globalDir = path.join(dataDir, 'user-fonts', GLOBAL_USER_FONTS_PROJECT_ID);
  const globalFonts = db.getUserFonts();
  assert.equal(globalFonts.length, 2);
  assert.ok(globalFonts.every((u) => u.projectId === GLOBAL_USER_FONTS_PROJECT_ID));
  assert.ok(globalFonts.every((u) => u.storedPath && u.storedPath.startsWith(globalDir + path.sep) && fs.existsSync(u.storedPath)));

  const survivingShared = globalFonts.find((u) => u.sha256 === sharedSha);
  assert.ok(survivingShared);

  // Both projects' assignments must be unified onto the single surviving global ID
  assert.equal(db.getFontAssignments('proj_A').gf_a1, survivingShared.id);
  assert.equal(db.getFontAssignments('proj_B').gf_b1, survivingShared.id);
  assert.equal(db.getFonts('proj_A')[0].replacementFontId, survivingShared.id);
  assert.equal(db.getFonts('proj_B')[0].replacementFontId, survivingShared.id);

  // Re-running migration must be a complete no-op
  const mig2 = migrateProjectUserFontsToGlobal({ dataDir, db });
  assert.equal(mig2.migratedCount, 0);
  assert.equal(mig2.deduplicatedCount, 0);
  assert.equal(mig2.remappedAssignments, 0);

  // 2. Cross-project usage tracks both Game Alpha and Game Beta
  const usage = getGlobalFontUsage({ db });
  assert.equal(usage[survivingShared.id]?.totalAssignments, 2);
  assert.equal(usage[survivingShared.id]?.projects.length, 2);

  // 3. Deleting Game Alpha must NEVER delete global My Fonts
  db.deleteProject('proj_A');
  assert.equal(db.getUserFonts().length, 2);
  const usageAfterDelete = getGlobalFontUsage({ db });
  assert.equal(usageAfterDelete[survivingShared.id]?.totalAssignments, 1);
  assert.equal(usageAfterDelete[survivingShared.id]?.projects[0]?.projectId, 'proj_B');

  // 4. Backup snapshots global fonts and restores missing binaries while deduplicating existing ones
  const bkp = createProjectBackup({
    db,
    projectBackupsRoot: backupsRoot,
    projectId: 'proj_B',
    trigger: 'manual',
    notes: 'global font backup test',
  });
  assert.equal(bkp.created, true);

  if (survivingShared.storedPath && fs.existsSync(survivingShared.storedPath)) {
    fs.unlinkSync(survivingShared.storedPath);
  }
  db.deleteUserFont(survivingShared.id);
  assert.equal(db.getUserFonts().length, 1);

  const restored = restoreProjectBackup({
    db,
    projectBackupsRoot: backupsRoot,
    dataDir,
    backupId: bkp.backup.id,
  });
  assert.equal(restored.ok, true);
  assert.equal(restored.restoredGlobalFonts, 1);
  assert.equal(db.getUserFonts().length, 2);
  const restoredShared = db.getUserFonts().find((u) => u.sha256 === sharedSha)!;
  assert.ok(restoredShared.storedPath && fs.existsSync(restoredShared.storedPath));

  // Second restore when global font already exists must deduplicate cleanly (0 extra files/records)
  const restoredAgain = restoreProjectBackup({
    db,
    projectBackupsRoot: backupsRoot,
    dataDir,
    backupId: bkp.backup.id,
  });
  assert.equal(restoredAgain.ok, true);
  assert.equal(restoredAgain.restoredGlobalFonts, 0);
  assert.equal(db.getUserFonts().length, 2);

  // 5. Global safe deletion clears assignments across ALL remaining projects cleanly
  const safeDel = deleteUserFontSafely({
    dataDir,
    fontId: restoredShared.id,
    db,
  });
  assert.equal(safeDel.deleted, true);
  assert.equal(safeDel.clearedAssignments, 1);
  assert.equal(db.getFonts('proj_B')[0].replacementFontId, undefined);

  db.close();
});




