import { TODO_GROUP_OF, type TodoStatus } from "./todos";

export const NOTION_VERSION = "2026-12-01";

type StatusOption = { id: string; name: string };
type StatusGroup = { name: string; option_ids: string[] };
export type NotionProperty = { id: string; type: string; status?: { options?: StatusOption[]; groups?: StatusGroup[] } };
export type DataSource = { properties: Record<string, NotionProperty> };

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
export type NotionPage = { id: string; url?: string; in_trash?: boolean; archived?: boolean; properties?: Record<string, PageProperty> };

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
