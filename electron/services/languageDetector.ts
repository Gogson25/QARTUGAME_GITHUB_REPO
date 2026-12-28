import fs from 'fs';
import path from 'path';
import type { ExtractionResourceReport, TranslationEntry } from '../../src/shared/types.js';
import {
  detectScriptFromTextSample,
  lookupLanguageEntry,
  normalizeCultureCode,
  type WritingScript,
} from '../../src/shared/languageCatalog.js';
import { parseLocmeta } from '../../src/shared/parsers/locmetaParser.js';

export interface DetectedLanguageCandidate {
  code: string;
  englishName: string;
  nativeName: string;
  georgianName: string;
  script: WritingScript;
  entryCount: number;
  resourceCount: number;
  sources: Array<'locres_path' | 'locmeta' | 'ini_config' | 'manifest' | 'text_script'>;
  confidence: 'high' | 'medium' | 'low';
  score: number;
}

export interface LanguageDetectionSummary {
  detectedLanguages: DetectedLanguageCandidate[];
  suggestedSourceLanguage: string | null;
  confidence: 'high' | 'medium' | 'low';
  uncertain: boolean;
  warnings: string[];
}

const KNOWN_CULTURE_SEGMENT_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,4})?$/;

/**
 * Parses Unreal Engine .ini files for CulturesToStage / NativeCulture / Internationalization clues.
 */
export function parseIniCultures(iniText: string): string[] {
  const found = new Set<string>();
  const lines = iniText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('[')) continue;
    const match = /^(?:\+|\-|\.)?(CulturesToStage|NativeCulture|Culture|Language|SupportedCultures|LocalizationCulture)\s*=\s*(.+)$/i.exec(line);
    if (!match) continue;
    const rawVal = match[2].replace(/["']/g, '').trim();
    for (const part of rawVal.split(/[;,]/)) {
      const code = normalizeCultureCode(part);
      if (!code || !KNOWN_CULTURE_SEGMENT_RE.test(code)) continue;
      if (lookupLanguageEntry(code)) {
        found.add(code);
      }
    }
  }
  return Array.from(found);
}

/**
 * Parses binary .locmeta headers first (NativeCulture + CompiledCultures) and falls back
 * to strict ASCII catalog scanning only if the binary header is truncated or custom.
 */
export function parseLocmetaCultures(buf: Buffer): string[] {
  const found = new Set<string>();
  try {
    const parsed = parseLocmeta(buf);
    for (const raw of [parsed.nativeCulture, ...parsed.compiledCultures]) {
      const norm = normalizeCultureCode(raw);
      if (norm && lookupLanguageEntry(norm)) {
        found.add(norm);
      }
    }
    if (found.size > 0) {
      return Array.from(found);
    }
  } catch {
    // Fallback below for truncated/non-standard header snippets
  }

  const ascii = buf.toString('latin1');
  const matches = ascii.match(/\b([a-z]{2,3}(?:-[A-Za-z]{2,4})?)\b/g) ?? [];
  for (const m of matches) {
    const norm = normalizeCultureCode(m);
    if (!norm) continue;
    // Strict check: only accept known real-world language codes from catalog to avoid binary noise
    const known = lookupLanguageEntry(norm);
    if (known && (m.includes('-') || m.length === 2 || m === 'eng' || m === 'rus' || m === 'deu' || m === 'fra' || m === 'spa' || m === 'jpn' || m === 'kor')) {
      found.add(norm);
    }
  }
  return Array.from(found);
}

/**
 * Scans loose game config/locmeta files iteratively (bounded) to discover declared cultures.
 */
export function scanGameDirectoryForDeclaredCultures(gameDir: string): {
  iniCultures: string[];
  locmetaCultures: string[];
} {
  const iniCultures = new Set<string>();
  const locmetaCultures = new Set<string>();
  if (!gameDir || !fs.existsSync(gameDir)) {
    return { iniCultures: [], locmetaCultures: [] };
  }

  const stack: Array<{ dir: string; depth: number }> = [{ dir: gameDir, depth: 0 }];
  let inspected = 0;

  while (stack.length > 0 && inspected < 2500) {
    const { dir, depth } = stack.pop()!;
    if (depth > 6) continue;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      inspected += 1;
      if (inspected > 2500) break;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        const lower = item.name.toLowerCase();
        if (lower === 'node_modules' || lower === 'saved' || lower === 'intermediate' || lower === '.git') {
          continue;
        }
        stack.push({ dir: full, depth: depth + 1 });
        continue;
      }
      const lower = item.name.toLowerCase();
      try {
        if (lower.endsWith('.locmeta')) {
          const st = fs.statSync(full);
          if (st.size <= 512 * 1024) {
            for (const c of parseLocmetaCultures(fs.readFileSync(full))) {
              locmetaCultures.add(c);
            }
          }
        } else if (
          lower === 'defaultgame.ini' ||
          lower === 'defaultengine.ini' ||
          lower === 'game.ini' ||
          lower === 'engine.ini' ||
          lower === 'gameusersettings.ini'
        ) {
          const st = fs.statSync(full);
          if (st.size <= 2 * 1024 * 1024) {
            for (const c of parseIniCultures(fs.readFileSync(full, 'utf-8'))) {
              iniCultures.add(c);
            }
          }
        }
      } catch {
        // ignore unreadable config/locmeta file
      }
    }
  }

  return {
    iniCultures: Array.from(iniCultures),
    locmetaCultures: Array.from(locmetaCultures),
  };
}

/**
 * Combines resource reports, extracted entries, .locmeta, and .ini evidence into a ranked language summary.
 * Never silently assumes English if evidence is absent or ambiguous.
 */
