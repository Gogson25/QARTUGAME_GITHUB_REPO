import { Menu, nativeImage, Tray } from 'electron';
import type { MenuItemConstructorOptions, NativeImage } from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { InterfaceLang } from '../../src/shared/types.js';
import {
  getTrayMenuLabels,
  resolveTrayIconCandidates,
  TRAY_TOOLTIP,
} from '../../src/shared/trayUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface TrayServiceOptions {
  isPackaged: boolean;
  appPath: string;
  resourcesPath?: string;
  initialLang: InterfaceLang;
  onRestore: () => void;
  onCheckUpdates: () => void;
  onOpenSettings: () => void;
  onExit: () => void;
}

/**
 * Resolves the first existing QartuGame icon file for both packaged and dev environments.
 */
export function resolveAppIconPath(opts: {
  isPackaged: boolean;
  appPath: string;
  resourcesPath?: string;
}): string | null {
  const candidates = resolveTrayIconCandidates({
    isPackaged: opts.isPackaged,
    resourcesPath: opts.resourcesPath,
    appPath: opts.appPath,
    moduleDir: __dirname,
    cwd: process.cwd(),
  });
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function loadTrayIconImage(iconPath: string | null): NativeImage {
  if (iconPath) {
    try {
      const img = nativeImage.createFromPath(iconPath);
      if (!img.isEmpty()) {
        return img;
      }
    } catch {
      // Fall through to empty check warning
    }
  }
  console.warn('[QartuGame Tray] Icon asset could not be loaded from:', iconPath ?? 'no candidate found');
  return nativeImage.createEmpty();
}

/**
 * Manages the single native Electron System Tray instance, its tooltip,
 * click/double-click restoration, and localized Windows context menu.
 */
export class QartuTrayService {
  private tray: Tray | null = null;
  private lang: InterfaceLang;
  private readonly iconPath: string | null;
  private readonly opts: TrayServiceOptions;
  private lastRestoreTriggerAt = 0;

  constructor(opts: TrayServiceOptions) {
    this.opts = opts;
    this.lang = opts.initialLang === 'en' ? 'en' : 'ka';
    this.iconPath = resolveAppIconPath({
      isPackaged: opts.isPackaged,
      appPath: opts.appPath,
      resourcesPath: opts.resourcesPath,
    });
  }

  private triggerRestore(forceImmediate = false): void {
    const now = Date.now();
    if (!forceImmediate && now - this.lastRestoreTriggerAt < 250) {
      return;
    }
    this.lastRestoreTriggerAt = now;
    this.opts.onRestore();
  }

  public getIconPath(): string | null {
    return this.iconPath;
  }

  public create(): Tray {
    if (this.tray && !this.tray.isDestroyed()) {
      this.rebuildContextMenu();
      return this.tray;
    }

    const image = loadTrayIconImage(this.iconPath);
    const tray = new Tray(image);
    tray.setToolTip(TRAY_TOOLTIP);

    tray.on('click', () => {
      this.triggerRestore(false);
    });
    tray.on('double-click', () => {
      this.triggerRestore(false);
    });

    this.tray = tray;
    this.rebuildContextMenu();
    return tray;
  }

  public updateLanguage(lang: InterfaceLang): void {
    const normalized: InterfaceLang = lang === 'en' ? 'en' : 'ka';
    if (this.lang === normalized && this.tray && !this.tray.isDestroyed()) {
      return;
    }
    this.lang = normalized;
    this.rebuildContextMenu();
  }

  public rebuildContextMenu(): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    const labels = getTrayMenuLabels(this.lang);
    const template: MenuItemConstructorOptions[] = [
      {
        label: labels.open,
        click: () => this.triggerRestore(true),
      },
      {
        label: labels.checkUpdates,
        click: () => this.opts.onCheckUpdates(),
      },
      {
        label: labels.settings,
        click: () => this.opts.onOpenSettings(),
      },
      { type: 'separator' },
      {
        label: labels.exit,
        click: () => this.opts.onExit(),
      },
    ];
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  public isActive(): boolean {
    return Boolean(this.tray && !this.tray.isDestroyed());
  }

  public destroy(): void {
    if (!this.tray) return;
    try {
      this.tray.removeAllListeners();
      if (!this.tray.isDestroyed()) {
        this.tray.destroy();
      }
    } catch {
      // Ignore teardown errors during process exit
    } finally {
      this.tray = null;
    }
  }
}
