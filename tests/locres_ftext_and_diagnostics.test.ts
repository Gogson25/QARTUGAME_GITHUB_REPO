import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  detectLocresVersionByte,
  parseLocres,
  resolveFTextLocresIdentity,
  writeLocresByVersion,
} from '../src/shared/parsers/locresParser.js';
import { detectPreferredLocresVersion } from '../electron/services/patchService.js';
import { buildLocalizationTargetInventory } from '../electron/services/locresTargetDiscovery.js';
import { StructuredLogger } from '../electron/services/loggerService.js';
import type { ExtractionResourceReport } from '../src/shared/types.js';

function safeRemove(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup issues
  }
}

test('resolveFTextLocresIdentity normalizes synthetic namespaces and helper key prefixes', () => {
  const widget = resolveFTextLocresIdentity({
    namespace: 'Default',
    key: 'TextBlock_0.Text::A1B2C3D4E5F60718293A4B5C6D7E8F90',
    assetType: 'uasset',
    sourceKind: 'ftext',
  });
  assert.deepEqual(widget, {
    namespace: '',
    key: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
    normalized: true,
  });

  const kismet = resolveFTextLocresIdentity({
    namespace: 'NormalExport',
    key: 'ExecuteUbergraph.EX_TextConst[0]::DIALOG_KEY_01',
    assetType: 'uasset',
    sourceKind: 'ftext',
  });
  assert.deepEqual(kismet, {
    namespace: '',
    key: 'DIALOG_KEY_01',
    normalized: true,
  });

  const realNs = resolveFTextLocresIdentity({
    namespace: 'MainMenu',
    key: 'Btn_Play.Text::PLAY_LABEL',
    assetType: 'uasset',
    sourceKind: 'ftext',
  });
  assert.deepEqual(realNs, {
    namespace: 'MainMenu',
    key: 'PLAY_LABEL',
    normalized: true,
  });

  const locresEntry = resolveFTextLocresIdentity({
    namespace: 'Default',
    key: 'SomeKey::Suffix',
    assetType: 'locres',
  });
  assert.deepEqual(locresEntry, {
    namespace: 'Default',
    key: 'SomeKey::Suffix',
    normalized: false,
  });
});

test('detectLocresVersionByte and writeLocresByVersion round-trip Georgian UTF-16LE across v1/v2/v3', () => {
  const sampleEntries = [
    { namespace: '', key: 'A1B2C3D4E5F60718293A4B5C6D7E8F90', value: 'გამარჯობა მსოფლიო', sourceStringHash: 0 },
    { namespace: 'Dialogue', key: 'Line_01', value: 'ეს არის მარის ოთახი.', sourceStringHash: 0 },
  ];

  for (const version of [1, 2, 3] as const) {
    const bytes = writeLocresByVersion(sampleEntries, version);
    assert.equal(detectLocresVersionByte(bytes), version, `Header version byte mismatch for v${version}`);
    const parsed = parseLocres(bytes);
    assert.equal(parsed.version, version, `Parsed version mismatch for v${version}`);
    assert.equal(parsed.entries.length, sampleEntries.length);

    const byKey = new Map(parsed.entries.map((e) => [`${e.namespace}|${e.key}`, e.value]));
    for (const orig of sampleEntries) {
      assert.equal(byKey.get(`${orig.namespace}|${orig.key}`), orig.value);
    }
  }
});

