import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import {
  ALIGN_BYTES_FLAG,
  buildTypeTree,
  readObjectByTypeTree,
  writeObjectByTypeTree,
} from '../src/shared/parsers/unity/unityTypeTree.js';
import {
  applyI2Translations,
  buildSyntheticI2Binary,
  extractI2Entries,
  findI2GeorgianLanguageIndex,
  parseI2Csv,
  parseI2FromCanonicalBinary,
  parseI2FromTypeTree,
  rebuildI2Binary,
  serializeI2Csv,
} from '../src/shared/parsers/unity/unityI2Localization.js';
import {
  classifyMonoBehaviourTextCandidate,
  extractMonoBehaviourTextEntries,
  inspectIl2CppGlobalMetadata,
  inspectMonoAssemblyMetadata,
  patchMonoBehaviourByTypeTree,
} from '../src/shared/parsers/unity/unityMonoBehaviour.js';
import {
  detectUnityLocalizationFramework,
  parseDialogueSystemJson,
  parseFlatLocalizationJson,
  parseGenericLanguageXml,
  parseResxXml,
  parseYarnScript,
  updateDialogueSystemJson,
  updateFlatLocalizationJson,
  updateGenericLanguageXml,
  updateResxXml,
  updateYarnScript,
} from '../src/shared/parsers/unity/unityFrameworks.js';
import {
  detectTmpTextOverflowRisk,
  generateTmpSdfFontAsset,
  linkTmpFallbackFontAsset,
} from '../src/shared/parsers/unity/unityTmpSdfGenerator.js';
import {
  buildMonoScriptPayload,
  buildUnitySerializedFile,
  buildUnitySerializedFileWithTypeTrees,
  parseUnitySerializedFile,
  rebuildUnitySerializedFile,
} from '../src/shared/parsers/unity/unitySerializedFile.js';
import {
  extractSqliteLocalizationRows,
  rebuildSqliteLocalizationDb,
} from '../electron/services/unitySqliteLocalization.js';
import { UnityEngineAdapter } from '../electron/services/unityAdapter.js';
import { QartuDatabase } from '../electron/services/database.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const NOTO_GEORGIAN_FIXTURE_REL = path.join('fixtures', 'fonts', 'NotoSerifGeorgian-Regular.ttf');
const NOTO_GEORGIAN_FIXTURE_PATH = path.resolve(TEST_DIR, NOTO_GEORGIAN_FIXTURE_REL);
const NOTO_GEORGIAN_OFL_PATH = path.resolve(TEST_DIR, 'fixtures', 'fonts', 'OFL.txt');
const NOTO_GEORGIAN_EXPECTED_SHA256 = '4489ca2f28b4a79b16bc8ba6a857a8cd14857e04a14b8fa1031b7b84a00fe537';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeCustomLocTypeTree() {
  return buildTypeTree({
    type: 'MonoBehaviour',
    name: 'Base',
    children: [
      {
        type: 'PPtr<GameObject>',
        name: 'm_GameObject',
        children: [
          { type: 'int', name: 'm_FileID' },
          { type: 'SInt64', name: 'm_PathID' },
        ],
      },
      { type: 'UInt8', name: 'm_Enabled', metaFlag: ALIGN_BYTES_FLAG },
      {
        type: 'PPtr<MonoScript>',
        name: 'm_Script',
        children: [
          { type: 'int', name: 'm_FileID' },
          { type: 'SInt64', name: 'm_PathID' },
        ],
      },
      { type: 'string', name: 'm_Name' },
      { type: 'bool', name: 'isLocked', metaFlag: ALIGN_BYTES_FLAG },
      { type: 'float', name: 'displayScale' },
      { type: 'int', name: 'versionTag' },
      { type: 'string', name: 'assetPath' },
      {
        type: 'vector',
        name: 'm_Keys',
        children: [
          {
            type: 'Array',
            name: 'Array',
            children: [
              { type: 'int', name: 'size' },
              { type: 'string', name: 'data' },
            ],
          },
        ],
      },
      {
        type: 'vector',
        name: 'm_Values',
        children: [
          {
            type: 'Array',
            name: 'Array',
            children: [
              { type: 'int', name: 'size' },
              { type: 'string', name: 'data' },
            ],
          },
        ],
      },
      { type: 'string', name: 'dialogueSubtitle' },
    ],
  }, 22, true);
}

