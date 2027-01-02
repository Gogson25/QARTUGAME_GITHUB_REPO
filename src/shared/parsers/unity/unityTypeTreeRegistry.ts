/**
 * Layered Unity TypeTree recovery registry.
 *
 * Resolution order (highest fidelity first):
 *   1. embedded_typetree  — TypeTree embedded directly inside the SerializedFile
 *   2. external_classdb   — External class database / TypeTree JSON cache (e.g., QartuUnityHelper classdata.tpk or UnityPy dump)
 *   3. mono_ecmaref       — Pure-TS Mono ECMA-335 reconstructed layout (complete schemas only)
 *   4. il2cpp_helper      — Helper-recovered IL2CPP layout JSON (e.g., AssetsTools.NET.Cpp2IL / Cpp2IL)
 *   5. read_only_fallback — Safe fallback (null TypeTree + explicit diagnostic reason; never guesses layouts)
 */

import type { UnityTypeTree } from './unityTypeTree.js';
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
  source?: 'external_classdb' | 'il2cpp_helper';
  formatVersion?: number;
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

/**
 * Validates and normalizes an external TypeTree JSON dump (from QartuUnityHelper,
 * classdata.tpk extractor, or UnityPy JSON export). Rejects malformed nodes safely.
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
    if (!fullName || nodesRaw.length === 0 || nodesRaw.length > 8192) {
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
      });
    }

    if (!validNodes) {
      warnings.push(`Skipped malformed node array in TypeTree dump entry "${fullName}".`);
      continue;
    }

    const source: 'external_classdb' | 'il2cpp_helper' =
      rec.source === 'il2cpp_helper' ? 'il2cpp_helper' : 'external_classdb';
    entries.push({
      fullName,
      source,
      formatVersion: typeof rec.formatVersion === 'number' ? rec.formatVersion : undefined,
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
  private readonly externalClassDb = new Map<string, UnityTypeTree>();
  private readonly monoReconstructed = new Map<string, UnityTypeTree>();
  private readonly monoIncompleteReasons = new Map<string, string>();
  private readonly il2cppRecovered = new Map<string, UnityTypeTree>();

  get stats(): {
    externalClassDbCount: number;
    monoCompleteCount: number;
    monoIncompleteCount: number;
    il2cppRecoveredCount: number;
  } {
    return {
      externalClassDbCount: this.externalClassDb.size,
      monoCompleteCount: this.monoReconstructed.size,
      monoIncompleteCount: this.monoIncompleteReasons.size,
      il2cppRecoveredCount: this.il2cppRecovered.size,
    };
  }

  registerExternalTypeTree(
    fullName: string,
    tree: UnityTypeTree,
    layer: 'external_classdb' | 'il2cpp_helper' = 'external_classdb',
  ): void {
    const target = layer === 'il2cpp_helper' ? this.il2cppRecovered : this.externalClassDb;
    target.set(fullName, tree);
    const shortName = fullName.includes('.') ? fullName.split('.').pop()! : fullName;
    if (shortName && !target.has(shortName)) {
      target.set(shortName, tree);
    }
  }

  loadExternalDumpJson(rawJson: string): { loaded: number; warnings: string[] } {
    const parsed = parseExternalTypeTreeDumpJson(rawJson);
    let loaded = 0;
    for (const entry of parsed.entries) {
      const tree = buildUnityTypeTreeFromSchemaNodes(entry.nodes, entry.formatVersion ?? 22);
      this.registerExternalTypeTree(entry.fullName, tree, entry.source ?? 'external_classdb');
      loaded += 1;
    }
    return { loaded, warnings: parsed.warnings };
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
        this.monoReconstructed.set(t.fullName, t.typeTree);
        if (!this.monoReconstructed.has(t.name)) {
          this.monoReconstructed.set(t.name, t.typeTree);
        }
        completeCount += 1;
      } else {
        const reason =
          t.unresolvedFields[0] ?? t.warnings[0] ?? 'Incomplete Mono ECMA-335 field layout.';
        this.monoIncompleteReasons.set(t.fullName, reason);
        if (!this.monoIncompleteReasons.has(t.name)) {
          this.monoIncompleteReasons.set(t.name, reason);
        }
        incompleteCount += 1;
      }
    }
    return { completeCount, incompleteCount, warnings: res.warnings };
  }

  resolve(req: UnityTypeTreeLookupRequest): UnityTypeTreeResolution {
    // Layer 1: Embedded TypeTree inside SerializedFile
    if (req.embeddedTypeTree && req.embeddedTypeTree.nodes.length > 0) {
      return {
        typeTree: req.embeddedTypeTree,
        layer: 'embedded_typetree',
        reason: 'Using embedded SerializedFile TypeTree.',
      };
    }

    const keys = makeCandidateKeys(req);

    // Layer 2: External class database / helper TypeTree cache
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

    // Layer 3: Pure-TS Mono ECMA-335 reconstructed layout (complete schemas only)
    for (const k of keys) {
      const mono = this.monoReconstructed.get(k);
      if (mono) {
        return {
          typeTree: mono,
          layer: 'mono_ecmaref',
          key: k,
          reason: `Reconstructed via Mono ECMA-335 field signatures (${k}).`,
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

    // Layer 5: Safe read-only fallback — never fabricate layouts
    for (const k of keys) {
      const incomplete = this.monoIncompleteReasons.get(k);
      if (incomplete) {
        return {
          typeTree: null,
          layer: 'read_only_fallback',
          key: k,
          reason: `Mono layout incomplete for "${k}": ${incomplete}`,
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
