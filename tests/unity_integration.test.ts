import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  compressLz4Block,
  decompressLz4Block,
  UnityCompressionError,
} from '../src/shared/parsers/unity/unityCompression.js';
import {
  buildUnitySerializedFile,
  extractUnityVersionFromSerializedHeader,
  isLikelyUnitySerializedFile,
  parseUnitySerializedFile,
  rebuildUnitySerializedFile,
} from '../src/shared/parsers/unity/unitySerializedFile.js';
import {
  buildUnityAssetBundle,
  detectUnityAssetBundleSignature,
  extractUnityBundleNodeBytes,
  parseUnityAssetBundle,
  rebuildUnityAssetBundle,
} from '../src/shared/parsers/unity/unityAssetBundle.js';
import {
  inspectAddressablesCatalogBinHeader,
  parseAddressablesCatalogJson,
  parseAddressablesSettingsJson,
  updateAddressablesCatalogBundleMetadata,
} from '../src/shared/parsers/unity/unityAddressables.js';
import {
  flattenUnityNestedJson,
  parseDotStringsFile,
  parseTsvLocalization,
  parseUnitySharedTableData,
  parseUnityStringTable,
  parseUnityUxmlTexts,
  parseUnityXliff,
  parseUnityYamlTextFields,
  resolveUnityTargetLocale,
  updateDotStringsFile,
  updateUnityNestedJson,
  updateUnityStringTableJson,
  updateUnityUxmlTexts,
  updateUnityXliff,
  updateUnityYamlTextFields,
  validateUnityTranslationTokens,
} from '../src/shared/parsers/unity/unityLocalization.js';
import {
  evaluateUnityFontAsset,
  inspectTmpFontAssetDescriptor,
  selectStyleMatchedUnityFontVariant,
} from '../src/shared/parsers/unity/unityFontProcessor.js';
import {
  buildUnityCapabilityReport,
  matchUnityCompatibilityEntry,
  UNITY_COMPATIBILITY_MATRIX,
} from '../src/shared/parsers/unity/unityCompatibilityMatrix.js';
import { detectUnityDirectory } from '../electron/services/unityDetector.js';
import { UnityEngineAdapter } from '../electron/services/unityAdapter.js';
import { detectGameEngine, getEngineAdapterForDirectory } from '../electron/services/engineRegistry.js';
import { autoAnalyzeAndExtractGame } from '../electron/services/autoExtractPipeline.js';
import { filterDetectedSupportedGames, inspectGameDirectory } from '../electron/services/gameDetector.js';
import { QartuDatabase } from '../electron/services/database.js';
import type { GameProject, TranslationEntry } from '../src/shared/types.js';

function withTempDir(fn: (dir: string) => void | Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-unity-test-'));
  const cleanup = () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup race on Windows
    }
  };
  try {
    const res = fn(dir);
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(cleanup);
    }
    cleanup();
  } catch (err) {
    cleanup();
    throw err;
  }
}

function makeFakePeExe(machine: number): Buffer {
  const buf = Buffer.alloc(128, 0);
  buf[0] = 0x4d; // M
  buf[1] = 0x5a; // Z
  buf.writeUInt32LE(0x40, 0x3c);
  buf.write('PE\0\0', 0x40, 'ascii');
  buf.writeUInt16LE(machine, 0x44);
  return buf;
}

function makeMinimalSfntBuffer(): Uint8Array {
  // Minimal valid-header TrueType buffer (>64 bytes) for m_FontData container testing
  const b = new Uint8Array(96);
  b[0] = 0x00;
  b[1] = 0x01;
  b[2] = 0x00;
  b[3] = 0x00;
  b[4] = 0x00;
  b[5] = 0x01; // 1 table
  return b;
}

/* ---------- 1. Detection Tests ---------- */

