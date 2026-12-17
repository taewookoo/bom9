import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/server/guard";
import { getDataSource, notionFetch, inSources, pageFields, sourceKeys, typeProperty, type NotionPage } from "../../../lib/notion-server";

export const runtime = "nodejs";

const PAGE_ID = /^[0-9a-f-]{32,36}$/i;
const LIMIT = 30;

type Item = { pageId: string; title?: string };
type Result = { title: string; url?: string; removed: boolean };

// Keeps meeting-page titles in step with the app. An item with a title is pushed to
// Notion when it differs; one without is only read, so the app can pick up a rename
// made in Notion.
export async function POST(request: Request) {
  const owner = await requireUser(request, "owner");
  if (owner instanceof NextResponse) return owner;
  const sourceId = process.env.NOTION_MEETINGS_DATA_SOURCE_ID;
  if (!process.env.NOTION_API_KEY || !sourceId) {
    return NextResponse.json({ error: "Notion 연동 환경변수가 설정되지 않았습니다." }, { status: 503 });
  }
  const body = await request.json().catch(() => null) as { items?: Item[] } | null;
  const items = (body?.items || [])
    .filter((item) => item && typeof item.pageId === "string" && PAGE_ID.test(item.pageId))
    .slice(0, LIMIT);

  try {
    const source = await getDataSource(sourceId);
    const titleProperty = typeProperty(source, "title");
    const keys = sourceKeys(sourceId, source);
    const pages: Record<string, Result> = {};
    // Three at a time keeps a full batch under Notion's ~3 requests/second.
    for (let start = 0; start < items.length; start += 3) {
      await Promise.all(items.slice(start, start + 3).map(async ({ pageId, title }) => {
        const page = await (notionFetch(`/pages/${pageId}`) as Promise<NotionPage>).catch(() => null);
        if (!inSources(page, keys) || !page) return;
        const removed = Boolean(page.in_trash || page.archived);
        let current = pageFields(page).title;
        const wanted = typeof title === "string" ? title.trim().slice(0, 1900) : "";
        if (!removed && titleProperty && wanted && wanted !== current) {
          await notionFetch(`/pages/${pageId}`, {
            method: "PATCH",
            body: JSON.stringify({ properties: { [titleProperty.id]: { title: [{ type: "text", text: { content: wanted } }] } } }),
          });
          current = wanted;
        }
        pages[pageId] = { title: current, url: page.url, removed };
      }));
    }
    return NextResponse.json({ pages });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Notion 요청에 실패했습니다." }, { status: 502 });
  }
}
