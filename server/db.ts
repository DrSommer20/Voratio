import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, amount REAL NOT NULL, unit TEXT NOT NULL,
      location TEXT NOT NULL, expires TEXT, kcal100 REAL, barcode TEXT
    );
    -- Eigene Angaben je Barcode; gehen vor Open Food Facts.
    CREATE TABLE IF NOT EXISTS products (
      barcode TEXT PRIMARY KEY,
      name TEXT NOT NULL, amount REAL NOT NULL, unit TEXT NOT NULL,
      location TEXT NOT NULL, kcal100 REAL, days INTEGER
    );
    CREATE TABLE IF NOT EXISTS recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL, saved INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS plan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL, meal TEXT NOT NULL,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id),
      cooked INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, name TEXT NOT NULL, kcal REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shopping (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, amount REAL NOT NULL, unit TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'manual'
    );
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
  `);
  // Datenbanken aus der ersten Version kennen die Haltbarkeit je Produkt noch nicht.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('products') WHERE name = 'days'").get())
    db.exec("ALTER TABLE products ADD COLUMN days INTEGER");
  return {
    all: <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).all(...p) as T[],
    get: <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).get(...p) as T | undefined,
    run: (sql: string, ...p: (string | number | null)[]) => db.prepare(sql).run(...p),
    tx<T>(fn: () => T): T {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    close: () => db.close(),
  };
}
export type Db = ReturnType<typeof openDb>;
