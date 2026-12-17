import { NextResponse } from "next/server";
import { db, koreaDay } from "../../../lib/server/db";
import { requireUser } from "../../../lib/server/guard";
import { cancelInvite, formatCode, issueInvite, listInvites } from "../../../lib/server/invite";
import { ownerEmail } from "../../../lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function overview(issued?: string) {
  const client = await db();
  const members = await client.execute({
    sql: `SELECT u.id, u.email, u.name, u.approved, u.created_at, COALESCE(g.count, 0) AS used
          FROM users u LEFT JOIN usage g ON g.user_id = u.id AND g.day = ? AND g.kind = 'analyze'
          WHERE u.email != ? ORDER BY u.created_at DESC`,
    args: [koreaDay(), ownerEmail()],
  });
  return {
    issued: issued ? formatCode(issued) : undefined,
    invites: await listInvites(),
    members: members.rows.map((row) => ({ id: String(row.id), email: String(row.email), name: String(row.name), approved: Number(row.approved) === 1, usedToday: Number(row.used) })),
  };
}

export async function GET(request: Request) {
  const user = await requireUser(request, "owner");
  if (user instanceof NextResponse) return user;
  return NextResponse.json(await overview());
}

export async function POST(request: Request) {
  const user = await requireUser(request, "owner");
  if (user instanceof NextResponse) return user;
  const body = await request.json().catch(() => null) as { action?: string; userId?: string; code?: string; label?: string } | null;
  if (body?.action === "issue") return NextResponse.json(await overview(await issueInvite(String(body.label || ""))));
  if (body?.action === "cancel" && body.code) await cancelInvite(body.code);
  else if ((body?.action === "revoke" || body?.action === "approve") && body.userId) {
    await (await db()).execute({ sql: "UPDATE users SET approved = ? WHERE id = ?", args: [body.action === "approve" ? 1 : 0, body.userId] });
  } else return NextResponse.json({ error: "요청이 올바르지 않아요." }, { status: 400 });
  return NextResponse.json(await overview());
}