test('Unity detector identifies Editor project with version and packages', () => {
  withTempDir((dir) => {
    fs.mkdirSync(path.join(dir, 'Assets', 'StreamingAssets', 'aa'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'ProjectSettings'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'Packages'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 2022.3.18f1\n');
    fs.writeFileSync(
      path.join(dir, 'Packages', 'manifest.json'),
      JSON.stringify({
        dependencies: {
          'com.unity.localization': '1.4.5',
          'com.unity.addressables': '1.21.19',
          'com.unity.textmeshpro': '3.0.6',
        },
      }),
    );

    const det = detectUnityDirectory(dir);
    assert.equal(det.engine, 'Unity');
    assert.equal(det.engineVersion, '2022.3.18f1');
    assert.equal(det.runtime, 'editor');
    assert.equal(det.buildType, 'editor_project');
    assert.equal(det.hasUnityLocalizationPackage, true);
    assert.equal(det.hasAddressables, true);
    assert.ok(det.confidenceScore >= 80);
  });
});

test('Unity detector distinguishes Mono x64 vs IL2CPP x64 standalone builds', () => {
  withTempDir((dir) => {
    const monoDir = path.join(dir, 'MonoGame');
    const monoData = path.join(monoDir, 'MonoGame_Data');
    fs.mkdirSync(path.join(monoData, 'Managed'), { recursive: true });
    fs.mkdirSync(path.join(monoDir, 'MonoBleedingEdge'), { recursive: true });
    fs.writeFileSync(path.join(monoDir, 'MonoGame.exe'), makeFakePeExe(0x8664));
    fs.writeFileSync(path.join(monoDir, 'UnityPlayer.dll'), makeFakePeExe(0x8664));
    fs.writeFileSync(path.join(monoData, 'Managed', 'Unity.Localization.dll'), 'stub');
    const ggmMono = buildUnitySerializedFile({ unityVersion: '2021.3.29f1', textAssets: [] });
    fs.writeFileSync(path.join(monoData, 'globalgamemanagers'), ggmMono);

    const monoDet = detectUnityDirectory(monoDir);
    assert.equal(monoDet.engine, 'Unity');
    assert.equal(monoDet.runtime, 'mono');
    assert.equal(monoDet.architecture, 'x64');
    assert.equal(monoDet.buildType, 'standalone_windows_x64');
    assert.equal(monoDet.engineVersion, '2021.3.29f1');
    assert.equal(monoDet.hasUnityLocalizationPackage, true);

    const il2cppDir = path.join(dir, 'Il2CppGame');
    const il2cppData = path.join(il2cppDir, 'Il2CppGame_Data');
    fs.mkdirSync(path.join(il2cppData, 'il2cpp_data', 'Metadata'), { recursive: true });
    fs.writeFileSync(path.join(il2cppDir, 'Il2CppGame.exe'), makeFakePeExe(0x8664));
    fs.writeFileSync(path.join(il2cppDir, 'UnityPlayer.dll'), makeFakePeExe(0x8664));
    fs.writeFileSync(path.join(il2cppDir, 'GameAssembly.dll'), makeFakePeExe(0x8664));
    fs.writeFileSync(path.join(il2cppData, 'il2cpp_data', 'Metadata', 'global-metadata.dat'), 'meta');
    const ggmIl2 = buildUnitySerializedFile({ unityVersion: '6000.0.23f1', textAssets: [] });
    fs.writeFileSync(path.join(il2cppData, 'globalgamemanagers'), ggmIl2);

    const il2Det = detectUnityDirectory(il2cppDir);
    assert.equal(il2Det.engine, 'Unity');
    assert.equal(il2Det.runtime, 'il2cpp');
    assert.equal(il2Det.hasGlobalMetadataDat, true);
    assert.equal(il2Det.engineVersion, '6000.0.23f1');
    assert.ok(il2Det.limitations.some((l) => /IL2CPP/i.test(l)));
  });
});

test('Unity detector rejects single weak indicator and disambiguates mixed folders', () => {
  withTempDir((dir) => {
    const fakeSingle = path.join(dir, 'SingleFile');
    fs.mkdirSync(fakeSingle, { recursive: true });
    fs.writeFileSync(path.join(fakeSingle, 'UnityPlayer.dll'), 'not-enough-alone');
    const singleDet = detectUnityDirectory(fakeSingle);
    assert.equal(singleDet.engine, 'Unknown');

    // Mixed folder with dominant Unreal markers stays Unreal
    const mixedUe = path.join(dir, 'MixedUe');
    fs.mkdirSync(path.join(mixedUe, 'Engine', 'Build'), { recursive: true });
    fs.mkdirSync(path.join(mixedUe, 'Game', 'Content', 'Paks'), { recursive: true });
    fs.mkdirSync(path.join(mixedUe, 'Game', 'Binaries', 'Win64'), { recursive: true });
    fs.writeFileSync(path.join(mixedUe, 'Engine', 'Build', 'Build.version'), JSON.stringify({ MajorVersion: 5, MinorVersion: 3, PatchVersion: 2 }));
    fs.writeFileSync(path.join(mixedUe, 'Game', 'Binaries', 'Win64', 'Game-Win64-Shipping.exe'), 'exe');
    fs.writeFileSync(path.join(mixedUe, 'Game', 'Content', 'Paks', 'pakchunk0-Windows.utoc'), 'utoc');
    fs.writeFileSync(path.join(mixedUe, 'UnityPlayer.dll'), 'stray');
    const unified = detectGameEngine(mixedUe);
    assert.equal(unified.engine, 'UE5');
    assert.equal(unified.compatibilityState, 'verified_ue5');

    // Supported games filter includes verified UE4/UE5/Unity
    const filtered = filterDetectedSupportedGames([
      { name: 'UE5', gameDir: '/a', platform: 'steam', compatibilityState: 'verified_ue5' },
      { name: 'Unity', gameDir: '/b', platform: 'steam', compatibilityState: 'verified_unity' },
      { name: 'Unknown', gameDir: '/c', platform: 'steam', compatibilityState: 'unsupported_engine' },
      { name: 'MaybeUnity', gameDir: '/d', platform: 'steam', compatibilityState: 'possible_unity' },
    ]);
    assert.equal(filtered.length, 2);
    assert.equal(filterDetectedSupportedGames([
      { name: 'MaybeUnity', gameDir: '/d', platform: 'steam', compatibilityState: 'possible_unity' },
    ], { includeUncertain: true }).length, 1);
  });
});

/* ---------- 2. LZ4 Compression & UnityFS AssetBundles ---------- */

test('LZ4 codec round-trips repetitive and Georgian UTF-8 data and enforces safety cap', () => {
  const sample = Buffer.from(
    'გამარჯობა მოგზაურო! '.repeat(250) + 'Hello {playerName} <color=#ff0000>Quest!</color> '.repeat(120),
    'utf-8',
  );
  const compressed = compressLz4Block(sample);
  assert.ok(compressed.length < sample.length);
  const restored = decompressLz4Block(compressed, sample.length);
  assert.deepEqual(Buffer.from(restored), sample);

  assert.throws(
    () => decompressLz4Block(compressed, sample.length, 1024),
    UnityCompressionError,
  );
  assert.throws(() => decompressLz4Block(Uint8Array.of(0x10, 0x41), 100), UnityCompressionError);
});

test('UnityFS AssetBundle (LZ4, v7, blocksInfoAtEnd) parses, rebuilds node surgically, and rejects traversal', () => {
  const sfA = buildUnitySerializedFile({
    unityVersion: '2022.3.18f1',
    textAssets: [{ pathId: 101n, name: 'dialogue_en', content: JSON.stringify({ greet: 'Hello {playerName}!' }) }],
    extraObjects: [{ pathId: 999n, classId: 28, payload: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) }],
  });
  const untouchedNodeBytes = Uint8Array.from(Array.from({ length: 128 }, (_, i) => (i * 7) & 0xff));

  const bundleBytes = buildUnityAssetBundle({
    nodes: [
      { path: 'CAB-dialogue', data: sfA },
      { path: 'CAB-textures.resS', data: untouchedNodeBytes },
    ],
    engineVersion: '2022.3.18f1',
    formatVersion: 7,
    compression: 'lz4',
    blocksInfoAtEnd: true,
  });

  assert.equal(detectUnityAssetBundleSignature(bundleBytes), 'UnityFS');
  const parsed = parseUnityAssetBundle(bundleBytes);
  assert.equal(parsed.nodes.length, 2);
  assert.equal(parsed.engineVersion, '2022.3.18f1');
  assert.equal(parsed.blocksInfoAtEnd, true);

  const origSf = parseUnitySerializedFile(extractUnityBundleNodeBytes(parsed, 'CAB-dialogue'));
  const rebuiltSf = rebuildUnitySerializedFile(extractUnityBundleNodeBytes(parsed, 'CAB-dialogue'), {
    textAssetReplacements: { '101': JSON.stringify({ greet: 'გამარჯობა {playerName}!' }) },
  });
  assert.equal(rebuiltSf.untouchedObjectsByteIdentical, true);

  const rebuiltBundle = rebuildUnityAssetBundle(bundleBytes, { 'CAB-dialogue': rebuiltSf.bytes });
  assert.equal(rebuiltBundle.untouchedNodesVerified, true);

  const reparsedBundle = parseUnityAssetBundle(rebuiltBundle.bytes);
  const verifySf = parseUnitySerializedFile(extractUnityBundleNodeBytes(reparsedBundle, 'CAB-dialogue'));
  assert.equal(origSf.objects.length, verifySf.objects.length);
  assert.ok(verifySf.textAssets[0].text.includes('გამარჯობა {playerName}!'));
  assert.deepEqual(
    Buffer.from(extractUnityBundleNodeBytes(reparsedBundle, 'CAB-textures.resS')),
    Buffer.from(untouchedNodeBytes),
  );

  // Path traversal node must be refused
  assert.throws(() =>
    buildUnityAssetBundle({ nodes: [{ path: '../evil.assets', data: Uint8Array.of(1, 2, 3) }] }),
  );
});

/* ---------- 3. SerializedFile v17 & v22 Round-Trip + Legacy Font ---------- */

test('Unity SerializedFile v17 & v22 extract and rebuild TextAsset and Font m_FontData cleanly', () => {
  for (const formatVersion of [17, 22]) {
    const sfntOrig = makeMinimalSfntBuffer();
    const sfntNew = new Uint8Array(128);
    sfntNew.set([0x4f, 0x54, 0x54, 0x4f, 0x00, 0x02]); // OTTO header

    const untouchedPayload = Uint8Array.from([0xde, 0xad, 0xbe, 0xef, 0x11, 0x22, 0x33, 0x44]);
    const origBytes = buildUnitySerializedFile({
      unityVersion: formatVersion >= 22 ? '2022.3.18f1' : '2018.4.36f1',
      formatVersion,
      textAssets: [{ pathId: 10n, name: 'StoryText', content: 'Welcome home, hero!' }],
      fontAssets: [{ pathId: 20n, name: 'MainFont', sfntBytes: sfntOrig }],
      extraObjects: [{ pathId: 30n, classId: 28, payload: untouchedPayload }],
    });

    assert.equal(isLikelyUnitySerializedFile(origBytes), true);
    assert.equal(
      extractUnityVersionFromSerializedHeader(origBytes),
      formatVersion >= 22 ? '2022.3.18f1' : '2018.4.36f1',
    );

    const parsed = parseUnitySerializedFile(origBytes);
    assert.equal(parsed.textAssets.length, 1);
    assert.equal(parsed.textAssets[0].text, 'Welcome home, hero!');
    assert.equal(parsed.fontAssets.length, 1);
    assert.equal(parsed.fontAssets[0].name, 'MainFont');
    assert.ok(parsed.fontAssets[0].sfntBytes);

    const rebuilt = rebuildUnitySerializedFile(origBytes, {
      textAssetReplacements: { '10': 'კეთილი იყოს შენი დაბრუნება, გმირო!' },
      fontDataReplacements: { '20': sfntNew },
    });
    assert.equal(rebuilt.untouchedObjectsByteIdentical, true);

    const reparsed = parseUnitySerializedFile(rebuilt.bytes);
    assert.equal(reparsed.textAssets[0].text, 'კეთილი იყოს შენი დაბრუნება, გმირო!');
    assert.equal(reparsed.fontAssets[0].fontDataLength, sfntNew.length);
  }
});

/* ---------- 4. Addressables ---------- */

test('Addressables parses settings.json, catalog.json, catalog.bin and updates hashes safely', () => {
  const settings = parseAddressablesSettingsJson('aa/settings.json', JSON.stringify({
    m_buildTarget: 'StandaloneWindows64',
    m_CatalogLocations: [
      { m_Keys: ['AddressablesMainContentCatalog'], m_InternalId: '{RuntimePath}/catalog.json' },
      { m_Keys: ['RemoteCatalog'], m_InternalId: 'https://cdn.example.com/catalog.json' },
    ],
  }));
  assert.equal(settings.buildTarget, 'StandaloneWindows64');
  assert.equal(settings.catalogLocations.some((c) => c.isRemote), true);

  const oldHash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const newHash = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const catJson = JSON.stringify({
    m_LocatorId: 'AddressablesMainContentCatalog',
    m_InternalIdPrefixes: ['{UnityEngine.AddressableAssets.Addressables.RuntimePath}/StandaloneWindows64/'],
    m_InternalIds: [
      `0#loc_en_${oldHash}.bundle`,
      'https://cdn.example.com/remote_dlc.bundle',
    ],
    m_ProviderIds: ['UnityEngine.ResourceManagement.ResourceProviders.AssetBundleProvider'],
  });

  const cat = parseAddressablesCatalogJson('aa/catalog.json', catJson);
  assert.equal(cat.hasRemoteContent, true);
  assert.equal(cat.localBundles.length, 1);
  assert.equal(cat.remoteUrls.length, 1);

  const upd = updateAddressablesCatalogBundleMetadata(catJson, [
    { bundleFileName: 'loc_en.bundle', oldHash, newHash },
  ]);
  assert.equal(upd.updatedCount, 1);
  assert.ok(upd.updatedJsonText.includes(newHash));

  const binSummary = inspectAddressablesCatalogBinHeader(
    'aa/catalog.bin',
    Buffer.from('BINHDR\0localization_assets.bundle\0https://cdn.example.com/r.bundle\0'),
  );
  assert.equal(binSummary.catalogFormat, 'bin');
  assert.equal(binSummary.hasRemoteContent, true);
  assert.ok(binSummary.localBundles.includes('localization_assets.bundle'));
});

/* ---------- 5. Unity Localization, Custom Formats & Smart Strings ---------- */

test('Unity Localization SharedTableData + StringTable preserves IDs, Smart Strings, and locale style', () => {
  const shared = parseUnitySharedTableData(JSON.stringify({
    m_TableCollectionName: 'MenuStrings',
    m_TableCollectionNameGuidString: '11111111-2222-3333-4444-555555555555',
    m_Entries: [
      { m_Id: '1001', m_Key: 'PLAY_BTN' },
      { m_Id: '1002', m_Key: 'GREET_PLAYER' },
    ],
  }));

  const tableJson = JSON.stringify({
    m_LocaleId: { m_Code: 'en-US' },
    m_TableCollectionName: 'MenuStrings',
    m_TableCollectionNameGuidString: '11111111-2222-3333-4444-555555555555',
    m_TableData: [
      { m_Id: '1001', m_Localized: 'Play' },
      { m_Id: '1002', m_Localized: 'Hello {playerName}!', m_Metadata: { m_Items: [{ m_IsSmart: true }] } },
    ],
  });

  const parsed = parseUnityStringTable(tableJson, 'Tables/Menu_en.json', shared);
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[0].key, 'PLAY_BTN');
  assert.equal(parsed.entries[1].isSmart, true);

  const upd = updateUnityStringTableJson(tableJson, { '1001': 'თამაში', '1002': 'გამარჯობა {playerName}!' }, 'ka-GE');
  assert.equal(upd.updatedCount, 2);
  const reparsed = parseUnityStringTable(upd.updatedJson, 'Tables/Menu_ka.json', shared);
  assert.equal(reparsed.locale, 'ka-GE');
  assert.equal(reparsed.entries[0].value, 'თამაში');

  assert.equal(resolveUnityTargetLocale(['en-US', 'de-DE'], 'ka'), 'ka-GE');
  assert.equal(resolveUnityTargetLocale(['en', 'fr'], 'ka'), 'ka');
  assert.equal(resolveUnityTargetLocale(['en_US'], 'ka'), 'ka_GE');

  // Token preservation checks
  assert.equal(validateUnityTranslationTokens('<b>{0}</b> items for {playerName}', '<b>{0}</b> ნივთი {playerName}-სთვის').valid, true);
  const broken = validateUnityTranslationTokens('<b>{0}</b> {playerName}', '<b>{0}</b>');
  assert.equal(broken.valid, false);
  assert.deepEqual(broken.missingTokens, ['{playerName}']);
});

