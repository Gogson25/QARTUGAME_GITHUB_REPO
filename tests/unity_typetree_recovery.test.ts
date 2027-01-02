import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  ALIGN_BYTES_FLAG,
  readObjectByTypeTree,
  writeObjectByTypeTree,
} from '../src/shared/parsers/unity/unityTypeTree.js';
import {
  buildUnityTypeTreeFromSchemaNodes,
  reconstructMonoTypeTreesFromAssembly,
} from '../src/shared/parsers/unity/unityMonoTypeTree.js';
import {
  parseExternalTypeTreeDumpJson,
  UnityTypeTreeRegistry,
} from '../src/shared/parsers/unity/unityTypeTreeRegistry.js';
import {
  extractMonoBehaviourTextEntries,
  patchMonoBehaviourByTypeTree,
} from '../src/shared/parsers/unity/unityMonoBehaviour.js';
import {
  buildMonoScriptPayload,
  buildUnitySerializedFileWithTypeTrees,
  parseUnitySerializedFile,
} from '../src/shared/parsers/unity/unitySerializedFile.js';
import { UnityEngineAdapter } from '../electron/services/unityAdapter.js';
import {
  runUnityHelperProcess,
} from '../electron/services/unityToolchainService.js';
import {
  TOOL_DEFINITIONS,
  isAllowedDownloadUrl,
} from '../electron/services/dependencyManager.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Crafts a minimal valid PE/CLI DLL containing TypeRef, TypeDef, and Field rows
 * with real ECMA-335 #Blob field signatures to test pure-TS TypeTree reconstruction.
 */
