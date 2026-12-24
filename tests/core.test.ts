import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { parseLocres, writeLocresCompactV1 } from '../src/shared/parsers/locresParser.ts';
import { inspectFontBinary } from '../src/shared/parsers/fontInspector.ts';
import {
  parseCsvFull,
  parseIniLocalization,
  parseJsonLocalization,
  parsePoFile,
  parseSubtitles,
  parseUnrealManifest,
  parseXmlLocalization,
  serializeSubtitles,
} from '../src/shared/parsers/textFormats.ts';
import {
  extractProtectedTokens,
  protectTokens,
  restoreTokens,
  validateTokenPreservation,
} from '../src/shared/tokenProtector.ts';
import {
  buildLocalAIPrompt,
  findTranslationMemoryMatches,
  getGeorgianRatio,
  validateTranslationEntry,
} from '../src/shared/georgianQuality.ts';
import { exportTranslationsToCsv } from '../src/shared/fileFormats.ts';
import { assertPathInside, isAllowedLocalAiEndpoint, isSafeExternalUrl } from '../electron/services/pathGuard.ts';
import { QartuDatabase } from '../electron/services/database.ts';
import {
  buildRealPatchToDisk,
  executeVerifiedRestore,
  installBuiltFileIntoGame,
  sha256File,
} from '../electron/services/patchService.ts';
import type { GameProject, TranslationEntry } from '../src/shared/types.ts';
import {
  TOOL_DEFINITIONS,
  computeFileSha256,
  getInstalledToolExecutable,
  isAllowedDownloadUrl,
  isNewerVersion,
  loadToolManifest,
  runExecutableHealthCheck,
  saveToolManifest,
  validateArchiveEntrySafety,
} from '../electron/services/dependencyManager.ts';
import {
  getDiskSpace,
  inspectArchive,
  parseRepakInfoOutput,
  parseRepakListOutput,
  parseRetocListOutput,
  validateArchiveEntryPath,
} from '../electron/services/archiveService.ts';
import { runFfmpegConvert, runUeHelper, runUnrealLocres } from '../electron/services/locToolService.ts';
import { isAllowedOllamaDownloadUrl } from '../electron/services/ollamaSetup.ts';
import {
  isValidGitHubRepoSlug,
  isValidWindowsExeDownloadUrl,
  parseWindowsReleasePayload,
} from '../src/shared/releaseConfig.ts';

/**
 * Helper: builds a minimal valid SFNT TrueType binary containing `cmap` (Format 4), `name`, and `maxp`.
 */
