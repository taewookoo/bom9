import crypto from "node:crypto";
import { db } from "./db";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeCode(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatCode(value: string) {
  return value.length === 8 ? `${value.slice(0, 4)}-${value.slice(4)}` : value;
}

export async function inviteCode(create = false) {
  const client = await db();
  const row = (await client.execute({ sql: "SELECT value FROM settings WHERE key = 'invite_code'", args: [] })).rows[0];
  if (row?.value) return String(row.value);
  return create ? rotateInviteCode() : "";
}

export async function rotateInviteCode() {
  const bytes = crypto.randomBytes(8);
  const code = Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join("");
  await (await db()).execute({ sql: "INSERT INTO settings (key, value) VALUES ('invite_code', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", args: [code] });
  return code;
}
