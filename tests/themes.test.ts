import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_THEME_SETTINGS,
  THEME_PRESETS,
  autoFixPaletteContrast,
  buildThemeCssVars,
  buildThemeExportJson,
  computeContrastRatio,
  generateHarmoniousPalette,
  generateThemeFromCustomHex,
  getCompatibleSecondaryEffects,
  hexToRgb,
  isCompatibleAmbientPair,
  isValidHexColor,
  migrateThemeSettings,
  normalizeHex,
  resolveFullThemeTokens,
  resolveThemeTokens,
  validateImportedThemeJson,
  validateThemeContrast,
} from '../src/shared/themes.ts';

test('themes: DEFAULT_THEME_SETTINGS uses rich atmospheric Midnight Space with calm starfield', () => {
  assert.equal(DEFAULT_THEME_SETTINGS.presetId, 'midnight_space');
  assert.equal(DEFAULT_THEME_SETTINGS.backgroundStyle, 'starfield');
  assert.equal(DEFAULT_THEME_SETTINGS.ambient?.enabled, true);
  assert.equal(DEFAULT_THEME_SETTINGS.ambient?.primary, 'starfield');
  assert.equal(DEFAULT_THEME_SETTINGS.ambient?.intensityPreset, 'subtle');
  assert.equal(DEFAULT_THEME_SETTINGS.compactDensity, false);

  // All 6 classic presets + 9 atmospheric presets = 15 total
  assert.equal(THEME_PRESETS.length, 15);
  const ids = new Set(THEME_PRESETS.map((p) => p.id));
  for (const required of [
    'midnight_space',
    'emerald_nebula',
    'violet_galaxy',
    'arctic_night',
    'rose_dusk',
    'solar_amber',
    'deep_ocean',
    'forest_twilight',
    'crimson_eclipse',
    'emerald',
    'royal_violet',
    'crimson',
    'rose',
    'amber',
    'arctic',
  ]) {
    assert.ok(ids.has(required as never), `Missing preset ${required}`);
  }

  for (const preset of THEME_PRESETS) {
    for (const [key, val] of Object.entries(preset.palette)) {
      assert.ok(isValidHexColor(val), `Invalid ${key} color for ${preset.id}: ${val}`);
    }
    const issues = validateThemeContrast(preset.palette);
    assert.equal(issues.length, 0, `Preset ${preset.id} has contrast issues: ${JSON.stringify(issues)}`);
  }
});

test('themes: migrateThemeSettings preserves legacy 3-field preferences without overwriting', () => {
  const migrated = migrateThemeSettings({
    presetId: 'royal_violet',
    customHex: '#A86BD0',
    compactDensity: true,
  });
  assert.equal(migrated.presetId, 'royal_violet');
  assert.equal(migrated.customHex, '#A86BD0');
  assert.equal(migrated.compactDensity, true);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.ambient.primary, 'starfield');
  assert.equal(migrated.advanced.radiusPx, 10);

  // Empty/undefined defaults cleanly to Midnight Space + subtle starfield
  const fresh = migrateThemeSettings(undefined);
  assert.equal(fresh.presetId, 'midnight_space');
  assert.equal(fresh.ambient.enabled, true);
  assert.equal(fresh.ambient.primary, 'starfield');
});

test('themes: isValidHexColor, normalizeHex, and hexToRgb handle valid and invalid inputs', () => {
  assert.equal(isValidHexColor('#a86bd0'), true);
  assert.equal(isValidHexColor(' #A86BD0 '), true);
  assert.equal(isValidHexColor('A86BD0'), false);
  assert.equal(isValidHexColor('#FFF'), false);
  assert.equal(isValidHexColor('#GGGGGG'), false);

  assert.equal(normalizeHex('  ff6b4a '), '#FF6B4A');
  assert.equal(normalizeHex('#5eb388'), '#5EB388');
  assert.equal(normalizeHex('not-a-hex'), '#5C9CFF');

  assert.deepEqual(hexToRgb('#A86BD0'), { r: 168, g: 107, b: 208 });
  assert.deepEqual(hexToRgb('101119'), { r: 16, g: 17, b: 25 });
});

