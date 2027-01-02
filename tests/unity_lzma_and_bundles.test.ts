import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  compressUnityLzma,
  decompressUnityLzma,
  parseUnityLzmaProperties,
  UnityLzmaError,
} from '../src/shared/parsers/unity/unityLzma.js';
import {
  buildUnityAssetBundle,
  extractUnityBundleNodeBytes,
  inspectUnityAssetBundleHeader,
  parseUnityAssetBundle,
  rebuildUnityAssetBundle,
  UnityAssetBundleError,
} from '../src/shared/parsers/unity/unityAssetBundle.js';
import {
  buildUnitySerializedFile,
  parseUnitySerializedFile,
} from '../src/shared/parsers/unity/unitySerializedFile.js';
import { UnityEngineAdapter } from '../electron/services/unityAdapter.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Unity LZMA1 codec round-trips empty, small, repetitive, Georgian UTF-8, random, and multi-hundred-KiB payloads', () => {
  const enc = new TextEncoder();
  const cases: Array<{ label: string; data: Uint8Array; expectSmaller?: boolean }> = [
    { label: 'empty', data: new Uint8Array(0) },
    { label: 'tiny', data: enc.encode('Hi') },
    {
      label: 'georgian-prose',
      data: enc.encode(
        'გამარჯობა, მოგზაურო! ეს არის გრძელი ქართული ტექსტი მნიშვნელოვანი დიალოგისთვის და LZMA1 შეკუმშვის შესამოწმებლად. '.repeat(
          25,
        ),
      ),
      expectSmaller: true,
    },
    {
      label: 'repetitive-160k',
      data: enc.encode('UNITY_LOCALIZATION_STRING_TABLE_ENTRY_VALUE=Press E to continue\n'.repeat(2600)),
      expectSmaller: true,
    },
    {
      label: 'pseudo-random-16k',
      data: new Uint8Array(crypto.randomBytes(16 * 1024)),
    },
  ];

  for (const c of cases) {
    const compressed = compressUnityLzma(c.data);
    if (c.expectSmaller) {
      assert.ok(
        compressed.length < c.data.length,
        `Expected LZMA to shrink ${c.label}: ${compressed.length} >= ${c.data.length}`,
      );
    }
    const decoded = decompressUnityLzma(compressed, c.data.length);
    assert.deepEqual(decoded, c.data, `Round-trip mismatch on case "${c.label}"`);
  }
});

test('Unity LZMA1 codec enforces safety caps and rejects invalid headers, truncated streams, and bad sizes', () => {
  // Invalid props byte (>= 225)
  assert.throws(() => parseUnityLzmaProperties(new Uint8Array([0xff, 0, 0, 0, 0])), UnityLzmaError);

  // Oversized dictionary (> 64 MiB)
  const hugeDict = new Uint8Array([0x5d, 0x00, 0x00, 0x00, 0x10]); // 256 MiB
  assert.throws(() => parseUnityLzmaProperties(hugeDict), UnityLzmaError);

  // Declared uncompressed size above cap (decompression bomb defense)
  const valid = compressUnityLzma(new TextEncoder().encode('Hello Unity LZMA1!'.repeat(20)));
  assert.throws(() => decompressUnityLzma(valid, 1024, 512), UnityLzmaError);

  // Truncated stream
  assert.throws(() => decompressUnityLzma(valid.subarray(0, 8), 360), UnityLzmaError);

  // Wrong leading range coder byte
  const badLead = valid.slice();
  badLead[5] = 0x42;
  assert.throws(() => decompressUnityLzma(badLead, 360), UnityLzmaError);
});

