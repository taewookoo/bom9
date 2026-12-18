import { NextResponse } from "next/server";
import { db, koreaDay } from "../../../lib/server/db";
import { DAILY_LIMITS, requireUser } from "../../../lib/server/guard";
import { cancelInvite, formatCode, issueInvite, listInvites } from "../../../lib/server/invite";
import { ownerEmail } from "../../../lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const count = (kind: string, today = false) =>
  `(SELECT COALESCE(SUM(g.count), 0) FROM usage g WHERE g.user_id = u.id AND g.kind = '${kind}'${today ? " AND g.day = ?" : ""})`;

async function overview(issued?: string) {
  const client = await db();
  const today = koreaDay();
  const members = await client.execute({
    sql: `SELECT u.id, u.email, u.name, u.picture, u.approved, u.created_at, u.last_seen_at, u.request_status, u.request_note, u.requested_at,
            (SELECT COUNT(*) FROM records r WHERE r.user_id = u.id AND r.kind = 'meetings') AS meetings,
            (SELECT COUNT(*) FROM records r WHERE r.user_id = u.id AND r.kind = 'todos') AS todos,
            ${count("analyze")} AS analyze_total, ${count("analyze", true)} AS analyze_today,
            ${count("ask")} AS ask_total, ${count("ask", true)} AS ask_today,
            (SELECT COUNT(*) FROM usage g WHERE g.user_id = u.id AND g.kind = 'visit') AS visit_days
          FROM users u ORDER BY (LOWER(u.email) = ?) DESC, u.created_at DESC`,
    args: [today, today, ownerEmail()],
  });
  return {
    issued: issued ? formatCode(issued) : undefined,
    today,
    limits: DAILY_LIMITS,
    invites: await listInvites(),
    members: members.rows.map((row) => ({
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      picture: String(row.picture || ""),
      owner: String(row.email).toLowerCase() === ownerEmail(),
      approved: Number(row.approved) === 1 || String(row.email).toLowerCase() === ownerEmail(),
      joinedAt: String(row.created_at),
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
      meetings: Number(row.meetings),
      todos: Number(row.todos),
      analyzeToday: Number(row.analyze_today),
      analyzeTotal: Number(row.analyze_total),
      askToday: Number(row.ask_today),
      askTotal: Number(row.ask_total),
      visitDays: Number(row.visit_days),
      requestStatus: String(row.request_status || ""),
      requestNote: String(row.request_note || ""),
      requestedAt: row.requested_at ? String(row.requested_at) : null,
    })),
  };
}

export async function GET(request: Request) {
  const user = await requireUser(request, "owner");
  if (user instanceof NextResponse) return user;
  // The badge polls this; it must stay one cheap count.
  if (new URL(request.url).searchParams.has("summary")) {
    const row = (await (await db()).execute({ sql: "SELECT COUNT(*) AS n FROM users WHERE approved = 0 AND request_status = 'requested'", args: [] })).rows[0];
    return NextResponse.json({ pendingRequests: Number(row?.n || 0) });
  }
  return NextResponse.json(await overview());
}

export async function POST(request: Request) {
  const user = await requireUser(request, "owner");
  if (user instanceof NextResponse) return user;
  const body = await request.json().catch(() => null) as { action?: string; userId?: string; code?: string; label?: string } | null;
  if (body?.action === "issue") return NextResponse.json(await overview(await issueInvite(String(body.label || ""))));
  if (body?.action === "cancel" && body.code) await cancelInvite(body.code);
  else if (body?.action === "reject" && body.userId && body.userId !== user.id) {
    await (await db()).execute({ sql: "UPDATE users SET request_status = 'rejected' WHERE id = ? AND approved = 0", args: [body.userId] });
  }
  else if ((body?.action === "revoke" || body?.action === "approve") && body.userId && body.userId !== user.id) {
    await (await db()).execute({ sql: "UPDATE users SET approved = ?, request_status = '' WHERE id = ?", args: [body.action === "approve" ? 1 : 0, body.userId] });
  } else return NextResponse.json({ error: "요청이 올바르지 않아요." }, { status: 400 });
  return NextResponse.json(await overview());
}
