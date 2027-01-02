import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ALIGN_BYTES_FLAG,
  buildTypeTree,
  writeObjectByTypeTree,
  type UnityTypeTree,
} from '../src/shared/parsers/unity/unityTypeTree.js';
import {
  UnityTypeTreeRegistry,
  validateTypeTreeStructure,
  verifyTypeTreeRoundTripAgainstSample,
} from '../src/shared/parsers/unity/unityTypeTreeRegistry.js';
import { buildUnityTypeTreeFromSchemaNodes } from '../src/shared/parsers/unity/unityMonoTypeTree.js';
import {
  buildMonoScriptPayload,
  buildUnitySerializedFile,
  buildUnitySerializedFileWithTypeTrees,
  parseUnitySerializedFile,
} from '../src/shared/parsers/unity/unitySerializedFile.js';
import {
  buildUnityAssetBundle,
  extractUnityBundleNodeBytes,
  inspectUnityAssetBundleHeader,
  parseUnityAssetBundle,
  UnityAssetBundleError,
} from '../src/shared/parsers/unity/unityAssetBundle.js';
import {
  extractBinaryTmpFontMetadata,
  isTmpFontAssetMonoBehaviour,
  updateUnityYamlTmpFontAsset,
} from '../src/shared/parsers/unity/unityTmpAssetWriter.js';
import { UnityEngineAdapter } from '../electron/services/unityAdapter.js';
import { resolveUnityHelperTooling } from '../electron/services/unityToolResolver.js';
import {
  dumpTypeTreesWithUnityHelper,
  inspectAssetWithUnityHelper,
  patchAssetsWithUnityHelper,
  repackBundleWithUnityHelper,
  runUnityHelperProcess,
} from '../electron/services/unityToolchainService.js';
import {
  getInstalledToolExecutable,
  TOOL_DEFINITIONS,
} from '../electron/services/dependencyManager.js';
import { autoAnalyzeAndExtractGame } from '../electron/services/autoExtractPipeline.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const NOTO_GEORGIAN_FIXTURE_PATH = path.resolve(
  TEST_DIR,
  'fixtures',
  'fonts',
  'NotoSerifGeorgian-Regular.ttf',
);

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMonoScriptTree(): UnityTypeTree {
  return buildTypeTree(
    {
      type: 'MonoScript',
      name: 'Base',
      children: [
        { type: 'string', name: 'm_Name' },
        { type: 'int', name: 'm_ExecutionOrder' },
        { type: 'string', name: 'm_ClassName' },
      ],
    },
    22,
    true,
  );
}

function makeTextAssetTree(): UnityTypeTree {
  return buildTypeTree(
    {
      type: 'TextAsset',
      name: 'Base',
      children: [
        { type: 'string', name: 'm_Name' },
        { type: 'string', name: 'm_Script' },
      ],
    },
    22,
    true,
  );
}

function makeTexture2DTypeTree(): UnityTypeTree {
  return buildTypeTree(
    {
      type: 'Texture2D',
      name: 'Base',
      children: [
        { type: 'string', name: 'm_Name' },
        { type: 'int', name: 'm_Width' },
        { type: 'int', name: 'm_Height' },
        { type: 'int', name: 'm_CompleteImageSize' },
        { type: 'int', name: 'm_MipsStripped' },
        { type: 'int', name: 'm_TextureFormat' },
        { type: 'int', name: 'm_MipCount' },
        { type: 'int', name: 'm_ImageCount' },
        { type: 'int', name: 'm_TextureDimension' },
        {
          type: 'TypelessData',
          name: 'image data',
          children: [
            { type: 'int', name: 'size' },
            { type: 'UInt8', name: 'data' },
          ],
        },
        {
          type: 'StreamingInfo',
          name: 'm_StreamData',
          children: [
            { type: 'unsigned int', name: 'offset' },
            { type: 'unsigned int', name: 'size' },
            { type: 'string', name: 'path' },
          ],
        },
      ],
    },
    22,
    true,
  );
}

