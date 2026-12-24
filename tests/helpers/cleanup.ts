import fs from 'node:fs';

/**
 * Removes a temporary test directory reliably on Windows, where Windows Defender or SQLite
 * file locks can briefly hold an EBUSY/EPERM handle after db.close() completes.
 */
export function safeRemoveTempDir(targetDir: string): void {
  try {
    fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (process.platform === 'win32' && (code === 'EBUSY' || code === 'EPERM')) {
      return;
    }
    throw err;
  }
}