test('Unity XLIFF, UXML, .strings, YAML, TSV, and nested JSON round-trip accurately', () => {
  // XLIFF
  const xliffXml = `<?xml version="1.0" encoding="utf-8"?><xliff version="1.2"><file source-language="en" target-language="en"><body><trans-unit id="u1"><source>Start Game</source><target>Start Game</target></trans-unit></body></file></xliff>`;
  const parsedX = parseUnityXliff(xliffXml);
  assert.equal(parsedX.units[0].source, 'Start Game');
  const updX = updateUnityXliff(xliffXml, { u1: 'დაწყება' }, 'ka');
  assert.equal(parseUnityXliff(updX.updatedXml).units[0].target, 'დაწყება');

  // UXML
  const uxml = `<ui:UXML><ui:Button name="StartBtn" text="Play Now" tooltip="Launch game" /></ui:UXML>`;
  const uxmlRows = parseUnityUxmlTexts(uxml);
  assert.equal(uxmlRows.length, 2);
  const updUxml = updateUnityUxmlTexts(uxml, { 'StartBtn.text': 'ითამაშე' });
  assert.ok(updUxml.updatedContent.includes('text="ითამაშე"'));

  // .strings
  const ds = `/* Main menu */\n"menu.start" = "Start";\n`;
  assert.equal(parseDotStringsFile(ds)[0].key, 'menu.start');
  assert.ok(updateDotStringsFile(ds, { 'menu.start': 'დაწყება' }).updatedContent.includes('"დაწყება"'));

  // Unity YAML TMP & UI
  const yaml = `%YAML 1.1\n--- !u!114 &12345\nMonoBehaviour:\n  m_text: "Hello TMP"\n--- !u!114 &67890\nMonoBehaviour:\n  m_Text: "Legacy UI"\n`;
  const yamlRows = parseUnityYamlTextFields(yaml);
  assert.equal(yamlRows.length, 2);
  const updYaml = updateUnityYamlTextFields(yaml, {
    'fileId:12345:m_text:1': 'გამარჯობა TMP',
    'fileId:67890:m_Text:1': 'ძველი UI',
  });
  assert.equal(updYaml.updatedCount, 2);
  assert.ok(updYaml.updatedContent.includes('გამარჯობა TMP'));

  // TSV
  const tsv = `key\tsource\ttarget\nk1\tExit\t\n`;
  assert.equal(parseTsvLocalization(tsv)[0].sourceText, 'Exit');

  // Nested JSON
  const nested = JSON.stringify({ ui: { buttons: { ok: 'OK', cancel: 'Cancel' } } });
  const flat = flattenUnityNestedJson(JSON.parse(nested));
  assert.equal(flat.length, 2);
  const updJson = updateUnityNestedJson(nested, { 'ui.buttons.ok': 'კარგი' });
  assert.ok(updJson.updatedJson.includes('კარგი'));
});

