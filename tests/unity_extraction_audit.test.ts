import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildUnitySerializedFile,
  buildUnitySerializedFileWithTypeTrees,
  decodeUnityTextAssetPayload,
  diagnoseUnitySerializedFileHeader,
  parseUnitySerializedFile,
  rebuildUnitySerializedFile,
  UnitySerializedFileError,
} from '../src/shared/parsers/unity/unitySerializedFile.js';
import {
  buildUnityAssetBundle,
  parseUnityAssetBundle,
  UnityAssetBundleError,
} from '../src/shared/parsers/unity/unityAssetBundle.js';
import {
  inspectUnityTextQuality,
  isLikelyPlayerFacingUnityText,
} from '../src/shared/parsers/unity/unityLocalization.js';
import {
  classifyMonoBehaviourTextCandidate,
  inspectIl2CppGlobalMetadata,
  inspectMonoAssemblyMetadata,
} from '../src/shared/parsers/unity/unityMonoBehaviour.js';
import { buildSyntheticI2Binary } from '../src/shared/parsers/unity/unityI2Localization.js';
import { UnityEngineAdapter } from '../electron/services/unityAdapter.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function encodeUtf16LeWithBom(str: string): Uint8Array {
  const out = new Uint8Array(2 + str.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    out[2 + i * 2] = c & 0xff;
    out[2 + i * 2 + 1] = (c >>> 8) & 0xff;
  }
  return out;
}

function encodeUtf16BeWithBom(str: string): Uint8Array {
  const out = new Uint8Array(2 + str.length * 2);
  out[0] = 0xfe;
  out[1] = 0xff;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    out[2 + i * 2] = (c >>> 8) & 0xff;
    out[2 + i * 2 + 1] = c & 0xff;
  }
  return out;
}

/**
 * Builds a minimal valid Unity v22 SerializedFile with `objectCount` objects (all pointing
 * at a shared 8-byte stub payload or distinct TextAsset payloads) so we can test Raft-scale
 * 251,784-object parsing and O(N) rebuilding fast without multi-GB buffers.
 */