function buildSyntheticTtf(ranges: Array<[number, number]>, familyName: string): Uint8Array {
  const numTables = 3;
  const headerSize = 12 + numTables * 16;

  // maxp table (v1.0 header)
  const maxp = Buffer.alloc(6);
  maxp.writeUInt32BE(0x00010000, 0);
  maxp.writeUInt16BE(ranges.reduce((s, [a, b]) => s + (b - a + 1), 1), 4);

  // name table (platform 3, encoding 1, UTF-16BE nameID=1 & nameID=4)
  const nameBytes = Buffer.from(familyName, 'utf16le').swap16();
  const nameHeader = 6 + 2 * 12;
  const nameTbl = Buffer.alloc(nameHeader + nameBytes.length);
  nameTbl.writeUInt16BE(0, 0); // format
  nameTbl.writeUInt16BE(2, 2); // count
  nameTbl.writeUInt16BE(nameHeader, 4); // stringOffset
  // record 0: familyName (1)
  nameTbl.writeUInt16BE(3, 6);
  nameTbl.writeUInt16BE(1, 8);
  nameTbl.writeUInt16BE(0x0409, 10);
  nameTbl.writeUInt16BE(1, 12);
  nameTbl.writeUInt16BE(nameBytes.length, 14);
  nameTbl.writeUInt16BE(0, 16);
  // record 1: fullName (4)
  nameTbl.writeUInt16BE(3, 18);
  nameTbl.writeUInt16BE(1, 20);
  nameTbl.writeUInt16BE(0x0409, 22);
  nameTbl.writeUInt16BE(4, 24);
  nameTbl.writeUInt16BE(nameBytes.length, 26);
  nameTbl.writeUInt16BE(0, 28);
  nameBytes.copy(nameTbl, nameHeader);

  // cmap table (Format 4)
  const allRanges = [...ranges, [0xffff, 0xffff] as [number, number]];
  const segCount = allRanges.length;
  const segCountX2 = segCount * 2;
  const subLen = 14 + segCount * 8 + 2;
  const cmap = Buffer.alloc(4 + 8 + subLen);
  cmap.writeUInt16BE(0, 0); // version
  cmap.writeUInt16BE(1, 2); // numTables
  cmap.writeUInt16BE(3, 4); // platformID=3
  cmap.writeUInt16BE(1, 6); // encodingID=1
  cmap.writeUInt32BE(12, 8); // subtable offset

  const sub = 12;
  cmap.writeUInt16BE(4, sub); // format 4
  cmap.writeUInt16BE(subLen, sub + 2);
  cmap.writeUInt16BE(0, sub + 4);
  cmap.writeUInt16BE(segCountX2, sub + 6);
  cmap.writeUInt16BE(0, sub + 8);
  cmap.writeUInt16BE(0, sub + 10);
  cmap.writeUInt16BE(0, sub + 12);

  const endOff = sub + 14;
  const startOff = endOff + segCountX2 + 2;
  const deltaOff = startOff + segCountX2;
  const rangeOff = deltaOff + segCountX2;

  let nextGlyph = 1;
  allRanges.forEach(([start, end], idx) => {
    cmap.writeUInt16BE(end, endOff + idx * 2);
    cmap.writeUInt16BE(start, startOff + idx * 2);
    if (start === 0xffff) {
      cmap.writeInt16BE(1, deltaOff + idx * 2);
    } else {
      cmap.writeUInt16BE((nextGlyph - start) & 0xffff, deltaOff + idx * 2);
      nextGlyph += end - start + 1;
    }
    cmap.writeUInt16BE(0, rangeOff + idx * 2);
  });

  const totalSize = headerSize + cmap.length + maxp.length + nameTbl.length;
  const out = Buffer.alloc(totalSize);
  out.writeUInt32BE(0x00010000, 0); // TTF sfnt tag
  out.writeUInt16BE(numTables, 4);

  const entries = [
    { tag: 'cmap', buf: cmap },
    { tag: 'maxp', buf: maxp },
    { tag: 'name', buf: nameTbl },
  ];
  let cursor = headerSize;
  entries.forEach((tbl, i) => {
    const rec = 12 + i * 16;
    out.write(tbl.tag, rec, 4, 'ascii');
    out.writeUInt32BE(0, rec + 4);
    out.writeUInt32BE(cursor, rec + 8);
    out.writeUInt32BE(tbl.buf.length, rec + 12);
    tbl.buf.copy(out, cursor);
    cursor += tbl.buf.length;
  });

  return new Uint8Array(out);
}

test('locresParser: round-trips Georgian UTF-16LE entries faithfully', () => {
  const original = [
    { namespace: 'MainMenu', key: 'PLAY', value: 'თამაშის დაწყება', sourceStringHash: 0x12345678 },
    { namespace: 'Dialogue', key: 'INTRO_01', value: 'გამარჯობა, {PlayerName}! მზად ხარ?', sourceStringHash: 0xabcdef01 },
    { namespace: 'UI', key: 'ASCII_ONLY', value: 'Press [KEY_E] to interact', sourceStringHash: 42 },
  ];

  const binary = writeLocresCompactV1(original);
  const parsed = parseLocres(binary);

  assert.equal(parsed.version, 1);
  assert.equal(parsed.entries.length, original.length);
  assert.equal(parsed.warnings.length, 0);

  for (const item of original) {
    const found = parsed.entries.find((e) => e.namespace === item.namespace && e.key === item.key);
    assert.ok(found, `Missing ${item.namespace}::${item.key}`);
    assert.equal(found.value, item.value);
    assert.equal(found.sourceStringHash, item.sourceStringHash);
  }
});

