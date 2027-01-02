/**
 * Layered Unity TypeTree recovery registry.
 *
 * Resolution order (highest fidelity first):
 *   1. embedded_typetree  — TypeTree embedded directly inside the SerializedFile (or extracted lossless dump)
 *   2. external_classdb   — External class database / TypeTree JSON cache (e.g., QartuUnityHelper classdata.tpk)
 *   3. mono_ecmaref       — Mono ECMA-335 / MonoCecil reconstructed layout (verified complete schemas only)
 *   4. il2cpp_helper      — Helper-recovered IL2CPP layout JSON (e.g., AssetsTools.NET.Cpp2IL / Cpp2IL)
 *   5. read_only_fallback — Safe fallback (null TypeTree + explicit diagnostic reason; never guesses layouts)
 */

import {
  readObjectByTypeTree,
  writeObjectByTypeTree,
  type UnityTypeTree,
} from './unityTypeTree.js';
import {
  buildUnityTypeTreeFromSchemaNodes,
  reconstructMonoTypeTreesFromAssembly,
  type TypeTreeSchemaNodeInput,
} from './unityMonoTypeTree.js';

export type UnityTypeTreeSourceLayer =
  | 'embedded_typetree'
  | 'external_classdb'
  | 'mono_ecmaref'
  | 'il2cpp_helper'
  | 'read_only_fallback';

export type DumpTypeTreeSourceLayer = Exclude<UnityTypeTreeSourceLayer, 'read_only_fallback'>;

export interface UnityTypeTreeLookupRequest {
  typeId: number;
  classId?: number;
  scriptClassName?: string;
  scriptNamespace?: string;
  scriptAssemblyName?: string;
  embeddedTypeTree?: UnityTypeTree | null;
}

export interface UnityTypeTreeResolution {
  typeTree: UnityTypeTree | null;
  layer: UnityTypeTreeSourceLayer;
  key?: string;
  reason: string;
}

export interface ExternalTypeTreeDumpEntry {
  fullName: string;
  source?: DumpTypeTreeSourceLayer;
  formatVersion?: number;
  complete?: boolean;
  roundTripVerified?: boolean;
  incompleteReason?: string;
  nodes: TypeTreeSchemaNodeInput[];
}

export interface ExternalTypeTreeDumpFile {
  unityVersion?: string;
  generatedBy?: string;
  types: ExternalTypeTreeDumpEntry[];
}

function makeCandidateKeys(req: UnityTypeTreeLookupRequest): string[] {
  const keys: string[] = [];
  const cls = req.scriptClassName?.trim();
  const ns = req.scriptNamespace?.trim();
  if (ns && cls) keys.push(`${ns}.${cls}`);
  if (cls) keys.push(cls);
  if (req.classId !== undefined) keys.push(`classId:${req.classId}`);
  return keys;
}

function parseDumpSourceLayer(
  rawSource: unknown,
  generatedBy?: unknown,
): DumpTypeTreeSourceLayer {
  if (
    rawSource === 'embedded_typetree' ||
    rawSource === 'external_classdb' ||
    rawSource === 'mono_ecmaref' ||
    rawSource === 'il2cpp_helper'
  ) {
    return rawSource;
  }
  const gen = typeof generatedBy === 'string' ? generatedBy.toLowerCase() : '';
  if (gen.includes('il2cpp') || gen.includes('cpp2il')) return 'il2cpp_helper';
  if (gen.includes('mono_cecil') || gen.includes('ecmaref')) return 'mono_ecmaref';
  return 'external_classdb';
}

const KNOWN_PRIMITIVE_BYTE_SIZES: Record<string, number> = {
  bool: 1,
  char: 1,
  SInt8: 1,
  UInt8: 1,
  SInt16: 2,
  short: 2,
  UInt16: 2,
  'unsigned short': 2,
  SInt32: 4,
  int: 4,
  UInt32: 4,
  'unsigned int': 4,
  float: 4,
  SInt64: 8,
  'long long': 8,
  UInt64: 8,
  'unsigned long long': 8,
  double: 8,
};

