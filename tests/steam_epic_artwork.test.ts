import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseEpicManifestItem,
  parseSteamAppManifestAcf,
  parseSteamLibraryFoldersVdf,
} from '../electron/services/gameDetector.js';
import {
  buildSteamCoverFallbackUrls,
  titleSimilarityScore,
} from '../electron/services/artworkService.js';

test('parseSteamLibraryFoldersVdf handles both modern and legacy VDF formats', () => {
  const modern = `
"libraryfolders"
{
  "0"
  {
    "path" "C:\\\\Program Files (x86)\\\\Steam"
  }
  "1"
  {
    "path" "D:\\\\SteamLibrary"
  }
}`;
  const modernLibs = parseSteamLibraryFoldersVdf(modern);
  assert.deepEqual(modernLibs, ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);

  const legacy = `
"LibraryFolders"
{
  "TimeNextStatsReport" "0"
  "1" "E:\\\\Games\\\\Steam"
}`;
  const legacyLibs = parseSteamLibraryFoldersVdf(legacy);
  assert.deepEqual(legacyLibs, ['E:\\Games\\Steam']);
});

test('parseSteamAppManifestAcf parses appid, name, and installdir', () => {
  const acf = `
"AppState"
{
  "appid" "762130"
  "name" "Marie's Room"
  "installdir" "MariesRoom"
}`;
  const parsed = parseSteamAppManifestAcf(acf);
  assert.equal(parsed.appId, '762130');
  assert.equal(parsed.name, "Marie's Room");
  assert.equal(parsed.installDir, 'MariesRoom');
});

test('parseEpicManifestItem extracts complete installs and skips incomplete ones', () => {
  const ok = parseEpicManifestItem(
    JSON.stringify({
      DisplayName: 'Alan Wake 2',
      InstallLocation: 'D:\\Epic\\AlanWake2',
      AppName: 'aw2',
      CatalogItemId: 'cat_123',
      bIsIncompleteInstall: false,
    }),
  );
  assert.equal(ok?.displayName, 'Alan Wake 2');
  assert.equal(ok?.installLocation, 'D:\\Epic\\AlanWake2');

  const incomplete = parseEpicManifestItem(
    JSON.stringify({
      DisplayName: 'Pending Download',
      InstallLocation: 'D:\\Epic\\Pending',
      bIsIncompleteInstall: true,
    }),
  );
  assert.equal(incomplete, null);
});

test('titleSimilarityScore matches Marie\'s Room, MariesRoom, and curly apostrophe variants >= 95', () => {
  assert.ok(titleSimilarityScore('MariesRoom', "Marie's Room") >= 95);
  assert.ok(titleSimilarityScore('Marie’s Room', "Marie's Room") >= 95);
  assert.equal(titleSimilarityScore("Marie's Room", "Marie's Room"), 100);
});

test('buildSteamCoverFallbackUrls includes portrait, legacy portrait, header, and capsule fallbacks', () => {
  const urls = buildSteamCoverFallbackUrls('762130');
  assert.ok(urls.some((u) => u.includes('library_600x900_2x.jpg')));
  assert.ok(urls.some((u) => u.includes('library_600x900.jpg')));
  assert.ok(urls.some((u) => u.includes('cloudflare.steamstatic.com')));
  assert.ok(urls.some((u) => u.includes('header.jpg')));
  assert.ok(urls.some((u) => u.includes('capsule_616x353.jpg')));
});
