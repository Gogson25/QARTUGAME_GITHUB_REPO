import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  autoAnalyzeAndExtractGame,
  selectArchiveLocalizationTargetsDetailed,
} from '../electron/services/autoExtractPipeline.js';
import {
  buildLocalizationTargetInventory,
  classifyAssetOwnership,
} from '../electron/services/locresTargetDiscovery.js';
import {
  deduplicateLocEntries,
  shouldIncludeEntryInPrimaryQueue,
  validateExtractedLocEntry,
} from '../src/shared/parsers/locEntryValidator.js';
import { ueStrCrc32, writeLocresOptimizedV3 } from '../src/shared/parsers/locresParser.js';
import type { ArchiveEntry, ExtractionResourceReport, TranslationEntry } from '../src/shared/types.js';

function makeArchiveEntry(relPath: string): ArchiveEntry {
  return {
    path: relPath,
    name: path.posix.basename(relPath),
    directory: path.posix.dirname(relPath),
    sizeBytes: 2048,
    compressed: false,
    extension: path.posix.extname(relPath),
  };
}

function makeFakeUeHelperTool(toolsDir: string, fixtureEntries: unknown[]): void {
  const ueDir = path.join(toolsDir, 'uehelper');
  fs.mkdirSync(ueDir, { recursive: true });
  const fixturePath = path.join(ueDir, 'fixture_entries.json');
  fs.writeFileSync(
    fixturePath,
    JSON.stringify({
      ok: true,
      examinedAssets: 18,
      parsedAssets: 18,
      entryCount: fixtureEntries.length,
      entries: fixtureEntries,
      warnings: [],
    }),
  );

  // On Linux, create an executable node script shim named QartuUeHelper.exe (or QartuUeHelper)
  const exeName = process.platform === 'win32' ? 'QartuUeHelper.exe' : 'QartuUeHelper';
  const exePath = path.join(ueDir, exeName);
  const script = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const cmd = args[0];
if (cmd === '--version') {
  console.log('QartuUeHelper 1.2.0 (mock-fixture)');
  process.exit(0);
}
if (cmd === 'extract-strings') {
  const outputJson = args[2];
  const hasNormal = args.includes('--include-normal-exports');
  const raw = JSON.parse(fs.readFileSync(${JSON.stringify(fixturePath)}, 'utf-8'));
  const filtered = hasNormal ? raw.entries : raw.entries.filter((e) => e.assetClass === 'StringTable' || e.assetClass === 'DataTable');
  fs.mkdirSync(path.dirname(outputJson), { recursive: true });
  fs.writeFileSync(outputJson, JSON.stringify({ ...raw, entryCount: filtered.length, entries: filtered }));
  console.log(JSON.stringify({ ok: true, examinedAssets: raw.examinedAssets, parsedAssets: raw.parsedAssets, entryCount: filtered.length, outputJson }));
  process.exit(0);
}
if (cmd === 'scan-archive-fonts') {
  const outputJson = args[2];
  fs.mkdirSync(path.dirname(outputJson), { recursive: true });
  fs.writeFileSync(outputJson, JSON.stringify({ ok: true, fonts: [], warnings: [] }));
  console.log(JSON.stringify({ ok: true, fontAssetCount: 0, outputJson }));
  process.exit(0);
}
console.log(JSON.stringify({ ok: true, files: [] }));
`;
  fs.writeFileSync(exePath, script, { mode: 0o755 });
  fs.chmodSync(exePath, 0o755);
}

function makeTempLocresEntries(prefix: string, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const value = `${prefix} engine boilerplate string number ${i + 1}`;
    return {
      namespace: prefix,
      key: `${prefix}_KEY_${i + 1}`,
      value,
      sourceStringHash: ueStrCrc32(value),
    };
  });
}

test('Scenario 1 & 3 & 4 & 5 & 6: End-to-end localization_and_fonts extracts ~454 game FText/NormalExport/StringTable/DataTable entries alongside 20,323 Engine/plugin .locres entries without full_advanced', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-ue-mr-'));
  try {
    const gameDir = path.join(tmp, 'Game');
    const toolsDir = path.join(tmp, 'Tools');
    const workspaceRoot = path.join(tmp, 'Workspace');
    fs.mkdirSync(workspaceRoot, { recursive: true });

    // Create 4 Engine/engine-plugin .locres files totaling 20,323 entries (NO Game.locres!)
    const engineTargets: Array<{ rel: string; ns: string; count: number }> = [
      { rel: 'Engine/Content/Localization/Engine/en/Engine.locres', ns: 'Engine', count: 16200 },
      { rel: 'Engine/Plugins/Online/OnlineSubsystem/Content/Localization/OnlineSubsystem/en/OnlineSubsystem.locres', ns: 'OnlineSubsystem', count: 1500 },
      { rel: 'Engine/Plugins/Online/OnlineSubsystemSteam/Content/Localization/OnlineSubsystemSteam/en/OnlineSubsystemSteam.locres', ns: 'OnlineSubsystemSteam', count: 1323 },
      { rel: 'Engine/Plugins/Online/OnlineSubsystemUtils/Content/Localization/OnlineSubsystemUtils/en/OnlineSubsystemUtils.locres', ns: 'OnlineSubsystemUtils', count: 1300 },
    ];
    for (const t of engineTargets) {
      const abs = path.join(gameDir, t.rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, writeLocresOptimizedV3(makeTempLocresEntries(t.ns, t.count)));
    }

    // Add loose game-owned .uasset placeholders (Blueprints, Widgets, StringTables, DataTables)
    const uassetRels = [
      'SampleNarrative/Content/Blueprints/BP_JournalEntry.uasset',
      'SampleNarrative/Content/Widgets/WBP_Subtitles.uasset',
      'SampleNarrative/Content/Localization/ST_UI.uasset',
      'SampleNarrative/Content/Data/DT_Dialogue.uasset',
    ];
    for (const rel of uassetRels) {
      const abs = path.join(gameDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, Buffer.from('FAKE_UASSET_HEADER'));
    }

    // Also add an Unreal Engine marker file so gameDetector sees a valid UE game structure
    fs.writeFileSync(path.join(gameDir, 'SampleNarrative.uproject'), JSON.stringify({ FileVersion: 3, EngineAssociation: '4.19' }));

    // Create 454 meaningful synthetic game-owned entries spanning NormalExport FText (Base + None), StringTable, DataTable
    // plus 2 speculative FString entries (should NOT be promoted to primary queue)
    // plus 1 Engine FText entry (should be excluded!)
    const fixtureEntries: unknown[] = [];
    for (let i = 1; i <= 300; i += 1) {
      fixtureEntries.push({
        id: `ft_${i}`,
        namespace: 'StoryDialogue',
        key: `BP_JournalEntry.Text_${i}::HEX${i}`,
        sourceText: `Synthetic narrative dialogue line number ${i} from the attic diary.`,
        assetClass: 'NormalExport',
        filePath: 'SampleNarrative/Content/Blueprints/BP_JournalEntry.uasset',
        sourceKind: 'ftext',
        historyType: 'Base',
        exportClass: 'BlueprintGeneratedClass',
        objectPath: 'Default__BP_JournalEntry_C',
        owningPackage: 'SampleNarrative/Content/Blueprints/BP_JournalEntry.uasset',
      });
    }
    for (let i = 1; i <= 80; i += 1) {
      fixtureEntries.push({
        id: `wbp_${i}`,
        namespace: 'MenuUI',
        key: `WBP_Subtitles.Label_${i}`,
        sourceText: `Subtitle interface prompt option ${i}`,
        assetClass: 'NormalExport',
        filePath: 'SampleNarrative/Content/Widgets/WBP_Subtitles.uasset',
        sourceKind: 'ftext',
        historyType: 'None',
        exportClass: 'WidgetBlueprintGeneratedClass',
        objectPath: 'TextBlock_Prompt',
        owningPackage: 'SampleNarrative/Content/Widgets/WBP_Subtitles.uasset',
      });
    }
    for (let i = 1; i <= 40; i += 1) {
      fixtureEntries.push({
        id: `st_${i}`,
        namespace: 'UI',
        key: `UI_KEY_${i}`,
        sourceText: `Interface button text ${i}`,
        assetClass: 'StringTable',
        filePath: 'SampleNarrative/Content/Localization/ST_UI.uasset',
        sourceKind: 'string_table',
      });
    }
    for (let i = 1; i <= 34; i += 1) {
      fixtureEntries.push({
        id: `dt_${i}`,
        namespace: 'DT_Dialogue',
        key: `Row_${i}.Subtitle`,
        sourceText: `Voice subtitle line ${i} remembered from that afternoon.`,
        assetClass: 'DataTable',
        filePath: 'SampleNarrative/Content/Data/DT_Dialogue.uasset',
        sourceKind: 'data_table',
      });
    }
    // Speculative FString debug strings — must stay OUT of primary queue
    fixtureEntries.push({
      id: 'fs_1',
      namespace: 'Debug',
      key: 'BP_JournalEntry.DebugTag',
      sourceText: 'Internal actor spawn marker tag',
      assetClass: 'NormalExport',
      filePath: 'SampleNarrative/Content/Blueprints/BP_JournalEntry.uasset',
      sourceKind: 'fstring',
    });
    // Engine-owned FText — must stay EXCLUDED
    fixtureEntries.push({
      id: 'eng_ft',
      namespace: 'EngineInternal',
      key: 'EngineWidget.ErrorText',
      sourceText: 'Default Slate engine debug label',
      assetClass: 'NormalExport',
      filePath: 'Engine/Content/Slate/Common/ErrorWidget.uasset',
      sourceKind: 'ftext',
      historyType: 'Base',
    });

    makeFakeUeHelperTool(toolsDir, fixtureEntries);

    // Run in DEFAULT localization_and_fonts profile WITHOUT explicit sourceLanguage (missing culture metadata!)
    const result = await autoAnalyzeAndExtractGame({
      projectId: 'proj_ue_mr_test',
      gameDir,
      toolsDir,
      workspaceRoot,
      profile: 'localization_and_fonts',
    });

    // Verify all 454 valid game-owned entries were extracted and promoted in NORMAL mode!
    assert.equal(result.entries.length, 454, `Expected 454 game entries, got ${result.entries.length}`);
    assert.equal(result.summary.extractionOutcome, 'game_text_extracted');
    assert.equal(result.summary.counts.ftextEntries, 381); // 300 + 80 + 1 engine
    assert.equal(result.summary.counts.normalExportFtextEntries, 380); // 300 + 80 game NormalExports
    assert.equal(result.summary.counts.stringTableEntries, 40);
    assert.equal(result.summary.counts.dataTableEntries, 34);
    assert.equal(result.summary.counts.fstringEntries, 1);
    assert.equal(result.summary.ownershipBreakdown?.gameAccepted, 454);
    assert.ok(result.summary.counts.rawDiagnosticCandidates! >= 2); // FString + engine FText kept out of primary

    // Ensure NO Engine / OnlineSubsystem boilerplate leaked into the primary queue!
    assert.equal(
      result.entries.some((e) => e.filePath.toLowerCase().startsWith('engine/')),
      false,
      'Engine or Engine plugin strings must never enter the primary queue',
    );
    // Ensure FString did NOT leak into the primary queue!
    assert.equal(
      result.entries.some((e) => e.sourceKind === 'fstring'),
      false,
      'Speculative FString entries must not leak into the primary queue',
    );
    // Ensure missing culture metadata did NOT block extraction and stayed honestly 'unknown'
    assert.equal(result.summary.cultureStatus, 'unknown');
    assert.ok(result.entries.every((e) => e.sourceCulture === 'unknown'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Scenario 2: Multi-target game without Game.locres inventories UI, Dialogue, and Common cleanly', () => {
  const mkReport = (id: string, target: string, internalPath: string, count: number): ExtractionResourceReport => ({
    id,
    archivePath: 'pakchunk0-WindowsNoEditor.pak',
    internalPath,
    detectedLanguage: 'en',
    isEngineResource: false,
    localizationTarget: target,
    ownership: 'game',
    resourceType: 'LOCALIZATION_RESOURCE',
    parserUsed: 'parseLocres',
    rawEntriesFound: count,
    validEntriesCount: count,
    duplicateCount: 0,
    invalidCount: 0,
    status: 'parsed',
    includedInMainTable: true,
    warnings: [],
    errors: [],
  });

  const inv = buildLocalizationTargetInventory([
    mkReport('r1', 'UI', 'MyGame/Content/Localization/UI/en/UI.locres', 110),
    mkReport('r2', 'Dialogue', 'MyGame/Content/Localization/Dialogue/en/Dialogue.locres', 290),
    mkReport('r3', 'Common', 'MyGame/Content/Localization/Common/en/Common.locres', 54),
  ]);

  assert.equal(inv.hasGameOwnedTargets, true);
  assert.equal(inv.hasEngineOnlyTargets, false);
  assert.deepEqual(inv.uniqueTargetNames, ['Common', 'Dialogue', 'UI']);
  assert.ok(inv.diagnosticWarnings.some((w) => w.includes('Game.locres not present')));
});

test('Scenario 7 & 8: Mount points and multi-signal ownership distinguish engine, engine_plugin, game-referenced third_party_plugin, and ambiguous filenames', () => {
  assert.equal(
    classifyAssetOwnership({
      internalPath: 'Content/Localization/Game/en/Game.locres',
      mountPoint: '../../../MyGame/',
    }).ownership,
    'game',
  );
  assert.equal(
    classifyAssetOwnership({
      internalPath: '/Game/Blueprints/BP_Note.uasset',
    }).ownership,
    'game',
  );
  assert.equal(
    classifyAssetOwnership({
      internalPath: 'Engine/Content/Localization/Engine/en/Engine.locres',
    }).ownership,
    'engine',
  );
  assert.equal(
    classifyAssetOwnership({
      internalPath: 'Engine/Plugins/Online/OnlineSubsystemSteam/Content/Localization/OnlineSubsystemSteam/en/OnlineSubsystemSteam.locres',
    }).ownership,
    'engine_plugin',
  );
  assert.equal(
    classifyAssetOwnership({
      internalPath: 'MyGame/Plugins/OnlineSubsystemSteam/Content/Localization/OnlineSubsystemSteam/en/OnlineSubsystemSteam.locres',
    }).ownership,
    'engine_plugin',
  );
  assert.equal(
    classifyAssetOwnership({
      internalPath: 'MyGame/Plugins/DialogueSystem/Content/Blueprints/BP_Convo.uasset',
      referencedByGameAssets: true,
    }).ownership,
    'third_party_plugin',
  );
  // Ambiguous filename Engine.locres sitting inside game content is NOT blindly classified by filename alone!
  assert.equal(
    classifyAssetOwnership({
      internalPath: 'MyGame/Content/Localization/Custom/en/Engine.locres',
    }).ownership,
    'unknown',
  );
});

test('Scenario 9: Identical text under distinct keys is preserved, exact duplicates removed, invalid entries rejected, and unknown culture retained', () => {
  const mkEntry = (id: string, key: string, text: string, extra?: Partial<TranslationEntry>): TranslationEntry => ({
    id,
    projectId: 'p1',
    sourceKey: key,
    namespace: 'UI',
    sourceText: text,
    translatedText: '',
    sourceLang: 'en',
    sourceCulture: 'unknown',
    targetLang: 'ka',
    filePath: 'MyGame/Content/Widgets/WBP_Menu.uasset',
    assetType: 'uasset',
    category: 'ui',
    status: 'untranslated',
    translationSource: 'none',
    aiGenerated: false,
    bookmarked: false,
    tags: ['ftext_normal_export'],
    notes: '',
    validationWarnings: [],
    lastModified: new Date().toISOString(),
    sourceKind: 'ftext',
    ownership: 'game',
    ...extra,
  });

  const deduped = deduplicateLocEntries([
    mkEntry('1', 'BTN_CONFIRM_A', 'Close'),
    mkEntry('2', 'BTN_CONFIRM_B', 'Close'), // same text, distinct key -> PRESERVE!
    mkEntry('3', 'BTN_CONFIRM_A', 'Close'), // exact duplicate -> REMOVE!
  ]);
  assert.equal(deduped.unique.length, 2);
  assert.equal(deduped.duplicateCount, 1);

  assert.equal(validateExtractedLocEntry({ namespace: 'UI', key: 'K1', sourceText: '/Game/Meshes/SM_Chair', assetType: 'uasset' }).valid, false);
  assert.equal(validateExtractedLocEntry({ namespace: 'UI', key: 'K2', sourceText: 'K2Node_CallFunction_0', assetType: 'uasset' }).valid, false);
  assert.equal(validateExtractedLocEntry({ namespace: 'UI', key: 'K3', sourceText: '   ', assetType: 'uasset' }).valid, false);
  assert.equal(validateExtractedLocEntry({ namespace: 'UI', key: 'K4', sourceText: 'Read the letter on the desk.', assetType: 'uasset' }).valid, true);

  // Unknown culture + verified game FText must be INCLUDED in normal localization_and_fonts mode!
  assert.equal(
    shouldIncludeEntryInPrimaryQueue(mkEntry('1', 'K1', 'Hello'), 'unknown', 'localization_and_fonts').include,
    true,
  );
  // Engine plugin FText must be EXCLUDED!
  assert.equal(
    shouldIncludeEntryInPrimaryQueue(
      mkEntry('2', 'K2', 'Steam Overlay', { ownership: 'engine_plugin', filePath: 'Engine/Plugins/Online/OnlineSubsystemSteam/Test.uasset' }),
      'en',
      'localization_and_fonts',
    ).include,
    false,
  );
  // Speculative FString must be EXCLUDED!
  assert.equal(
    shouldIncludeEntryInPrimaryQueue(
      mkEntry('3', 'K3', 'DebugTag', { sourceKind: 'fstring' }),
      'en',
      'localization_and_fonts',
    ).include,
    false,
  );
});

test('Scenario 10: Adaptive selective archive extraction prioritizes locres/fonts/tables over Blueprints and reports skipped cap items honestly', () => {
  const entries: ArchiveEntry[] = [
    makeArchiveEntry('MyGame/Content/Localization/UI/en/UI.locres'),
    makeArchiveEntry('MyGame/Content/Localization/UI/UI.locmeta'),
    makeArchiveEntry('MyGame/Content/Fonts/MainFont.ufont'),
    makeArchiveEntry('MyGame/Content/Data/DT_Subtitles.uasset'),
    makeArchiveEntry('MyGame/Content/Textures/T_WallAlbedo.uasset'),
    makeArchiveEntry('MyGame/Content/Materials/M_FloorWood.uasset'),
    makeArchiveEntry('MyGame/Content/Meshes/SM_Desk.uasset'),
    ...Array.from({ length: 20 }, (_, i) =>
      makeArchiveEntry(`MyGame/Content/Blueprints/BP_Interactable_${String(i).padStart(2, '0')}.uasset`),
    ),
  ];

  const adaptive = selectArchiveLocalizationTargetsDetailed(entries, 10, 'localization_and_fonts', {
    includeGameAssets: true,
    mountPoint: '../../../',
  });

  // High-priority items must NEVER be starved by Blueprints!
  assert.ok(adaptive.selected.includes('MyGame/Content/Localization/UI/en/UI.locres'));
  assert.ok(adaptive.selected.includes('MyGame/Content/Localization/UI/UI.locmeta'));
  assert.ok(adaptive.selected.includes('MyGame/Content/Fonts/MainFont.ufont'));
  assert.ok(adaptive.selected.includes('MyGame/Content/Data/DT_Subtitles.uasset'));
  // Heavy non-text assets must stay excluded!
  assert.equal(adaptive.selected.some((p) => p.includes('/Textures/') || p.includes('/Materials/') || p.includes('/Meshes/')), false);
  // Overflowing Blueprints are explicitly returned in skipped, never silently dropped!
  assert.equal(adaptive.selected.length, 10);
  assert.ok(adaptive.skipped.length > 0);
  assert.equal(adaptive.totalMatched, adaptive.selected.length + adaptive.skipped.length);
});
