/**
 * The database: SQLite through Node's built-in node:sqlite (Node 22.13+), no ORM.
 *
 * Rows come back in camelCase with JSON and boolean columns decoded, and values go in the same way,
 * so `db.insert("meetings", { slug, name, types: ["O"] })` and `db.get<Meeting>(sql, …)` both work.
 * Plain SQL is fine anywhere: `db.all`, `db.get` and `db.run` take ? or :named parameters.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { migrate } from "./migrations";
import type { Table, Tables } from "./types";

export type * from "./types";

const JSON_COLUMNS = new Set(["types", "data", "diff", "area_record", "record"]);
const BOOLEAN_COLUMNS = new Set(["inferred"]);

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** A database row as the app sees it: camelCase keys, JSON parsed, booleans as booleans. */
export function fromRow<T>(row: Record<string, unknown> | undefined): T | undefined {
  if (!row) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (JSON_COLUMNS.has(key) && typeof value === "string") out[camel(key)] = JSON.parse(value);
    else if (BOOLEAN_COLUMNS.has(key)) out[camel(key)] = Boolean(value);
    else out[camel(key)] = value;
  }
  return out as T;
}

/** A value ready for SQLite: objects and arrays as JSON, booleans as 0/1, undefined as null. */
export function toValue(key: string, value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (JSON_COLUMNS.has(snake(key)) || (typeof value === "object" && !(value instanceof Uint8Array))) return JSON.stringify(value);
  return value as SQLInputValue;
}

type Params = SQLInputValue[] | Record<string, unknown>;

function bind(params: Params | undefined): SQLInputValue[] {
  if (!params) return [];
  if (Array.isArray(params)) return params.map((v) => toValue("", v));
  // node:sqlite takes named parameters as one object in first place.
  return [Object.fromEntries(Object.entries(params).map(([k, v]) => [k, toValue(k, v)])) as unknown as SQLInputValue];
}

type Values<T extends Table> = { [K in keyof Tables[T]]?: unknown };

function columns(values: Record<string, unknown>) {
  return Object.entries(values).filter(([, v]) => v !== undefined);
}

export function createDb(file: string) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new DatabaseSync(file);
  sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  migrate(sqlite);

  const statements = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  const prepare = (sql: string) => {
    let s = statements.get(sql);
    if (!s) statements.set(sql, (s = sqlite.prepare(sql)));
    return s;
  };

  let depth = 0;
  const api = {
    sqlite,
    /** Every row, decoded. */
    all<T = Record<string, unknown>>(sql: string, params?: Params): T[] {
      return prepare(sql)
        .all(...bind(params))
        .map((r) => fromRow<T>(r as Record<string, unknown>)!);
    },
    /** The first row, decoded, or undefined. */
    get<T = Record<string, unknown>>(sql: string, params?: Params): T | undefined {
      return fromRow<T>(prepare(sql).get(...bind(params)) as Record<string, unknown> | undefined);
    },
    run(sql: string, params?: Params) {
      const r = prepare(sql).run(...bind(params));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    /** One row by primary key (id unless another key column is given). */
    find<T extends Table>(table: T, id: unknown, key = "id"): Tables[T] | undefined {
      return api.get<Tables[T]>(`SELECT * FROM ${table} WHERE ${key} = ?`, [id as SQLInputValue]);
    },
    /** Every row of a table. */
    list<T extends Table>(table: T): Tables[T][] {
      return api.all<Tables[T]>(`SELECT * FROM ${table}`);
    },
    /** Inserts a row and returns it. */
    insert<T extends Table>(table: T, values: Values<T>): Tables[T] {
      const cols = columns(values as Record<string, unknown>);
      const sql = cols.length
        ? `INSERT INTO ${table} (${cols.map(([k]) => snake(k)).join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) RETURNING *`
        : `INSERT INTO ${table} DEFAULT VALUES RETURNING *`;
      return fromRow<Tables[T]>(prepare(sql).get(...cols.map(([k, v]) => toValue(k, v))) as Record<string, unknown>)!;
    },
    /** Updates the row with this id (or other key column) with the given values. */
    update<T extends Table>(table: T, id: unknown, values: Values<T>, key = "id") {
      const cols = columns(values as Record<string, unknown>);
      if (!cols.length) return 0;
      const sql = `UPDATE ${table} SET ${cols.map(([k]) => `${snake(k)} = ?`).join(", ")} WHERE ${key} = ?`;
      return Number(prepare(sql).run(...cols.map(([k, v]) => toValue(k, v)), toValue("", id)).changes);
    },
    /** Runs fn in a transaction (nested calls join the outer one). */
    transaction<R>(fn: () => R): R {
      if (depth > 0) return fn();
      depth++;
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      } finally {
        depth--;
      }
    },
    close() {
      statements.clear();
      sqlite.close();
    },
  };
  return api;
}

export type Db = ReturnType<typeof createDb>;

export const DATABASE_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "app.db");

// Reuse one connection across hot reloads in development.
const g = globalThis as unknown as { __db?: Db };
export const db: Db = g.__db ?? (g.__db = createDb(DATABASE_PATH));
