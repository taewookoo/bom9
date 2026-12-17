// Meetings and recordings are cached in IndexedDB: localStorage caps out around 5 MB,
// which long transcripts would fill, and it cannot hold audio at all.
// With a signed-in user each person gets their own database, and meetings and to-dos
// are mirrored to the server so they follow the account across devices. Audio stays on
// the device that recorded it.

const LEGACY_DB = "bom9";
const DB_VERSION = 1;
const LEGACY_KEY = "bom9-meetings";
const PUSH_DELAY = 700;
const BATCH_BYTES = 3_000_000;

type Kind = "meetings" | "todos";
type Item = { id: string };

let dbName = LEGACY_DB;
let remote = false;
let connection: Promise<IDBDatabase> | null = null;
const sent: Record<Kind, Map<string, string>> = { meetings: new Map(), todos: new Map() };
const latest: Partial<Record<Kind, Item[]>> = {};
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushing: Promise<void> | null = null;

// Called once before the app loads: null keeps the pre-login local-only database.
export function configureStore(userId: string | null) {
  dbName = userId ? `pivot-${userId}` : LEGACY_DB;
  remote = Boolean(userId);
  connection = null;
  sent.meetings.clear();
  sent.todos.clear();
}

function open(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("audio")) db.createObjectStore("audio");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function database() {
  connection ??= open(dbName);
  return connection;
}

function runOn<T>(db: IDBDatabase, store: "kv" | "audio", mode: IDBTransactionMode, action: (objects: IDBObjectStore) => IDBRequest) {
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result as T);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function run<T>(store: "kv" | "audio", mode: IDBTransactionMode, action: (objects: IDBObjectStore) => IDBRequest) {
  return runOn<T>(await database(), store, mode, action);
}

function legacyMeetings<T>() {
  try {
    return JSON.parse(window.localStorage.getItem(LEGACY_KEY) || "[]") as T[];
  } catch {
    return [];
  }
}

// Ids changed on this device but not yet confirmed by the server survive a reload here.
function pendingKey() {
  return `${dbName}-pending`;
}

function readPending(): Record<Kind, string[]> {
  try {
    const value = JSON.parse(window.localStorage.getItem(pendingKey()) || "{}") as Partial<Record<Kind, string[]>>;
    return { meetings: value.meetings || [], todos: value.todos || [] };
  } catch {
    return { meetings: [], todos: [] };
  }
}

function writePending(value: Record<Kind, string[]>) {
  if (!value.meetings.length && !value.todos.length) window.localStorage.removeItem(pendingKey());
  else window.localStorage.setItem(pendingKey(), JSON.stringify(value));
}

function markPending(kind: Kind, ids: string[]) {
  if (!ids.length) return;
  const pending = readPending();
  pending[kind] = [...new Set([...pending[kind], ...ids])];
  writePending(pending);
}

function changedIds(kind: Kind, items: Item[]) {
  const now = new Map(items.map((item) => [item.id, JSON.stringify(item)]));
  const changed = items.filter((item) => sent[kind].get(item.id) !== now.get(item.id)).map((item) => item.id);
  const removed = [...sent[kind].keys()].filter((id) => !now.has(id));
  return [...changed, ...removed];
}

async function local<T>(kind: Kind) {
  return (await run<T[] | undefined>("kv", "readonly", (objects) => objects.get(kind))) || [];
}

// Brings the server copy down at start-up. Records this device changed but never got
// confirmed win over the server's; everything else follows the server, so a meeting
// deleted on another device disappears here too.
export async function pullRemote(): Promise<{ ok: boolean; status?: number }> {
  if (!remote) return { ok: true };
  try {
    const response = await fetch("/api/data", { cache: "no-store" });
    if (!response.ok) return { ok: false, status: response.status };
    const server = await response.json() as Record<Kind, Item[]>;
    const pending = readPending();
    for (const kind of ["meetings", "todos"] as Kind[]) {
      const mine = await local<Item>(kind);
      const theirs = server[kind] || [];
      const keep = new Set(pending[kind]);
      const merged = theirs.filter((item) => !keep.has(item.id));
      sent[kind] = new Map(theirs.map((item) => [item.id, JSON.stringify(item)]));
      // A pending removal stays out of merged; a pending edit comes from this device.
      for (const id of keep) {
        const ours = mine.find((item) => item.id === id);
        if (ours) merged.push(ours);
      }
      if (kind === "meetings") merged.sort((a, b) => String((b as { createdAt?: string }).createdAt || "").localeCompare(String((a as { createdAt?: string }).createdAt || "")));
      await run("kv", "readwrite", (objects) => objects.put(merged, kind));
      latest[kind] = merged;
    }
    schedulePush();
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

function schedulePush() {
  if (!remote) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushNow(), PUSH_DELAY);
}

async function pushKind(kind: Kind) {
  const pending = readPending()[kind];
  if (!pending.length) return;
  const items = latest[kind] || await local<Item>(kind);
  const byId = new Map(items.map((item) => [item.id, item]));
  const upserts = pending.map((id) => byId.get(id)).filter((item): item is Item => Boolean(item));
  const removes = pending.filter((id) => !byId.has(id));
  let batch: Item[] = [];
  let size = 0;
  // Batches stay under the hosting platform's request size limit.
  const flush = async (remove: string[]) => {
    const response = await fetch("/api/data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [kind]: { upsert: batch, remove } }),
    });
    if (!response.ok) throw new Error("sync failed");
    const done = new Set([...batch.map((item) => item.id), ...remove]);
    batch.forEach((item) => sent[kind].set(item.id, JSON.stringify(item)));
    remove.forEach((id) => sent[kind].delete(id));
    // An id edited again while this request was out stays pending.
    const stillChanged = new Set(changedIds(kind, latest[kind] || []));
    const now = readPending();
    now[kind] = now[kind].filter((id) => !done.has(id) || stillChanged.has(id));
    writePending(now);
    batch = [];
    size = 0;
  };
  for (const item of upserts) {
    const bytes = JSON.stringify(item).length;
    if (batch.length && size + bytes > BATCH_BYTES) await flush([]);
    batch.push(item);
    size += bytes;
  }
  if (batch.length || removes.length) await flush(removes);
}

