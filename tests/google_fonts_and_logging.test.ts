import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CURATED_GOOGLE_FONTS_CATALOG,
  filterGoogleFontsCatalog,
} from '../src/shared/googleFontsCatalog.js';
import { isAllowedFontDownloadUrl } from '../electron/services/googleFontsService.js';
import {
  redactValue,
  sanitizeString,
  StructuredLogger,
} from '../electron/services/loggerService.js';
import { buildZipBuffer, crc32 } from '../electron/services/zipBuilder.js';
import { safeRemoveTempDir } from './helpers/cleanup.js';

test('filterGoogleFontsCatalog separates Georgian-capable fonts from Cyrillic/CJK fonts', () => {
  const georgian = filterGoogleFontsCatalog({ items: CURATED_GOOGLE_FONTS_CATALOG, script: 'georgian' });
  assert.ok(georgian.length >= 2);
  assert.ok(georgian.every((f) => f.georgianSupported));

  const japanese = filterGoogleFontsCatalog({ items: CURATED_GOOGLE_FONTS_CATALOG, script: 'japanese' });
  assert.ok(japanese.length >= 1);
  assert.ok(japanese.every((f) => f.scripts.includes('japanese')));
});

test('isAllowedFontDownloadUrl permits Google Fonts/GitHub raw and rejects unsafe URLs', () => {
  assert.equal(
    isAllowedFontDownloadUrl('https://github.com/google/fonts/raw/main/ofl/notosansgeorgian/NotoSansGeorgian.ttf'),
    true,
  );
  assert.equal(
    isAllowedFontDownloadUrl('https://fonts.gstatic.com/s/notosansgeorgian/v1/test.ttf'),
    true,
  );
  assert.equal(isAllowedFontDownloadUrl('http://github.com/google/fonts/test.ttf'), false);
  assert.equal(isAllowedFontDownloadUrl('https://evil.example.com/font.ttf'), false);
  assert.equal(isAllowedFontDownloadUrl('file:///etc/passwd'), false);
});

test('sanitizeString and redactValue strip API keys, Bearer tokens, AES keys, and user home paths', () => {
  const fakeHome = '/home/alice_secret';
  const fakeApiKey = 'AIzaSyFakeKey1234567890abcdefghijklmno';
  const fakeAes = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const raw = `Error loading ${fakeHome}/Games/Test with key=${fakeApiKey} Bearer secret_token_xyz aes=${fakeAes}`;
  const clean = sanitizeString(raw, fakeHome);
  assert.ok(!clean.includes(fakeApiKey));
  assert.ok(!clean.includes('secret_token_xyz'));
  assert.ok(!clean.includes(fakeAes));
  assert.ok(clean.includes('[USER_HOME]'));

  const obj = redactValue({ geminiApiKey: 'secret123', nested: { aesKey: fakeAes, safe: 'hello' } }, fakeHome) as {
    geminiApiKey: string;
    nested: { aesKey: string; safe: string };
  };
  assert.equal(obj.geminiApiKey, '[REDACTED]');
  assert.equal(obj.nested.aesKey, '[REDACTED]');
  assert.equal(obj.nested.safe, 'hello');
});

test('StructuredLogger rotates files and exports redacted ZIP archive with PK header', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-logger-test-'));
  try {
    const logger = new StructuredLogger({
      logsDir: path.join(tmpDir, 'logs'),
      appVersion: '1.0.9',
      maxFileBytes: 600,
      maxTotalBytes: 100_000,
      maxFiles: 10,
    });
    for (let i = 0; i < 8; i += 1) {
      logger.info('test:stage', `Log entry ${i} api_key=AIzaSyDummySecretValue0000000000000000`, {
        projectId: 'proj_zip',
      });
    }
    const info = logger.getLogsInfo();
    assert.ok(info.fileCount >= 2, `Expected log rotation to produce >=2 files, got ${info.fileCount}`);

    const zipOut = path.join(tmpDir, 'report.zip');
    const exported = logger.exportDiagnosticReportZip({
      outputPath: zipOut,
      systemSummary: { appVersion: '1.0.9', os: 'linux' },
      sanitizedSettings: { geminiApiKey: 'should-be-redacted' },
    });
    assert.ok(fs.existsSync(exported.filePath));
    const buf = fs.readFileSync(exported.filePath);
    assert.equal(buf[0], 0x50); // P
    assert.equal(buf[1], 0x4b); // K
    assert.equal(buf[2], 0x03);
    assert.equal(buf[3], 0x04);
    assert.ok(exported.includedFiles.includes('manifest.json'));
    assert.ok(!buf.toString('latin1').includes('AIzaSyDummySecretValue'));
  } finally {
    safeRemoveTempDir(tmpDir);
  }
});

test('zipBuilder produces valid CRC32 and ZIP magic header', () => {
  assert.equal(crc32(Buffer.from('123456789', 'ascii')), 0xcbf43926);
  const zip = buildZipBuffer([{ name: '../unsafe/hello.txt', content: 'world' }]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(!zip.toString('latin1').includes('../'));
});
