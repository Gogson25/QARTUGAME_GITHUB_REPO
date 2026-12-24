import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { TranslationEntry } from '../src/shared/types.ts';
import { writeLocresOptimizedV3, verifyLocresRoundTrip } from '../src/shared/parsers/locresParser.ts';
import { deduplicateLocEntries, isGenuineLocalizationTextFile } from '../src/shared/parsers/locEntryValidator.ts';
import { detectConflictingTranslations } from '../src/shared/georgianQuality.ts';
import { validateTokenPreservation } from '../src/shared/tokenProtector.ts';
import { diagnoseLocalizationActivation } from '../src/shared/localizationDiagnostics.ts';
import { selectArchiveLocalizationTargetsDetailed } from '../electron/services/autoExtractPipeline.ts';
import { compareGameUpdate } from '../electron/services/gameUpdateService.ts';
import { inspectGameLocalizationIniHints } from '../electron/services/patchService.ts';
import { QartuDatabase } from '../electron/services/database.ts';

function makeEntry(overrides: Partial<TranslationEntry> & { id: string; sourceKey: string; sourceText: string }): TranslationEntry {
  return {
    projectId: 'proj-stress',
    filePath: 'SampleGame/Content/Localization/Game/en/Game.locres',
    namespace: 'UI',
    sourceLang: 'en',
    targetLang: 'ka',
    sourceCulture: 'en',
    translatedText: '',
    assetType: 'locres',
    category: 'ui',
    status: 'untranslated',
    translationSource: 'none',
    aiGenerated: false,
    bookmarked: false,
    sourceHash: 12345,
    tags: [],
    notes: '',
    validationWarnings: [],
    lastModified: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

test('1. 90,000+ unique strings stress test: deduplication, .locres v3 round-trip, and conflict detection', () => {
  const TOTAL = 90_000;
  const entries: TranslationEntry[] = new Array(TOTAL);
  const locresInput = new Array(TOTAL);

  for (let i = 0; i < TOTAL; i += 1) {
    const key = `STR_${i}`;
    const ns = i % 3 === 0 ? 'UI' : i % 3 === 1 ? 'Dialogue' : 'Settings';
    const sourceText = i === 10 || i === 11 ? 'Resume Game' : `Line ${i} with {Player}`;
    const translatedText =
      i === 10
        ? 'თამაშის გაგრძელება'
        : i === 11
          ? 'გააგრძელე თამაში'
          : i % 5 === 0
            ? `სტრიქონი ${i} {Player}`
            : '';

    entries[i] = makeEntry({
      id: `e-${i}`,
      namespace: ns,
      sourceKey: key,
      sourceText,
      translatedText,
      sourceHash: i + 1,
      status: translatedText ? 'translated' : 'untranslated',
    });

    locresInput[i] = {
      namespace: ns,
      key,
      sourceStringHash: i + 1,
      sourceText,
      value: translatedText || sourceText,
    };
  }

  // Add one exact duplicate entry to verify deduplication catches it cleanly
  entries.push({ ...entries[0] });
  const dedup = deduplicateLocEntries(entries);
  assert.equal(dedup.unique.length, TOTAL);
  assert.equal(dedup.duplicateCount, 1);

  // Conflict detector must report 'Resume Game' having 2 distinct translations across distinct keys
  const conflicts = detectConflictingTranslations(dedup.unique);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].normalizedSource, 'resume game');
  assert.equal(conflicts[0].variants.length, 2);
  assert.equal(conflicts[0].totalEntries, 2);

  // Full 90,000-entry .locres v3 serialize + round-trip verification
  const bytes = writeLocresOptimizedV3(locresInput);
  assert.ok(bytes.byteLength > 100_000, 'Expected substantial .locres binary output');

  const rt = verifyLocresRoundTrip(bytes, locresInput);
  assert.equal(rt.ok, true, `Round-trip failed: ${rt.error ?? 'unknown'}`);
  assert.equal(rt.missingKeys.length, 0);
  assert.equal(rt.mismatchedValues.length, 0);
});

