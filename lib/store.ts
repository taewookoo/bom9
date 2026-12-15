// Meetings and recordings live in IndexedDB: localStorage caps out around 5 MB,
// which long transcripts would fill, and it cannot hold audio at all.

const DB_NAME = "bom9";
const DB_VERSION = 1;
const LEGACY_KEY = "bom9-meetings";

let connection: Promise<IDBDatabase> | null = null;

function database() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("audio")) db.createObjectStore("audio");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}

async function run<T>(store: "kv" | "audio", mode: IDBTransactionMode, action: (objects: IDBObjectStore) => IDBRequest) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result as T);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function legacyMeetings<T>() {
  try {
    return JSON.parse(window.localStorage.getItem(LEGACY_KEY) || "[]") as T[];
  } catch {
    return [];
  }
}

export async function loadMeetings<T>(): Promise<T[]> {
  try {
    const stored = await run<T[] | undefined>("kv", "readonly", (objects) => objects.get("meetings"));
    if (stored) return stored;
    const legacy = legacyMeetings<T>();
    await run("kv", "readwrite", (objects) => objects.put(legacy, "meetings"));
    window.localStorage.removeItem(LEGACY_KEY);
    void navigator.storage?.persist?.();
    return legacy;
  } catch {
    return legacyMeetings<T>();
  }
}

export async function saveMeetings<T>(meetings: T[]) {
  try {
    await run("kv", "readwrite", (objects) => objects.put(meetings, "meetings"));
  } catch {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify(meetings));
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
  return run("kv", "readwrite", (objects) => objects.put(todos, "todos")).catch(() => undefined);
}
