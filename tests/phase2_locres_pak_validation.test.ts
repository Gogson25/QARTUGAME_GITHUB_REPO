import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  stageLocalizationTargetsToDir,
  verifyExtractedPakLocalizationPayloads,
} from '../electron/services/patchService.js';
import {
  buildLocalizationOutputPreview,
  diagnoseLocalizationActivation,
  isCookedFTextLocresEligible,
} from '../src/shared/localizationDiagnostics.js';
import {
  LOCMETA_MAGIC,
  parseLocmeta,
  writeLocmetaV1,
} from '../src/shared/parsers/locmetaParser.js';
import {
  parseLocres,
  resolveFTextLocresIdentity,
  ueStrCrc32,
  writeLocresOptimizedV3,
} from '../src/shared/parsers/locresParser.js';
import type { TranslationEntry } from '../src/shared/types.js';
import { safeRemoveTempDir } from './helpers/cleanup.js';

function makeEntry(
  overrides: Partial<TranslationEntry> & Pick<TranslationEntry, 'id' | 'sourceKey' | 'sourceText' | 'translatedText'>,
): TranslationEntry {
  return {
    projectId: 'proj_maries_room_p2',
    namespace: 'Default',
    sourceLang: 'en',
    targetLang: 'ka',
    filePath: 'MariesRoom/Content/Blueprints/UI/MainMenu.uasset',
    assetType: 'uasset',
    sourceKind: 'ftext',
    category: 'ui',
    status: 'translated',
    translationSource: 'manual',
    aiGenerated: false,
    bookmarked: false,
    tags: [],
    notes: '',
    validationWarnings: [],
    lastModified: new Date().toISOString(),
    ...overrides,
  };
}

