import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  decideWindowCloseAction,
  decideWindowMinimizeAction,
  getTrayMenuLabels,
  resolveCloseToTrayEnabled,
  resolveMinimizeToTrayEnabled,
  resolveTrayIconCandidates,
  restoreMainWindowSafe,
  sendTrayNavigationWhenReady,
  TRAY_TOOLTIP,
  type MainWindowLike,
} from '../src/shared/trayUtils.js';

test('tray menu labels match Georgian and English interface languages', () => {
  assert.equal(TRAY_TOOLTIP, 'QartuGame');

  assert.deepEqual(getTrayMenuLabels('ka'), {
    open: 'გახსნა',
    checkUpdates: 'განახლებების შემოწმება',
    settings: 'პარამეტრები',
    exit: 'გასვლა',
  });

  assert.deepEqual(getTrayMenuLabels('en'), {
    open: 'Open QartuGame',
    checkUpdates: 'Check for Updates',
    settings: 'Settings',
    exit: 'Exit',
  });
});

test('closeToTray defaults to true (with minimizeToTray migration), Minimize always stays in taskbar, and Exit always quits', () => {
  assert.equal(resolveCloseToTrayEnabled(undefined), true);
  assert.equal(resolveCloseToTrayEnabled({}), true);
  assert.equal(resolveCloseToTrayEnabled({ closeToTray: true }), true);
  assert.equal(resolveCloseToTrayEnabled({ closeToTray: false }), false);
  assert.equal(resolveCloseToTrayEnabled({ minimizeToTray: false }), false);
  assert.equal(resolveCloseToTrayEnabled({ closeToTray: true, minimizeToTray: false }), true);
  assert.equal(resolveMinimizeToTrayEnabled({ minimizeToTray: true }), true);

  assert.equal(decideWindowCloseAction({ isQuitting: false, closeToTray: true }), 'hide');
  assert.equal(decideWindowCloseAction({ isQuitting: false, closeToTray: false }), 'quit');
  assert.equal(decideWindowCloseAction({ isQuitting: false, minimizeToTray: false }), 'quit');
  assert.equal(decideWindowCloseAction({ isQuitting: true, closeToTray: true }), 'quit');
  assert.equal(decideWindowCloseAction({ isQuitting: true, closeToTray: false }), 'quit');

  // Minimize must NEVER hide to tray regardless of closeToTray setting
  assert.equal(decideWindowMinimizeAction({ isQuitting: false, closeToTray: true }), 'minimize');
  assert.equal(decideWindowMinimizeAction({ isQuitting: false, minimizeToTray: true }), 'minimize');
  assert.equal(decideWindowMinimizeAction({ isQuitting: false, closeToTray: false }), 'minimize');
  assert.equal(decideWindowMinimizeAction({ isQuitting: true, closeToTray: true }), 'minimize');
});

