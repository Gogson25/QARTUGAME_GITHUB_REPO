import type {
  DiscoveredAsset,
  ExtractionReport,
  GameEngineType,
  GameProject,
  ScanProgressEvent,
  UnrealCompatibilityState,
  UnrealPackagingProfile,
} from '../../src/shared/types.js';
import type { EngineCapabilityReport } from '../../src/shared/parsers/unity/unityTypes.js';
import { fingerprintGameDirectory, type UnrealEngineFingerprint } from './gameDetector.js';
import { detectUnityDirectory } from './unityDetector.js';
import { UnityEngineAdapter } from './unityAdapter.js';
import { UnrealEngineAdapter, type EngineAdapter } from './unrealAdapter.js';

export interface UnifiedEngineDetectionResult {
  engine: GameEngineType;
  engineVersion: string;
  compatibilityState: UnrealCompatibilityState;
  confidenceScore: number;
  adapterId: string;
  signals: string[];
  exclusionReason?: string;
  packagingProfile?: UnrealPackagingProfile;
  gameSubfolder?: string;
  archiveFormats: string[];
  unreal?: UnrealEngineFingerprint;
  unity?: ReturnType<typeof detectUnityDirectory>;
  capabilities?: EngineCapabilityReport;
}

const unrealAdapter = new UnrealEngineAdapter();
const unityAdapter = new UnityEngineAdapter();

const ADAPTER_REGISTRY: Record<string, EngineAdapter> = {
  [unrealAdapter.id]: unrealAdapter,
  [unityAdapter.id]: unityAdapter,
};

export function getRegisteredEngineAdapters(): EngineAdapter[] {
  return [unrealAdapter, unityAdapter];
}

export function getEngineAdapterById(id: string): EngineAdapter | undefined {
  return ADAPTER_REGISTRY[id];
}

export function getUnityEngineAdapter(): UnityEngineAdapter {
  return unityAdapter;
}

export function getUnrealEngineAdapter(): UnrealEngineAdapter {
  return unrealAdapter;
}

/**
 * Unified multi-engine auto-detector.
 * Evaluates Unreal Engine 4/5 and Unity independently using multi-signal evidence,
 * disambiguates mixed folders cleanly, and returns honest confidence & capabilities.
 * Never guesses silently when confidence is low.
 */
