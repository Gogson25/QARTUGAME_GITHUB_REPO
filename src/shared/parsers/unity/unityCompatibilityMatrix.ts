import type {
  EngineCapabilityReport,
  UnityCompatibilityMatrixEntry,
  UnityCompressionType,
  UnityRuntimeType,
  UnitySupportLevel,
} from './unityTypes.js';

export const UNITY_ADAPTER_VERSION = '1.0.0';

/**
 * Maintained Unity compatibility matrix documenting exact verified capabilities,
 * compression support, licenses, and honest limitations per engine generation.
 */
export const UNITY_COMPATIBILITY_MATRIX: UnityCompatibilityMatrixEntry[] = [
  {
    id: 'unity_legacy_4_5',
    label: 'Unity 4.x – 5.x (Legacy)',
    versionRange: '4.0.0 – 5.6.x',
    serializedFormats: 'v9 – v17',
    extraction: 'supported_with_limitations',
    modification: 'supported_with_limitations',
    rebuild: 'supported_with_limitations',
    compressionSupport: ['none', 'lz4', 'lz4hc'],
    platformRestrictions: ['Windows Standalone x86/x64', 'Editor projects'],
    knownLimitations: [
      'LZMA-compressed legacy UnityWeb/UnityRaw bundles are detected and inspected but require external decompression before rebuilding.',
      'Legacy static bitmap fonts require full glyph-atlas rebuilding.',
    ],
    toolName: 'QartuGame Built-in Unity Parser',
    toolVersion: UNITY_ADAPTER_VERSION,
    license: 'First-party (MIT-compatible inside QartuGame)',
    testCoverage: 'partial_synthetic',
    knownFailures: ['LZMA stream decoding not yet bundled in pure-TS helper.'],
  },
  {
    id: 'unity_2017_2019',
    label: 'Unity 2017 – 2019',
    versionRange: '2017.1 – 2019.4',
    serializedFormats: 'v17 – v21',
    extraction: 'fully_supported',
    modification: 'supported_with_limitations',
    rebuild: 'supported_with_limitations',
    compressionSupport: ['none', 'lz4', 'lz4hc'],
    platformRestrictions: ['Windows Standalone x64/x86', 'Unity Editor projects'],
    knownLimitations: [
      'Static TextMeshPro font atlases are validated for Georgian glyph coverage; dynamic TMP assets and legacy TTF/OTF Font assets are prioritized for replacement.',
      'IL2CPP string literals compiled inside GameAssembly.dll are reported as read-only limitations.',
    ],
    toolName: 'QartuGame Built-in Unity Parser',
    toolVersion: UNITY_ADAPTER_VERSION,
    license: 'First-party',
    testCoverage: 'tested_synthetic',
    knownFailures: ['Custom stripped TypeTrees without external class databases require safe read-only fallback.'],
  },
  {
    id: 'unity_2020_2021',
    label: 'Unity 2020 – 2021',
    versionRange: '2020.1 – 2021.3',
    serializedFormats: 'v21 – v22',
    extraction: 'fully_supported',
    modification: 'supported_with_limitations',
    rebuild: 'supported_with_limitations',
    compressionSupport: ['none', 'lz4', 'lz4hc'],
    platformRestrictions: ['Windows Standalone x64/x86', 'Unity Editor projects'],
    knownLimitations: [
      'Addressables catalog.json (v1) is parsed, linked, and hash-updated; binary catalog.bin headers are detected with read-only warnings.',
      'Remote Addressables URLs are reported honestly without downloading remote assets.',
    ],
    toolName: 'QartuGame Built-in Unity Parser',
    toolVersion: UNITY_ADAPTER_VERSION,
    license: 'First-party',
    testCoverage: 'tested_synthetic',
    knownFailures: ['Remote-only Addressables groups cannot be patched offline.'],
  },
  {
    id: 'unity_2022',
    label: 'Unity 2022 LTS',
    versionRange: '2022.1 – 2022.3',
    serializedFormats: 'v22',
    extraction: 'fully_supported',
    modification: 'supported_with_limitations',
    rebuild: 'supported_with_limitations',
    compressionSupport: ['none', 'lz4', 'lz4hc'],
    platformRestrictions: ['Windows Standalone x64', 'Unity Editor projects'],
    knownLimitations: [
      'Unity Localization StringTable + SharedTableData, Smart Strings, XLIFF, JSON/XML/CSV/TSV/YAML, UI Toolkit UXML, UnityFS LZ4 bundles, and Addressables catalog.json are supported.',
      'Static TMP SDF atlases without Georgian glyphs cannot be safely synthesized from scratch offline without a Unity/Font atlas generator.',
    ],
    toolName: 'QartuGame Built-in Unity Parser',
    toolVersion: UNITY_ADAPTER_VERSION,
    license: 'First-party',
    testCoverage: 'tested_synthetic',
    knownFailures: ['Encrypted or custom-header studio AssetBundles are rejected safely.'],
  },
  {
    id: 'unity_2023_unity6',
    label: 'Unity 2023 / Unity 6',
    versionRange: '2023.1 – 6000.x',
    serializedFormats: 'v22+',
    extraction: 'supported_with_limitations',
    modification: 'supported_with_limitations',
    rebuild: 'supported_with_limitations',
    compressionSupport: ['none', 'lz4', 'lz4hc'],
    platformRestrictions: ['Windows Standalone x64', 'Unity Editor projects'],
    knownLimitations: [
      'Binary Addressables catalog.bin is standard in newer Unity 6 projects; inspection reports binary catalog metadata honestly while local JSON/YAML/loose/UnityFS bundle resources remain supported.',
      'Future serialized format revisions beyond v22 fall back safely to read-only inspection.',
    ],
    toolName: 'QartuGame Built-in Unity Parser',
    toolVersion: UNITY_ADAPTER_VERSION,
    license: 'First-party',
    testCoverage: 'tested_synthetic',
    knownFailures: ['Unknown serialized format versions > 22 are blocked from write-back to prevent corruption.'],
  },
];

