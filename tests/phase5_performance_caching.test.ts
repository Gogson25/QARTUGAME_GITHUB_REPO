import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  clearPatchServiceCaches,
  detectBasePakMountPoint,
  detectBasePakVersionFromGameDir,
  createTestBuildToDisk,
} from '../electron/services/patchService.js';
import type { TranslationEntry, TestBuildConfig } from '../src/shared/types.js';

describe('Phase 5: Performance Profiling, Caching and Stage Timings', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu_phase5_test_'));
    clearPatchServiceCaches();
  });

  afterEach(() => {
    clearPatchServiceCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Test 28: detectBasePakMountPoint caches result by file mtime without repetitive inspection', async () => {
    const gameDir = path.join(tmpDir, 'MyGame');
    const paksDir = path.join(gameDir, 'MyGame', 'Content', 'Paks');
    fs.mkdirSync(paksDir, { recursive: true });

    const pakPath = path.join(paksDir, 'MyGame-WindowsNoEditor.pak');
    const buf = Buffer.alloc(256);
    fs.writeFileSync(pakPath, buf);

    const toolsDir = path.join(tmpDir, 'tools');
    fs.mkdirSync(toolsDir, { recursive: true });

    const res1 = await detectBasePakMountPoint(gameDir, toolsDir);
    assert.equal(res1, '../../../');

    const res2 = await detectBasePakMountPoint(gameDir, toolsDir);
    assert.equal(res2, '../../../');

    clearPatchServiceCaches();
    const res3 = await detectBasePakMountPoint(gameDir, toolsDir);
    assert.equal(res3, '../../../');
  });

  it('Test 29: detectBasePakVersionFromGameDir caches pak version by mtime', () => {
    const gameDir = path.join(tmpDir, 'GameV8');
    const paksDir = path.join(gameDir, 'GameV8', 'Content', 'Paks');
    fs.mkdirSync(paksDir, { recursive: true });

    const pakPath = path.join(paksDir, 'PakChunk0.pak');
    const pakBuf = Buffer.alloc(512);
    const footerOffset = pakBuf.length - 44;
    pakBuf.writeUInt32LE(0x5a6f12e1, footerOffset);
    pakBuf.writeInt32LE(8, footerOffset + 4);
    fs.writeFileSync(pakPath, pakBuf);

    const v1 = detectBasePakVersionFromGameDir(gameDir);
    assert.equal(v1, 'V8B');

    const v2 = detectBasePakVersionFromGameDir(gameDir);
    assert.equal(v2, 'V8B');

    clearPatchServiceCaches();
    const v3 = detectBasePakVersionFromGameDir(gameDir);
    assert.equal(v3, 'V8B');
  });

  it('Test 30: createTestBuildToDisk populates stageTimingsMs in return value and manifest', async () => {
    const testBuildsRoot = path.join(tmpDir, 'test_builds');
    const toolsDir = path.join(tmpDir, 'tools');
    fs.mkdirSync(testBuildsRoot, { recursive: true });
    fs.mkdirSync(toolsDir, { recursive: true });

    const entries: TranslationEntry[] = [
      {
        id: 'entry_1',
        projectId: 'proj_p5',
        filePath: 'Game/Content/Localization/Game/en/Game.locres',
        assetType: 'locres',
        sourceKey: 'KEY_START',
        sourceHash: 12345,
        sourceText: 'Start Game',
        translatedText: 'თამაშის დაწყება',
        sourceLang: 'en',
        targetLang: 'ka',
        status: 'translated',
        sourceKind: 'locres',
        ownership: 'game',
        namespace: 'Game',
        category: 'dialogue',
        translationSource: 'gemini',
        aiGenerated: true,
        bookmarked: false,
        tags: [],
        notes: '',
        validationWarnings: [],
        history: [],
        lastModified: new Date().toISOString(),
      },
    ];

    const config: TestBuildConfig = {
      projectId: 'proj_p5',
      format: 'locres',
      workflowStage: 'translate',
      cultureActivationStrategy: 'override_all',
      includeAiDrafts: true,
      includeNeedsReview: false,
    };

    const build = await createTestBuildToDisk({
      projectId: 'proj_p5',
      projectName: 'PerformanceTestGame',
      testBuildsRoot,
      toolsDir,
      entries,
      config,
      targetLang: 'ka',
      existingBuildsCount: 0,
    });

    assert.ok(build);
    assert.ok(build.stageTimingsMs);
    assert.equal(typeof build.stageTimingsMs?.verificationMs, 'number');
    assert.ok((build.stageTimingsMs?.verificationMs ?? -1) >= 0);
    assert.equal(typeof build.stageTimingsMs?.diagnosticsMs, 'number');
    assert.ok((build.stageTimingsMs?.diagnosticsMs ?? -1) >= 0);
    assert.equal(typeof build.stageTimingsMs?.totalMs, 'number');
    assert.ok((build.stageTimingsMs?.totalMs ?? -1) >= 0);

    const outDir = build.outputDir;
    assert.ok(outDir);
    const manifestPath = path.join(outDir, 'test-build-manifest.json');
    assert.ok(fs.existsSync(manifestPath));
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    assert.ok(manifest.stageTimingsMs);
    assert.equal(manifest.stageTimingsMs.totalMs, build.stageTimingsMs?.totalMs);
    assert.deepEqual(manifest.stageTimingsMs, build.stageTimingsMs);
  });
});