function buildSyntheticMonoDll(params: {
  classNamespace: string;
  className: string;
  fields: Array<{
    name: string;
    sigBytes: number[]; // excluding leading 0x06 FIELD calling convention
    flags?: number;
  }>;
  extraTypeRefs?: Array<{ ns: string; name: string }>;
}): Uint8Array {
  const enc = new TextEncoder();

  // #Strings heap
  const strChunks: number[] = [0];
  const addStr = (s: string): number => {
    const off = strChunks.length;
    for (const b of enc.encode(s)) strChunks.push(b);
    strChunks.push(0);
    return off;
  };
  const strEmpty = 0;
  const modNameOff = addStr('Assembly-CSharp.dll');
  const unityNsOff = addStr('UnityEngine');
  const mbNameOff = addStr('MonoBehaviour');
  const extraRefs = (params.extraTypeRefs ?? []).map((tr) => ({
    nsOff: addStr(tr.ns),
    nameOff: addStr(tr.name),
  }));
  const clsNameOff = addStr(params.className);
  const clsNsOff = params.classNamespace ? addStr(params.classNamespace) : strEmpty;
  const fieldNameOffs = params.fields.map((f) => addStr(f.name));

  // #Blob heap
  const blobChunks: number[] = [0];
  const addBlob = (raw: number[]): number => {
    const off = blobChunks.length;
    blobChunks.push(raw.length, ...raw);
    return off;
  };
  const fieldBlobOffs = params.fields.map((f) => addBlob([0x06, ...f.sigBytes]));

  // #~ tables: Module(0), TypeRef(1), TypeDef(2), Field(4)
  const validMask = (1n << 0n) | (1n << 1n) | (1n << 2n) | (1n << 4n);
  const typeRefCount = 1 + extraRefs.length;
  const tableHeaderSize = 24 + 4 * 4;
  const modRowSz = 2 + 2 + 6; // 10
  const typeRefRowSz = 2 + 4; // 6
  const typeDefRowSz = 4 + 4 + 2 + 2 + 2; // 14
  const fieldRowSz = 2 + 2 + 2; // 6

  const tablesBuf = new Uint8Array(tableHeaderSize + modRowSz + typeRefCount * typeRefRowSz + typeDefRowSz + params.fields.length * fieldRowSz);
  const tv = new DataView(tablesBuf.buffer);
  tablesBuf[4] = 2; // major
  tablesBuf[5] = 0; // minor
  tablesBuf[6] = 0; // small heaps
  tv.setBigUint64(8, validMask, true);
  let p = 24;
  tv.setUint32(p, 1, true); p += 4; // Module
  tv.setUint32(p, typeRefCount, true); p += 4; // TypeRef
  tv.setUint32(p, 1, true); p += 4; // TypeDef
  tv.setUint32(p, params.fields.length, true); p += 4; // Field

  // Module row
  tv.setUint16(p, 0, true); tv.setUint16(p + 2, modNameOff, true); p += modRowSz;
  // TypeRef 1: UnityEngine.MonoBehaviour
  tv.setUint16(p, 0, true); tv.setUint16(p + 2, mbNameOff, true); tv.setUint16(p + 4, unityNsOff, true); p += typeRefRowSz;
  for (const er of extraRefs) {
    tv.setUint16(p, 0, true); tv.setUint16(p + 2, er.nameOff, true); tv.setUint16(p + 4, er.nsOff, true); p += typeRefRowSz;
  }
  // TypeDef 1: extends TypeRef #1 => coded TypeDefOrRef = (1 << 2) | 1 = 5
  tv.setUint32(p, 0x00100001, true); // public class
  tv.setUint16(p + 4, clsNameOff, true);
  tv.setUint16(p + 6, clsNsOff, true);
  tv.setUint16(p + 8, (1 << 2) | 1, true);
  tv.setUint16(p + 10, 1, true); // FieldList
  tv.setUint16(p + 12, 1, true); // MethodList
  p += typeDefRowSz;
  // Field rows
  for (let i = 0; i < params.fields.length; i += 1) {
    tv.setUint16(p, params.fields[i].flags ?? 0x0006 /* public */, true);
    tv.setUint16(p + 2, fieldNameOffs[i], true);
    tv.setUint16(p + 4, fieldBlobOffs[i], true);
    p += fieldRowSz;
  }

  const align4 = (n: number) => (n + 3) & ~3;
  const verBytes = enc.encode('v4.0.30319\0\0');
  const metaHeaderSize = 16 + verBytes.length + 4 + 3 * 16;
  const stringsAligned = align4(strChunks.length);
  const blobAligned = align4(blobChunks.length);
  const tablesAligned = align4(tablesBuf.length);
  const metaSize = metaHeaderSize + tablesAligned + stringsAligned + blobAligned;

  const meta = new Uint8Array(metaSize);
  const mv = new DataView(meta.buffer);
  mv.setUint32(0, 0x424a5342, true); // BSJB
  mv.setUint16(4, 1, true);
  mv.setUint16(6, 1, true);
  mv.setUint32(12, verBytes.length, true);
  meta.set(verBytes, 16);
  const sh = 16 + verBytes.length;
  mv.setUint16(sh + 2, 3, true); // 3 streams
  let sp = sh + 4;
  const writeStreamHdr = (off: number, sz: number, name: string) => {
    mv.setUint32(sp, off, true);
    mv.setUint32(sp + 4, sz, true);
    sp += 8;
    const nb = enc.encode(name + '\0');
    meta.set(nb, sp);
    sp = align4(sp + nb.length);
  };
  const tablesStart = metaHeaderSize;
  const stringsStart = tablesStart + tablesAligned;
  const blobStart = stringsStart + stringsAligned;
  writeStreamHdr(tablesStart, tablesBuf.length, '#~');
  writeStreamHdr(stringsStart, strChunks.length, '#Strings');
  writeStreamHdr(blobStart, blobChunks.length, '#Blob');
  meta.set(tablesBuf, tablesStart);
  meta.set(Uint8Array.from(strChunks), stringsStart);
  meta.set(Uint8Array.from(blobChunks), blobStart);

  // Assemble minimal PE32 with 1 section at RVA 0x2000, rawOffset 0x200
  const rawOffset = 0x200;
  const clrRva = 0x2000;
  const metaRva = clrRva + 0x48;
  const totalSize = rawOffset + 0x48 + meta.length;
  const pe = new Uint8Array(totalSize);
  const pv = new DataView(pe.buffer);
  pe[0] = 0x4d; pe[1] = 0x5a; // MZ
  pv.setUint32(0x3c, 0x80, true);
  pv.setUint32(0x80, 0x00004550, true); // PE\0\0
  pv.setUint16(0x84 + 2, 1, true); // 1 section
  pv.setUint16(0x84 + 16, 0xe0, true); // optional header size
  pv.setUint16(0x98, 0x010b, true); // PE32
  pv.setUint32(0x98 + 96 + 14 * 8, clrRva, true); // CLR directory RVA
  pv.setUint32(0x98 + 96 + 14 * 8 + 4, 0x48, true);
  // Section header
  const secOff = 0x98 + 0xe0;
  pv.setUint32(secOff + 8, 0x48 + meta.length, true);
  pv.setUint32(secOff + 12, clrRva, true);
  pv.setUint32(secOff + 16, 0x48 + meta.length, true);
  pv.setUint32(secOff + 20, rawOffset, true);
  // CLR header at rawOffset
  pv.setUint32(rawOffset, 0x48, true);
  pv.setUint32(rawOffset + 8, metaRva, true);
  pv.setUint32(rawOffset + 12, meta.length, true);
  pe.set(meta, rawOffset + 0x48);
  return pe;
}

