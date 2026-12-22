import type { GameProject, GlossaryTerm, TranslationEntry } from './types';

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function exportTranslationsToCsv(entries: TranslationEntry[]): string {
  const headers = [
    'id',
    'sourceKey',
    'namespace',
    'filePath',
    'category',
    'speaker',
    'status',
    'sourceText',
    'translatedText',
    'notes',
  ];
  const rows = entries.map((e) =>
    [
      e.id,
      e.sourceKey,
      e.namespace,
      e.filePath,
      e.category,
      e.speaker ?? '',
      e.status,
      e.sourceText,
      e.translatedText,
      e.notes,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return `\uFEFF${headers.join(',')}\n${rows.join('\n')}`;
}

export function exportTranslationsToPo(entries: TranslationEntry[], projectName: string): string {
  const header = [
    'msgid ""',
    'msgstr ""',
    `"Project-Id-Version: ${projectName}\\n"`,
    '"Language: ka\\n"',
    '"MIME-Version: 1.0\\n"',
    '"Content-Type: text/plain; charset=UTF-8\\n"',
    '"Content-Transfer-Encoding: 8bit\\n"',
    '',
  ].join('\n');

  const escapePo = (str: string) => str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

  const blocks = entries.map((e) => {
    const lines: string[] = [];
    lines.push(`#: ${e.filePath}`);
    lines.push(`#. Key: ${e.sourceKey}`);
    if (e.speaker) lines.push(`#. Speaker: ${e.speaker}`);
    lines.push(`msgctxt "${escapePo(`${e.namespace}::${e.sourceKey}`)}"`);
    lines.push(`msgid "${escapePo(e.sourceText)}"`);
    lines.push(`msgstr "${escapePo(e.translatedText)}"`);
    return lines.join('\n');
  });

  return `${header}\n${blocks.join('\n\n')}\n`;
}

export function exportProjectBundle(
  project: GameProject,
  entries: TranslationEntry[],
  glossary: GlossaryTerm[],
): string {
  return JSON.stringify(
    {
      format: 'qartugame-project-v1',
      exportedAt: new Date().toISOString(),
      project: {
        name: project.name,
        engine: project.engine,
        engineVersion: project.engineVersion,
        sourceLanguage: project.sourceLanguage,
        targetLanguage: project.targetLanguage,
        aiProfile: project.aiProfile,
        aiInstructions: project.aiInstructions,
      },
      glossary,
      entries: entries.map((e) => ({
        id: e.id,
        sourceKey: e.sourceKey,
        namespace: e.namespace,
        sourceText: e.sourceText,
        translatedText: e.translatedText,
        status: e.status,
        filePath: e.filePath,
        notes: e.notes,
      })),
    },
    null,
    2,
  );
}

export function parseCsvImport(csvText: string): Array<{ sourceKey: string; translatedText: string; notes?: string }> {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"' && inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current);
    return out;
  };

  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const keyIdx = headers.indexOf('sourcekey');
  const transIdx = headers.indexOf('translatedtext');
  const notesIdx = headers.indexOf('notes');
  if (keyIdx === -1 || transIdx === -1) return [];

  const results: Array<{ sourceKey: string; translatedText: string; notes?: string }> = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    const sourceKey = cols[keyIdx] ?? '';
    const translatedText = cols[transIdx] ?? '';
    if (sourceKey) {
      results.push({
        sourceKey,
        translatedText,
        notes: notesIdx >= 0 ? cols[notesIdx] : undefined,
      });
    }
  }
  return results;
}

export function triggerFileDownload(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
