import crypto from "node:crypto";
import { db } from "./db";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type Invite = { code: string; label: string; createdAt: string; usedBy: string | null; usedEmail: string | null; usedAt: string | null };

export function normalizeCode(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatCode(value: string) {
  return value.length === 8 ? `${value.slice(0, 4)}-${value.slice(4)}` : value;
}

function randomCode() {
  return Array.from(crypto.randomBytes(8), (byte) => ALPHABET[byte % ALPHABET.length]).join("");
}

export async function issueInvite(label: string) {
  const client = await db();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomCode();
    const result = await client.execute({
      sql: "INSERT INTO invites (code, label, created_at) VALUES (?, ?, ?) ON CONFLICT (code) DO NOTHING",
      args: [code, label.trim().slice(0, 40), new Date().toISOString()],
    });
    if (result.rowsAffected === 1) return code;
  }
  throw new Error("코드를 만들지 못했어요. 다시 시도해 주세요.");
}

export async function listInvites(): Promise<Invite[]> {
  const result = await (await db()).execute({
    sql: `SELECT i.code, i.label, i.created_at, i.used_by, i.used_at, u.email
          FROM invites i LEFT JOIN users u ON u.id = i.used_by
          ORDER BY i.created_at DESC LIMIT 100`,
    args: [],
  });
  return result.rows.map((row) => ({
    code: formatCode(String(row.code)),
    label: String(row.label || ""),
    createdAt: String(row.created_at),
    usedBy: row.used_by ? String(row.used_by) : null,
    usedEmail: row.email ? String(row.email) : null,
    usedAt: row.used_at ? String(row.used_at) : null,
  }));
}

export async function cancelInvite(code: string) {
  await (await db()).execute({ sql: "DELETE FROM invites WHERE code = ? AND used_by IS NULL", args: [normalizeCode(code)] });
}

// The conditional update is the one-time guarantee: two people racing on one code cannot both win.
export async function redeemInvite(code: string, userId: string) {
  const given = normalizeCode(code);
  if (given.length !== 8) return false;
  const client = await db();
  const result = await client.execute({
    sql: "UPDATE invites SET used_by = ?, used_at = ? WHERE code = ? AND used_by IS NULL",
    args: [userId, new Date().toISOString(), given],
  });
  if (result.rowsAffected !== 1) return false;
  await client.execute({ sql: "UPDATE users SET approved = 1 WHERE id = ?", args: [userId] });
  return true;
}
