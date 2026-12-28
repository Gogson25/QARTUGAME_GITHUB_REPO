import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { appendAll, concatAll, maxNumeric } from '../src/shared/arrayUtils.js';
import { runAutoAnalyzeInWorker } from '../electron/services/workerPool.js';
import { safeRemoveTempDir } from './helpers/cleanup.js';

test('appendAll handles 150,000 items without RangeError stack overflow', () => {
  const large = Array.from({ length: 150_000 }, (_, i) => i);
  const target: number[] = [-1];
  const returned = appendAll(target, large);
  assert.equal(returned, target);
  assert.equal(target.length, 150_001);
  assert.equal(target[0], -1);
  assert.equal(target[1], 0);
  assert.equal(target[150_000], 149_999);
});

test('concatAll merges multiple large arrays without spread overflow', () => {
  const a = Array.from({ length: 75_000 }, (_, i) => `a_${i}`);
  const b = Array.from({ length: 75_000 }, (_, i) => `b_${i}`);
  const merged = concatAll(a, b);
  assert.equal(merged.length, 150_000);
  assert.equal(merged[0], 'a_0');
  assert.equal(merged[74_999], 'a_74999');
  assert.equal(merged[75_000], 'b_0');
  assert.equal(merged[149_999], 'b_74999');
});

test('maxNumeric computes max safely over 150,000 numbers', () => {
  const nums = Array.from({ length: 150_000 }, (_, i) => i * 2);
  nums[98_765] = 9_999_999;
  assert.equal(maxNumeric(nums), 9_999_999);
  assert.equal(maxNumeric([], -42), -42);
});

test('runAutoAnalyzeInWorker rejects cleanly for non-existent directory', async () => {
  const missingDir = path.join(os.tmpdir(), `qartu-missing-${Date.now()}`);
  await assert.rejects(
    () =>
      runAutoAnalyzeInWorker({
        projectId: 'proj_test_missing',
        gameDir: missingDir,
        toolsDir: os.tmpdir(),
        workspaceRoot: os.tmpdir(),
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(err.message.length > 0);
      return true;
    },
  );
});

test('runAutoAnalyzeInWorker runs cleanly on empty temp folder', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-worker-empty-'));
  try {
    const result = await runAutoAnalyzeInWorker({
      projectId: 'proj_empty_worker',
      gameDir: tmpDir,
      toolsDir: tmpDir,
      workspaceRoot: tmpDir,
    });
    assert.ok(Array.isArray(result.entries));
    assert.ok(Array.isArray(result.assets));
    assert.ok(result.summary);
  } finally {
    safeRemoveTempDir(tmpDir);
  }
});