/**
 * Validates TypeTree node hierarchy & basic metadata invariants so corrupted or
 * fabricated dumps cannot cause malformed binary serialization.
 */
export function validateTypeTreeStructure(tree: UnityTypeTree): { valid: boolean; reason?: string } {
  if (!tree.nodes || tree.nodes.length === 0) {
    return { valid: false, reason: 'TypeTree contains zero nodes.' };
  }
  if (tree.nodes[0].level !== 0) {
    return { valid: false, reason: `Root node level must be 0 (found ${tree.nodes[0].level}).` };
  }
  let prevLevel = 0;
  for (let i = 0; i < tree.nodes.length; i += 1) {
    const n = tree.nodes[i];
    if (!n.type || !n.name) {
      return { valid: false, reason: `Node ${i} is missing type or field name.` };
    }
    if (n.level < 0 || n.level > 64) {
      return { valid: false, reason: `Node ${i} (${n.name}) has invalid level ${n.level}.` };
    }
    if (i > 0 && n.level > prevLevel + 1) {
      return {
        valid: false,
        reason: `Node ${i} (${n.name}) jumps depth from ${prevLevel} to ${n.level}.`,
      };
    }
    const expectedPrimSize = KNOWN_PRIMITIVE_BYTE_SIZES[n.type];
    if (expectedPrimSize !== undefined && n.byteSize > 0 && n.byteSize !== expectedPrimSize) {
      return {
        valid: false,
        reason: `Primitive node "${n.name}" (${n.type}) has mismatched byteSize ${n.byteSize} (expected ${expectedPrimSize}).`,
      };
    }
    if (n.type === 'Array') {
      const sizeChild = tree.nodes[i + 1];
      if (!sizeChild || sizeChild.level !== n.level + 1 || sizeChild.name !== 'size') {
        return { valid: false, reason: `Array node "${n.name}" at index ${i} is missing "size" child.` };
      }
      const dataChild = tree.nodes[i + 2];
      if (!dataChild || dataChild.level !== n.level + 1) {
        return { valid: false, reason: `Array node "${n.name}" at index ${i} is missing element definition.` };
      }
    }
    prevLevel = n.level;
  }
  return { valid: true };
}

/**
 * Verifies a TypeTree by decoding actual serialized bytes and re-encoding them,
 * requiring near-exact consumption and byte-for-byte identity on re-serialization.
 */
