import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  parseIniLocalizationDetailed,
  parseJsonLocalizationDetailed,
} from '../src/shared/parsers/textFormats.ts';
import { shouldIncludeEntryInPrimaryQueue } from '../src/shared/parsers/locEntryValidator.ts';
import { selectArchiveLocalizationTargetsDetailed } from '../electron/services/autoExtractPipeline.ts';
import { inspectFontBinary } from '../src/shared/parsers/fontInspector.ts';
import {
  buildTmIndex,
  findTranslationMemoryMatches,
  validateTranslationEntry,
} from '../src/shared/georgianQuality.ts';
import {
  cancelGeminiJob,
  classifyGeminiError,
  clearGeminiModelCooldowns,
  getGeminiLastHealthyModel,
  isGeminiModelInCooldown,
  registerGeminiChildJob,
  shouldFallbackOnError,
  translateBatchWithAutoFallback,
} from '../electron/services/geminiService.ts';
import {
  buildContextAwareBatches,
  buildEntryDedupKey,
  buildGeminiBatchUserPrompt,
  DEFAULT_GEMINI_FALLBACK_ORDER,
  isOpaqueHashKey,
} from '../src/shared/geminiPrompts.ts';
import { QartuDatabase } from '../electron/services/database.ts';
import { compareGameUpdate } from '../electron/services/gameUpdateService.ts';
import {
  applyTmBeforeGeminiBatch,
  buildTmEngineIndex,
  computeTmAnalytics,
  DEFAULT_TM_SETTINGS,
  mergeOrUpsertTmRecord,
  normalizeTmRecord,
  previewTmImport,
  queryTranslationMemory,
} from '../src/shared/tmEngine.ts';
import type {
  ArchiveEntry,
  GameProject,
  TranslationEntry,
  TranslationMemoryEntry,
} from '../src/shared/types.ts';

function makeMinimalEntry(overrides: Partial<TranslationEntry> = {}): TranslationEntry {
  return {
    id: 'e1',
    projectId: 'p1',
    sourceKey: 'KEY_1',
    namespace: 'UI',
    sourceText: 'Start Game',
    translatedText: '',
    sourceLang: 'en',
    targetLang: 'ka',
    filePath: 'Content/Localization/Game/en/Game.locres',
    assetType: 'locres',
    category: 'ui',
    status: 'untranslated',
    translationSource: 'manual',
    aiGenerated: false,
    bookmarked: false,
    tags: [],
    notes: '',
    validationWarnings: [],
    lastModified: '2026-12-23T00:00:00.000Z',
    ...overrides,
  };
}

