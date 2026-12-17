import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/server/guard";

export const runtime = "nodejs";

type Minutes = {
  title: string;
  summary: string;
  decisions: string[];
  actionItems: { task: string; owner: string; dueDate: string }[];
  discussionPoints: string[];
};

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "decisions", "actionItems", "discussionPoints"],
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    decisions: { type: "array", items: { type: "string" } },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["task", "owner", "dueDate"],
        properties: { task: { type: "string" }, owner: { type: "string" }, dueDate: { type: "string" } },
      },
    },
    discussionPoints: { type: "array", items: { type: "string" } },
  },
};

export async function POST(request: Request) {
  const owner = await requireUser(request, "owner");
  if (owner instanceof NextResponse) return owner;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "서버에 OPENAI_API_KEY가 설정되지 않았습니다." }, { status: 503 });

  const input = await request.json().catch(() => null) as { title?: unknown; transcript?: unknown } | null;
  const transcript = typeof input?.transcript === "string" ? input.transcript.trim() : "";
  const title = typeof input?.title === "string" ? input.title.trim() : "";
  if (!transcript) return NextResponse.json({ error: "회의 원문이 비어 있습니다." }, { status: 400 });
  if (transcript.length > 100_000) return NextResponse.json({ error: "회의 원문이 너무 깁니다." }, { status: 413 });

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_SUMMARY_MODEL || "gpt-4.1-mini",
      instructions: "You create faithful Korean meeting minutes. Do not invent decisions, owners, dates, or facts. Use an empty string when an owner or due date is not stated. For a stated due date, use YYYY-MM-DD only when the exact calendar date is clear; otherwise use an empty string. Keep the summary concise. Return Korean unless the source strongly requires another language.",
      input: `Meeting title: ${title || "not provided"}\n\nTranscript:\n${transcript}`,
      text: { format: { type: "json_schema", name: "meeting_minutes", strict: true, schema } },
    }),
  });
  const body = await response.json().catch(() => null) as { output_text?: string; error?: { message?: string } } | null;
  if (!response.ok || !body?.output_text) {
    return NextResponse.json({ error: body?.error?.message || "회의록을 생성하지 못했습니다." }, { status: response.status || 502 });
  }
  try {
    return NextResponse.json(JSON.parse(body.output_text) as Minutes);
  } catch {
    return NextResponse.json({ error: "회의록 형식을 읽지 못했습니다." }, { status: 502 });
  }
}