test('UnityFS AssetBundle supports None, LZ4, LZ4HC, and LZMA with blocksInfoAtEnd and 0x200 padding', () => {
  const sfBytes = buildUnitySerializedFile({
    unityVersion: '2022.3.18f1',
    textAssets: [
      { pathId: 10n, name: 'Dialogue', content: 'Stay on the road until sunrise. '.repeat(20) },
    ],
  });
  const untouchedNode = new Uint8Array(crypto.randomBytes(4096));
  const bigRepeatable = new TextEncoder().encode('Repeated block payload for multi-block UnityFS test!\n'.repeat(3000)); // >128 KiB

  const modes: Array<{
    compression: 'none' | 'lz4' | 'lz4hc' | 'lzma';
    blocksInfoAtEnd: boolean;
    needsPaddingAtStart: boolean;
    formatVersion: number;
  }> = [
    { compression: 'none', blocksInfoAtEnd: false, needsPaddingAtStart: false, formatVersion: 6 },
    { compression: 'lz4', blocksInfoAtEnd: false, needsPaddingAtStart: false, formatVersion: 7 },
    { compression: 'lz4hc', blocksInfoAtEnd: true, needsPaddingAtStart: false, formatVersion: 7 },
    { compression: 'lzma', blocksInfoAtEnd: false, needsPaddingAtStart: true, formatVersion: 7 },
    { compression: 'lzma', blocksInfoAtEnd: true, needsPaddingAtStart: false, formatVersion: 8 },
  ];

  for (const m of modes) {
    const bundleBytes = buildUnityAssetBundle({
      nodes: [
        { path: 'CAB-dialogue', data: sfBytes, flags: 4 },
        { path: 'CAB-untouched.resS', data: untouchedNode, flags: 0 },
        { path: 'CAB-multiblock.bin', data: bigRepeatable, flags: 0 },
      ],
      compression: m.compression,
      blocksInfoAtEnd: m.blocksInfoAtEnd,
      needsPaddingAtStart: m.needsPaddingAtStart,
      formatVersion: m.formatVersion,
      engineVersion: '2022.3.18f1',
    });

    const hdr = inspectUnityAssetBundleHeader(bundleBytes);
    assert.ok(hdr);
    assert.equal(hdr.signature, 'UnityFS');
    assert.equal(hdr.blocksInfoCompression, m.compression);
    assert.equal(hdr.blocksInfoAtEnd, m.blocksInfoAtEnd);
    assert.equal(hdr.needsPaddingAtStart, m.needsPaddingAtStart);

    const parsed = parseUnityAssetBundle(bundleBytes);
    assert.equal(parsed.nodes.length, 3);
    assert.ok(parsed.blocks.length >= 2, 'Expected multiple 128 KiB blocks');
    assert.deepEqual(extractUnityBundleNodeBytes(parsed, 'CAB-untouched.resS'), untouchedNode);
    assert.deepEqual(extractUnityBundleNodeBytes(parsed, 'CAB-multiblock.bin'), bigRepeatable);

    // Rebuild replacing only CAB-dialogue and verify compression & untouched nodes preserved!
    const updatedSf = buildUnitySerializedFile({
      unityVersion: '2022.3.18f1',
      textAssets: [
        { pathId: 10n, name: 'Dialogue', content: 'დარჩით გზაზე მზის ამოსვლამდე.' },
      ],
    });
    const rebuilt = rebuildUnityAssetBundle(bundleBytes, { 'CAB-dialogue': updatedSf });
    assert.equal(rebuilt.compressionUsed, m.compression);
    assert.equal(rebuilt.untouchedNodesVerified, true);

    const reparsed = parseUnityAssetBundle(rebuilt.bytes);
    assert.equal(reparsed.blocksInfoCompression, m.compression);
    assert.equal(reparsed.blocksInfoAtEnd, m.blocksInfoAtEnd);
    const ta = parseUnitySerializedFile(extractUnityBundleNodeBytes(reparsed, 'CAB-dialogue')).textAssets[0];
    assert.equal(ta.text, 'დარჩით გზაზე მზის ამოსვლამდე.');
  }
});

