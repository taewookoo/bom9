import { createClient, type Client } from "@libsql/client";
import path from "node:path";
import fs from "node:fs";

let client: Client | null = null;
let ready: Promise<void> | null = null;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    picture TEXT NOT NULL DEFAULT '',
    approved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS records (
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind, id)
  )`,
  `CREATE TABLE IF NOT EXISTS usage (
    user_id TEXT NOT NULL,
    day TEXT NOT NULL,
    kind TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day, kind)
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    used_by TEXT,
    used_at TEXT
  )`,
];

// SQLite has no ADD COLUMN IF NOT EXISTS, so a column that is already there is the expected failure.
const COLUMNS = [
  "ALTER TABLE users ADD COLUMN last_seen_at TEXT",
  // Access requests from people without a code: '' (none), 'requested', 'rejected'.
  "ALTER TABLE users ADD COLUMN request_status TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE users ADD COLUMN request_note TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE users ADD COLUMN requested_at TEXT",
];

async function addColumns(target: Client) {
  for (const sql of COLUMNS) {
    try {
      await target.execute(sql);
    } catch (error) {
      if (!/duplicate column/i.test(String(error))) throw error;
    }
  }
}

// Turso in production; a local file when developing without its env vars.
export async function db() {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL;
    if (!url && process.env.VERCEL) throw new Error("TURSO_DATABASE_URL이 설정되지 않았습니다.");
    if (url) {
      client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
    } else {
      const dir = path.join(process.cwd(), ".data");
      fs.mkdirSync(dir, { recursive: true });
      client = createClient({ url: "file:" + path.join(dir, "local.db") });
    }
  }
  ready ??= client.batch(SCHEMA, "write").then(() => addColumns(client!)).catch((error) => {
    ready = null;
    throw error;
  });
  await ready;
  return client;
}

// Days roll over at midnight Korea time.
export function koreaDay(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