test('cooked FText entries synthesize Game.locres + Game.locmeta with normalized root namespace and CRC-32 hashes', () => {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-p2-ftext-synth-'));
  try {
    const entries: TranslationEntry[] = [
      makeEntry({
        id: 'ft_1',
        namespace: 'Default',
        historyType: 'Base',
        sourceKey: 'TextBlock_Play.Text::A1B2C3D4E5F60718293A4B5C6D7E8F90',
        sourceText: 'Start Game',
        translatedText: 'თამაშის დაწყება',
      }),
      makeEntry({
        id: 'ft_2',
        namespace: 'NormalExport',
        historyType: 'Base',
        sourceKey: 'ExecuteUbergraph_Laptop.EX_TextConst[0]::F0E1D2C3B4A5968778695A4B3C2D1E0F',
        sourceText: 'Open Laptop',
        translatedText: 'ლეპტოპის გახსნა',
      }),
      makeEntry({
        id: 'ft_3',
        namespace: 'Default',
        historyType: 'BinaryFallback_Base',
        sourceKey: 'BinaryFallback.99887766554433221100AABBCCDDEEFF',
        sourceText: 'Examine Desk',
        translatedText: 'მაგიდის დათვალიერება',
      }),
      // CultureInvariant / None entries MUST NOT enter synthesized Game.locres
      makeEntry({
        id: 'ft_ci',
        namespace: 'Default',
        historyType: 'None',
        cultureInvariant: true,
        sourceKey: 'Label_Invariant.Text::11112222333344445555666677778888',
        sourceText: 'Version 1.0',
        translatedText: 'ვერსია 1.0',
      }),
      // Synthetic non-cooked Blueprint key MUST remain excluded
      makeEntry({
        id: 'ft_synth_short',
        namespace: 'UI',
        sourceKey: 'BtnPlay.Text::KEY1',
        sourceText: 'Back',
        translatedText: 'უკან',
      }),
    ];

    assert.equal(isCookedFTextLocresEligible(entries[0]), true);
    assert.equal(isCookedFTextLocresEligible(entries[1]), true);
    assert.equal(isCookedFTextLocresEligible(entries[2]), true);
    assert.equal(isCookedFTextLocresEligible(entries[3]), false);
    assert.equal(isCookedFTextLocresEligible(entries[4]), false);

    assert.deepEqual(
      resolveFTextLocresIdentity({
        namespace: 'Default',
        key: 'BinaryFallback.99887766554433221100AABBCCDDEEFF',
        assetType: 'uasset',
        sourceKind: 'ftext',
      }),
      {
        namespace: '',
        key: '99887766554433221100AABBCCDDEEFF',
        normalized: true,
      },
    );

    const preview = buildLocalizationOutputPreview({
      entries,
      targetCulture: 'ka',
      strategy: 'override_all',
      overrideCultures: ['en'],
    });
    assert.ok(preview.length >= 1);
    assert.ok(
      preview[0].pakVirtualPaths.some((p) => p.toLowerCase().endsWith('/content/localization/game/game.locmeta')),
      'buildLocalizationOutputPreview must include Game.locmeta for synthesized cooked FText targets',
    );

    const staged = stageLocalizationTargetsToDir({
      stageRoot: stageDir,
      entries,
      fonts: [],
      targetLang: 'ka',
      strategy: 'override_all',
      overrideCulture: 'en',
    });

    assert.equal(staged.synthesizedFromFText, true);
    assert.equal(staged.primaryLocresValid, true);
    assert.equal(staged.roundTripValidated, true);
    assert.equal(staged.totalEntriesWritten, 3);
    assert.ok(staged.totalBytesWritten > 60);
    assert.equal(staged.hasLocmeta, true);

    const locresPath = path.join(stageDir, 'MariesRoom/Content/Localization/Game/en/Game.locres');
    const locmetaPath = path.join(stageDir, 'MariesRoom/Content/Localization/Game/Game.locmeta');
    assert.equal(fs.existsSync(locresPath), true);
    assert.equal(fs.existsSync(locmetaPath), true);

    const parsedLocres = parseLocres(new Uint8Array(fs.readFileSync(locresPath)));
    assert.equal(parsedLocres.entries.length, 3);
    const byKey = new Map(parsedLocres.entries.map((e) => [`${e.namespace}|${e.key}`, e]));
    assert.equal(byKey.get('|A1B2C3D4E5F60718293A4B5C6D7E8F90')?.value, 'თამაშის დაწყება');
    assert.equal(
      byKey.get('|A1B2C3D4E5F60718293A4B5C6D7E8F90')?.sourceStringHash,
      ueStrCrc32('Start Game'),
    );
    assert.equal(byKey.get('|F0E1D2C3B4A5968778695A4B3C2D1E0F')?.value, 'ლეპტოპის გახსნა');
    assert.equal(byKey.get('|99887766554433221100AABBCCDDEEFF')?.value, 'მაგიდის დათვალიერება');

    const metaBytes = new Uint8Array(fs.readFileSync(locmetaPath));
    assert.deepEqual(metaBytes.subarray(0, 16), LOCMETA_MAGIC);
    const parsedMeta = parseLocmeta(metaBytes);
    assert.equal(parsedMeta.nativeCulture, 'en');
    assert.ok(parsedMeta.compiledCultures.includes('en'));
    assert.ok(parsedMeta.compiledCultures.includes('ka'));
  } finally {
    safeRemoveTempDir(stageDir);
  }
});

test('stageLocalizationTargetsToDir never fabricates roundTripValidated=true when 0 .locres files are staged', () => {
  const stageBpOnly = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-p2-bp-no-locres-'));
  try {
    const bpEntries: TranslationEntry[] = [
      makeEntry({
        id: 'bp_1',
        namespace: 'UI',
        sourceKey: 'BtnPlay.Text::KEY1',
        sourceText: 'Start Game',
        translatedText: 'თამაშის დაწყება',
      }),
    ];

    const staged = stageLocalizationTargetsToDir({
      stageRoot: stageBpOnly,
      entries: bpEntries,
      fonts: [],
      targetLang: 'ka',
      strategy: 'override_all',
      overrideCulture: 'en',
    });

    assert.equal(staged.stagedRelativePaths.length, 0);
    assert.equal(staged.totalEntriesWritten, 0);
    assert.equal(staged.roundTripValidated, undefined);

    const diag = diagnoseLocalizationActivation({
      targetCulture: 'ka',
      locresBytesWritten: staged.totalBytesWritten,
      locresEntriesWritten: staged.totalEntriesWritten,
      georgianEntriesCount: 0,
      roundTripValidated: staged.roundTripValidated,
      roundTripError: staged.roundTripError,
      cultureActivationStrategy: 'override_all',
      overrideCulture: 'en',
    });

    const rtCheck = diag.verificationChecks?.find((c) => c.id === 'locres_keys_roundtrip');
    assert.ok(rtCheck);
    assert.equal(rtCheck.status, 'pending');
    assert.notEqual(rtCheck.detailEn, 'Keys verified');
    assert.equal(rtCheck.detailEn, 'Not applicable (no .locres staged)');
  } finally {
    safeRemoveTempDir(stageBpOnly);
  }
});

