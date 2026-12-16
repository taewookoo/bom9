"use client";

import { useMemo, useState } from "react";
import { calendarEvents, monthGrid, toIcs, type CalendarEvent, type CalendarKind } from "../lib/calendar";

type MeetingLike = Parameters<typeof calendarEvents>[0][number];
type TodoLike = Parameters<typeof calendarEvents>[1][number];

type Props = {
  meetings: MeetingLike[];
  todos: TodoLike[];
  today: string;
  onOpenMeeting: (id: string) => void;
  onOpenTodo: (id: string) => void;
};

const KINDS: { key: CalendarKind; label: string }[] = [
  { key: "meeting", label: "회의" },
  { key: "schedule", label: "일정" },
  { key: "todo", label: "할 일 마감" },
];
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function download(events: CalendarEvent[], name: string) {
  const url = URL.createObjectURL(new Blob([toIcs(events)], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function dayLabel(date: string) {
  const [, month, day] = date.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${month}월 ${day}일 (${weekday})`;
}

export function CalendarPage({ meetings, todos, today, onOpenMeeting, onOpenTodo }: Props) {
  const [month, setMonth] = useState(() => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }));
  const [selected, setSelected] = useState(today);
  const [hidden, setHidden] = useState<CalendarKind[]>([]);

  const events = useMemo(() => calendarEvents(meetings, todos).filter((event) => !hidden.includes(event.kind)), [meetings, todos, hidden]);
  const byDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) map.set(event.date, [...(map.get(event.date) || []), event]);
    return map;
  }, [events]);
  const days = monthGrid(month.year, month.month);
  const prefix = `${month.year}-${String(month.month).padStart(2, "0")}`;
  const monthEvents = events.filter((event) => event.date.startsWith(prefix) && event.kind !== "meeting");
  const selectedEvents = byDate.get(selected) || [];

  function shift(step: number) {
    const index = month.year * 12 + month.month - 1 + step;
    setMonth({ year: Math.floor(index / 12), month: (index % 12) + 1 });
  }

  function goToday() {
    setMonth({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });
    setSelected(today);
  }

  function open(event: CalendarEvent) {
    if (event.kind === "todo" && event.todoId) onOpenTodo(event.todoId);
    else if (event.meetingId) onOpenMeeting(event.meetingId);
  }

  return (
    <main className="calendar-page">
      <div className="calendar-head">
        <div className="calendar-title">
          <h1>{month.year}년 {month.month}월</h1>
          <div className="calendar-nav">
            <button type="button" className="icon-button" onClick={() => shift(-1)} aria-label="이전 달">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <button type="button" className="text-button" onClick={goToday}>오늘</button>
            <button type="button" className="icon-button" onClick={() => shift(1)} aria-label="다음 달">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          </div>
        </div>
        <div className="calendar-tools">
          <div className="calendar-legend" role="group" aria-label="표시할 항목">
            {KINDS.map((kind) => <button type="button" key={kind.key} className={`legend is-${kind.key}${hidden.includes(kind.key) ? " is-off" : ""}`} aria-pressed={!hidden.includes(kind.key)} onClick={() => setHidden((list) => list.includes(kind.key) ? list.filter((item) => item !== kind.key) : [...list, kind.key])}><i />{kind.label}</button>)}
          </div>
          <button type="button" className="text-button" disabled={!monthEvents.length} onClick={() => download(monthEvents, `pivot-${prefix}.ics`)} title="이 달의 일정과 할 일 마감을 캘린더 파일로 내려받아요">이 달 캘린더에 추가</button>
        </div>
      </div>

      <div className="calendar-body">
        <div className="calendar-grid" role="grid" aria-label={`${month.year}년 ${month.month}월`}>
          {WEEKDAYS.map((day, index) => <div key={day} className={`weekday${index === 0 ? " is-sun" : index === 6 ? " is-sat" : ""}`} role="columnheader">{day}</div>)}
          {days.map((date, index) => {
            const items = byDate.get(date) || [];
            const outside = !date.startsWith(prefix);
            const classes = ["day", outside && "is-outside", date === today && "is-today", date === selected && "is-selected", index % 7 === 0 && "is-sun", index % 7 === 6 && "is-sat"].filter(Boolean).join(" ");
            return <button type="button" role="gridcell" key={date} className={classes} onClick={() => setSelected(date)} aria-label={`${dayLabel(date)}${items.length ? `, ${items.length}건` : ""}`} aria-selected={date === selected}>
              <span className="day-number">{Number(date.slice(8))}</span>
              <span className="day-items">
                {items.slice(0, 3).map((event) => <span key={event.id} className={`chip is-${event.kind}${event.done ? " is-done" : ""}`}>{event.time && <b>{event.time}</b>}{event.title}</span>)}
                {items.length > 3 && <span className="chip-more">+{items.length - 3}</span>}
              </span>
            </button>;
          })}
        </div>

        <aside className="calendar-day" aria-label={dayLabel(selected)}>
          <div className="calendar-day-head">
            <h2>{dayLabel(selected)}</h2>
            {selectedEvents.length > 0 && <button type="button" className="text-button" onClick={() => download(selectedEvents, `pivot-${selected}.ics`)}>캘린더에 추가</button>}
          </div>
          {selectedEvents.length ? <ul className="calendar-list">
            {selectedEvents.map((event) => <li key={event.id} className={`is-${event.kind}${event.done ? " is-done" : ""}`}>
              <button type="button" className="calendar-item" onClick={() => open(event)}>
                <i />
                <span>
                  <em>{KINDS.find((kind) => kind.key === event.kind)?.label}{event.time ? ` · ${event.time}` : ""}{event.done ? " · 완료" : ""}</em>
                  <strong>{event.title}</strong>
                </span>
              </button>
              <button type="button" className="icon-button is-small" onClick={() => download([event], `pivot-${event.date}.ics`)} aria-label={`${event.title} 캘린더에 추가`} title="캘린더에 추가">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16M12 13v5M9.5 15.5h5" /></svg>
              </button>
            </li>)}
          </ul> : <p className="muted">이날은 기록된 회의나 일정이 없어요.</p>}
          <p className="calendar-hint">회의에서 정리된 ‘주요 일정’과 To-do 마감일이 자동으로 표시돼요. 캘린더에 추가를 누르면 Google·Outlook·iPhone 캘린더에 넣을 수 있는 파일을 받아요.</p>
        </aside>
      </div>
    </main>
  );
}
