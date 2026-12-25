import path from 'path';
import type { AppSettings, InterfaceLang } from './types.js';

export const TRAY_TOOLTIP = 'QartuGame';
export const TRAY_ICON_FILENAME = 'icon.ico';
export const TRAY_ICON_SVG_FILENAME = 'icon.svg';

export type TrayNavigateTarget = 'settings' | 'updates';

export interface TrayMenuLabels {
  open: string;
  checkUpdates: string;
  settings: string;
  exit: string;
}

/**
 * Returns localized System Tray context menu labels matching QartuGame's interface language.
 */
export function getTrayMenuLabels(lang: InterfaceLang): TrayMenuLabels {
  if (lang === 'en') {
    return {
      open: 'Open QartuGame',
      checkUpdates: 'Check for Updates',
      settings: 'Settings',
      exit: 'Exit',
    };
  }
  return {
    open: 'გახსნა',
    checkUpdates: 'განახლებების შემოწმება',
    settings: 'პარამეტრები',
    exit: 'გასვლა',
  };
}

/**
 * Normalizes the persisted Minimize to System Tray preference.
 * Enabled by default unless explicitly set to false by the user.
 */
export function resolveMinimizeToTrayEnabled(settings?: Pick<AppSettings, 'minimizeToTray'> | Partial<AppSettings> | null): boolean {
  return settings?.minimizeToTray !== false;
}

/**
 * Decides whether closing the main window should hide to the System Tray or terminate the app.
 * An intentional quit (e.g., Tray -> Exit or auto-updater restart) always returns 'quit'.
 */
export function decideWindowCloseAction(opts: {
  isQuitting: boolean;
  minimizeToTray: boolean;
}): 'quit' | 'hide' {
  if (opts.isQuitting) return 'quit';
  return opts.minimizeToTray ? 'hide' : 'quit';
}

/**
 * Decides whether minimizing the main window should hide it to the System Tray.
 */
export function decideWindowMinimizeAction(opts: {
  isQuitting: boolean;
  minimizeToTray: boolean;
}): 'minimize' | 'hide' {
  if (opts.isQuitting) return 'minimize';
  return opts.minimizeToTray ? 'hide' : 'minimize';
}

/**
 * Builds ordered, absolute candidate paths for the native System Tray icon
 * covering packaged NSIS/Portable builds and local development layouts.
 */
export function resolveTrayIconCandidates(opts: {
  isPackaged: boolean;
  resourcesPath?: string;
  appPath?: string;
  moduleDir?: string;
  cwd?: string;
}): string[] {
  const candidates: string[] = [];
  const pushUnique = (p?: string) => {
    if (!p) return;
    const normalized = path.normalize(p);
    if (!candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  };

  if (opts.isPackaged && opts.resourcesPath) {
    pushUnique(path.join(opts.resourcesPath, TRAY_ICON_FILENAME));
    pushUnique(path.join(opts.resourcesPath, 'build', TRAY_ICON_FILENAME));
  }
  if (opts.appPath) {
    pushUnique(path.join(opts.appPath, 'build', TRAY_ICON_FILENAME));
  }
  if (opts.moduleDir) {
    // From dist-electron/electron/services -> repo root build/icon.ico
    pushUnique(path.resolve(opts.moduleDir, '..', '..', '..', 'build', TRAY_ICON_FILENAME));
    // From dist-electron/electron -> repo root build/icon.ico
    pushUnique(path.resolve(opts.moduleDir, '..', '..', 'build', TRAY_ICON_FILENAME));
  }
  if (opts.cwd) {
    pushUnique(path.join(opts.cwd, 'build', TRAY_ICON_FILENAME));
  }

  // Fallback to bundled SVG only if no .ico asset is present anywhere
  if (opts.isPackaged && opts.resourcesPath) {
    pushUnique(path.join(opts.resourcesPath, TRAY_ICON_SVG_FILENAME));
  }
  if (opts.moduleDir) {
    pushUnique(path.resolve(opts.moduleDir, '..', '..', '..', 'build', TRAY_ICON_SVG_FILENAME));
  }
  if (opts.cwd) {
    pushUnique(path.join(opts.cwd, 'build', TRAY_ICON_SVG_FILENAME));
  }

  return candidates;
}