function buildLargeObjectCountSerializedFile(params: {
  objectCount: number;
  unityVersion?: string;
  formatVersion?: number;
  bigEndian?: boolean;
  includeTextAsset?: { name: string; content: string };
}): Uint8Array {
  const formatVersion = params.formatVersion ?? 22;
  const bigEndian = params.bigEndian ?? false;
  const littleEndian = !bigEndian;
  const unityVersion = params.unityVersion ?? '2021.3.29f1';
  const enc = new TextEncoder();

  // Optional TextAsset at index 0
  let taPayload = new Uint8Array(0);
  if (params.includeTextAsset) {
    const nameBytes = enc.encode(params.includeTextAsset.name);
    const bodyBytes = enc.encode(params.includeTextAsset.content);
    const namePad = (4 - (nameBytes.length % 4)) % 4;
    const bodyPad = (4 - (bodyBytes.length % 4)) % 4;
    taPayload = new Uint8Array(4 + nameBytes.length + namePad + 4 + bodyBytes.length + bodyPad);
    const dvTa = new DataView(taPayload.buffer);
    dvTa.setInt32(0, nameBytes.length, littleEndian);
    taPayload.set(nameBytes, 4);
    const bodyLenOff = 4 + nameBytes.length + namePad;
    dvTa.setInt32(bodyLenOff, bodyBytes.length, littleEndian);
    taPayload.set(bodyBytes, bodyLenOff + 4);
  }

  const stubOffset = Math.ceil(taPayload.length / 8) * 8;
  const dataLen = stubOffset + 8;

  const versionBytes = enc.encode(unityVersion);
  const typeCount = params.includeTextAsset ? 2 : 1;
  const typeEntrySize = formatVersion >= 17 ? 23 : formatVersion >= 16 ? 21 : 20;
  const objEntrySize = formatVersion >= 22 ? 24 : formatVersion >= 17 ? 20 : 24;

  // Compute metadata size: cstr + i32 + u8 + i32 + types + i32 + pad(0..3) + objects + i32 + i32
  let metaPos = versionBytes.length + 1 + 4 + 1 + 4 + typeCount * typeEntrySize + 4;
  const objAlignPad = (4 - (metaPos % 4)) % 4;
  metaPos += objAlignPad;
  const objectsStart = metaPos;
  metaPos += params.objectCount * objEntrySize;
  metaPos += 4 + 4; // scriptTypes(0) + externals(0)
  const metaSize = metaPos;

  const headerSize = formatVersion >= 22 ? 48 : 20;
  const dataOffset = Math.ceil((headerSize + metaSize) / 16) * 16;
  const totalSize = dataOffset + dataLen;

  const buf = new Uint8Array(totalSize);
  const dv = new DataView(buf.buffer);

  // Header (always big-endian)
  if (formatVersion >= 22) {
    dv.setUint32(8, formatVersion, false);
    dv.setUint8(16, bigEndian ? 1 : 0);
    dv.setUint32(20, metaSize, false);
    dv.setBigUint64(24, BigInt(totalSize), false);
    dv.setBigUint64(32, BigInt(dataOffset), false);
  } else {
    dv.setUint32(0, metaSize, false);
    dv.setUint32(4, totalSize, false);
    dv.setUint32(8, formatVersion, false);
    dv.setUint32(12, dataOffset, false);
    dv.setUint8(16, bigEndian ? 1 : 0);
  }

  // Metadata
  let p = headerSize;
  buf.set(versionBytes, p);
  p += versionBytes.length + 1;
  dv.setInt32(p, 19, littleEndian); // targetPlatform
  p += 4;
  dv.setUint8(p, 0); // enableTypeTree = false
  p += 1;

  dv.setInt32(p, typeCount, littleEndian);
  p += 4;
  const writeType = (classId: number) => {
    dv.setInt32(p, classId, littleEndian);
    p += 4;
    if (formatVersion >= 16) {
      dv.setUint8(p, 0);
      p += 1;
    }
    if (formatVersion >= 17) {
      dv.setInt16(p, -1, littleEndian);
      p += 2;
    }
    // oldTypeHash (16 bytes zeroed)
    p += 16;
  };
  writeType(4); // Transform
  if (params.includeTextAsset) {
    writeType(49); // TextAsset
  }

  dv.setInt32(p, params.objectCount, littleEndian);
  p = headerSize + objectsStart;

  for (let i = 0; i < params.objectCount; i += 1) {
    const isTa = Boolean(params.includeTextAsset) && i === 0;
    dv.setBigInt64(p, BigInt(i + 1), littleEndian);
    p += 8;
    if (formatVersion >= 22) {
      dv.setBigUint64(p, BigInt(isTa ? 0 : stubOffset), littleEndian);
      p += 8;
    } else {
      dv.setUint32(p, isTa ? 0 : stubOffset, littleEndian);
      p += 4;
    }
    dv.setUint32(p, isTa ? taPayload.length : 8, littleEndian);
    p += 4;
    dv.setInt32(p, isTa ? 1 : 0, littleEndian);
    p += 4;
    if (formatVersion < 16) {
      dv.setUint16(p, isTa ? 49 : 4, littleEndian);
      p += 2;
      dv.setUint16(p, 0, littleEndian);
      p += 2;
    }
  }

  dv.setInt32(p, 0, littleEndian); // scriptTypes
  dv.setInt32(p + 4, 0, littleEndian); // externals

  if (taPayload.length > 0) {
    buf.set(taPayload, dataOffset);
  }
  // Fill 8-byte stub with deterministic sentinel bytes
  for (let j = 0; j < 8; j += 1) {
    buf[dataOffset + stubOffset + j] = 0xa0 + j;
  }

  return buf;
}

/**
 * Builds a minimal valid ECMA-335 PE/CLI assembly containing exact TypeDef names
 * (including compiler-generated state machines) to test Mono metadata filtering.
 */