function makeProject(id: string): GameProject {
  const now = '2026-12-23T00:00:00.000Z';
  return {
    id,
    name: 'Master Upgrade Test Game',
    executable: 'Game.exe',
    developer: 'Dev',
    publisher: 'Pub',
    releaseYear: '2026',
    engine: 'UE5',
    engineVersion: '5.4',
    gameDir: '',
    platform: 'steam',
    installSizeBytes: 0,
    sourceLanguage: 'en',
    targetLanguage: 'ka',
    availableLanguages: ['en'],
    archiveFormats: ['.pak'],
    encryptionDetected: false,
    aesKeyConfigured: false,
    antiCheatDetected: false,
    status: 'extracted',
    patchInstallPath: '',
    patchPathVerified: false,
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

/**
 * Builds a minimal valid SFNT TrueType binary with `name`, `maxp`, and Format 12 `cmap`
 * so we can deterministically test Format 12 startGlyph === 0 handling, Georgian coverage,
 * punctuation, and ASCII digits without external font fixtures.
 */
function buildSyntheticFormat12Ttf(groups: Array<{ startChar: number; endChar: number; startGlyph: number }>): Uint8Array {
  const cmapHeaderSize = 4 + 8; // version + numTables + 1 encoding record
  const format12Size = 16 + groups.length * 12;
  const cmapLen = cmapHeaderSize + format12Size;
  const maxpLen = 6;
  const nameLen = 6;

  const numTables = 3;
  const headerSize = 12 + numTables * 16;
  const cmapOffset = headerSize;
  const maxpOffset = cmapOffset + cmapLen;
  const nameOffset = maxpOffset + maxpLen;
  const totalLen = nameOffset + nameLen;

  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);

  // SFNT tag 0x00010000 (TTF)
  view.setUint32(0, 0x00010000, false);
  view.setUint16(4, numTables, false);

  const writeTableRec = (idx: number, tag: string, offset: number, length: number) => {
    const base = 12 + idx * 16;
    for (let i = 0; i < 4; i += 1) buf[base + i] = tag.charCodeAt(i);
    view.setUint32(base + 8, offset, false);
    view.setUint32(base + 12, length, false);
  };
  writeTableRec(0, 'cmap', cmapOffset, cmapLen);
  writeTableRec(1, 'maxp', maxpOffset, maxpLen);
  writeTableRec(2, 'name', nameOffset, nameLen);

  // cmap header
  view.setUint16(cmapOffset, 0, false);
  view.setUint16(cmapOffset + 2, 1, false);
  view.setUint16(cmapOffset + 4, 3, false); // platform Windows
  view.setUint16(cmapOffset + 6, 10, false); // encoding Unicode full repertoire
  view.setUint32(cmapOffset + 8, cmapHeaderSize, false);

  // Format 12 subtable
  const f12 = cmapOffset + cmapHeaderSize;
  view.setUint16(f12, 12, false);
  view.setUint32(f12 + 4, format12Size, false);
  view.setUint32(f12 + 12, groups.length, false);
  groups.forEach((g, idx) => {
    const rec = f12 + 16 + idx * 12;
    view.setUint32(rec, g.startChar, false);
    view.setUint32(rec + 4, g.endChar, false);
    view.setUint32(rec + 8, g.startGlyph, false);
  });

  // maxp
  view.setUint32(maxpOffset, 0x00010000, false);
  view.setUint16(maxpOffset + 4, 250, false);

  // empty name table
  view.setUint16(nameOffset, 0, false);
  view.setUint16(nameOffset + 2, 0, false);
  view.setUint16(nameOffset + 4, 6, false);

  return buf;
}

test('semantic JSON & INI filtering excludes config/technical keys and keeps dialogue', () => {
  const jsonText = JSON.stringify({
    guid: '550e8400-e29b-41d4-a716-446655440000',
    assetPath: '/Game/UI/MainMenu.uasset',
    steamAppId: '12345',
    enabled: true,
    ui_title: 'New Game',
    dialogue_01: 'Welcome back to the valley, traveler.',
  });
  const jsonRes = parseJsonLocalizationDetailed(jsonText);
  assert.equal(jsonRes.records.length, 2);
  assert.ok(jsonRes.excludedCount >= 4);
  assert.deepEqual(
    jsonRes.records.map((e) => e.key).sort(),
    ['dialogue_01', 'ui_title'],
  );

  const iniText = [
    '[/Script/Engine.RendererSettings]',
    'r.DefaultFeature.Bloom=True',
    '[SystemSettings]',
    'QualityLevel=3',
    '[Dialogue.Intro]',
    'Greeting=Hold fast, the storm is coming!',
    'AssetRef=/Game/Audio/Storm.wav',
  ].join('\n');
  const iniRes = parseIniLocalizationDetailed(iniText);
  assert.equal(iniRes.records.length, 1);
  assert.equal(iniRes.records[0].sourceText, 'Hold fast, the storm is coming!');
  assert.ok(iniRes.excludedCount >= 3);
});

test('strict culture filtering blocks non-matching cultures and raw diagnostic candidates', () => {
  const matching = makeMinimalEntry({
    filePath: 'Content/Localization/Game/en/Game.locres',
    sourceCulture: 'en',
    assetType: 'locres',
  });
  const secondaryFrench = makeMinimalEntry({
    filePath: 'Content/Localization/Game/fr/Game.json',
    sourceCulture: 'fr',
    assetType: 'json',
  });
  const engineBuiltin = makeMinimalEntry({
    filePath: 'Engine/Content/Localization/Engine/en/Engine.locres',
    sourceCulture: 'en',
    assetType: 'locres',
  });
  const rawCandidate = makeMinimalEntry({
    filePath: 'Content/UI/Menu.uasset',
    sourceCulture: 'en',
    assetType: 'uasset',
    tags: ['unstructured_candidate'],
  });

  assert.equal(shouldIncludeEntryInPrimaryQueue(matching, 'en', 'localization_only').include, true);
  assert.equal(shouldIncludeEntryInPrimaryQueue(secondaryFrench, 'en', 'localization_only').include, false);
  assert.equal(shouldIncludeEntryInPrimaryQueue(engineBuiltin, 'en', 'localization_only').include, false);
  assert.equal(shouldIncludeEntryInPrimaryQueue(rawCandidate, 'en', 'localization_only').include, false);
});

test('archive target selector reports skipped targets instead of silently truncating', () => {
  const entries: ArchiveEntry[] = Array.from({ length: 5 }, (_, i) => ({
    path: `MyGame/Content/Localization/Game/en/Part${i}.locres`,
    name: `Part${i}.locres`,
    directory: 'MyGame/Content/Localization/Game/en',
    extension: '.locres',
    resourceType: 'LOCALIZATION_RESOURCE',
  }));
  const detailed = selectArchiveLocalizationTargetsDetailed(entries, 3);
  assert.equal(detailed.totalMatched, 5);
  assert.equal(detailed.selected.length, 3);
  assert.equal(detailed.skipped.length, 2);
});

test('fontInspector handles Format 12 startGlyph=0, Georgian ranges, punctuation, digits, and real byte size', () => {
  const ttf = buildSyntheticFormat12Ttf([
    // startGlyph === 0 means 0x10d0 (ა) maps to .notdef and MUST NOT be counted as supported
    { startChar: 0x10d0, endChar: 0x10f0, startGlyph: 0 },
    // Remaining Mkhedruli chars mapped cleanly
    { startChar: 0x10f1, endChar: 0x10ff, startGlyph: 40 },
    // Digits 0-9
    { startChar: 0x0030, endChar: 0x0039, startGlyph: 10 },
    // Georgian punctuation: „ (201E), “ (201C), – (2013), — (2014), … (2026)
    { startChar: 0x2013, endChar: 0x2014, startGlyph: 60 },
    { startChar: 0x201c, endChar: 0x201e, startGlyph: 65 },
    { startChar: 0x2026, endChar: 0x2026, startGlyph: 70 },
  ]);

  const res = inspectFontBinary(ttf);
  assert.equal(res.valid, true);
  assert.equal(res.mkhedruliComplete, false);
  const basic = res.ranges.find((r) => r.id === 'basic');
  assert.ok(basic?.missingChars.includes('ა'));
  assert.equal(res.digitsComplete, true);
  assert.equal(res.punctuationComplete, true);
  assert.equal(res.fileSizeBytes, ttf.byteLength);
});

test('georgianQuality: indexed TM matching finds exact/fuzzy hits and detects broken_markup', () => {
  const tmEntries: TranslationMemoryEntry[] = Array.from({ length: 60 }, (_, i) => ({
    id: `tm_${i}`,
    sourceText: i === 42 ? 'Open the ancient gate now.' : `Unrelated dialog line number ${i} with unique tokens ${i * 7}.`,
    targetText: i === 42 ? 'ახლავე გააღე უძველესი კარიბჭე.' : `სხვა ტექსტი ${i}`,
    sourceLang: 'en',
    targetLang: 'ka',
    projectName: 'Test',
    contextCategory: 'dialogue',
    approved: true,
    updatedAt: '2026-12-23T00:00:00.000Z',
  }));
  const index = buildTmIndex(tmEntries);
  const exact = findTranslationMemoryMatches('Open the ancient gate now.', tmEntries, 3, 50, index);
  assert.equal(exact[0]?.exact, true);
  assert.equal(exact[0]?.similarityPct, 100);

  const fuzzy = findTranslationMemoryMatches('Open the ancient gate right now.', tmEntries, 3, 50, index);
  assert.ok(fuzzy.length >= 1);
  assert.equal(fuzzy[0]?.entry.id, 'tm_42');

  const markupIssues = validateTranslationEntry({
    sourceText: 'Click <color=gold>Play</> to begin {Name}',
    translatedText: 'დააჭირე <color=gold>თამაშს დასაწყებად {Name',
    status: 'ai_draft',
  });
  assert.ok(markupIssues.some((w) => w.code === 'broken_markup'));
});

test('geminiService: classifies daily quota and invalid JSON errors and tracks parent/child cancellation', () => {
  assert.equal(classifyGeminiError(new Error('429 RequestsPerDay limit exceeded')).errorKind, 'daily_quota_exhausted');
  assert.equal(classifyGeminiError(new Error('Unexpected token < in JSON at position 0')).errorKind, 'invalid_json_response');
  assert.equal(shouldFallbackOnError('daily_quota_exhausted'), true);
  assert.equal(shouldFallbackOnError('invalid_json_response'), true);
  assert.equal(shouldFallbackOnError('project_quota_exhausted'), false);

  // Registering children without active abort controllers still cleans up safely without throwing
  registerGeminiChildJob('parent_test_1', 'child_a');
  registerGeminiChildJob('parent_test_1', 'child_b');
  assert.equal(cancelGeminiJob('parent_test_1'), false);
});

test('QartuDatabase v5: exposes driver info, paginated search, entry counts, usage history, KB, fingerprints, and backups', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-db-v5-'));
  let db: QartuDatabase | null = null;
  try {
    db = new QartuDatabase(tmpDir);
    await db.init();
    const project = makeProject('p_v5');
    db.saveProject(project);

    const e1 = makeMinimalEntry({ id: 'e1', projectId: project.id, sourceKey: 'K1', sourceText: 'Same text', status: 'verified', translatedText: 'პირველი' });
    const e2 = makeMinimalEntry({ id: 'e2', projectId: project.id, sourceKey: 'K2', sourceText: 'Same text', status: 'untranslated' });
    const e3 = makeMinimalEntry({ id: 'e3', projectId: project.id, sourceKey: 'K3', namespace: 'Menu', sourceText: 'Exit Game', status: 'translated', translatedText: 'გასვლა' });
    db.saveEntries(project.id, [e1, e2, e3]);

    // Preserve distinct keys with identical source text
    assert.equal(db.getEntries(project.id).length, 3);

    const counts = db.getEntryCounts(project.id);
    assert.equal(counts.total, 3);
    assert.equal(counts.verified, 1);
    assert.equal(counts.translated, 1);
    assert.equal(counts.untranslated, 1);

    const page = db.getEntriesPage(project.id, { offset: 0, limit: 2, search: 'same' });
    assert.equal(page.total, 2);
    assert.equal(page.entries.length, 2);

    db.saveUsageRecord({
      id: 'u1',
      projectId: project.id,
      model: 'gemini-helium',
      inputTokens: 120,
      outputTokens: 90,
      cachedTokens: 0,
      entriesTranslated: 3,
      durationMs: 420,
      retries: 0,
      fallbackUsed: false,
      measured: true,
      timestamp: '2026-12-23T00:00:00.000Z',
    });
    assert.equal(db.getUsageHistory(project.id).length, 1);

    // Seeded Unreal Engine knowledge base entries exist
    const kbInitial = db.getKnowledgeBase();
    assert.ok(kbInitial.length >= 3);
    db.saveKnowledgeBaseEntry({
      id: 'kb_custom',
      category: 'troubleshooting',
      title: 'Test Note',
      content: 'Custom UE5 note',
      tags: ['test'],
      updatedAt: '2026-12-23T00:00:00.000Z',
    });
    assert.ok(db.getKnowledgeBase().some((k) => k.id === 'kb_custom'));
    db.deleteKnowledgeBaseEntry('kb_custom');
    assert.equal(db.getKnowledgeBase().some((k) => k.id === 'kb_custom'), false);

    db.saveResourceFingerprints(project.id, [
      {
        archivePath: 'Game/Content/Paks/pakchunk0.pak',
        internalPath: 'Game/Content/Localization/Game/en/Game.locres',
        sizeBytes: 512,
        sha256: 'abc123',
        entryCount: 10,
        detectedLanguage: 'en',
        capturedAt: '2026-12-23T00:00:00.000Z',
      },
    ]);
    assert.equal(db.getResourceFingerprints(project.id)[0]?.sha256, 'abc123');

    const info = db.getInfo();
    assert.equal(info.schemaVersion, 8);
    assert.equal(info.projectCount, 1);
    assert.equal(info.entryCount, 3);
    assert.ok(info.driver === 'sqlite' || info.driver === 'json-atomic');

    const backupPath = db.createDatabaseBackup();
    assert.ok(backupPath && fs.existsSync(backupPath));
  } finally {
    db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('gameUpdateService: preserves approved Georgian translations and flags changed/added/removed resources', () => {
  const oldEntries: TranslationEntry[] = [
    makeMinimalEntry({ sourceKey: 'K_SAME', namespace: 'UI', sourceText: 'Play', translatedText: 'თამაში', status: 'verified' }),
    makeMinimalEntry({ sourceKey: 'K_CHG', namespace: 'UI', sourceText: 'Old line', translatedText: 'ძველი ხაზი', status: 'verified' }),
    makeMinimalEntry({ sourceKey: 'K_REM', namespace: 'UI', sourceText: 'Removed line', translatedText: 'წაშლილი', status: 'translated' }),
  ];
  const newEntries: TranslationEntry[] = [
    makeMinimalEntry({ sourceKey: 'K_SAME', namespace: 'UI', sourceText: 'Play' }),
    makeMinimalEntry({ sourceKey: 'K_CHG', namespace: 'UI', sourceText: 'Updated line' }),
    makeMinimalEntry({ sourceKey: 'K_NEW', namespace: 'UI', sourceText: 'Brand new line' }),
  ];
  const diff = compareGameUpdate({
    projectId: 'p1',
    oldEntries,
    newEntries,
    oldFingerprints: [
      { archivePath: 'p.pak', internalPath: 'a.locres', sizeBytes: 100, sha256: 'h1', entryCount: 2, detectedLanguage: 'en', capturedAt: '2026-12-23T00:00:00.000Z' },
      { archivePath: 'p.pak', internalPath: 'old.locres', sizeBytes: 50, sha256: 'h2', entryCount: 1, detectedLanguage: 'en', capturedAt: '2026-12-23T00:00:00.000Z' },
    ],
    newFingerprints: [
      { archivePath: 'p.pak', internalPath: 'a.locres', sizeBytes: 110, sha256: 'h1_new', entryCount: 2, detectedLanguage: 'en', capturedAt: '2026-12-23T00:00:00.000Z' },
      { archivePath: 'p.pak', internalPath: 'new.locres', sizeBytes: 60, sha256: 'h3', entryCount: 1, detectedLanguage: 'en', capturedAt: '2026-12-23T00:00:00.000Z' },
    ],
  });

  assert.equal(diff.unchangedCount, 1);
  assert.equal(diff.changedEntries.length, 1);
  assert.equal(diff.newEntries.length, 1);
  assert.equal(diff.removedEntries.length, 1);
  assert.equal(diff.preservedApprovedCount, 2);
  assert.deepEqual(diff.changedResources, ['a.locres']);
  assert.deepEqual(diff.addedResources, ['new.locres']);
  assert.deepEqual(diff.removedResources, ['old.locres']);
});

test('Gemini speed optimizations: compact prompt, dedup key, batch packing, and model cooldown circuit-breaker', async () => {
  // 1. Compact prompt omits redundant adjacent previousLine/nextLine while preserving unique context
  const prompt = buildGeminiBatchUserPrompt([
    { id: '0', sourceKey: 'K0', category: 'dialogue', sourceText: 'Run!', maskedText: 'Run!', nextLine: 'Wait!' },
    { id: '1', sourceKey: 'K1', category: 'dialogue', sourceText: 'Wait!', maskedText: 'Wait!', previousLine: 'Run!' },
    { id: '2', sourceKey: 'K2', category: 'dialogue', sourceText: 'Hide!', maskedText: 'Hide!', previousLine: 'External line' },
  ]);
  assert.ok(!prompt.includes('\n  "id"'), 'Prompt should use compact JSON without pretty indentation');
  assert.ok(!prompt.includes('"next":"Wait!"'), 'Should omit nextLine identical to adjacent entry');
  assert.ok(!prompt.includes('"prev":"Run!"'), 'Should omit previousLine identical to adjacent entry');
  assert.ok(prompt.includes('"prev":"External line"'), 'Should keep previousLine not present as adjacent entry');

  // 2. Dedup key merges exact duplicates and separates differing context/speaker
  const kA = buildEntryDedupKey({ sourceText: 'Save', category: 'ui' });
  const kB = buildEntryDedupKey({ sourceText: 'Save', category: 'ui' });
  const kC = buildEntryDedupKey({ sourceText: 'Save', category: 'dialogue', speaker: 'Kira' });
  assert.equal(kA, kB);
  assert.notEqual(kA, kC);

  // 3. Batch packing fits 48 short UI strings into a single batch
  const uiItems = Array.from({ length: 48 }, (_, i) => ({
    id: `ui_${i}`,
    filePath: 'UI.locres',
    category: 'ui',
    sourceText: `Button ${i}`,
  }));
  const packed = buildContextAwareBatches(uiItems, 48);
  assert.equal(packed.length, 1);
  assert.equal(packed[0].length, 48);

  // 4. Cooldown circuit-breaker immediately routes around rate-limited model on next call
  clearGeminiModelCooldowns();
  try {
    const firstVisits: string[] = [];
    const r1 = await translateBatchWithAutoFallback(
      { model: 'gemini-4-argon', fallbackModels: ['gemini-3.8-flash'], useCooldown: true },
      async (m) => {
        firstVisits.push(m);
        if (m === 'gemini-4-argon') {
          return {
            ok: false,
            model: m,
            results: [],
            rateLimitType: 'model_quota_or_rate_limit',
            error: '429 rate limit',
          };
        }
        return { ok: true, model: m, results: [] };
      },
    );
    assert.equal(r1.ok, true);
    assert.deepEqual(firstVisits, ['gemini-4-argon', 'gemini-3.8-flash']);
    assert.equal(isGeminiModelInCooldown('gemini-4-argon'), true);

    const secondVisits: string[] = [];
    const r2 = await translateBatchWithAutoFallback(
      { model: 'gemini-4-argon', fallbackModels: ['gemini-3.8-flash'], useCooldown: true },
      async (m) => {
        secondVisits.push(m);
        return { ok: true, model: m, results: [] };
      },
    );
    assert.equal(r2.ok, true);
    assert.equal(r2.fallbackUsed, true);
    assert.deepEqual(secondVisits, ['gemini-3.8-flash']);
  } finally {
    clearGeminiModelCooldowns();
  }
});

test('isOpaqueHashKey, default fallback ordering, and sticky healthy-model routing', async () => {
  // Opaque hex hashes and GUIDs are hidden from UI; human keys remain visible
  assert.equal(isOpaqueHashKey('0EA96C7343462B570C15AEB1BB23F352'), true);
  assert.equal(isOpaqueHashKey('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isOpaqueHashKey('Menu_Start'), false);
  assert.equal(isOpaqueHashKey('Dialogue_Intro_01'), false);
  assert.equal(isOpaqueHashKey(''), false);

  // Default fallback chain starts with healthy fast model and excludes 404-prone gemini-4-argon
  assert.equal(DEFAULT_GEMINI_FALLBACK_ORDER[0]?.id, 'gemini-3.5-flash-lite');
  assert.equal(
    DEFAULT_GEMINI_FALLBACK_ORDER.some((m) => m.id === 'gemini-4-argon'),
    false,
  );

  // Permanently failed model (404) is skipped on subsequent batches, and sticky healthy model runs first
  clearGeminiModelCooldowns();
  try {
    const hop1: string[] = [];
    const r1 = await translateBatchWithAutoFallback(
      { model: 'gemini-4-argon', fallbackModels: ['gemini-3.8-flash', 'gemini-2.5-flash'], useCooldown: true },
      async (m) => {
        hop1.push(m);
        if (m === 'gemini-4-argon') {
          return { ok: false, model: m, results: [], rateLimitType: 'model_not_found', error: '404' };
        }
        if (m === 'gemini-3.8-flash') {
          return { ok: false, model: m, results: [], rateLimitType: 'daily_quota_exhausted', error: 'daily' };
        }
        return { ok: true, model: m, results: [], usage: { durationMs: 900 } };
      },
    );
    assert.equal(r1.ok, true);
    assert.equal(r1.model, 'gemini-2.5-flash');
    assert.deepEqual(hop1, ['gemini-4-argon', 'gemini-3.8-flash', 'gemini-2.5-flash']);
    assert.equal(getGeminiLastHealthyModel(), 'gemini-2.5-flash');

    const hop2: string[] = [];
    const r2 = await translateBatchWithAutoFallback(
      { model: 'gemini-4-argon', fallbackModels: ['gemini-3.8-flash', 'gemini-2.5-flash'], useCooldown: true },
      async (m) => {
        hop2.push(m);
        return { ok: true, model: m, results: [], usage: { durationMs: 850 } };
      },
    );
    assert.equal(r2.ok, true);
    assert.equal(r2.model, 'gemini-2.5-flash');
    assert.deepEqual(hop2, ['gemini-2.5-flash']);
  } finally {
    clearGeminiModelCooldowns();
  }
});

test('tmEngine: exact, placeholder-safe normalized, fuzzy, and context-aware matching', () => {
  const baseTm: TranslationMemoryEntry[] = [
    normalizeTmRecord({
      id: 'tm_exact_ui',
      sourceText: 'Start Game',
      targetText: 'თამაშის დაწყება',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'p1',
      projectName: 'Alpha',
      contextCategory: 'ui',
      scope: 'project',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    }),
    normalizeTmRecord({
      id: 'tm_ph',
      sourceText: 'Welcome back, {Name}!',
      targetText: 'კეთილი იყოს დაბრუნება, {Name}!',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'p1',
      projectName: 'Alpha',
      contextCategory: 'dialogue',
      speaker: 'Aria',
      scope: 'global',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    }),
    normalizeTmRecord({
      id: 'tm_ctx_ui',
      sourceText: 'Run',
      targetText: 'გაშვება',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'p2',
      projectName: 'Beta',
      contextCategory: 'ui',
      scope: 'global',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    }),
    normalizeTmRecord({
      id: 'tm_ctx_dlg',
      sourceText: 'Run',
      targetText: 'გაიქეცი!',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'p2',
      projectName: 'Beta',
      contextCategory: 'dialogue',
      speaker: 'Aria',
      scope: 'global',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    }),
  ];
  const idx = buildTmEngineIndex(baseTm, DEFAULT_TM_SETTINGS);

  // Exact match
  const exact = queryTranslationMemory(
    { sourceText: 'Start Game', projectId: 'p1', category: 'ui' },
    baseTm,
    { settings: DEFAULT_TM_SETTINGS, index: idx },
  );
  assert.equal(exact[0]?.entry.id, 'tm_exact_ui');
  assert.equal(exact[0]?.exact, true);
  assert.equal(exact[0]?.similarityPct, 100);

  // Normalized match with matching placeholder succeeds
  const normOk = queryTranslationMemory(
    { sourceText: '  welcome back, {Name}!  ', projectId: 'p1', category: 'dialogue', speaker: 'Aria' },
    baseTm,
    { settings: DEFAULT_TM_SETTINGS, index: idx },
  );
  assert.equal(normOk[0]?.entry.id, 'tm_ph');
  assert.ok(normOk[0]?.matchType === 'normalized' || normOk[0]?.matchType === 'contextual');

  // Mismatched placeholder MUST NOT return normalized/exact reuse
  const normBad = queryTranslationMemory(
    { sourceText: 'Welcome back, {PlayerId}!', projectId: 'p1', category: 'dialogue', speaker: 'Aria' },
    baseTm,
    { settings: DEFAULT_TM_SETTINGS, index: idx },
  );
  assert.equal(normBad[0]?.exact ?? false, false);
  assert.equal(normBad[0]?.placeholderCompatible ?? false, false);

  // Context-aware ranking: dialogue speaker prefers dialogue record over UI record
  const dlgRank = queryTranslationMemory(
    { sourceText: 'Run', projectId: 'p1', category: 'dialogue', speaker: 'Aria' },
    baseTm,
    { settings: DEFAULT_TM_SETTINGS, index: idx },
  );
  assert.equal(dlgRank[0]?.entry.id, 'tm_ctx_dlg');
});

test('tmEngine: merge protects approved records, keeps version history, and prevents cross-speaker merge', () => {
  const existing: TranslationMemoryEntry[] = [
    normalizeTmRecord({
      id: 'tm_1',
      sourceText: 'Leave now.',
      targetText: 'ახლავე წადი.',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'p1',
      projectName: 'Alpha',
      contextCategory: 'dialogue',
      speaker: 'Guard',
      scope: 'project',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    }),
  ];

  // Protected approved record refuses overwrite when allowOverwriteApproved is false
  const blocked = mergeOrUpsertTmRecord(
    existing,
    normalizeTmRecord({ ...existing[0], targetText: 'სხვა ვარიანტი.' }),
    { allowOverwriteApproved: false },
  );
  assert.equal(blocked.record.targetText, 'ახლავე წადი.');

  // Explicit edit updates record and appends version history
  const edited = mergeOrUpsertTmRecord(
    existing,
    normalizeTmRecord({ ...existing[0], targetText: 'დაუყოვნებლივ დატოვე!' }),
    { allowOverwriteApproved: true, changeSource: 'manual', reason: 'Tone polish' },
  );
  assert.equal(edited.merged, true);
  assert.equal(edited.record.targetText, 'დაუყოვნებლივ დატოვე!');
  assert.equal(edited.record.versionHistory?.length, 1);
  assert.equal(edited.record.versionHistory?.[0]?.previousText, 'ახლავე წადი.');

  // Different speaker MUST NOT merge
  const diffSpeaker = mergeOrUpsertTmRecord(
    edited.list,
    normalizeTmRecord({ ...existing[0], id: 'tm_2', speaker: 'King', targetText: 'განეშორე!' }),
    { allowOverwriteApproved: true },
  );
  assert.equal(diffSpeaker.merged, false);
  assert.equal(diffSpeaker.list.length, 2);
});

test('tmEngine: applyTmBeforeGeminiBatch defaults auto-apply off, excludes reused matches when enabled, and reports honest savings', () => {
  assert.equal(DEFAULT_TM_SETTINGS.autoApplyExactApproved, false);
  assert.equal(DEFAULT_TM_SETTINGS.autoApplyNormalizedApproved, false);

  const tm: TranslationMemoryEntry[] = [
    normalizeTmRecord({
      id: 'tm_play',
      sourceText: 'Play',
      targetText: 'თამაში',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'p1',
      projectName: 'Alpha',
      contextCategory: 'ui',
      scope: 'project',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    }),
  ];
  const entries: TranslationEntry[] = [
    makeMinimalEntry({ id: 'e1', sourceText: 'Play', category: 'ui' }),
    makeMinimalEntry({ id: 'e2', sourceText: 'New Quest Available', category: 'ui' }),
  ];

  // Auto-apply off (default): nothing excluded
  const offPlan = applyTmBeforeGeminiBatch({
    entries,
    tmEntries: tm,
    settings: DEFAULT_TM_SETTINGS,
    projectId: 'p1',
  });
  assert.equal(offPlan.autoApplied.length, 0);
  assert.equal(offPlan.toTranslate.length, 2);
  assert.equal(offPlan.estimatedTokensSaved, null);

  // Auto-apply on with NO usageHistory: excludes e1, token savings stays null (no fabrication!)
  const onNoHistory = applyTmBeforeGeminiBatch({
    entries,
    tmEntries: tm,
    settings: { ...DEFAULT_TM_SETTINGS, autoApplyExactApproved: true },
    projectId: 'p1',
    usageHistory: [],
  });
  assert.equal(onNoHistory.autoApplied.length, 1);
  assert.equal(onNoHistory.autoApplied[0]?.entryId, 'e1');
  assert.equal(onNoHistory.toTranslate.length, 1);
  assert.equal(onNoHistory.toTranslate[0]?.id, 'e2');
  assert.equal(onNoHistory.estimatedTokensSaved, null);

  // Auto-apply on WITH measured usageHistory: computes real token savings
  const onWithHistory = applyTmBeforeGeminiBatch({
    entries,
    tmEntries: tm,
    settings: { ...DEFAULT_TM_SETTINGS, autoApplyExactApproved: true },
    projectId: 'p1',
    usageHistory: [
      {
        id: 'u1',
        projectId: 'p1',
        model: 'gemini-3.5-flash-lite',
        inputTokens: 400,
        outputTokens: 200,
        cachedTokens: 0,
        entriesTranslated: 10,
        durationMs: 1000,
        retries: 0,
        fallbackUsed: false,
        measured: true,
        timestamp: '2026-12-23T00:00:00.000Z',
      },
    ],
  });
  assert.equal(onWithHistory.estimatedTokensSaved, 60);

  const analytics = computeTmAnalytics(tm, onWithHistory.usageEvents, []);
  assert.equal(analytics.totalRecords, 1);
  assert.equal(analytics.approvedRecords, 1);
  assert.equal(analytics.estimatedTokensSaved, 60);
});

test('tmEngine: previewTmImport classifies new, duplicate, conflict, and invalid rows', () => {
  const existing: TranslationMemoryEntry[] = [
    normalizeTmRecord({
      id: 'tm_exist',
      sourceText: 'Continue',
      targetText: 'გაგრძელება',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'p1',
      projectName: 'Alpha',
      contextCategory: 'ui',
      scope: 'project',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    }),
  ];

  const jsonPayload = JSON.stringify([
    { sourceText: 'Continue', targetText: 'გაგრძელება', contextCategory: 'ui', scope: 'project', projectId: 'p1' },
    { sourceText: 'Continue', targetText: 'განაგრძე', contextCategory: 'ui', scope: 'project', projectId: 'p1' },
    { sourceText: 'Quit', targetText: 'გასვლა', contextCategory: 'ui', scope: 'global' },
    { sourceText: '', targetText: 'bad' },
  ]);

  const preview = previewTmImport(jsonPayload, 'tm_import.json', existing, { projectId: 'p1', projectName: 'Alpha' });
  assert.equal(preview.duplicates.length, 1);
  assert.equal(preview.conflicts.length, 1);
  assert.equal(preview.newRecords.length, 1);
  assert.equal(preview.invalid.length, 1);
});

test('QartuDatabase v6: TM pagination, upsert, delete, and usage events persist', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartugame-tm-v6-'));
  let db: QartuDatabase | null = null;
  try {
    db = new QartuDatabase(tmpDir);
    const rec = normalizeTmRecord({
      id: 'tm_db_1',
      sourceText: 'Options',
      targetText: 'პარამეტრები',
      sourceLang: 'en',
      targetLang: 'ka',
      projectId: 'proj_tm',
      projectName: 'TM Game',
      contextCategory: 'ui',
      scope: 'project',
      approvalStatus: 'approved',
      approved: true,
      updatedAt: '2026-12-23T00:00:00.000Z',
    });
    db.upsertTmRecord(rec);
    db.saveTmUsageEvent({
      id: 'ev_1',
      tmId: rec.id,
      projectId: 'proj_tm',
      matchType: 'exact',
      reused: true,
      avoidedGeminiRequest: true,
      estimatedTokensSaved: 42,
      timestamp: '2026-12-23T00:00:00.000Z',
    });

    const page = db.getTmPage({ offset: 0, limit: 10, search: 'Options' });
    assert.equal(page.total, 1);
    assert.equal(page.entries[0]?.targetText, 'პარამეტრები');

    const events = db.getTmUsageEvents('proj_tm');
    assert.equal(events.length, 1);
    assert.equal(events[0]?.estimatedTokensSaved, 42);

    db.deleteTmRecord(rec.id);
    assert.equal(db.getTmPage({ offset: 0, limit: 10 }).total, 0);
  } finally {
    db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});


