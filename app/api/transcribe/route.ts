import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/server/guard";

export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg"]);

export async function POST(request: Request) {
  const owner = await requireUser(request, "owner");
  if (owner instanceof NextResponse) return owner;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "서버에 OPENAI_API_KEY가 설정되지 않았습니다." }, { status: 503 });

  const form = await request.formData();
  const audio = form.get("audio");
  if (!(audio instanceof File)) return NextResponse.json({ error: "음성 파일을 찾을 수 없습니다." }, { status: 400 });
  if (audio.size === 0 || audio.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "음성 파일은 25MB 이하만 업로드할 수 있습니다." }, { status: 400 });
  const audioType = audio.type.split(";", 1)[0].toLowerCase();
  if (audioType && !ACCEPTED_TYPES.has(audioType)) return NextResponse.json({ error: "지원하지 않는 음성 형식입니다." }, { status: 400 });

  const payload = new FormData();
  payload.append("file", audio, audio.name || "meeting.webm");
  payload.append("model", "gpt-transcribe");
  payload.append("language", "ko");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: payload,
  });
  const body = await response.json().catch(() => null) as { text?: string; error?: { message?: string } } | null;
  if (!response.ok || !body?.text) {
    return NextResponse.json({ error: body?.error?.message || "음성을 전사하지 못했습니다." }, { status: response.status || 502 });
  }
  return NextResponse.json({ text: body.text });
}
