import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  classifyUassetSerializationFailure,
  formatHexWindow,
  summarizeSerializationAnomalies,
} from '../src/shared/parsers/serializationAnomaly.js';
import {
  LOCRES_MAGIC,
  LocresParseError,
  parseLocres,
  writeLocresOptimizedV2,
  writeLocresOptimizedV3,
  type LocresEntry,
} from '../src/shared/parsers/locresParser.js';
import {
  LOCMETA_LEGACY_WRONG_MAGIC_WORD0,
  LocmetaParseError,
  parseLocmeta,
  writeLocmetaV1,
} from '../src/shared/parsers/locmetaParser.js';
import { StructuredLogger } from '../electron/services/loggerService.js';

function extractZipEntries(zipBuf: Buffer): Record<string, string> {
  const entries: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = zipBuf.readUInt16LE(offset + 8);
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf-8');
    const dataStart = nameStart + nameLen + extraLen;
    const raw = zipBuf.subarray(dataStart, dataStart + compSize);
    const content = method === 8 ? zlib.inflateRawSync(raw) : raw;
    entries[name] = content.toString('utf-8');
    offset = dataStart + compSize;
  }
  return entries;
}

test('formatHexWindow formats bracketed offset and clamps bounds', () => {
  const bytes = new Uint8Array([0x0e, 0x14, 0x74, 0x75, 0x67, 0x4a]);
  const w0 = formatHexWindow(bytes, 0, 2);
  assert.equal(w0, '@0..1: [0E] 14');

  const wMid = formatHexWindow(bytes, 3, 2);
  assert.equal(wMid, '@1..4: 14 74 [75] 67');

  const wClamped = formatHexWindow(bytes, 999, 2);
  assert.equal(wClamped, '@3..5: 75 67 [4A]');

  assert.equal(formatHexWindow(new Uint8Array([]), 0, 4), '');
});

test('parseLocres emits structured LocresParseError for version, truncation, and FString corruption', () => {
  // Unsupported version byte at offset 16
  const badVer = new Uint8Array(32);
  badVer.set(LOCRES_MAGIC, 0);
  badVer[16] = 99;
  assert.throws(
    () => parseLocres(badVer),
    (err: unknown) => {
      assert.ok(err instanceof LocresParseError);
      assert.equal(err.anomaly.code, 'locres_unsupported_version');
      assert.equal(err.anomaly.offset, 16);
      assert.ok(err.anomaly.contextHex?.includes('[63]'));
      return true;
    },
  );

  // Truncated buffer with valid magic + version 3 header
  const truncated = new Uint8Array(20);
  truncated.set(LOCRES_MAGIC, 0);
  truncated[16] = 3;
  assert.throws(
    () => parseLocres(truncated),
    (err: unknown) => {
      assert.ok(err instanceof LocresParseError);
      assert.equal(err.anomaly.code, 'locres_truncated_stream');
      assert.ok(err.anomaly.contextHex && err.anomaly.contextHex.length > 0);
      return true;
    },
  );

  // Corrupt FString length inside a valid v3 container
  const sample = writeLocresOptimizedV3([
    { namespace: 'UI', key: 'Play', sourceStringHash: 12345, value: 'Play' },
  ]);
  const corrupt = new Uint8Array(sample);
  const view = new DataView(corrupt.buffer, corrupt.byteOffset, corrupt.byteLength);
  const strOffset = Number(view.getBigInt64(17, true));
  // First 4 bytes at strOffset is string array count (int32), followed by FString length (int32)
  view.setInt32(strOffset + 4, 0x3f000000, true);
  assert.throws(
    () => parseLocres(corrupt),
    (err: unknown) => {
      assert.ok(err instanceof LocresParseError);
      assert.equal(err.anomaly.code, 'locres_fstring_length_corrupt');
      assert.ok(err.anomaly.contextHex);
      return true;
    },
  );
});