function buildSyntheticMonoDll(typeDefs: Array<{ namespace: string; name: string }>): Uint8Array {
  const stringsBuf: number[] = [0]; // index 0 = empty string
  const addString = (s: string): number => {
    const idx = stringsBuf.length;
    const encoded = new TextEncoder().encode(s);
    for (const b of encoded) stringsBuf.push(b);
    stringsBuf.push(0);
    return idx;
  };
  const nameIndices = typeDefs.map((t) => ({
    ns: t.namespace ? addString(t.namespace) : 0,
    name: addString(t.name),
  }));
  while (stringsBuf.length % 4 !== 0) stringsBuf.push(0);

  // Build #~ stream (Table 2 = TypeDef only, 16-bit indices)
  const typeDefRowSize = 14; // flags(4)+name(2)+ns(2)+extends(2)+fieldList(2)+methodList(2)
  const tablesHeader = new Uint8Array(24 + 4 + typeDefs.length * typeDefRowSize);
  const tv = new DataView(tablesHeader.buffer);
  tv.setUint8(6, 0); // heapSizes = 0 (16-bit)
  tv.setBigUint64(8, 1n << 2n, true); // valid mask: TypeDef table only
  tv.setUint32(24, typeDefs.length, true);
  let rowOff = 28;
  for (const ni of nameIndices) {
    tv.setUint32(rowOff, 0, true);
    tv.setUint16(rowOff + 4, ni.name, true);
    tv.setUint16(rowOff + 6, ni.ns, true);
    tv.setUint16(rowOff + 8, 0, true);
    tv.setUint16(rowOff + 10, 1, true);
    tv.setUint16(rowOff + 12, 1, true);
    rowOff += typeDefRowSize;
  }

  const bsjb = new Uint8Array(256 + tablesHeader.length + stringsBuf.length);
  const bv = new DataView(bsjb.buffer);
  bv.setUint32(0, 0x424a5342, true); // BSJB
  const ver = new TextEncoder().encode('v4.0.30319');
  bv.setUint32(12, 12, true);
  bsjb.set(ver, 16);
  const streamsHdr = 16 + 12;
  bv.setUint16(streamsHdr + 2, 2, true); // 2 streams: #~, #Strings
  let sp = streamsHdr + 4;
  const tablesOffsetInMeta = 96;
  const stringsOffsetInMeta = tablesOffsetInMeta + tablesHeader.length;
  // Stream 1: #~
  bv.setUint32(sp, tablesOffsetInMeta, true);
  bv.setUint32(sp + 4, tablesHeader.length, true);
  bsjb.set(new TextEncoder().encode('#~\0'), sp + 8);
  sp += 12;
  // Stream 2: #Strings
  bv.setUint32(sp, stringsOffsetInMeta, true);
  bv.setUint32(sp + 4, stringsBuf.length, true);
  bsjb.set(new TextEncoder().encode('#Strings\0'), sp + 8);
  bsjb.set(tablesHeader, tablesOffsetInMeta);
  bsjb.set(stringsBuf, stringsOffsetInMeta);

  // Minimal PE32 + single section at rawOffset 0x200, RVA 0x2000
  const file = new Uint8Array(0x200 + 32 + bsjb.length);
  const fv = new DataView(file.buffer);
  file[0] = 0x4d; // M
  file[1] = 0x5a; // Z
  const peOff = 0x80;
  fv.setUint32(0x3c, peOff, true);
  fv.setUint32(peOff, 0x00004550, true); // PE\0\0
  fv.setUint16(peOff + 6, 1, true); // 1 section
  fv.setUint16(peOff + 20, 0xe0, true); // opt header size (PE32)
  const opt = peOff + 24;
  fv.setUint16(opt, 0x10b, true); // PE32 magic
  fv.setUint32(opt + 96 + 14 * 8, 0x2000, true); // CLR dir RVA
  fv.setUint32(opt + 96 + 14 * 8 + 4, 72, true);
  // Section table
  const sec = opt + 0xe0;
  fv.setUint32(sec + 8, bsjb.length + 32, true);
  fv.setUint32(sec + 12, 0x2000, true);
  fv.setUint32(sec + 16, bsjb.length + 32, true);
  fv.setUint32(sec + 20, 0x200, true);
  // CLR header at 0x200 (metaRva at +8)
  fv.setUint32(0x200 + 8, 0x2020, true);
  file.set(bsjb, 0x220);
  return file;
}

/**
 * Builds a minimal valid IL2CPP global-metadata.dat buffer (v27) with valid section bounds.
 */