test('verifyExtractedPakLocalizationPayloads distinguishes valid vs empty, missing-Georgian, and corrupt payloads', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-p2-pak-sem-'));
  try {
    const locRel = 'MariesRoom/Content/Localization/Game/en/Game.locres';
    const metaRel = 'MariesRoom/Content/Localization/Game/Game.locmeta';
    const locAbs = path.join(tmpDir, locRel);
    const metaAbs = path.join(tmpDir, metaRel);
    fs.mkdirSync(path.dirname(locAbs), { recursive: true });

    const validEntries = [
      {
        namespace: '',
        key: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
        sourceStringHash: ueStrCrc32('Start'),
        value: 'დაწყება',
      },
    ];
    fs.writeFileSync(locAbs, writeLocresOptimizedV3(validEntries));
    fs.writeFileSync(
      metaAbs,
      writeLocmetaV1({
        nativeCulture: 'en',
        nativeLocRes: 'en/Game.locres',
        compiledCultures: ['en', 'ka'],
      }),
    );

    const validRes = verifyExtractedPakLocalizationPayloads({
      extractedDir: tmpDir,
      locresPaths: [locRel],
      locmetaPaths: [metaRel],
      expectedLocresEntries: validEntries,
      requireGeorgian: true,
    });
    assert.equal(validRes.locresSemanticVerified, true);
    assert.equal(validRes.locmetaSemanticVerified, true);
    assert.equal(validRes.locresParsedEntriesCount, 1);
    assert.equal(validRes.semanticValidationErrors.length, 0);

    // 0-entry 37-byte .locres must fail semantic verification
    fs.writeFileSync(locAbs, writeLocresOptimizedV3([]));
    const emptyRes = verifyExtractedPakLocalizationPayloads({
      extractedDir: tmpDir,
      locresPaths: [locRel],
      locmetaPaths: [metaRel],
      requireGeorgian: true,
    });
    assert.equal(emptyRes.locresSemanticVerified, false);
    assert.ok(emptyRes.semanticValidationErrors.some((e) => e.includes('parsed 0 localization entries')));

    // Valid non-empty .locres with English-only strings fails requireGeorgian check
    fs.writeFileSync(
      locAbs,
      writeLocresOptimizedV3([
        {
          namespace: '',
          key: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
          sourceStringHash: ueStrCrc32('Start'),
          value: 'Start',
        },
      ]),
    );
    const noGeorgianRes = verifyExtractedPakLocalizationPayloads({
      extractedDir: tmpDir,
      locresPaths: [locRel],
      locmetaPaths: [metaRel],
      requireGeorgian: true,
    });
    assert.equal(noGeorgianRes.locresSemanticVerified, false);
    assert.ok(noGeorgianRes.semanticValidationErrors.some((e) => e.includes('0 Georgian UTF-16LE entries')));

    // Corrupt .locmeta bytes must fail locmetaSemanticVerified
    fs.writeFileSync(locAbs, writeLocresOptimizedV3(validEntries));
    fs.writeFileSync(metaAbs, Buffer.from([0x00, 0x01, 0x02, 0x03]));
    const badMetaRes = verifyExtractedPakLocalizationPayloads({
      extractedDir: tmpDir,
      locresPaths: [locRel],
      locmetaPaths: [metaRel],
      expectedLocresEntries: validEntries,
      requireGeorgian: true,
    });
    assert.equal(badMetaRes.locresSemanticVerified, true);
    assert.equal(badMetaRes.locmetaSemanticVerified, false);
    assert.ok(badMetaRes.semanticValidationErrors.some((e) => e.includes('Game.locmeta failed binary parse')));
  } finally {
    safeRemoveTempDir(tmpDir);
  }
});
