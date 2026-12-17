import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/server/guard";
import { getDataSource, notionFetch, inSources, ownedPage, pageFields, sourceKeys, pageStatus, readNotes, statusProperties, typeProperty, writeNotes, type NotionPage } from "../../../lib/notion-server";
import type { TodoStatus } from "../../../lib/todos";

export const runtime = "nodejs";

const STATUSES: TodoStatus[] = ["미실시", "시작 전", "진행 중", "완료"];
const PAGE_ID = /^[0-9a-f-]{32,36}$/i;

type Body =
  | { action: "create"; title: string; status: TodoStatus; dueDate?: string; notes?: string }
  | { action: "update"; pageId: string; title?: string; status?: TodoStatus; dueDate?: string; notes?: string }
  | { action: "remove"; pageId: string }
  | { action: "pull"; pageIds: string[] };

function text(value: string) {
  return [{ type: "text", text: { content: value.slice(0, 1900) } }];
}

function asDate(value?: string) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

export async function POST(request: Request) {
  const owner = await requireUser(request, "owner");
  if (owner instanceof NextResponse) return owner;
  const sourceId = process.env.NOTION_ACTIONS_DATA_SOURCE_ID;
  if (!process.env.NOTION_API_KEY || !sourceId) {
    return NextResponse.json({ error: "Notion 할 일 데이터베이스가 설정되지 않았습니다." }, { status: 503 });
  }
  const body = await request.json().catch(() => null) as Body | null;
  if (!body?.action) return NextResponse.json({ error: "요청이 올바르지 않습니다." }, { status: 400 });

  try {
    const source = await getDataSource(sourceId);
    const titleProperty = typeProperty(source, "title");
    const dateProperty = typeProperty(source, "date");
    const keys = sourceKeys(sourceId, source);

    if (body.action === "create" || body.action === "update") {
      if (body.status && !STATUSES.includes(body.status)) return NextResponse.json({ error: "알 수 없는 진행 상태입니다." }, { status: 400 });
      const properties: Record<string, unknown> = {};
      if (titleProperty && body.title !== undefined && body.title.trim()) properties[titleProperty.id] = { title: text(body.title.trim()) };
      if (dateProperty && body.dueDate !== undefined) properties[dateProperty.id] = { date: asDate(body.dueDate) ? { start: asDate(body.dueDate) } : null };
      if (body.status) Object.assign(properties, statusProperties(source, body.status));
      if (body.action === "create") {
        const page = await notionFetch("/pages", {
          method: "POST",
          body: JSON.stringify({ parent: { type: "data_source_id", data_source_id: sourceId }, properties }),
        }) as NotionPage;
        if (body.notes?.trim()) await writeNotes(page.id, body.notes);
        return NextResponse.json({ pageId: page.id, url: page.url });
      }
      if (!PAGE_ID.test(body.pageId) || !await ownedPage(body.pageId, keys)) return NextResponse.json({ error: "Pivot 할 일 페이지가 아닙니다." }, { status: 400 });
      if (Object.keys(properties).length) await notionFetch(`/pages/${body.pageId}`, { method: "PATCH", body: JSON.stringify({ properties }) });
      if (typeof body.notes === "string") await writeNotes(body.pageId, body.notes);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "remove") {
      if (!PAGE_ID.test(body.pageId) || !await ownedPage(body.pageId, keys)) return NextResponse.json({ error: "Pivot 할 일 페이지가 아닙니다." }, { status: 400 });
      await notionFetch(`/pages/${body.pageId}`, { method: "PATCH", body: JSON.stringify({ in_trash: true }) });
      return NextResponse.json({ ok: true });
    }

    const ids = (body.pageIds || []).filter((id) => typeof id === "string" && PAGE_ID.test(id)).slice(0, 60);
    const pages = await Promise.all(ids.map((id) => (notionFetch(`/pages/${id}`) as Promise<NotionPage>).then((page) => inSources(page, keys) ? page : null).catch(() => null)));
    // Block reads go a few at a time to stay under Notion's ~3 requests/second.
    const notes: (string | undefined)[] = [];
    for (let start = 0; start < ids.length; start += 4) {
      notes.push(...await Promise.all(ids.slice(start, start + 4).map((id, offset) => {
        const page = pages[start + offset];
        return page && !page.in_trash && !page.archived ? readNotes(id).catch(() => undefined) : Promise.resolve(undefined);
      })));
    }
    const items: Record<string, { status?: TodoStatus; title: string; dueDate: string; notes?: string; url?: string; removed: boolean }> = {};
    pages.forEach((page, index) => {
      if (!page) return;
      items[ids[index]] = { status: pageStatus(source, page), ...pageFields(page), notes: notes[index], url: page.url, removed: Boolean(page.in_trash || page.archived) };
    });
    return NextResponse.json({ items });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Notion 요청에 실패했습니다." }, { status: 502 });
  }
}