test('fontInspector: distinguishes Georgian-complete vs Latin-only SFNT TTF binaries', () => {
  const georgianTtf = buildSyntheticTtf(
    [
      [0x0041, 0x005a],
      [0x10a0, 0x10ff],
      [0x1c90, 0x1cbf],
      [0x2d00, 0x2d2f],
    ],
    'TestGeorgianSans',
  );
  const georgianReport = inspectFontBinary(georgianTtf, ['თამაში ქართულად']);
  assert.equal(georgianReport.valid, true);
  assert.equal(georgianReport.format, 'TTF');
  assert.equal(georgianReport.familyName, 'TestGeorgianSans');
  assert.equal(georgianReport.mkhedruliComplete, true);
  assert.equal(georgianReport.mtavruliComplete, true);
  assert.equal(georgianReport.overallGeorgianPct, 100);
  assert.equal(georgianReport.projectMissingChars.length, 0);

  const latinOnlyTtf = buildSyntheticTtf([[0x0041, 0x007a]], 'LatinOnlyFont');
  const latinReport = inspectFontBinary(latinOnlyTtf, ['აბგ']);
  assert.equal(latinReport.valid, true);
  assert.equal(latinReport.mkhedruliComplete, false);
  assert.equal(latinReport.overallGeorgianPct, 0);
  assert.deepEqual(latinReport.projectMissingChars, ['ა', 'ბ', 'გ']);

  const invalid = inspectFontBinary(new Uint8Array([1, 2, 3, 4]));
  assert.equal(invalid.valid, false);
});

test('textFormats: parses PO, manifest, JSON, XML, INI, multi-line CSV, and SRT/VTT round-trip', () => {
  const poText = fs.readFileSync(path.join('tests/fixtures/sample.po'), 'utf-8');
  const poRows = parsePoFile(poText);
  assert.equal(poRows.length, 2);
  assert.equal(poRows[0].speaker, 'Scout');
  assert.equal(poRows[0].namespace, 'Dialogue');
  assert.ok(poRows[0].translatedText.includes('{PlayerName}'));

  const csvText = fs.readFileSync(path.join('tests/fixtures/sample.csv'), 'utf-8');
  const csvRows = parseCsvFull(csvText);
  assert.equal(csvRows.length, 2);
  assert.ok(csvRows[1].sourceText.includes('\n'));
  assert.ok(csvRows[1].translatedText.includes('გამარჯობა'));

  const srtText = fs.readFileSync(path.join('tests/fixtures/sample.srt'), 'utf-8');
  const cues = parseSubtitles(srtText, 'srt');
  assert.equal(cues.length, 2);
  assert.equal(cues[0].speaker, 'Scout');
  assert.equal(cues[0].startTime, '00:00:01,000');
  cues[0].translatedText = 'ფარანი ქრება. განაგრძე სვლა!';
  const vttOut = serializeSubtitles(cues, 'vtt');
  assert.ok(vttOut.startsWith('WEBVTT'));
  assert.ok(vttOut.includes('00:00:01.000 --> 00:00:04.500'));
  assert.ok(vttOut.includes('ფარანი ქრება.'));

  const manRows = parseUnrealManifest(
    JSON.stringify({
      Namespace: 'GameUI',
      Children: [{ Source: { Text: 'Options' }, Keys: [{ Key: 'BTN_OPT' }] }],
    }),
  );
  assert.equal(manRows.length, 1);
  assert.equal(manRows[0].key, 'BTN_OPT');

  const jsonRows = parseJsonLocalization(JSON.stringify({ menu: { start: 'Start' } }));
  assert.equal(jsonRows.length, 1);
  assert.equal(jsonRows[0].namespace, 'menu');

  const xmlRows = parseXmlLocalization('<resources><string name="title">Main Title</string></resources>');
  assert.equal(xmlRows.length, 1);
  assert.equal(xmlRows[0].sourceText, 'Main Title');

  const iniRows = parseIniLocalization('[Menu]\nTitle=Play Now\nAsset=/Game/UI/Test.uasset');
  assert.equal(iniRows.length, 1);
  assert.equal(iniRows[0].sourceText, 'Play Now');
});

