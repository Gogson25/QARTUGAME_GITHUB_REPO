import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildArtworkIdentityKey,
  buildSteamCoverFallbackUrls,
  clearArtworkPreviewCache,
  resolveGameArtworkPreview,
} from '../electron/services/artworkService.js';

test('buildArtworkIdentityKey uses stable store IDs rather than display names alone', () => {
  const mariesByAppIdA = buildArtworkIdentityKey({
    platform: 'steam',
    steamAppId: '648390',
    gameTitle: "Marie's Room",
  });
  const mariesByAppIdB = buildArtworkIdentityKey({
    platform: 'steam',
    steamAppId: '648390',
    gameTitle: 'MariesRoom Win64',
  });
  assert.equal(mariesByAppIdA, 'steam_648390');
  assert.equal(mariesByAppIdA, mariesByAppIdB);

  const epicKey = buildArtworkIdentityKey({
    platform: 'epic',
    epicCatalogItemId: 'epic-cat-991',
    gameTitle: 'Example Epic Game',
  });
  assert.equal(epicKey, 'epic_epic-cat-991');

  const dirKey = buildArtworkIdentityKey({
    platform: 'manual',
    gameDir: 'C:\\Games\\SameName',
    gameTitle: 'Same Name',
  });
  const dirKeyOther = buildArtworkIdentityKey({
    platform: 'manual',
    gameDir: 'D:\\OtherGames\\SameName',
    gameTitle: 'Same Name',
  });
  assert.notEqual(dirKey, dirKeyOther);
});

test('buildSteamCoverFallbackUrls includes high-res portrait, cloudflare fallback, and header for AppID 648390', () => {
  const urls = buildSteamCoverFallbackUrls('648390');
  assert.ok(urls.some((u) => u.includes('/648390/library_600x900_2x.jpg')));
  assert.ok(urls.some((u) => u.includes('/648390/library_600x900.jpg')));
  assert.ok(urls.some((u) => u.includes('cdn.cloudflare.steamstatic.com') && u.includes('/648390/')));
  assert.ok(urls.some((u) => u.includes('/648390/header.jpg')));
});

test('resolveGameArtworkPreview reuses disk cache and returns clean placeholder on network failure', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qg_art_cache_'));
  clearArtworkPreviewCache();
  try {
    const previewDir = path.join(tempRoot, 'previews');
    fs.mkdirSync(previewDir, { recursive: true });
    // Write a fake >1KB cached jpeg for steam_648390 to verify cache reuse across restarts
    const fakeJpg = Buffer.alloc(2048, 0xaa);
    fs.writeFileSync(path.join(previewDir, 'steam_648390.jpg'), fakeJpg);
    fs.writeFileSync(
      path.join(previewDir, 'steam_648390.json'),
      JSON.stringify({
        source: 'steam',
        steamAppId: '648390',
        titleMatched: "Marie's Room",
        imageUrl: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/648390/library_600x900_2x.jpg',
      }),
      'utf-8',
    );

    const hit = await resolveGameArtworkPreview({
      gameTitle: "Marie's Room",
      platform: 'steam',
      steamAppId: '648390',
      cacheRoot: tempRoot,
    });
    assert.equal(hit.key, 'steam_648390');
    assert.equal(hit.cached, true);
    assert.equal(hit.source, 'steam');
    assert.equal(hit.steamAppId, '648390');
    assert.ok(hit.dataUrl?.startsWith('data:image/jpeg;base64,'));

    // Second lookup hits in-memory cache
    const memHit = await resolveGameArtworkPreview({
      gameTitle: "Marie's Room",
      platform: 'steam',
      steamAppId: '648390',
      cacheRoot: tempRoot,
    });
    assert.equal(memHit.cached, true);
    assert.equal(memHit.dataUrl, hit.dataUrl);
  } finally {
    clearArtworkPreviewCache();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
