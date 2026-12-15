export type TodoStatus = "미실시" | "시작 전" | "진행 중" | "완료";

export const TODO_STATUS_GROUPS: { label: string; statuses: TodoStatus[] }[] = [
  { label: "할 일", statuses: ["미실시", "시작 전"] },
  { label: "진행 중", statuses: ["진행 중"] },
  { label: "완료", statuses: ["완료"] },
];

export const TODO_GROUP_OF: Record<TodoStatus, "todo" | "doing" | "done"> = {
  "미실시": "todo",
  "시작 전": "todo",
  "진행 중": "doing",
  "완료": "done",
};

const STATUS_ORDER: Record<TodoStatus, number> = { "진행 중": 0, "미실시": 1, "시작 전": 2, "완료": 3 };

export type Todo = {
  id: string;
  title: string;
  status: TodoStatus;
  owner: string;
  dueDate: string;
  notes: string;
  createdAt: string;
  meetingId?: string;
  sourceTask?: string;
  notionPageId?: string;
  notionUrl?: string;
};

type LinkableMeeting = {
  id: string;
  actionItems: { task: string; owner: string; dueDate: string }[];
  actionPageIds?: (string | null)[];
  actionPageUrls?: (string | null)[];
};

export function newTodo(fields: Partial<Todo> & { title: string }): Todo {
  return { id: crypto.randomUUID(), status: "시작 전", owner: "", dueDate: "", notes: "", createdAt: new Date().toISOString(), ...fields };
}

// A meeting's action items become to-dos. Re-analysis keeps the to-dos whose task
// text survived (with their status) and drops untouched ones that disappeared.
export function linkMeetingTodos(todos: Todo[], meeting: LinkableMeeting) {
  const existing = todos.filter((todo) => todo.meetingId === meeting.id);
  const kept = new Set<string>();
  const linked = meeting.actionItems.map((item, index) => {
    const match = existing.find((todo) => todo.sourceTask === item.task && !kept.has(todo.id));
    const notionPageId = meeting.actionPageIds?.[index] || undefined;
    const notionUrl = meeting.actionPageUrls?.[index] || undefined;
    if (match) {
      kept.add(match.id);
      return { ...match, owner: match.owner || item.owner, dueDate: match.dueDate || item.dueDate, notionPageId: notionPageId || match.notionPageId, notionUrl: notionUrl || match.notionUrl };
    }
    return newTodo({ title: item.task, owner: item.owner, dueDate: item.dueDate, meetingId: meeting.id, sourceTask: item.task, notionPageId, notionUrl });
  });
  const others = todos.filter((todo) => todo.meetingId !== meeting.id || (!kept.has(todo.id) && todo.status !== "시작 전"));
  return [...linked, ...others];
}

export function sortTodos(todos: Todo[]) {
  return [...todos].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
    || (a.dueDate || "9999").localeCompare(b.dueDate || "9999")
    || b.createdAt.localeCompare(a.createdAt));
}

export function todoFor(todos: Todo[], meetingId: string, task: string) {
  return todos.find((todo) => todo.meetingId === meetingId && todo.sourceTask === task);
}
