export type CalendarKind = "meeting" | "todo" | "schedule";

export type CalendarEvent = {
  id: string;
  date: string;
  kind: CalendarKind;
  title: string;
  time?: string;
  meetingId?: string;
  todoId?: string;
  done?: boolean;
};

type MeetingLike = {
  id: string;
  title: string;
  meetingDate: string;
  meetingTime?: string;
  scheduleItems?: { date: string; content: string }[];
};

type TodoLike = { id: string; title: string; dueDate: string; status: string; meetingId?: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function iso(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return `${year}-${pad(month)}-${pad(day)}`;
}

// Schedule dates come from the analysis as free text ("2026-12-19", "12/19(금)",
// "12월 19일"). Without a year they belong to the meeting's year, or the next one
// when the month is well before the meeting's (a January date said in December).
export function scheduleDate(text: string, meetingDate: string) {
  const value = text.trim();
  const full = /(\d{4})[-./년]\s*(\d{1,2})[-./월]\s*(\d{1,2})/.exec(value);
  if (full) return iso(Number(full[1]), Number(full[2]), Number(full[3]));
  const short = /(\d{1,2})\s*(?:[/.]|월)\s*(\d{1,2})/.exec(value);
  if (!short || !ISO.test(meetingDate)) return "";
  const month = Number(short[1]);
  const day = Number(short[2]);
  const baseYear = Number(meetingDate.slice(0, 4));
  const baseMonth = Number(meetingDate.slice(5, 7));
  return iso(month + 6 < baseMonth ? baseYear + 1 : baseYear, month, day);
}

export function calendarEvents(meetings: MeetingLike[], todos: TodoLike[]) {
  const events: CalendarEvent[] = [];
  for (const meeting of meetings) {
    if (ISO.test(meeting.meetingDate)) {
      events.push({ id: `m-${meeting.id}`, date: meeting.meetingDate, kind: "meeting", title: meeting.title, time: meeting.meetingTime, meetingId: meeting.id });
    }
    (meeting.scheduleItems || []).forEach((item, index) => {
      const date = scheduleDate(item.date, meeting.meetingDate);
      if (date && item.content.trim()) events.push({ id: `s-${meeting.id}-${index}`, date, kind: "schedule", title: item.content.trim(), meetingId: meeting.id });
    });
  }
  for (const todo of todos) {
    if (ISO.test(todo.dueDate) && todo.title.trim()) {
      events.push({ id: `t-${todo.id}`, date: todo.dueDate, kind: "todo", title: todo.title.trim(), todoId: todo.id, meetingId: todo.meetingId, done: todo.status === "완료" });
    }
  }
  const order: Record<CalendarKind, number> = { meeting: 0, schedule: 1, todo: 2 };
  return events.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind] || (a.time || "").localeCompare(b.time || ""));
}

// A month grid always starts on Sunday and covers whole weeks.
export function monthGrid(year: number, month: number) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const start = new Date(first);
  start.setUTCDate(1 - first.getUTCDay());
  const days: string[] = [];
  const cursor = new Date(start);
  while (days.length < 42) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (days.length % 7 === 0 && cursor.getUTCMonth() !== month - 1 && days.length >= 28) break;
  }
  return days;
}

function icsText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
}

function compact(date: string) {
  return date.replace(/-/g, "");
}

function nextDay(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

const KIND_PREFIX: Record<CalendarKind, string> = { meeting: "회의", todo: "할 일 마감", schedule: "일정" };

// Lines over 75 octets must be folded (RFC 5545); Korean text reaches that quickly.
function fold(line: string) {
  const bytes = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  for (const char of line) {
    if (bytes.encode(current + char).length > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = char;
    } else current += char;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function toIcs(events: CalendarEvent[], stamp = new Date()) {
  const now = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Pivot//calendar//KO", "CALSCALE:GREGORIAN"];
  for (const event of events) {
    const timed = event.kind === "meeting" && /^\d{2}:\d{2}$/.test(event.time || "");
    lines.push("BEGIN:VEVENT", `UID:${event.id}@bom9`, `DTSTAMP:${now}`);
    if (timed) {
      const start = `${compact(event.date)}T${event.time!.replace(":", "")}00`;
      const [hour, minute] = event.time!.split(":").map(Number);
      const end = `${compact(event.date)}T${pad(Math.min(23, hour + 1))}${pad(hour + 1 > 23 ? 59 : minute)}00`;
      lines.push(`DTSTART;TZID=Asia/Seoul:${start}`, `DTEND;TZID=Asia/Seoul:${end}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compact(event.date)}`, `DTEND;VALUE=DATE:${compact(nextDay(event.date))}`);
    }
    lines.push(`SUMMARY:${icsText(`[${KIND_PREFIX[event.kind]}] ${event.title}`)}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
