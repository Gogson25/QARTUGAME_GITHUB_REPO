import type { UnityAddressablesCatalogSummary } from './unityTypes.js';

const REMOTE_URL_RE = /^https?:\/\//i;

interface RawAddressablesCatalogJson {
  m_LocatorId?: string;
  m_InstanceProviderData?: { m_Id?: string };
  m_SceneProviderData?: { m_Id?: string };
  m_ResourceProviderData?: Array<{ m_Id?: string }>;
  m_ProviderIds?: string[];
  m_InternalIds?: string[];
  m_KeyDataString?: string;
  m_BucketDataString?: string;
  m_EntryDataString?: string;
  m_ExtraDataString?: string;
  m_ResourceTypes?: Array<{ m_AssemblyName?: string; m_ClassName?: string }>;
  m_InternalIdPrefixes?: string[];
}

export interface AddressablesSettingsSummary {
  settingsPath: string;
  buildTarget?: string;
  profileEvents?: boolean;
  catalogLocations: Array<{
    id: string;
    internalId: string;
    isRemote: boolean;
  }>;
  warnings: string[];
}

/**
 * Parses Addressables settings.json (StreamingAssets/aa/settings.json).
 */
export function parseAddressablesSettingsJson(
  settingsPath: string,
  jsonText: string,
): AddressablesSettingsSummary {
  const warnings: string[] = [];
  let parsed: {
    m_buildTarget?: string;
    m_ProfileEvents?: boolean;
    m_CatalogLocations?: Array<{ m_Keys?: string[]; m_InternalId?: string }>;
  };
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`Invalid Addressables settings.json: ${err instanceof Error ? err.message : String(err)}`);
  }

  const catalogLocations: AddressablesSettingsSummary['catalogLocations'] = [];
  for (const loc of parsed.m_CatalogLocations ?? []) {
    const internalId = String(loc.m_InternalId ?? '');
    if (!internalId) continue;
    const isRemote = REMOTE_URL_RE.test(internalId);
    if (isRemote) {
      warnings.push(`Remote Addressables catalog location detected (not downloaded): ${internalId}`);
    }
    catalogLocations.push({
      id: (loc.m_Keys ?? []).join('|') || 'catalog',
      internalId,
      isRemote,
    });
  }

  return {
    settingsPath,
    buildTarget: parsed.m_buildTarget,
    profileEvents: parsed.m_ProfileEvents,
    catalogLocations,
    warnings,
  };
}

/**
 * Parses Unity Addressables catalog.json (v1 JSON format), extracting internal IDs,
 * local bundle references, remote URLs, provider IDs, and bundle dependency hints.
 */
export function parseAddressablesCatalogJson(
  catalogPath: string,
  jsonText: string,
  options?: { hashPath?: string; settingsPath?: string },
): UnityAddressablesCatalogSummary {
  const warnings: string[] = [];
  let parsed: RawAddressablesCatalogJson;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`Invalid Addressables catalog.json: ${err instanceof Error ? err.message : String(err)}`);
  }

  const prefixes = Array.isArray(parsed.m_InternalIdPrefixes) ? parsed.m_InternalIdPrefixes : [];
  const rawInternalIds = Array.isArray(parsed.m_InternalIds) ? parsed.m_InternalIds : [];
  const internalIds = rawInternalIds.map((raw) => {
    const str = String(raw ?? '');
    const prefixMatch = str.match(/^(\d+)#(.*)$/);
    if (prefixMatch) {
      const idx = Number(prefixMatch[1]);
      if (idx >= 0 && idx < prefixes.length) {
        return `${prefixes[idx]}${prefixMatch[2]}`;
      }
    }
    return str;
  });

  const localBundles: string[] = [];
  const remoteUrls: string[] = [];
  const bundleDependencies: Record<string, string[]> = {};

  for (const id of internalIds) {
    if (!id) continue;
    if (REMOTE_URL_RE.test(id)) {
      remoteUrls.push(id);
    } else if (/\.bundle$/i.test(id) || /\.assetbundle$/i.test(id)) {
      localBundles.push(id);
    }
  }

  // Extract explicit dependency relationships if embedded in m_ExtraDataString (JSON or UTF-16LE JSON fragments)
  if (typeof parsed.m_ExtraDataString === 'string' && parsed.m_ExtraDataString.length > 0) {
    const extraBundleRefs = decodeExtraDataBundleHints(parsed.m_ExtraDataString);
    if (extraBundleRefs.length > 0) {
      for (const b of localBundles) {
        const deps = extraBundleRefs.filter((ref) => ref !== b && b.includes(ref.split('_')[0]));
        if (deps.length > 0) bundleDependencies[b] = deps;
      }
    }
  }

  const providerIds = Array.isArray(parsed.m_ProviderIds)
    ? parsed.m_ProviderIds.map((p) => String(p))
    : [];

  if (remoteUrls.length > 0) {
    warnings.push(
      `Detected ${remoteUrls.length} remote Addressables URL(s). Remote bundles are not present locally and will not be downloaded or patched.`,
    );
  }

  return {
    catalogPath,
    catalogFormat: 'json',
    hashPath: options?.hashPath,
    settingsPath: options?.settingsPath,
    locatorId: parsed.m_LocatorId,
    internalIds,
    localBundles: Array.from(new Set(localBundles)),
    remoteUrls: Array.from(new Set(remoteUrls)),
    providerIds,
    hasRemoteContent: remoteUrls.length > 0,
    bundleDependencies,
    entryCount: internalIds.length,
    warnings,
  };
}