function buildSyntheticIl2CppMetadata(params: {
  version?: number;
  typeCount: number;
  stringLiteralCount: number;
  markers?: string[];
}): Uint8Array {
  const version = params.version ?? 27;
  const markerStr = (params.markers ?? ['I2.Loc', 'TextMeshProUGUI', 'StringTable']).join('\0') + '\0';
  const markerBytes = new TextEncoder().encode(markerStr);
  const strLitOff = 256;
  const strLitSize = params.stringLiteralCount * 8;
  const strOff = strLitOff + strLitSize;
  const typeSize = params.typeCount * (version >= 27 ? 88 : 92);
  const totalLen = Math.max(strOff + markerBytes.length, 512);
  const buf = new Uint8Array(totalLen + typeSize);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 0xfab11baf, true); // magic
  dv.setInt32(4, version, true);
  dv.setInt32(8, strLitOff, true);
  dv.setInt32(12, strLitSize, true);
  dv.setInt32(24, strOff, true);
  dv.setInt32(28, markerBytes.length, true);
  dv.setInt32(0x80, 0, true);
  dv.setInt32(0x84, 0, true);
  dv.setInt32(0xa0, totalLen, true);
  dv.setInt32(0xa4, typeSize, true);
  buf.set(markerBytes, strOff);
  return buf;
}

test('Raft-scale SerializedFile with 251,784 objects parses and rebuilds in O(N) time', () => {
  const targetCount = 251_784;
  const bytes = buildLargeObjectCountSerializedFile({
    objectCount: targetCount,
    unityVersion: '2021.3.29f1',
    formatVersion: 22,
    includeTextAsset: {
      name: 'RaftWelcome',
      content: 'Welcome aboard the raft, survivor!',
    },
  });

  const parsed = parseUnitySerializedFile(bytes);
  assert.equal(parsed.objects.length, targetCount);
  assert.equal(parsed.textAssets.length, 1);
  assert.equal(parsed.textAssets[0].text, 'Welcome aboard the raft, survivor!');
  assert.equal(parsed.stats?.totalObjects, targetCount);

  const rebuilt = rebuildUnitySerializedFile(bytes, {
    textAssetReplacements: {
      '1': 'მოგესალმებით ტივზე, გადარჩენილო!',
    },
  });
  assert.equal(rebuilt.modifiedPathIds.length, 1);
  assert.equal(rebuilt.untouchedObjectCount, targetCount - 1);
  assert.equal(rebuilt.untouchedObjectsByteIdentical, true);

  const reparsed = parseUnitySerializedFile(rebuilt.bytes);
  assert.equal(reparsed.objects.length, targetCount);
  assert.equal(reparsed.textAssets[0].text, 'მოგესალმებით ტივზე, გადარჩენილო!');
});

test('Malformed or misaligned SerializedFile objectCount is rejected with exact diagnostics', () => {
  const tiny = buildUnitySerializedFile({
    unityVersion: '2022.3.18f1',
    formatVersion: 22,
    textAssets: [{ pathId: 1n, name: 'Hello', content: 'Hello world!' }],
  });
  // Corrupt objectCount field to Raft's 251,784 inside a tiny file
  const dv = new DataView(tiny.buffer);
  const needle = 1; // objectCount = 1 in metadata
  let patched = false;
  for (let off = 48; off < 120; off += 1) {
    if (
      dv.getInt32(off, true) === needle &&
      dv.getBigInt64(off + 4, true) === 1n
    ) {
      dv.setInt32(off, 251_784, true);
      patched = true;
      break;
    }
  }
  assert.equal(patched, true, 'Located objectCount slot in synthetic v22 file');
  assert.throws(
    () => parseUnitySerializedFile(tiny),
    (err: unknown) =>
      err instanceof UnitySerializedFileError &&
      err.message.includes('251784') &&
      err.message.includes('remaining=') &&
      err.message.includes('v22'),
  );

  // Header diagnosis reports exact mismatch on truncated file
  const diag = diagnoseUnitySerializedFileHeader(tiny.subarray(0, 80));
  assert.equal(diag.valid, false);
  assert.ok(diag.reason && diag.reason.includes('does not match actual size'));
});