test('Mono ECMA-335 synthesizer reconstructs complete TypeTree and refuses unknown field types', () => {
  // Complete MonoBehaviour: public string m_Title; public bool m_Visible; public List<string> m_Lines; public int m_Count;
  // List<T> is TypeRef #2 => coded TypeDefOrRef = (2 << 2) | 1 = 9
  const goodDll = buildSyntheticMonoDll({
    classNamespace: 'Game.UI',
    className: 'DialogueCard',
    extraTypeRefs: [{ ns: 'System.Collections.Generic', name: 'List`1' }],
    fields: [
      { name: 'm_Title', sigBytes: [0x0e] }, // string
      { name: 'm_Visible', sigBytes: [0x02] }, // bool
      { name: 'm_Lines', sigBytes: [0x15, 0x12, 9, 1, 0x0e] }, // List<string>
      { name: 'm_Count', sigBytes: [0x08] }, // int
    ],
  });

  const rec = reconstructMonoTypeTreesFromAssembly(goodDll, 'Assembly-CSharp.dll');
  assert.equal(rec.valid, true);
  assert.equal(rec.trees.length, 1);
  assert.equal(rec.trees[0].complete, true);
  assert.ok(rec.trees[0].typeTree);

  // Serialize a real binary object matching the reconstructed TypeTree, then read & patch!
  const tree = rec.trees[0].typeTree!;
  const objBytes = writeObjectByTypeTree(
    {
      m_GameObject: { m_FileID: 0, m_PathID: 0n },
      m_Enabled: 1,
      m_Script: { m_FileID: 0, m_PathID: 1n },
      m_Name: 'IntroCard',
      m_Title: 'Welcome Traveler',
      m_Visible: 1,
      m_Lines: ['Follow the highway north.', 'Do not trust the radio.'],
      m_Count: 42,
    },
    tree,
    true,
  );
  const patched = patchMonoBehaviourByTypeTree({
    objBytes,
    typeTree: tree,
    replacementsByFieldPath: {
      m_Title: 'კეთილი იყოს მობრძანება',
      'm_Lines[0]': 'მიჰყევით გზატკეცილს ჩრდილოეთით.',
    },
  });
  assert.equal(patched.appliedCount, 2);
  const roundTripped = readObjectByTypeTree(patched.bytes, tree, true).value;
  assert.equal(roundTripped.m_Title, 'კეთილი იყოს მობრძანება');
  assert.equal(roundTripped.m_Visible, 1);
  assert.equal(roundTripped.m_Count, 42);
  assert.deepEqual(roundTripped.m_Lines, ['მიჰყევით გზატკეცილს ჩრდილოეთით.', 'Do not trust the radio.']);

  // Incomplete schema with unknown external type must NEVER fabricate a layout
  const badDll = buildSyntheticMonoDll({
    classNamespace: 'Game.Internal',
    className: 'MysteryBehaviour',
    extraTypeRefs: [{ ns: 'ThirdParty.Obfuscated', name: 'OpaqueState' }],
    fields: [
      { name: 'm_Title', sigBytes: [0x0e] },
      { name: 'm_Opaque', sigBytes: [0x12, 9] }, // CLASS TypeRef #2
    ],
  });
  const badRec = reconstructMonoTypeTreesFromAssembly(badDll);
  assert.equal(badRec.trees.length, 1);
  assert.equal(badRec.trees[0].complete, false);
  assert.equal(badRec.trees[0].typeTree, null);
  assert.ok(badRec.trees[0].unresolvedFields[0].includes('OpaqueState'));
});

