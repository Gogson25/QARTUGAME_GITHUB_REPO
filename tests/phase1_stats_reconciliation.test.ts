import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QartuDatabase } from '../electron/services/database.js';
import {
  computeAuthoritativeProjectStats,
  isEntryStrictlyApproved,
  isEntryUsablyTranslated,
} from '../src/shared/projectStats.js';
import type { GameFontAsset, GameProject, TranslationEntry } from '../src/shared/types.js';

function makeProject(id: string, name: string): GameProject {
  const now = new Date().toISOString();
  return {
    id,
    name,
    executable: `${name}.exe`,
    developer: 'TestDev',
    publisher: 'TestPub',
    releaseYear: '2018',
    engine: 'UE4',
    engineVersion: '4.19',
    gameDir: 'C:\\Games\\Test',
    platform: 'steam',
    installSizeBytes: 1024,
    sourceLanguage: 'en',
    targetLanguage: 'ka',
    availableLanguages: ['en'],
    archiveFormats: ['.pak'],
    encryptionDetected: false,
    aesKeyConfigured: false,
    antiCheatDetected: false,
    status: 'extracted',
    patchInstallPath: 'C:\\Games\\Test\\Game\\Content\\Paks\\~mods',
    patchPathVerified: true,
    aiProfile: 'natural_ka',
    aiInstructions: '',
    lastModified: now,
    createdAt: now,
    stats: {
      totalStrings: 0,
      translatedStrings: 0,
      aiDraftStrings: 0,
      needsReviewStrings: 0,
      verifiedStrings: 0,
      skippedStrings: 0,
      errorStrings: 0,
      totalFonts: 0,
      replacedFonts: 0,
      totalAudio: 0,
      localizedAudio: 0,
    },
    extractionReport: {
      extractedTextAssets: 0,
      extractedFonts: 0,
      extractedAudio: 0,
      supportedNotExtracted: 0,
      partiallySupportedFormats: [],
      unsupportedFormats: [],
      encryptedArchives: [],
      requiresGameAdapter: false,
      notes: [],
    },
  };
}

function makeEntry(
  projectId: string,
  idx: number,
  overrides: Partial<TranslationEntry> = {},
): TranslationEntry {
  return {
    id: `${projectId}_e_${idx}`,
    projectId,
    sourceKey: `KEY_${idx}`,
    namespace: 'Game',
    sourceText: `Line ${idx}`,
    translatedText: '',
    sourceLang: 'en',
    targetLang: 'ka',
    status: 'untranslated',
    assetType: 'uasset',
    category: 'dialogue',
    filePath: 'MariesRoom/Content/Blueprints/Test.uasset',
    speaker: undefined,
    translationSource: 'none',
    aiGenerated: false,
    bookmarked: false,
    tags: [],
    notes: '',
    validationWarnings: [],
    history: [],
    lastModified: new Date().toISOString(),
    ...overrides,
  };
}

test('Phase 1: authoritative stats reconcile Marie\'s Room counts (473 total / 426 unique / 3 approved / 469 translated / 467 Georgian)', () => {
  const pid = 'proj_maries';
  const entries: TranslationEntry[] = [];

  // 426 unique visible sourceTexts + 47 duplicate sourceTexts on distinct UE keys = 473 total
  for (let i = 0; i < 473; i += 1) {
    const sourceText = i < 426 ? `Unique line ${i}` : `Unique line ${i - 426}`;
    if (i < 2) {
      entries.push(
        makeEntry(pid, i, {
          sourceText,
          translatedText: `დამტკიცებული ${i}`,
          status: 'verified',
        }),
      );
    } else if (i === 2) {
      entries.push(
        makeEntry(pid, i, {
          sourceText,
          translatedText: `ხელით ${i}`,
          status: 'translated',
          translationSource: 'manual',
        }),
      );
    } else if (i >= 3 && i < 467) {
      entries.push(
        makeEntry(pid, i, {
          sourceText,
          translatedText: `ქართული ტექსტი ${i}`,
          status: i % 5 === 0 ? 'needs_review' : 'ai_draft',
          aiGenerated: true,
          translationSource: 'gemini',
        }),
      );
    } else if (i === 467 || i === 468) {
      // Valid AI output for numeric / proper noun entries without Georgian script
      entries.push(
        makeEntry(pid, i, {
          sourceText,
          translatedText: `100% #${i}`,
          status: 'ai_draft',
          aiGenerated: true,
          translationSource: 'gemini',
        }),
      );
    } else {
      entries.push(
        makeEntry(pid, i, {
          sourceText,
          translatedText: '',
          status: 'untranslated',
        }),
      );
    }
  }

  const stats = computeAuthoritativeProjectStats(entries);
  assert.equal(stats.totalStrings, 473);
  assert.equal(stats.uniqueVisibleStrings, 426);
  assert.equal(stats.duplicateVisibleStrings, 47);
  assert.equal(stats.verifiedStrings + stats.manualTranslatedStrings, 3);
  assert.equal(stats.translatedStrings, 469);
  assert.equal(stats.georgianValidatedStrings, 467);
  assert.equal(stats.untranslatedStrings, 4);
  assert.equal(entries.filter(isEntryStrictlyApproved).length, 3);
  assert.equal(entries.filter(isEntryUsablyTranslated).length, 469);
});

