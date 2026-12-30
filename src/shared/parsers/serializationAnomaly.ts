/**
 * Universal Unreal Engine binary serialization anomaly taxonomy, hex-window inspector,
 * root-cause classifier, and diagnostic summarizer.
 */

export type UeSerializationAnomalySeverity = 'info' | 'warning' | 'critical';

export type UeSerializationAnomalySubsystem =
  | 'locres'
  | 'locmeta'
  | 'uasset'
  | 'pak'
  | 'iostore';

export type UeSerializationAnomalyCode =
  | 'locres_magic_mismatch'
  | 'locres_unsupported_version'
  | 'locres_string_array_offset_oob'
  | 'locres_string_index_oob'
  | 'locres_refcount_mismatch'
  | 'locres_trailing_or_gap_bytes'
  | 'locres_fstring_length_corrupt'
  | 'locres_encoding_replacement_char'
  | 'locres_duplicate_namespace_key'
  | 'locres_unusual_hash_zero'
  | 'locres_truncated_stream'
  | 'locres_inline_fallback_used'
  | 'locmeta_magic_mismatch'
  | 'locmeta_wrong_legacy_guid'
  | 'locmeta_unsupported_version'
  | 'locmeta_trailing_bytes'
  | 'locmeta_empty_native_fields'
  | 'locmeta_truncated_stream'
  | 'uasset_missing_uexp'
  | 'uasset_unversioned_properties'
  | 'uasset_serialization_exception'
  | 'uasset_kismet_bytecode_drift'
  | 'uasset_oodle_or_compression_failure'
  | 'uasset_aes_encryption_failure'
  | 'uasset_version_mismatch'
  | 'uasset_engine_custom_format';

export interface UeSerializationAnomaly {
  code: UeSerializationAnomalyCode;
  severity: UeSerializationAnomalySeverity;
  subsystem: UeSerializationAnomalySubsystem;
  filePath?: string;
  offset?: number;
  byteLength?: number;
  expected?: string;
  actual?: string;
  message: string;
  likelyCause: string;
  suggestedFix: string;
  contextHex?: string;
  sampleKey?: string;
}

export interface SerializationAnomalySummaryGroup {
  code: UeSerializationAnomalyCode;
  severity: UeSerializationAnomalySeverity;
  subsystem: UeSerializationAnomalySubsystem;
  count: number;
  likelyCause: string;
  suggestedFix: string;
  sampleFiles: string[];
  sampleMessages: string[];
}

export interface SerializationAnomalyReport {
  totalCount: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  bySubsystem: Record<string, number>;
  groups: SerializationAnomalySummaryGroup[];
  generatedAt: string;
}

/**
 * Formats a bounded hexadecimal byte window centered around `offset` for forensic inspection
 * of corrupt or drifted binary Unreal Engine headers and FString records.
 */
export function formatHexWindow(
  bytes: Uint8Array,
  offset: number,
  radius = 12,
): string {
  if (!bytes || bytes.byteLength === 0) return '';
  const clamped = Math.max(0, Math.min(bytes.byteLength - 1, Math.floor(offset)));
  const start = Math.max(0, clamped - radius);
  const end = Math.min(bytes.byteLength, clamped + radius);
  const parts: string[] = [];
  for (let i = start; i < end; i += 1) {
    const hex = bytes[i].toString(16).toUpperCase().padStart(2, '0');
    parts.push(i === clamped ? `[${hex}]` : hex);
  }
  return `@${start}..${end - 1}: ${parts.join(' ')}`;
}

/**
 * Classifies QartuUeHelper / CUE4Parse / UAssetAPI package serialization errors into
 * actionable diagnostic anomaly records (covering UE4.18 Blueprints, Days Gone custom
 * serialization, UE5 unversioned Zen properties, Oodle, AES, and missing .uexp pairs).
 */