export function verifyTypeTreeRoundTripAgainstSample(
  sampleBytes: Uint8Array,
  tree: UnityTypeTree,
  littleEndian = true,
): { valid: boolean; bytesConsumed: number; trailingBytes: number; reason?: string } {
  const structCheck = validateTypeTreeStructure(tree);
  if (!structCheck.valid) {
    return { valid: false, bytesConsumed: 0, trailingBytes: sampleBytes.length, reason: structCheck.reason };
  }
  try {
    const decoded = readObjectByTypeTree(sampleBytes, tree, littleEndian);
    if (decoded.trailingBytes.length > 3) {
      return {
        valid: false,
        bytesConsumed: decoded.bytesConsumed,
        trailingBytes: decoded.trailingBytes.length,
        reason: `Incomplete read: ${decoded.trailingBytes.length} trailing unread bytes remain.`,
      };
    }
    const reencoded = writeObjectByTypeTree(decoded.value, tree, littleEndian, decoded.trailingBytes);
    if (reencoded.length !== sampleBytes.length) {
      return {
        valid: false,
        bytesConsumed: decoded.bytesConsumed,
        trailingBytes: decoded.trailingBytes.length,
        reason: `Round-trip byte length mismatch (${reencoded.length} vs ${sampleBytes.length}).`,
      };
    }
    for (let i = 0; i < sampleBytes.length; i += 1) {
      if (reencoded[i] !== sampleBytes[i]) {
        return {
          valid: false,
          bytesConsumed: decoded.bytesConsumed,
          trailingBytes: decoded.trailingBytes.length,
          reason: `Round-trip byte mismatch at offset ${i}.`,
        };
      }
    }
    return {
      valid: true,
      bytesConsumed: decoded.bytesConsumed,
      trailingBytes: decoded.trailingBytes.length,
    };
  } catch (err) {
    return {
      valid: false,
      bytesConsumed: 0,
      trailingBytes: sampleBytes.length,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Validates and normalizes an external TypeTree JSON dump (from QartuUnityHelper,
 * classdata.tpk extractor, or UnityPy JSON export). Rejects malformed nodes safely
 * and preserves completeness flags so incomplete dumps stay read-only.
 */
export function parseExternalTypeTreeDumpJson(rawJson: string): {
  valid: boolean;
  unityVersion?: string;
  generatedBy?: string;
  entries: ExternalTypeTreeDumpEntry[];
  warnings: string[];
} {
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      valid: false,
      entries: [],
      warnings: [`Invalid TypeTree dump JSON: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, entries: [], warnings: ['TypeTree dump root must be a JSON object.'] };
  }
  const obj = parsed as Record<string, unknown>;
  const rawTypes = Array.isArray(obj.types) ? obj.types : [];
  const entries: ExternalTypeTreeDumpEntry[] = [];

  for (const item of rawTypes) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const fullName = typeof rec.fullName === 'string' ? rec.fullName.trim() : '';
    const nodesRaw = Array.isArray(rec.nodes) ? rec.nodes : [];
    const completeFlag = typeof rec.complete === 'boolean' ? rec.complete : undefined;
    const roundTripFlag =
      typeof rec.roundTripVerified === 'boolean' ? rec.roundTripVerified : undefined;
    const incompleteReason =
      typeof rec.incompleteReason === 'string' ? rec.incompleteReason : undefined;
    const source = parseDumpSourceLayer(rec.source, obj.generatedBy);

    // Allow explicitly flagged incomplete entries with 0 nodes so diagnostic status survives
    if (!fullName || nodesRaw.length > 8192 || (nodesRaw.length === 0 && completeFlag !== false)) {
      warnings.push(`Skipped invalid TypeTree dump entry "${fullName || 'unnamed'}".`);
      continue;
    }

    const nodes: TypeTreeSchemaNodeInput[] = [];
    let validNodes = true;
    for (const nr of nodesRaw) {
      if (!nr || typeof nr !== 'object') {
        validNodes = false;
        break;
      }
      const n = nr as Record<string, unknown>;
      if (
        typeof n.level !== 'number' ||
        !Number.isInteger(n.level) ||
        n.level < 0 ||
        n.level > 64 ||
        typeof n.type !== 'string' ||
        !n.type ||
        typeof n.name !== 'string' ||
        !n.name
      ) {
        validNodes = false;
        break;
      }
      nodes.push({
        level: n.level,
        type: n.type,
        name: n.name,
        byteSize: typeof n.byteSize === 'number' ? n.byteSize : -1,
        metaFlag: typeof n.metaFlag === 'number' ? n.metaFlag : 0,
        typeFlags: typeof n.typeFlags === 'number' ? n.typeFlags : 0,
        version: typeof n.version === 'number' ? n.version : 1,
        ...(typeof n.index === 'number' ? { index: n.index } : {}),
        ...(typeof n.refTypeHash === 'string' ? { refTypeHash: n.refTypeHash } : {}),
      });
    }

    if (!validNodes) {
      warnings.push(`Skipped malformed node array in TypeTree dump entry "${fullName}".`);
      continue;
    }

    entries.push({
      fullName,
      source,
      formatVersion: typeof rec.formatVersion === 'number' ? rec.formatVersion : undefined,
      ...(completeFlag !== undefined ? { complete: completeFlag } : {}),
      ...(roundTripFlag !== undefined ? { roundTripVerified: roundTripFlag } : {}),
      ...(incompleteReason ? { incompleteReason } : {}),
      nodes,
    });
  }

  return {
    valid: true,
    unityVersion: typeof obj.unityVersion === 'string' ? obj.unityVersion : undefined,
    generatedBy: typeof obj.generatedBy === 'string' ? obj.generatedBy : undefined,
    entries,
    warnings,
  };
}

/**
 * Stateful registry holding recovered schemas across all layers for a single Unity project scan/build.
 */
export class UnityTypeTreeRegistry {
  private readonly embeddedDumpSchemas = new Map<string, UnityTypeTree>();
  private readonly externalClassDb = new Map<string, UnityTypeTree>();
  private readonly monoReconstructed = new Map<string, UnityTypeTree>();
  private readonly monoIncompleteReasons = new Map<string, string>();
  private readonly il2cppRecovered = new Map<string, UnityTypeTree>();
  private readonly incompleteReasons = new Map<string, string>();

  get stats(): {
    embeddedDumpCount: number;
    externalClassDbCount: number;
    monoCompleteCount: number;
    monoIncompleteCount: number;
    il2cppRecoveredCount: number;
    incompleteCount: number;
  } {
    return {
      embeddedDumpCount: this.embeddedDumpSchemas.size,
      externalClassDbCount: this.externalClassDb.size,
      monoCompleteCount: this.monoReconstructed.size,
      monoIncompleteCount: this.monoIncompleteReasons.size,
      il2cppRecoveredCount: this.il2cppRecovered.size,
      incompleteCount: this.incompleteReasons.size,
    };
  }

  private storeWithShortAlias(target: Map<string, UnityTypeTree>, fullName: string, tree: UnityTypeTree): void {
    target.set(fullName, tree);
    const shortName = fullName.includes('.') ? fullName.split('.').pop()! : fullName;
    if (shortName && !target.has(shortName)) {
      target.set(shortName, tree);
    }
  }

  private recordIncomplete(fullName: string, reason: string, isMono: boolean): void {
    const shortName = fullName.includes('.') ? fullName.split('.').pop()! : fullName;
    this.incompleteReasons.set(fullName, reason);
    if (shortName && !this.incompleteReasons.has(shortName)) {
      this.incompleteReasons.set(shortName, reason);
    }
    if (isMono) {
      this.monoIncompleteReasons.set(fullName, reason);
      if (shortName && !this.monoIncompleteReasons.has(shortName)) {
        this.monoIncompleteReasons.set(shortName, reason);
      }
    }
  }

  registerExternalTypeTree(
    fullName: string,
    tree: UnityTypeTree,
    layer: DumpTypeTreeSourceLayer = 'external_classdb',
  ): void {
    const target =
      layer === 'embedded_typetree'
        ? this.embeddedDumpSchemas
        : layer === 'mono_ecmaref'
          ? this.monoReconstructed
          : layer === 'il2cpp_helper'
            ? this.il2cppRecovered
            : this.externalClassDb;
    this.storeWithShortAlias(target, fullName, tree);
  }

  loadExternalDumpJson(rawJson: string): {
    loaded: number;
    rejectedIncomplete: number;
    warnings: string[];
  } {
    const parsed = parseExternalTypeTreeDumpJson(rawJson);
    const warnings = [...parsed.warnings];
    let loaded = 0;
    let rejectedIncomplete = 0;

    for (const entry of parsed.entries) {
      const layer: DumpTypeTreeSourceLayer = entry.source ?? 'external_classdb';
      const isMono = layer === 'mono_ecmaref';

      if (entry.complete === false || entry.roundTripVerified === false) {
        const reason =
          entry.incompleteReason ??
          (entry.roundTripVerified === false
            ? 'Schema failed helper binary round-trip verification.'
            : 'Schema marked incomplete by helper.');
        this.recordIncomplete(entry.fullName, reason, isMono);
        warnings.push(`Kept "${entry.fullName}" read-only (${layer}): ${reason}`);
        rejectedIncomplete += 1;
        continue;
      }

      const tree = buildUnityTypeTreeFromSchemaNodes(entry.nodes, entry.formatVersion ?? 22);
      const structCheck = validateTypeTreeStructure(tree);
      if (!structCheck.valid) {
        const reason = structCheck.reason ?? 'Invalid TypeTree structure.';
        this.recordIncomplete(entry.fullName, reason, isMono);
        warnings.push(`Rejected malformed TypeTree "${entry.fullName}" (${layer}): ${reason}`);
        rejectedIncomplete += 1;
        continue;
      }

      this.registerExternalTypeTree(entry.fullName, tree, layer);
      loaded += 1;
    }

    return { loaded, rejectedIncomplete, warnings };
  }

  loadMonoAssembly(
    dllBytes: Uint8Array,
    assemblyName = 'Assembly-CSharp.dll',
  ): { completeCount: number; incompleteCount: number; warnings: string[] } {
    const res = reconstructMonoTypeTreesFromAssembly(dllBytes, assemblyName);
    let completeCount = 0;
    let incompleteCount = 0;
    for (const t of res.trees) {
      if (t.complete && t.typeTree) {
        const structCheck = validateTypeTreeStructure(t.typeTree);
        if (structCheck.valid) {
          this.storeWithShortAlias(this.monoReconstructed, t.fullName, t.typeTree);
          completeCount += 1;
        } else {
          const reason = structCheck.reason ?? 'Mono schema failed TypeTree structure check.';
          this.recordIncomplete(t.fullName, reason, true);
          incompleteCount += 1;
        }
      } else {
        const reason =
          t.unresolvedFields[0] ?? t.warnings[0] ?? 'Incomplete Mono ECMA-335 field layout.';
        this.recordIncomplete(t.fullName, reason, true);
        incompleteCount += 1;
      }
    }
    return { completeCount, incompleteCount, warnings: res.warnings };
  }

  resolve(req: UnityTypeTreeLookupRequest): UnityTypeTreeResolution {
    // Layer 1: Embedded TypeTree inside SerializedFile (direct or helper-extracted lossless dump)
    if (req.embeddedTypeTree && req.embeddedTypeTree.nodes.length > 0) {
      return {
        typeTree: req.embeddedTypeTree,
        layer: 'embedded_typetree',
        reason: 'Using embedded SerializedFile TypeTree.',
      };
    }

    const keys = makeCandidateKeys(req);
    for (const k of keys) {
      const embDump = this.embeddedDumpSchemas.get(k);
      if (embDump) {
        return {
          typeTree: embDump,
          layer: 'embedded_typetree',
          key: k,
          reason: `Resolved via embedded TypeTree extracted by helper (${k}).`,
        };
      }
    }

    // Layer 2: External class database / TypeTree cache
    for (const k of keys) {
      const ext = this.externalClassDb.get(k);
      if (ext) {
        return {
          typeTree: ext,
          layer: 'external_classdb',
          key: k,
          reason: `Resolved via external class database / TypeTree cache (${k}).`,
        };
      }
    }

    // Layer 3: Mono ECMA-335 / MonoCecil reconstructed layout (complete verified schemas only)
    for (const k of keys) {
      const mono = this.monoReconstructed.get(k);
      if (mono) {
        return {
          typeTree: mono,
          layer: 'mono_ecmaref',
          key: k,
          reason: `Reconstructed via Mono metadata layout (${k}).`,
        };
      }
    }

    // Layer 4: Helper-recovered IL2CPP layout (AssetsTools.NET.Cpp2IL / Cpp2IL)
    for (const k of keys) {
      const il2 = this.il2cppRecovered.get(k);
      if (il2) {
        return {
          typeTree: il2,
          layer: 'il2cpp_helper',
          key: k,
          reason: `Recovered via IL2CPP metadata helper (${k}).`,
        };
      }
    }

    // Layer 5: Safe read-only fallback — never fabricate or promote incomplete layouts
    for (const k of keys) {
      const incomplete = this.incompleteReasons.get(k) ?? this.monoIncompleteReasons.get(k);
      if (incomplete) {
        return {
          typeTree: null,
          layer: 'read_only_fallback',
          key: k,
          reason: `Schema incomplete for "${k}": ${incomplete}`,
        };
      }
    }

    return {
      typeTree: null,
      layer: 'read_only_fallback',
      key: keys[0],
      reason: keys[0]
        ? `No embedded or recovered TypeTree available for "${keys[0]}"; kept read-only.`
        : 'Stripped TypeTree without resolved MonoScript class name; kept read-only.',
    };
  }
}