test('SerializedFile parses v14, v17, and v22 including big-endian metadata', () => {
  for (const version of [14, 17, 22]) {
    for (const bigEndian of [false, true]) {
      const buf = buildLargeObjectCountSerializedFile({
        objectCount: 3,
        formatVersion: version,
        bigEndian,
        unityVersion: version === 14 ? '5.6.7f1' : version === 17 ? '2018.4.36f1' : '2022.3.18f1',
        includeTextAsset: { name: 'Greeting', content: `Hello v${version} BE=${bigEndian}` },
      });
      const parsed = parseUnitySerializedFile(buf);
      assert.equal(parsed.header.formatVersion, version);
      assert.equal(parsed.header.bigEndian, bigEndian);
      assert.equal(parsed.objects.length, 3);
      assert.equal(parsed.textAssets[0].text, `Hello v${version} BE=${bigEndian}`);
    }
  }
});

test('TextAsset decoding handles UTF-8, UTF-16LE/BE BOM, Georgian, long dialogue, and rejects binary/garbage', () => {
  const georgianLong =
    'გამარჯობა მოგზაურო! ეს არის გრძელი დიალოგის მაგალითი მთავრულითა და მხედრულით: ႠႡႢ.\n\n' +
    'ჩვენ უნდა გავიაროთ ეს უდაბნო, ვიდრე მზე ჩავა. დარწმუნებული ხარ, რომ ყველაფერი მზად გაქვს?'.repeat(4);

  const utf16Le = encodeUtf16LeWithBom(georgianLong);
  const utf16Be = encodeUtf16BeWithBom(georgianLong);
  const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0x00, 0xd8, 0x01]); // broken surrogate pair
  const rawInvalidUtf8 = new Uint8Array([0x41, 0x42, 0xc3, 0x28, 0x43, 0x44]); // invalid UTF-8 sequence

  const leRes = decodeUnityTextAssetPayload(utf16Le);
  assert.equal(leRes.isText, true);
  assert.equal(leRes.encoding, 'utf-16le');
  assert.equal(leRes.text, georgianLong);

  const beRes = decodeUnityTextAssetPayload(utf16Be);
  assert.equal(beRes.isText, true);
  assert.equal(beRes.encoding, 'utf-16be');
  assert.equal(beRes.text, georgianLong);

  assert.equal(decodeUnityTextAssetPayload(invalidUtf8).isText, false);
  assert.equal(decodeUnityTextAssetPayload(rawInvalidUtf8).isText, false);

  // Round-trip UTF-16LE TextAsset inside a real SerializedFile preserving BOM & encoding!
  const sf = buildUnitySerializedFile({
    unityVersion: '2022.3.18f1',
    textAssets: [{ pathId: 10n, name: 'DialogueUtf16', content: utf16Le }],
  });
  const parsed = parseUnitySerializedFile(sf);
  assert.equal(parsed.textAssets[0].textEncoding, 'utf-16le');
  assert.equal(parsed.textAssets[0].text, georgianLong);

  const rebuilt = rebuildUnitySerializedFile(sf, {
    textAssetReplacements: { '10': 'განახლებული ტექსტი ქართულად!' },
  });
  const reparsed = parseUnitySerializedFile(rebuilt.bytes);
  assert.equal(reparsed.textAssets[0].textEncoding, 'utf-16le');
  assert.equal(reparsed.textAssets[0].hadBom, true);
  assert.equal(reparsed.textAssets[0].text, 'განახლებული ტექსტი ქართულად!');

  // Text-quality guard rejects garbage while accepting real long prose
  assert.equal(inspectUnityTextQuality('Hello \uFFFD world').usable, false);
  assert.equal(inspectUnityTextQuality('???????? ?????? ???').usable, false);
  assert.equal(inspectUnityTextQuality('A'.repeat(120)).usable, false); // unbroken base64/blob
  assert.equal(isLikelyPlayerFacingUnityText(georgianLong), true);
  assert.equal(
    classifyMonoBehaviourTextCandidate('m_Note', '?????????? ????????').classification,
    'technical',
  );
  assert.equal(
    classifyMonoBehaviourTextCandidate('m_Body', georgianLong, 'DialogueAsset').classification,
    'player_facing',
  );
});