test('restoreMainWindowSafe repairs first-restore hit-testing and Chromium keyboard focus without reloading', () => {
  assert.equal(restoreMainWindowSafe(null), false);
  assert.equal(restoreMainWindowSafe({ isDestroyed: () => true }), false);

  const calls: string[] = [];
  const scheduledCallbacks: Array<() => void> = [];

  const mockWin: MainWindowLike = {
    isDestroyed: () => false,
    isMinimized: () => true,
    isVisible: () => false,
    isAlwaysOnTop: () => false,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    setSkipTaskbar: (skip) => calls.push(`skipTaskbar:${skip}`),
    setIgnoreMouseEvents: (ignore) => calls.push(`ignoreMouse:${ignore}`),
    setFocusable: (focusable) => calls.push(`focusable:${focusable}`),
    setAlwaysOnTop: (flag) => calls.push(`alwaysOnTop:${flag}`),
    moveTop: () => calls.push('moveTop'),
    focus: () => calls.push('winFocus'),
    webContents: {
      focus: () => calls.push('wcFocus'),
      send: () => calls.push('wcSend'),
    },
  };

  const restored = restoreMainWindowSafe(mockWin, {
    onAppFocus: () => calls.push('appFocus'),
    schedulePostFocus: (fn) => {
      scheduledCallbacks.push(fn);
    },
  });

  assert.equal(restored, true);
  assert.ok(calls.includes('restore'));
  assert.ok(calls.includes('show'));
  assert.ok(calls.includes('skipTaskbar:false'));
  assert.ok(calls.includes('ignoreMouse:false'));
  assert.ok(calls.includes('focusable:true'));
  assert.ok(calls.includes('moveTop'));
  assert.ok(calls.includes('appFocus'));
  assert.ok(calls.includes('winFocus'));
  assert.ok(calls.includes('wcFocus'));

  const onTopTrueIdx = calls.indexOf('alwaysOnTop:true');
  const onTopFalseIdx = calls.indexOf('alwaysOnTop:false');
  assert.ok(onTopTrueIdx !== -1 && onTopFalseIdx > onTopTrueIdx, 'DWM alwaysOnTop nudge must toggle true then false');

  assert.equal(scheduledCallbacks.length, 1, 'post-focus callback should be scheduled');
  const lenBeforePost = calls.length;
  scheduledCallbacks[0]();
  const postCalls = calls.slice(lenBeforePost);
  assert.deepEqual(postCalls, ['ignoreMouse:false', 'winFocus', 'wcFocus']);

  // Window already pinned on top must not toggle alwaysOnTop back to false
  const pinnedCalls: string[] = [];
  restoreMainWindowSafe({
    isDestroyed: () => false,
    isMinimized: () => false,
    isVisible: () => true,
    isAlwaysOnTop: () => true,
    show: () => {},
    setAlwaysOnTop: (flag) => pinnedCalls.push(`alwaysOnTop:${flag}`),
  });
  assert.deepEqual(pinnedCalls, []);
});

test('sendTrayNavigationWhenReady delivers immediately when ready and defers until did-finish-load while loading', () => {
  assert.equal(sendTrayNavigationWhenReady(null, 'updates'), false);
  assert.equal(sendTrayNavigationWhenReady({ isDestroyed: () => true }, 'settings'), false);

  const immediate: Array<{ ch: string; args: unknown[] }> = [];
  const okImmediate = sendTrayNavigationWhenReady(
    {
      isDestroyed: () => false,
      webContents: {
        isLoadingMainFrame: () => false,
        send: (ch, ...args) => immediate.push({ ch, args }),
      },
    },
    'updates',
  );
  assert.equal(okImmediate, true);
  assert.deepEqual(immediate, [{ ch: 'tray:navigate', args: ['updates'] }]);

  const deferred: Array<{ ch: string; args: unknown[] }> = [];
  const didFinishListeners: Array<() => void> = [];
  const okDeferred = sendTrayNavigationWhenReady(
    {
      isDestroyed: () => false,
      webContents: {
        isLoadingMainFrame: () => true,
        once: (event, listener) => {
          if (event === 'did-finish-load') didFinishListeners.push(listener);
        },
        send: (ch, ...args) => deferred.push({ ch, args }),
      },
    },
    'settings',
  );
  assert.equal(okDeferred, true);
  assert.equal(deferred.length, 0);
  assert.equal(didFinishListeners.length, 1);
  didFinishListeners[0]();
  assert.deepEqual(deferred, [{ ch: 'tray:navigate', args: ['settings'] }]);
});

test('resolveTrayIconCandidates prioritizes packaged resources/icon.ico and dev build/icon.ico', () => {
  const pkgRoot = path.resolve(path.sep, 'Program Files', 'QartuGame');
  const pkgCandidates = resolveTrayIconCandidates({
    isPackaged: true,
    resourcesPath: path.join(pkgRoot, 'resources'),
    appPath: path.join(pkgRoot, 'resources', 'app.asar'),
    moduleDir: path.join(pkgRoot, 'resources', 'app.asar', 'dist-electron', 'electron', 'services'),
    cwd: pkgRoot,
  });
  assert.equal(pkgCandidates[0], path.join(pkgRoot, 'resources', 'icon.ico'));
  for (const c of pkgCandidates) {
    assert.ok(path.isAbsolute(c), `Expected absolute path, got: ${c}`);
  }

  const devRoot = path.resolve(path.sep, 'workspace');
  const devCandidates = resolveTrayIconCandidates({
    isPackaged: false,
    moduleDir: path.join(devRoot, 'dist-electron', 'electron', 'services'),
    cwd: devRoot,
  });
  assert.equal(devCandidates[0], path.join(devRoot, 'build', 'icon.ico'));
  for (const c of devCandidates) {
    assert.ok(path.isAbsolute(c), `Expected absolute path, got: ${c}`);
  }
});