test('UnityEngineAdapter extracts and rebuilds an LZMA-compressed UnityFS bundle end-to-end', async () => {
  const gameDir = makeTempDir('qartu-lzma-game-');
  const outDir = makeTempDir('qartu-lzma-out-');
  try {
    const dataDir = path.join(gameDir, 'RoadSample_Data');
    const bundlesDir = path.join(dataDir, 'StreamingAssets', 'aa');
    fs.mkdirSync(bundlesDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'RoadSample.exe'), Buffer.alloc(64));
    fs.writeFileSync(path.join(gameDir, 'UnityPlayer.dll'), Buffer.alloc(64));
    fs.writeFileSync(path.join(dataDir, 'globalgamemanagers'), Buffer.alloc(64));

    const sfBytes = buildUnitySerializedFile({
      unityVersion: '2020.3.30f1',
      textAssets: [
        { pathId: 1n, name: 'Chapter1', content: 'Pick up the cassette tape from the dashboard before the bus leaves.' },
      ],
    });
    const lzmaBundle = buildUnityAssetBundle({
      nodes: [
        { path: 'CAB-chapter1', data: sfBytes, flags: 4 },
        { path: 'CAB-binary.resS', data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), flags: 0 },
      ],
      compression: 'lzma',
      engineVersion: '2020.3.30f1',
    });
    fs.writeFileSync(path.join(bundlesDir, 'chapter1.bundle'), lzmaBundle);

    const adapter = new UnityEngineAdapter();
    const extracted = await adapter.extract({
      projectId: 'proj_lzma',
      gameDir,
      targetLanguage: 'ka',
    });

    assert.equal(extracted.entries.length, 1);
    assert.ok(extracted.profile.bundleCompressionTypes.includes('lzma'));
    assert.equal(
      extracted.diagnostics.some((d) => d.code === 'UNITY_UNSUPPORTED_COMPRESSION'),
      false,
      'LZMA bundle should NOT raise UNITY_UNSUPPORTED_COMPRESSION anymore',
    );

    extracted.entries[0].translatedText = 'აიღეთ კასეტა დაფიდან ავტობუსის გასვლამდე.';
    extracted.entries[0].status = 'translated';

    const built = await adapter.build({
      projectId: 'proj_lzma',
      gameDir,
      outputDir: outDir,
      entries: extracted.entries,
      targetLanguage: 'ka',
    });
    assert.equal(built.validationPassed, true);
    assert.equal(built.manifest.validationLayers.serializationRoundTrip, true);

    const rebuiltBundle = parseUnityAssetBundle(
      fs.readFileSync(path.join(outDir, 'RoadSample_Data', 'StreamingAssets', 'aa', 'chapter1.bundle')),
    );
    assert.equal(rebuiltBundle.blocksInfoCompression, 'lzma');
    const rebuiltSf = parseUnitySerializedFile(extractUnityBundleNodeBytes(rebuiltBundle, 'CAB-chapter1'));
    assert.equal(rebuiltSf.textAssets[0].text, 'აიღეთ კასეტა დაფიდან ავტობუსის გასვლამდე.');
  } finally {
    fs.rmSync(gameDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('UnityFS rejects corrupted block counts and LZHAM blocks safely', () => {
  const sfBytes = buildUnitySerializedFile({
    unityVersion: '2022.3.18f1',
    textAssets: [{ pathId: 1n, name: 'Test', content: 'Sample text' }],
  });
  const good = buildUnityAssetBundle({
    nodes: [{ path: 'CAB-test', data: sfBytes, flags: 4 }],
    compression: 'lzma',
  });
  const truncated = good.subarray(0, good.length - 10);
  assert.throws(() => parseUnityAssetBundle(truncated), UnityAssetBundleError);

  const badFlag = good.slice();
  // Flip compression bits in header flags (offset after UnityFS\0(8) + ver(4) + 5.x.x\0(6) + 2022.3.18f1\0(12) + size(8) + comp(4) + uncomp(4) = 46)
  const dv = new DataView(badFlag.buffer);
  dv.setUint32(46, 4, false); // LZHAM
  assert.throws(
    () => parseUnityAssetBundle(badFlag),
    (err: unknown) => err instanceof UnityAssetBundleError && /lzham/i.test(err.message),
  );
});
