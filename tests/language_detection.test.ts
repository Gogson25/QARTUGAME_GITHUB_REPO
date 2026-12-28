import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectGameLanguages,
  parseIniCultures,
  parseLocmetaCultures,
} from '../electron/services/languageDetector.js';
import {
  detectScriptFromTextSample,
  LANGUAGE_CATALOG,
  normalizeCultureCode,
} from '../src/shared/languageCatalog.js';
import type { ExtractionResourceReport, TranslationEntry } from '../src/shared/types.js';

function makeEntry(sourceText: string, filePath = 'Game/Content/Localization/Game/en/Game.locres'): TranslationEntry {
  return {
    id: `e_${Math.random().toString(36).slice(2)}`,
    projectId: 'proj_lang',
    sourceKey: 'key_1',
    namespace: 'Game',
    sourceText,
    translatedText: '',
    sourceLang: 'ru',
    targetLang: 'ka',
    filePath,
    assetType: 'locres',
    category: 'ui',
    status: 'untranslated',
    translationSource: 'none',
    aiGenerated: false,
    bookmarked: false,
    tags: [],
    notes: '',
    validationWarnings: [],
    history: [],
    lastModified: new Date().toISOString(),
  };
}

test('LANGUAGE_CATALOG exposes broad multi-script coverage (40+ languages)', () => {
  assert.ok(LANGUAGE_CATALOG.length >= 40, `Expected >=40 languages, got ${LANGUAGE_CATALOG.length}`);
  assert.equal(normalizeCultureCode('en_US'), 'en-US');
  assert.equal(normalizeCultureCode('KA'), 'ka');
});

test('parseIniCultures extracts NativeCulture and CulturesToStage accurately', () => {
  const ini = `
[Internationalization]
NativeCulture=ja
CulturesToStage=en
CulturesToStage=fr
CulturesToStage=de
; CommentedOut=it
`;
  const cultures = parseIniCultures(ini);
  assert.ok(cultures.includes('ja'));
  assert.ok(cultures.includes('en'));
  assert.ok(cultures.includes('fr'));
  assert.ok(cultures.includes('de'));
  assert.ok(!cultures.includes('it'));
});

test('parseLocmetaCultures reads UTF-8 culture identifiers from binary locmeta header', () => {
  const buf = Buffer.from('\x00\x01en-US\x00de\x00ja-JP\x00', 'utf-8');
  const cultures = parseLocmetaCultures(buf);
  assert.ok(cultures.includes('en-US'));
  assert.ok(cultures.includes('de'));
  assert.ok(cultures.includes('ja-JP'));
});

test('detectScriptFromTextSample recognizes Georgian, Cyrillic, Japanese, and Latin', () => {
  assert.equal(detectScriptFromTextSample('გამარჯობა სამყარო ახალი თამაში').script, 'georgian');
  assert.equal(detectScriptFromTextSample('Привет мир Новая игра').script, 'cyrillic');
  assert.equal(detectScriptFromTextSample('こんにちは世界 ニューゲーム').script, 'japanese');
  assert.equal(detectScriptFromTextSample('Start New Game Options').script, 'latin');
});

test('detectGameLanguages detects non-English primary culture and flags uncertain inputs', () => {
  const ruReport: ExtractionResourceReport = {
    id: 'rep_ru',
    archivePath: 'pakchunk0-Windows.pak',
    internalPath: 'Game/Content/Localization/Game/ru/Game.locres',
    resourceType: 'LOCALIZATION_RESOURCE',
    detectedLanguage: 'ru',
    parserUsed: 'parseLocres',
    rawEntriesFound: 120,
    validEntriesCount: 120,
    duplicateCount: 0,
    invalidCount: 0,
    isEngineResource: false,
    status: 'parsed',
    includedInMainTable: true,
    warnings: [],
    errors: [],
  };
  const multi = detectGameLanguages({
    resourceReports: [ruReport],
    entries: [makeEntry('Новая игра', ruReport.internalPath), makeEntry('Настройки', ruReport.internalPath)],
    explicitIniCultures: ['ru', 'en'],
  });
  assert.equal(multi.suggestedSourceLanguage, 'ru');
  assert.ok(multi.detectedLanguages.some((l) => l.code === 'ru'));
  assert.ok(multi.detectedLanguages.some((l) => l.code === 'en'));
  assert.equal(multi.uncertain, false);

  const empty = detectGameLanguages({
    resourceReports: [],
    entries: [],
  });
  assert.equal(empty.uncertain, true);
  assert.equal(empty.detectedLanguages.length, 0);
});
