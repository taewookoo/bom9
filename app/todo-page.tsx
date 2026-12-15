"use client";

import { useRef, useState } from "react";
import { TODO_GROUP_OF, TODO_STATUS_GROUPS, sortTodos, type Todo, type TodoStatus } from "../lib/todos";

type Filter = "all" | "todo" | "doing" | "done";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "todo", label: "할 일" },
  { key: "doing", label: "진행 중" },
  { key: "done", label: "완료" },
];

function statusClass(status: TodoStatus) {
  return { "미실시": "is-missed", "시작 전": "is-ready", "진행 중": "is-doing", "완료": "is-done" }[status];
}

function formatDue(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[1]}년 ${Number(match[2])}월 ${Number(match[3])}일` : "";
}

export function StatusPill({ status }: { status: TodoStatus }) {
  return <span className={`status-pill ${statusClass(status)}`}><i />{status}</span>;
}

function StatusMenu({ value, onPick, onClose }: { value: TodoStatus; onPick: (status: TodoStatus) => void; onClose: () => void }) {
  return <>
    <div className="menu-backdrop" onClick={onClose} />
    <div className="status-menu" role="menu">
      <div className="status-menu-current"><StatusPill status={value} /></div>
      {TODO_STATUS_GROUPS.map((group) => <div className="status-menu-group" key={group.label}>
        <span>{group.label}</span>
        {group.statuses.map((status) => <button type="button" role="menuitemradio" aria-checked={status === value} key={status} onClick={() => { onPick(status); onClose(); }}>
          <StatusPill status={status} />
        </button>)}
      </div>)}
    </div>
  </>;
}

type Props = {
  todos: Todo[];
  meetingTitles: Record<string, string>;
  syncing: boolean;
  onUpdate: (id: string, patch: Partial<Todo>, push?: boolean) => void;
  onCreate: () => string;
  onDelete: (id: string) => void;
  onOpenMeeting: (id: string) => void;
  focusId?: string;
};

export function TodoPage({ todos, meetingTitles, syncing, onUpdate, onCreate, onDelete, onOpenMeeting, focusId }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<{ id: string; place: "row" | "panel" } | null>(null);
  const [openId, setOpenId] = useState(focusId || "");
  const [titleDraft, setTitleDraft] = useState<{ id: string; value: string } | null>(null);
  const notesDirty = useRef("");

  const needle = query.trim().toLowerCase();
  const visible = sortTodos(todos).filter((todo) => (filter === "all" || TODO_GROUP_OF[todo.status] === filter)
    && (!needle || [todo.title, todo.owner, todo.notes, meetingTitles[todo.meetingId || ""]].some((value) => value?.toLowerCase().includes(needle))));
  const count = (key: Filter) => key === "all" ? todos.length : todos.filter((todo) => TODO_GROUP_OF[todo.status] === key).length;
  const open = todos.find((todo) => todo.id === openId);
  const title = open && titleDraft?.id === open.id ? titleDraft.value : open?.title || "";

  function commitTitle() {
    if (!open || !titleDraft || titleDraft.id !== open.id) return;
    const value = titleDraft.value.trim();
    if (value && value !== open.title) onUpdate(open.id, { title: value }, true);
    setTitleDraft(null);
  }

  function create() {
    const id = onCreate();
    setFilter("all");
    setQuery("");
    setOpenId(id);
    setTitleDraft({ id, value: "" });
  }

  return (
    <main className="todo-page">
      <div className="todo-head">
        <div className="section-title">
          <h1>To-do 리스트</h1>
          <span className="muted">{count("todo") + count("doing")}개 남음{syncing ? " · Notion과 맞추는 중" : ""}</span>
        </div>
        <div className="todo-tools">
          <label className="search">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <span className="sr-only">할 일 검색</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="할 일, 담당자, 회의 검색" />
          </label>
        </div>
      </div>

      <p className="todo-hint">회의록에서 Action Item, to-do 체크된 사항은 자동으로 to-do 리스트에 연계됩니다.</p>

      <div className="todo-filters" role="tablist" aria-label="진행 상태로 보기">
        {FILTERS.map((item) => <button type="button" role="tab" aria-selected={filter === item.key} className={filter === item.key ? "is-on" : ""} key={item.key} onClick={() => setFilter(item.key)}>
          {item.label}<span>{count(item.key)}</span>
        </button>)}
      </div>

      <div className="todo-table" role="table" aria-label="할 일 목록">
        <div className="todo-row is-head" role="row">
          <span role="columnheader">진행 상태</span>
          <span role="columnheader">할 일</span>
          <span role="columnheader">담당</span>
          <span role="columnheader">마감일</span>
          <span role="columnheader">연결된 회의</span>
        </div>
        {visible.map((todo) => <div className={`todo-row${todo.id === openId ? " is-open" : ""}`} role="row" key={todo.id}>
          <span role="cell" className="todo-status">
            <button type="button" onClick={() => setMenu({ id: todo.id, place: "row" })} aria-label={`진행 상태: ${todo.status}`}><StatusPill status={todo.status} /></button>
            {menu?.id === todo.id && menu.place === "row" && <StatusMenu value={todo.status} onPick={(status) => onUpdate(todo.id, { status }, true)} onClose={() => setMenu(null)} />}
          </span>
          <span role="cell" className="todo-title">
            <button type="button" onClick={() => { setOpenId(todo.id); setTitleDraft(null); }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>
              <span className={todo.status === "완료" ? "is-done" : ""}>{todo.title || "제목 없음"}</span>
            </button>
          </span>
          <span role="cell" className="todo-owner">{todo.owner || <em>—</em>}</span>
          <span role="cell" className="todo-due">{formatDue(todo.dueDate) || <em>—</em>}</span>
          <span role="cell" className="todo-meeting">{todo.meetingId && meetingTitles[todo.meetingId] ? <button type="button" onClick={() => onOpenMeeting(todo.meetingId!)}>{meetingTitles[todo.meetingId]}</button> : <em>직접 추가</em>}</span>
        </div>)}
        {visible.length === 0 && <div className="todo-empty">
          {todos.length === 0 ? "아직 할 일이 없어요. 회의를 녹음하면 액션 아이템이 여기에 자동으로 들어와요." : "조건에 맞는 할 일이 없어요."}
        </div>}
      </div>

      <div className="todo-add">
        <button type="button" className="todo-new" onClick={create}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>새로 만들기
        </button>
      </div>

      {open && <aside className="sheet todo-sheet" aria-label="할 일 상세">
        <div className="sheet-head">
          <span className="muted">할 일</span>
          <div className="sheet-actions">
            {open.notionUrl && <a className="text-button" href={open.notionUrl} target="_blank" rel="noreferrer">Notion 열기</a>}
            <button type="button" className="icon-button" onClick={() => { commitTitle(); setOpenId(""); }} aria-label="닫기">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </div>
        <input className="todo-sheet-title" value={title} autoFocus={!open.title} placeholder="제목 없음" onChange={(event) => setTitleDraft({ id: open.id, value: event.target.value })} onBlur={commitTitle} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />
        <dl className="todo-props">
          <dt>진행 상태</dt>
          <dd className="todo-status">
            <button type="button" onClick={() => setMenu({ id: open.id, place: "panel" })}><StatusPill status={open.status} /></button>
            {menu?.id === open.id && menu.place === "panel" && <StatusMenu value={open.status} onPick={(status) => onUpdate(open.id, { status }, true)} onClose={() => setMenu(null)} />}
          </dd>
          <dt>담당</dt>
          <dd><input value={open.owner} placeholder="비어 있음" onChange={(event) => onUpdate(open.id, { owner: event.target.value })} /></dd>
          <dt>마감일</dt>
          <dd><input type="date" value={open.dueDate} onChange={(event) => onUpdate(open.id, { dueDate: event.target.value }, true)} /></dd>
          <dt>연결된 회의</dt>
          <dd>{open.meetingId && meetingTitles[open.meetingId] ? <button type="button" className="link-button" onClick={() => onOpenMeeting(open.meetingId!)}>{meetingTitles[open.meetingId]}</button> : <span className="muted">직접 추가</span>}</dd>
          <dt>Notion</dt>
          <dd>{open.notionPageId ? <span className="muted">상태·메모 연동됨</span> : <span className="muted">연동 전</span>}</dd>
        </dl>
        <label className="todo-notes">
          <span>메모</span>
          <textarea value={open.notes} rows={8} placeholder="세부 내용을 적어 두세요" onChange={(event) => { notesDirty.current = open.id; onUpdate(open.id, { notes: event.target.value }); }} onBlur={() => { if (notesDirty.current === open.id) { notesDirty.current = ""; onUpdate(open.id, { notes: open.notes }, true); } }} />
        </label>
        <div className="todo-sheet-foot">
          <button type="button" className="todo-delete" onClick={() => { if (window.confirm(`"${open.title || "제목 없음"}" 할 일을 삭제할까요?${open.notionPageId ? " Notion 페이지도 휴지통으로 옮겨요." : ""}`)) { onDelete(open.id); setOpenId(""); } }}>삭제</button>
        </div>
      </aside>}
    </main>
  );
}
