import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  autoAnalyzeAndExtractGame,
  classifyArchiveEntryForExtraction,
  isBlueprintPackagePath,
  normalizeVirtualArchivePath,
  selectArchiveLocalizationTargetsDetailed,
} from '../electron/services/autoExtractPipeline.js';
import type { UeHelperStringEntry } from '../electron/services/locToolService.js';
import { ueStrCrc32, writeLocresOptimizedV3 } from '../src/shared/parsers/locresParser.js';
import type { ArchiveEntry } from '../src/shared/types.js';

function makeArchiveEntry(relPath: string): ArchiveEntry {
  const clean = relPath.replace(/\\/g, '/');
  return {
    path: clean,
    name: path.posix.basename(clean),
    directory: path.posix.dirname(clean),
    sizeBytes: 4096,
    compressed: false,
    extension: path.posix.extname(clean).toLowerCase(),
  };
}

test('normalizeVirtualArchivePath & isBlueprintPackagePath handle mount points, relative prefixes, and nested Blueprint trees', () => {
  assert.equal(
    normalizeVirtualArchivePath('../../../SampleProject/Content/Blueprints/Objects/Note.uexp'),
    'SampleProject/Content/Blueprints/Objects/Note.uexp',
  );
  assert.equal(
    normalizeVirtualArchivePath('Blueprints\\Room\\DiaryActor.uasset', '../../../SampleProject/Content'),
    'SampleProject/Content/Blueprints/Room/DiaryActor.uasset',
  );
  assert.equal(
    normalizeVirtualArchivePath('Engine/Content/Blueprints/BaseActor.uasset', '../../../SampleProject/Content'),
    'Engine/Content/Blueprints/BaseActor.uasset',
  );
  assert.equal(
    isBlueprintPackagePath('../../../SampleProject/Content/Blueprints/Objects/Note.uasset'),
    true,
  );
  assert.equal(
    isBlueprintPackagePath('SampleProject/Content/CustomFolder/BP_Inspectable.uexp'),
    true,
  );
  assert.equal(
    isBlueprintPackagePath('SampleProject/Content/Textures/T_WallAlbedo.uasset'),
    false,
  );
});