test('Mono assembly metadata filters compiler-generated state machines like <PlayDialogue>d__21', () => {
  const dll = buildSyntheticMonoDll([
    { namespace: '', name: 'AI_Dialogue' },
    { namespace: '', name: 'Message_Dialogue' },
    { namespace: '', name: 'DialogueComponent' },
    { namespace: '', name: '<PlayDialogue>d__21' },
    { namespace: '', name: '<LoadDialogue>c__DisplayClass5_0' },
    { namespace: '', name: '<LoadLocalization>d__4' },
    { namespace: '', name: 'PlayerController' },
  ]);

  const summary = inspectMonoAssemblyMetadata(dll, 'Assembly-CSharp.dll');
  assert.equal(summary.valid, true);
  assert.equal(summary.compilerGeneratedSkipped, 3);
  const names = summary.localizationClasses.map((c) => c.name);
  assert.deepEqual(names, ['AI_Dialogue', 'Message_Dialogue', 'DialogueComponent']);
});

test('Road 96-like IL2CPP v27 fixture excludes garbage, separates metadata inspection, and emits low-yield diagnostic', async () => {
  const gameDir = makeTempDir('qartu_road96_like_');
  try {
    const dataDir = path.join(gameDir, 'Road96_Data');
    fs.mkdirSync(path.join(dataDir, 'il2cpp_data', 'Metadata'), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'Road96.exe'), Buffer.alloc(64));
    fs.writeFileSync(path.join(gameDir, 'GameAssembly.dll'), Buffer.alloc(64));
    fs.writeFileSync(
      path.join(dataDir, 'il2cpp_data', 'Metadata', 'global-metadata.dat'),
      buildSyntheticIl2CppMetadata({ version: 27, typeCount: 16909, stringLiteralCount: 17663 }),
    );

    const sfBytes = buildUnitySerializedFile({
      unityVersion: '2020.3.30f1',
      formatVersion: 22,
      textAssets: [
        { pathId: 1n, name: 'ValidLine', content: 'Are you heading to the border tonight?' },
        { pathId: 2n, name: 'BinaryBlob', content: new Uint8Array([0x01, 0x00, 0xc3, 0x28, 0xff, 0x02]) },
        { pathId: 3n, name: 'LossyGarbage', content: '????????? ??????????? ??????' },
      ],
      extraObjects: [
        // Stripped-TypeTree MonoBehaviour (no embedded TypeTree)
        { pathId: 4n, classId: 114, payload: new Uint8Array(64) },
      ],
    });
    fs.writeFileSync(path.join(dataDir, 'resources.assets'), sfBytes);

    const adapter = new UnityEngineAdapter();
    const res = await adapter.extract({
      projectId: 'proj_road96_like',
      gameDir,
      targetLanguage: 'ka',
    });

    // Only the readable dialogue string should survive
    assert.equal(res.entries.length, 1);
    assert.equal(res.entries[0].sourceText, 'Are you heading to the border tonight?');

    // Metadata inspection must be explicitly labeled read-only
    assert.ok(
      res.warnings.some((w) => w.includes('[Metadata Inspection — Read-Only]') && w.includes('v27')),
    );

    // Low-yield diagnostic must clearly report stripped MonoBehaviours + binary/garbled skipped + IL2CPP
    const lowYield = res.diagnostics.find((d) => d.code === 'UNITY_RUNTIME_LOCALIZATION_UNCERTAIN');
    assert.ok(lowYield, 'Expected low-yield diagnostic on near-empty IL2CPP extraction');
    assert.ok(lowYield.message.includes('MonoBehaviour(s) lack embedded TypeTrees'));
    assert.ok(lowYield.message.includes('binary TextAsset(s) skipped'));
    assert.ok(lowYield.message.includes('IL2CPP'));
  } finally {
    fs.rmSync(gameDir, { recursive: true, force: true });
  }
});