test('Phase 1: database persists synced stats on entry/font writes and self-heals legacy zero-stats rows on load', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu_phase1_db_'));
  const db = new QartuDatabase(tmpDir);
  await db.init();

  const projA = makeProject('proj_a', 'Maries Room');
  const projB = makeProject('proj_b', 'Other Game');
  db.saveProject(projA);
  db.saveProject(projB);

  const aEntries = [
    makeEntry('proj_a', 1, { translatedText: 'გამარჯობა', status: 'ai_draft', aiGenerated: true }),
    makeEntry('proj_a', 2, { translatedText: 'პარამეტრები', status: 'verified' }),
    makeEntry('proj_a', 3, { translatedText: '', status: 'untranslated' }),
  ];
  const bEntries = [
    makeEntry('proj_b', 1, { translatedText: 'დაწყება', status: 'translated' }),
  ];

  db.saveEntries('proj_a', aEntries);
  db.saveEntries('proj_b', bEntries);

  const fontA: GameFontAsset = {
    id: 'font_a_1',
    projectId: 'proj_a',
    name: 'Roboto',
    internalPath: 'MariesRoom/Content/Fonts/Roboto.ufont',
    format: 'ufont',
    sizeBytes: 1024,
    usedInGame: true,
    hasGeorgianGlyphs: false,
    georgianCoveragePct: 0,
    missingCharsSample: [],
    replacementFontId: 'user_font_1',
    status: 'assigned',
  };
  db.saveFonts('proj_a', [fontA]);

  // Verify stats immediately persisted without calling saveProject again
  let loaded = db.getProjects();
  const loadedA = loaded.find((p) => p.id === 'proj_a')!;
  const loadedB = loaded.find((p) => p.id === 'proj_b')!;
  assert.equal(loadedA.stats.totalStrings, 3);
  assert.equal(loadedA.stats.translatedStrings, 2);
  assert.equal(loadedA.stats.aiDraftStrings, 1);
  assert.equal(loadedA.stats.verifiedStrings, 1);
  assert.equal(loadedA.stats.untranslatedStrings, 1);
  assert.equal(loadedA.stats.totalFonts, 1);
  assert.equal(loadedA.stats.replacedFonts, 1);
  assert.equal(loadedB.stats.totalStrings, 1);
  assert.equal(loadedB.stats.translatedStrings, 1);

  // Upsert entry updates proj_a without clobbering proj_b
  db.upsertEntry(
    'proj_a',
    makeEntry('proj_a', 3, { translatedText: 'გაგრძელება', status: 'needs_review', translationSource: 'tm' }),
  );
  loaded = db.getProjects();
  assert.equal(loaded.find((p) => p.id === 'proj_a')!.stats.translatedStrings, 3);
  assert.equal(loaded.find((p) => p.id === 'proj_b')!.stats.translatedStrings, 1);

  // Simulate legacy v1.0.18 project with all-zero stats persisted in store -> getProjects() hydrates cleanly
  const staleProjA: GameProject = {
    ...loadedA,
    stats: {
      totalStrings: 0,
      translatedStrings: 0,
      aiDraftStrings: 0,
      needsReviewStrings: 0,
      verifiedStrings: 0,
      skippedStrings: 0,
      errorStrings: 0,
      totalFonts: 0,
      replacedFonts: 0,
      totalAudio: 0,
      localizedAudio: 0,
    },
  };
  db.saveProject(staleProjA);
  const healedA = db.getProjects().find((p) => p.id === 'proj_a')!;
  assert.equal(healedA.stats.totalStrings, 3);
  assert.equal(healedA.stats.translatedStrings, 3);
  assert.equal(healedA.stats.totalFonts, 1);
  assert.equal(healedA.stats.replacedFonts, 1);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