export function classifyUassetSerializationFailure(
  filePath: string,
  reason: string,
): UeSerializationAnomaly {
  const r = (reason || '').trim();
  const lower = r.toLowerCase();

  if (/missing.*\.uexp|\.uexp.*missing|companion.*\.uexp|bulk.*missing/i.test(r)) {
    return {
      code: 'uasset_missing_uexp',
      severity: 'warning',
      subsystem: 'uasset',
      filePath,
      message: `${filePath}: ${r}`,
      likelyCause: 'The .uasset header was extracted or discovered without its matching .uexp export payload.',
      suggestedFix: 'Extract .uasset and .uexp atomically together (check archive batching and selective extraction filters).',
    };
  }

  if (/unversioned|mapping|usmap|schema/i.test(r)) {
    return {
      code: 'uasset_unversioned_properties',
      severity: 'critical',
      subsystem: 'uasset',
      filePath,
      message: `${filePath}: ${r}`,
      likelyCause: 'Game uses unversioned Zen/IoStore property serialization requiring an Unreal .usmap mappings file.',
      suggestedFix: 'Provide a matching .usmap mappings file for the game version or prioritize compiled .locres extraction.',
    };
  }

  if (/kismet|bytecode|ex_textconst|ex_let|script\s*serialization/i.test(r)) {
    return {
      code: 'uasset_kismet_bytecode_drift',
      severity: 'warning',
      subsystem: 'uasset',
      filePath,
      message: `${filePath}: ${r}`,
      likelyCause: 'Engine-specific Kismet bytecode opcode drift (common in UE4.16–4.25 games with custom blueprint nodes).',
      suggestedFix: 'Inspect the failing Blueprint package with QartuUeHelper diagnostics; normal FText property exports remain unaffected.',
    };
  }

  if (/oodle|oo2core|decompression|zlib|lz4|zstd/i.test(r)) {
    return {
      code: 'uasset_oodle_or_compression_failure',
      severity: 'critical',
      subsystem: 'uasset',
      filePath,
      message: `${filePath}: ${r}`,
      likelyCause: 'Archive or asset compression codec (e.g. Oodle oo2core_*.dll) is missing or mismatched.',
      suggestedFix: 'Configure the matching oo2core_*.dll in Dependency Manager and re-test archive extraction.',
    };
  }

  if (/aes|decrypt|encrypted|invalid\s+key|bad\s+key/i.test(r)) {
    return {
      code: 'uasset_aes_encryption_failure',
      severity: 'critical',
      subsystem: 'uasset',
      filePath,
      message: `${filePath}: ${r}`,
      likelyCause: 'Asset or container payload is AES-encrypted and the supplied key is missing or incorrect.',
      suggestedFix: 'Verify the 64-hex AES-256 key configured for this project.',
    };
  }

  if (/version.*mismatch|unsupported.*version|engine\s*version|file\s*version/i.test(r) || lower.includes('farchive')) {
    return {
      code: 'uasset_version_mismatch',
      severity: 'warning',
      subsystem: 'uasset',
      filePath,
      message: `${filePath}: ${r}`,
      likelyCause: 'Parser UE version preset differs from the game cooker version (e.g., customized UE4.18–4.27 branch).',
      suggestedFix: 'Record exact base .pak version and UE build hint in diagnostics; verify QartuUeHelper version override.',
    };
  }

  if (/custom\s*struct|unknown\s*property|not\s*implemented|unexpected\s*tag/i.test(r)) {
    return {
      code: 'uasset_engine_custom_format',
      severity: 'warning',
      subsystem: 'uasset',
      filePath,
      message: `${filePath}: ${r}`,
      likelyCause: 'Game uses custom studio-modified Unreal structs or property serialization tags (common in AAA UE4 forks).',
      suggestedFix: 'Capture the anomaly report and rely on .locres/StringTable targets or extend struct handling for this pattern.',
    };
  }

  return {
    code: 'uasset_serialization_exception',
    severity: 'warning',
    subsystem: 'uasset',
    filePath,
    message: `${filePath}: ${r || 'Unknown UAsset serialization failure'}`,
    likelyCause: 'Unexpected binary layout, truncated export, or unhandled CUE4Parse/UAssetAPI serialization state.',
    suggestedFix: 'Export the full Diagnostic ZIP and inspect serialization-anomalies.json for affected package patterns.',
  };
}

/**
 * Aggregates raw anomalies into a compact, actionable forensic report grouped by anomaly code.
 */
export function summarizeSerializationAnomalies(
  anomalies: UeSerializationAnomaly[],
): SerializationAnomalyReport {
  const bySubsystem: Record<string, number> = {};
  const groupsMap = new Map<string, SerializationAnomalySummaryGroup>();
  let criticalCount = 0;
  let warningCount = 0;
  let infoCount = 0;

  for (const a of anomalies) {
    if (a.severity === 'critical') criticalCount += 1;
    else if (a.severity === 'warning') warningCount += 1;
    else infoCount += 1;

    bySubsystem[a.subsystem] = (bySubsystem[a.subsystem] ?? 0) + 1;

    let group = groupsMap.get(a.code);
    if (!group) {
      group = {
        code: a.code,
        severity: a.severity,
        subsystem: a.subsystem,
        count: 0,
        likelyCause: a.likelyCause,
        suggestedFix: a.suggestedFix,
        sampleFiles: [],
        sampleMessages: [],
      };
      groupsMap.set(a.code, group);
    }
    group.count += 1;
    if (a.filePath && group.sampleFiles.length < 8 && !group.sampleFiles.includes(a.filePath)) {
      group.sampleFiles.push(a.filePath);
    }
    if (a.message && group.sampleMessages.length < 5 && !group.sampleMessages.includes(a.message)) {
      group.sampleMessages.push(a.message);
    }
  }

  const severityRank: Record<UeSerializationAnomalySeverity, number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  const groups = Array.from(groupsMap.values()).sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity] || b.count - a.count,
  );

  return {
    totalCount: anomalies.length,
    criticalCount,
    warningCount,
    infoCount,
    bySubsystem,
    groups,
    generatedAt: new Date().toISOString(),
  };
}