function makeI2TypeTree() {
  return buildTypeTree({
    type: 'MonoBehaviour',
    name: 'Base',
    children: [
      {
        type: 'PPtr<GameObject>',
        name: 'm_GameObject',
        children: [
          { type: 'int', name: 'm_FileID' },
          { type: 'SInt64', name: 'm_PathID' },
        ],
      },
      { type: 'UInt8', name: 'm_Enabled', metaFlag: ALIGN_BYTES_FLAG },
      {
        type: 'PPtr<MonoScript>',
        name: 'm_Script',
        children: [
          { type: 'int', name: 'm_FileID' },
          { type: 'SInt64', name: 'm_PathID' },
        ],
      },
      { type: 'string', name: 'm_Name' },
      {
        type: 'LanguageSourceData',
        name: 'mSource',
        children: [
          { type: 'bool', name: 'CaseInsensitiveTerms', metaFlag: ALIGN_BYTES_FLAG },
          { type: 'int', name: 'OnMissingTranslation' },
          {
            type: 'vector',
            name: 'mTerms',
            children: [
              {
                type: 'Array',
                name: 'Array',
                children: [
                  { type: 'int', name: 'size' },
                  {
                    type: 'TermData',
                    name: 'data',
                    children: [
                      { type: 'string', name: 'Term' },
                      { type: 'int', name: 'TermType' },
                      { type: 'string', name: 'Description' },
                      {
                        type: 'vector',
                        name: 'Languages',
                        children: [
                          {
                            type: 'Array',
                            name: 'Array',
                            children: [
                              { type: 'int', name: 'size' },
                              { type: 'string', name: 'data' },
                            ],
                          },
                        ],
                      },
                      {
                        type: 'vector',
                        name: 'Flags',
                        children: [
                          {
                            type: 'Array',
                            name: 'Array',
                            children: [
                              { type: 'int', name: 'size' },
                              { type: 'UInt8', name: 'data' },
                            ],
                          },
                        ],
                      },
                      {
                        type: 'vector',
                        name: 'Languages_Touch',
                        children: [
                          {
                            type: 'Array',
                            name: 'Array',
                            children: [
                              { type: 'int', name: 'size' },
                              { type: 'string', name: 'data' },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: 'vector',
            name: 'mLanguages',
            children: [
              {
                type: 'Array',
                name: 'Array',
                children: [
                  { type: 'int', name: 'size' },
                  {
                    type: 'LanguageData',
                    name: 'data',
                    children: [
                      { type: 'string', name: 'Name' },
                      { type: 'string', name: 'Code' },
                      { type: 'int', name: 'Flags' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }, 22, true);
}

test('TypeTree AST serializes and deserializes nested structs, floats, bools, PPtrs, and trailing bytes losslessly', () => {
  const tree = makeCustomLocTypeTree();
  const original = {
    m_GameObject: { m_FileID: 0, m_PathID: 42n },
    m_Enabled: 1,
    m_Script: { m_FileID: 0, m_PathID: 1001n },
    m_Name: 'SurvivalDict',
    isLocked: true,
    displayScale: 1.5,
    versionTag: 7,
    assetPath: 'Assets/Localization/Forest.asset',
    m_Keys: ['ITEM_AXE', 'UI_CRAFT'],
    m_Values: ['Stone Axe', 'Craft Now'],
    dialogueSubtitle: 'Build a shelter before nightfall.',
  };
  const trailing = Uint8Array.from([0xde, 0xad, 0xbe, 0xef]);
  const bytes = writeObjectByTypeTree(original, tree, true, trailing);
  const decoded = readObjectByTypeTree(bytes, tree, true);

  assert.equal(decoded.value.m_Name, 'SurvivalDict');
  assert.equal(decoded.value.isLocked, true);
  assert.equal(decoded.value.displayScale, 1.5);
  assert.equal(decoded.value.versionTag, 7);
  assert.deepEqual(decoded.value.m_Keys, ['ITEM_AXE', 'UI_CRAFT']);
  assert.deepEqual(decoded.value.m_Values, ['Stone Axe', 'Craft Now']);
  assert.equal(decoded.value.dialogueSubtitle, 'Build a shelter before nightfall.');
  assert.deepEqual(decoded.trailingBytes, trailing);
});

test('I2 Localization canonical binary v2.8.x (with Touch) preserves duplicate visible strings, existing locales, and adds Georgian', () => {
  const raw = buildSyntheticI2Binary({
    objectName: 'I2Languages',
    withTouchArray: true,
    nestedPrefixStub: true,
    languages: [
      { name: 'English', code: 'en', flags: 0 },
      { name: 'French', code: 'fr', flags: 0 },
    ],
    terms: [
      { term: 'Menu/Play', termType: 0, description: 'Main menu button', languages: ['Play', 'Jouer'], flags: [0, 0], languagesTouch: ['', ''] },
      { term: 'HUD/Play', termType: 0, description: 'Resume audio button', languages: ['Play', 'Lire'], flags: [0, 0], languagesTouch: ['', ''] },
      { term: 'Fonts/Main', termType: 1, description: 'Font ref', languages: ['MainFont', 'MainFontFR'], flags: [0, 0], languagesTouch: ['', ''] },
    ],
  });

  const parsed = parseI2FromCanonicalBinary({ objBytes: raw, pathId: '50', sourceFile: 'resources.assets', scriptMatch: true });
  assert.ok(parsed);
  assert.equal(parsed.hasTouchArray, true);
  assert.equal(parsed.terms.length, 3);

  const entries = extractI2Entries(parsed);
  assert.equal(entries.length, 2, 'Should extract both duplicate English terms separately and skip TermType=1 Font');
  assert.notEqual(entries[0].stableId, entries[1].stableId);

  const upd = applyI2Translations(parsed, {
    'Menu/Play': 'თამაში',
    'HUD/Play': 'ჩართვა',
  });
  const rebuilt = rebuildI2Binary(upd.updatedSource);
  const reparsed = parseI2FromCanonicalBinary({ objBytes: rebuilt, pathId: '50', sourceFile: 'resources.assets', scriptMatch: true });
  assert.ok(reparsed);
  const kaIdx = findI2GeorgianLanguageIndex(reparsed);
  assert.equal(kaIdx, 2);
  assert.equal(reparsed.languages[0].code, 'en');
  assert.equal(reparsed.languages[1].code, 'fr');
  assert.equal(reparsed.languages[2].code, 'ka');
  assert.equal(reparsed.terms[0].languages[0], 'Play');
  assert.equal(reparsed.terms[0].languages[1], 'Jouer');
  assert.equal(reparsed.terms[0].languages[2], 'თამაში');
  assert.equal(reparsed.terms[1].languages[2], 'ჩართვა');
  assert.equal(reparsed.terms[2].languages[0], 'MainFont');
});

test('I2 Localization canonical binary v2.7 (without Touch) preserves trailing suffix bytes losslessly', () => {
  const customSuffix = Uint8Array.from([1, 0, 0, 0, 2, 0, 0, 0, 0xaa, 0xbb, 0xcc, 0xdd]);
  const raw = buildSyntheticI2Binary({
    objectName: 'I2Languages_Scene2',
    withTouchArray: false,
    suffixBytes: customSuffix,
    languages: [{ name: 'English', code: 'en', flags: 0 }],
    terms: [{ term: 'UI/Save', termType: 0, description: '', languages: ['Save Game'], flags: [0], languagesTouch: [] }],
  });

  const parsed = parseI2FromCanonicalBinary({ objBytes: raw, pathId: '77', sourceFile: 'sharedassets1.assets', scriptMatch: true });
  assert.ok(parsed);
  assert.equal(parsed.hasTouchArray, false);
  const upd = applyI2Translations(parsed, { 'UI/Save': 'თამაშის შენახვა' });
  const rebuilt = rebuildI2Binary(upd.updatedSource);
  const reparsed = parseI2FromCanonicalBinary({ objBytes: rebuilt, pathId: '77', sourceFile: 'sharedassets1.assets', scriptMatch: true });
  assert.ok(reparsed);
  assert.equal(reparsed.terms[0].languages[1], 'თამაშის შენახვა');
  assert.deepEqual(reparsed.rawSuffixBytes, customSuffix);
});

test('I2 Localization TypeTree LanguageSourceAsset (nested mSource) round-trips inside SerializedFile with TypeTrees', () => {
  const i2Tree = makeI2TypeTree();
  const i2Obj = {
    m_GameObject: { m_FileID: 0, m_PathID: 0n },
    m_Enabled: 1,
    m_Script: { m_FileID: 0, m_PathID: 10n },
    m_Name: 'I2Languages',
    mSource: {
      CaseInsensitiveTerms: true,
      OnMissingTranslation: 2,
      mTerms: [
        {
          Term: 'Raft/Hook',
          TermType: 0,
          Description: 'Tool name',
          Languages: ['Plastic Hook', 'Plastikhaken'],
          Flags: Uint8Array.from([0, 0]),
          Languages_Touch: ['', ''],
        },
      ],
      mLanguages: [
        { Name: 'English', Code: 'en', Flags: 0 },
        { Name: 'German', Code: 'de', Flags: 0 },
      ],
    },
  };
  const i2Payload = writeObjectByTypeTree(i2Obj, i2Tree, true);
  const i2Parsed = parseI2FromTypeTree({ objBytes: i2Payload, typeTree: i2Tree, pathId: '100', sourceFile: 'resources.assets' });
  assert.ok(i2Parsed);
  assert.equal(i2Parsed.schemaVariant, 'language_source_asset_nested');
  assert.equal(i2Parsed.caseInsensitiveTerms, true);
  assert.equal(i2Parsed.onMissingTranslation, 2);

  const upd = applyI2Translations(i2Parsed, { 'Raft/Hook': 'პლასტმასის კაუჭი' });
  const rebuiltPayload = rebuildI2Binary(upd.updatedSource);
  const reI2 = parseI2FromTypeTree({ objBytes: rebuiltPayload, typeTree: i2Tree, pathId: '100', sourceFile: 'resources.assets' });
  assert.ok(reI2);
  assert.equal(reI2.caseInsensitiveTerms, true);
  assert.equal(reI2.onMissingTranslation, 2);
  assert.equal(reI2.terms[0].languages[1], 'Plastikhaken');
  assert.equal(reI2.terms[0].languages[2], 'პლასტმასის კაუჭი');
});

test('I2 Localization CSV parses quoted commas and appends Georgian column cleanly', () => {
  const csv = [
    'Key,Type,Desc,English [en],German [de]',
    'UI/Hello,Text,Greeting,"Hello, survivor!","Hallo, Überlebender!"',
    'UI/Bye,Text,Farewell,Goodbye,Auf Wiedersehen',
  ].join('\n');
  const parsed = parseI2Csv(csv, 'i2.csv');
  assert.ok(parsed);
  assert.equal(parsed.terms.length, 2);
  assert.equal(parsed.terms[0].languages[0], 'Hello, survivor!');
  const upd = applyI2Translations(parsed, { 'UI/Hello': 'გამარჯობა, გადარჩენილო!' });
  const outCsv = serializeI2Csv(upd.updatedSource);
  const reparsed = parseI2Csv(outCsv, 'i2.csv');
  assert.ok(reparsed);
  assert.equal(reparsed.languages[2].code, 'ka');
  assert.equal(reparsed.terms[0].languages[2], 'გამარჯობა, გადარჩენილო!');
  assert.equal(reparsed.terms[1].languages[1], 'Auf Wiedersehen');
});

test('Generic MonoBehaviour extraction filters technical identifiers and patches strings without altering bool/float/int fields', () => {
  const tree = makeCustomLocTypeTree();
  const payload = writeObjectByTypeTree(
    {
      m_GameObject: { m_FileID: 0, m_PathID: 1n },
      m_Enabled: 1,
      m_Script: { m_FileID: 0, m_PathID: 2n },
      m_Name: 'ForestLocalizationDB',
      isLocked: true,
      displayScale: 2.25,
      versionTag: 99,
      assetPath: 'Assets/Internal/debug.prefab',
      m_Keys: ['ITEM_AXE', 'UI_SAVE'],
      m_Values: ['Stone Axe', 'Save Shelter'],
      dialogueSubtitle: 'Stay near the campfire at night.',
    },
    tree,
    true,
  );

  assert.equal(classifyMonoBehaviourTextCandidate('guid', '123e4567-e89b-12d3-a456-426614174000').classification, 'technical');
  assert.equal(classifyMonoBehaviourTextCandidate('assetPath', 'Assets/UI/menu.prefab').classification, 'technical');
  assert.equal(classifyMonoBehaviourTextCandidate('dialogueSubtitle', 'Stay near the fire.').classification, 'player_facing');

  const extracted = extractMonoBehaviourTextEntries({
    objBytes: payload,
    typeTree: tree,
    sourceFile: 'sharedassets0.assets',
    pathId: '200',
    scriptClassName: 'ForestLocalizationDB',
  });
  const paths = extracted.entries.map((e) => e.fieldPath);
  assert.ok(paths.includes('m_Values[0]'));
  assert.ok(paths.includes('m_Values[1]'));
  assert.ok(paths.includes('dialogueSubtitle'));
  assert.ok(!paths.includes('assetPath'), 'Technical asset path must stay excluded');

  const patched = patchMonoBehaviourByTypeTree({
    objBytes: payload,
    typeTree: tree,
    replacementsByFieldPath: {
      'm_Values[0]': 'ქვის ნაჯახი',
      dialogueSubtitle: 'ღამით კოცონთან დარჩი.',
    },
  });
  assert.equal(patched.appliedCount, 2);

  const decoded = readObjectByTypeTree(patched.bytes, tree, true);
  assert.equal(decoded.value.isLocked, true);
  assert.equal(decoded.value.displayScale, 2.25);
  assert.equal(decoded.value.versionTag, 99);
  assert.equal(decoded.value.assetPath, 'Assets/Internal/debug.prefab');
  assert.deepEqual(decoded.value.m_Values, ['ქვის ნაჯახი', 'Save Shelter']);
  assert.equal(decoded.value.dialogueSubtitle, 'ღამით კოცონთან დარჩი.');
});

test('Mono ECMA-335 and IL2CPP global-metadata.dat inspectors safely validate headers and read localization identifiers', () => {
  assert.equal(inspectMonoAssemblyMetadata(Uint8Array.from([1, 2, 3])).valid, false);

  // Synthetic valid IL2CPP v29 global-metadata.dat header with localization identifiers in string heap
  const strings = Buffer.from('I2.Loc\0LanguageSourceAsset\0UnityEngine.Localization\0TMP_FontAsset\0', 'utf-8');
  const buf = Buffer.alloc(1024 + strings.length);
  buf.writeUInt32LE(0xfab11baf, 0); // magic
  buf.writeInt32LE(29, 4); // version
  buf.writeInt32LE(256, 8); // stringLiteralOffset
  buf.writeInt32LE(80, 12); // stringLiteralCountBytes (10 literals)
  buf.writeInt32LE(256, 24); // stringOffset
  buf.writeInt32LE(strings.length, 28); // stringCountBytes
  buf.writeInt32LE(120, 0x84); // fieldDefs size (10 fields)
  buf.writeInt32LE(440, 0xa4); // typeDefs size (5 types)
  strings.copy(buf, 256);

  const summary = inspectIl2CppGlobalMetadata(buf);
  assert.equal(summary.valid, true);
  assert.equal(summary.version, 29);
  assert.equal(summary.stringLiteralCount, 10);
  assert.equal(summary.typeDefinitionCount, 5);
  assert.ok(summary.sampleLocalizationTypes.includes('I2.Loc'));
  assert.ok(summary.sampleLocalizationTypes.includes('TMP_FontAsset'));

  // Encrypted/corrupted magic must fail gracefully
  const bad = Buffer.alloc(256);
  bad.writeUInt32LE(0xdeadbeef, 0);
  assert.equal(inspectIl2CppGlobalMetadata(bad).valid, false);
});

test('Multi-framework detector and round-trip adapters support RESX, XML, Yarn, Dialogue System, and Firewatch-style flat JSON', () => {
  // RESX / Smart Localization
  const resx = `<root><data name="UI_START" xml:space="preserve"><value>Start Adventure</value><comment>Main button</comment></data></root>`;
  assert.equal(detectUnityLocalizationFramework({ relPath: 'lang.resx', content: resx }).framework, 'resx_language_db');
  assert.equal(parseResxXml(resx)[0].value, 'Start Adventure');
  assert.ok(updateResxXml(resx, { UI_START: 'თავგადასავლის დაწყება' }).includes('თავგადასავლის დაწყება'));

  // Generic XML
  const xml = `<Localization><string name="title">Watchtower</string></Localization>`;
  assert.equal(detectUnityLocalizationFramework({ relPath: 'en.xml', content: xml }).framework, 'xml_language_db');
  assert.equal(parseGenericLanguageXml(xml)[0].key, 'title');
  assert.ok(updateGenericLanguageXml(xml, { title: 'საგუშაგო კოშკი' }).includes('საგუშაგო კოშკი'));

  // Yarn Spinner
  const yarn = `title: Intro\n---\nDelilah: Hey Henry, do you copy? #line:0x1a2b\n-> Loud and clear. #line:0x1a2c\n===`;
  assert.equal(detectUnityLocalizationFramework({ relPath: 'intro.yarn', content: yarn }).framework, 'yarn_spinner');
  const yEntries = parseYarnScript(yarn);
  assert.equal(yEntries.length, 2);
  assert.equal(yEntries[0].speaker, 'Delilah');
  const yOut = updateYarnScript(yarn, { '0x1a2b': 'ჰეი ჰენრი, გესმის ჩემი?' });
  assert.ok(yOut.includes('Delilah: ჰეი ჰენრი, გესმის ჩემი? #line:0x1a2b'));

  // Dialogue System for Unity JSON
  const dsJson = JSON.stringify({
    actors: [{ id: 1, Name: 'Henry' }],
    conversations: [{
      id: 1,
      title: 'Day 1',
      dialogueEntries: [{ id: 5, fields: [{ title: 'Dialogue Text', value: 'Watch out for bears!' }] }],
    }],
  });
  assert.equal(detectUnityLocalizationFramework({ relPath: 'db.json', content: dsJson }).framework, 'dialogue_system');
  const dsEntries = parseDialogueSystemJson(dsJson);
  assert.equal(dsEntries.length, 1);
  const dsOut = updateDialogueSystemJson(dsJson, { [dsEntries[0].key]: 'დათვებს უფრთხილდი!' });
  assert.ok(dsOut.includes('დათვებს უფრთხილდი!'));

  // Firewatch-style flat UTF-8 JSON
  const fwJson = JSON.stringify({ 'Are you there?': 'Are you there?', 'Copy that.': 'Copy that.' });
  assert.equal(detectUnityLocalizationFramework({ relPath: 'Localization/english.json', content: fwJson }).framework, 'flat_json_dictionary');
  const fwEntries = parseFlatLocalizationJson(fwJson);
  assert.equal(fwEntries.length, 2);
  const fwOut = updateFlatLocalizationJson(fwJson, { 'Are you there?': 'მანდ ხარ?' });
  assert.equal(JSON.parse(fwOut)['Are you there?'], 'მანდ ხარ?');
  assert.equal(JSON.parse(fwOut)['Copy that.'], 'Copy that.');
});

test('SQLite localization database extracts read-only and rebuilds safely via copy with verification', () => {
  const tmp = makeTempDir('qartu-unity-sql-');
  const srcDb = path.join(tmp, 'loc.sqlite');
  const dstDb = path.join(tmp, 'out', 'loc.sqlite');
  try {
    const db = new Database(srcDb);
    db.exec('CREATE TABLE strings (key TEXT PRIMARY KEY, en TEXT NOT NULL)');
    db.prepare('INSERT INTO strings (key, en) VALUES (?, ?)').run('MENU_PLAY', 'Play Game');
    db.prepare('INSERT INTO strings (key, en) VALUES (?, ?)').run('MENU_QUIT', 'Quit');
    db.close();

    const extracted = extractSqliteLocalizationRows(srcDb);
    assert.equal(extracted.rows.length, 2);

    const rebuilt = rebuildSqliteLocalizationDb({
      sourceDbPath: srcDb,
      destDbPath: dstDb,
      updates: [{ table: 'strings', keyColumn: 'key', valueColumn: 'en', key: 'MENU_PLAY', value: 'თამაშის დაწყება' }],
    });
    assert.equal(rebuilt.updatedCount, 1);
    assert.equal(rebuilt.verifiedCount, 1);

    // Confirm original remained untouched
    const origCheck = new Database(srcDb, { readonly: true });
    assert.equal((origCheck.prepare('SELECT en FROM strings WHERE key = ?').get('MENU_PLAY') as { en: string }).en, 'Play Game');
    origCheck.close();

    const dstCheck = new Database(dstDb, { readonly: true });
    assert.equal((dstCheck.prepare('SELECT en FROM strings WHERE key = ?').get('MENU_PLAY') as { en: string }).en, 'თამაშის დაწყება');
    assert.equal((dstCheck.prepare('SELECT en FROM strings WHERE key = ?').get('MENU_QUIT') as { en: string }).en, 'Quit');
    dstCheck.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Real TMP Georgian SDF Font Asset generator rasterizes genuine NotoSerifGeorgian outlines with PNG and fallback validation', () => {
  const notoPath = NOTO_GEORGIAN_FIXTURE_PATH;
  assert.ok(fs.existsSync(notoPath), `Portable fixture missing: ${notoPath}`);
  assert.ok(fs.existsSync(NOTO_GEORGIAN_OFL_PATH), `SIL OFL 1.1 notice missing: ${NOTO_GEORGIAN_OFL_PATH}`);
  const winStylePath = path.win32.join('D:\\repo', 'tests', 'fixtures', 'fonts', 'NotoSerifGeorgian-Regular.ttf');
  assert.equal(winStylePath, 'D:\\repo\\tests\\fixtures\\fonts\\NotoSerifGeorgian-Regular.ttf');
  const fontBytes = fs.readFileSync(notoPath);
  const actualSha256 = crypto.createHash('sha256').update(fontBytes).digest('hex');
  assert.equal(actualSha256, NOTO_GEORGIAN_EXPECTED_SHA256, 'Bundled NotoSerifGeorgian-Regular.ttf SHA-256 mismatch');

  const sdf = generateTmpSdfFontAsset(fontBytes, {
    assetName: 'NotoSerifGeorgian-Regular SDF',
    pointSize: 28,
    padding: 4,
    initialAtlasSize: 512,
    maxAtlasSize: 1024,
    translationTexts: ['გამარჯობა სამყარო! „საგუშაგო კოშკი“ — 100%', 'ᲗᲐᲛᲐᲨᲘᲡ ᲓᲐᲬᲧᲔᲑᲐ'],
  });

  assert.equal(sdf.validation.valid, true, `Validation errors: ${sdf.validation.errors.join(', ')}`);
  assert.equal(sdf.validation.mkhedruliCoveragePct, 100, 'Must cover 100% of 33 Mkhedruli letters');
  assert.ok(sdf.validation.atlasHasSdfContrast, 'SDF atlas must contain real contour contrast');
  assert.equal(sdf.validation.invalidGlyphRects, 0);
  assert.equal(sdf.validation.unresolvedCharRefs, 0);
  assert.ok(sdf.atlasPages.length >= 1);
  // Check real PNG magic header
  assert.deepEqual(Array.from(sdf.atlasPages[0].pngBytes.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(sdf.fontAssetJson.m_AtlasPopulationMode, 0);
  assert.equal(sdf.fontAssetJson.m_AtlasRenderMode, 4165);

  const linkedJson = linkTmpFallbackFontAsset(JSON.stringify({ m_Name: 'OriginalGameFont', m_FallbackFontAssetTable: [] }), {
    name: 'NotoSerifGeorgian-Regular SDF',
    guid: 'abcdef0123456789',
  });
  const linkedTwice = linkTmpFallbackFontAsset(linkedJson, {
    name: 'NotoSerifGeorgian-Regular SDF',
    guid: 'abcdef0123456789',
  });
  assert.equal((JSON.parse(linkedTwice).m_FallbackFontAssetTable as unknown[]).length, 1);

  assert.equal(detectTmpTextOverflowRisk('Play', 'თამაშის დაწყება და გაგრძელება').overflowRisk, true);
  assert.equal(detectTmpTextOverflowRisk('Play', 'თამაში').overflowRisk, false);
});

test('End-to-end Raft-like (I2 binary + TMP), Forest-like (TypeTree MonoBehaviour), and Firewatch-like (I2 + external JSON) fixtures rebuild and verify', async () => {
  const adapter = new UnityEngineAdapter();
  const tmpRoot = makeTempDir('qartu-unity-games-');
  const notoPath = NOTO_GEORGIAN_FIXTURE_PATH;

  try {
    // 1. Raft-like: I2 binary LanguageSource in Raft_Data/resources.assets + TMP descriptor + Georgian SDF generation
    const raftDir = path.join(tmpRoot, 'Raft');
    const raftData = path.join(raftDir, 'Raft_Data');
    fs.mkdirSync(raftData, { recursive: true });
    fs.writeFileSync(path.join(raftDir, 'UnityPlayer.dll'), Buffer.alloc(64));
    fs.writeFileSync(path.join(raftDir, 'Raft.exe'), Buffer.alloc(64));
    const raftI2 = buildSyntheticI2Binary({
      objectName: 'I2Languages',
      withTouchArray: true,
      languages: [{ name: 'English', code: 'en', flags: 0 }],
      terms: [
        { term: 'Craft/Hook', termType: 0, description: '', languages: ['Plastic Hook'], flags: [0], languagesTouch: [''] },
        { term: 'Menu/Start', termType: 0, description: '', languages: ['New World'], flags: [0], languagesTouch: [''] },
      ],
    });
    const raftAssets = buildUnitySerializedFile({
      unityVersion: '2021.3.20f1',
      formatVersion: 22,
      textAssets: [],
      extraObjects: [{ pathId: 500n, classId: 114, payload: raftI2 }],
    });
    fs.writeFileSync(path.join(raftData, 'resources.assets'), raftAssets);

    const raftExt = await adapter.extract({ projectId: 'raft_test', gameDir: raftDir });
    const raftHook = raftExt.entries.find((e) => e.sourceKey === 'Craft/Hook');
    assert.ok(raftHook, 'Raft-like I2 term Craft/Hook must be extracted');
    assert.equal(raftHook.sourceText, 'Plastic Hook');

    raftHook.translatedText = 'პლასტმასის კაუჭი';
    raftHook.status = 'verified';
    const raftOut = path.join(tmpRoot, 'raft_out');
    const raftBuild = await adapter.build({
      projectId: 'raft_test',
      gameDir: raftDir,
      outputDir: raftOut,
      entries: [raftHook],
      userFontPathsById: { noto_geo: notoPath },
    });
    assert.equal(raftBuild.validationPassed, true, `Raft build errors: ${raftBuild.errors.join('; ')}`);
    assert.ok(raftBuild.filesCreated.some((f) => f.includes('TMP_Georgian_Fonts/') && f.endsWith('.json')));
    assert.ok(raftBuild.filesCreated.some((f) => f.includes('TMP_Georgian_Fonts/') && f.endsWith('.png')));
    assert.ok(raftBuild.filesCreated.some((f) => f.includes('TMP_Georgian_Fonts/') && f.endsWith('.alpha8')));
    assert.ok(raftBuild.manifest.totalFontChanges >= 1);
    assert.ok(raftBuild.warnings.some((w) => w.includes('awaits integration into binary Unity TMP_FontAsset')));

    // 2. The Forest-like: TypeTree custom MonoBehaviour dictionary inside sharedassets0.assets
    const forestDir = path.join(tmpRoot, 'TheForest');
    const forestData = path.join(forestDir, 'TheForest_Data');
    fs.mkdirSync(forestData, { recursive: true });
    fs.writeFileSync(path.join(forestDir, 'UnityPlayer.dll'), Buffer.alloc(64));
    const mbTree = makeCustomLocTypeTree();
    const mbPayload = writeObjectByTypeTree(
      {
        m_GameObject: { m_FileID: 0, m_PathID: 0n },
        m_Enabled: 1,
        m_Script: { m_FileID: 0, m_PathID: 1n },
        m_Name: 'SurvivalBookDB',
        isLocked: false,
        displayScale: 1.0,
        versionTag: 4,
        assetPath: 'Assets/Book/data.asset',
        m_Keys: ['CHAPTER_1'],
        m_Values: ['Build a Campfire'],
        dialogueSubtitle: 'Find Timmy.',
      },
      mbTree,
      true,
    );
    const msPayload = buildMonoScriptPayload({ className: 'SurvivalBookDB', namespace: 'TheForest' });
    const msTree = buildTypeTree({
      type: 'MonoScript',
      name: 'Base',
      children: [
        { type: 'string', name: 'm_Name' },
        { type: 'int', name: 'm_ExecutionOrder' },
        { type: 'string', name: 'm_ClassName' },
      ],
    }, 22, true);
    const forestAssets = buildUnitySerializedFileWithTypeTrees({
      unityVersion: '2019.4.30f1',
      formatVersion: 22,
      enableTypeTree: true,
      types: [
        { classId: 115, rawTypeTreeBytes: msTree.rawBytes },
        { classId: 114, rawTypeTreeBytes: mbTree.rawBytes },
      ],
      objects: [
        { pathId: 1n, typeId: 0, payload: msPayload },
        { pathId: 2n, typeId: 1, payload: mbPayload },
      ],
    });
    fs.writeFileSync(path.join(forestData, 'sharedassets0.assets'), forestAssets);

    const forestExt = await adapter.extract({ projectId: 'forest_test', gameDir: forestDir });
    const forestSub = forestExt.entries.find((e) => e.sourceText === 'Find Timmy.');
    assert.ok(forestSub, 'The Forest-like custom MonoBehaviour subtitle must be extracted');
    forestSub.translatedText = 'იპოვე ტიმი.';
    forestSub.status = 'verified';

    const forestOut = path.join(tmpRoot, 'forest_out');
    const forestBuild = await adapter.build({
      projectId: 'forest_test',
      gameDir: forestDir,
      outputDir: forestOut,
      entries: [forestSub],
    });
    assert.equal(forestBuild.validationPassed, true, `Forest build errors: ${forestBuild.errors.join('; ')}`);
    const verifyForest = parseUnitySerializedFile(fs.readFileSync(path.join(forestOut, 'TheForest_Data/sharedassets0.assets')));
    assert.equal(verifyForest.header.enableTypeTree, true);

    // 3. Firewatch-like: Mixed I2 binary in resources.assets + external UTF-8 flat JSON dictionary
    const fwDir = path.join(tmpRoot, 'Firewatch');
    const fwData = path.join(fwDir, 'Firewatch_Data');
    const fwLoc = path.join(fwData, 'StreamingAssets', 'Localization');
    fs.mkdirSync(fwLoc, { recursive: true });
    fs.writeFileSync(path.join(fwDir, 'UnityPlayer.dll'), Buffer.alloc(64));
    fs.writeFileSync(path.join(fwData, 'resources.assets'), raftAssets);
    fs.writeFileSync(
      path.join(fwLoc, 'english.json'),
      JSON.stringify({ 'Are you copy, Henry?': 'Are you copy, Henry?' }, null, 2),
      'utf-8',
    );

    const fwExt = await adapter.extract({ projectId: 'fw_test', gameDir: fwDir });
    const fwI2Entry = fwExt.entries.find((e) => e.sourceKey === 'Menu/Start');
    const fwJsonEntry = fwExt.entries.find((e) => e.sourceText === 'Are you copy, Henry?');
    assert.ok(fwI2Entry && fwJsonEntry, 'Firewatch-like mixed game must extract BOTH I2 binary and external JSON');
    fwI2Entry.translatedText = 'ახალი სამყარო';
    fwI2Entry.status = 'verified';
    fwJsonEntry.translatedText = 'გესმის ჩემი, ჰენრი?';
    fwJsonEntry.status = 'verified';

    const fwOut = path.join(tmpRoot, 'fw_out');
    const fwBuild = await adapter.build({
      projectId: 'fw_test',
      gameDir: fwDir,
      outputDir: fwOut,
      entries: [fwI2Entry, fwJsonEntry],
    });
    assert.equal(fwBuild.validationPassed, true, `Firewatch build errors: ${fwBuild.errors.join('; ')}`);
    assert.equal(fwBuild.manifest.files.length, 2);

    // 4. Confirm new KB entries seed cleanly into QartuDatabase without wiping existing data
    const db = new QartuDatabase(path.join(tmpRoot, 'kb_test_dir'));
    try {
      await db.init();
      const kbIds = db.getKnowledgeBase().map((k) => k.id);
      assert.ok(kbIds.includes('kb_unity_i2_localization'));
      assert.ok(kbIds.includes('kb_unity_monobehaviour_typetree'));
      assert.ok(kbIds.includes('kb_unity_tmp_sdf_generator'));
      assert.ok(kbIds.includes('kb_unity_extra_frameworks'));
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Unity adapter distinguishes optional no-font build, missing explicit font path, and invalid font bytes', async () => {
  const adapter = new UnityEngineAdapter();
  const tmpRoot = makeTempDir('qartu-unity-font-diag-');

  try {
    const gameDir = path.join(tmpRoot, 'FontDiagGame');
    const dataDir = path.join(gameDir, 'FontDiagGame_Data');
    const locDir = path.join(dataDir, 'StreamingAssets', 'Localization');
    fs.mkdirSync(locDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'UnityPlayer.dll'), Buffer.alloc(64));
    fs.writeFileSync(path.join(locDir, 'en.json'), JSON.stringify({ Start: 'Start Game' }), 'utf-8');

    const ext = await adapter.extract({ projectId: 'font_diag', gameDir });
    const entry = ext.entries.find((e) => e.sourceText === 'Start Game');
    assert.ok(entry);
    entry.translatedText = 'თამაშის დაწყება';
    entry.status = 'verified';

    // 1. Optional no-font build: no missing/invalid font warning, no TMP outputs
    const noFontBuild = await adapter.build({
      projectId: 'font_diag',
      gameDir,
      outputDir: path.join(tmpRoot, 'out_no_font'),
      entries: [entry],
    });
    assert.equal(noFontBuild.validationPassed, true);
    assert.equal(noFontBuild.manifest.totalFontChanges, 0);
    assert.equal(noFontBuild.warnings.some((w) => /missing|invalid|TMP SDF/i.test(w)), false);

    // 2. Explicit missing font path: reported clearly while preserving translation build
    const missingFontPath = path.join(tmpRoot, 'nonexistent', 'MissingGeorgian.ttf');
    const missingBuild = await adapter.build({
      projectId: 'font_diag',
      gameDir,
      outputDir: path.join(tmpRoot, 'out_missing_font'),
      entries: [entry],
      userFontPathsById: { missing_id: missingFontPath },
    });
    assert.equal(missingBuild.validationPassed, true);
    assert.equal(missingBuild.manifest.totalFontChanges, 0);
    assert.ok(
      missingBuild.warnings.some((w) => w.includes('missing') && w.includes('missing_id') && w.includes('MissingGeorgian.ttf')),
      `Expected missing font warning, got: ${missingBuild.warnings.join(' | ')}`,
    );

    // 3. Invalid font bytes: reported clearly without fabricating TMP output
    const badFontPath = path.join(tmpRoot, 'corrupt.ttf');
    fs.writeFileSync(badFontPath, Buffer.from('not a real font file!'));
    const badBuild = await adapter.build({
      projectId: 'font_diag',
      gameDir,
      outputDir: path.join(tmpRoot, 'out_bad_font'),
      entries: [entry],
      userFontPathsById: { corrupt_id: badFontPath },
    });
    assert.equal(badBuild.validationPassed, true);
    assert.equal(badBuild.manifest.totalFontChanges, 0);
    assert.ok(
      badBuild.warnings.some((w) => w.includes('corrupt.ttf') && w.includes('corrupt_id')),
      `Expected invalid font warning, got: ${badBuild.warnings.join(' | ')}`,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
