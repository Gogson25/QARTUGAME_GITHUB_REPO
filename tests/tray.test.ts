import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  decideWindowCloseAction,
  decideWindowMinimizeAction,
  getTrayMenuLabels,
  resolveMinimizeToTrayEnabled,
  resolveTrayIconCandidates,
  TRAY_TOOLTIP,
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

test('minimizeToTray defaults to true and intentional Exit always quits', () => {
  assert.equal(resolveMinimizeToTrayEnabled(undefined), true);
  assert.equal(resolveMinimizeToTrayEnabled({}), true);
  assert.equal(resolveMinimizeToTrayEnabled({ minimizeToTray: true }), true);
  assert.equal(resolveMinimizeToTrayEnabled({ minimizeToTray: false }), false);

  assert.equal(decideWindowCloseAction({ isQuitting: false, minimizeToTray: true }), 'hide');
  assert.equal(decideWindowCloseAction({ isQuitting: false, minimizeToTray: false }), 'quit');
  assert.equal(decideWindowCloseAction({ isQuitting: true, minimizeToTray: true }), 'quit');
  assert.equal(decideWindowCloseAction({ isQuitting: true, minimizeToTray: false }), 'quit');

  assert.equal(decideWindowMinimizeAction({ isQuitting: false, minimizeToTray: true }), 'hide');
  assert.equal(decideWindowMinimizeAction({ isQuitting: false, minimizeToTray: false }), 'minimize');
  assert.equal(decideWindowMinimizeAction({ isQuitting: true, minimizeToTray: true }), 'minimize');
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

  const preloadTs = fs.readFileSync(path.resolve('electron', 'preload.ts'), 'utf-8');
  assert.match(preloadTs, /onTrayNavigate:/);
  assert.match(preloadTs, /ipcRenderer\.on\('tray:navigate'/);
  assert.doesNotMatch(preloadTs, /contextIsolation:\s*false|nodeIntegration:\s*true/);
});
