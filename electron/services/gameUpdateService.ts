import type {
  GameUpdateDiffEntry,
  GameUpdateDiffResult,
  ResourceFingerprint,
  TranslationEntry,
} from '../../src/shared/types.js';

function entryIdentityKey(entry: Pick<TranslationEntry, 'namespace' | 'sourceKey'>): string {
  return `${entry.namespace || 'Default'}::${entry.sourceKey}`;
}

function isApprovedStatus(status: TranslationEntry['status']): boolean {
  return status === 'verified' || status === 'translated';
}

/**
 * Compares an existing project's entries and resource SHA-256 fingerprints against a newly
 * scanned game build so approved Georgian translations are preserved across game updates.
 */
export function compareGameUpdate(params: {
  projectId: string;
  oldEntries: TranslationEntry[];
  newEntries: TranslationEntry[];
  oldFingerprints?: ResourceFingerprint[];
  newFingerprints?: ResourceFingerprint[];
}): GameUpdateDiffResult {
  const oldByKey = new Map<string, TranslationEntry>();
  for (const entry of params.oldEntries) {
    oldByKey.set(entryIdentityKey(entry), entry);
  }

  const newByKey = new Map<string, TranslationEntry>();
  for (const entry of params.newEntries) {
    newByKey.set(entryIdentityKey(entry), entry);
  }

  const newEntries: GameUpdateDiffEntry[] = [];
  const removedEntries: GameUpdateDiffEntry[] = [];
  const changedEntries: GameUpdateDiffEntry[] = [];
  let unchangedCount = 0;
  let preservedApprovedCount = 0;

  for (const [identity, nextEntry] of newByKey) {
    const prevEntry = oldByKey.get(identity);
    if (!prevEntry) {
      newEntries.push({
        key: nextEntry.sourceKey,
        namespace: nextEntry.namespace,
        filePath: nextEntry.filePath,
        status: 'new',
        newSourceText: nextEntry.sourceText,
        preservedApprovedTranslation: false,
      });
      continue;
    }

    const hasApproved = isApprovedStatus(prevEntry.status) && Boolean(prevEntry.translatedText?.trim());
    if (prevEntry.sourceText !== nextEntry.sourceText) {
      if (hasApproved) preservedApprovedCount += 1;
      changedEntries.push({
        key: nextEntry.sourceKey,
        namespace: nextEntry.namespace,
        filePath: nextEntry.filePath,
        status: 'changed',
        oldSourceText: prevEntry.sourceText,
        newSourceText: nextEntry.sourceText,
        existingTranslation: prevEntry.translatedText,
        preservedApprovedTranslation: hasApproved,
      });
    } else {
      unchangedCount += 1;
      if (hasApproved) preservedApprovedCount += 1;
    }
  }

  for (const [identity, prevEntry] of oldByKey) {
    if (newByKey.has(identity)) continue;
    const hasApproved = isApprovedStatus(prevEntry.status) && Boolean(prevEntry.translatedText?.trim());
    removedEntries.push({
      key: prevEntry.sourceKey,
      namespace: prevEntry.namespace,
      filePath: prevEntry.filePath,
      status: 'removed',
      oldSourceText: prevEntry.sourceText,
      existingTranslation: prevEntry.translatedText,
      preservedApprovedTranslation: hasApproved,
    });
  }

  const oldFpMap = new Map((params.oldFingerprints ?? []).map((fp) => [fp.internalPath, fp]));
  const newFpMap = new Map((params.newFingerprints ?? []).map((fp) => [fp.internalPath, fp]));
  const addedResources: string[] = [];
  const removedResources: string[] = [];
  const changedResources: string[] = [];

  for (const [internalPath, nextFp] of newFpMap) {
    const prevFp = oldFpMap.get(internalPath);
    if (!prevFp) {
      addedResources.push(internalPath);
    } else if (prevFp.sha256 !== nextFp.sha256 || prevFp.sizeBytes !== nextFp.sizeBytes) {
      changedResources.push(internalPath);
    }
  }
  for (const internalPath of oldFpMap.keys()) {
    if (!newFpMap.has(internalPath)) {
      removedResources.push(internalPath);
    }
  }

  return {
    projectId: params.projectId,
    comparedAt: new Date().toISOString(),
    newEntries,
    removedEntries,
    changedEntries,
    unchangedCount,
    preservedApprovedCount,
    addedResources: addedResources.sort(),
    removedResources: removedResources.sort(),
    changedResources: changedResources.sort(),
  };
}