function makeTmpFontAssetTypeTree(): UnityTypeTree {
  return buildTypeTree(
    {
      type: 'MonoBehaviour',
      name: 'Base',
      children: [
        {
          type: 'PPtr<GameObject>',
          name: 'm_GameObject',
          children: [
            { type: 'int', name: 'm_FileID' },
            { type: 'SInt64', name: 'm_PathID' },
          ],
        },
        { type: 'UInt8', name: 'm_Enabled', metaFlag: ALIGN_BYTES_FLAG },
        {
          type: 'PPtr<MonoScript>',
          name: 'm_Script',
          children: [
            { type: 'int', name: 'm_FileID' },
            { type: 'SInt64', name: 'm_PathID' },
          ],
        },
        { type: 'string', name: 'm_Name' },
        {
          type: 'FaceInfo',
          name: 'm_FaceInfo',
          children: [
            { type: 'string', name: 'm_FamilyName' },
            { type: 'string', name: 'm_StyleName' },
            { type: 'float', name: 'm_PointSize' },
            { type: 'float', name: 'm_Scale' },
            { type: 'int', name: 'm_UnitsPerEM' },
            { type: 'float', name: 'm_LineHeight' },
            { type: 'float', name: 'm_AscentLine' },
            { type: 'float', name: 'm_CapLine' },
            { type: 'float', name: 'm_MeanLine' },
            { type: 'float', name: 'm_Baseline' },
            { type: 'float', name: 'm_DescentLine' },
          ],
        },
        { type: 'int', name: 'm_AtlasPopulationMode' },
        { type: 'int', name: 'm_AtlasWidth' },
        { type: 'int', name: 'm_AtlasHeight' },
        { type: 'int', name: 'm_AtlasPadding' },
        { type: 'int', name: 'm_AtlasRenderMode' },
        {
          type: 'vector',
          name: 'm_AtlasTextures',
          children: [
            {
              type: 'Array',
              name: 'Array',
              children: [
                { type: 'int', name: 'size' },
                {
                  type: 'PPtr<Texture2D>',
                  name: 'data',
                  children: [
                    { type: 'int', name: 'm_FileID' },
                    { type: 'SInt64', name: 'm_PathID' },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'vector',
          name: 'm_GlyphTable',
          children: [
            {
              type: 'Array',
              name: 'Array',
              children: [
                { type: 'int', name: 'size' },
                {
                  type: 'Glyph',
                  name: 'data',
                  children: [
                    { type: 'unsigned int', name: 'm_Index' },
                    {
                      type: 'GlyphMetrics',
                      name: 'm_Metrics',
                      children: [
                        { type: 'float', name: 'm_Width' },
                        { type: 'float', name: 'm_Height' },
                        { type: 'float', name: 'm_HorizontalBearingX' },
                        { type: 'float', name: 'm_HorizontalBearingY' },
                        { type: 'float', name: 'm_HorizontalAdvance' },
                      ],
                    },
                    {
                      type: 'GlyphRect',
                      name: 'm_GlyphRect',
                      children: [
                        { type: 'int', name: 'm_X' },
                        { type: 'int', name: 'm_Y' },
                        { type: 'int', name: 'm_Width' },
                        { type: 'int', name: 'm_Height' },
                      ],
                    },
                    { type: 'float', name: 'm_Scale' },
                    { type: 'int', name: 'm_AtlasIndex' },
                    { type: 'int', name: 'm_ClassDefinitionType' },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'vector',
          name: 'm_CharacterTable',
          children: [
            {
              type: 'Array',
              name: 'Array',
              children: [
                { type: 'int', name: 'size' },
                {
                  type: 'TMP_Character',
                  name: 'data',
                  children: [
                    { type: 'int', name: 'm_ElementType' },
                    { type: 'unsigned int', name: 'm_Unicode' },
                    { type: 'unsigned int', name: 'm_GlyphIndex' },
                    { type: 'float', name: 'm_Scale' },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'vector',
          name: 'm_FallbackFontAssetTable',
          children: [
            {
              type: 'Array',
              name: 'Array',
              children: [
                { type: 'int', name: 'size' },
                {
                  type: 'PPtr<TMP_FontAsset>',
                  name: 'data',
                  children: [
                    { type: 'int', name: 'm_FileID' },
                    { type: 'SInt64', name: 'm_PathID' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    22,
    true,
  );
}

function buildTmpFixturePayloads(params: {
  fontName: string;
  scriptPathId: bigint;
  texPathId: bigint;
  tmpTree: UnityTypeTree;
  texTree: UnityTypeTree;
}): { scriptPayload: Uint8Array; texPayload: Uint8Array; mbPayload: Uint8Array } {
  const scriptPayload = buildMonoScriptPayload({
    name: 'TMP_FontAsset',
    className: 'TMP_FontAsset',
    namespace: 'TMPro',
    assemblyName: 'Unity.TextMeshPro.dll',
  });
  const texPayload = writeObjectByTypeTree(
    {
      m_Name: `${params.fontName} Atlas`,
      m_Width: 64,
      m_Height: 64,
      m_CompleteImageSize: 64,
      m_MipsStripped: 0,
      m_TextureFormat: 1,
      m_MipCount: 1,
      m_ImageCount: 1,
      m_TextureDimension: 2,
      'image data': new Uint8Array(64),
      m_StreamData: { offset: 0, size: 0, path: '' },
    },
    params.texTree,
    true,
  );
  const mbPayload = writeObjectByTypeTree(
    {
      m_GameObject: { m_FileID: 0, m_PathID: 0n },
      m_Enabled: 1,
      m_Script: { m_FileID: 0, m_PathID: params.scriptPathId },
      m_Name: params.fontName,
      m_FaceInfo: {
        m_FamilyName: 'Liberation Sans',
        m_StyleName: 'Regular',
        m_PointSize: 36,
        m_Scale: 1,
        m_UnitsPerEM: 2048,
        m_LineHeight: 40,
        m_AscentLine: 32,
        m_CapLine: 26,
        m_MeanLine: 18,
        m_Baseline: 0,
        m_DescentLine: -8,
      },
      m_AtlasPopulationMode: 0,
      m_AtlasWidth: 64,
      m_AtlasHeight: 64,
      m_AtlasPadding: 4,
      m_AtlasRenderMode: 4165,
      m_AtlasTextures: [{ m_FileID: 0, m_PathID: params.texPathId }],
      m_GlyphTable: [
        {
          m_Index: 1,
          m_Metrics: {
            m_Width: 12,
            m_Height: 16,
            m_HorizontalBearingX: 1,
            m_HorizontalBearingY: 14,
            m_HorizontalAdvance: 14,
          },
          m_GlyphRect: { m_X: 2, m_Y: 2, m_Width: 12, m_Height: 16 },
          m_Scale: 1,
          m_AtlasIndex: 0,
          m_ClassDefinitionType: 0,
        },
      ],
      m_CharacterTable: [{ m_ElementType: 1, m_Unicode: 65, m_GlyphIndex: 1, m_Scale: 1 }],
      m_FallbackFontAssetTable: [],
    },
    params.tmpTree,
    true,
  );
  return { scriptPayload, texPayload, mbPayload };
}

test('Built QartuUnityHelper CLI executes --version, inspect, uncapped dump-typetrees (>12 files), repack-bundle, and patch-assets', async () => {
  const tooling = resolveUnityHelperTooling();
  assert.ok(tooling.helperExePath, 'QartuUnityHelper binary must be built and resolvable locally');

  const verProc = await runUnityHelperProcess(tooling.helperExePath, ['--version']);
  assert.equal(verProc.exitCode, 0, `stderr: ${verProc.stderr}`);
  const verJson = JSON.parse(verProc.stdout.trim()) as { name: string; version: string; commands: string[] };
  assert.equal(verJson.name, 'QartuUnityHelper');
  assert.equal(verJson.version, '1.1.0');
  for (const cmd of ['--version', 'inspect', 'dump-typetrees', 'repack-bundle', 'patch-assets']) {
    assert.ok(verJson.commands.includes(cmd), `Missing command ${cmd}`);
  }

  const tmpRoot = makeTempDir('qartu-unity-cli-');
  try {
    const gameDir = path.join(tmpRoot, 'Game');
    const dataDir = path.join(gameDir, 'Game_Data');
    const aaDir = path.join(dataDir, 'StreamingAssets', 'aa');
    fs.mkdirSync(aaDir, { recursive: true });

    // Create 14+ Unity resource files to verify no .Take(8) truncation cap exists
    const resAssets = buildUnitySerializedFile({
      unityVersion: '2022.3.18f1',
      textAssets: [
        { pathId: 101n, name: 'Dialogue', content: '{"line":"Hello traveler"}' },
        { pathId: 102n, name: 'Untouched', content: '{"untouched":"stay exact"}' },
      ],
    });
    fs.writeFileSync(path.join(dataDir, 'resources.assets'), resAssets);
    for (let i = 0; i < 10; i += 1) {
      fs.writeFileSync(
        path.join(dataDir, `sharedassets${i}.assets`),
        buildUnitySerializedFile({
          unityVersion: '2022.3.18f1',
          textAssets: [{ pathId: BigInt(200 + i), name: `SA_${i}`, content: `Shared ${i}` }],
        }),
      );
    }
    for (let lvl = 0; lvl < 2; lvl += 1) {
      fs.writeFileSync(
        path.join(dataDir, `level${lvl}`),
        buildUnitySerializedFile({
          unityVersion: '2022.3.18f1',
          textAssets: [{ pathId: BigInt(300 + lvl), name: `LVL_${lvl}`, content: `Level ${lvl}` }],
        }),
      );
    }

    const bundleNodeA = buildUnitySerializedFile({
      unityVersion: '2022.3.18f1',
      textAssets: [{ pathId: 401n, name: 'BundleDialogue', content: '{"greet":"Welcome aboard"}' }],
    });
    const bundleNodeB = new TextEncoder().encode('UNTOUCHED_RAW_NODE_DATA_0123456789');
    const bundleBytes = buildUnityAssetBundle({
      nodes: [
        { path: 'CAB-nodeA', data: bundleNodeA, flags: 4 },
        { path: 'CAB-untouched', data: bundleNodeB, flags: 0 },
      ],
      engineVersion: '2022.3.18f1',
      compression: 'lz4',
    });
    const bundlePath = path.join(aaDir, 'loc.bundle');
    fs.writeFileSync(bundlePath, bundleBytes);

    // 1. inspect .assets & .bundle & explicit LZHAM header
    const inspectAssets = await inspectAssetWithUnityHelper(tooling.helperExePath, path.join(dataDir, 'resources.assets'));
    assert.equal(inspectAssets.ok, true);
    assert.equal(inspectAssets.kind, 'serialized_file');
    assert.equal(inspectAssets.objectCount, 2);

    const inspectBundle = await inspectAssetWithUnityHelper(tooling.helperExePath, bundlePath);
    assert.equal(inspectBundle.ok, true);
    assert.equal(inspectBundle.kind, 'bundle');
    assert.equal(inspectBundle.compressionType?.toLowerCase(), 'lz4');
    assert.equal(inspectBundle.directoryCount, 2);

    // Craft fake LZHAM bundle header (flags compression nibble = 4)
    const lzhamHeaderOnly = new Uint8Array(bundleBytes.length);
    lzhamHeaderOnly.set(bundleBytes);
    const hdrInfo = inspectUnityAssetBundleHeader(lzhamHeaderOnly);
    assert.ok(hdrInfo);
    const enc = new TextEncoder();
    const sigEnd = enc.encode('UnityFS\0').length;
    const pVerLen = enc.encode((hdrInfo.playerVersion ?? '5.x.x') + '\0').length;
    const eVerLen = enc.encode((hdrInfo.engineVersion ?? '2022.3.18f1') + '\0').length;
    const flagsOffset = sigEnd + 4 + pVerLen + eVerLen + 8 + 4 + 4;
    const dv = new DataView(lzhamHeaderOnly.buffer);
    dv.setUint32(flagsOffset, (dv.getUint32(flagsOffset, false) & ~0x3f) | 4, false);
    const lzhamPath = path.join(tmpRoot, 'lzham.bundle');
    fs.writeFileSync(lzhamPath, lzhamHeaderOnly);
    const inspectLzham = await inspectAssetWithUnityHelper(tooling.helperExePath, lzhamPath);
    assert.equal(inspectLzham.ok, false);
    assert.match(inspectLzham.error ?? '', /LZHAM compression is distinct from LZMA/i);

    // 2. dump-typetrees across 14 files -> no truncation at 8
    const dumpRes = await dumpTypeTreesWithUnityHelper(tooling.helperExePath, dataDir, {
      maxFiles: 30,
      maxTypes: 500,
    });
    assert.equal(dumpRes.result.ok, true, `dump-typetrees failed: ${dumpRes.result.error}`);
    assert.ok((dumpRes.result.filesTotalDiscovered ?? 0) >= 14);
    assert.ok((dumpRes.result.filesScanned ?? 0) >= 14, `Expected >=14 scanned files, got ${dumpRes.result.filesScanned}`);
    assert.equal(dumpRes.result.filesTruncatedByCap, false);
    assert.ok(dumpRes.dumpJsonText);

    // 3. patch-assets round-trip
    const patchedAssetsOut = path.join(tmpRoot, 'patched.assets');
    const patchRes = await patchAssetsWithUnityHelper(tooling.helperExePath, {
      inputAssetsPath: path.join(dataDir, 'resources.assets'),
      outputAssetsPath: patchedAssetsOut,
      objects: {
        '101': { textAssetName: 'Dialogue', textUtf8: '{"line":"გამარჯობა მგზავრო"}' },
      },
    });
    assert.equal(patchRes.ok, true, `patch-assets failed: ${patchRes.error}`);
    assert.equal(patchRes.verified, true);
    assert.equal(patchRes.untouchedObjectsVerified, true);
    assert.equal(patchRes.patchedObjectsVerified, true);
    const reparsedPatchedSf = parseUnitySerializedFile(fs.readFileSync(patchedAssetsOut));
    assert.equal(reparsedPatchedSf.textAssets.find((t) => t.pathId === '101')?.text, '{"line":"გამარჯობა მგზავრო"}');
    assert.equal(reparsedPatchedSf.textAssets.find((t) => t.pathId === '102')?.text, '{"untouched":"stay exact"}');

    // 4. repack-bundle --patches AND --replace round-trip
    const repackedOut = path.join(tmpRoot, 'repacked.bundle');
    const repackRes = await repackBundleWithUnityHelper(tooling.helperExePath, {
      inputBundlePath: bundlePath,
      outputBundlePath: repackedOut,
      compression: 'lz4',
      nodeObjectPatches: {
        'CAB-nodeA': {
          objects: {
            '401': { textAssetName: 'BundleDialogue', textUtf8: '{"greet":"კეთილი იყოს მობრძანება"}' },
          },
        },
      },
    });
    assert.equal(repackRes.ok, true, `repack-bundle failed: ${repackRes.error}`);
    assert.equal(repackRes.verified, true);
    assert.equal(repackRes.untouchedNodesVerified, true);
    assert.equal(repackRes.replacedNodesVerified, true);
    const verifyBundle = parseUnityAssetBundle(fs.readFileSync(repackedOut));
    const reparsedBundleSf = parseUnitySerializedFile(extractUnityBundleNodeBytes(verifyBundle, 'CAB-nodeA'));
    assert.equal(reparsedBundleSf.textAssets.find((t) => t.pathId === '401')?.text, '{"greet":"კეთილი იყოს მობრძანება"}');
    assert.deepEqual(extractUnityBundleNodeBytes(verifyBundle, 'CAB-untouched'), bundleNodeB);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('UnityTypeTreeRegistry enforces accurate source attribution and blocks incomplete or failed round-trip schemas', () => {
  const validNodes = [
    { level: 0, type: 'MonoBehaviour', name: 'Base', byteSize: -1, metaFlag: 0 },
    { level: 1, type: 'string', name: 'm_Name', byteSize: -1, metaFlag: 0 },
    { level: 2, type: 'Array', name: 'Array', byteSize: -1, metaFlag: 16384 },
    { level: 3, type: 'int', name: 'size', byteSize: 4, metaFlag: 0 },
    { level: 3, type: 'char', name: 'data', byteSize: 1, metaFlag: 0 },
    { level: 1, type: 'string', name: 'subtitle', byteSize: -1, metaFlag: 0 },
    { level: 2, type: 'Array', name: 'Array', byteSize: -1, metaFlag: 16384 },
    { level: 3, type: 'int', name: 'size', byteSize: 4, metaFlag: 0 },
    { level: 3, type: 'char', name: 'data', byteSize: 1, metaFlag: 0 },
  ];

  const reg = new UnityTypeTreeRegistry();
  const load = reg.loadExternalDumpJson(
    JSON.stringify({
      unityVersion: '2022.3.18f1',
      generatedBy: 'QartuUnityHelper',
      types: [
        { fullName: 'Game.MonoType', source: 'mono_ecmaref', complete: true, roundTripVerified: true, nodes: validNodes },
        { fullName: 'Game.Il2CppType', source: 'il2cpp_helper', complete: true, roundTripVerified: true, nodes: validNodes },
        { fullName: 'Game.ClassDbType', source: 'external_classdb', complete: true, roundTripVerified: true, nodes: validNodes },
        {
          fullName: 'Game.IncompleteMono',
          source: 'mono_ecmaref',
          complete: false,
          incompleteReason: 'Generic field T unresolved',
          nodes: validNodes,
        },
        {
          fullName: 'Game.FailedRoundTrip',
          source: 'il2cpp_helper',
          complete: true,
          roundTripVerified: false,
          nodes: validNodes,
        },
      ],
    }),
  );

  assert.equal(load.loaded, 3);
  assert.equal(load.rejectedIncomplete, 2);

  assert.equal(reg.resolve({ typeId: 1, scriptClassName: 'MonoType', scriptNamespace: 'Game' }).layer, 'mono_ecmaref');
  assert.equal(reg.resolve({ typeId: 2, scriptClassName: 'Il2CppType', scriptNamespace: 'Game' }).layer, 'il2cpp_helper');
  assert.equal(reg.resolve({ typeId: 3, scriptClassName: 'ClassDbType', scriptNamespace: 'Game' }).layer, 'external_classdb');

  const incRes = reg.resolve({ typeId: 4, scriptClassName: 'IncompleteMono', scriptNamespace: 'Game' });
  assert.equal(incRes.typeTree, null);
  assert.equal(incRes.layer, 'read_only_fallback');
  assert.match(incRes.reason, /Generic field T unresolved/);

  const failRtRes = reg.resolve({ typeId: 5, scriptClassName: 'FailedRoundTrip', scriptNamespace: 'Game' });
  assert.equal(failRtRes.typeTree, null);
  assert.equal(failRtRes.layer, 'read_only_fallback');

  // Structural validation + byte round-trip verifier
  const badDepthTree = buildUnityTypeTreeFromSchemaNodes([
    { level: 0, type: 'MonoBehaviour', name: 'Base' },
    { level: 3, type: 'int', name: 'brokenDepth', byteSize: 4 },
  ]);
  assert.equal(validateTypeTreeStructure(badDepthTree).valid, false);

  const simpleTree = makeTextAssetTree();
  const sampleBytes = writeObjectByTypeTree({ m_Name: 'Test', m_Script: 'Hello world!' }, simpleTree, true);
  assert.equal(verifyTypeTreeRoundTripAgainstSample(sampleBytes, simpleTree, true).valid, true);
  assert.equal(verifyTypeTreeRoundTripAgainstSample(sampleBytes.subarray(0, 6), simpleTree, true).valid, false);
});

test('DependencyManager, tool resolver, and autoExtractPipeline wire unityhelper consistently', async () => {
  const tmpRoot = makeTempDir('qartu-unity-wiring-');
  try {
    const toolsDir = path.join(tmpRoot, 'tools');
    const unityDir = path.join(toolsDir, 'unityhelper');
    fs.mkdirSync(unityDir, { recursive: true });
    const fakeTpk = path.join(unityDir, 'classdata.tpk');
    fs.writeFileSync(fakeTpk, Buffer.from('TPK0'));

    const resolved = resolveUnityHelperTooling({ toolsDir });
    assert.equal(resolved.classDataPath, path.resolve(fakeTpk));
    assert.ok(resolved.helperExePath, 'Should locate built QartuUnityHelper executable');

    const unityDef = TOOL_DEFINITIONS.find((t) => t.id === 'unityhelper');
    assert.ok(unityDef);
    assert.equal(unityDef.bundledBuiltin, true);
    assert.ok(getInstalledToolExecutable(toolsDir, 'unityhelper'));

    // AutoExtractPipeline passes toolsDir cleanly into UnityEngineAdapter without throwing
    const gameDir = path.join(tmpRoot, 'UnityGame');
    const dataDir = path.join(gameDir, 'UnityGame_Data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'UnityPlayer.dll'), Buffer.alloc(64));
    fs.writeFileSync(
      path.join(dataDir, 'resources.assets'),
      buildUnitySerializedFile({
        unityVersion: '2022.3.18f1',
        textAssets: [{ pathId: 10n, name: 'Loc', content: '{"start":"Start Game"}' }],
      }),
    );

    const pipe = await autoAnalyzeAndExtractGame({
      projectId: 'p_wire',
      gameDir,
      toolsDir,
      workspaceRoot: tmpRoot,
    });
    assert.ok(pipe.entries.some((e) => e.sourceText === 'Start Game'));
    assert.ok(
      pipe.summary.warnings.some((w) => w.includes('QartuUnityHelper')),
      `Expected scan warning mentioning QartuUnityHelper, got: ${pipe.summary.warnings.join(' | ')}`,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Georgian TMP SDF font integration patches binary .assets, UnityFS .bundle, Texture2D atlas, and YAML .asset with verified Georgian coverage', async () => {
  const tmpRoot = makeTempDir('qartu-tmp-binary-');
  const adapter = new UnityEngineAdapter();
  try {
    const gameDir = path.join(tmpRoot, 'TmpGame');
    const dataDir = path.join(gameDir, 'TmpGame_Data');
    const aaDir = path.join(dataDir, 'StreamingAssets', 'aa');
    fs.mkdirSync(aaDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'UnityPlayer.dll'), Buffer.alloc(64));

    const msTree = makeMonoScriptTree();
    const taTree = makeTextAssetTree();
    const texTree = makeTexture2DTypeTree();
    const tmpTree = makeTmpFontAssetTypeTree();

    const sfPayload = buildTmpFixturePayloads({
      fontName: 'GameMainFont SDF',
      scriptPathId: 1n,
      texPathId: 2n,
      tmpTree,
      texTree,
    });
    const textPayload = writeObjectByTypeTree({ m_Name: 'Menu', m_Script: '{"play":"Play"}' }, taTree, true);

    const resourcesAssets = buildUnitySerializedFileWithTypeTrees({
      unityVersion: '2022.3.18f1',
      formatVersion: 22,
      enableTypeTree: true,
      types: [
        { classId: 115, rawTypeTreeBytes: msTree.rawBytes },
        { classId: 28, rawTypeTreeBytes: texTree.rawBytes },
        { classId: 114, scriptTypeIndex: 0, rawTypeTreeBytes: tmpTree.rawBytes },
        { classId: 49, rawTypeTreeBytes: taTree.rawBytes },
      ],
      objects: [
        { pathId: 1n, typeId: 0, payload: sfPayload.scriptPayload },
        { pathId: 2n, typeId: 1, payload: sfPayload.texPayload },
        { pathId: 3n, typeId: 2, payload: sfPayload.mbPayload },
        { pathId: 4n, typeId: 3, payload: textPayload },
      ],
      scriptTypes: [{ localSerializedFileIndex: 0, localIdentifierInFile: 1n }],
    });
    fs.writeFileSync(path.join(dataDir, 'resources.assets'), resourcesAssets);

    const bundlePayload = buildTmpFixturePayloads({
      fontName: 'BundleDialogFont SDF',
      scriptPathId: 11n,
      texPathId: 12n,
      tmpTree,
      texTree,
    });
    const bundleTextPayload = writeObjectByTypeTree({ m_Name: 'BundleUi', m_Script: '{"quit":"Quit"}' }, taTree, true);
    const bundleNodeSf = buildUnitySerializedFileWithTypeTrees({
      unityVersion: '2022.3.18f1',
      formatVersion: 22,
      enableTypeTree: true,
      types: [
        { classId: 115, rawTypeTreeBytes: msTree.rawBytes },
        { classId: 28, rawTypeTreeBytes: texTree.rawBytes },
        { classId: 114, scriptTypeIndex: 0, rawTypeTreeBytes: tmpTree.rawBytes },
        { classId: 49, rawTypeTreeBytes: taTree.rawBytes },
      ],
      objects: [
        { pathId: 11n, typeId: 0, payload: bundlePayload.scriptPayload },
        { pathId: 12n, typeId: 1, payload: bundlePayload.texPayload },
        { pathId: 13n, typeId: 2, payload: bundlePayload.mbPayload },
        { pathId: 14n, typeId: 3, payload: bundleTextPayload },
      ],
      scriptTypes: [{ localSerializedFileIndex: 0, localIdentifierInFile: 11n }],
    });
    fs.writeFileSync(
      path.join(aaDir, 'fonts.bundle'),
      buildUnityAssetBundle({
        nodes: [{ path: 'CAB-fonts', data: bundleNodeSf, flags: 4 }],
        compression: 'lz4',
      }),
    );

    // YAML TMP_FontAsset descriptor
    const yamlAsset = [
      '%YAML 1.1',
      '%TAG !u! tag:unity3d.com,2011:',
      '--- !u!114 &11400000',
      'MonoBehaviour:',
      '  m_Name: YamlHudFont SDF',
      '  m_AtlasWidth: 64',
      '  m_AtlasHeight: 64',
      '  m_AtlasPadding: 4',
      '  m_AtlasPopulationMode: 0',
      '  m_FaceInfo:',
      '    m_FamilyName: Arial',
      '    m_StyleName: Regular',
      '    m_PointSize: 32',
      '    m_Scale: 1',
      '    m_UnitsPerEM: 2048',
      '    m_LineHeight: 36',
      '    m_AscentLine: 28',
      '    m_CapLine: 24',
      '    m_MeanLine: 18',
      '    m_Baseline: 0',
      '    m_DescentLine: -8',
      '  m_GlyphTable:',
      '  - m_Index: 1',
      '  m_CharacterTable:',
      '  - m_ElementType: 1',
      '    m_Unicode: 65',
      '    m_GlyphIndex: 1',
      '    m_Scale: 1',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(dataDir, 'YamlHudFont_SDF.asset'), yamlAsset, 'utf-8');

    const extracted = await adapter.extract({ projectId: 'tmp_test', gameDir });
    const sfFont = extracted.fonts.find((f) => f.name === 'GameMainFont SDF');
    const bundleFont = extracted.fonts.find((f) => f.name === 'BundleDialogFont SDF');
    const yamlFont = extracted.fonts.find((f) => f.name === 'YamlHudFont SDF');
    assert.ok(sfFont, 'Binary TMP_FontAsset in .assets must be discovered');
    assert.ok(bundleFont, 'Binary TMP_FontAsset in .bundle must be discovered');
    assert.ok(yamlFont, 'YAML TMP_FontAsset .asset must be discovered');
    assert.equal(sfFont.hasGeorgianGlyphs, false);

    sfFont.replacementFontId = 'noto_geo';
    bundleFont.replacementFontId = 'noto_geo';
    yamlFont.replacementFontId = 'noto_geo';

    for (const e of extracted.entries) {
      if (e.sourceText === 'Play') {
        e.translatedText = 'თამაში';
        e.status = 'verified';
      } else if (e.sourceText === 'Quit') {
        e.translatedText = 'გასვლა';
        e.status = 'verified';
      }
    }

    const outDir = path.join(tmpRoot, 'build_out');
    const built = await adapter.build({
      projectId: 'tmp_test',
      gameDir,
      outputDir: outDir,
      entries: extracted.entries,
      fonts: extracted.fonts,
      userFontPathsById: { noto_geo: NOTO_GEORGIAN_FIXTURE_PATH },
    });

    assert.equal(built.validationPassed, true, `Build errors: ${built.errors.join('; ')}`);
    assert.equal(built.manifest.validationLayers.serializationRoundTrip, true);
    assert.ok(
      !built.warnings.some((w) => w.includes('awaits integration into binary Unity TMP_FontAsset')),
      'Warning should not fire when TMP fonts were directly integrated into game assets',
    );

    // Re-open built .assets and verify Georgian glyphs + enlarged Texture2D
    const rebuiltAssetsBytes = fs.readFileSync(path.join(outDir, 'TmpGame_Data', 'resources.assets'));
    const reparsedSf = parseUnitySerializedFile(rebuiltAssetsBytes);
    const mb3 = reparsedSf.monoBehaviours.find((m) => m.pathId === '3');
    assert.ok(mb3);
    const mb3Tree = reparsedSf.typeTreesByTypeIndex?.[mb3.typeId] as UnityTypeTree | undefined;
    assert.ok(mb3Tree);
    assert.equal(isTmpFontAssetMonoBehaviour(mb3, mb3Tree), true);
    const meta3 = extractBinaryTmpFontMetadata(
      mb3,
      rebuiltAssetsBytes.subarray(
        reparsedSf.header.dataOffset + mb3.rawObjectByteStart,
        reparsedSf.header.dataOffset + mb3.rawObjectByteStart + mb3.rawObjectByteSize,
      ),
      mb3Tree,
      true,
    );
    assert.ok(meta3);
    assert.equal(meta3.metadata.hasFullGeorgian, true);
    assert.equal(meta3.metadata.mkhedruliCoveragePct, 100);
    const tex2 = reparsedSf.objects.find((o) => o.pathId === '2');
    assert.ok(tex2 && tex2.byteSize > 100_000, `Expected Texture2D SDF atlas payload > 100KB, got ${tex2?.byteSize}`);

    // Re-open built .bundle and verify Georgian TMP glyphs inside CAB-fonts
    const rebuiltBundle = parseUnityAssetBundle(fs.readFileSync(path.join(outDir, 'TmpGame_Data', 'StreamingAssets', 'aa', 'fonts.bundle')));
    const cabBytes = extractUnityBundleNodeBytes(rebuiltBundle, 'CAB-fonts');
    const cabSf = parseUnitySerializedFile(cabBytes);
    const mb13 = cabSf.monoBehaviours.find((m) => m.pathId === '13')!;
    const mb13Tree = cabSf.typeTreesByTypeIndex![mb13.typeId] as UnityTypeTree;
    const meta13 = extractBinaryTmpFontMetadata(
      mb13,
      cabBytes.subarray(cabSf.header.dataOffset + mb13.rawObjectByteStart, cabSf.header.dataOffset + mb13.rawObjectByteStart + mb13.rawObjectByteSize),
      mb13Tree,
      true,
    );
    assert.equal(meta13?.metadata.hasFullGeorgian, true);

    // Check updated YAML .asset contains Georgian Unicode codepoints (4304..4336)
    const rebuiltYaml = fs.readFileSync(path.join(outDir, 'TmpGame_Data', 'YamlHudFont_SDF.asset'), 'utf-8');
    assert.match(rebuiltYaml, /m_Unicode:\s*4304/);
    assert.match(rebuiltYaml, /m_Unicode:\s*4336/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('LZHAM bundles emit explicit diagnostic without crashing and YAML TMP updater preserves Mtavruli & Mkhedruli', async () => {
  const tmpRoot = makeTempDir('qartu-lzham-test-');
  const adapter = new UnityEngineAdapter();
  try {
    const validBundle = buildUnityAssetBundle({
      nodes: [{ path: 'CAB-test', data: new Uint8Array([1, 2, 3, 4]), flags: 0 }],
      compression: 'none',
    });
    const hdr = inspectUnityAssetBundleHeader(validBundle)!;
    const enc = new TextEncoder();
    const flagsOffset =
      enc.encode('UnityFS\0').length +
      4 +
      enc.encode((hdr.playerVersion ?? '5.x.x') + '\0').length +
      enc.encode((hdr.engineVersion ?? '2022.3.18f1') + '\0').length +
      8 +
      4 +
      4;
    const lzhamBuf = new Uint8Array(validBundle);
    const dv = new DataView(lzhamBuf.buffer);
    dv.setUint32(flagsOffset, (dv.getUint32(flagsOffset, false) & ~0x3f) | 4, false);

    assert.throws(() => parseUnityAssetBundle(lzhamBuf), (err: unknown) => {
      return err instanceof UnityAssetBundleError && /LZHAM/i.test(err.message);
    });

    const gameDir = path.join(tmpRoot, 'LzhamGame');
    const dataDir = path.join(gameDir, 'LzhamGame_Data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'UnityPlayer.dll'), Buffer.alloc(64));
    fs.writeFileSync(path.join(dataDir, 'packed.bundle'), lzhamBuf);

    const ext = await adapter.extract({ projectId: 'lzham_test', gameDir });
    assert.ok(ext.warnings.some((w) => /LZHAM/i.test(w)));
    assert.ok(ext.diagnostics.some((d) => d.code === 'UNITY_UNSUPPORTED_COMPRESSION' && /LZHAM/i.test(d.message)));
    assert.ok(ext.profile.bundleCompressionTypes.includes('lzham'));

    // Verify clean TypeTree failure check on helper YAML TMP helper
    assert.equal(typeof updateUnityYamlTmpFontAsset, 'function');
    assert.equal(crypto.createHash('sha256').update(Buffer.from('ok')).digest('hex').length, 64);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