test('tokenProtector: protects variables, skips ordinary parens, detects missing/duplicate/unbalanced tokens', () => {
  const source = 'Hello {PlayerName}, deal %02d dmg!\\n<color=gold>[ITEM_SHIELD]</> Press $KEY_E or ${ALT_KEY} (quietly).';
  const tokens = extractProtectedTokens(source);
  assert.ok(tokens.includes('{PlayerName}'));
  assert.ok(tokens.includes('%02d'));
  assert.ok(tokens.includes('\\n'));
  assert.ok(tokens.includes('<color=gold>'));
  assert.ok(tokens.includes('[ITEM_SHIELD]'));
  assert.ok(tokens.includes('</>'));
  assert.ok(tokens.includes('$KEY_E'));
  assert.ok(tokens.includes('${ALT_KEY}'));
  assert.ok(!tokens.includes('(quietly)'));

  const masked = protectTokens(source);
  const restored = restoreTokens(`გამარჯობა ${masked.maskedText}`, masked.tokens);
  assert.equal(restored.missingTokens.length, 0);

  const missingCheck = validateTokenPreservation('Score: {0} / $MAX', 'ქულა: {0}');
  assert.equal(missingCheck.valid, false);
  assert.ok(missingCheck.issues.some((i) => i.code === 'missing_token'));

  const dupCheck = validateTokenPreservation('Hi {Name}', 'გამარჯობა {Name} {Name}');
  assert.ok(dupCheck.issues.some((i) => i.code === 'duplicate_token'));

  const unbalanced = validateTokenPreservation('<b>Bold</b>', '<b>მუქი');
  assert.ok(unbalanced.issues.some((i) => i.code === 'broken_markup'));
});

test('georgianQuality: validates Georgian ratio, Cyrillic leaks, glossary terms, prompt modes, and fuzzy TM', () => {
  assert.ok(getGeorgianRatio('გამარჯობა, {PlayerName}!') > 0.99);

  const issues = validateTranslationEntry(
    {
      sourceText: 'Follow the Keeper to the ridge.',
      translatedText: 'გაჰყევი მცველს ქედისკენ Привет.',
      status: 'translated',
    },
    [
      {
        id: 'g1',
        projectId: 'p1',
        sourceTerm: 'Keeper',
        targetTerm: 'დარაჯი',
        alternatives: [],
        locked: true,
        category: 'Lore',
      },
    ],
  );
  assert.ok(issues.some((i) => i.code === 'cyrillic_leak'));
  assert.ok(issues.some((i) => i.code === 'glossary_mismatch'));

  const prompt = buildLocalAIPrompt({
    sourceText: 'Resume Game',
    maskedText: 'Resume Game',
    mode: 'ui',
    profile: 'Natural Georgian',
    gameInstructions: '',
    glossary: [],
  });
  assert.ok(prompt.systemPrompt.includes('UI'));

  const matches = findTranslationMemoryMatches('Watch your step, friend.', [
    {
      id: 'tm1',
      sourceText: 'Watch your step, hero.',
      targetText: 'ფრთხილად იარე, გმირო.',
      sourceLang: 'en',
      targetLang: 'ka',
      projectName: 'Test',
      contextCategory: 'dialogue',
      approved: true,
      updatedAt: new Date().toISOString(),
    },
  ]);
  assert.ok(matches.length === 1 && matches[0].similarityPct >= 70);

  const csvExport = exportTranslationsToCsv([
    {
      id: '1',
      projectId: 'p',
      sourceKey: 'FORMULA',
      namespace: 'UI',
      sourceText: '=SUM(A1:A2)',
      translatedText: '@test',
      sourceLang: 'en',
      targetLang: 'ka',
      filePath: 'a.locres',
      assetType: 'locres',
      category: 'ui',
      status: 'translated',
      translationSource: 'manual',
      aiGenerated: false,
      bookmarked: false,
      tags: [],
      notes: '',
      validationWarnings: [],
      lastModified: '',
    },
  ]);
  assert.ok(csvExport.includes('"\'=SUM(A1:A2)"'));
  assert.ok(csvExport.includes('"\'@test"'));
});

test('pathGuard: blocks traversal, sibling-prefix escapes, unsafe URLs, and non-local AI endpoints', () => {
  const base = path.resolve('/tmp/qartu_root');
  assert.equal(assertPathInside(base, path.join(base, 'sub/file.locres')), path.resolve(base, 'sub/file.locres'));
  assert.throws(() => assertPathInside(base, path.resolve('/tmp/qartu_root_evil/file.locres')));
  assert.throws(() => assertPathInside(base, path.join(base, '../../etc/passwd')));

  assert.equal(isSafeExternalUrl('https://github.com/akintos/UnrealLocres'), true);
  assert.equal(isSafeExternalUrl('http://github.com/akintos/UnrealLocres'), false);
  assert.equal(isSafeExternalUrl('https://evil.example.com/payload'), false);

  assert.equal(isAllowedLocalAiEndpoint('http://127.0.0.1:11434'), true);
  assert.equal(isAllowedLocalAiEndpoint('http://localhost:11434'), true);
  assert.equal(isAllowedLocalAiEndpoint('https://api.external.com/v1'), false);
});