test('2. Engine .otf/.ufont fonts and StringTable/DataTable paths are retained during extraction targeting', () => {
  const archiveEntries = [
    {
      path: 'Engine/Content/Slate/Fonts/Roboto-Regular.ttf',
      name: 'Roboto-Regular.ttf',
      directory: 'Engine/Content/Slate/Fonts',
      extension: '.ttf',
      sizeBytes: 100,
    },
    {
      path: 'Engine/Content/Slate/Fonts/NotoSans-Medium.otf',
      name: 'NotoSans-Medium.otf',
      directory: 'Engine/Content/Slate/Fonts',
      extension: '.otf',
      sizeBytes: 100,
    },
    {
      path: 'Engine/Content/EngineFonts/Faces/RobotoBold.ufont',
      name: 'RobotoBold.ufont',
      directory: 'Engine/Content/EngineFonts/Faces',
      extension: '.ufont',
      sizeBytes: 100,
    },
    {
      path: 'Engine/Content/Shaders/Core.ush',
      name: 'Core.ush',
      directory: 'Engine/Content/Shaders',
      extension: '.ush',
      sizeBytes: 100,
    },
    {
      path: 'MyGame/Content/Localization/Game/en/Game.locres',
      name: 'Game.locres',
      directory: 'MyGame/Content/Localization/Game/en',
      extension: '.locres',
      sizeBytes: 500,
    },
  ];

  const withFonts = selectArchiveLocalizationTargetsDetailed(archiveEntries, 50, 'localization_and_fonts');
  assert.ok(withFonts.selected.includes('Engine/Content/Slate/Fonts/Roboto-Regular.ttf'));
  assert.ok(withFonts.selected.includes('Engine/Content/Slate/Fonts/NotoSans-Medium.otf'));
  assert.ok(withFonts.selected.includes('Engine/Content/EngineFonts/Faces/RobotoBold.ufont'));
  assert.ok(!withFonts.selected.includes('Engine/Content/Shaders/Core.ush'));

  const locOnly = selectArchiveLocalizationTargetsDetailed(archiveEntries, 50, 'localization_only');
  assert.ok(!locOnly.selected.includes('Engine/Content/Slate/Fonts/NotoSans-Medium.otf'));
  assert.ok(locOnly.selected.includes('MyGame/Content/Localization/Game/en/Game.locres'));

  assert.equal(isGenuineLocalizationTextFile('MyGame/Content/StringTables/Menu.csv'), true);
  assert.equal(isGenuineLocalizationTextFile('MyGame/Content/DataTables/Dialogues.json'), true);
  assert.equal(isGenuineLocalizationTextFile('MyGame/Content/Translations/ui_strings.json'), true);
  assert.equal(isGenuineLocalizationTextFile('MyGame/Content/i18n/items.xml'), true);
  assert.equal(isGenuineLocalizationTextFile('.tranzio/installed.json'), false);
  assert.equal(isGenuineLocalizationTextFile('package.json'), false);
});

test('3. compareGameUpdate preserves approved Georgian translations across game updates', () => {
  const oldEntries: TranslationEntry[] = [
    makeEntry({ id: '1', sourceKey: 'PLAY', sourceText: 'Play', translatedText: 'თამაში', status: 'verified' }),
    makeEntry({ id: '2', sourceKey: 'EXIT', sourceText: 'Exit Game', translatedText: 'გასვლა', status: 'verified' }),
    makeEntry({ id: '3', sourceKey: 'OLD_KEY', sourceText: 'Deprecated', translatedText: 'მოძველებული', status: 'verified' }),
  ];

  const newEntries: TranslationEntry[] = [
    makeEntry({ id: '1', sourceKey: 'PLAY', sourceText: 'Play' }),
    makeEntry({ id: '2', sourceKey: 'EXIT', sourceText: 'Quit to Desktop' }),
    makeEntry({ id: '4', sourceKey: 'CREDITS', sourceText: 'Credits' }),
  ];

  const diff = compareGameUpdate({ projectId: 'proj-stress', oldEntries, newEntries });
  assert.equal(diff.unchangedCount, 1);
  assert.equal(diff.changedEntries.length, 1);
  assert.equal(diff.changedEntries[0].preservedApprovedTranslation, true);
  assert.equal(diff.newEntries.length, 1);
  assert.equal(diff.removedEntries.length, 1);
  assert.ok(diff.preservedApprovedCount >= 1);
});

test('4. QA token validator catches ICU plural/select breakage and newline count mismatches', () => {
  const icuSource = '{count, plural, one {# coin} other {# coins}}';
  const icuValid = '{count, plural, one {# მონეტა} other {# მონეტა}}';
  const icuBrokenHeader = '{count, მრავლობითი, one {# მონეტა} other {# მონეტა}}';
  const icuUnbalanced = '{count, plural, one {# მონეტა} other {# მონეტა}';

  assert.equal(validateTokenPreservation(icuSource, icuValid).valid, true);
  assert.equal(validateTokenPreservation(icuSource, icuBrokenHeader).valid, false);
  assert.equal(validateTokenPreservation(icuSource, icuUnbalanced).valid, false);

  const multilineRes = validateTokenPreservation('First line\nSecond line', 'პირველი ხაზი მეორე ხაზი');
  assert.equal(multilineRes.valid, true, 'Newline mismatch is a warning, not a fatal error');
  assert.ok(multilineRes.issues.some((i) => i.code === 'altered_token' && i.severity === 'warning'));
});

