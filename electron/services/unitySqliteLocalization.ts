/**
 * Safe copy-based SQLite localization database inspector & rebuilder for Unity games
 * that store localized strings in `.db` / `.sqlite` / `.sqlite3` files.
 *
 * Uses the already-bundled `better-sqlite3` dependency (MIT).
 * Never mutates the original database directly — reads read-only and writes to a
 * staged copy during build, then reopens to verify every updated row.
 */

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

export interface SqliteLocalizationRow {
  table: string;
  keyColumn: string;
  valueColumn: string;
  rowId: number | string;
  key: string;
  value: string;
}

const KEY_COL_CANDIDATES = ['key', 'id', 'term', 'name', 'string_id', 'loc_key'];
const VAL_COL_CANDIDATES = ['en', 'english', 'text', 'value', 'source', 'content', 'message', 'string'];

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Inspects a SQLite file read-only and extracts candidate localization rows from
 * tables containing key/value text columns.
 */
export function extractSqliteLocalizationRows(dbPath: string, maxRows = 50_000): {
  rows: SqliteLocalizationRow[];
  tablesInspected: string[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const rows: SqliteLocalizationRow[] = [];
  const tablesInspected: string[] = [];
  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;

    for (const t of tables) {
      const cols = db.prepare(`PRAGMA table_info(${quoteIdent(t.name)})`).all() as Array<{
        name: string;
        type: string;
        pk: number;
      }>;
      if (cols.length < 2) continue;

      const lowerCols = cols.map((c) => c.name.toLowerCase());
      const keyCol =
        cols.find((c, i) => KEY_COL_CANDIDATES.includes(lowerCols[i]))?.name ??
        cols.find((c) => c.pk === 1)?.name;
      const valCol = cols.find(
        (c, i) => c.name !== keyCol && (VAL_COL_CANDIDATES.includes(lowerCols[i]) || /text|char|clob/i.test(c.type)),
      )?.name;
      if (!keyCol || !valCol) continue;

      tablesInspected.push(t.name);
      const q = `SELECT rowid AS __rid, ${quoteIdent(keyCol)} AS __k, ${quoteIdent(valCol)} AS __v FROM ${quoteIdent(t.name)} LIMIT ?`;
      const fetched = db.prepare(q).all(Math.max(1, maxRows - rows.length)) as Array<{
        __rid: number;
        __k: unknown;
        __v: unknown;
      }>;
      for (const r of fetched) {
        if (typeof r.__v === 'string' && r.__v.trim()) {
          rows.push({
            table: t.name,
            keyColumn: keyCol,
            valueColumn: valCol,
            rowId: r.__rid,
            key: r.__k !== null && r.__k !== undefined ? String(r.__k) : String(r.__rid),
            value: r.__v,
          });
        }
      }
      if (rows.length >= maxRows) {
        warnings.push(`Reached SQLite extraction cap (${maxRows} rows).`);
        break;
      }
    }
  } catch (err) {
    warnings.push(`SQLite read failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close error
    }
  }
  return { rows, tablesInspected, warnings };
}

/**
 * Copies `sourceDbPath` to `destDbPath`, applies updates keyed by
 * `${table}::${key}` inside a single transaction, and reopens to verify every updated row.
 */
export function rebuildSqliteLocalizationDb(params: {
  sourceDbPath: string;
  destDbPath: string;
  updates: Array<{ table: string; keyColumn: string; valueColumn: string; key: string; value: string }>;
}): { updatedCount: number; verifiedCount: number; warnings: string[] } {
  const warnings: string[] = [];
  fs.mkdirSync(path.dirname(params.destDbPath), { recursive: true });
  fs.copyFileSync(params.sourceDbPath, params.destDbPath);

  let updatedCount = 0;
  let verifiedCount = 0;
  let db: Database.Database | null = null;
  try {
    db = new Database(params.destDbPath);
    const applyTx = db.transaction(() => {
      for (const u of params.updates) {
        const stmt = db!.prepare(
          `UPDATE ${quoteIdent(u.table)} SET ${quoteIdent(u.valueColumn)} = ? WHERE ${quoteIdent(u.keyColumn)} = ?`,
        );
        const info = stmt.run(u.value, u.key);
        updatedCount += info.changes;
      }
    });
    applyTx();
    db.close();
    db = null;

    // Reopen read-only to verify round-trip persistence
    db = new Database(params.destDbPath, { readonly: true });
    for (const u of params.updates) {
      const row = db
        .prepare(`SELECT ${quoteIdent(u.valueColumn)} AS __v FROM ${quoteIdent(u.table)} WHERE ${quoteIdent(u.keyColumn)} = ?`)
        .get(u.key) as { __v?: unknown } | undefined;
      if (row && String(row.__v ?? '') === u.value) {
        verifiedCount += 1;
      }
    }
  } catch (err) {
    warnings.push(`SQLite rebuild failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close error
    }
  }
  return { updatedCount, verifiedCount, warnings };
}