test('build/icon.ico is a valid multi-resolution Windows ICO asset', () => {
  const icoPath = path.resolve('build', 'icon.ico');
  assert.ok(fs.existsSync(icoPath), 'build/icon.ico must exist');
  const buf = fs.readFileSync(icoPath);
  assert.ok(buf.length > 1000, 'ICO file must be non-empty');
  assert.equal(buf.readUInt16LE(0), 0, 'ICO reserved word must be 0');
  assert.equal(buf.readUInt16LE(2), 1, 'ICO type must be 1');
  const count = buf.readUInt16LE(4);
  assert.ok(count >= 4, `Expected >= 4 icon sizes, got ${count}`);

  const sizes: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const off = 6 + i * 16;
    const w = buf[off] === 0 ? 256 : buf[off];
    sizes.push(w);
  }
  for (const required of [16, 20, 24, 32, 48, 64, 256]) {
    assert.ok(sizes.includes(required), `ICO missing ${required}px frame (found: ${sizes.join(',')})`);
  }
});

test('electron-builder.yml and electron/main.ts wire packaging, single-instance lock, and tray lifecycle', () => {
  const builderYml = fs.readFileSync(path.resolve('electron-builder.yml'), 'utf-8');
  assert.match(builderYml, /from:\s*build\/icon\.ico\s*\n\s*to:\s*icon\.ico/);
  assert.match(builderYml, /artifactName:\s*QartuGame-Setup\.exe/);
  assert.match(builderYml, /artifactName:\s*QartuGame-Portable\.exe/);

  const mainTs = fs.readFileSync(path.resolve('electron', 'main.ts'), 'utf-8');
  assert.match(mainTs, /app\.requestSingleInstanceLock\(\)/);
  assert.match(mainTs, /app\.on\('second-instance'/);
  assert.match(mainTs, /trayService\.create\(\)/);
  assert.match(mainTs, /trayService\?\.updateLanguage\(/);
  assert.match(mainTs, /resolveCloseToTrayEnabled\(/);
  assert.match(mainTs, /restoreMainWindowSafe\(/);
  assert.match(mainTs, /sendTrayNavigationWhenReady\(/);
  assert.match(mainTs, /decideWindowMinimizeAction\(/);
  assert.match(mainTs, /decideWindowCloseAction\(/);
  assert.match(mainTs, /cancelAllArchiveJobs\(\)/);
  assert.match(mainTs, /cancelAllLocalAiJobs\(\)/);
  assert.match(mainTs, /trayService\?\.destroy\(\)/);
  assert.match(mainTs, /app\.on\('before-quit'/);
  // Single-instance check must appear before app.whenReady()
  assert.ok(
    mainTs.indexOf('app.requestSingleInstanceLock()') < mainTs.indexOf('app.whenReady().then('),
    'requestSingleInstanceLock must guard app.whenReady()',
  );

  const settingsTsx = fs.readFileSync(path.resolve('src', 'views', 'SettingsView.tsx'), 'utf-8');
  assert.match(settingsTsx, /closeToTray/);
  assert.match(settingsTsx, /Close to System Tray/);
  assert.match(settingsTsx, /დახურვისას სისტემურ თრეიში დამალვა/);

  const preloadTs = fs.readFileSync(path.resolve('electron', 'preload.ts'), 'utf-8');
  assert.match(preloadTs, /onTrayNavigate:/);
  assert.match(preloadTs, /ipcRenderer\.on\('tray:navigate'/);
  assert.doesNotMatch(preloadTs, /contextIsolation:\s*false|nodeIntegration:\s*true/);
});