test('5-layer UnityTypeTreeRegistry prioritizes embedded > external_classdb > mono_ecmaref > il2cpp_helper > fallback', () => {
  const reg = new UnityTypeTreeRegistry();
  const makeSimpleTree = (label: string) =>
    buildUnityTypeTreeFromSchemaNodes([
      { level: 0, type: 'MonoBehaviour', name: label },
      { level: 1, type: 'string', name: 'm_Text', metaFlag: ALIGN_BYTES_FLAG },
    ]);

  // Empty => read_only_fallback
  assert.equal(reg.resolve({ typeId: 0, scriptClassName: 'DialogBox' }).layer, 'read_only_fallback');

  // Layer 4: il2cpp_helper
  reg.loadExternalDumpJson(
    JSON.stringify({
      unityVersion: '2020.3.30f1',
      generatedBy: 'QartuUnityHelper/1.0.0 (il2cpp_cpp2il)',
      types: [
        {
          fullName: 'Narrative.DialogBox',
          source: 'il2cpp_helper',
          nodes: [
            { level: 0, type: 'MonoBehaviour', name: 'Base' },
            { level: 1, type: 'string', name: 'm_Text', metaFlag: ALIGN_BYTES_FLAG },
          ],
        },
      ],
    }),
  );
  assert.equal(
    reg.resolve({ typeId: 0, scriptNamespace: 'Narrative', scriptClassName: 'DialogBox' }).layer,
    'il2cpp_helper',
  );

  // Layer 2 beats Layer 4
  reg.registerExternalTypeTree('Narrative.DialogBox', makeSimpleTree('ExtDb'), 'external_classdb');
  assert.equal(
    reg.resolve({ typeId: 0, scriptNamespace: 'Narrative', scriptClassName: 'DialogBox' }).layer,
    'external_classdb',
  );

  // Layer 1 beats everything
  assert.equal(
    reg.resolve({
      typeId: 0,
      scriptNamespace: 'Narrative',
      scriptClassName: 'DialogBox',
      embeddedTypeTree: makeSimpleTree('Embedded'),
    }).layer,
    'embedded_typetree',
  );

  // Rejects malformed JSON safely
  const bad = parseExternalTypeTreeDumpJson('{not-json');
  assert.equal(bad.valid, false);
});