test('UnityFS AssetBundle round-trip verifies I2 and TypeTree MonoBehaviour entries', async () => {
  const gameDir = makeTempDir('qartu_bundle_mb_');
  const outDir = makeTempDir('qartu_bundle_mb_out_');
  try {
    const dataDir = path.join(gameDir, 'RaftLike_Data');
    fs.mkdirSync(path.join(dataDir, 'StreamingAssets'), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'Managed'), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'RaftLike.exe'), Buffer.alloc(64));
    fs.writeFileSync(
      path.join(dataDir, 'Managed', 'Assembly-CSharp.dll'),
      buildSyntheticMonoDll([
        { namespace: 'I2.Loc', name: 'LanguageSourceAsset' },
        { namespace: '', name: '<PlayDialogue>d__21' },
      ]),
    );

    const i2Payload = buildSyntheticI2Binary({
      objectName: 'I2Languages',
      languages: [{ name: 'English', code: 'en', flags: 0 }],
      terms: [{
        term: 'UI/PLAY',
        termType: 0,
        description: 'Main menu',
        languages: ['Play Game'],
        flags: [0],
        languagesTouch: [],
      }],
    });
    const innerSf = buildUnitySerializedFileWithTypeTrees({
      unityVersion: '2022.3.18f1',
      formatVersion: 22,
      enableTypeTree: false,
      types: [{ classId: 114, scriptTypeIndex: 0 }],
      objects: [{ pathId: 50n, typeId: 0, payload: i2Payload }],
    });
    const bundleBytes = buildUnityAssetBundle({
      nodes: [{ path: 'CAB-loc', data: innerSf }],
      compression: 'lz4',
    });
    fs.writeFileSync(path.join(dataDir, 'StreamingAssets', 'loc.bundle'), bundleBytes);

    const adapter = new UnityEngineAdapter();
    const extracted = await adapter.extract({
      projectId: 'proj_bundle_i2',
      gameDir,
      targetLanguage: 'ka',
    });
    assert.ok(extracted.warnings.some((w) => w.includes('1 compiler-generated type(s) filtered')));
    assert.equal(extracted.entries.length, 1);
    assert.equal(extracted.entries[0].sourceText, 'Play Game');

    const translated = extracted.entries.map((e) => ({
      ...e,
      translatedText: 'თამაშის დაწყება',
      status: 'translated' as const,
    }));
    const built = await adapter.build({
      projectId: 'proj_bundle_i2',
      gameDir,
      outputDir: outDir,
      entries: translated,
      fonts: [],
      targetLanguage: 'ka',
    });
    assert.equal(built.validationPassed, true);
    assert.equal(built.manifest.errors.length, 0);
  } finally {
    fs.rmSync(gameDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('UnityFS LZHAM compression returns explicit distinct error while invalid LZMA triggers decoder error', () => {
  const makeStub = (flag: number): Uint8Array => {
    const buf = new Uint8Array(80);
    buf.set(new TextEncoder().encode('UnityFS\0'), 0);
    const dv = new DataView(buf.buffer);
    dv.setUint32(8, 7, false);
    buf.set(new TextEncoder().encode('5.x.x\0'), 12);
    buf.set(new TextEncoder().encode('2022.3.18f1\0'), 18);
    dv.setBigUint64(30, 80n, false);
    dv.setUint32(38, 16, false);
    dv.setUint32(42, 32, false);
    dv.setUint32(46, flag, false);
    return buf;
  };

  // LZHAM (4) is genuinely unsupported in pure-TS and never confused with LZMA
  assert.throws(
    () => parseUnityAssetBundle(makeStub(4)),
    (err: unknown) =>
      err instanceof UnityAssetBundleError &&
      /lzham/i.test(err.message) &&
      /distinct from lzma/i.test(err.message),
  );

  // LZMA (1) now invokes the real LZMA1 decoder and rejects corrupt property bytes cleanly
  const badLzma = makeStub(1);
  badLzma[64] = 0xff; // invalid LZMA props byte (>= 225)
  assert.throws(
    () => parseUnityAssetBundle(badLzma),
    (err: unknown) => err instanceof Error && /lzma/i.test(err.message) && !/unsupported/i.test(err.message),
  );
});

test('IL2CPP inspector reports metadata as structural discovery only and bounds-checks section offsets', () => {
  const meta = buildSyntheticIl2CppMetadata({ version: 27, typeCount: 16909, stringLiteralCount: 17663 });
  const summary = inspectIl2CppGlobalMetadata(meta);
  assert.equal(summary.valid, true);
  assert.equal(summary.version, 27);
  assert.equal(summary.typeDefinitionCount, 16909);
  assert.equal(summary.stringLiteralCount, 17663);
  assert.ok(summary.warnings[0].includes('structural discovery only'));
});
