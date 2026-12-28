import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectPakFooter, inspectPakV11Structure } from '../electron/services/aesKeyService.js';
import {
  normalizeUnrealArchiveExtractPath,
  validateArchiveEntryPath,
} from '../electron/services/archiveService.js';
import {
  autoAnalyzeAndExtractGame,
  classifyArchiveEntryForExtraction,
  isBlueprintPackagePath,
  normalizeVirtualArchivePath,
} from '../electron/services/autoExtractPipeline.js';
import { detectGameLanguages, parseLocmetaCultures } from '../electron/services/languageDetector.js';
import { classifyAssetOwnership } from '../electron/services/locresTargetDiscovery.js';
import {
  buildUeAdaptiveExtractionPlan,
  detectUnrealProjectRootAdaptive,
} from '../electron/services/ueAdaptivePlanner.js';
import { extractAssetsFromDisk } from '../electron/services/assetExtractor.js';
import {
  hasLocmetaMagic,
  inspectLocmetaHeader,
  LOCMETA_LEGACY_WRONG_MAGIC_WORD0,
  LOCMETA_MAGIC,
  LOCMETA_MAGIC_GUID,
  LocmetaParseError,
  parseLocmeta,
  writeLocmetaV0,
  writeLocmetaV1,
  writeLocmetaV2,
} from '../src/shared/parsers/locmetaParser.js';
import {
  LOCRES_MAGIC,
  mergeTranslationsIntoSourceLocres,
  parseLocres,
  ueStrCrc32,
  writeLocresCompactV1,
  writeLocresLegacyV0,
  writeLocresOptimizedV2,
  writeLocresOptimizedV3,
} from '../src/shared/parsers/locresParser.js';
import {
  deduplicateLocEntries,
  shouldIncludeEntryInPrimaryQueue,
} from '../src/shared/parsers/locEntryValidator.js';
import {
  buildLocalizationOutputPreview,
  determineProjectRootPrefix,
  resolveTargetUeModsDir,
} from '../src/shared/localizationDiagnostics.js';
import {
  createTestBuildToDisk,
  stageLocalizationTargetsToDir,
} from '../electron/services/patchService.js';
import type { ArchiveEntry, GameProject, TranslationEntry } from '../src/shared/types.js';

function makeArchiveEntry(rawPath: string): ArchiveEntry {
  const clean = rawPath.replace(/\\/g, '/');
  return {
    path: clean,
    name: path.posix.basename(clean),
    directory: path.posix.dirname(clean),
    sizeBytes: 4096,
    compressed: false,
    extension: path.posix.extname(clean).toLowerCase(),
  };
}

function buildSyntheticPakV11Buffer(options?: { encrypted?: boolean; compression?: string[] }): Buffer {
  // Minimal payload + FPakInfo v11 footer (221 bytes at EOF)
  const payload = Buffer.alloc(64, 0x20);
  const footer = Buffer.alloc(221, 0);
  // 0..16 EncryptionKeyGuid (non-zero if encrypted)
  if (options?.encrypted) {
    footer[0] = 0xaa;
    footer[15] = 0xbb;
  }
  // 16 bEncryptedIndex
  footer[16] = options?.encrypted ? 1 : 0;
  // 17..21 Magic 0x5A6F12E1 LE
  footer.writeUInt32LE(0x5a6f12e1, 17);
  // 21..25 Version = 11
  footer.writeUInt32LE(11, 21);
  // 25..33 IndexOffset
  footer.writeBigInt64LE(64n, 25);
  // 33..41 IndexSize
  footer.writeBigInt64LE(128n, 33);
  // 41..61 IndexHash (20 bytes zero)
  // 61..221 CompressionMethods (5 slots x 32 bytes)
  const methods = options?.compression ?? ['Zlib', 'Oodle'];
  for (let i = 0; i < Math.min(5, methods.length); i += 1) {
    footer.write(methods[i], 61 + i * 32, 31, 'ascii');
  }
  return Buffer.concat([payload, footer]);
}

function buildLocmetaV0Buffer(nativeCulture: string, nativeLocRes: string): Buffer {
  return Buffer.from(writeLocmetaV0({ nativeCulture, nativeLocRes }));
}

// =============================================================================
// PART 1: Marie's Room Reference Fixture Suite (Synthetic Match to Part A Spec)
// =============================================================================

