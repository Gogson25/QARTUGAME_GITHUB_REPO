import fs from 'fs';
import path from 'path';
import type { GeminiKeyStatus } from '../../src/shared/types.js';
import { GEMINI_PRIVACY_NOTICE_EN, GEMINI_PRIVACY_NOTICE_KA } from '../../src/shared/geminiPrompts.js';

const CREDENTIAL_FILENAME = 'gemini-credential.enc';

function maskApiKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

export interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

/**
 * Encrypted credential store for the packaged Windows Electron desktop app.
 * Uses OS-level encryption (`safeStorage` -> Windows DPAPI) so API keys are NEVER
 * stored in plaintext files, localStorage, HTML, JS bundles, or diagnostic logs.
 */
export class GeminiCredentialStore {
  private filePath: string;
  private safeStorage: SafeStorageLike | null;

  constructor(dataDir: string, safeStorageImpl?: SafeStorageLike | null) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, CREDENTIAL_FILENAME);
    this.safeStorage = safeStorageImpl ?? null;
  }

  isEncryptionAvailable(): boolean {
    try {
      return Boolean(this.safeStorage?.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  getApiKey(): string | null {
    // Prefer OS-encrypted credential saved by the user on this PC
    if (this.isEncryptionAvailable() && fs.existsSync(this.filePath)) {
      try {
        const encrypted = fs.readFileSync(this.filePath);
        const decrypted = this.safeStorage!.decryptString(encrypted).trim();
        if (decrypted) return decrypted;
      } catch {
        // Fall through to env variable
      }
    }
    const envKey = process.env.GEMINI_API_KEY?.trim();
    return envKey || null;
  }

  getStatus(): GeminiKeyStatus {
    const encAvail = this.isEncryptionAvailable();
    if (encAvail && fs.existsSync(this.filePath)) {
      try {
        const encrypted = fs.readFileSync(this.filePath);
        const decrypted = this.safeStorage!.decryptString(encrypted).trim();
        if (decrypted) {
          return {
            configured: true,
            source: 'windows_dpapi',
            maskedHint: maskApiKey(decrypted),
            encryptionAvailable: true,
            privacyNoticeEn: GEMINI_PRIVACY_NOTICE_EN,
            privacyNoticeKa: GEMINI_PRIVACY_NOTICE_KA,
          };
        }
      } catch {
        // Corrupt credential blob; report honestly
      }
    }

    const envKey = process.env.GEMINI_API_KEY?.trim();
    if (envKey) {
      return {
        configured: true,
        source: 'desktop_env',
        maskedHint: maskApiKey(envKey),
        encryptionAvailable: encAvail,
        privacyNoticeEn: GEMINI_PRIVACY_NOTICE_EN,
        privacyNoticeKa: GEMINI_PRIVACY_NOTICE_KA,
      };
    }

    return {
      configured: false,
      source: 'none',
      encryptionAvailable: encAvail,
      privacyNoticeEn: GEMINI_PRIVACY_NOTICE_EN,
      privacyNoticeKa: GEMINI_PRIVACY_NOTICE_KA,
    };
  }

  saveKey(rawKey: string): { ok: boolean; status: GeminiKeyStatus; error?: string } {
    const trimmed = rawKey.trim();
    if (trimmed.length < 16) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'The provided Gemini API key appears invalid (too short).',
      };
    }
    if (!this.isEncryptionAvailable()) {
      return {
        ok: false,
        status: this.getStatus(),
        error:
          'OS credential encryption (Windows DPAPI) is unavailable in this environment. Set GEMINI_API_KEY as an environment variable instead.',
      };
    }
    const encrypted = this.safeStorage!.encryptString(trimmed);
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
    return { ok: true, status: this.getStatus() };
  }

  clearKey(): { ok: boolean; status: GeminiKeyStatus } {
    try {
      if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
    } catch {
      // ignore
    }
    return { ok: true, status: this.getStatus() };
  }
}
