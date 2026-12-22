import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import type {
  ArchiveInspectionStatus,
  AssetCategory,
  DiscoveredAsset,
  ExtractionReport,
  OodleConfigState,
  ResourceType,
  ScanProgressEvent,
  ToolRegistryEntry,
} from '../../src/shared/types.js';
import { assertExistingDirectory } from './pathGuard.js';
import { getInstalledToolExecutable, listDependencyStatuses } from './dependencyManager.js';

export interface EngineAdapter {
  id: string;
  name: string;
  supportedEngines: string[];
  scan(
    projectId: string,
    gameDir: string,
    onProgress?: (event: ScanProgressEvent) => void,
    toolsDir?: string,
  ): Promise<{ assets: DiscoveredAsset[]; report: ExtractionReport }>;
}

export function detectInstalledTools(toolsDir: string, oodleState?: OodleConfigState): ToolRegistryEntry[] {
  return listDependencyStatuses(toolsDir, oodleState);
}

/**
 * Safely invokes a verified local CLI tool using execFile (argument array only, shell disabled).
 */
export function runVerifiedTool(
  executablePath: string,
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(executablePath, args, { cwd, shell: false, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${path.basename(executablePath)} failed: ${stderr || err.message}`));
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export interface ExtensionClassification {
  category: AssetCategory;
  resourceType: ResourceType;
  supported: boolean;
  supportLevel: DiscoveredAsset['supportLevel'];
  archiveStatus?: ArchiveInspectionStatus;
  diagnosticReason?: string;
}

export function classifyExtension(
  ext: string,
  toolAvailability?: { repakInstalled?: boolean; retocInstalled?: boolean; ueHelperInstalled?: boolean },
): ExtensionClassification {
  switch (ext.toLowerCase()) {
    case '.locres':
    case '.po':
    case '.pot':
    case '.manifest':
      return {
        category: 'text',
        resourceType: 'LOCALIZATION_RESOURCE',
        supported: true,
        supportLevel: 'full',
      };
    case '.csv':
    case '.json':
    case '.xml':
    case '.ini':
    case '.txt':
      return {
        category: 'text',
        resourceType: 'TEXT_RESOURCE',
        supported: true,
        supportLevel: 'full',
      };
    case '.locmeta':
      return {
        category: 'text',
        resourceType: 'LOCALIZATION_RESOURCE',
        supported: true,
        supportLevel: 'partial',
        diagnosticReason: 'Metadata header referencing .locres culture targets; inspect companion .locres files.',
      };
    case '.srt':
    case '.vtt':
      return {
        category: 'subtitle',
        resourceType: 'TEXT_RESOURCE',
        supported: true,
        supportLevel: 'full',
      };
    case '.ttf':
    case '.otf':
      return {
        category: 'font',
        resourceType: 'FONT_RESOURCE',
        supported: true,
        supportLevel: 'full',
      };
    case '.ufont':
      return {
        category: 'font',
        resourceType: 'FONT_RESOURCE',
        supported: true,
        supportLevel: 'partial',
        diagnosticReason: 'Wrapped Unreal font container (.ufont). Use QartuUeHelper (CUE4Parse / UAssetAPI) or RePak to extract embedded TTF/OTF.',
      };
    case '.uasset':
    case '.uexp':
    case '.umap': {
      const helperReady = toolAvailability?.ueHelperInstalled === true;
      return {
        category: 'text',
        resourceType: 'UNREAL_ASSET',
        supported: helperReady,
        supportLevel: helperReady ? 'full' : 'partial',
        diagnosticReason: helperReady
          ? 'Cooked Unreal binary asset — QartuUeHelper (CUE4Parse / UAssetAPI) ready to extract StringTable/DataTable/FText.'
          : 'Cooked Unreal binary asset. Extract strings with QartuUeHelper (CUE4Parse / UAssetAPI) — never sent raw to Gemini.',
      };
    }
    case '.wav':
    case '.ogg':
      return {
        category: 'audio',
        resourceType: 'AUDIO_RESOURCE',
        supported: true,
        supportLevel: 'partial',
        diagnosticReason: 'Audio asset indexed. Use Audio workspace and FFmpeg for localization workflows.',
      };
    case '.bnk':
    case '.wem':
      return {
        category: 'audio',
        resourceType: 'AUDIO_RESOURCE',
        supported: false,
        supportLevel: 'unsupported',
        diagnosticReason: 'Proprietary Wwise audio bank container; direct text/voice replacement is not supported.',
      };
    case '.pak': {
      const repakReady = toolAvailability?.repakInstalled !== false;
      return {
        category: 'archive',
        resourceType: 'PAK_ARCHIVE',
        supported: true,
        supportLevel: repakReady ? 'full' : 'partial',
        archiveStatus: repakReady ? 'ready_to_inspect' : 'repak_not_installed',
        diagnosticReason: repakReady
          ? 'Unreal Engine .pak archive — open in Archive Explorer to stream index and extract selectively via RePak.'
          : 'RePak is not installed yet. Select to open in Archive Explorer and install RePak with one click.',
      };
    }
    case '.utoc':
    case '.ucas': {
      const retocReady = toolAvailability?.retocInstalled !== false;
      return {
        category: 'archive',
        resourceType: 'IOSTORE_CONTAINER',
        supported: true,
        supportLevel: retocReady ? 'full' : 'partial',
        archiveStatus: retocReady ? 'ready_to_inspect' : 'repak_not_installed',
        diagnosticReason: retocReady
          ? 'Unreal Engine 5 IoStore container — open in Archive Explorer to inspect and extract via Retoc.'
          : 'Retoc is not installed yet. Open in Archive Explorer or Setup Center to install Retoc.',
      };
    }
    default:
      return {
        category: 'other',
        resourceType: 'OTHER',
        supported: false,
        supportLevel: 'unsupported',
        diagnosticReason: `Unsupported file format (${ext}).`,
      };
  }
}

export class UnrealEngineAdapter implements EngineAdapter {
  id = 'unreal-engine-4-5';
  name = 'Unreal Engine 4 / 5 Adapter';
  supportedEngines = ['UE4', 'UE5'];

  async scan(
    projectId: string,
    rawGameDir: string,
    onProgress?: (event: ScanProgressEvent) => void,
    toolsDir?: string,
  ): Promise<{ assets: DiscoveredAsset[]; report: ExtractionReport }> {
    const gameDir = assertExistingDirectory(rawGameDir);
    const startTime = Date.now();
    const assets: DiscoveredAsset[] = [];
    const partial = new Set<string>();
    const unsupported = new Set<string>();
    const encryptedArchives: string[] = [];

    const toolAvailability = toolsDir
      ? {
          repakInstalled: Boolean(getInstalledToolExecutable(toolsDir, 'repak')),
          retocInstalled: Boolean(getInstalledToolExecutable(toolsDir, 'retoc')),
          ueHelperInstalled: Boolean(getInstalledToolExecutable(toolsDir, 'uehelper')),
        }
      : undefined;

    let filesInspected = 0;
    let fontsDiscovered = 0;
    let audioDiscovered = 0;
    let textDiscovered = 0;
    let archivesDiscovered = 0;

    const stack: string[] = [gameDir];
    while (stack.length > 0) {
      const current = stack.pop()!;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(fullPath);
          continue;
        }

        filesInspected += 1;
        const ext = path.extname(entry.name).toLowerCase();
        if (!ext) continue;

        const relevantExts = new Set([
          '.pak', '.utoc', '.ucas', '.locres', '.locmeta', '.po', '.pot', '.manifest', '.csv', '.json', '.xml', '.ini',
          '.srt', '.vtt', '.uasset', '.uexp', '.umap', '.ttf', '.otf', '.ufont', '.wav', '.ogg', '.bnk', '.wem',
        ]);
        if (!relevantExts.has(ext)) continue;

        let sizeBytes = 0;
        try {
          sizeBytes = fs.statSync(fullPath).size;
        } catch {
          continue;
        }

        const relPath = path.relative(gameDir, fullPath).replace(/\\/g, '/');
        const isEngineBuiltIn = relPath.startsWith('Engine/');
        const info = classifyExtension(ext, toolAvailability);

        if (info.category === 'archive') archivesDiscovered += 1;
        if (info.category === 'text' || info.category === 'subtitle') textDiscovered += 1;
        if (info.category === 'font') fontsDiscovered += 1;
        if (info.category === 'audio') audioDiscovered += 1;
        if (info.supportLevel === 'partial') partial.add(ext);
        if (info.supportLevel === 'unsupported') unsupported.add(ext);

        assets.push({
          id: `asset_${assets.length + 1}`,
          projectId,
          relativePath: relPath,
          format: ext,
          category: info.category,
          resourceType: info.resourceType,
          sizeBytes,
          isEngineBuiltIn,
          encrypted: false,
          supported: info.supported,
          supportLevel: info.supportLevel,
          archiveStatus: info.archiveStatus,
          diagnosticReason: info.diagnosticReason,
          selected: !isEngineBuiltIn && info.supported,
        });

        if (onProgress && filesInspected % 25 === 0) {
          onProgress({
            projectId,
            stage: 'archives',
            currentFile: relPath,
            filesInspected,
            assetsDiscovered: assets.length,
            textStringsDiscovered: textDiscovered,
            fontsDiscovered,
            audioClipsDiscovered: audioDiscovered,
            encryptedContainers: encryptedArchives.length,
            warnings: partial.size + unsupported.size,
            errors: 0,
            elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
            etaSeconds: null,
          });
        }
      }
    }

    const report: ExtractionReport = {
      extractedTextAssets: textDiscovered,
      extractedFonts: fontsDiscovered,
      extractedAudio: audioDiscovered,
      supportedNotExtracted: archivesDiscovered,
      partiallySupportedFormats: Array.from(partial),
      unsupportedFormats: Array.from(unsupported),
      encryptedArchives,
      requiresGameAdapter: archivesDiscovered > 0 || partial.has('.uasset'),
      notes: [
        'Direct parsing supported for .locres, .po, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, and .otf.',
        archivesDiscovered > 0
          ? `Detected ${archivesDiscovered} Unreal archive(s) (.pak/.utoc/.ucas). Open them directly in Archive Explorer without loading full archives into RAM.`
          : 'No Unreal Engine .pak/.utoc/.ucas archives detected in this folder.',
      ],
    };

    onProgress?.({
      projectId,
      stage: 'done',
      currentFile: '',
      filesInspected,
      assetsDiscovered: assets.length,
      textStringsDiscovered: textDiscovered,
      fontsDiscovered,
      audioClipsDiscovered: audioDiscovered,
      encryptedContainers: encryptedArchives.length,
      warnings: report.unsupportedFormats.length,
      errors: 0,
      elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
      etaSeconds: 0,
    });

    return { assets, report };
  }
}
