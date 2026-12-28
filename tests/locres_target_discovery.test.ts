import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLocalizationTargetInventory,
  classifyLocresOwnership,
  parseLocresTargetPath,
} from '../electron/services/locresTargetDiscovery.js';
import { detectLocalizationCulture } from '../src/shared/parsers/locEntryValidator.js';
import type { ExtractionResourceReport } from '../src/shared/types.js';

function makeReport(overrides: Partial<ExtractionResourceReport>): ExtractionResourceReport {
  return {
    id: overrides.id ?? 'r1',
    archivePath: overrides.archivePath ?? 'pakchunk0-WindowsNoEditor.pak',
    internalPath: overrides.internalPath ?? 'MyGame/Content/Localization/Game/en/Game.locres',
    detectedLanguage: overrides.detectedLanguage ?? 'en',
    isEngineResource: overrides.isEngineResource ?? false,
    resourceType: overrides.resourceType ?? 'LOCALIZATION_RESOURCE',
    parserUsed: overrides.parserUsed ?? 'parseLocres',
    rawEntriesFound: overrides.rawEntriesFound ?? 10,
    validEntriesCount: overrides.validEntriesCount ?? 10,
    duplicateCount: overrides.duplicateCount ?? 0,
    invalidCount: overrides.invalidCount ?? 0,
    status: overrides.status ?? 'parsed',
    includedInMainTable: overrides.includedInMainTable ?? true,
    warnings: overrides.warnings ?? [],
    errors: overrides.errors ?? [],
    ...overrides,
  };
}

test('parseLocresTargetPath handles standard, arbitrary, plugin, L10N, flattened, and suffix layouts', () => {
  const std = parseLocresTargetPath('MariesRoom/Content/Localization/Game/en/Game.locres');
  assert.equal(std.targetName, 'Game');
  assert.equal(std.culture, 'en');
  assert.equal(std.ownership, 'game');
  assert.equal(std.layoutKind, 'standard');

  const uiTarget = parseLocresTargetPath('MyGame/Content/Localization/UI/en-US/UI.locres');
  assert.equal(uiTarget.targetName, 'UI');
  assert.equal(uiTarget.culture, 'en-US');
  assert.equal(uiTarget.ownership, 'game');

  const dialogueTarget = parseLocresTargetPath('MyGame/Content/Localization/Dialogue/ja-JP/Dialogue.locres');
  assert.equal(dialogueTarget.targetName, 'Dialogue');
  assert.equal(dialogueTarget.culture, 'ja-JP');
  assert.equal(dialogueTarget.ownership, 'game');

  const commonTarget = parseLocresTargetPath('MyGame/Content/Localization/Common/fr/Common.locres');
  assert.equal(commonTarget.targetName, 'Common');
  assert.equal(commonTarget.culture, 'fr');
  assert.equal(commonTarget.ownership, 'game');

  const plugin = parseLocresTargetPath('MyGame/Plugins/SubtitleSystem/Content/Localization/Subtitles/en/Subtitles.locres');
  assert.equal(plugin.targetName, 'Subtitles');
  assert.equal(plugin.culture, 'en');
  assert.equal(plugin.ownership, 'plugin');
  assert.equal(plugin.pluginName, 'SubtitleSystem');
  assert.equal(plugin.layoutKind, 'plugin');

  const engine = parseLocresTargetPath('Engine/Content/Localization/Engine/en/Engine.locres');
  assert.equal(engine.targetName, 'Engine');
  assert.equal(engine.culture, 'en');
  assert.equal(engine.ownership, 'engine');

  const enginePlugin = parseLocresTargetPath('Engine/Plugins/Online/Content/Localization/Online/de/Online.locres');
  assert.equal(enginePlugin.ownership, 'engine');

  const l10n = parseLocresTargetPath('MyGame/Content/L10N/es/Localization/Game.locres');
  assert.equal(l10n.culture, 'es');
  assert.equal(l10n.ownership, 'game');
  assert.equal(l10n.layoutKind, 'l10n');

  const flattened = parseLocresTargetPath('MyGame/Content/Localization/pt-BR/Story.locres');
  assert.equal(flattened.targetName, 'Story');
  assert.equal(flattened.culture, 'pt-BR');
  assert.equal(flattened.layoutKind, 'flattened');

  const suffix = parseLocresTargetPath('CustomFolder/Narrative_en.locres');
  assert.equal(suffix.targetName, 'Narrative');
  assert.equal(suffix.culture, 'en');
  assert.equal(suffix.ownership, 'unknown');
  assert.equal(suffix.layoutKind, 'filename_suffix');
});

