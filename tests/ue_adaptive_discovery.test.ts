import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectPakFooter } from '../electron/services/aesKeyService.js';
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
import {
  LOCMETA_MAGIC,
  parseLocmeta,
  writeLocmetaV1,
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
  const chunks: Buffer[] = [];
  chunks.push(Buffer.from(LOCMETA_MAGIC));
  chunks.push(Buffer.from([0])); // Version 0
  const writeFStr = (s: string) => {
    if (!s) {
      const len = Buffer.alloc(4);
      len.writeInt32LE(0, 0);
      chunks.push(len);
      return;
    }
    const bytes = Buffer.from(`${s}\0`, 'utf-8');
    const len = Buffer.alloc(4);
    len.writeInt32LE(bytes.length, 0);
    chunks.push(len, bytes);
  };
  writeFStr(nativeCulture);
  writeFStr(nativeLocRes);
  return Buffer.concat(chunks);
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

test('locmetaParser handles v0 and v1 binaries and throws explicit errors on invalid magic or unsupported version', () => {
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

  const v0Bin = buildLocmetaV0Buffer('en', 'en/UI.locres');
  const parsedV0 = parseLocmeta(v0Bin);
  assert.equal(parsedV0.version, 0);
  assert.equal(parsedV0.nativeCulture, 'en');
  assert.deepEqual(parsedV0.compiledCultures, ['en']);

  assert.throws(() => parseLocmeta(Buffer.from('BAD_MAGIC_HEADER_DATA_12345')), /magic/i);

  const v9Bin = Buffer.from(v1Bin);
  v9Bin[16] = 9;
  assert.throws(() => parseLocmeta(v9Bin), /Unsupported .locmeta version: 9/);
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