/* ---------- 6. Fonts, TMP & Compatibility Matrix ---------- */

test('TMP Font Asset descriptor checks actual Mkhedruli/Mtavruli character table and style matching', () => {
  const staticMissing = inspectTmpFontAssetDescriptor(JSON.stringify({
    m_Name: 'LiberationSans SDF',
    m_AtlasPopulationMode: 0,
    m_AtlasWidth: 1024,
    m_AtlasHeight: 1024,
    m_FaceInfo: { m_FamilyName: 'Liberation Sans', m_StyleName: 'Regular', m_PointSize: 86 },
    m_CharacterTable: [{ m_Unicode: 65 }, { m_Unicode: 66 }],
    m_GlyphTable: [{}, {}],
  }));
  assert.equal(staticMissing.atlasPopulationMode, 'Static');
  assert.equal(staticMissing.hasFullGeorgian, false);
  const evalStatic = evaluateUnityFontAsset(
    { pathId: '1', name: 'LiberationSans SDF', kind: 'tmp_font_asset', rawObjectByteStart: 0, rawObjectByteSize: 100 },
    [],
    staticMissing,
  );
  assert.equal(evalStatic.strategy, 'static_tmp_atlas_incompatible');

  // Complete Georgian character table passes
  const allKaCps = [
    ...Array.from({ length: 33 }, (_, i) => 0x10d0 + i),
    ...Array.from({ length: 43 }, (_, i) => 0x1c90 + i),
    0x1cbd, 0x1cbe, 0x1cbf,
  ];
  const dynamicFull = inspectTmpFontAssetDescriptor(JSON.stringify({
    m_Name: 'NotoSansGeorgian SDF',
    m_AtlasPopulationMode: 1,
    m_CharacterTable: allKaCps.map((cp) => ({ m_Unicode: cp })),
  }));
  assert.equal(dynamicFull.hasFullGeorgian, true);
  assert.equal(dynamicFull.mkhedruliCoveragePct, 100);
  assert.equal(dynamicFull.mtavruliCoveragePct, 100);

  // Style matching preserves Bold/Italic
  const matched = selectStyleMatchedUnityFontVariant('Bold Italic', [
    { name: 'NotoSansGeorgian', subfamilyName: 'Regular' },
    { name: 'NotoSansGeorgian', subfamilyName: 'Bold Italic' },
    { name: 'NotoSansGeorgian', subfamilyName: 'Bold' },
  ]);
  assert.equal(matched?.subfamilyName, 'Bold Italic');

  // Compatibility matrix & capability report
  assert.ok(UNITY_COMPATIBILITY_MATRIX.length >= 5);
  assert.equal(matchUnityCompatibilityEntry('2022.3.18f1')?.id, 'unity_2022');
  const cap = buildUnityCapabilityReport({
    engineVersion: '6000.0.10f1',
    runtime: 'il2cpp',
    confidenceScore: 85,
    hasAddressables: true,
    hasRemoteAddressables: true,
    hasAssetBundles: true,
    hasLocalizationPackage: true,
  });
  assert.equal(cap.overall, 'supported_with_limitations');
  assert.equal(cap.capabilities.translation, 'fully_supported');
  assert.equal(cap.capabilities.runtimeVerification, 'read_only_inspection');
});