test('themes: generateThemeFromCustomHex and generateHarmoniousPalette produce readable tokens', () => {
  const darkTokens = generateThemeFromCustomHex('#1a1026');
  assert.equal(darkTokens.accent, '#1A1026');
  assert.equal(darkTokens.accentRgb, '26, 16, 38');
  assert.equal(darkTokens.accentContrast, '#F6F3FA');

  const brightTokens = generateThemeFromCustomHex('#f5e97e');
  assert.equal(brightTokens.accentContrast, '#12101A');

  const harmony = generateHarmoniousPalette('#22C68A');
  assert.equal(Object.keys(harmony).length, 18);
  assert.equal(validateThemeContrast(harmony).length, 0);
});

test('themes: contrast validator detects unreadable pairs and autoFixPaletteContrast repairs them', () => {
  const base = resolveFullThemeTokens({ presetId: 'midnight_space' }).palette;
  const broken = {
    ...base,
    text: '#1B2230',
    textSecondary: '#1E2636',
    textMuted: '#1A202D',
    canvas: '#121620',
    surface: '#171C28',
  };
  assert.ok(computeContrastRatio(broken.text, broken.canvas) < 4.5);
  const issues = validateThemeContrast(broken);
  assert.ok(issues.length >= 3);

  const repaired = autoFixPaletteContrast(broken);
  assert.equal(validateThemeContrast(repaired).length, 0);
  assert.ok(computeContrastRatio(repaired.text, repaired.canvas) >= 4.5);
});

test('themes: ambient layer compatibility allows max 2 calm pairs and blocks noisy combos', () => {
  assert.equal(isCompatibleAmbientPair('starfield', 'aurora'), true);
  assert.equal(isCompatibleAmbientPair('starfield', 'floating_dust'), true);
  assert.equal(isCompatibleAmbientPair('starfield', 'starfield'), false);
  assert.equal(isCompatibleAmbientPair('starfield', 'gentle_rain'), false);
  assert.equal(isCompatibleAmbientPair('none', 'aurora'), true);

  const secondaries = getCompatibleSecondaryEffects('starfield');
  assert.ok(secondaries.includes('aurora'));
  assert.ok(secondaries.includes('none'));
  assert.ok(!secondaries.includes('gentle_rain'));
});

test('themes: resolveThemeTokens and buildThemeCssVars expose full 18-token surface system', () => {
  const emerald = resolveThemeTokens({ presetId: 'emerald' });
  assert.equal(emerald.accent, '#19B77D');
  assert.equal(emerald.accentRgb, '25, 183, 125');

  const customValid = resolveThemeTokens({ presetId: 'custom', customHex: '#3B82F6' });
  assert.equal(customValid.accent, '#3B82F6');
  assert.equal(customValid.accentRgb, '59, 130, 246');

  const vars = buildThemeCssVars({ presetId: 'violet_galaxy' });
  for (const cssVar of [
    '--qg-canvas',
    '--qg-rail',
    '--qg-workspace',
    '--qg-surface',
    '--qg-elevated',
    '--qg-input',
    '--qg-hover',
    '--qg-border',
    '--qg-text',
    '--qg-text-secondary',
    '--qg-text-muted',
    '--qg-accent',
    '--qg-accent-hover',
    '--qg-accent-soft',
    '--qg-success',
    '--qg-warning',
    '--qg-error',
    '--qg-ai',
    '--qg-radius',
    '--qg-panel-alpha',
  ]) {
    assert.ok(typeof vars[cssVar] === 'string' && vars[cssVar].length > 0, `Missing CSS var ${cssVar}`);
  }
});

test('themes: export and strictly validated JSON import round-trip safely', () => {
  const exported = buildThemeExportJson('Night Studio', {
    presetId: 'emerald_nebula',
    compactDensity: true,
    ambient: { enabled: true, primary: 'starfield', secondary: 'floating_dust', intensityPreset: 'balanced' },
  });
  const parsed = validateImportedThemeJson(exported);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.name, 'Night Studio');
    assert.equal(parsed.settings.presetId, 'emerald_nebula');
    assert.equal(parsed.settings.compactDensity, true);
    assert.equal(parsed.settings.ambient?.secondary, 'floating_dust');
  }

  assert.equal(validateImportedThemeJson('not json').ok, false);
  assert.equal(validateImportedThemeJson('{"presetId":"unknown_preset"}').ok, false);
  assert.equal(validateImportedThemeJson('{"presetId":"custom","customHex":"javascript:alert(1)"}').ok, false);
});