export function matchUnityCompatibilityEntry(engineVersion: string): UnityCompatibilityMatrixEntry | undefined {
  const clean = (engineVersion || '').trim();
  if (/^6000\./.test(clean) || /^2023\./.test(clean)) {
    return UNITY_COMPATIBILITY_MATRIX.find((m) => m.id === 'unity_2023_unity6');
  }
  if (/^2022\./.test(clean)) {
    return UNITY_COMPATIBILITY_MATRIX.find((m) => m.id === 'unity_2022');
  }
  if (/^202[01]\./.test(clean)) {
    return UNITY_COMPATIBILITY_MATRIX.find((m) => m.id === 'unity_2020_2021');
  }
  if (/^201[789]\./.test(clean)) {
    return UNITY_COMPATIBILITY_MATRIX.find((m) => m.id === 'unity_2017_2019');
  }
  if (/^[45]\./.test(clean)) {
    return UNITY_COMPATIBILITY_MATRIX.find((m) => m.id === 'unity_legacy_4_5');
  }
  return undefined;
}

export function buildUnityCapabilityReport(params: {
  engineVersion: string;
  runtime: UnityRuntimeType;
  confidenceScore: number;
  hasAddressables: boolean;
  hasRemoteAddressables?: boolean;
  hasAssetBundles: boolean;
  hasLocalizationPackage: boolean;
  hasUnsupportedCompression?: boolean;
  bundleCompressions?: UnityCompressionType[];
}): EngineCapabilityReport {
  const entry = matchUnityCompatibilityEntry(params.engineVersion);
  const limitations: string[] = [];
  const supportedOperations: string[] = [
    'Multi-signal Unity detection',
    'Selective resource scanning',
    'TextAsset, JSON/XML/CSV/TSV/INI/YAML/PO/XLIFF extraction',
    'Translation Memory & Gemini context-aware translation',
    'Georgian Mkhedruli/Mtavruli font inspection',
    'Backup & restore integration',
  ];

  const hasLzma =
    params.hasUnsupportedCompression ||
    (params.bundleCompressions ?? []).some((c) => c === 'lzma' || c === 'lzham');

  if (params.confidenceScore < 45) {
    limitations.push('Unity detection confidence is low; manual confirmation recommended before modifying files.');
  }
  if (params.runtime === 'il2cpp') {
    limitations.push(
      'IL2CPP runtime detected: GameAssembly.dll and global-metadata.dat are kept read-only; hardcoded C# string literals inside compiled code cannot be safely patched by the asset pipeline.',
    );
  } else if (params.runtime === 'mono') {
    supportedOperations.push('Mono managed assembly inventory (read-only string resource inspection)');
  }
  if (params.hasRemoteAddressables) {
    limitations.push('Remote Addressables URLs detected; remote bundles are not downloaded or modified offline.');
  }
  if (hasLzma) {
    limitations.push('LZMA/LZHAM-compressed bundle detected; extraction/rebuild of LZMA blocks is currently limited.');
  }
  if (params.hasAssetBundles) {
    supportedOperations.push('UnityFS LZ4/Uncompressed AssetBundle parsing & surgical rebuild');
  }
  if (params.hasAddressables) {
    supportedOperations.push('Addressables catalog.json dependency mapping & hash consistency update');
  }
  if (params.hasLocalizationPackage) {
    supportedOperations.push('Unity Localization StringTable + SharedTableData ID preservation');
  }
  if (!entry) {
    limitations.push(`Unity version "${params.engineVersion || 'Unknown'}" is outside verified matrix entries; unknown serialized formats remain read-only.`);
  } else {
    limitations.push(...entry.knownLimitations.slice(0, 2));
  }

  let extraction: UnitySupportLevel = entry?.extraction ?? 'supported_with_limitations';
  let assetRebuilding: UnitySupportLevel = entry?.rebuild ?? 'supported_with_limitations';
  let fontModification: UnitySupportLevel = 'supported_with_limitations';
  let packaging: UnitySupportLevel = assetRebuilding;

  if (hasLzma && assetRebuilding === 'fully_supported') {
    assetRebuilding = 'supported_with_limitations';
    packaging = 'supported_with_limitations';
  }
  if (params.hasRemoteAddressables) {
    extraction = extraction === 'fully_supported' ? 'supported_with_limitations' : extraction;
    assetRebuilding = 'supported_with_limitations';
    packaging = 'supported_with_limitations';
  }
  if (params.confidenceScore < 35) {
    extraction = 'read_only_inspection';
    assetRebuilding = 'unsupported_format';
    packaging = 'unsupported_format';
  }

  const detection: UnitySupportLevel =
    params.confidenceScore >= 60 ? 'fully_supported' : 'supported_with_limitations';

  const overall: UnitySupportLevel =
    assetRebuilding === 'unsupported_format'
      ? 'read_only_inspection'
      : assetRebuilding === 'extraction_only'
        ? 'extraction_only'
        : limitations.length > 0
          ? 'supported_with_limitations'
          : 'fully_supported';

  return {
    overall,
    capabilities: {
      detection,
      extraction,
      translation: 'fully_supported',
      fontModification,
      assetRebuilding,
      packaging,
      runtimeVerification: 'read_only_inspection',
    },
    supportedOperations,
    limitations: Array.from(new Set(limitations)),
    notes: [
      entry
        ? `Matched compatibility profile: ${entry.label} (${entry.versionRange}).`
        : 'Using conservative Unity compatibility defaults.',
      'In-game visual verification requires launching the target game build.',
    ],
  };
}