export function detectGameLanguages(params: {
  resourceReports: ExtractionResourceReport[];
  entries: TranslationEntry[];
  gameDir?: string;
  explicitIniCultures?: string[];
  explicitLocmetaCultures?: string[];
}): LanguageDetectionSummary {
  const byCode = new Map<
    string,
    {
      code: string;
      entryCount: number;
      resourceCount: number;
      sources: Set<'locres_path' | 'locmeta' | 'ini_config' | 'manifest' | 'text_script'>;
      score: number;
    }
  >();

  const ensure = (rawCode: string) => {
    const code = normalizeCultureCode(rawCode);
    if (!code || code === 'unknown' || code === 'font') return null;
    const key = code.toLowerCase();
    let rec = byCode.get(key);
    if (!rec) {
      rec = { code, entryCount: 0, resourceCount: 0, sources: new Set(), score: 0 };
      byCode.set(key, rec);
    }
    return rec;
  };

  for (const r of params.resourceReports) {
    if (r.resourceType === 'FONT_RESOURCE' || r.isEngineResource) continue;
    const rec = ensure(r.detectedLanguage);
    if (!rec) continue;
    rec.resourceCount += 1;
    rec.entryCount += r.validEntriesCount;
    const sourceTag = r.parserUsed === 'parseManifest' ? 'manifest' : r.parserUsed === 'parseLocmeta' ? 'locmeta' : 'locres_path';
    rec.sources.add(sourceTag);
    rec.score += sourceTag === 'locres_path' ? 60 : sourceTag === 'manifest' ? 40 : 28;
    if (r.validEntriesCount > 0) rec.score += Math.min(35, Math.log10(r.validEntriesCount + 1) * 12);
    for (const cc of r.locmetaCompiledCultures ?? []) {
      const cRec = ensure(cc);
      if (cRec) {
        cRec.sources.add('locmeta');
        cRec.score += 18;
      }
    }
  }

  const diskEvidence = params.gameDir
    ? scanGameDirectoryForDeclaredCultures(params.gameDir)
    : { iniCultures: [], locmetaCultures: [] };

  for (const c of [...diskEvidence.iniCultures, ...(params.explicitIniCultures ?? [])]) {
    const rec = ensure(c);
    if (!rec) continue;
    rec.sources.add('ini_config');
    rec.score += 18;
  }

  for (const c of [...diskEvidence.locmetaCultures, ...(params.explicitLocmetaCultures ?? [])]) {
    const rec = ensure(c);
    if (!rec) continue;
    rec.sources.add('locmeta');
    rec.score += 24;
  }

  // Script-level heuristic check from extracted text sample (catches non-English games stored under unknown folders).
  // Never let script detection override an explicit .locres/.locmeta folder culture (e.g. a translated en/Game.locres).
  const hasExplicitFolderOrMetaCulture = Array.from(byCode.values()).some(
    (rec) => rec.sources.has('locres_path') || rec.sources.has('locmeta') || rec.sources.has('manifest'),
  );
  const samplePieces: string[] = [];
  let charBudget = 0;
  for (const e of params.entries) {
    if (e.sourceText && e.sourceText.trim().length > 2) {
      samplePieces.push(e.sourceText);
      charBudget += e.sourceText.length;
      if (charBudget >= 2500) break;
    }
  }
  const scriptGuess = detectScriptFromTextSample(samplePieces.join(' '));
  if (scriptGuess.suggestedLang && scriptGuess.confidence >= 0.45) {
    const rec = ensure(scriptGuess.suggestedLang);
    if (rec) {
      rec.sources.add('text_script');
      rec.score += hasExplicitFolderOrMetaCulture
        ? Math.round(scriptGuess.confidence * 12)
        : Math.round(scriptGuess.confidence * 35);
    }
  }

  const candidates: DetectedLanguageCandidate[] = Array.from(byCode.values())
    .map((rec) => {
      const info = lookupLanguageEntry(rec.code);
      const confidence: 'high' | 'medium' | 'low' =
        rec.score >= 60 ? 'high' : rec.score >= 30 ? 'medium' : 'low';
      return {
        code: rec.code,
        englishName: info?.englishName ?? rec.code,
        nativeName: info?.nativeName ?? rec.code,
        georgianName: info?.georgianName ?? rec.code,
        script: info?.script ?? 'latin',
        entryCount: rec.entryCount,
        resourceCount: rec.resourceCount,
        sources: Array.from(rec.sources),
        confidence,
        score: rec.score,
      };
    })
    .sort((a, b) => b.score - a.score || b.entryCount - a.entryCount || a.code.localeCompare(b.code));

  const warnings: string[] = [];
  if (candidates.length === 0) {
    warnings.push(
      'No explicit localization culture metadata was detected; please confirm the source language manually.',
    );
    return {
      detectedLanguages: [],
      suggestedSourceLanguage: null,
      confidence: 'low',
      uncertain: true,
      warnings,
    };
  }

  const top = candidates[0];
  const second = candidates[1];
  const ambiguous = Boolean(second && top.score - second.score < 12 && top.entryCount === second.entryCount);
  if (top.confidence === 'low') {
    warnings.push(`Low confidence detecting source language (${top.code}). Please verify before translating.`);
  }
  if (ambiguous) {
    warnings.push(
      `Multiple equally weighted languages detected (${candidates.slice(0, 4).map((c) => c.code).join(', ')}). Confirm the primary source language.`,
    );
  }

  return {
    detectedLanguages: candidates,
    suggestedSourceLanguage: top.code,
    confidence: ambiguous ? 'medium' : top.confidence,
    uncertain: top.confidence === 'low' || ambiguous,
    warnings,
  };
}
