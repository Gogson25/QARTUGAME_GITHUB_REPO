// Minimal Electron ambient types so tsconfig.electron.json compiles cleanly
// before Electron desktop binaries are installed on a local Windows build machine.
declare module 'electron' {
  export interface BrowserWindowConstructorOptions {
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    backgroundColor?: string;
    title?: string;
    autoHideMenuBar?: boolean;
    webPreferences?: {
      preload?: string;
      contextIsolation?: boolean;
      nodeIntegration?: boolean;
      sandbox?: boolean;
    };
  }
  export interface MenuItemConstructorOptions {
    role?:
      | 'undo'
      | 'redo'
      | 'cut'
      | 'copy'
      | 'paste'
      | 'pasteAndMatchStyle'
      | 'delete'
      | 'selectAll'
      | 'reload'
      | 'forceReload'
      | 'toggleDevTools'
      | 'resetZoom'
      | 'zoomIn'
      | 'zoomOut'
      | 'togglefullscreen'
      | 'minimize'
      | 'close'
      | 'quit'
      | 'about';
    type?: 'normal' | 'separator' | 'submenu' | 'checkbox' | 'radio';
    label?: string;
    enabled?: boolean;
    click?: () => void;
  }
  export class Menu {
    popup(options?: { window?: BrowserWindow }): void;
    static buildFromTemplate(template: MenuItemConstructorOptions[]): Menu;
  }
  export class BrowserWindow {
    constructor(options?: BrowserWindowConstructorOptions);
    loadURL(url: string): Promise<void>;
    loadFile(filePath: string): Promise<void>;
    isDestroyed(): boolean;
    on(event: string, listener: (...args: unknown[]) => void): this;
    static getAllWindows(): BrowserWindow[];
    webContents: {
      send(channel: string, ...args: unknown[]): void;
      on(
        event: 'context-menu',
        listener: (
          event: unknown,
          params: {
            editFlags: {
              canUndo: boolean;
              canRedo: boolean;
              canCut: boolean;
              canCopy: boolean;
              canPaste: boolean;
              canDelete: boolean;
            };
          },
        ) => void,
      ): void;
      on(event: string, listener: (...args: unknown[]) => void): void;
      setWindowOpenHandler(handler: () => { action: 'deny' | 'allow' }): void;
      session: {
        webRequest: {
          onHeadersReceived(
            listener: (
              details: { responseHeaders?: Record<string, string[]> },
              cb: (res: { responseHeaders?: Record<string, string[]> }) => void,
            ) => void,
          ): void;
        };
      };
    };
  }
  export const app: {
    readonly isPackaged: boolean;
    getVersion(): string;
    getPath(name: 'userData' | 'appData' | 'documents'): string;
    whenReady(): Promise<void>;
    on(event: string, listener: (...args: unknown[]) => void): void;
    quit(): void;
  };
  export const ipcMain: {
    handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
    on(
      channel: string,
      listener: (event: { returnValue?: unknown }, ...args: unknown[]) => void,
    ): void;
  };
  export const ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    sendSync(channel: string, ...args: unknown[]): unknown;
    on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
    removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
  };
  export const contextBridge: {
    exposeInMainWorld(apiKey: string, api: unknown): void;
  };
  export const dialog: {
    showOpenDialog(options: { defaultPath?: string; properties?: string[]; filters?: Array<{ name: string; extensions: string[] }> }): Promise<{ canceled: boolean; filePaths: string[] }>;
    showSaveDialog(options: { defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }): Promise<{ canceled: boolean; filePath?: string }>;
  };
  export const shell: {
    openExternal(url: string): Promise<void>;
    openPath(path: string): Promise<string>;
    showItemInFolder(fullPath: string): void;
  };
  export const safeStorage: {
    isEncryptionAvailable(): boolean;
    encryptString(plainText: string): Buffer;
    decryptString(encrypted: Buffer): string;
  };
  export const clipboard: {
    readText(): string;
    writeText(text: string): void;
  };
}