export async function pushNow(): Promise<void> {
  if (!remote) return;
  if (pushing) {
    await pushing;
    return pushNow();
  }
  const pending = readPending();
  if (!pending.meetings.length && !pending.todos.length) return;
  pushing = (async () => {
    await pushKind("meetings");
    await pushKind("todos");
  })().catch(() => undefined).finally(() => {
    pushing = null;
  });
  await pushing;
}

export function hasPending() {
  const pending = readPending();
  return pending.meetings.length + pending.todos.length > 0;
}

function remember(kind: Kind, items: Item[]) {
  latest[kind] = items;
  if (!remote) return;
  markPending(kind, changedIds(kind, items));
  schedulePush();
}

export async function loadMeetings<T>(): Promise<T[]> {
  try {
    const stored = await run<T[] | undefined>("kv", "readonly", (objects) => objects.get("meetings"));
    if (stored) return stored;
    if (remote) return [];
    const legacy = legacyMeetings<T>();
    await run("kv", "readwrite", (objects) => objects.put(legacy, "meetings"));
    window.localStorage.removeItem(LEGACY_KEY);
    void navigator.storage?.persist?.();
    return legacy;
  } catch {
    return remote ? [] : legacyMeetings<T>();
  }
}

export async function saveMeetings<T>(meetings: T[]) {
  remember("meetings", meetings as unknown as Item[]);
  try {
    await run("kv", "readwrite", (objects) => objects.put(meetings, "meetings"));
  } catch {
    if (!remote) window.localStorage.setItem(LEGACY_KEY, JSON.stringify(meetings));
  }
}

export function loadAudio(id: string) {
  return run<Blob | undefined>("audio", "readonly", (objects) => objects.get(id)).catch(() => undefined);
}

export function saveAudio(id: string, audio: Blob) {
  return run("audio", "readwrite", (objects) => objects.put(audio, id));
}

export function deleteAudio(id: string) {
  return run("audio", "readwrite", (objects) => objects.delete(id)).catch(() => undefined);
}

export async function loadTodos<T>(): Promise<T[]> {
  try {
    return (await run<T[] | undefined>("kv", "readonly", (objects) => objects.get("todos"))) || [];
  } catch {
    return [];
  }
}

export function saveTodos<T>(todos: T[]) {
  remember("todos", todos as unknown as Item[]);
  return run("kv", "readwrite", (objects) => objects.put(todos, "todos")).catch(() => undefined);
}

const CLAIMED_KEY = "pivot-legacy-claimed";

async function legacyData() {
  const db = await open(LEGACY_DB);
  const meetings = (await runOn<Item[] | undefined>(db, "kv", "readonly", (objects) => objects.get("meetings"))) || legacyMeetings<Item>();
  const todos = (await runOn<Item[] | undefined>(db, "kv", "readonly", (objects) => objects.get("todos"))) || [];
  return { db, meetings, todos };
}

// Meetings recorded on this device before sign-in lived in the shared "bom9" database.
// They are offered once, to whoever signs in here, and only moved on their say-so.
export async function legacyCount() {
  if (!remote || window.localStorage.getItem(CLAIMED_KEY)) return 0;
  try {
    const { db, meetings } = await legacyData();
    db.close();
    return meetings.length;
  } catch {
    return 0;
  }
}

export function skipLegacy() {
  window.localStorage.setItem(CLAIMED_KEY, "skipped");
}

export async function importLegacy() {
  const { db, meetings, todos } = await legacyData();
  const audioKeys = await runOn<IDBValidKey[]>(db, "audio", "readonly", (objects) => objects.getAllKeys());
  for (const key of audioKeys) {
    const blob = await runOn<Blob | undefined>(db, "audio", "readonly", (objects) => objects.get(key));
    if (blob) await run("audio", "readwrite", (objects) => objects.put(blob, key));
  }
  db.close();
  const currentMeetings = await local<Item>("meetings");
  const currentTodos = await local<Item>("todos");
  const meetingIds = new Set(currentMeetings.map((item) => item.id));
  const todoIds = new Set(currentTodos.map((item) => item.id));
  await saveMeetings([...currentMeetings, ...meetings.filter((item) => !meetingIds.has(item.id))]);
  await saveTodos([...currentTodos, ...todos.filter((item) => !todoIds.has(item.id))]);
  window.localStorage.setItem(CLAIMED_KEY, "imported");
  await pushNow();
  return meetings.length;
}