test('Dialogue MonoBehaviour preserves speaker context and Road 96-like stripped IL2CPP fixture recovers via external TypeTree dump', async () => {
  const treeNodes = [
    { level: 0, type: 'MonoBehaviour', name: 'DialogueSequence', byteSize: -1 },
    { level: 1, type: 'PPtr<GameObject>', name: 'm_GameObject', byteSize: 12 },
    { level: 2, type: 'int', name: 'm_FileID', byteSize: 4 },
    { level: 2, type: 'SInt64', name: 'm_PathID', byteSize: 8 },
    { level: 1, type: 'UInt8', name: 'm_Enabled', byteSize: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 1, type: 'PPtr<MonoScript>', name: 'm_Script', byteSize: 12 },
    { level: 2, type: 'int', name: 'm_FileID', byteSize: 4 },
    { level: 2, type: 'SInt64', name: 'm_PathID', byteSize: 8 },
    { level: 1, type: 'string', name: 'm_Name', byteSize: -1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 2, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 3, type: 'int', name: 'size', byteSize: 4 },
    { level: 3, type: 'char', name: 'data', byteSize: 1 },
    { level: 1, type: 'vector', name: 'm_Entries', byteSize: -1 },
    { level: 2, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 3, type: 'int', name: 'size', byteSize: 4 },
    { level: 3, type: 'DialogueLine', name: 'data', byteSize: -1 },
    { level: 4, type: 'string', name: 'speaker', byteSize: -1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 5, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 6, type: 'int', name: 'size', byteSize: 4 },
    { level: 6, type: 'char', name: 'data', byteSize: 1 },
    { level: 4, type: 'string', name: 'text', byteSize: -1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 5, type: 'Array', name: 'Array', byteSize: -1, typeFlags: 1, metaFlag: ALIGN_BYTES_FLAG },
    { level: 6, type: 'int', name: 'size', byteSize: 4 },
    { level: 6, type: 'char', name: 'data', byteSize: 1 },
  ];
  const tree = buildUnityTypeTreeFromSchemaNodes(treeNodes);
  const mbPayload = writeObjectByTypeTree(
    {
      m_GameObject: { m_FileID: 0, m_PathID: 0n },
      m_Enabled: 1,
      m_Script: { m_FileID: 0, m_PathID: 5n },
      m_Name: 'DinerScene_01',
      m_Entries: [
        { speaker: 'Zoe', text: 'Wait up! We only have enough cash for one bus ticket to the border.' },
        { speaker: 'John', text: 'Keep your voice down, someone from the brigade is watching the booth.' },
      ],
    },
    tree,
    true,
  );

  // Speaker context linked directly on each line without emitting bare speaker names
  const directExtract = extractMonoBehaviourTextEntries({
    objBytes: mbPayload,
    typeTree: tree,
    sourceFile: 'resources.assets',
    pathId: '100',
    scriptClassName: 'DialogueSequence',
  });
  assert.equal(directExtract.entries.length, 2);
  assert.equal(directExtract.entries[0].speaker, 'Zoe');
  assert.equal(directExtract.entries[1].speaker, 'John');

  // Now test full UnityEngineAdapter extraction & rebuild with stripped IL2CPP SerializedFile
  const gameDir = makeTempDir('qartu-r96-stripped-');
  const outDir = makeTempDir('qartu-r96-out-');
  try {
    const dataDir = path.join(gameDir, 'RoadTrip_Data');
    fs.mkdirSync(path.join(dataDir, 'il2cpp_data', 'Metadata'), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'RoadTrip.exe'), Buffer.alloc(64));
    fs.writeFileSync(path.join(gameDir, 'GameAssembly.dll'), Buffer.alloc(64));
    fs.writeFileSync(path.join(dataDir, 'globalgamemanagers'), Buffer.alloc(64));
    // Valid magic stub (read-only metadata)
    const meta = new Uint8Array(256);
    new DataView(meta.buffer).setUint32(0, 0xfab11baf, true);
    new DataView(meta.buffer).setInt32(4, 27, true);
    fs.writeFileSync(path.join(dataDir, 'il2cpp_data', 'Metadata', 'global-metadata.dat'), meta);

    const monoScriptPayload = buildMonoScriptPayload({
      name: 'DialogueSequence',
      className: 'DialogueSequence',
      namespace: 'RoadTrip',
      assemblyName: 'Assembly-CSharp.dll',
    });
    const sf = buildUnitySerializedFileWithTypeTrees({
      unityVersion: '2020.3.30f1',
      formatVersion: 22,
      enableTypeTree: false,
      types: [
        { classId: 115, scriptTypeIndex: -1 },
        { classId: 114, scriptTypeIndex: 0 },
      ],
      scriptTypes: [{ localSerializedFileIndex: 0, localIdentifierInFile: 5n }],
      objects: [
        { pathId: 5n, typeId: 0, payload: monoScriptPayload },
        { pathId: 100n, typeId: 1, payload: mbPayload },
      ],
    });
    fs.writeFileSync(path.join(dataDir, 'resources.assets'), sf);

    const adapter = new UnityEngineAdapter();
    // Without external dump: safely stays read-only (0 guessed strings!)
    const withoutDump = await adapter.extract({ projectId: 'p1', gameDir });
    assert.equal(withoutDump.entries.length, 0);
    assert.ok(withoutDump.warnings.some((w) => w.includes('read_only_fallback=1')));

    // With helper-recovered IL2CPP dump: extracts with speaker context AND rebuilds cleanly!
    const dumpPath = path.join(gameDir, 'recovered_typetrees.json');
    fs.writeFileSync(
      dumpPath,
      JSON.stringify({
        unityVersion: '2020.3.30f1',
        generatedBy: 'QartuUnityHelper/1.0.0 (il2cpp_cpp2il)',
        types: [{ fullName: 'RoadTrip.DialogueSequence', source: 'il2cpp_helper', nodes: treeNodes }],
      }),
    );
    const withDump = await adapter.extract({
      projectId: 'p1',
      gameDir,
      externalTypeTreeDumpPaths: [dumpPath],
    });
    assert.equal(withDump.entries.length, 2);
    assert.ok(withDump.entries[0].contextNote?.includes('Speaker: Zoe'));
    assert.ok(withDump.entries[0].contextNote?.includes('il2cpp_helper'));
    assert.ok(withDump.warnings.some((w) => w.includes('il2cpp_helper=1')));

    withDump.entries[0].translatedText = 'დამელოდე! საზღვრამდე მხოლოდ ერთი ბილეთის ფული გვაქვს.';
    withDump.entries[0].status = 'translated';
    withDump.entries[1].translatedText = 'ხმადაბლა ილაპარაკე, ბრიგადიდან ვიღაც გვიყურებს.';
    withDump.entries[1].status = 'translated';

    const built = await adapter.build({
      projectId: 'p1',
      gameDir,
      outputDir: outDir,
      entries: withDump.entries,
      externalTypeTreeDumpPaths: [dumpPath],
    });
    assert.equal(built.validationPassed, true);
    assert.equal(built.manifest.validationLayers.serializationRoundTrip, true);

    const rebuiltSf = parseUnitySerializedFile(fs.readFileSync(path.join(outDir, 'RoadTrip_Data', 'resources.assets')));
    assert.equal(rebuiltSf.monoBehaviours.length, 1);
  } finally {
    fs.rmSync(gameDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('unityToolchainService handles exit codes, timeouts, and AbortSignal cancellation safely', async () => {
  const okRes = await runUnityHelperProcess(process.execPath, ['-e', 'console.log(JSON.stringify({ok:true}))']);
  assert.equal(okRes.exitCode, 0);
  assert.deepEqual(JSON.parse(okRes.stdout.trim()), { ok: true });

  const timeoutRes = await runUnityHelperProcess(
    process.execPath,
    ['-e', 'setTimeout(() => {}, 10000)'],
    { timeoutMs: 250 },
  );
  assert.equal(timeoutRes.timedOut, true);

  const ac = new AbortController();
  const cancelPromise = runUnityHelperProcess(
    process.execPath,
    ['-e', 'setTimeout(() => {}, 10000)'],
    { signal: ac.signal, timeoutMs: 10000 },
  );
  setTimeout(() => ac.abort(), 120);
  const cancelRes = await cancelPromise;
  assert.equal(cancelRes.cancelled, true);
});

test('dependencyManager registers MIT-licensed unityhelper and optional cpp2il safely', () => {
  const unityHelper = TOOL_DEFINITIONS.find((t) => t.id === 'unityhelper');
  assert.ok(unityHelper);
  assert.equal(unityHelper.bundledBuiltin, true);
  assert.equal(unityHelper.license, 'MIT');
  assert.equal(isAllowedDownloadUrl(unityHelper.releaseApiUrl), true);

  const cpp2il = TOOL_DEFINITIONS.find((t) => t.id === 'cpp2il');
  assert.ok(cpp2il);
  assert.equal(cpp2il.required, false);
  assert.equal(cpp2il.license, 'MIT');
  assert.equal(isAllowedDownloadUrl(cpp2il.releaseApiUrl), true);
  assert.equal(cpp2il.assetMatcher('Cpp2IL-2022.1.0-pre-release.16-Windows-Netframework472.zip'), true);
  assert.equal(cpp2il.assetMatcher('Cpp2IL-Linux.tar.gz'), false);
});
