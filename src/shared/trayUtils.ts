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
 * Normalizes the persisted Close to System Tray preference, migrating legacy `minimizeToTray`.
 * Enabled by default unless explicitly set to false by the user.
 */
export function resolveCloseToTrayEnabled(
  settings?: Pick<AppSettings, 'closeToTray' | 'minimizeToTray'> | Partial<AppSettings> | null,
): boolean {
  if (typeof settings?.closeToTray === 'boolean') {
    return settings.closeToTray;
  }
  if (typeof settings?.minimizeToTray === 'boolean') {
    return settings.minimizeToTray;
  }
  return true;
}

/**
 * Legacy alias retained for compatibility.
 */
export function resolveMinimizeToTrayEnabled(
  settings?: Pick<AppSettings, 'closeToTray' | 'minimizeToTray'> | Partial<AppSettings> | null,
): boolean {
  return resolveCloseToTrayEnabled(settings);
}

/**
 * Decides whether closing the main window (clicking X) should hide to the System Tray or terminate the app.
 * An intentional quit (e.g., Tray -> Exit or auto-updater restart) always returns 'quit'.
 */
export function decideWindowCloseAction(opts: {
  isQuitting: boolean;
  closeToTray?: boolean;
  minimizeToTray?: boolean;
}): 'quit' | 'hide' {
  if (opts.isQuitting) return 'quit';
  const enabled = opts.closeToTray ?? opts.minimizeToTray ?? true;
  return enabled ? 'hide' : 'quit';
}

/**
 * Minimizing via the title-bar Minimize button must perform a standard OS minimize
 * so the window remains in the Windows Taskbar and is never hidden into the tray.
 */
export function decideWindowMinimizeAction(_opts: {
  isQuitting?: boolean;
  closeToTray?: boolean;
  minimizeToTray?: boolean;
}): 'minimize' {
  return 'minimize';
}

export interface TrayWebContentsLike {
  isLoadingMainFrame?: () => boolean;
  focus?: () => void;
  send: (channel: string, ...args: unknown[]) => void;
  once?: (event: 'did-finish-load', listener: () => void) => void;
}

export interface MainWindowLike {
  isDestroyed: () => boolean;
  isMinimized?: () => boolean;
  isVisible?: () => boolean;
  isAlwaysOnTop?: () => boolean;
  restore?: () => void;
  show?: () => void;
  moveTop?: () => void;
  focus?: () => void;
  setSkipTaskbar?: (skip: boolean) => void;
  setIgnoreMouseEvents?: (ignore: boolean) => void;
  setFocusable?: (focusable: boolean) => void;
  setAlwaysOnTop?: (flag: boolean) => void;
  webContents?: TrayWebContentsLike;
}

/**
 * Restores a hidden/minimized Electron BrowserWindow and repairs Windows first-restore
 * hit-testing and Chromium keyboard focus without reloading or recreating the window.
 */
export function restoreMainWindowSafe(
  win: MainWindowLike | null | undefined,
  opts?: {
    onAppFocus?: () => void;
    schedulePostFocus?: (fn: () => void) => void;
  },
): boolean {
  if (!win || win.isDestroyed()) return false;

  if (win.isMinimized?.()) {
    win.restore?.();
  }
  if (win.isVisible && !win.isVisible()) {
    win.show?.();
  } else {
    win.show?.();
  }

  win.setSkipTaskbar?.(false);
  win.setIgnoreMouseEvents?.(false);
  win.setFocusable?.(true);

  const wasAlwaysOnTop = win.isAlwaysOnTop?.() ?? false;
  if (!wasAlwaysOnTop) {
    win.setAlwaysOnTop?.(true);
  }
  win.moveTop?.();
  opts?.onAppFocus?.();
  win.focus?.();
  win.webContents?.focus?.();
  if (!wasAlwaysOnTop) {
    win.setAlwaysOnTop?.(false);
  }

  if (opts?.schedulePostFocus) {
    opts.schedulePostFocus(() => {
      if (win.isDestroyed()) return;
      win.setIgnoreMouseEvents?.(false);
      win.focus?.();
      win.webContents?.focus?.();
    });
  }

  return true;
}

/**
 * Delivers tray navigation IPC events safely even if the main frame is still finishing load.
 */
export function sendTrayNavigationWhenReady(
  win: MainWindowLike | null | undefined,
  target: TrayNavigateTarget,
): boolean {
  if (!win || win.isDestroyed() || !win.webContents) return false;
  if (win.webContents.isLoadingMainFrame?.() && win.webContents.once) {
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) {
        win.webContents?.send('tray:navigate', target);
      }
    });
    return true;
  }
  win.webContents.send('tray:navigate', target);
  return true;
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