test('localization_and_fonts selects nested Blueprint .uasset/.uexp packages without keyword filenames or full_advanced', () => {
  const entries = [
    // Nested Blueprints with NO Localization / Dialogue / Subtitle / Text keywords in filenames
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Room/DeskNote.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Room/DeskNote.uexp'),
    // Single-letter prefixed Blueprints inside Blueprints/ must NOT be dropped
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Triggers/M_IntroSequence.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Triggers/M_IntroSequence.uexp'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Actors/A_AtticDoor.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Actors/A_AtticDoor.uexp'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/State/S_JournalState.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/State/S_JournalState.uexp'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Props/P_Letter.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Props/P_Letter.uexp'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/UI/T_Overlay.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/UI/T_Overlay.uexp'),
    // Engine Blueprints must STAY excluded
    makeArchiveEntry('Engine/Content/Blueprints/DefaultPawn.uasset'),
    makeArchiveEntry('Engine/Content/Blueprints/DefaultPawn.uexp'),
    makeArchiveEntry('Engine/Plugins/Online/OnlineSubsystem/Content/Blueprints/OS_Helper.uasset'),
    makeArchiveEntry('Engine/Plugins/Online/OnlineSubsystem/Content/Blueprints/OS_Helper.uexp'),
    // Heavy binary assets must STAY excluded
    makeArchiveEntry('../../../SampleProj/Content/Textures/T_Floor.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Textures/T_Floor.uexp'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Materials/MI_Glass.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/Blueprints/Materials/MI_Glass.uexp'),
    makeArchiveEntry('../../../SampleProj/Content/StaticMeshes/SM_Desk.uasset'),
    makeArchiveEntry('../../../SampleProj/Content/StaticMeshes/SM_Desk.uexp'),
  ];

  const sel = selectArchiveLocalizationTargetsDetailed(entries, 100, 'localization_and_fonts', {
    includeGameAssets: true,
  });
  assert.equal(sel.selected.length, 12, `Expected 6 Blueprint .uasset/.uexp pairs (12 files), got ${sel.selected.length}: ${sel.selected.join(', ')}`);
  assert.equal(sel.skipped.length, 0);
  assert.equal(sel.selected.some((p) => p.toLowerCase().includes('engine/')), false);
  assert.equal(sel.selected.some((p) => p.toLowerCase().includes('t_floor')), false);
  assert.equal(sel.selected.some((p) => p.toLowerCase().includes('mi_glass')), false);
  assert.equal(sel.selected.some((p) => p.toLowerCase().includes('sm_desk')), false);
});

test('Atomic .uasset/.uexp pairing never splits a package pair when a batch cap is reached', () => {
  const entries = [
    makeArchiveEntry('Game/Content/Blueprints/Alpha.uasset'),
    makeArchiveEntry('Game/Content/Blueprints/Alpha.uexp'),
    makeArchiveEntry('Game/Content/Blueprints/Beta.uasset'),
    makeArchiveEntry('Game/Content/Blueprints/Beta.uexp'),
    makeArchiveEntry('Game/Content/Blueprints/Gamma.uasset'),
    makeArchiveEntry('Game/Content/Blueprints/Gamma.uexp'),
  ];

  // Odd cap (3) must select only 1 complete pair (2 files) and skip the other 2 complete pairs (4 files)
  const sel = selectArchiveLocalizationTargetsDetailed(entries, 3, 'localization_and_fonts', {
    includeGameAssets: true,
  });
  assert.equal(sel.selected.length, 2, 'Odd cap must not split Alpha/Beta .uasset/.uexp pair');
  assert.equal(sel.skipped.length, 4);
  assert.deepEqual(sel.selected, [
    'Game/Content/Blueprints/Alpha.uasset',
    'Game/Content/Blueprints/Alpha.uexp',
  ]);

  // Cap smaller than a single pair (1) must skip the pair cleanly rather than extracting only .uasset
  const tinyCap = selectArchiveLocalizationTargetsDetailed(entries, 1, 'localization_and_fonts', {
    includeGameAssets: true,
  });
  assert.equal(tinyCap.selected.length, 0);
  assert.equal(tinyCap.skipped.length, 6);
});

test('classifyArchiveEntryForExtraction rejects Engine/Plugins and retains game Blueprints even with mountPoint', () => {
  const bpEntry = makeArchiveEntry('Blueprints/Story/ClosetDoor.uexp');
  const bpCls = classifyArchiveEntryForExtraction(
    bpEntry,
    'localization_and_fonts',
    new Set(),
    new Set(),
    { mountPoint: '../../../SampleProj/Content', includeGameAssets: true },
  );
  assert.equal(bpCls.include, true);
  assert.equal(bpCls.reason, 'blueprint_package_uasset');

  const engEntry = makeArchiveEntry('Engine/Content/Blueprints/DebugCamera.uexp');
  const engCls = classifyArchiveEntryForExtraction(
    engEntry,
    'localization_and_fonts',
    new Set(),
    new Set(),
    { mountPoint: '../../../SampleProj/Content' },
  );
  assert.equal(engCls.include, false);
  assert.equal(engCls.reason, 'engine_non_localization_asset');
});

test('Blueprint diagnostics report packages, .uasset/.uexp pairs, exports, FText, EX_TextConst, rejections, dedupes, and failed paths', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-ue-bp-diag-'));
  try {
    const gameDir = path.join(tmp, 'Game');
    const toolsDir = path.join(tmp, 'Tools');
    const workspaceRoot = path.join(tmp, 'Workspace');
    fs.mkdirSync(workspaceRoot, { recursive: true });
    fs.mkdirSync(toolsDir, { recursive: true });

    // Small 3-string game .locres file (simulates the real-world scenario where Pass 1 finds 3 strings!)
    const tinyLocresAbs = path.join(gameDir, 'SampleNarrative/Content/Localization/UI/en/UI.locres');
    fs.mkdirSync(path.dirname(tinyLocresAbs), { recursive: true });
    fs.writeFileSync(
      tinyLocresAbs,
      writeLocresOptimizedV3([
        { namespace: 'UI', key: 'START', value: 'Play', sourceStringHash: ueStrCrc32('Play') },
        { namespace: 'UI', key: 'QUIT', value: 'Exit', sourceStringHash: ueStrCrc32('Exit') },
        { namespace: 'UI', key: 'BACK', value: 'Back', sourceStringHash: ueStrCrc32('Back') },
      ]),
    );

    // Loose Blueprint .uasset + .uexp pairs (no Localization/Dialogue/Subtitle/Text keywords in names!)
    const bpFiles = [
      'SampleNarrative/Content/Blueprints/Room/DeskNote.uasset',
      'SampleNarrative/Content/Blueprints/Room/DeskNote.uexp',
      'SampleNarrative/Content/Blueprints/Triggers/M_Intro.uasset',
      'SampleNarrative/Content/Blueprints/Triggers/M_Intro.uexp',
      'SampleNarrative/Content/Blueprints/Corrupt/BrokenActor.uasset',
    ];
    for (const rel of bpFiles) {
      const abs = path.join(gameDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, Buffer.from('COOKED_UE_STUB'));
    }
    fs.writeFileSync(
      path.join(gameDir, 'SampleNarrative.uproject'),
      JSON.stringify({ FileVersion: 3, EngineAssociation: '4.19' }),
    );

    const bpEntries: UeHelperStringEntry[] = [
      // NormalExport FText
      {
        id: 'bp_1',
        namespace: 'DeskNote',
        key: 'TextBlock_0.Text::KEY1',
        sourceText: 'The key was hidden behind the old mirror.',
        assetClass: 'NormalExport',
        filePath: 'SampleNarrative/Content/Blueprints/Room/DeskNote.uasset',
        sourceKind: 'ftext',
        historyType: 'Base',
        exportClass: 'TextBlock',
        objectPath: 'TextBlock_0',
      },
      // Kismet EX_TextConst from FunctionExport
      {
        id: 'bp_2',
        namespace: 'Intro',
        key: 'ExecuteUbergraph_M_Intro.EX_TextConst[0]::KEY2',
        sourceText: 'She left this room twenty years ago.',
        assetClass: 'NormalExport',
        filePath: 'SampleNarrative/Content/Blueprints/Triggers/M_Intro.uasset',
        sourceKind: 'ftext',
        historyType: 'ScriptText:LocalizedText',
        exportClass: 'FunctionExport',
        objectPath: 'ExecuteUbergraph_M_Intro',
      },
      // Exact duplicate of bp_2 (should be counted in deduplicatedCount)
      {
        id: 'bp_3',
        namespace: 'Intro',
        key: 'ExecuteUbergraph_M_Intro.EX_TextConst[0]::KEY2',
        sourceText: 'She left this room twenty years ago.',
        assetClass: 'NormalExport',
        filePath: 'SampleNarrative/Content/Blueprints/Triggers/M_Intro.uasset',
        sourceKind: 'ftext',
        historyType: 'ScriptText:LocalizedText',
        exportClass: 'FunctionExport',
        objectPath: 'ExecuteUbergraph_M_Intro',
      },
      // Speculative FString (must be rejected)
      {
        id: 'bp_4',
        namespace: 'Debug',
        key: 'M_Intro.DebugTag',
        sourceText: 'Internal spawn trigger identifier',
        assetClass: 'NormalExport',
        filePath: 'SampleNarrative/Content/Blueprints/Triggers/M_Intro.uasset',
        sourceKind: 'fstring',
        exportClass: 'BlueprintGeneratedClass',
      },
      // Engine FText (must be rejected)
      {
        id: 'bp_5',
        namespace: 'Engine',
        key: 'DefaultPawn.Tooltip',
        sourceText: 'Engine default pawn movement tooltip',
        assetClass: 'NormalExport',
        filePath: 'Engine/Content/Blueprints/DefaultPawn.uasset',
        sourceKind: 'ftext',
        historyType: 'Base',
      },
    ];

    const result = await autoAnalyzeAndExtractGame({
      projectId: 'proj_bp_diag',
      gameDir,
      toolsDir,
      workspaceRoot,
      profile: 'localization_and_fonts',
      extractStringsOverride: async () => ({
        ok: true,
        entries: bpEntries,
        warnings: ['SampleNarrative/Content/Blueprints/Corrupt/BrokenActor.uasset: companion .uexp file missing'],
        examinedAssets: 3,
        parsedAssets: 2,
        uexpFilesFound: 2,
        exportsInspected: 42,
        ftextValuesDiscovered: 4,
        kismetTextConstantsFound: 2,
        blueprintPackagesDiscovered: 3,
        blueprintPackagesParsed: 2,
        failedPackages: [
          {
            path: 'SampleNarrative/Content/Blueprints/Corrupt/BrokenActor.uasset',
            reason: 'companion .uexp file missing',
          },
        ],
      }),
    });

    // 3 from UI.locres + 2 valid unique Blueprint entries (NormalExport + EX_TextConst) = 5
    assert.equal(result.entries.length, 5, `Expected 5 entries (3 locres + 2 Blueprint), got ${result.entries.length}`);
    assert.ok(result.summary.blueprintDiagnostics, 'Expected blueprintDiagnostics on AutoExtractionSummary');

    const diag = result.summary.blueprintDiagnostics!;
    assert.equal(diag.blueprintPackagesDiscovered, 3);
    assert.equal(diag.uassetFilesFound, 3);
    assert.equal(diag.uexpFilesFound, 2);
    assert.equal(diag.packagesParsed, 2);
    assert.equal(diag.exportsInspected, 42);
    assert.equal(diag.ftextValuesDiscovered, 4);
    assert.equal(diag.kismetTextConstantsFound, 2);
    assert.equal(diag.validGameStringsAccepted, 2);
    assert.equal(diag.deduplicatedCount, 1);
    assert.equal(diag.rejectedCount, 2);
    assert.equal(diag.rejectionReasons.unverified_uasset_fstring, 1);
    assert.equal(diag.rejectionReasons.engine_builtin_resource, 1);
    assert.deepEqual(diag.failedPaths, ['SampleNarrative/Content/Blueprints/Corrupt/BrokenActor.uasset']);

    // Failed package must also surface in warnings and resourceReports (never swallowed!)
    assert.ok(result.summary.warnings.some((w) => w.includes('BrokenActor.uasset')));
    assert.ok(
      result.summary.resources.some(
        (r) => r.status === 'error' && r.internalPath.includes('BrokenActor.uasset'),
      ),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