export function detectGameEngine(rawDir: string): UnifiedEngineDetectionResult {
  const ue = fingerprintGameDirectory(rawDir);
  if (ue.compatibilityState === 'inaccessible') {
    return {
      engine: 'Unknown',
      engineVersion: 'Unknown',
      compatibilityState: 'inaccessible',
      confidenceScore: 0,
      adapterId: '',
      signals: ue.signals,
      exclusionReason: ue.exclusionReason,
      archiveFormats: [],
      unreal: ue,
    };
  }

  const unity = detectUnityDirectory(rawDir);

  // Mixed-engine disambiguation: pick the engine with stronger authoritative executable/layout evidence.
  const ueVerified = ue.compatibilityState === 'verified_ue4' || ue.compatibilityState === 'verified_ue5';
  const unityVerified = unity.engine === 'Unity' && unity.confidenceScore >= 40;

  if (ueVerified && !unityVerified) {
    return {
      engine: ue.engine,
      engineVersion: ue.engineVersion,
      compatibilityState: ue.compatibilityState,
      confidenceScore: ue.confidenceScore,
      adapterId: unrealAdapter.id,
      signals: ue.signals,
      packagingProfile: ue.packagingProfile,
      gameSubfolder: ue.gameSubfolder,
      archiveFormats: ue.archiveFormats,
      unreal: ue,
    };
  }

  if (unityVerified && !ueVerified) {
    return {
      engine: 'Unity',
      engineVersion: unity.engineVersion,
      compatibilityState: 'verified_unity',
      confidenceScore: unity.confidenceScore,
      adapterId: unityAdapter.id,
      signals: unity.signals,
      archiveFormats: [
        ...(unity.hasAssetBundles ? ['.bundle'] : []),
        ...(unity.hasAddressables ? ['addressables'] : []),
        ...(unity.hasGlobalGameManagers ? ['.assets'] : []),
      ],
      unity,
      capabilities: unity.capabilities,
    };
  }

  if (ueVerified && unityVerified) {
    // Disambiguate by decisive runtime ownership (UnityPlayer.dll + _Data vs UE Build.version + Shipping exe)
    const ueWins = ue.confidenceScore > unity.confidenceScore;
    if (ueWins) {
      return {
        engine: ue.engine,
        engineVersion: ue.engineVersion,
        compatibilityState: ue.compatibilityState,
        confidenceScore: ue.confidenceScore,
        adapterId: unrealAdapter.id,
        signals: [...ue.signals, 'mixed_engine_resolved:unreal_dominant'],
        packagingProfile: ue.packagingProfile,
        gameSubfolder: ue.gameSubfolder,
        archiveFormats: ue.archiveFormats,
        unreal: ue,
        unity,
      };
    }
    return {
      engine: 'Unity',
      engineVersion: unity.engineVersion,
      compatibilityState: 'verified_unity',
      confidenceScore: unity.confidenceScore,
      adapterId: unityAdapter.id,
      signals: [...unity.signals, 'mixed_engine_resolved:unity_dominant'],
      archiveFormats: [
        ...(unity.hasAssetBundles ? ['.bundle'] : []),
        ...(unity.hasAddressables ? ['addressables'] : []),
        ...(unity.hasGlobalGameManagers ? ['.assets'] : []),
      ],
      unreal: ue,
      unity,
      capabilities: unity.capabilities,
    };
  }

  if (ue.compatibilityState === 'possible_unreal') {
    return {
      engine: ue.engine,
      engineVersion: ue.engineVersion,
      compatibilityState: 'possible_unreal',
      confidenceScore: ue.confidenceScore,
      adapterId: unrealAdapter.id,
      signals: ue.signals,
      exclusionReason: ue.exclusionReason,
      packagingProfile: ue.packagingProfile,
      gameSubfolder: ue.gameSubfolder,
      archiveFormats: ue.archiveFormats,
      unreal: ue,
    };
  }

  if (unity.confidenceScore >= 20) {
    return {
      engine: 'Unity',
      engineVersion: unity.engineVersion,
      compatibilityState: 'possible_unity',
      confidenceScore: unity.confidenceScore,
      adapterId: unityAdapter.id,
      signals: unity.signals,
      exclusionReason: 'Insufficient Unity markers for automatic verification; manual confirmation recommended.',
      archiveFormats: [],
      unity,
      capabilities: unity.capabilities,
    };
  }

  return {
    engine: 'Unknown',
    engineVersion: ue.nonUnrealEngine ?? 'Unknown',
    compatibilityState: 'unsupported_engine',
    confidenceScore: Math.max(ue.confidenceScore, unity.confidenceScore),
    adapterId: '',
    signals: Array.from(new Set([...ue.signals, ...unity.signals])),
    exclusionReason: ue.exclusionReason ?? 'No supported Unreal Engine 4/5 or Unity markers detected.',
    archiveFormats: [],
    unreal: ue,
    unity,
  };
}

export function getEngineAdapterForDirectory(rawDir: string): {
  detection: UnifiedEngineDetectionResult;
  adapter: EngineAdapter;
} {
  const detection = detectGameEngine(rawDir);
  if (detection.engine === 'Unity') {
    return { detection, adapter: unityAdapter };
  }
  return { detection, adapter: unrealAdapter };
}

export async function scanWithDetectedEngine(
  projectId: string,
  gameDir: string,
  onProgress?: (event: ScanProgressEvent) => void,
  toolsDir?: string,
): Promise<{
  detection: UnifiedEngineDetectionResult;
  assets: DiscoveredAsset[];
  report: ExtractionReport;
}> {
  const { detection, adapter } = getEngineAdapterForDirectory(gameDir);
  const { assets, report } = await adapter.scan(projectId, gameDir, onProgress, toolsDir);
  return { detection, assets, report };
}

export function inspectProjectWithDetectedEngine(rawDir: string): Partial<GameProject> {
  const det = detectGameEngine(rawDir);
  if (det.engine === 'Unity') {
    return unityAdapter.inspect(rawDir);
  }
  return {
    adapterId: unrealAdapter.id,
    engine: det.engine,
    engineVersion: det.engineVersion,
    archiveFormats: det.archiveFormats,
  };
}