/* ---------- 7. End-to-End Pipeline: Detect -> Extract -> Translate -> Build -> Verify -> Install -> Restore ---------- */

test('End-to-end Unity pipeline runs via unified autoAnalyzeAndExtractGame, rebuilds, verifies, installs, and restores', async () => {
  await withTempDir(async (root) => {
    const gameDir = path.join(root, 'MyUnityGame');
    const dataDir = path.join(gameDir, 'MyUnityGame_Data');
    const saLocDir = path.join(dataDir, 'StreamingAssets', 'Localization');
    const aaDir = path.join(dataDir, 'StreamingAssets', 'aa');
    const outDir = path.join(root, 'build_out');
    const backupsRoot = path.join(root, 'backups');
    fs.mkdirSync(saLocDir, { recursive: true });
    fs.mkdirSync(aaDir, { recursive: true });

    // Create standalone Windows x64 Mono Unity fixture
    fs.writeFileSync(path.join(gameDir, 'MyUnityGame.exe'), makeFakePeExe(0x8664));
    fs.writeFileSync(path.join(gameDir, 'UnityPlayer.dll'), makeFakePeExe(0x8664));
    fs.mkdirSync(path.join(dataDir, 'Managed'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'Managed', 'Unity.Localization.dll'), 'stub');

    const ggm = buildUnitySerializedFile({ unityVersion: '2022.3.18f1', textAssets: [] });
    fs.writeFileSync(path.join(dataDir, 'globalgamemanagers'), ggm);

    // Traditional resources.assets containing TextAsset
    const resAssets = buildUnitySerializedFile({
      unityVersion: '2022.3.18f1',
      textAssets: [{ pathId: 501n, name: 'Intro', content: 'Press {0} to continue.' }],
      extraObjects: [{ pathId: 777n, classId: 28, payload: Uint8Array.from([1, 3, 5, 7, 9, 11, 13, 15]) }],
    });
    fs.writeFileSync(path.join(dataDir, 'resources.assets'), resAssets);

    // AssetBundle containing a TextAsset
    const bundleSf = buildUnitySerializedFile({
      unityVersion: '2022.3.18f1',
      textAssets: [{ pathId: 201n, name: 'ui_bundle_text', content: 'Inventory' }],
    });
    const bundlePath = path.join(aaDir, 'ui_en.bundle');
    fs.writeFileSync(
      bundlePath,
      buildUnityAssetBundle({
        nodes: [{ path: 'CAB-ui', data: bundleSf }],
        engineVersion: '2022.3.18f1',
        compression: 'lz4',
      }),
    );

    // SharedTableData + StringTable JSON
    fs.writeFileSync(
      path.join(saLocDir, 'SharedTableData_UI.json'),
      JSON.stringify({
        m_TableCollectionName: 'UI',
        m_TableCollectionNameGuidString: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        m_Entries: [{ m_Id: '10', m_Key: 'PLAY' }],
      }),
    );
    fs.writeFileSync(
      path.join(saLocDir, 'UI_en.json'),
      JSON.stringify({
        m_LocaleId: { m_Code: 'en' },
        m_TableCollectionName: 'UI',
        m_TableCollectionNameGuidString: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        m_TableData: [{ m_Id: '10', m_Localized: 'Play Game' }],
      }),
    );

    // 1. Unified inspection & adapter selection
    const inspected = inspectGameDirectory(gameDir);
    assert.equal(inspected.engine, 'Unity');
    assert.equal(inspected.engineVersion, '2022.3.18f1');
    assert.equal(getEngineAdapterForDirectory(gameDir).adapter.id, 'unity-engine-native');

    // 2. Unified autoAnalyzeAndExtractGame routes automatically to Unity adapter
    const extracted = await autoAnalyzeAndExtractGame({
      projectId: 'proj_unity_e2e',
      gameDir,
      toolsDir: path.join(root, 'tools'),
      workspaceRoot: path.join(root, 'ws'),
    });
    assert.equal(extracted.summary.engine, 'Unity');
    assert.equal(extracted.summary.adapterId, 'unity-engine-native');
    assert.ok(extracted.entries.length >= 3);

    // 3. Translate entries preserving placeholder {0}
    const translatedEntries: TranslationEntry[] = extracted.entries.map((e) => {
      if (e.sourceText === 'Press {0} to continue.') {
        return { ...e, translatedText: 'დააჭირე {0} გასაგრძელებლად.', status: 'translated' };
      }
      if (e.sourceText === 'Inventory') {
        return { ...e, translatedText: 'ინვენტარი', status: 'translated' };
      }
      if (e.sourceText === 'Play Game') {
        return { ...e, translatedText: 'თამაშის დაწყება', status: 'translated' };
      }
      return e;
    });

    // 4. Build & round-trip verify
    const adapter = new UnityEngineAdapter();
    const buildRes = await adapter.build({
      projectId: 'proj_unity_e2e',
      gameDir,
      outputDir: outDir,
      entries: translatedEntries,
      targetLanguage: 'ka',
    });
    assert.equal(buildRes.validationPassed, true);
    assert.equal(buildRes.manifest.validationLayers.serializationRoundTrip, true);
    assert.equal(buildRes.manifest.validationLayers.runtimeCompatibility, 'not_executed');
    assert.ok(buildRes.manifest.totalTranslationsApplied >= 3);

    // 5. Anti-cheat refuses installation safely
    const blockedInstall = adapter.install({
      gameDir,
      buildResult: buildRes,
      backupsRoot,
      projectId: 'proj_unity_e2e',
      antiCheatDetected: true,
      antiCheatName: 'Easy Anti-Cheat',
    });
    assert.equal(blockedInstall.installed, false);

    // 6. Real install with backup, verify modified file on disk, then restore byte-for-byte
    const origResHash = fs.readFileSync(path.join(dataDir, 'resources.assets'));
    const installRes = adapter.install({
      gameDir,
      buildResult: buildRes,
      backupsRoot,
      projectId: 'proj_unity_e2e',
    });
    assert.equal(installRes.installed, true);
    const installedResParsed = parseUnitySerializedFile(fs.readFileSync(path.join(dataDir, 'resources.assets')));
    assert.equal(installedResParsed.textAssets[0].text, 'დააჭირე {0} გასაგრძელებლად.');

    const restoreRes = adapter.restore(installRes.restoreManifestPath);
    assert.ok(restoreRes.restoredFiles.length >= 3);
    assert.deepEqual(fs.readFileSync(path.join(dataDir, 'resources.assets')), origResHash);

    // 7. Database backward compatibility: stores Unity project + Unreal project together
    const db = new QartuDatabase(path.join(root, 'db'));
    try {
      await db.init();
    const unityProject: GameProject = {
      id: 'proj_unity_e2e',
      name: 'MyUnityGame',
      executable: 'MyUnityGame.exe',
      developer: '',
      publisher: '',
      releaseYear: '',
      engine: 'Unity',
      engineVersion: '2022.3.18f1',
      gameDir,
      platform: 'manual',
      installSizeBytes: 1024,
      sourceLanguage: 'en',
      targetLanguage: 'ka',
      availableLanguages: ['en'],
      archiveFormats: ['.bundle', '.assets'],
      encryptionDetected: false,
      aesKeyConfigured: false,
      antiCheatDetected: false,
      status: 'extracted',
      patchInstallPath: dataDir,
      patchPathVerified: false,
      aiProfile: 'natural_ka',
      aiInstructions: '',
      lastModified: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      stats: {
        totalStrings: translatedEntries.length,
        translatedStrings: 3,
        aiDraftStrings: 0,
        needsReviewStrings: 0,
        verifiedStrings: 0,
        skippedStrings: 0,
        errorStrings: 0,
        totalFonts: 0,
        replacedFonts: 0,
        totalAudio: 0,
        localizedAudio: 0,
      },
      extractionReport: {
        extractedTextAssets: 3,
        extractedFonts: 0,
        extractedAudio: 0,
        supportedNotExtracted: 0,
        partiallySupportedFormats: [],
        unsupportedFormats: [],
        encryptedArchives: [],
        requiresGameAdapter: true,
        notes: [],
      },
      adapterId: 'unity-engine-native',
      unityProfile: extracted.summary.unityProfile,
    };
    db.saveProject(unityProject);
    db.saveEntries('proj_unity_e2e', translatedEntries);
    assert.equal(db.getProjects().find((p) => p.id === 'proj_unity_e2e')?.engine, 'Unity');
    assert.ok(db.getKnowledgeBase().some((k) => k.id === 'kb_unity_bundles_addressables'));
    } finally {
      db.close();
    }
  });
});