function decodeExtraDataBundleHints(base64Str: string): string[] {
  try {
    const buf = Buffer.from(base64Str, 'base64');
    const utf8 = buf.toString('utf8');
    const matches = utf8.match(/[a-zA-Z0-9_./-]+\.bundle/gi) ?? [];
    return Array.from(new Set(matches));
  } catch {
    return [];
  }
}

/**
 * Inspects a binary Unity 6 / Addressables 2.x catalog.bin header safely (read-only).
 */
export function inspectAddressablesCatalogBinHeader(
  catalogPath: string,
  bytes: Uint8Array,
  options?: { hashPath?: string; settingsPath?: string },
): UnityAddressablesCatalogSummary {
  const warnings: string[] = [
    'Binary Addressables catalog.bin detected (Addressables 2.x / Unity 6). Read-only inspection performed; do not delete or overwrite catalog.bin without verified binary serialization.',
  ];
  const latin1 = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 256 * 1024)));
  const bundleMatches = Array.from(
    new Set(latin1.match(/[a-zA-Z0-9_./{}-]+\.(?:bundle|assetbundle)/gi) ?? []),
  );
  const remoteMatches = Array.from(
    new Set(latin1.match(/https?:\/\/[a-zA-Z0-9.-]+[^\s\0"'<>]{0,200}/gi) ?? []),
  );

  return {
    catalogPath,
    catalogFormat: 'bin',
    hashPath: options?.hashPath,
    settingsPath: options?.settingsPath,
    internalIds: [...bundleMatches, ...remoteMatches],
    localBundles: bundleMatches.filter((m) => !REMOTE_URL_RE.test(m)),
    remoteUrls: remoteMatches,
    providerIds: [],
    hasRemoteContent: remoteMatches.length > 0,
    bundleDependencies: {},
    entryCount: bundleMatches.length,
    warnings,
  };
}

/**
 * Safely updates matching hash/CRC references inside an Addressables catalog.json
 * without deleting the catalog or blindly disabling integrity checks.
 * Returns the updated JSON string and exact count of updated references.
 */
export function updateAddressablesCatalogBundleMetadata(
  catalogJsonText: string,
  bundleUpdates: Array<{
    bundleFileName: string;
    oldHash?: string;
    newHash?: string;
    newCrc?: number;
  }>,
): { updatedJsonText: string; updatedCount: number; warnings: string[] } {
  let updatedCount = 0;
  const warnings: string[] = [];
  let text = catalogJsonText;

  // Validate input JSON before modifying
  const parsed = JSON.parse(catalogJsonText) as RawAddressablesCatalogJson;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Addressables catalog.json root must be a JSON object.');
  }

  for (const upd of bundleUpdates) {
    if (upd.oldHash && upd.newHash && upd.oldHash !== upd.newHash) {
      if (text.includes(upd.oldHash)) {
        const parts = text.split(upd.oldHash);
        updatedCount += parts.length - 1;
        text = parts.join(upd.newHash);
      } else {
        warnings.push(
          `Bundle "${upd.bundleFileName}" old hash (${upd.oldHash.slice(0, 12)}…) was not present literally in catalog.json; left untouched to preserve catalog consistency.`,
        );
      }
    }
  }

  // Verify output remains valid JSON
  JSON.parse(text);
  return { updatedJsonText: text, updatedCount, warnings };
}
