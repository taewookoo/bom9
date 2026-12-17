import { NextResponse } from "next/server";
import { db } from "../../../lib/server/db";
import { requireUser } from "../../../lib/server/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = ["meetings", "todos"] as const;
type Kind = (typeof KINDS)[number];
type Change = { upsert?: { id?: unknown }[]; remove?: unknown[] };
const MAX_RECORD = 900_000;

export async function GET(request: Request) {
  const user = await requireUser(request);
  if (user instanceof NextResponse) return user;
  const rows = (await (await db()).execute({ sql: "SELECT kind, data FROM records WHERE user_id = ? ORDER BY updated_at DESC", args: [user.id] })).rows;
  const out: Record<Kind, unknown[]> = { meetings: [], todos: [] };
  for (const row of rows) {
    const kind = String(row.kind) as Kind;
    if (!KINDS.includes(kind)) continue;
    try {
      out[kind].push(JSON.parse(String(row.data)));
    } catch {
      // A corrupt row is skipped rather than failing the whole load.
    }
  }
  return NextResponse.json(out);
}

// Applies one device's changes: whole records to upsert by id, and ids to remove.
export async function POST(request: Request) {
  const user = await requireUser(request);
  if (user instanceof NextResponse) return user;
  const body = await request.json().catch(() => null) as Partial<Record<Kind, Change>> | null;
  if (!body) return NextResponse.json({ error: "요청이 올바르지 않아요." }, { status: 400 });
  const now = Date.now();
  const statements: { sql: string; args: (string | number)[] }[] = [];
  for (const kind of KINDS) {
    for (const record of (body[kind]?.upsert || []).slice(0, 500)) {
      const id = typeof record?.id === "string" ? record.id : "";
      const data = JSON.stringify(record);
      if (!id || id.length > 100 || data.length > MAX_RECORD) continue;
      statements.push({
        sql: "INSERT INTO records (user_id, kind, id, data, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, kind, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        args: [user.id, kind, id, data, now],
      });
    }
    for (const id of (body[kind]?.remove || []).slice(0, 500)) {
      if (typeof id === "string") statements.push({ sql: "DELETE FROM records WHERE user_id = ? AND kind = ? AND id = ?", args: [user.id, kind, id] });
    }
  }
  if (statements.length) await (await db()).batch(statements, "write");
  return NextResponse.json({ ok: true, saved: statements.length });
}
