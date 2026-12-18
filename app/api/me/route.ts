import { NextResponse } from "next/server";
import { DAILY_LIMITS, recordVisit, usageToday } from "../../../lib/server/guard";
import { db } from "../../../lib/server/db";
import { currentUser } from "../../../lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await currentUser(request);
    if (!user) return NextResponse.json({ user: null });
    if (user.approved) await recordVisit(user.id).catch(() => undefined);
    const used = user.approved && !user.owner ? await usageToday(user.id, "analyze") : 0;
    const client = await db();
    const asked = user.approved ? null : (await client.execute({ sql: "SELECT request_status, request_note FROM users WHERE id = ?", args: [user.id] })).rows[0];
    const pendingRequests = user.owner ? Number((await client.execute({ sql: "SELECT COUNT(*) AS n FROM users WHERE approved = 0 AND request_status = 'requested'", args: [] })).rows[0]?.n || 0) : 0;
    return NextResponse.json({
      requestStatus: asked ? String(asked.request_status || "") : undefined,
      requestNote: asked ? String(asked.request_note || "") : undefined,
      pendingRequests,
      user: { id: user.id, email: user.email, name: user.name, picture: user.picture, approved: user.approved, owner: user.owner },
      analyzeLeft: user.owner ? null : Math.max(0, DAILY_LIMITS.analyze - used),
      analyzeLimit: DAILY_LIMITS.analyze,
    });
  } catch (error) {
    return NextResponse.json({ user: null, error: error instanceof Error ? error.message : "로그인 정보를 읽지 못했어요." }, { status: 503 });
  }
}
