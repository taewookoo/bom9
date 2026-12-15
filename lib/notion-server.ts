import { TODO_GROUP_OF, type TodoStatus } from "./todos";

export const NOTION_VERSION = "2026-12-01";

type StatusOption = { id: string; name: string };
type StatusGroup = { name: string; option_ids: string[] };
export type NotionProperty = { id: string; type: string; status?: { options?: StatusOption[]; groups?: StatusGroup[] } };
export type DataSource = { id?: string; parent?: unknown; properties: Record<string, NotionProperty> };

export async function notionFetch(path: string, init?: RequestInit) {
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

export async function getDataSource(id: string) {
  return notionFetch(`/data_sources/${id}`) as Promise<DataSource>;
}

export function typeProperty(source: DataSource, type: string) {
  return Object.values(source.properties).find((property) => property.type === type);
}

// Notion status groups are named by the workspace ("To-do", "할 일", ...), so a
// bom9 status maps to an option of the same name first, then to its group.
function groupKind(name: string) {
  const value = name.toLowerCase();
  if (/complete|done|완료/.test(value)) return "done";
  if (/progress|진행/.test(value)) return "doing";
  return "todo";
}

export function statusProperties(source: DataSource, status: TodoStatus): Record<string, unknown> {
  const property = typeProperty(source, "status");
  const options = property?.status?.options || [];
  if (!property || !options.length) return {};
  const exact = options.find((option) => option.name === status);
  if (exact) return { [property.id]: { status: { name: exact.name } } };
  const wanted = TODO_GROUP_OF[status];
  const group = (property.status?.groups || []).find((item) => groupKind(item.name) === wanted);
  const option = options.find((item) => group?.option_ids.includes(item.id));
  return option ? { [property.id]: { status: { name: option.name } } } : {};
}

type PageProperty = { type: string; status?: { id?: string; name?: string } | null; date?: { start?: string } | null; title?: { plain_text?: string }[] };
export type NotionPage = { id: string; url?: string; in_trash?: boolean; archived?: boolean; parent?: unknown; properties?: Record<string, PageProperty> };

function bare(value: string) {
  return value.replace(/-/g, "").toLowerCase();
}

// The API routes are public, so a page id from the browser is only acted on when the
// page sits in one of bom9's own databases. The parent object's shape has changed
// across Notion API versions, so the check looks for the data source id anywhere in it.
// A page's parent may name the data source or the database that holds it, so both count.
export function sourceKeys(sourceId: string, source?: DataSource | null) {
  const found = JSON.stringify(source?.parent || {}).match(/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/gi) || [];
  return [sourceId, ...found];
}

export function inSources(page: NotionPage | null | undefined, sourceIds: (string | undefined)[]) {
  if (!page?.parent) return false;
  const parent = bare(JSON.stringify(page.parent));
  return sourceIds.some((id) => Boolean(id) && parent.includes(bare(id!)));
}

export async function ownedPage(pageId: string, sourceIds: (string | undefined)[]) {
  const page = await (notionFetch(`/pages/${pageId}`) as Promise<NotionPage>).catch(() => null);
  return inSources(page, sourceIds) ? page : null;
}

export function pageStatus(source: DataSource, page: NotionPage): TodoStatus | undefined {
  const value = Object.values(page.properties || {}).find((property) => property.type === "status")?.status;
  if (!value?.name) return undefined;
  if (["미실시", "시작 전", "진행 중", "완료"].includes(value.name)) return value.name as TodoStatus;
  const property = typeProperty(source, "status");
  const group = (property?.status?.groups || []).find((item) => value.id && item.option_ids.includes(value.id));
  const kind = groupKind(group?.name || value.name);
  return kind === "done" ? "완료" : kind === "doing" ? "진행 중" : "시작 전";
}

export function pageFields(page: NotionPage) {
  const properties = Object.values(page.properties || {});
  return {
    title: properties.find((property) => property.type === "title")?.title?.map((part) => part.plain_text || "").join("") || "",
    dueDate: properties.find((property) => property.type === "date")?.date?.start?.slice(0, 10) || "",
  };
}

type RichText = { plain_text?: string };
type Block = { id: string; type: string; [key: string]: unknown };

const NOTES_HEADING = "메모";
const HEADINGS = ["heading_1", "heading_2", "heading_3"];

function blockText(block: Block) {
  const value = block[block.type] as { rich_text?: RichText[] } | undefined;
  return (value?.rich_text || []).map((part) => part.plain_text || "").join("");
}

async function pageBlocks(pageId: string) {
  const blocks: Block[] = [];
  let cursor: string | undefined;
  do {
    const page = await notionFetch(`/blocks/${pageId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`) as { results?: Block[]; has_more?: boolean; next_cursor?: string | null };
    blocks.push(...(page.results || []));
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor && blocks.length < 1000);
  return blocks;
}

// The memo is the run of plain paragraphs at the top of the page. Pages made from
// meeting analysis begin with a 담당자 heading, so their sections are never read
// as memo; a non-paragraph block (image, to-do, heading) ends the memo.
function leadingParagraphs(blocks: Block[]) {
  const end = blocks.findIndex((block) => block.type !== "paragraph");
  return blocks.slice(0, end < 0 ? blocks.length : end);
}

// Earlier versions kept the memo under its own "메모" heading.
function legacySection(blocks: Block[]) {
  const start = blocks.findIndex((block) => HEADINGS.includes(block.type) && blockText(block).trim() === NOTES_HEADING);
  if (start < 0) return [];
  let end = start + 1;
  while (end < blocks.length && !HEADINGS.includes(blocks[end].type)) end += 1;
  return blocks.slice(start, end);
}

function joinNotes(blocks: Block[]) {
  return blocks.map(blockText).join("\n").replace(/\n+$/, "");
}

export async function readNotes(pageId: string) {
  const blocks = await pageBlocks(pageId);
  const top = leadingParagraphs(blocks);
  if (top.length) return joinNotes(top);
  const legacy = legacySection(blocks);
  return legacy.length ? joinNotes(legacy.slice(1)) : undefined;
}

function noteParagraphs(notes: string) {
  const lines = notes.replace(/\r/g, "").replace(/\n+$/, "").split("\n");
  return lines.flatMap((line) => {
    const parts = line ? line.match(/[\s\S]{1,1900}/g) || [""] : [""];
    return parts.map((content) => ({ object: "block", type: "paragraph", paragraph: { rich_text: content ? [{ type: "text", text: { content } }] : [] } }));
  });
}

export async function writeNotes(pageId: string, notes: string) {
  const blocks = await pageBlocks(pageId);
  for (const block of [...leadingParagraphs(blocks), ...legacySection(blocks)]) await notionFetch(`/blocks/${block.id}`, { method: "DELETE" });
  if (!notes.trim()) return;
  const children = noteParagraphs(notes).slice(0, 400);
  const batches: unknown[][] = [];
  for (let start = 0; start < children.length; start += 100) batches.push(children.slice(start, start + 100));
  // Each batch goes to the start, so the last one is sent first to keep the order.
  for (const batch of batches.reverse()) {
    await notionFetch(`/blocks/${pageId}/children`, { method: "PATCH", body: JSON.stringify({ children: batch, position: { type: "start" } }) });
  }
}
