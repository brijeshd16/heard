// Everything lives in IndexedDB on this device: entries in one store, audio in another.

import type { Entry } from "./types";

const NAME = "heard";
const VERSION = 1;

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("entries", { keyPath: "id" }).createIndex("createdAt", "createdAt");
      db.createObjectStore("audio");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: "entries" | "audio", mode: IDBTransactionMode = "readonly") {
  return (await open()).transaction(name, mode).objectStore(name);
}

export async function allEntries(): Promise<Entry[]> {
  const list = await done((await store("entries")).getAll() as IDBRequest<Entry[]>);
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getEntry(id: string): Promise<Entry | undefined> {
  return done((await store("entries")).get(id) as IDBRequest<Entry | undefined>);
}

export async function putEntry(entry: Entry): Promise<void> {
  await done((await store("entries", "readwrite")).put(entry));
}

export async function putAudio(id: string, blob: Blob): Promise<void> {
  await done((await store("audio", "readwrite")).put(blob, id));
}

export async function getAudio(id: string): Promise<Blob | undefined> {
  return done((await store("audio")).get(id) as IDBRequest<Blob | undefined>);
}

export async function deleteEntry(id: string): Promise<void> {
  await done((await store("entries", "readwrite")).delete(id));
  await done((await store("audio", "readwrite")).delete(id));
}

export function newId(): string {
  return `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
}

// Export and import keep audio as data URLs so one JSON file holds everything.

export async function exportAll(): Promise<string> {
  const entries = await allEntries();
  const audio: Record<string, string> = {};
  for (const e of entries) {
    const blob = e.kind === "audio" ? await getAudio(e.id) : undefined;
    if (blob) audio[e.id] = await toDataUrl(blob);
  }
  return JSON.stringify({ app: "heard", version: 1, exportedAt: new Date().toISOString(), entries, audio });
}

export async function importAll(json: string): Promise<number> {
  const data = JSON.parse(json);
  if (data?.app !== "heard" || !Array.isArray(data.entries)) throw new Error("This file is not a heard export.");
  let added = 0;
  for (const e of data.entries as Entry[]) {
    if (await getEntry(e.id)) continue;
    await putEntry(e);
    const url = data.audio?.[e.id];
    if (url) await putAudio(e.id, await (await fetch(url)).blob());
    added++;
  }
  return added;
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
