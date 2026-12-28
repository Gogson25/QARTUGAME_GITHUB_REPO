import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_THEME_SETTINGS,
  extractThemeSnapshot,
  isPresetFavorited,
  migrateThemeSettings,
  toggleFavoritePreset,
} from '../src/shared/themes.js';

test('toggleFavoritePreset adds, deduplicates, and removes preset and custom IDs cleanly', () => {
  let favs: string[] = [];
  favs = toggleFavoritePreset(favs, 'sakura_spring');
  assert.deepEqual(favs, ['sakura_spring']);
  assert.equal(isPresetFavorited(favs, 'sakura_spring'), true);

  favs = toggleFavoritePreset(favs, 'thm_custom_01');
  assert.deepEqual(favs, ['thm_custom_01', 'sakura_spring']);

  // Toggle off built-in preset while preserving custom theme favorite
  favs = toggleFavoritePreset(favs, 'sakura_spring');
  assert.deepEqual(favs, ['thm_custom_01']);
  assert.equal(isPresetFavorited(favs, 'sakura_spring'), false);
  assert.equal(isPresetFavorited(favs, 'thm_custom_01'), true);

  // Empty/whitespace IDs are ignored safely
  assert.deepEqual(toggleFavoritePreset(favs, '   '), ['thm_custom_01']);
});

test('migrateThemeSettings preserves both preset and custom theme favorites across reloads and preset switches', () => {
  const customId = 'thm_my_favorite_neon';
  const saved = {
    id: customId,
    name: 'My Neon Lab',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    settings: extractThemeSnapshot(migrateThemeSettings({ presetId: 'midnight_space' })),
  };

  const persisted = migrateThemeSettings({
    ...DEFAULT_THEME_SETTINGS,
    presetId: 'aurora_borealis',
    savedThemes: [saved],
    favorites: ['aurora_borealis', customId, 'aurora_borealis'],
  });

  // Deduplicated and preserved
  assert.deepEqual(persisted.favorites, ['aurora_borealis', customId]);

  // Applying a saved custom theme while preserving committed favorites keeps both favorites intact
  const afterApplyCustom = migrateThemeSettings({
    ...saved.settings,
    savedThemes: persisted.savedThemes,
    favorites: persisted.favorites,
    recentPresetIds: persisted.recentPresetIds,
  });
  assert.deepEqual(afterApplyCustom.favorites, ['aurora_borealis', customId]);

  // Deleting custom theme cleans its ID from favorites without touching built-in favorites
  const afterDeleteCustom = migrateThemeSettings({
    ...afterApplyCustom,
    savedThemes: afterApplyCustom.savedThemes.filter((t) => t.id !== customId),
    favorites: afterApplyCustom.favorites.filter((fid) => fid !== customId),
  });
  assert.deepEqual(afterDeleteCustom.favorites, ['aurora_borealis']);
});
