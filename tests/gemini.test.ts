import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  GEMINI_CANDIDATE_MODELS,
  buildContextAwareBatches,
  buildGeminiReviewSystemPrompt,
  buildGeminiTranslationSystemPrompt,
  parseGeminiReviewPayload,
} from '../src/shared/geminiPrompts.ts';
import { GeminiCredentialStore, type SafeStorageLike } from '../electron/services/credentialStore.ts';

test('geminiPrompts: includes requested candidates, builds rich Georgian system prompt, groups context batches', () => {
  const ids = GEMINI_CANDIDATE_MODELS.map((m) => m.id);
  assert.ok(ids.includes('gemini-4-argon'));
  assert.ok(ids.includes('gemini-3.8-flash'));
  assert.ok(ids.includes('gemini-helium'));

  const systemPrompt = buildGeminiTranslationSystemPrompt({
    gameTitle: 'Chronicles of Colchis',
    mode: 'cinematic',
    profile: 'Cinematic Natural Georgian',
    gameInstructions: 'Keep dialogue tense and authentic.',
    glossary: [
      {
        id: 'g1',
        projectId: 'p1',
        sourceTerm: 'Waystone',
        targetTerm: 'გზის ქვა',
        alternatives: [],
        locked: true,
        category: 'Lore',
      },
    ],
    characters: [
      {
        id: 'c1',
        projectId: 'p1',
        name: 'Kira',
        role: 'Scout',
        gender: 'female',
        personality: 'Sharp, sarcastic under pressure',
        formality: 'casual',
        speechStyle: 'Short clipped sentences',
        relationships: 'Trusts Nino',
        commonExpressions: ['Move it!'],
      },
    ],
    approvedExamples: [
      { sourceText: 'Keep your head down.', targetText: 'თავი დახარე.', speaker: 'Kira' },
    ],
  });

  assert.ok(systemPrompt.includes('Cinematic Localization'));
  assert.ok(systemPrompt.includes('Waystone'));
  assert.ok(systemPrompt.includes('გზის ქვა'));
  assert.ok(systemPrompt.includes('[LOCKED]'));
  assert.ok(systemPrompt.includes('Kira'));
  assert.ok(systemPrompt.includes('Sharp, sarcastic under pressure'));
  assert.ok(systemPrompt.includes('თავი დახარე.'));
  assert.ok(systemPrompt.includes('⟦QG_0⟧'));
  assert.ok(systemPrompt.includes('Cyrillic'));

  const entries = [
    { id: '1', sceneId: 'scene_a', filePath: 'a.locres', category: 'dialogue', sourceText: 'Line 1' },
    { id: '2', sceneId: 'scene_b', filePath: 'b.locres', category: 'dialogue', sourceText: 'Line 2' },
    { id: '3', sceneId: 'scene_a', filePath: 'a.locres', category: 'dialogue', sourceText: 'Line 3' },
    { id: '4', sceneId: 'scene_a', filePath: 'a.locres', category: 'ui', sourceText: 'Start' },
  ];
  const batches = buildContextAwareBatches(entries, 10);
  assert.equal(batches.length, 3);
  assert.deepEqual(batches[0].map((e) => e.id), ['1', '3']);
  assert.deepEqual(batches[1].map((e) => e.id), ['2']);
  assert.deepEqual(batches[2].map((e) => e.id), ['4']);

  const splitBatches = buildContextAwareBatches(
    Array.from({ length: 5 }, (_, i) => ({
      id: `s${i}`,
      sceneId: 'same',
      category: 'dialogue',
      sourceText: `Hello ${i}`,
    })),
    2,
  );
  assert.equal(splitBatches.length, 3);
  assert.deepEqual(splitBatches.map((b) => b.length), [2, 2, 1]);
});

test('geminiPrompts: parses review payload cleanly without inventing numerical scores', () => {
  const reviewPrompt = buildGeminiReviewSystemPrompt({
    gameTitle: 'Test',
    profile: 'Natural Georgian',
    glossary: [],
  });
  assert.ok(reviewPrompt.includes('WITHOUT inventing any numerical quality scores'));

  const clean = parseGeminiReviewPayload(
    JSON.stringify({
      meaningPreserved: true,
      hasIssue: false,
      warnings: [],
      suggestions: [],
      suggestedTranslation: '',
    }),
    'gemini-helium',
  );
  assert.equal(clean.hasIssue, false);
  assert.equal(clean.meaningPreserved, true);
  assert.equal(clean.suggestedTranslation, undefined);

  const issue = parseGeminiReviewPayload(
    JSON.stringify({
      meaningPreserved: true,
      hasIssue: true,
      warnings: ['სიტყვასიტყვითი თარგმანი'],
      suggestions: ['გადააკეთე უფრო ბუნებრივ ქართულად'],
      suggestedTranslation: 'ოჰ, მშვენიერია — ძველი ხიდიც ჩაინგრა!',
    }),
    'gemini-helium',
  );
  assert.equal(issue.hasIssue, true);
  assert.equal(issue.warnings.length, 1);
  assert.equal(issue.suggestedTranslation, 'ოჰ, მშვენიერია — ძველი ხიდიც ჩაინგრა!');
  assert.equal('score' in issue, false);
});

test('GeminiCredentialStore: encrypts via safeStorage, masks status, rejects short keys, and clears safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-cred-'));
  const prevEnv = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    const mockSafeStorage: SafeStorageLike = {
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(`ENC:${Buffer.from(plain, 'utf-8').toString('base64')}`, 'utf-8'),
      decryptString: (enc) => {
        const s = enc.toString('utf-8');
        if (!s.startsWith('ENC:')) throw new Error('Invalid cipher');
        return Buffer.from(s.slice(4), 'base64').toString('utf-8');
      },
    };

    const store = new GeminiCredentialStore(tmpDir, mockSafeStorage);
    assert.equal(store.getStatus().configured, false);
    assert.equal(store.getApiKey(), null);

    // Reject too-short key
    const bad = store.saveKey('short');
    assert.equal(bad.ok, false);

    // Save valid synthetic key
    const fakeKey = 'AIzaSyFakeTestKeyValue1234567890';
    const saved = store.saveKey(fakeKey);
    assert.equal(saved.ok, true);
    assert.equal(saved.status.configured, true);
    assert.equal(saved.status.source, 'windows_dpapi');
    assert.ok(saved.status.maskedHint?.includes('AIza'));
    assert.ok(saved.status.maskedHint?.includes('7890'));
    // Must NEVER expose raw key in status object
    assert.ok(!JSON.stringify(saved.status).includes(fakeKey));

    // File on disk must NOT contain plaintext key
    const diskBytes = fs.readFileSync(path.join(tmpDir, 'gemini-credential.enc'), 'utf-8');
    assert.ok(!diskBytes.includes(fakeKey));

    // Decrypted read works for backend service
    assert.equal(store.getApiKey(), fakeKey);

    // Clear removes key cleanly
    const cleared = store.clearKey();
    assert.equal(cleared.ok, true);
    assert.equal(cleared.status.configured, false);
    assert.equal(store.getApiKey(), null);
  } finally {
    if (prevEnv !== undefined) process.env.GEMINI_API_KEY = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
