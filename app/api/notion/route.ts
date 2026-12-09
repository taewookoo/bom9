import { NextResponse } from "next/server";

export const runtime = "nodejs";

type ActionItem = { task: string; owner: string; dueDate: string };
type MeetingPayload = {
  id: string;
  title: string;
  meetingDate: string;
  meetingTime?: string;
  summary: string;
  decisions: string[];
  actionItems: ActionItem[];
  discussionPoints: string[];
  transcript: string;
};
type NotionProperty = { id: string; type: string };
type DataSource = { properties: Record<string, NotionProperty> };

const NOTION_VERSION = "2026-12-01";

function asDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function meetingDateTime(date: string, time?: string) {
  if (!/^\d{2}:\d{2}$/.test(time || "")) return asDate(date);
  return `${asDate(date)}T${time}:00+09:00`;
}

function trim(value: string, max = 1900) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function richText(content: string) {
  return [{ type: "text", text: { content: trim(content) } }];
}

function paragraph(content: string) {
  return { object: "block", type: "paragraph", paragraph: { rich_text: richText(content) } };
}

function heading(content: string) {
  return { object: "block", type: "heading_2", heading_2: { rich_text: richText(content) } };
}

function bullets(items: string[]) {
  return items.length
    ? items.map((item) => ({ object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: richText(item) } }))
    : [paragraph("없음")];
}

function actionItems(items: ActionItem[]) {
  return items.length
    ? items.map((item) => ({
      object: "block",
      type: "to_do",
      to_do: {
        rich_text: richText(`${item.task}${item.owner ? ` · 담당: ${item.owner}` : ""}${item.dueDate ? ` · 기한: ${item.dueDate}` : ""}`),
        checked: false,
      },
    }))
    : [{
      object: "block",
      type: "to_do",
      to_do: { rich_text: richText("등록된 할 일이 없습니다."), checked: false },
    }];
}

function meetingSchedule(date: string, time?: string) {
  const formattedDate = asDate(date);
  return formattedDate ? `${formattedDate}${time ? ` · ${time}` : ""}` : "미정";
}

function textBlocks(content: string) {
  const chunks = content.match(/.{1,1800}(?:\s|$)/gs) || [content];
  return chunks.map((chunk) => paragraph(chunk.trim())).filter((block) => block.paragraph.rich_text[0]?.text.content);
}

function typeProperty(source: DataSource, type: string) {
  return Object.values(source.properties).find((property) => property.type === type);
}

async function notionFetch(path: string, init?: RequestInit) {
  const response = await fetch(`https://api.notion.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.NOTION_API_KEY}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const body = await response.json().catch(() => null) as { message?: string } | null;
  if (!response.ok) throw new Error(body?.message || "Notion API 요청에 실패했습니다.");
  return body;
}

async function getDataSource(id: string) {
  return notionFetch(`/data_sources/${id}`) as Promise<DataSource>;
}

function pageProperties(source: DataSource, title: string, date: string) {
  const titleProperty = typeProperty(source, "title");
  if (!titleProperty) throw new Error("Notion 데이터 소스에 제목 속성이 없습니다.");
  const properties: Record<string, unknown> = {
    [titleProperty.id]: { title: richText(title) },
  };
  const dateProperty = typeProperty(source, "date");
  if (dateProperty && date) properties[dateProperty.id] = { date: { start: date } };
  return properties;
}

async function createPage(dataSourceId: string, properties: Record<string, unknown>, children: unknown[]) {
  return notionFetch("/pages", {
    method: "POST",
    body: JSON.stringify({ parent: { type: "data_source_id", data_source_id: dataSourceId }, properties, children }),
  }) as Promise<{ url?: string }>;
}

export async function POST(request: Request) {
  const apiKey = process.env.NOTION_API_KEY;
  const meetingsSourceId = process.env.NOTION_MEETINGS_DATA_SOURCE_ID;
  const actionsSourceId = process.env.NOTION_ACTIONS_DATA_SOURCE_ID;
  if (!apiKey || !meetingsSourceId) {
    return NextResponse.json({ error: "Notion 연동 환경변수가 설정되지 않았습니다." }, { status: 503 });
  }

  const meeting = await request.json().catch(() => null) as MeetingPayload | null;
  if (!meeting?.title || !meeting.summary || !Array.isArray(meeting.actionItems) || !Array.isArray(meeting.decisions)) {
    return NextResponse.json({ error: "회의록 데이터가 올바르지 않습니다." }, { status: 400 });
  }

  try {
    const meetingSource = await getDataSource(meetingsSourceId);
    const meetingPage = await createPage(meetingsSourceId, pageProperties(meetingSource, meeting.title, meetingDateTime(meeting.meetingDate, meeting.meetingTime)), [
      heading("일시"),
      paragraph(meetingSchedule(meeting.meetingDate, meeting.meetingTime)),
      heading("1. 배경"),
      paragraph(meeting.summary),
      heading("2. 요청 업무 및 주요 논의"),
      ...bullets(meeting.discussionPoints),
      heading("3. 일정"),
      paragraph(meetingSchedule(meeting.meetingDate, meeting.meetingTime)),
      heading("결정 사항"),
      ...bullets(meeting.decisions),
      heading("Action Items"),
      ...actionItems(meeting.actionItems),
      heading("확인 필요"),
      paragraph("음성 인식 결과가 불명확한 부분은 아래 회의 원문을 확인해 보완해 주세요."),
      heading("회의 원문"),
      ...textBlocks(meeting.transcript),
      paragraph(`bom9 기록 ID: ${meeting.id}`),
    ]);

    if (meeting.actionItems.length) {
      if (!actionsSourceId) throw new Error("Notion 할 일 데이터 소스가 설정되지 않았습니다.");
      const actionSource = await getDataSource(actionsSourceId);
      await Promise.all(meeting.actionItems.map((item) => createPage(
        actionsSourceId,
        pageProperties(actionSource, item.task, asDate(item.dueDate)),
        [
          heading("담당자"),
          paragraph(item.owner || "미정"),
          heading("연결된 회의"),
          paragraph(meeting.title),
          paragraph(meetingPage.url || ""),
          paragraph(`bom9 기록 ID: ${meeting.id}`),
        ],
      )));
    }

    return NextResponse.json({ meetingUrl: meetingPage.url, actionCount: meeting.actionItems.length });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Notion 기록에 실패했습니다." }, { status: 502 });
  }
}