test('parseLocres captures non-fatal trailing, duplicate, refCount, and zero-hash anomalies', () => {
  // Trailing bytes
  const base = writeLocresOptimizedV3([
    { namespace: 'Menu', key: 'Start', sourceStringHash: 111, value: 'Start Game' },
  ]);
  const withTrailing = new Uint8Array(base.length + 5);
  withTrailing.set(base, 0);
  withTrailing.set([0xde, 0xad, 0xbe, 0xef, 0x01], base.length);
  const trailingParsed = parseLocres(withTrailing);
  assert.ok(trailingParsed.anomalies?.some((a) => a.code === 'locres_trailing_or_gap_bytes'));

  // Duplicate (namespace, key) on disk (patch 'Dup2' -> 'Dup1' so writer deduplication does not collapse it)
  const dupBytes = new Uint8Array(
    writeLocresOptimizedV3([
      { namespace: 'Menu', key: 'Dup1', sourceStringHash: 100, value: 'First' },
      { namespace: 'Menu', key: 'Dup2', sourceStringHash: 200, value: 'Second' },
    ]),
  );
  const targetSeq = [0x44, 0x75, 0x70, 0x32]; // "Dup2"
  for (let i = 0; i <= dupBytes.length - targetSeq.length; i += 1) {
    if (
      dupBytes[i] === targetSeq[0] &&
      dupBytes[i + 1] === targetSeq[1] &&
      dupBytes[i + 2] === targetSeq[2] &&
      dupBytes[i + 3] === targetSeq[3]
    ) {
      dupBytes[i + 3] = 0x31; // "Dup1"
      break;
    }
  }
  const dupParsed = parseLocres(dupBytes);
  assert.ok(dupParsed.anomalies?.some((a) => a.code === 'locres_duplicate_namespace_key'));

  // Mutated refCount in v2 locres
  const v2Bytes = writeLocresOptimizedV2([
    { namespace: 'Days', key: 'Line1', sourceStringHash: 42, value: 'Hello' },
  ]);
  const v2View = new DataView(v2Bytes.buffer, v2Bytes.byteOffset, v2Bytes.byteLength);
  const strArrayOffset = Number(v2View.getBigInt64(17, true));
  const fstrLen = v2View.getInt32(strArrayOffset + 4, true);
  const refCountPos = strArrayOffset + 4 + 4 + Math.abs(fstrLen);
  v2View.setInt32(refCountPos, 99, true);
  const refParsed = parseLocres(v2Bytes);
  assert.ok(refParsed.anomalies?.some((a) => a.code === 'locres_refcount_mismatch'));

  // High zero-hash ratio in v2+ (>= 20 entries)
  const zeroHashEntries: LocresEntry[] = Array.from({ length: 24 }, (_, idx) => ({
    namespace: 'Dlg',
    key: `K_${idx}`,
    sourceStringHash: 0,
    value: `Dialogue line ${idx}`,
  }));
  const zeroBytes = writeLocresOptimizedV3(zeroHashEntries);
  const zeroParsed = parseLocres(zeroBytes);
  assert.ok(zeroParsed.anomalies?.some((a) => a.code === 'locres_unusual_hash_zero'));
});

test('parseLocmeta captures wrong legacy GUID, truncation, trailing bytes, and empty fields', () => {
  // Deprecated wrong magic word0 0xA14C4F43
  const legacyWrong = new Uint8Array(24);
  new DataView(legacyWrong.buffer).setUint32(0, LOCMETA_LEGACY_WRONG_MAGIC_WORD0, true);
  assert.throws(
    () => parseLocmeta(legacyWrong),
    (err: unknown) => {
      assert.ok(err instanceof LocmetaParseError);
      assert.equal(err.anomaly?.code, 'locmeta_wrong_legacy_guid');
      return true;
    },
  );

  // Truncated < 17 bytes
  assert.throws(
    () => parseLocmeta(new Uint8Array(10)),
    (err: unknown) => {
      assert.ok(err instanceof LocmetaParseError);
      assert.equal(err.anomaly?.code, 'locmeta_truncated_stream');
      return true;
    },
  );

  // Trailing bytes after valid v1 .locmeta
  const validMeta = writeLocmetaV1({
    nativeCulture: 'en',
    nativeLocRes: 'en/Game.locres',
    compiledCultures: ['en', 'ka'],
  });
  const metaTrailing = new Uint8Array(validMeta.length + 4);
  metaTrailing.set(validMeta, 0);
  metaTrailing.set([0xaa, 0xbb, 0xcc, 0xdd], validMeta.length);
  const parsedTrailing = parseLocmeta(metaTrailing);
  assert.equal(parsedTrailing.trailingBytes, 4);
  assert.ok(parsedTrailing.anomalies?.some((a) => a.code === 'locmeta_trailing_bytes'));

  // Empty nativeCulture / nativeLocRes
  const emptyMeta = writeLocmetaV1({
    nativeCulture: '',
    nativeLocRes: '',
    compiledCultures: ['en'],
  });
  const parsedEmpty = parseLocmeta(emptyMeta);
  assert.ok(parsedEmpty.anomalies?.some((a) => a.code === 'locmeta_empty_native_fields'));
});

