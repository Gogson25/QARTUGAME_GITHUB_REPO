import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  classifyGeminiError,
  shouldFallbackOnError,
  translateBatchWithAutoFallback,
} from '../electron/services/geminiService.ts';
import { DEFAULT_GEMINI_FALLBACK_ORDER } from '../src/shared/geminiPrompts.ts';
import { computePakEntryDiff } from '../electron/services/archiveService.ts';
import {
  extractAudioAssetsFromPaths,
  scanUnstructuredUassetStrings,
  selectArchiveLocalizationTargets,
} from '../electron/services/autoExtractPipeline.ts';
import { QartuDatabase } from '../electron/services/database.ts';
import {
  isAllowedArtworkHost,
  normalizeGameTitleForSearch,
} from '../electron/services/artworkService.ts';
import {
  ExternalMetadataCredentialStore,
  type SafeStorageLike,
} from '../electron/services/credentialStore.ts';
import { resolveGameLocalizationInstallPath } from '../electron/services/patchService.ts';
import type {
  ArchiveEntry,
  ArchiveInfo,
  ArtworkMetadata,
  AudioAsset,
  GameFontAsset,
  GameProject,
  SubtitleCue,
  TranslationEntry,
} from '../src/shared/types.ts';

function makeProject(id: string): GameProject {
  const now = new Date().toISOString();
  return {
    id,
    name: 'Test Unreal Game',
    executable: 'Game.exe',
    developer: 'Studio',
    publisher: 'Pub',
    releaseYear: '2025',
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

test('gemini fallback: switches on rate limit and stops immediately on invalid API key', async () => {
  assert.ok(DEFAULT_GEMINI_FALLBACK_ORDER.length >= 2);
  assert.equal(classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED Quota exceeded')).errorKind, 'model_quota_or_rate_limit');
  assert.equal(classifyGeminiError(new Error('API_KEY_INVALID')).errorKind, 'api_key_invalid');
  assert.equal(shouldFallbackOnError('model_quota_or_rate_limit'), true);
  assert.equal(shouldFallbackOnError('api_key_invalid'), false);

  const visited: string[] = [];
  const res = await translateBatchWithAutoFallback(
    {
      model: 'gemini-4-argon',
      fallbackModels: ['gemini-3.8-flash', 'gemini-helium'],
    },
    async (model) => {
      visited.push(model);
      if (model === 'gemini-4-argon') {
        return {
          ok: false,
          model,
          results: [],
          rateLimitType: 'model_quota_or_rate_limit',
          error: '429 Rate Limit',
        };
      }
      return {
        ok: true,
        model,
        results: [
          {
            id: 'e1',
            translatedText: 'გამარჯობა!',
            missingTokens: [],
            extraTokens: [],
            valid: true,
          },
        ],
      };
    },
  );

  assert.equal(res.ok, true);
  assert.equal(res.model, 'gemini-3.8-flash');
  assert.equal(res.fallbackUsed, true);
  assert.equal(res.fallbackLog?.length, 1);
  assert.deepEqual(visited, ['gemini-4-argon', 'gemini-3.8-flash']);

  const invalidVisited: string[] = [];
  const invalidRes = await translateBatchWithAutoFallback(
    {
      model: 'gemini-4-argon',
      fallbackModels: ['gemini-3.8-flash'],
    },
    async (model) => {
      invalidVisited.push(model);
      return {
        ok: false,
        model,
        results: [],
        rateLimitType: 'api_key_invalid',
        error: 'Invalid API key',
      };
    },
  );
  assert.equal(invalidRes.ok, false);
  assert.deepEqual(invalidVisited, ['gemini-4-argon']);
});

test('PAK comparison diff: classifies added, replaced, baseOnly, localization, and font files', () => {
  const archiveA: ArchiveInfo = {
    filePath: '/games/base.pak',
    format: 'pak',
    fileSizeBytes: 1000,
    entryCount: 3,
    backendTool: 'repak',
    warnings: [],
  };
  const archiveB: ArchiveInfo = {
    filePath: '/games/mod.pak',
    format: 'pak',
    fileSizeBytes: 400,
    entryCount: 3,
    backendTool: 'repak',
    warnings: [],
  };

  const entriesA: ArchiveEntry[] = [
    {
      path: 'Game/Content/Localization/Game/en/Game.locres',
      name: 'Game.locres',
      directory: 'Game/Content/Localization/Game/en',
      sizeBytes: 200,
      extension: '.locres',
      resourceType: 'LOCALIZATION_RESOURCE',
    },
    {
      path: 'Game/Content/Textures/Hero.uasset',
      name: 'Hero.uasset',
      directory: 'Game/Content/Textures',
      sizeBytes: 500,
      extension: '.uasset',
      resourceType: 'OTHER',
    },
    {
      path: 'Game/Content/Audio/Intro.wav',
      name: 'Intro.wav',
      directory: 'Game/Content/Audio',
      sizeBytes: 300,
      extension: '.wav',
      resourceType: 'AUDIO_RESOURCE',
    },
  ];

  const entriesB: ArchiveEntry[] = [
    {
      path: 'Game/Content/Localization/Game/en/Game.locres',
      name: 'Game.locres',
      directory: 'Game/Content/Localization/Game/en',
      sizeBytes: 220,
      extension: '.locres',
      resourceType: 'LOCALIZATION_RESOURCE',
    },
    {
      path: 'Game/Content/Fonts/NotoSansGeorgian.ttf',
      name: 'NotoSansGeorgian.ttf',
      directory: 'Game/Content/Fonts',
      sizeBytes: 150,
      extension: '.ttf',
      resourceType: 'FONT_RESOURCE',
    },
    {
      path: 'Game/Content/Localization/Game/ka/Game.locres',
      name: 'Game.locres',
      directory: 'Game/Content/Localization/Game/ka',
      sizeBytes: 190,
      extension: '.locres',
      resourceType: 'LOCALIZATION_RESOURCE',
    },
  ];

  const diff = computePakEntryDiff(entriesA, entriesB, archiveA, archiveB);
  assert.equal(diff.replaced.length, 1);
  assert.equal(diff.added.length, 2);
  assert.equal(diff.unchangedCount, 2);
  assert.equal(diff.baseOnly.length, 2);
  assert.equal(diff.localizationFiles.length, 2);
  assert.equal(diff.fontFiles.length, 1);
});

test('selective auto-extraction: prioritizes localization/fonts, tags unstructured candidates, and classifies audio', () => {
  const entries: ArchiveEntry[] = [
    {
      path: 'Engine/Content/Art/HugeMesh.uasset',
      name: 'HugeMesh.uasset',
      directory: 'Engine/Content/Art',
      extension: '.uasset',
      resourceType: 'OTHER',
    },
    {
      path: 'MyGame/Content/Characters/HeroMesh.uasset',
      name: 'HeroMesh.uasset',
      directory: 'MyGame/Content/Characters',
      extension: '.uasset',
      resourceType: 'OTHER',
    },
    {
      path: 'MyGame/Content/Localization/Game/en/Game.locres',
      name: 'Game.locres',
      directory: 'MyGame/Content/Localization/Game/en',
      extension: '.locres',
      resourceType: 'LOCALIZATION_RESOURCE',
    },
    {
      path: 'MyGame/Content/Fonts/MainFont.ufont',
      name: 'MainFont.ufont',
      directory: 'MyGame/Content/Fonts',
      extension: '.ufont',
      resourceType: 'FONT_RESOURCE',
    },
    {
      path: 'MyGame/Content/Subtitles/Intro.srt',
      name: 'Intro.srt',
      directory: 'MyGame/Content/Subtitles',
      extension: '.srt',
      resourceType: 'TEXT_RESOURCE',
    },
  ];

  const selected = selectArchiveLocalizationTargets(entries, 10);
  assert.deepEqual(selected, [
    'MyGame/Content/Localization/Game/en/Game.locres',
    'MyGame/Content/Fonts/MainFont.ufont',
    'MyGame/Content/Subtitles/Intro.srt',
  ]);

  const utf16Sample = Buffer.from('\0\0Welcome back to Tbilisi, traveler!\0\0/Game/UI/MainMenu\0\0', 'utf16le');
  const candidates = scanUnstructuredUassetStrings(utf16Sample, 'proj_1', 'Content/UI/Menu.uasset');
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].tags.includes('unstructured_candidate'), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-audio-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'Audio'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'Audio', 'voice.wav'), 'RIFF');
    fs.writeFileSync(path.join(tmpDir, 'Audio', 'bank.bnk'), 'BKHD');
    const audioAssets = extractAudioAssetsFromPaths('proj_1', tmpDir, [
      'Audio/voice.wav',
      'Audio/bank.bnk',
    ]);
    assert.equal(audioAssets.length, 2);
    assert.equal(audioAssets[0].system, 'WAV');
    assert.equal(audioAssets[0].status, 'original');
    assert.equal(audioAssets[1].system, 'Wwise');
    assert.equal(audioAssets[1].status, 'reimport_unsupported');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('QartuDatabase: incremental upserts, fonts/audio/subtitles/checkpoints/artwork cache, and cascade delete', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-db-'));
  let db: QartuDatabase | null = null;
  try {
    db = new QartuDatabase(tmpDir);
    const project = makeProject('p_studio');
    db.saveProject(project);

    const entryA: TranslationEntry = {
      id: 'e_a',
      projectId: project.id,
      sourceKey: 'KEY_A',
      namespace: 'UI',
      sourceText: 'New Game',
      translatedText: 'ახალი თამაში',
      sourceLang: 'en',
      targetLang: 'ka',
      filePath: 'Game.locres',
      assetType: 'locres',
      category: 'ui',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      bookmarked: false,
      tags: [],
      notes: '',
      validationWarnings: [],
      lastModified: new Date().toISOString(),
    };
    const entryB: TranslationEntry = { ...entryA, id: 'e_b', sourceKey: 'KEY_B', sourceText: 'Continue', translatedText: '' };

    db.saveEntries(project.id, [entryA, entryB]);
    db.upsertEntry(project.id, { ...entryB, translatedText: 'გაგრძელება', status: 'translated' });
    db.upsertEntriesBatch(project.id, [{ ...entryA, status: 'verified' }]);
    const loadedEntries = db.getEntries(project.id);
    assert.equal(loadedEntries.length, 2);
    assert.equal(loadedEntries.find((e) => e.id === 'e_a')?.status, 'verified');
    assert.equal(loadedEntries.find((e) => e.id === 'e_b')?.translatedText, 'გაგრძელება');

    const fonts: GameFontAsset[] = [
      {
        id: 'f1',
        projectId: project.id,
        name: 'Noto.ttf',
        internalPath: 'Content/Fonts/Noto.ttf',
        format: 'ttf',
        sizeBytes: 1024,
        usedInGame: true,
        hasGeorgianGlyphs: true,
        georgianCoveragePct: 100,
        missingCharsSample: [],
        status: 'validated',
      },
    ];
    db.saveFonts(project.id, fonts);
    assert.equal(db.getFonts(project.id).length, 1);

    const audios: AudioAsset[] = [
      {
        id: 'a1',
        projectId: project.id,
        fileName: 'line.wav',
        internalPath: 'Content/Audio/line.wav',
        system: 'WAV',
        durationSec: 4,
        matchConfidence: 1,
        originalTranscript: 'Hello',
        georgianScript: 'გამარჯობა',
        status: 'script_ready',
        canExtract: true,
        canReimport: true,
        takesCount: 0,
      },
    ];
    db.saveAudioAssets(project.id, audios);
    assert.equal(db.getAudioAssets(project.id).length, 1);

    const subs: SubtitleCue[] = [
      {
        id: 's1',
        index: 1,
        startTime: '00:00:01,000',
        endTime: '00:00:03,000',
        originalText: 'Run!',
        translatedText: 'გაიქეცი!',
        format: 'srt',
      },
    ];
    db.saveSubtitles(project.id, subs);
    assert.equal(db.getSubtitles(project.id).length, 1);

    db.saveCheckpoint(project.id, {
      projectId: project.id,
      jobId: 'job_1',
      queueIds: ['e_a', 'e_b'],
      completedIds: ['e_a'],
      failedIds: [],
      activeModel: 'gemini-4-argon',
      paused: false,
      updatedAt: new Date().toISOString(),
    });
    assert.deepEqual(db.getCheckpoint(project.id)?.completedIds, ['e_a']);
    db.clearCheckpoint(project.id);
    assert.equal(db.getCheckpoint(project.id), null);

    const artwork: ArtworkMetadata = {
      projectId: project.id,
      source: 'steam',
      titleMatched: 'Test Unreal Game',
      steamAppId: '12345',
      remoteUrl: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/12345/library_600x900_2x.jpg',
      verified: true,
      updatedAt: new Date().toISOString(),
    };
    db.saveArtworkCache(project.id, artwork);
    assert.equal(db.getArtworkCache(project.id)?.steamAppId, '12345');

    db.deleteProject(project.id);
    assert.equal(db.getEntries(project.id).length, 0);
    assert.equal(db.getFonts(project.id).length, 0);
    assert.equal(db.getAudioAssets(project.id).length, 0);
    assert.equal(db.getSubtitles(project.id).length, 0);
    assert.equal(db.getArtworkCache(project.id), null);
  } finally {
    db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('artworkService & credentials: SSRF host allowlist, title normalization, DPAPI store, and install path resolution', () => {
  assert.equal(isAllowedArtworkHost('https://store.steampowered.com/api/storesearch', 'api'), true);
  assert.equal(isAllowedArtworkHost('https://images.igdb.com/igdb/image/upload/t_cover_big/abc.jpg', 'image'), true);
  assert.equal(isAllowedArtworkHost('http://store.steampowered.com/api/storesearch', 'api'), false);
  assert.equal(isAllowedArtworkHost('http://127.0.0.1:8080/secret', 'any'), false);
  assert.equal(isAllowedArtworkHost('https://169.254.169.254/latest/meta-data', 'any'), false);
  assert.equal(isAllowedArtworkHost('https://evil.example.com/cover.png', 'any'), false);

  assert.equal(normalizeGameTitleForSearch('Chronicles_Of_Colchis-Win64-Shipping'), 'Chronicles Of Colchis');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-extcreds-'));
  try {
    const fakeSafeStorage: SafeStorageLike = {
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(`enc:${Buffer.from(plain, 'utf-8').toString('base64')}`, 'utf-8'),
      decryptString: (buf) => {
        const str = buf.toString('utf-8');
        return Buffer.from(str.slice(4), 'base64').toString('utf-8');
      },
    };
    const store = new ExternalMetadataCredentialStore(tmpDir, fakeSafeStorage);
    const savedTwitch = store.saveTwitchCredentials('twitch_client_1234', 'twitch_secret_5678');
    assert.equal(savedTwitch.ok, true);
    assert.equal(savedTwitch.status.twitchConfigured, true);

    const savedRawg = store.saveRawgKey('rawg_key_1234567890');
    assert.equal(savedRawg.ok, true);
    assert.equal(savedRawg.status.rawgConfigured, true);

    const cleared = store.clearExternalCredentials();
    assert.equal(cleared.ok, true);
    assert.equal(cleared.status.twitchConfigured, false);
    assert.equal(cleared.status.rawgConfigured, false);

    // Test Unreal ~mods install path detection
    const gameDir = path.join(tmpDir, 'MyUnrealGame');
    fs.mkdirSync(path.join(gameDir, 'MyGame', 'Content', 'Paks'), { recursive: true });
    assert.equal(
      resolveGameLocalizationInstallPath(gameDir, undefined, 'pak', 'ka'),
      path.join('MyGame', 'Content', 'Paks', '~mods'),
    );
    assert.equal(
      resolveGameLocalizationInstallPath(gameDir, undefined, 'locres', 'ka'),
      path.join('MyGame', 'Content', 'Localization', 'Game', 'ka'),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
