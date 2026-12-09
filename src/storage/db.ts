import type { Project } from '../core/project';
import type { Detection, FrameInfo, Track } from '../core/types';

/** Projects are saved in IndexedDB so a long review can be resumed. Typed arrays are stored natively. */
const DB = 'face-mosaic';
const STORE = 'projects';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

type SavedTrack = Omit<Track, 'boxes'> & { boxes: [number, Detection][] };
type Saved = Omit<Project, 'tracks'> & { tracks: SavedTrack[]; savedAt: number; complete: boolean };

export async function saveProject(p: Project, complete = true): Promise<void> {
  const db = await open();
  const data: Saved = { ...p, tracks: p.tracks.map((t) => ({ ...t, boxes: [...t.boxes] })), savedAt: Date.now(), complete };
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(data, p.key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

export async function loadProject(key: string): Promise<(Project & { complete: boolean }) | null> {
  const db = await open();
  const v = await new Promise<Saved | undefined>((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result as Saved | undefined);
    r.onerror = () => rej(r.error);
  });
  db.close();
  if (!v) return null;
  return { ...v, tracks: v.tracks.map((t) => ({ ...t, boxes: new Map(t.boxes) })) };
}

export async function deleteProject(key: string): Promise<void> {
  const db = await open();
  await new Promise<void>((res) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => res();
  });
  db.close();
}

/** Partial analysis checkpoint (frames so far) for resuming an interrupted analysis. */
export async function saveCheckpoint(key: string, frames: FrameInfo[]): Promise<void> {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ frames, savedAt: Date.now() }, `ckpt:${key}`);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

export async function loadCheckpoint(key: string): Promise<FrameInfo[] | null> {
  const db = await open();
  const v = await new Promise<{ frames: FrameInfo[] } | undefined>((res) => {
    const r = db.transaction(STORE).objectStore(STORE).get(`ckpt:${key}`);
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(undefined);
  });
  db.close();
  return v?.frames ?? null;
}

export async function clearCheckpoint(key: string): Promise<void> {
  await deleteProject(`ckpt:${key}`);
}