test('database & patchService: persists data, builds real .locres, backs up, installs, and SHA-256 restores', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartugame-test-'));
  let db: QartuDatabase | null = null;
  try {
    const dbDir = path.join(tmpRoot, 'db');
    const gameDir = path.join(tmpRoot, 'game');
    const buildsDir = path.join(tmpRoot, 'builds');
    const backupsDir = path.join(tmpRoot, 'backups');
    fs.mkdirSync(path.join(gameDir, 'Content/Localization/Game/ka'), { recursive: true });

    const originalLocresPath = path.join(gameDir, 'Content/Localization/Game/ka/Game.locres');
    const origBytes = writeLocresCompactV1([{ namespace: 'UI', key: 'PLAY', value: 'Play', sourceStringHash: 0 }]);
    fs.writeFileSync(originalLocresPath, origBytes);
    const originalHash = sha256File(originalLocresPath);

    db = new QartuDatabase(dbDir);
    await db.init();

    const project: GameProject = {
      id: 'proj_test',
      name: 'TestGame',
      executable: 'TestGame.exe',
      developer: 'QA',
      publisher: '',
      releaseYear: '2026',
      engine: 'UE5',
      engineVersion: '5.4.0',
      gameDir,
      platform: 'manual',
      installSizeBytes: origBytes.byteLength,
      sourceLanguage: 'en',
      targetLanguage: 'ka',
      availableLanguages: ['en'],
      archiveFormats: ['.locres'],
      encryptionDetected: false,
      aesKeyConfigured: false,
      antiCheatDetected: false,
      status: 'extracted',
      patchInstallPath: path.join(gameDir, 'Content/Localization/Game/ka'),
      patchPathVerified: true,
      aiProfile: 'natural_ka',
      aiInstructions: '',
      lastModified: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      stats: {
        totalStrings: 1,
        translatedStrings: 1,
        aiDraftStrings: 0,
        needsReviewStrings: 0,
        verifiedStrings: 1,
        skippedStrings: 0,
        errorStrings: 0,
        totalFonts: 0,
        replacedFonts: 0,
        totalAudio: 0,
        localizedAudio: 0,
      },
      extractionReport: {
        extractedTextAssets: 1,
        extractedFonts: 0,
        extractedAudio: 0,
        supportedNotExtracted: 0,
        partiallySupportedFormats: [],
        unsupportedFormats: [],
        encryptedArchives: [],
        requiresGameAdapter: false,
        notes: [],
      },
    };

    const entries: TranslationEntry[] = [
      {
        id: 'e1',
        projectId: project.id,
        sourceKey: 'PLAY',
        namespace: 'UI',
        sourceText: 'Play',
        translatedText: 'თამაში',
        sourceLang: 'en',
        targetLang: 'ka',
        filePath: 'Game.locres',
        assetType: 'locres',
        category: 'ui',
        status: 'verified',
        translationSource: 'manual',
        aiGenerated: false,
        bookmarked: false,
        tags: [],
        notes: '',
        validationWarnings: [],
        lastModified: new Date().toISOString(),
      },
    ];

    db.saveProject(project);
    db.saveEntries(project.id, entries);
    assert.equal(db.getProjects().length, 1);
    assert.equal(db.getEntries(project.id)[0].translatedText, 'თამაში');

    const build = buildRealPatchToDisk({
      projectId: project.id,
      buildsRoot: buildsDir,
      entries,
      format: 'locres',
      dryRun: false,
      targetLang: 'ka',
    });
    assert.ok(fs.existsSync(build.outputPath));
    const parsedBuilt = parseLocres(fs.readFileSync(build.outputPath));
    assert.equal(parsedBuilt.entries[0].value, 'თამაში');

    const rp = installBuiltFileIntoGame({
      projectId: project.id,
      build,
      gameDir,
      targetSubdir: 'Content/Localization/Game/ka',
      backupsRoot: backupsDir,
      gameVersion: '5.4.0',
    });
    assert.notEqual(sha256File(originalLocresPath), originalHash);
    assert.equal(rp.originalHashesRecorded, 1);

    const restored = executeVerifiedRestore({ gameDir, backupsRoot: backupsDir, restorePoint: rp });
    assert.equal(restored.filesRestored, 1);
    assert.equal(sha256File(originalLocresPath), originalHash);

    db.deleteProject(project.id);
    assert.equal(db.getProjects().length, 0);
  } finally {
    db?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('dependencyManager: allowlists official GitHub HTTPS URLs, blocks Oodle/zip-slip, persists manifest, and runs real health checks', async () => {
  // Official repos verified (no wrong DaKao823/repak)
  const repakDef = TOOL_DEFINITIONS.find((t) => t.id === 'repak');
  assert.ok(repakDef);
  assert.equal(repakDef.sourceUrl, 'https://github.com/trumank/repak');
  const ffmpegDef = TOOL_DEFINITIONS.find((t) => t.id === 'ffmpeg');
  assert.ok(ffmpegDef);
  assert.equal(ffmpegDef.sourceUrl, 'https://github.com/BtbN/FFmpeg-Builds');
  assert.equal(ffmpegDef.assetMatcher('ffmpeg-n7.1-latest-win64-lgpl-7.1.zip'), true);
  assert.equal(ffmpegDef.assetMatcher('ffmpeg-n7.1-latest-win64-gpl-7.1.zip'), false);

  // Download allowlist
  assert.equal(isAllowedDownloadUrl('https://api.github.com/repos/trumank/repak/releases/latest'), true);
  assert.equal(isAllowedDownloadUrl('https://objects.githubusercontent.com/some/asset.zip'), true);
  assert.equal(isAllowedDownloadUrl('http://github.com/trumank/repak'), false);
  assert.equal(isAllowedDownloadUrl('https://evil.example.com/repak.zip'), false);

  // Zip-slip & proprietary Oodle DLL guard
  assert.equal(validateArchiveEntrySafety('repak/repak.exe'), true);
  assert.equal(validateArchiveEntrySafety('../evil.exe'), false);
  assert.equal(validateArchiveEntrySafety('/abs/path.exe'), false);
  assert.equal(validateArchiveEntrySafety('C:\\Windows\\System32\\cmd.exe'), false);
  assert.equal(validateArchiveEntrySafety('bin/oo2core_9_win64.dll'), false);

  // Semver check
  assert.equal(isNewerVersion('0.2.4', '0.2.3'), true);
  assert.equal(isNewerVersion('v1.0.0', '0.9.9'), true);
  assert.equal(isNewerVersion('0.2.3', '0.2.3'), false);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-dep-'));
  try {
    // Manifest atomic persistence & SHA-256 verification
    const sampleFile = path.join(tmpRoot, 'sample.bin');
    fs.writeFileSync(sampleFile, Buffer.from('qartugame-integrity-check'));
    const sha = await computeFileSha256(sampleFile);
    assert.equal(sha.length, 64);

    saveToolManifest(tmpRoot, {
      repak: {
        id: 'repak',
        installedVersion: '0.2.3',
        executablePath: sampleFile,
        installedAt: new Date().toISOString(),
        lastCheckedAt: new Date().toISOString(),
        checksumSha256: sha,
        sourceUrl: 'https://github.com/trumank/repak',
        healthCheckOutput: 'repak 0.2.3',
      },
    });
    const loaded = loadToolManifest(tmpRoot);
    assert.equal(loaded.repak.checksumSha256, sha);
    assert.equal(loaded.repak.installedVersion, '0.2.3');

    // Real executable health check (cross-platform: pass vs fail exit code)
    const passRes = await runExecutableHealthCheck(process.execPath, ['-e', 'console.log("repak 0.2.3")']);
    assert.equal(passRes.ok, true);
    assert.ok(passRes.output.includes('repak 0.2.3'));

    const failRes = await runExecutableHealthCheck(process.execPath, ['-e', 'console.error("boom"); process.exit(2)']);
    assert.equal(failRes.ok, false);
    assert.ok(failRes.error?.includes('code 2'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('archiveService: parses RePak/Retoc outputs, blocks traversal, checks disk space, inspects synthetic .pak footer', async () => {
  const infoParsed = parseRepakInfoOutput(
    [
      'version: V11',
      'mount point: ../../../MyGame/',
      'encrypted: false',
      'compression: Oodle',
      '1284 files',
    ].join('\n'),
  );
  assert.equal(infoParsed.pakVersion, 11);
  assert.equal(infoParsed.mountPoint, '../../../MyGame/');
  assert.equal(infoParsed.encrypted, false);
  assert.equal(infoParsed.compression, 'Oodle');
  assert.equal(infoParsed.entryCount, 1284);
  assert.ok(infoParsed.warnings.some((w) => /oodle/i.test(w)));

  const repakList = parseRepakListOutput(
    'MyGame/Content/Localization/Game/en/Game.locres\nMyGame/Content/Fonts/Main.ttf\n',
  );
  assert.equal(repakList.length, 2);
  assert.equal(repakList[0].extension, '.locres');
  assert.equal(repakList[1].name, 'Main.ttf');

  const retocList = parseRetocListOutput(
    '---\n0x1A2B Game/Content/Dialogue/Intro.uasset\nGame/Content/UI/Menu.ubulk\n',
  );
  assert.equal(retocList.length, 2);
  assert.equal(retocList[0].extension, '.uasset');

  const baseDir = path.resolve('/tmp/qartu_extract');
  assert.ok(validateArchiveEntryPath(baseDir, 'Game/Content/Text/Game.locres').startsWith(baseDir));
  assert.throws(() => validateArchiveEntryPath(baseDir, '../../etc/passwd'));
  assert.throws(() => validateArchiveEntryPath(baseDir, 'C:\\Windows\\system32\\cmd.exe'));

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-arch-'));
  try {
    const space = getDiskSpace(tmpRoot);
    assert.ok(space.freeBytes > 0);
    assert.ok(space.totalBytes >= space.freeBytes);

    // Synthetic minimal .pak footer with magic 0x5A6F12E1 (V11 footer layout)
    const pakPath = path.join(tmpRoot, 'synthetic.pak');
    const buf = Buffer.alloc(256);
    const magicOff = buf.length - 172;
    buf.writeUInt32LE(0x5a6f12e1, magicOff);
    buf.writeUInt32LE(11, magicOff + 4);
    fs.writeFileSync(pakPath, buf);

    const inspected = await inspectArchive(pakPath, path.join(tmpRoot, 'empty-tools'));
    assert.equal(inspected.format, 'pak');
    assert.equal(inspected.backendTool, 'footer-only');
    assert.equal(inspected.fileSizeBytes, 256);
    assert.ok(inspected.warnings.length > 0);

    // Rejects invalid AES-256 key
    await assert.rejects(() => inspectArchive(pakPath, path.join(tmpRoot, 'empty-tools'), 'not-a-hex-key'));

    // Rejects unsupported extension
    const badPath = path.join(tmpRoot, 'notes.txt');
    fs.writeFileSync(badPath, 'hello');
    await assert.rejects(() => inspectArchive(badPath, path.join(tmpRoot, 'empty-tools')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('locToolService: reports missing tools honestly instead of faking success', async () => {
  const emptyToolsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qartu-notools-'));
  try {
    const locRes = await runUnrealLocres({
      toolsDir: emptyToolsDir,
      mode: 'export',
      locresPath: path.join(emptyToolsDir, 'a.locres'),
      targetPath: path.join(emptyToolsDir, 'a.csv'),
    });
    assert.equal(locRes.ok, false);
    assert.ok(locRes.error?.includes('UnrealLocres is not installed'));

    const bundledUe = getInstalledToolExecutable(emptyToolsDir, 'uehelper');
    const ueRes = await runUeHelper({
      toolsDir: emptyToolsDir,
      mode: 'extract-strings',
      inputPath: path.join(emptyToolsDir, 'a.uasset'),
      outputPath: path.join(emptyToolsDir, 'a.json'),
    });
    assert.equal(ueRes.ok, false);
    if (bundledUe) {
      assert.ok(ueRes.error?.includes('Input not found'));
      if (process.platform === 'win32') {
        const verRes = await runUeHelper({
          toolsDir: emptyToolsDir,
          mode: 'version',
          inputPath: '',
        });
        assert.equal(verRes.ok, true);
        assert.ok(verRes.stdout.includes('QartuUeHelper') || verRes.stdout.includes('"ok":true'));
      }
    } else {
      assert.ok(ueRes.error?.includes('QartuUeHelper'));
    }

    const ffmpegRes = await runFfmpegConvert({
      toolsDir: emptyToolsDir,
      inputPath: path.join(emptyToolsDir, 'a.wav'),
      outputPath: path.join(emptyToolsDir, 'a.ogg'),
      format: 'ogg',
    });
    assert.equal(ffmpegRes.ok, false);
    assert.ok(ffmpegRes.error?.includes('FFmpeg'));
  } finally {
    fs.rmSync(emptyToolsDir, { recursive: true, force: true });
  }
});

test('build/icon.ico: valid multi-size Windows PNG-in-ICO header (16, 32, 48, 256)', () => {
  const icoPath = path.resolve('build/icon.ico');
  assert.ok(fs.existsSync(icoPath), 'build/icon.ico must exist for electron-builder');
  const buf = fs.readFileSync(icoPath);
  assert.ok(buf.length > 1000);
  assert.equal(buf.readUInt16LE(0), 0); // reserved
  assert.equal(buf.readUInt16LE(2), 1); // ICO type
  assert.equal(buf.readUInt16LE(4), 4); // 4 embedded images
  const widths = [0, 1, 2, 3].map((i) => {
    const w = buf[6 + i * 16];
    return w === 0 ? 256 : w;
  });
  assert.deepEqual(widths, [16, 32, 48, 256]);
});

test('releaseConfig & ollamaSetup: only accepts real published Windows .exe releases and official Ollama HTTPS host', () => {
  assert.equal(isValidGitHubRepoSlug('Gogson25/QartuGame'), true);
  assert.equal(isValidGitHubRepoSlug('../bad/repo'), false);
  assert.equal(isValidGitHubRepoSlug('https://github.com/a/b'), false);

  assert.equal(
    isValidWindowsExeDownloadUrl('https://github.com/Gogson25/QartuGame/releases/download/v1.0.0/QartuGame-Setup.exe'),
    true,
  );
  assert.equal(
    isValidWindowsExeDownloadUrl('https://github.com/Gogson25/QartuGame/archive/refs/tags/v1.0.0.zip'),
    false,
  );
  assert.equal(
    isValidWindowsExeDownloadUrl('https://evil.example.com/QartuGame-Setup.exe'),
    false,
  );

  // Release without .exe assets returns honest not-ready message
  const noExe = parseWindowsReleasePayload({
    tag_name: 'v1.0.0',
    assets: [{ name: 'source-code.zip', browser_download_url: 'https://github.com/Gogson25/QartuGame/archive/v1.0.0.zip' }],
  });
  assert.equal(noExe.available, false);
  assert.equal(noExe.messageEn, 'Windows installer is not ready yet.');

  // Draft release returns not ready
  const draft = parseWindowsReleasePayload({
    tag_name: 'v1.0.0',
    draft: true,
    assets: [{ name: 'QartuGame-Setup.exe', browser_download_url: 'https://github.com/Gogson25/QartuGame/releases/download/v1.0.0/QartuGame-Setup.exe', size: 123456 }],
  });
  assert.equal(draft.available, false);

  // Real published .exe assets enable both installer and portable downloads
  const ready = parseWindowsReleasePayload({
    tag_name: 'v1.0.0',
    html_url: 'https://github.com/Gogson25/QartuGame/releases/tag/v1.0.0',
    assets: [
      { name: 'QartuGame-Setup.exe', browser_download_url: 'https://github.com/Gogson25/QartuGame/releases/download/v1.0.0/QartuGame-Setup.exe', size: 88_000_000 },
      { name: 'QartuGame-Portable.exe', browser_download_url: 'https://github.com/Gogson25/QartuGame/releases/download/v1.0.0/QartuGame-Portable.exe', size: 86_000_000 },
    ],
  });
  assert.equal(ready.available, true);
  assert.equal(ready.version, '1.0.0');
  assert.ok(ready.setupUrl?.endsWith('QartuGame-Setup.exe'));
  assert.ok(ready.portableUrl?.endsWith('QartuGame-Portable.exe'));

  // Official Ollama URL allowlist
  assert.equal(isAllowedOllamaDownloadUrl('https://ollama.com/download/OllamaSetup.exe'), true);
  assert.equal(isAllowedOllamaDownloadUrl('http://ollama.com/download/OllamaSetup.exe'), false);
  assert.equal(isAllowedOllamaDownloadUrl('https://evil.example.com/OllamaSetup.exe'), false);
});