test("Synthetic Marie's Room reference fixture: binary PAK v11, 26-item inventory, MoonFlower.ufont guard, .locmeta v1 + .locres v3 (464 records / 428 unique values) & 6-concept culture separation", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-mr-ref-'));
  try {
    // Intentionally name the root directory "Marie's Room" to verify we NEVER rely on naive title sanitization!
    const gameDir = path.join(tmp, "Marie's Room");
    const toolsDir = path.join(tmp, 'Tools');
    const workspaceRoot = path.join(tmp, 'Workspace');
    fs.mkdirSync(workspaceRoot, { recursive: true });

    // 1. Inspect synthetic PAK v11 container matching reference footer metadata
    const paksDir = path.join(gameDir, 'MariesRoom', 'Content', 'Paks');
    fs.mkdirSync(paksDir, { recursive: true });
    const pakPath = path.join(paksDir, 'MariesRoom-WindowsNoEditor.pak');
    fs.writeFileSync(pakPath, buildSyntheticPakV11Buffer({ encrypted: false, compression: ['Zlib'] }));
    const pakFooter = inspectPakFooter(pakPath);
    assert.equal(pakFooter.isPak, true);
    assert.equal(pakFooter.version, 11);
    assert.equal(pakFooter.hasEncryptionFlag, false);
    assert.equal(pakFooter.indexOffset, 64);
    assert.equal(pakFooter.indexSize, 128);
    assert.deepEqual(pakFooter.compressionMethods, ['Zlib']);
    assert.equal(pakFooter.footerSize, 221);

    // Also add Shipping exe marker matching real UE layout
    const win64Dir = path.join(gameDir, 'MariesRoom', 'Binaries', 'Win64');
    fs.mkdirSync(win64Dir, { recursive: true });
    fs.writeFileSync(path.join(win64Dir, 'MariesRoom-Win64-Shipping.exe'), Buffer.from('MZ'));

    // 2. Verify full 26-item reference inventory classification & font-under-Blueprints protection
    const referencePaths26 = [
      // 6 Engine .ufont
      'Engine/Content/EngineFonts/Faces/DroidSansFallback.ufont',
      'Engine/Content/EngineFonts/Faces/RobotoBold.ufont',
      'Engine/Content/EngineFonts/Faces/RobotoItalic.ufont',
      'Engine/Content/EngineFonts/Faces/RobotoLight.ufont',
      'Engine/Content/EngineFonts/Faces/RobotoRegular.ufont',
      'Engine/Content/EngineFonts/Faces/RobotoThin.ufont',
      // 14 Engine .ttf (including nested Slate/Old/Tiles/Roboto-Bold.ttf)
      'Engine/Content/Slate/Fonts/DroidSansFallback.ttf',
      'Engine/Content/Slate/Fonts/DroidSansMono.ttf',
      'Engine/Content/Slate/Fonts/NanumGothic.ttf',
      'Engine/Content/Slate/Fonts/Roboto-Black.ttf',
      'Engine/Content/Slate/Fonts/Roboto-BlackItalic.ttf',
      'Engine/Content/Slate/Fonts/Roboto-Bold.ttf',
      'Engine/Content/Slate/Fonts/Roboto-BoldItalic.ttf',
      'Engine/Content/Slate/Fonts/Roboto-Italic.ttf',
      'Engine/Content/Slate/Fonts/Roboto-Light.ttf',
      'Engine/Content/Slate/Fonts/Roboto-LightItalic.ttf',
      'Engine/Content/Slate/Fonts/Roboto-Medium.ttf',
      'Engine/Content/Slate/Fonts/Roboto-MediumItalic.ttf',
      'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
      'Engine/Content/Slate/Old/Tiles/Roboto-Bold.ttf',
      // 4 Game .ufont under Blueprints/UI/UIArt/ (MUST NOT be treated as Blueprint packages!)
      'MariesRoom/Content/Blueprints/UI/UIArt/MoonFlower.ufont',
      'MariesRoom/Content/Blueprints/UI/UIArt/MoonFlowerBold.ufont',
      'MariesRoom/Content/Blueprints/UI/UIArt/Roboto-Light.ufont',
      'MariesRoom/Content/Blueprints/UI/UIArt/Roboto-Medium.ufont',
      // Game localization files
      'MariesRoom/Content/Localization/Game/Game.locmeta',
      'MariesRoom/Content/Localization/Game/en/Game.locres',
    ];
    assert.equal(referencePaths26.length, 26);

    for (const raw of referencePaths26.map((p) => `../../../${p}`)) {
      const norm = normalizeVirtualArchivePath(raw, '../../../');
      assert.equal(norm.startsWith('..'), false);
      if (norm.endsWith('.ufont')) {
        // Crucial regression guard: Blueprints/UI/UIArt/*.ufont is a font, NOT a Blueprint package
        assert.equal(isBlueprintPackagePath(norm), false, `Expected ${norm} NOT to be classified as Blueprint package`);
        const cls = classifyArchiveEntryForExtraction(
          makeArchiveEntry(raw),
          'localization_and_fonts',
          new Set(),
          new Set(),
          { mountPoint: '../../../' },
        );
        assert.equal(cls.include, true);
        assert.equal(cls.reason, 'font_resource');
      }
    }

    // 3. Build binary .locmeta v1 & .locres v3 matching 464 records / 428 unique Georgian values under empty root namespace
    const locmetaPath = path.join(gameDir, 'MariesRoom', 'Content', 'Localization', 'Game', 'Game.locmeta');
    fs.mkdirSync(path.dirname(locmetaPath), { recursive: true });
    fs.writeFileSync(
      locmetaPath,
      writeLocmetaV1({
        nativeCulture: 'en',
        nativeLocRes: 'en/Game.locres',
        compiledCultures: ['en'],
      }),
    );

    const locresEntries = Array.from({ length: 464 }, (_, i) => {
      // First 428 have unique values; remaining 36 intentionally share values across distinct keys (464 records, 428 unique values)
      const valIdx = i < 428 ? i + 1 : (i - 428) + 1;
      const value = `მარის ოთახი სტრიქონი ნომერი ${valIdx}`;
      return {
        namespace: '', // Empty root namespace matching Marie's Room reference!
        key: `MR_KEY_${String(i + 1).padStart(4, '0')}`,
        sourceStringHash: ueStrCrc32(`Source text ${valIdx}`),
        value,
      };
    });
    const locresBytes = writeLocresOptimizedV3(locresEntries);
    const parsedLocres = parseLocres(locresBytes);
    assert.equal(parsedLocres.version, 3);
    assert.equal(parsedLocres.entries.length, 464);
    assert.equal(parsedLocres.uniqueValueCount, 428);

    const locresPath = path.join(gameDir, 'MariesRoom', 'Content', 'Localization', 'Game', 'en', 'Game.locres');
    fs.mkdirSync(path.dirname(locresPath), { recursive: true });
    fs.writeFileSync(locresPath, locresBytes);

    // 4. Run full extraction pipeline
    const res = await autoAnalyzeAndExtractGame({
      projectId: 'mr_ref_fixture',
      gameDir,
      toolsDir,
      workspaceRoot,
      profile: 'localization_and_fonts',
      targetLanguage: 'ka',
    });

    // All 464 records MUST enter the queue cleanly (zero false Georgian-in-en rejection!)
    assert.equal(res.entries.length, 464);
    assert.equal(res.summary.recordCount, 464);
    assert.equal(res.summary.uniqueTextCount, 428);
    assert.equal(res.summary.selectedPrimaryCulture, 'en');
    assert.equal(res.summary.adaptivePlan?.detectedProjectRoot, 'MariesRoom');
    assert.equal(res.summary.adaptivePlan?.primaryStrategy, 'localization_target_first');
    assert.equal(res.summary.adaptivePlan?.incompleteCoverageWarning, undefined);

    // 6-concept culture separation verification
    const cc = res.summary.adaptivePlan?.cultureContext;
    assert.ok(cc);
    assert.deepEqual(cc.physicalFolderCultures, ['en']);
    assert.deepEqual(cc.locmetaNativeCultures, ['en']);
    assert.deepEqual(cc.compiledCultures, ['en']);
    assert.equal(cc.userTargetLanguage, 'ka');
    assert.equal(cc.detectedTextScript, 'georgian');

    // LocMeta association verification
    assert.equal(res.summary.locmetaFiles?.length, 1);
    assert.equal(res.summary.locmetaFiles?.[0].version, 1);
    assert.equal(res.summary.locmetaFiles?.[0].nativeCulture, 'en');
    assert.equal(res.summary.locmetaFiles?.[0].nativeLocRes, 'en/Game.locres');
    assert.deepEqual(res.summary.locmetaFiles?.[0].compiledCultures, ['en']);
    assert.equal(res.summary.locmetaFiles?.[0].associatedLocresPaths.length, 1);

    // Verify sourceStringHash preserved
    assert.equal(res.entries[0].sourceHash, ueStrCrc32('Source text 1'));

    // Verify project root prefix never falls back to sanitized title when detectedProjectRoot/paths exist
    assert.equal(determineProjectRootPrefix({ ...res.projectPatch, name: "Marie's Room" } as GameProject), 'MariesRoom');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// =============================================================================
// PART 2: Universal UE4/UE5 Adaptive Discovery & Packaging Tests
// =============================================================================

test('locmetaParser validates standard UE LocMetaMagic GUID, supports v0/v1/v2 & UTF-16LE FStrings, and rejects legacy wrong 0xA14C4F43 signature with hex diagnostics', () => {
  // 1. Verify exact 16-byte on-disk magic & 4 LE FGuid words
  assert.deepEqual(
    Array.from(LOCMETA_MAGIC),
    [0x4f, 0xee, 0x4c, 0xa1, 0x68, 0x48, 0x55, 0x83, 0x6c, 0x4c, 0x46, 0xbd, 0x70, 0xda, 0x50, 0x7c],
  );
  assert.deepEqual([...LOCMETA_MAGIC_GUID], [0xa14cee4f, 0x83554868, 0xbd464c6c, 0x7c50da70]);

  // 2. Valid v0, v1, v2 (isUGC=true/false)
  const v0Bin = buildLocmetaV0Buffer('en', 'en/UI.locres');
  assert.equal(hasLocmetaMagic(v0Bin), true);
  const parsedV0 = parseLocmeta(v0Bin);
  assert.equal(parsedV0.version, 0);
  assert.equal(parsedV0.nativeCulture, 'en');
  assert.deepEqual(parsedV0.compiledCultures, ['en']);
  assert.equal(parsedV0.isUGC, undefined);

  const v1Bin = writeLocmetaV1({
    nativeCulture: 'ja-JP',
    nativeLocRes: 'ja-JP/Dialogue.locres',
    compiledCultures: ['ja-JP', 'en', 'fr'],
  });
  const parsedV1 = parseLocmeta(v1Bin);
  assert.equal(parsedV1.version, 1);
  assert.equal(parsedV1.nativeCulture, 'ja-JP');
  assert.equal(parsedV1.nativeLocRes, 'ja-JP/Dialogue.locres');
  assert.deepEqual(parsedV1.compiledCultures, ['ja-JP', 'en', 'fr']);
  assert.deepEqual(parseLocmetaCultures(Buffer.from(v1Bin)), ['ja-JP', 'en', 'fr']);

  const v2BinTrue = writeLocmetaV2({
    nativeCulture: 'en',
    nativeLocRes: 'en/ModPack.locres',
    compiledCultures: ['en', 'ka'],
    isUGC: true,
  });
  const parsedV2True = parseLocmeta(v2BinTrue);
  assert.equal(parsedV2True.version, 2);
  assert.equal(parsedV2True.isUGC, true);
  assert.deepEqual(parsedV2True.compiledCultures, ['en', 'ka']);

  const v2BinFalse = writeLocmetaV2({
    nativeCulture: 'en',
    nativeLocRes: 'en/Game.locres',
    compiledCultures: ['en'],
    isUGC: false,
  });
  const parsedV2False = parseLocmeta(v2BinFalse);
  assert.equal(parsedV2False.version, 2);
  assert.equal(parsedV2False.isUGC, false);

  // 3. UTF-16LE negative-length FString round-trip (non-ASCII path + empty string)
  const utf16V1 = writeLocmetaV1({
    nativeCulture: 'ka-GE',
    nativeLocRes: 'ქართული/Game.locres',
    compiledCultures: ['ka-GE', 'en'],
  });
  const parsedUtf16 = parseLocmeta(utf16V1);
  assert.equal(parsedUtf16.nativeCulture, 'ka-GE');
  assert.equal(parsedUtf16.nativeLocRes, 'ქართული/Game.locres');
  assert.deepEqual(parsedUtf16.compiledCultures, ['ka-GE', 'en']);

  // 4. Reject old wrong 0xA14C4F43 synthetic signature explicitly with diagnostics
  const wrongLegacyMagic = Buffer.from([
    0x43, 0x4f, 0x4c, 0xa1,
    0x41, 0x54, 0x45, 0x4d,
    0x4f, 0x46, 0x4e, 0x49,
    0x00, 0x34, 0x45, 0x55,
    0x01, 0x03, 0x00, 0x00, 0x00, 0x65, 0x6e, 0x00,
  ]);
  const legacyDiag = inspectLocmetaHeader(wrongLegacyMagic);
  assert.equal(legacyDiag.matchesStandardMagic, false);
  assert.equal(legacyDiag.matchesDeprecatedWrongMagicWord0, true);
  assert.equal(legacyDiag.detectedGuidWords?.[0], LOCMETA_LEGACY_WRONG_MAGIC_WORD0);
  assert.throws(
    () => parseLocmeta(wrongLegacyMagic),
    (err: unknown) =>
      err instanceof LocmetaParseError &&
      err.diagnostics.matchesDeprecatedWrongMagicWord0 &&
      err.diagnostics.readerOffsetBeforeParse === 0 &&
      err.diagnostics.fileSizeBytes === wrongLegacyMagic.byteLength &&
      /0xA14CEE4F/.test(err.message) &&
      /43 4F 4C A1/.test(err.message),
  );

  // 5. Reject arbitrary bad headers, unsupported version, and truncated binaries cleanly
  assert.throws(() => parseLocmeta(Buffer.from('BAD_MAGIC_HEADER_DATA_12345')), LocmetaParseError);
  assert.throws(() => parseLocmeta(Buffer.from([0x4f, 0xee, 0x4c])), LocmetaParseError);

  const v9Bin = Buffer.from(v1Bin);
  v9Bin[16] = 9;
  assert.throws(() => parseLocmeta(v9Bin), /Unsupported \.locmeta version: 9/);

  const truncatedV2 = v2BinTrue.subarray(0, v2BinTrue.byteLength - 2);
  assert.throws(() => parseLocmeta(truncatedV2), LocmetaParseError);
});

test('locresParser parses v0, v1, v2, and v3 preserving duplicate values with distinct keys and rejecting version >= 4', () => {
  const sample = [
    { namespace: '', key: 'K1', sourceStringHash: ueStrCrc32('OK'), value: 'OK' },
    { namespace: 'Menu', key: 'K2', sourceStringHash: ueStrCrc32('OK'), value: 'OK' },
    { namespace: 'Menu', key: 'K3', sourceStringHash: ueStrCrc32('Play'), value: 'თამაში' },
  ];

  for (const [ver, bytes] of [
    [0, writeLocresLegacyV0(sample)],
    [1, writeLocresCompactV1(sample)],
    [2, writeLocresOptimizedV2(sample)],
    [3, writeLocresOptimizedV3(sample)],
  ] as const) {
    const parsed = parseLocres(bytes);
    assert.equal(parsed.version, ver);
    assert.equal(parsed.entries.length, 3);
    assert.equal(parsed.uniqueValueCount, 2);
    assert.equal(parsed.entries.find((e) => e.key === 'K3')?.value, 'თამაში');
  }

  // Unsupported v4 throws explicit error
  const badV4 = Buffer.concat([Buffer.from(LOCRES_MAGIC), Buffer.from([4, 0, 0, 0, 0, 0, 0, 0, 0])]);
  assert.throws(() => parseLocres(badV4), /Unsupported \.locres version: 4/);
});

test('normalizeUnrealArchiveExtractPath handles ../../../ mount prefixes safely while validateArchiveEntryPath blocks traversal', () => {
  const base = '/tmp/qartu-extract-stage';
  assert.throws(() => validateArchiveEntryPath(base, '../../etc/passwd'));
  assert.throws(() => normalizeUnrealArchiveExtractPath(base, '../../etc/passwd'));
  assert.throws(() => normalizeUnrealArchiveExtractPath(base, 'C:/Windows/System32/evil.dll'));

  const ok = normalizeUnrealArchiveExtractPath(base, '../../../CustomProj/Content/Localization/UI/en/UI.locres');
  assert.equal(ok, '../../../CustomProj/Content/Localization/UI/en/UI.locres');
});

test('Adaptive project root detector and planner adapt to arbitrary targets (UI/Dialogue/Plugins), IoStore markers, and incomplete-coverage detection without cross-game leakage', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-adaptive-ue-'));
  try {
    const gameDir = path.join(tmp, 'AnyCustomDisplayName');
    const toolsDir = path.join(tmp, 'Tools');
    const workspaceRoot = path.join(tmp, 'Workspace');
    fs.mkdirSync(gameDir, { recursive: true });
    fs.mkdirSync(workspaceRoot, { recursive: true });

    fs.writeFileSync(path.join(gameDir, 'AuroraChronicles.uproject'), JSON.stringify({ FileVersion: 3, EngineAssociation: '5.3' }));
    fs.mkdirSync(path.join(gameDir, 'AuroraChronicles', 'Content', 'Paks'), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'AuroraChronicles', 'Content', 'Paks', 'pakchunk0-Windows.pak'), buildSyntheticPakV11Buffer());
    fs.writeFileSync(path.join(gameDir, 'AuroraChronicles', 'Content', 'Paks', 'pakchunk0-Windows.utoc'), Buffer.from('UTOC'));

    // Non-standard localization target names (UI + Dialogue plugin) without Game.locres or .locmeta
    const uiLoc = path.join(gameDir, 'AuroraChronicles', 'Content', 'Localization', 'UI', 'en-US', 'UI.locres');
    const pluginLoc = path.join(
      gameDir,
      'AuroraChronicles',
      'Plugins',
      'DialogueSystem',
      'Content',
      'Localization',
      'Dialogue',
      'en-US',
      'Dialogue.locres',
    );
    fs.mkdirSync(path.dirname(uiLoc), { recursive: true });
    fs.mkdirSync(path.dirname(pluginLoc), { recursive: true });

    fs.writeFileSync(
      uiLoc,
      writeLocresOptimizedV3([
        { namespace: 'HUD', key: 'HP', sourceStringHash: 111, value: 'Health' },
        { namespace: 'HUD', key: 'STAMINA', sourceStringHash: 222, value: 'Stamina' },
      ]),
    );
    fs.writeFileSync(
      pluginLoc,
      writeLocresOptimizedV3([
        { namespace: 'Dlg', key: 'GREET', sourceStringHash: 333, value: 'Welcome traveler!' },
      ]),
    );

    // Also include 6 Blueprint packages so <= 5 entries triggers incomplete-coverage audit cleanly
    for (let i = 1; i <= 6; i += 1) {
      const bp = path.join(gameDir, 'AuroraChronicles', 'Content', 'Blueprints', `BP_Quest_${i}.uasset`);
      fs.mkdirSync(path.dirname(bp), { recursive: true });
      fs.writeFileSync(bp, Buffer.from('UASSET'));
    }

    const detectedRoot = detectUnrealProjectRootAdaptive({ gameDir });
    assert.equal(detectedRoot.projectRoot, 'AuroraChronicles');

    const res = await autoAnalyzeAndExtractGame({
      projectId: 'aurora_test',
      gameDir,
      toolsDir,
      workspaceRoot,
      profile: 'localization_and_fonts',
      targetLanguage: 'ka',
    });

    assert.equal(res.entries.length, 3);
    assert.equal(res.summary.adaptivePlan?.detectedProjectRoot, 'AuroraChronicles');
    assert.ok(res.summary.adaptivePlan?.selectedStrategies.includes('localization_target_first'));
    assert.ok(res.summary.adaptivePlan?.selectedStrategies.includes('plugin_target_aware'));
    assert.ok(res.summary.adaptivePlan?.selectedStrategies.includes('hybrid'));
    assert.match(res.summary.adaptivePlan?.ueVersionHint ?? '', /IoStore/i);
    // Incomplete coverage audit triggers when <= 5 entries exist alongside >= 5 Blueprint packages
    assert.match(res.summary.adaptivePlan?.incompleteCoverageWarning ?? '', /Possible incomplete extraction/i);

    // Verify no MariesRoom or IHaveNoChange leakage into target ~mods path
    const modsDir = resolveTargetUeModsDir({
      name: 'Any Custom Display Name',
      gameDir,
      detectedProjectRoot: res.summary.adaptivePlan?.detectedProjectRoot,
    } as GameProject);
    assert.equal(modsDir, path.join(gameDir, 'AuroraChronicles', 'Content', 'Paks', '~mods'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Culture detector keeps non-English script inside en/Game.locres without false secondary-culture rejection, and new_culture staging updates .locmeta CompiledCultures', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-locmeta-stage-'));
  try {
    const gameDir = path.join(tmp, 'TestGameFolder');
    const gameLocDir = path.join(gameDir, 'HorizonRoot', 'Content', 'Localization', 'UI');
    fs.mkdirSync(path.join(gameLocDir, 'en'), { recursive: true });
    fs.mkdirSync(path.join(gameDir, 'HorizonRoot', 'Content', 'Paks'), { recursive: true });

    const origMeta = writeLocmetaV1({
      nativeCulture: 'en',
      nativeLocRes: 'en/UI.locres',
      compiledCultures: ['en'],
    });
    fs.writeFileSync(path.join(gameLocDir, 'UI.locmeta'), origMeta);
    const origLocres = writeLocresOptimizedV3([
      { namespace: 'Menu', key: 'START', sourceStringHash: ueStrCrc32('Start'), value: 'Start' },
      { namespace: 'Menu', key: 'QUIT', sourceStringHash: ueStrCrc32('Quit'), value: 'Start' }, // same text, distinct key
    ]);
    fs.writeFileSync(path.join(gameLocDir, 'en', 'UI.locres'), origLocres);

    // Verify detectGameLanguages picks folder culture 'en' even if entries contain Georgian text
    const fakeEntries: TranslationEntry[] = [
      {
        id: '1',
        projectId: 'p1',
        sourceKey: 'START',
        namespace: 'Menu',
        sourceText: 'დაწყება',
        translatedText: 'დაწყება',
        sourceLang: 'en',
        sourceCulture: 'en',
        targetLang: 'ka',
        filePath: 'HorizonRoot/Content/Localization/UI/en/UI.locres',
        assetType: 'locres',
        category: 'ui',
        status: 'translated',
        translationSource: 'manual',
        aiGenerated: false,
        bookmarked: false,
        tags: [],
        notes: '',
        validationWarnings: [],
        lastModified: new Date().toISOString(),
      },
    ];
    const langDet = detectGameLanguages({
      resourceReports: [
        {
          id: 'r1',
          archivePath: 'Loose File',
          internalPath: 'HorizonRoot/Content/Localization/UI/en/UI.locres',
          detectedLanguage: 'en',
          isEngineResource: false,
          ownership: 'game',
          resourceType: 'LOCALIZATION_RESOURCE',
          parserUsed: 'parseLocres',
          rawEntriesFound: 1,
          validEntriesCount: 1,
          duplicateCount: 0,
          invalidCount: 0,
          status: 'parsed',
          includedInMainTable: true,
          warnings: [],
          errors: [],
        },
      ],
      entries: fakeEntries,
      gameDir,
    });
    assert.equal(langDet.suggestedSourceLanguage, 'en');
    assert.equal(shouldIncludeEntryInPrimaryQueue(fakeEntries[0], 'en', 'localization_and_fonts').include, true);

    // Verify identical text under distinct keys stays separate in deduplicateLocEntries
    const dedup = deduplicateLocEntries([
      fakeEntries[0],
      { ...fakeEntries[0], id: '2', sourceKey: 'QUIT' },
    ]);
    assert.equal(dedup.unique.length, 2);

    // Verify mergeTranslationsIntoSourceLocres preserves both keys and sourceStringHash
    const merged = mergeTranslationsIntoSourceLocres(origLocres, [
      { namespace: 'Menu', key: 'START', sourceStringHash: 0, value: 'დაწყება' },
      { namespace: 'Menu', key: 'QUIT', sourceStringHash: 0, value: 'გასვლა' },
    ]);
    assert.equal(merged.matchedCount, 2);
    assert.equal(merged.entries.length, 2);
    assert.equal(merged.entries[0].sourceStringHash, ueStrCrc32('Start'));

    // Verify loose build + buildPakPatch staging logic stages updated .locmeta for new_culture when .pak skipped via loose test build
    const testBuildsRoot = path.join(tmp, 'Builds');
    const buildRes = await createTestBuildToDisk({
      projectId: 'p1',
      projectName: 'Horizon',
      testBuildsRoot,
      toolsDir: path.join(tmp, 'Tools'),
      entries: [
        { ...fakeEntries[0], sourceText: 'Start', translatedText: 'დაწყება' },
        { ...fakeEntries[0], id: '2', sourceKey: 'QUIT', sourceText: 'Quit', translatedText: 'გასვლა' },
      ],
      config: {
        projectId: 'p1',
        format: 'locres',
        includeAiDrafts: true,
        includeNeedsReview: true,
        cultureActivationStrategy: 'new_culture',
        workflowStage: 'translate',
      },
      targetLang: 'ka',
      existingBuildsCount: 0,
      gameDir,
    });
    assert.equal(buildRes.localizationDiagnosis?.projectRootPrefix, 'HorizonRoot');
    assert.equal(buildRes.localizationDiagnosis?.localizationTargetName, 'UI');

    // Verify new_culture staging updates HorizonRoot/Content/Localization/UI/UI.locmeta with ka
    const stageRoot = path.join(tmp, 'StageNewCulture');
    const stagedNewCulture = stageLocalizationTargetsToDir({
      stageRoot,
      entries: [
        { ...fakeEntries[0], sourceText: 'Start', translatedText: 'დაწყება' },
        { ...fakeEntries[0], id: '2', sourceKey: 'QUIT', sourceText: 'Quit', translatedText: 'გასვლა' },
      ],
      fonts: [],
      gameDir,
      targetLang: 'ka',
      strategy: 'new_culture',
      overrideCulture: 'en',
    });
    assert.equal(stagedNewCulture.projectRoot, 'HorizonRoot');
    assert.ok(stagedNewCulture.stagedRelativePaths.includes('HorizonRoot/Content/Localization/UI/ka/UI.locres'));
    assert.ok(stagedNewCulture.stagedRelativePaths.includes('HorizonRoot/Content/Localization/UI/UI.locmeta'));
    const updatedMeta = parseLocmeta(
      fs.readFileSync(path.join(stageRoot, 'HorizonRoot', 'Content', 'Localization', 'UI', 'UI.locmeta')),
    );
    assert.equal(updatedMeta.nativeCulture, 'en');
    assert.deepEqual(updatedMeta.compiledCultures, ['en', 'ka']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Source-derived 5-target UE .locmeta fixture (Game, Engine, OnlineSubsystem*) parses with standard GUID, associates Game.locres, and excludes Engine targets', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-5meta-'));
  try {
    const gameDir = path.join(tmp, 'GameRoot');
    const toolsDir = path.join(tmp, 'Tools');
    const workspaceRoot = path.join(tmp, 'Workspace');
    fs.mkdirSync(workspaceRoot, { recursive: true });

    const targets = [
      { rel: 'MariesRoom/Content/Localization/Game/Game.locmeta', target: 'Game', bin: writeLocmetaV1({ nativeCulture: 'en', nativeLocRes: 'en/Game.locres', compiledCultures: ['en'] }) },
      { rel: 'Engine/Content/Localization/Engine/Engine.locmeta', target: 'Engine', bin: writeLocmetaV1({ nativeCulture: 'en', nativeLocRes: 'en/Engine.locres', compiledCultures: ['en'] }) },
      { rel: 'Engine/Plugins/Online/OnlineSubsystem/Content/Localization/OnlineSubsystem/OnlineSubsystem.locmeta', target: 'OnlineSubsystem', bin: writeLocmetaV1({ nativeCulture: 'en', nativeLocRes: 'en/OnlineSubsystem.locres', compiledCultures: ['en'] }) },
      { rel: 'Engine/Plugins/Online/OnlineSubsystemSteam/Content/Localization/OnlineSubsystemSteam/OnlineSubsystemSteam.locmeta', target: 'OnlineSubsystemSteam', bin: writeLocmetaV1({ nativeCulture: 'en', nativeLocRes: 'en/OnlineSubsystemSteam.locres', compiledCultures: ['en'] }) },
      { rel: 'Engine/Plugins/Online/OnlineSubsystemUtils/Content/Localization/OnlineSubsystemUtils/OnlineSubsystemUtils.locmeta', target: 'OnlineSubsystemUtils', bin: writeLocmetaV1({ nativeCulture: 'en', nativeLocRes: 'en/OnlineSubsystemUtils.locres', compiledCultures: ['en'] }) },
    ];
    for (const item of targets) {
      const abs = path.join(gameDir, item.rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, item.bin);
    }

    const gameLocresAbs = path.join(gameDir, 'MariesRoom/Content/Localization/Game/en/Game.locres');
    fs.mkdirSync(path.dirname(gameLocresAbs), { recursive: true });
    fs.writeFileSync(
      gameLocresAbs,
      writeLocresOptimizedV3([
        { namespace: '', key: 'MR_01', sourceStringHash: ueStrCrc32('Open door'), value: 'Open door' },
        { namespace: '', key: 'MR_02', sourceStringHash: ueStrCrc32('Read diary'), value: 'Read diary' },
      ]),
    );

    const engLocresAbs = path.join(gameDir, 'Engine/Content/Localization/Engine/en/Engine.locres');
    fs.mkdirSync(path.dirname(engLocresAbs), { recursive: true });
    fs.writeFileSync(
      engLocresAbs,
      writeLocresOptimizedV3([
        { namespace: 'Engine', key: 'ENG_01', sourceStringHash: ueStrCrc32('Stat FPS'), value: 'Stat FPS' },
      ]),
    );

    // 1. Direct extraction parses all 5 .locmeta targets without magic errors and records standard GUID hex diagnostics
    const direct = extractAssetsFromDisk(
      'p_5meta',
      gameDir,
      [...targets.map((t) => t.rel), 'MariesRoom/Content/Localization/Game/en/Game.locres', 'Engine/Content/Localization/Engine/en/Engine.locres'],
      { targetLanguage: 'ka' },
    );
    const locmetaReports = direct.resourceReports.filter((r) => r.parserUsed === 'parseLocmeta');
    assert.equal(locmetaReports.length, 5);
    assert.equal(locmetaReports.every((r) => r.status === 'parsed' && r.errors.length === 0), true);
    assert.equal(
      locmetaReports.every((r) => r.locmetaHeaderHex === '4F EE 4C A1 68 48 55 83 6C 4C 46 BD 70 DA 50 7C'),
      true,
    );
    assert.equal(
      locmetaReports.every((r) => r.locmetaDetectedGuid === '0xA14CEE4F-0x83554868-0xBD464C6C-0x7C50DA70'),
      true,
    );

    // 2. Full pipeline keeps Game strings in queue, links Game.locmeta -> en/Game.locres, and keeps Engine excluded
    const res = await autoAnalyzeAndExtractGame({
      projectId: 'p_5meta_auto',
      gameDir,
      toolsDir,
      workspaceRoot,
      profile: 'full_advanced',
      targetLanguage: 'ka',
    });
    assert.equal(res.entries.length, 2);
    assert.equal(res.entries.every((e) => e.filePath.includes('Game.locres')), true);
    const gameMetaRec = res.summary.locmetaFiles?.find((m) => m.targetName === 'Game');
    assert.ok(gameMetaRec);
    assert.equal(gameMetaRec.ownership, 'game');
    assert.deepEqual(gameMetaRec.associatedLocresPaths, ['MariesRoom/Content/Localization/Game/en/Game.locres']);
    assert.equal(res.summary.ownershipBreakdown?.engineExcluded, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('extractAssetsFromDisk surfaces hex diagnostics on corrupt .locmeta and staging preserves LocMeta v2 isUGC flag', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-meta-v2-err-'));
  try {
    const gameDir = path.join(tmp, 'UgcGame');
    const locDir = path.join(gameDir, 'UgcRoot', 'Content', 'Localization', 'ModTarget');
    fs.mkdirSync(path.join(locDir, 'en'), { recursive: true });
    fs.mkdirSync(path.join(gameDir, 'UgcRoot', 'Content', 'Paks'), { recursive: true });

    // Corrupt .locmeta carries the old wrong 0xA14C4F43 signature -> must report hex error diagnostics explicitly
    const badMetaRel = 'UgcRoot/Content/Localization/BadTarget/BadTarget.locmeta';
    fs.mkdirSync(path.dirname(path.join(gameDir, badMetaRel)), { recursive: true });
    fs.writeFileSync(
      path.join(gameDir, badMetaRel),
      Buffer.from([
        0x43, 0x4f, 0x4c, 0xa1, 0x41, 0x54, 0x45, 0x4d, 0x4f, 0x46, 0x4e, 0x49, 0x00, 0x34, 0x45, 0x55, 0x01,
      ]),
    );

    const errExtract = extractAssetsFromDisk('p_err', gameDir, [badMetaRel], {
      archivePath: 'UgcRoot/Content/Paks/base.pak',
      mountPoint: '../../../',
    });
    assert.equal(errExtract.resourceReports[0]?.status, 'error');
    assert.equal(errExtract.resourceReports[0]?.locmetaHeaderHex, '43 4F 4C A1 41 54 45 4D 4F 46 4E 49 00 34 45 55');
    assert.match(errExtract.resourceReports[0]?.errors[0] ?? '', /0xA14CEE4F/);
    assert.match(errExtract.resourceReports[0]?.errors[0] ?? '', /size=17B/);

    // Valid v2 .locmeta with isUGC=true preserves version=2 and isUGC=true after staging
    fs.writeFileSync(
      path.join(locDir, 'ModTarget.locmeta'),
      writeLocmetaV2({
        nativeCulture: 'en',
        nativeLocRes: 'en/ModTarget.locres',
        compiledCultures: ['en'],
        isUGC: true,
      }),
    );
    fs.writeFileSync(
      path.join(locDir, 'en', 'ModTarget.locres'),
      writeLocresOptimizedV3([{ namespace: 'Mod', key: 'K1', sourceStringHash: 1, value: 'Item' }]),
    );

    const stageRoot = path.join(tmp, 'StageV2');
    stageLocalizationTargetsToDir({
      stageRoot,
      entries: [
        {
          id: 'e1',
          projectId: 'p_ugc',
          sourceKey: 'K1',
          namespace: 'Mod',
          sourceText: 'Item',
          translatedText: 'ნივთი',
          sourceLang: 'en',
          sourceCulture: 'en',
          targetLang: 'ka',
          filePath: 'UgcRoot/Content/Localization/ModTarget/en/ModTarget.locres',
          assetType: 'locres',
          category: 'ui',
          status: 'translated',
          translationSource: 'manual',
          aiGenerated: false,
          bookmarked: false,
          tags: [],
          notes: '',
          validationWarnings: [],
          lastModified: new Date().toISOString(),
        },
      ],
      fonts: [],
      gameDir,
      targetLang: 'ka',
      strategy: 'new_culture',
      overrideCulture: 'en',
    });

    const stagedMeta = parseLocmeta(
      fs.readFileSync(path.join(stageRoot, 'UgcRoot', 'Content', 'Localization', 'ModTarget', 'ModTarget.locmeta')),
    );
    assert.equal(stagedMeta.version, 2);
    assert.equal(stagedMeta.isUGC, true);
    assert.deepEqual(stagedMeta.compiledCultures, ['en', 'ka']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// =============================================================================
// PART 5: Unencrypted PAK v11 Full Index Validation, Integrity, Avoidance & Path Provenance
// =============================================================================

function writePakFString(str: string): Buffer {
  if (!str) {
    const b = Buffer.alloc(4, 0);
    return b;
  }
  const utf8 = Buffer.from(str, 'utf8');
  const b = Buffer.alloc(4 + utf8.length + 1);
  b.writeInt32LE(utf8.length + 1, 0);
  utf8.copy(b, 4);
  b[4 + utf8.length] = 0;
  return b;
}

function buildCompleteUnencryptedPakV11(virtualFiles: string[]): Buffer {
  const payload = Buffer.alloc(128, 0x11);
  const sha1 = (buf: Buffer) => crypto.createHash('sha1').update(buf).digest();

  // Group files by directory relative to MountPoint "../../../"
  const dirMap = new Map<string, string[]>();
  for (const vf of virtualFiles) {
    const clean = vf.replace(/\\/g, '/').replace(/^\/+/, '');
    const slashIdx = clean.lastIndexOf('/');
    const dirName = slashIdx >= 0 ? clean.slice(0, slashIdx + 1) : '';
    const fileName = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
    const list = dirMap.get(dirName) ?? [];
    list.push(fileName);
    dirMap.set(dirName, list);
  }

  // Build Full Directory Index
  const fdiParts: Buffer[] = [];
  const dirCountBuf = Buffer.alloc(4);
  dirCountBuf.writeInt32LE(dirMap.size, 0);
  fdiParts.push(dirCountBuf);
  for (const [dirName, fileNames] of dirMap.entries()) {
    fdiParts.push(writePakFString(dirName));
    const fcBuf = Buffer.alloc(4);
    fcBuf.writeInt32LE(fileNames.length, 0);
    fdiParts.push(fcBuf);
    for (let i = 0; i < fileNames.length; i += 1) {
      fdiParts.push(writePakFString(fileNames[i]));
      const encodedOffset = Buffer.alloc(4);
      encodedOffset.writeUInt32LE(i * 4, 0);
      fdiParts.push(encodedOffset);
    }
  }
  const fullDirectoryIndex = Buffer.concat(fdiParts);

  // Build minimal Path Hash Index
  const pathHashIndex = Buffer.alloc(12, 0);
  pathHashIndex.writeInt32LE(virtualFiles.length, 0);

  const pathHashOffset = payload.length;
  const fullDirOffset = pathHashOffset + pathHashIndex.length;

  // Build Primary Index
  const numBuf = Buffer.alloc(4);
  numBuf.writeInt32LE(virtualFiles.length, 0);
  const seedBuf = Buffer.alloc(8);
  seedBuf.writeBigUInt64LE(0x12345678n, 0);
  const hasPhBuf = Buffer.alloc(4);
  hasPhBuf.writeUInt32LE(1, 0);
  const phMeta = Buffer.alloc(16);
  phMeta.writeBigInt64LE(BigInt(pathHashOffset), 0);
  phMeta.writeBigInt64LE(BigInt(pathHashIndex.length), 8);
  const hasFdiBuf = Buffer.alloc(4);
  hasFdiBuf.writeUInt32LE(1, 0);
  const fdiMeta = Buffer.alloc(16);
  fdiMeta.writeBigInt64LE(BigInt(fullDirOffset), 0);
  fdiMeta.writeBigInt64LE(BigInt(fullDirectoryIndex.length), 8);
  const encodedEntriesLen = Buffer.alloc(4);
  encodedEntriesLen.writeInt32LE(virtualFiles.length * 4, 0);
  const encodedEntriesBody = Buffer.alloc(virtualFiles.length * 4, 0);
  const filesCountBuf = Buffer.alloc(4);
  filesCountBuf.writeInt32LE(0, 0);

  const primaryIndex = Buffer.concat([
    writePakFString('../../../'),
    numBuf,
    seedBuf,
    hasPhBuf,
    phMeta,
    sha1(pathHashIndex),
    hasFdiBuf,
    fdiMeta,
    sha1(fullDirectoryIndex),
    encodedEntriesLen,
    encodedEntriesBody,
    filesCountBuf,
  ]);

  const primaryOffset = fullDirOffset + fullDirectoryIndex.length;

  // Build 221-byte FPakInfo footer
  const footer = Buffer.alloc(221, 0);
  footer[16] = 0; // unencrypted index
  footer.writeUInt32LE(0x5a6f12e1, 17);
  footer.writeUInt32LE(11, 21);
  footer.writeBigInt64LE(BigInt(primaryOffset), 25);
  footer.writeBigInt64LE(BigInt(primaryIndex.length), 33);
  sha1(primaryIndex).copy(footer, 41);
  footer.write('Oodle', 61, 31, 'ascii');
  footer.write('Zlib', 93, 31, 'ascii');

  return Buffer.concat([payload, pathHashIndex, fullDirectoryIndex, primaryIndex, footer]);
}

test('inspectPakV11Structure validates full PAK v11 Primary/PathHash/FullDirectory SHA-1 & 26-item Tranzio layout + LocMeta 54B + LocRes integrity', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-pakv11-full-'));
  try {
    const engineFonts = Array.from({ length: 20 }, (_, i) => `Engine/Content/EngineFonts/Font_${i + 1}.uasset`);
    const mrFonts = [
      'MariesRoom/Content/Blueprints/UI/UIArt/FontA.ufont',
      'MariesRoom/Content/Blueprints/UI/UIArt/FontB.ufont',
      'MariesRoom/Content/Blueprints/UI/UIArt/FontC.ufont',
      'MariesRoom/Content/Blueprints/UI/UIArt/MoonFlower.ufont',
    ];
    const locFiles = [
      'MariesRoom/Content/Localization/Game/Game.locmeta',
      'MariesRoom/Content/Localization/Game/en/Game.locres',
    ];
    const all26Files = [...engineFonts, ...mrFonts, ...locFiles];

    const pakPath = path.join(tmp, 'zzz_Tranzio_Marie_s_Room_ka_98_P.pak');
    fs.writeFileSync(pakPath, buildCompleteUnencryptedPakV11(all26Files));

    const report = inspectPakV11Structure(pakPath);
    assert.equal(report.valid, true);
    assert.equal(report.isPak, true);
    assert.equal(report.pakVersion, 11);
    assert.equal(report.encryptedIndex, false);
    assert.equal(report.mountPoint, '../../../');
    assert.equal(report.entryCount, 26);
    assert.equal(report.primaryIndexHashValid, true);
    assert.equal(report.pathHashIndexPresent, true);
    assert.equal(report.pathHashIndexHashValid, true);
    assert.equal(report.fullDirectoryIndexPresent, true);
    assert.equal(report.fullDirectoryIndexHashValid, true);
    assert.equal(report.fullDirectoryFiles?.length, 26);
    assert.deepEqual(report.fullDirectoryFiles, all26Files);
    assert.equal(report.errors.length, 0);

    // Exact 54-byte LocMeta v1 check
    const locmetaBytes = writeLocmetaV1({
      nativeCulture: 'en',
      nativeLocRes: 'en/Game.locres',
      compiledCultures: ['en'],
    });
    assert.equal(locmetaBytes.length, 54);
    assert.equal(hasLocmetaMagic(locmetaBytes), true);
    const parsedMeta = parseLocmeta(locmetaBytes);
    assert.equal(parsedMeta.version, 1);
    assert.equal(parsedMeta.nativeCulture, 'en');
    assert.equal(parsedMeta.nativeLocRes, 'en/Game.locres');
    assert.deepEqual(parsedMeta.compiledCultures, ['en']);

    // LocRes v3 integrity check (464 records, 428 unique strings, zero trailing bytes)
    const locresRecords = Array.from({ length: 464 }, (_, i) => {
      const valIdx = i < 428 ? i : i - 36;
      const text = `ტესტ სტრიქონი #${valIdx + 1}`;
      return {
        namespace: '',
        key: `KEY_${String(i + 1).padStart(4, '0')}`,
        sourceStringHash: ueStrCrc32(text),
        value: text,
      };
    });
    const locresBytes = writeLocresOptimizedV3(locresRecords);
    const parsedLocres = parseLocres(locresBytes);
    assert.equal(parsedLocres.entries.length, 464);
    assert.ok(parsedLocres.integrity);
    assert.equal(parsedLocres.integrity.valid, true);
    assert.equal(parsedLocres.integrity.stringTableCount, 428);
    assert.equal(parsedLocres.integrity.refCountSum, 464);
    assert.equal(parsedLocres.integrity.minStringIndex, 0);
    assert.equal(parsedLocres.integrity.maxStringIndex, 427);
    assert.equal(parsedLocres.integrity.outOfBoundsIndexCount, 0);
    assert.equal(parsedLocres.integrity.trailingBytes, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('autoAnalyzeAndExtractGame isolates pre-existing loose target-script translation without losing base source & skips archive font scan when no archives exist', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-isolation-avoid-'));
  try {
    const gameDir = path.join(tmp, "Marie's Room");
    const toolsDir = path.join(tmp, 'Tools');
    const workspaceRoot = path.join(tmp, 'Workspace');
    fs.mkdirSync(workspaceRoot, { recursive: true });

    const metaAbs = path.join(gameDir, 'MariesRoom', 'Content', 'Localization', 'Game', 'Game.locmeta');
    const enAbs = path.join(gameDir, 'MariesRoom', 'Content', 'Localization', 'Game', 'en', 'Game.locres');
    const kaAbs = path.join(gameDir, 'MariesRoom', 'Content', 'Localization', 'Game', 'ka', 'Game.locres');
    fs.mkdirSync(path.dirname(enAbs), { recursive: true });
    fs.mkdirSync(path.dirname(kaAbs), { recursive: true });

    fs.writeFileSync(
      metaAbs,
      writeLocmetaV1({
        nativeCulture: 'en',
        nativeLocRes: 'en/Game.locres',
        compiledCultures: ['en', 'ka'],
      }),
    );
    fs.writeFileSync(
      enAbs,
      writeLocresOptimizedV3([
        { namespace: '', key: 'K1', sourceStringHash: ueStrCrc32('Open the diary'), value: 'Open the diary' },
        { namespace: '', key: 'K2', sourceStringHash: ueStrCrc32('Check the desk'), value: 'Check the desk' },
      ]),
    );
    fs.writeFileSync(
      kaAbs,
      writeLocresOptimizedV3([
        { namespace: '', key: 'K1', sourceStringHash: ueStrCrc32('Open the diary'), value: 'გახსენი დღიური' },
        { namespace: '', key: 'K2', sourceStringHash: ueStrCrc32('Check the desk'), value: 'შეამოწმე მაგიდა' },
      ]),
    );

    // Put loose Unreal Blueprint .uasset file to trigger Pass 1 extractStringsOverride check
    const bpUasset = path.join(gameDir, 'MariesRoom', 'Content', 'Blueprints', 'BP_Diary.uasset');
    fs.mkdirSync(path.dirname(bpUasset), { recursive: true });
    fs.writeFileSync(bpUasset, Buffer.from([0xc1, 0x83, 0x2a, 0x9e, 0x00, 0x00, 0x00, 0x00]));

    const overrideCalls: Array<{ fileListPath?: string; skipListPath?: string }> = [];
    const res = await autoAnalyzeAndExtractGame({
      projectId: 'p_avoid_test',
      gameDir,
      toolsDir,
      workspaceRoot,
      profile: 'localization_and_fonts',
      sourceLanguage: 'en',
      targetLanguage: 'ka',
      extractStringsOverride: async (opts) => {
        overrideCalls.push({ fileListPath: opts.fileListPath, skipListPath: opts.skipListPath });
        return {
          ok: true,
          entries: [],
          warnings: [],
          parsedAssets: 0,
          examinedAssets: 0,
          uexpFilesFound: 0,
          exportsInspected: 0,
          ftextValuesDiscovered: 0,
          kismetTextConstantsFound: 0,
          blueprintPackagesDiscovered: 0,
          blueprintPackagesParsed: 0,
          binaryFallbackRecoveredCount: 0,
          failedPackages: [],
        };
      },
    });

    // Base en/Game.locres retained cleanly; ka/Game.locres excluded cleanly as non-primary culture
    assert.equal(res.entries.length, 2);
    assert.equal(res.entries.every((e) => e.sourceText === 'Open the diary' || e.sourceText === 'Check the desk'), true);
    // Avoids archive font scan completely when zero archives exist
    assert.ok((res.summary.avoidanceMetrics?.fontScanSkippedOrCached ?? 0) >= 1);
    assert.ok(res.summary.stageTimingsMs && res.summary.stageTimingsMs.total >= 0);
    // Full 17-point funnel telemetry populated
    assert.ok(res.summary.funnelDiagnostics);
    assert.equal(res.summary.funnelDiagnostics.locmetaFilesFound, 1);
    assert.equal(res.summary.funnelDiagnostics.locmetaParsed, 1);
    assert.equal(res.summary.funnelDiagnostics.locresFilesFound, 2);
    assert.equal(res.summary.funnelDiagnostics.finalPrimaryQueueEntries, 2);
    // Pass 1 loose uasset scan received a narrowed fileListPath rather than walking everything blindly
    assert.ok(overrideCalls.every((c) => !c.fileListPath || c.fileListPath.endsWith('_qartu_loose_uasset_filelist.json')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildLocalizationOutputPreview separates targets, source/translated/new/replaced/PAK/loose paths, provenance confidence, and avoids IHaveNoChange leak', () => {
  // Verify resolveTargetUeModsDir never returns DEFAULT_UNREAL_MODS_DIR for an unrelated named project without gameDir
  assert.equal(
    resolveTargetUeModsDir({
      name: "Marie's Room",
      gameDir: '',
      patchInstallPath: '',
    } as GameProject),
    '',
  );

  const mrEntries: TranslationEntry[] = [
    {
      id: '1',
      projectId: 'p_mr',
      sourceKey: 'G1',
      namespace: '',
      sourceText: 'Start Game',
      translatedText: 'დაწყება',
      sourceLang: 'en',
      sourceCulture: 'en',
      targetLang: 'ka',
      filePath: 'MariesRoom/Content/Localization/Game/en/Game.locres',
      assetType: 'locres',
      category: 'ui',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      bookmarked: false,
      tags: [],
      notes: '',
      validationWarnings: [],
      lastModified: '2026-01-01T00:00:00Z',
    },
    {
      id: '2',
      projectId: 'p_mr',
      sourceKey: 'D1',
      namespace: 'Dialogue',
      sourceText: 'Hello Marie',
      translatedText: 'გამარჯობა მარი',
      sourceLang: 'en',
      sourceCulture: 'en',
      targetLang: 'ka',
      filePath: 'MariesRoom/Content/Localization/Dialogue/en/Dialogue.locres',
      assetType: 'locres',
      category: 'dialogue',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      bookmarked: false,
      tags: [],
      notes: '',
      validationWarnings: [],
      lastModified: '2026-01-01T00:00:00Z',
    },
  ];

  const previewBoth = buildLocalizationOutputPreview({
    entries: mrEntries,
    project: {
      name: "Marie's Room",
      gameDir: "C:\\Games\\Marie's Room",
      targetLanguage: 'ka',
      detectedProjectRoot: 'MariesRoom',
      adaptivePlan: {
        locmetaAssociations: [
          {
            internalPath: 'MariesRoom/Content/Localization/Game/Game.locmeta',
            targetName: 'Game',
            version: 1,
            nativeCulture: 'en',
            compiledCultures: ['en'],
            ownership: 'game',
            status: 'parsed',
            associatedLocresPaths: ['MariesRoom/Content/Localization/Game/en/Game.locres'],
          },
        ],
      },
    } as unknown as GameProject,
    targetCulture: 'ka',
    strategy: 'both',
    overrideCultures: ['en'],
  });

  assert.equal(previewBoth.length, 2);

  const gameTarget = previewBoth.find((p) => p.targetName === 'Game');
  assert.ok(gameTarget);
  assert.equal(gameTarget.projectRoot, 'MariesRoom');
  assert.equal(gameTarget.confidence, 'verified_locmeta');
  assert.deepEqual(gameTarget.existingSourcePaths, ['MariesRoom/Content/Localization/Game/en/Game.locres']);
  assert.deepEqual(gameTarget.replacedOutputPaths, [
    'MariesRoom/Content/Localization/Game/en/Game.locres',
    'MariesRoom/Content/Localization/Game/Game.locmeta',
  ]);
  assert.deepEqual(gameTarget.newOutputPaths, ['MariesRoom/Content/Localization/Game/ka/Game.locres']);
  assert.ok(gameTarget.pakVirtualPaths.includes('../../../MariesRoom/Content/Localization/Game/en/Game.locres'));
  assert.ok(
    gameTarget.physicalLoosePaths.includes(
      "C:\\Games\\Marie's Room\\MariesRoom\\Content\\Localization\\Game\\en\\Game.locres",
    ),
  );
  assert.ok(!gameTarget.modsPakDir?.toLowerCase().includes('ihavenochange'));

  const dialogueTarget = previewBoth.find((p) => p.targetName === 'Dialogue');
  assert.ok(dialogueTarget);
  assert.equal(dialogueTarget.confidence, 'verified_source_locres');
});