test('classifyUassetSerializationFailure classifies common UE4/UE5 failure modes', () => {
  assert.equal(
    classifyUassetSerializationFailure('Game/A.uasset', 'Missing companion .uexp file').code,
    'uasset_missing_uexp',
  );
  assert.equal(
    classifyUassetSerializationFailure('Game/B.uasset', 'Unversioned properties require .usmap mappings').code,
    'uasset_unversioned_properties',
  );
  assert.equal(
    classifyUassetSerializationFailure('Game/C.uasset', 'Kismet bytecode EX_TextConst drift').code,
    'uasset_kismet_bytecode_drift',
  );
  assert.equal(
    classifyUassetSerializationFailure('Game/D.uasset', 'Oodle decompression failed (oo2core missing)').code,
    'uasset_oodle_or_compression_failure',
  );
  assert.equal(
    classifyUassetSerializationFailure('Game/E.uasset', 'AES decrypt failed: invalid key').code,
    'uasset_aes_encryption_failure',
  );
  assert.equal(
    classifyUassetSerializationFailure('Game/F.uasset', 'Unsupported engine version mismatch').code,
    'uasset_version_mismatch',
  );
  assert.equal(
    classifyUassetSerializationFailure('Game/G.uasset', 'Unexpected tag in custom struct property').code,
    'uasset_engine_custom_format',
  );
  assert.equal(
    classifyUassetSerializationFailure('Game/H.uasset', 'Unhandled NullReferenceException').code,
    'uasset_serialization_exception',
  );
});

test('StructuredLogger records anomalies and exports serialization-anomalies.json into diagnostic ZIP', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartugame-anom-'));
  try {
    const logger = new StructuredLogger({
      logsDir: path.join(tmpDir, 'logs'),
      appVersion: '0.9.9-test',
    });

    const single = classifyUassetSerializationFailure(
      'MariesRoom/Content/Blueprints/BP_Note.uasset',
      'Kismet bytecode drift near EX_TextConst',
    );
    logger.recordAnomaly(single, { stage: 'uehelper:serialization', projectId: 'proj_1' });

    const batch = [
      classifyUassetSerializationFailure(
        'BendGame/Content/Dialogue/Line.uasset',
        'Oodle decompression failed: oo2core_9_win64.dll missing',
      ),
      classifyUassetSerializationFailure(
        'BendGame/Content/UI/Hud.uasset',
        'Missing companion .uexp file',
      ),
    ];
    logger.recordAnomalyBatch(batch, { stage: 'uehelper:serialization', projectId: 'proj_2' });

    const collected = logger.collectRecentAnomalies(50);
    assert.equal(collected.totalCount, 3);
    assert.equal(collected.criticalCount, 1);
    assert.equal(collected.warningCount, 2);
    assert.equal(collected.groups[0].code, 'uasset_oodle_or_compression_failure');

    const summaryDirect = summarizeSerializationAnomalies([single, ...batch]);
    assert.equal(summaryDirect.bySubsystem.uasset, 3);

    const zipPath = path.join(tmpDir, 'diag.zip');
    const exported = logger.exportDiagnosticReportZip({
      outputPath: zipPath,
      systemSummary: { platform: process.platform },
    });
    assert.ok(exported.includedFiles.includes('serialization-anomalies.json'));
    assert.ok(exported.includedFiles.includes('qartugame-report.txt'));

    const entries = extractZipEntries(fs.readFileSync(zipPath));
    const parsedAnom = JSON.parse(entries['serialization-anomalies.json']);
    assert.equal(parsedAnom.totalCount, 3);
    assert.equal(parsedAnom.criticalCount, 1);
    assert.ok(entries['qartugame-report.txt'].includes('SERIALIZATION ANOMALIES ANALYSIS (3)'));
    assert.ok(entries['qartugame-report.txt'].includes('uasset_oodle_or_compression_failure'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
