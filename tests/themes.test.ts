import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_THEME_SETTINGS,
  THEME_PRESETS,
  generateThemeFromCustomHex,
  hexToRgb,
  isValidHexColor,
  normalizeHex,
  resolveThemeTokens,
} from '../src/shared/themes.ts';

test('themes: DEFAULT_THEME_SETTINGS and THEME_PRESETS define valid Royal Violet and 6 presets', () => {
  assert.equal(DEFAULT_THEME_SETTINGS.presetId, 'royal_violet');
  assert.equal(DEFAULT_THEME_SETTINGS.customHex, '#A86BD0');
  assert.equal(DEFAULT_THEME_SETTINGS.compactDensity, false);

  assert.equal(THEME_PRESETS.length, 6);
  const ids = new Set(THEME_PRESETS.map((p) => p.id));
  assert.deepEqual(ids, new Set(['royal_violet', 'crimson', 'emerald', 'rose', 'amber', 'arctic']));

  for (const preset of THEME_PRESETS) {
    assert.ok(isValidHexColor(preset.accent), `Invalid accent for ${preset.id}`);
    assert.ok(isValidHexColor(preset.accentHover), `Invalid accentHover for ${preset.id}`);
    assert.ok(isValidHexColor(preset.accentSoft), `Invalid accentSoft for ${preset.id}`);
    assert.ok(isValidHexColor(preset.accentDim), `Invalid accentDim for ${preset.id}`);
    assert.ok(isValidHexColor(preset.accentContrast), `Invalid accentContrast for ${preset.id}`);
  }
});

test('themes: isValidHexColor, normalizeHex, and hexToRgb handle valid and invalid inputs', () => {
  assert.equal(isValidHexColor('#a86bd0'), true);
  assert.equal(isValidHexColor(' #A86BD0 '), true);
  assert.equal(isValidHexColor('A86BD0'), false);
  assert.equal(isValidHexColor('#FFF'), false);
  assert.equal(isValidHexColor('#GGGGGG'), false);

  assert.equal(normalizeHex('  ff6b4a '), '#FF6B4A');
  assert.equal(normalizeHex('#5eb388'), '#5EB388');
  assert.equal(normalizeHex('not-a-hex'), '#A86BD0');

  assert.deepEqual(hexToRgb('#A86BD0'), { r: 168, g: 107, b: 208 });
  assert.deepEqual(hexToRgb('101119'), { r: 16, g: 17, b: 25 });
});

test('themes: generateThemeFromCustomHex derives tokens and WCAG contrast foreground', () => {
  const darkTokens = generateThemeFromCustomHex('#1a1026');
  assert.equal(darkTokens.accent, '#1A1026');
  assert.equal(darkTokens.accentRgb, '26, 16, 38');
  assert.equal(darkTokens.accentContrast, '#F6F3FA');
  assert.ok(isValidHexColor(darkTokens.accentHover));
  assert.ok(isValidHexColor(darkTokens.accentSoft));
  assert.ok(isValidHexColor(darkTokens.accentDim));

  const brightTokens = generateThemeFromCustomHex('#f5e97e');
  assert.equal(brightTokens.accent, '#F5E97E');
  assert.equal(brightTokens.accentRgb, '245, 233, 126');
  assert.equal(brightTokens.accentContrast, '#12101A');
  assert.ok(isValidHexColor(brightTokens.accentHover));
  assert.ok(isValidHexColor(brightTokens.accentSoft));
  assert.ok(isValidHexColor(brightTokens.accentDim));
});

test('themes: resolveThemeTokens handles presets, valid custom hex, and invalid custom fallback', () => {
  const emerald = resolveThemeTokens({ presetId: 'emerald' });
  assert.equal(emerald.accent, '#5EB388');
  assert.equal(emerald.accentRgb, '94, 179, 136');

  const customValid = resolveThemeTokens({ presetId: 'custom', customHex: '#3B82F6' });
  assert.equal(customValid.accent, '#3B82F6');
  assert.equal(customValid.accentRgb, '59, 130, 246');

  const customInvalid = resolveThemeTokens({ presetId: 'custom', customHex: 'invalid' });
  assert.equal(customInvalid.accent, '#A86BD0');
  assert.equal(customInvalid.accentRgb, '168, 107, 208');

  const defaults = resolveThemeTokens(undefined);
  assert.equal(defaults.accent, '#A86BD0');
});