test('detectLocalizationCulture stays aligned for plugin, L10N, and nested platform layouts', () => {
  const nested = detectLocalizationCulture('Game/Content/Localization/UI/Windows/en/UI.locres');
  assert.equal(nested.localizationTarget, 'UI');
  assert.equal(nested.culture, 'en');
  assert.equal(nested.isEngineBuiltIn, false);

  const engine = detectLocalizationCulture('Engine/Content/Localization/Engine/en/Engine.locres');
  assert.equal(engine.isEngineBuiltIn, true);
  assert.equal(engine.localizationTarget, 'Engine');

  const l10n = detectLocalizationCulture('Game/Content/L10N/ka/Dialogue.locres');
  assert.equal(l10n.culture, 'ka');
  assert.equal(l10n.localizationTarget, 'Dialogue');
});

test('classifyLocresOwnership classifies Engine.locres outside Engine/ as engine-owned', () => {
  assert.equal(classifyLocresOwnership('Packed/Engine.locres').ownership, 'engine');
  assert.equal(classifyLocresOwnership('Packed/CustomStrings.locres').ownership, 'unknown');
});

test('buildLocalizationTargetInventory reports multi-target, non-standard, engine-only, and malformed targets honestly', () => {
  // Multi-target game without Game.locres (UI + Dialogue + Engine)
  const multi = buildLocalizationTargetInventory([
    makeReport({
      id: 'ui',
      internalPath: 'Proj/Content/Localization/UI/en/UI.locres',
      localizationTarget: 'UI',
      locresVersion: 3,
      ownership: 'game',
      validEntriesCount: 42,
    }),
    makeReport({
      id: 'dlg',
      internalPath: 'Proj/Content/Localization/Dialogue/en/Dialogue.locres',
      localizationTarget: 'Dialogue',
      locresVersion: 3,
      ownership: 'game',
      validEntriesCount: 180,
    }),
    makeReport({
      id: 'eng',
      internalPath: 'Engine/Content/Localization/Engine/en/Engine.locres',
      localizationTarget: 'Engine',
      locresVersion: 2,
      ownership: 'engine',
      isEngineResource: true,
      includedInMainTable: false,
      exclusionReason: 'engine_builtin_resource',
      validEntriesCount: 95,
    }),
  ]);
  assert.equal(multi.hasGameOwnedTargets, true);
  assert.equal(multi.hasEngineOnlyTargets, false);
  assert.deepEqual(multi.uniqueTargetNames, ['Dialogue', 'Engine', 'UI']);
  assert.ok(multi.diagnosticWarnings.some((w) => w.includes('Game.locres not present')));

  // Engine-only synthetic case (e.g., game lacking Game.locres where only Engine.locres is present)
  const engineOnly = buildLocalizationTargetInventory([
    makeReport({
      id: 'eng_only',
      internalPath: 'Engine/Content/Localization/Engine/en/Engine.locres',
      localizationTarget: 'Engine',
      locresVersion: 1,
      ownership: 'engine',
      isEngineResource: true,
      includedInMainTable: false,
      exclusionReason: 'engine_builtin_resource',
      validEntriesCount: 120,
    }),
  ]);
  assert.equal(engineOnly.hasGameOwnedTargets, false);
  assert.equal(engineOnly.hasEngineOnlyTargets, true);
  assert.ok(engineOnly.diagnosticWarnings.some((w) => w.includes('Only Engine-owned .locres')));

  // Malformed / unparseable target case
  const broken = buildLocalizationTargetInventory([
    makeReport({
      id: 'bad',
      internalPath: 'Proj/Content/Localization/MariesRoom/en/MariesRoom.locres',
      localizationTarget: 'MariesRoom',
      ownership: 'game',
      status: 'error',
      validEntriesCount: 0,
      includedInMainTable: false,
      errors: ['Unsupported LocRes version 9'],
    }),
  ]);
  assert.equal(broken.items.length, 1);
  assert.equal(broken.items[0].parseStatus, 'error');
  assert.ok(broken.diagnosticWarnings.some((w) => w.includes('Unsupported LocRes version 9')));
});