test('detectPreferredLocresVersion prefers extracted .locres header and falls back to basePakVersion', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-locres-ver-'));
  try {
    assert.equal(detectPreferredLocresVersion({ basePakVersion: 'V4' }), 1);
    assert.equal(detectPreferredLocresVersion({ basePakVersion: 'V7' }), 1);
    assert.equal(detectPreferredLocresVersion({ basePakVersion: 'V8B' }), 2);
    assert.equal(detectPreferredLocresVersion({ basePakVersion: 'V11' }), 3);
    assert.equal(detectPreferredLocresVersion({}), 3);

    const gameLocDir = path.join(tmp, 'Engine', 'Content', 'Localization', 'Engine', 'en');
    fs.mkdirSync(gameLocDir, { recursive: true });
    const v1Bytes = writeLocresByVersion([{ namespace: 'Engine', key: 'K', value: 'Hello', sourceStringHash: 0 }], 1);
    fs.writeFileSync(path.join(gameLocDir, 'Engine.locres'), v1Bytes);

    // Extracted header (v1) must override basePakVersion (V11)
    assert.equal(detectPreferredLocresVersion({ gameDir: tmp, basePakVersion: 'V11' }), 1);
  } finally {
    safeRemove(tmp);
  }
});

test('buildLocalizationTargetInventory identifies Engine built-ins without labeling them non-standard', () => {
  const makeReport = (target: string, relPath: string): ExtractionResourceReport => ({
    id: `r_${target}`,
    archivePath: 'pakchunk0-WindowsNoEditor.pak',
    internalPath: relPath,
    detectedLanguage: 'en',
    resourceType: 'LOCALIZATION_RESOURCE',
    parserUsed: 'parseLocres',
    status: 'parsed',
    localizationTarget: target,
    locresVersion: 1,
    ownership: target === 'Engine' ? 'engine' : 'engine_plugin',
    isEngineResource: true,
    includedInMainTable: false,
    rawEntriesFound: 10,
    validEntriesCount: 10,
    duplicateCount: 0,
    invalidCount: 0,
    fileSizeBytes: 100,
    warnings: [],
    errors: [],
  });

  const inv = buildLocalizationTargetInventory([
    makeReport('Engine', 'Engine/Content/Localization/Engine/en/Engine.locres'),
    makeReport('OnlineSubsystem', 'Engine/Plugins/Online/OnlineSubsystem/Content/Localization/OnlineSubsystem/en/OnlineSubsystem.locres'),
  ]);

  assert.equal(inv.hasEngineOnlyTargets, true);
  assert.ok(inv.diagnosticWarnings.every((w) => !w.includes('non-standard')));
  assert.ok(inv.diagnosticWarnings.some((w) => w.includes('standard UE Engine/plugin target')));
});

test('StructuredLogger.exportDiagnosticReportZip bundles error-timeline, plain report, and build artifacts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-diag-deep-'));
  try {
    const logsDir = path.join(tmp, 'logs');
    const buildsDir = path.join(tmp, 'builds', 'proj_1', 'build_1');
    fs.mkdirSync(buildsDir, { recursive: true });
    fs.writeFileSync(
      path.join(buildsDir, 'build-manifest.json'),
      JSON.stringify({ buildId: 'build_1', status: 'blocked', validationFailureReasons: ['roundTripValidated=false'] }),
      'utf-8',
    );

    const logger = new StructuredLogger({
      logsDir,
      appVersion: '1.0.16',
    });
    logger.warn('build:patchAndInstall', 'Build blocked due to round-trip mismatch', {
      projectId: 'proj_1',
      meta: { validationFailureReasons: ['roundTripValidated=false'] },
    });

    const zipOut = path.join(tmp, 'deep-report.zip');
    const res = logger.exportDiagnosticReportZip({
      outputPath: zipOut,
      systemSummary: { appVersion: '1.0.16' },
      projectMetadata: { id: 'proj_1', name: 'Sample Game' },
      extraArtifactDirs: [
        {
          label: 'artifacts/builds',
          dir: path.join(tmp, 'builds', 'proj_1'),
          fileNames: ['build-manifest.json'],
          maxCount: 5,
        },
      ],
      extraTextSections: [{ title: 'RECENT BUILDS', body: 'build_1: blocked' }],
    });

    assert.ok(fs.existsSync(res.filePath));
    assert.ok(res.includedFiles.includes('error-timeline.json'));
    assert.ok(res.includedFiles.includes('qartugame-report.txt'));
    assert.ok(res.includedFiles.some((f) => f.includes('build-manifest.json')));
  } finally {
    safeRemove(tmp);
  }
});