test('5. inspectGameLocalizationIniHints reads real Unreal INI culture directives and merges into diagnostics', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-ini-'));
  try {
    const cfgDir = path.join(tmpDir, 'SampleGame', 'Config');
    const savedCfgDir = path.join(tmpDir, 'SampleGame', 'Saved', 'Config', 'Windows');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(savedCfgDir, { recursive: true });

    fs.writeFileSync(
      path.join(cfgDir, 'DefaultGame.ini'),
      [
        '[Internationalization]',
        'NativeCulture=en',
        '+CulturesToStage=en',
        '+CulturesToStage=ru',
        '+LocalizationPaths=../../../SampleGame/Content/Localization/Game',
        ';Culture=ignored_comment',
      ].join('\n'),
      'utf-8',
    );
    fs.writeFileSync(
      path.join(savedCfgDir, 'GameUserSettings.ini'),
      ['[Internationalization]', 'Culture=ru'].join('\n'),
      'utf-8',
    );

    const hints = inspectGameLocalizationIniHints({ gameDir: tmpDir, projectRoot: 'SampleGame' });
    assert.ok(hints.some((h) => h.includes('NativeCulture=en')));
    assert.ok(hints.some((h) => h.includes('CulturesToStage=ru')));
    assert.ok(hints.some((h) => h.includes('GameUserSettings.ini: Culture=ru')));
    assert.ok(!hints.some((h) => h.includes('ignored_comment')));

    const diag = diagnoseLocalizationActivation({
      targetCulture: 'ka',
      locresBytesWritten: 1024,
      locresEntriesWritten: 10,
      georgianEntriesCount: 10,
      projectRootPrefix: 'SampleGame',
      localizationTargetName: 'Game',
      cultureActivationStrategy: 'override_all',
      overrideCulture: 'en, ru',
      extraIniHints: hints,
    });
    assert.ok(diag.iniConfigHints.some((h) => h.includes('GameUserSettings.ini: Culture=ru')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('6. better-sqlite3 packaging configuration and atomic database restart recovery', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf-8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.ok(pkg.dependencies?.['better-sqlite3'], 'better-sqlite3 must be declared in dependencies');
  assert.ok(pkg.devDependencies?.['@types/better-sqlite3'], '@types/better-sqlite3 must be declared in devDependencies');

  const builderYml = fs.readFileSync(path.resolve('electron-builder.yml'), 'utf-8');
  assert.ok(builderYml.includes('npmRebuild: true'), 'electron-builder.yml must enable npmRebuild: true');
  assert.ok(builderYml.includes('**/*.node'), 'electron-builder.yml must unpack native .node addons from asar');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-db-'));
  let db1: QartuDatabase | null = null;
  let db2: QartuDatabase | null = null;
  try {
    db1 = new QartuDatabase(tmpDir);
    await db1.init();
    db1.saveProject({
      id: 'proj-persist',
      name: 'Persist Test',
      executable: 'PersistTest.exe',
      developer: 'Local',
      publisher: 'Local',
      releaseYear: '2026',
      engine: 'UE5',
      engineVersion: '5.3',
      gameDir: tmpDir,
      platform: 'manual',
      installSizeBytes: 0,
      sourceLanguage: 'en',
      targetLanguage: 'ka',
      availableLanguages: ['en'],
      archiveFormats: ['.pak'],
      encryptionDetected: false,
      aesKeyConfigured: false,
      antiCheatDetected: false,
      status: 'translating',
      patchInstallPath: 'SampleGame/Content/Paks/~mods',
      patchPathVerified: true,
      aiProfile: 'natural_ka',
      aiInstructions: '',
      lastModified: '2026-12-24T00:00:00.000Z',
      createdAt: '2026-12-24T00:00:00.000Z',
      stats: {
        totalStrings: 1,
        translatedStrings: 1,
        aiDraftStrings: 0,
        needsReviewStrings: 0,
        verifiedStrings: 1,
        skippedStrings: 0,
        errorStrings: 0,
        totalFonts: 0,
        replacedFonts: 0,
        totalAudio: 0,
        localizedAudio: 0,
      },
      extractionReport: {
        extractedTextAssets: 1,
        extractedFonts: 0,
        extractedAudio: 0,
        supportedNotExtracted: 0,
        partiallySupportedFormats: [],
        unsupportedFormats: [],
        encryptedArchives: [],
        requiresGameAdapter: false,
        notes: [],
      },
    });
    db1.saveEntries('proj-persist', [
      makeEntry({
        id: 'p1',
        projectId: 'proj-persist',
        sourceKey: 'HELLO',
        sourceText: 'Hello',
        translatedText: 'გამარჯობა',
        status: 'verified',
      }),
    ]);

    db1.close();
    db2 = new QartuDatabase(tmpDir);
    await db2.init();
    const check = db2.runIntegrityCheck();
    assert.equal(check.ok, true);
    const loadedEntries = db2.getEntries('proj-persist');
    assert.equal(loadedEntries.length, 1);
    assert.equal(loadedEntries[0].translatedText, 'გამარჯობა');
  } finally {
    db1?.close();
    db2?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
