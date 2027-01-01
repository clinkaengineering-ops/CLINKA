// The engineer's projects, kept in this browser (IndexedDB): the drawing as read, what was said of its sheets, the design
// data and every edit. A refresh used to go back to the upload step with only the edits kept, and those under a key that
// changed with the reading. Nothing here leaves the device: the drawings are the client's.
//
// Two records per project: the drawing (large; written when it is read again) and the state (small; written after every
// change). Objects that are shared inside the large record stay shared when it is read back — the sheets are found by
// identity — which is why it is ONE record.
const DB = "clinka-structural", VERSION = 1, SCHEMA = 1;
/** projects kept; the oldest goes when another comes */
export const KEEP = 6;

export interface ProjectMeta {
  id: string;
  /** the file's name, the sheet designed, and the name the engineer gave the project */
  name: string;
  sheet: string;
  project: string;
  /** ms */
  savedAt: number;
}
import type { ParsedDrawing } from "../engine/types";

interface Row { id: string; v: number; data: unknown }

/** a project is its file: the name, and how many lines the drawing has (a file changed since is another one) */
export const projectId = (name: string, lines: number) => `${name}:${lines}`;
/**
 * The same PDF read at another scale has the same name and as many lines, but nothing in it is where it was: what was
 * said or edited at the one must not land on the other. A drawing's size tells them apart. (A PDF saved before its layers
 * were read keeps its old name: all of it is on the layer "PDF".)
 */
export const sizeMark = (name: string, d: Pick<ParsedDrawing, "layers" | "bounds"> | undefined): string =>
  d && /\.pdf\b/i.test(name) && d.layers.some((l) => l !== "PDF" && l !== "PDF-TEXT") ? `@${Math.round((d.bounds.max.x - d.bounds.min.x) / 10)}` : "";
/** the projects beyond those kept, oldest first — never the one that is open */
export const beyondKept = (list: ProjectMeta[], open: string, keep = KEEP): ProjectMeta[] =>
  [...list].sort((a, b) => a.savedAt - b.savedAt).filter((p) => p.id !== open).slice(0, Math.max(0, list.length - keep));

function open(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    if (typeof indexedDB === "undefined") { no(new Error("no storage")); return; }
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => { for (const s of ["meta", "drawing", "state"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: "id" }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.onblocked = () => no(new Error("blocked"));
  });
}
/** one transaction, finished (or failed) when it is settled */
async function run<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, no) => {
      const t = db.transaction(stores, mode);
      const q = fn(t);
      t.oncomplete = () => ok(q ? q.result : undefined);
      t.onerror = () => no(t.error);
      t.onabort = () => no(t.error ?? new Error("aborted"));
    });
  } finally {
    db.close();
  }
}

export const listProjects = async (): Promise<ProjectMeta[]> =>
  ((await run<ProjectMeta[]>(["meta"], "readonly", (t) => t.objectStore("meta").getAll())) ?? []).sort((a, b) => b.savedAt - a.savedAt);

export async function deleteProject(id: string): Promise<void> {
  await run(["meta", "drawing", "state"], "readwrite", (t) => { for (const s of ["meta", "drawing", "state"]) t.objectStore(s).delete(id); });
}
export async function saveDrawing(id: string, data: unknown): Promise<void> {
  for (const p of beyondKept(await listProjects(), id, KEEP - 1)) await deleteProject(p.id);
  await run(["drawing"], "readwrite", (t) => { t.objectStore("drawing").put({ id, v: SCHEMA, data } satisfies Row); });
}
/** another tab has saved the project since this one last read or wrote it (`seen`: that time; null: this tab began it from its file) */
export const savedElsewhere = (now: Pick<ProjectMeta, "savedAt"> | undefined, seen: number | null): boolean => !!now && seen !== null && now.savedAt > seen;
/** what a save that would put an older page over a newer one fails with */
export const NEWER = "newer";
/**
 * The state, unless another tab has saved a later one: a page left open on an old state wrote itself over the project as
 * soon as anything redrew it, and the engineer's work went back (P-274). The look and the write are one transaction.
 */
export async function saveState(meta: ProjectMeta, data: unknown, seen: number | null = null): Promise<void> {
  let late = false;
  await run(["meta", "state"], "readwrite", (t) => {
    const q = t.objectStore("meta").get(meta.id) as IDBRequest<ProjectMeta | undefined>;
    q.onsuccess = () => {
      if (savedElsewhere(q.result, seen)) { late = true; return; }
      t.objectStore("meta").put(meta); t.objectStore("state").put({ id: meta.id, v: SCHEMA, data } satisfies Row);
    };
  });
  if (late) throw new Error(NEWER);
}
/** a project brought from the account: the three records, in the place of what this browser had of it */
export async function putProject(meta: ProjectMeta, drawing: unknown, state: unknown): Promise<void> {
  for (const p of beyondKept(await listProjects(), meta.id, KEEP - 1)) await deleteProject(p.id);
  await run(["meta", "drawing", "state"], "readwrite", (t) => {
    t.objectStore("drawing").put({ id: meta.id, v: SCHEMA, data: drawing } satisfies Row);
    t.objectStore("state").put({ id: meta.id, v: SCHEMA, data: state } satisfies Row);
    t.objectStore("meta").put(meta);
  });
  stampSave(meta.id, meta.savedAt);
}
/** both records, or null when one is missing or was written by another version of the platform */
export async function loadProject<D, S>(id: string): Promise<{ drawing: D; state: S; savedAt: number | null } | null> {
  const get = (s: string) => run<Row | undefined>([s], "readonly", (t) => t.objectStore(s).get(id) as IDBRequest<Row | undefined>);
  const [d, s, m] = await Promise.all([get("drawing"), get("state"), run<ProjectMeta | undefined>(["meta"], "readonly", (t) => t.objectStore("meta").get(id) as IDBRequest<ProjectMeta | undefined>)]);
  return d && s && d.v === SCHEMA && s.v === SCHEMA ? { drawing: d.data as D, state: s.data as S, savedAt: m?.savedAt ?? null } : null;
}

/**
 * When a project was last saved, by whichever tab: read at once, for what is written at once (the edits' own copy). A tab
 * that saw an earlier save does not write its edits over the later ones.
 */
const STAMP = "clinka.st.at:";
export const stampSave = (id: string, at: number): void => { try { localStorage.setItem(STAMP + id, String(at)); } catch { /* full or blocked: the check is only skipped */ } };
export function laterSave(id: string, seen: number | null): boolean {
  if (seen === null) return false;
  try { return Number(localStorage.getItem(STAMP + id) ?? 0) > seen; } catch { return false; }
}

// ── which project this tab has open: a refresh comes back to it, a new tab starts at the upload step ──
const OPEN = "clinka.st.open", BUSY = "clinka.st.restoring";
const session = (fn: (s: Storage) => string | null | void): string | null => { try { return fn(sessionStorage) ?? null; } catch { return null; } };
export const setOpenProject = (id: string | null) => void session((s) => (id ? s.setItem(OPEN, id) : s.removeItem(OPEN)));
/** openings that may be cut short (a second refresh, a closed tab) before the project is no longer opened by itself */
const TRIES = 2;
/**
 * The project to come back to. One whose opening was cut short twice in a row (it freezes the page) is not opened by
 * itself again: the engineer opens it from the list.
 */
export function projectToRestore(): string | null {
  const id = session((s) => s.getItem(OPEN)), cut = Number(session((s) => s.getItem(BUSY)) ?? 0);
  if (cut >= TRIES) { session((s) => s.removeItem(BUSY)); setOpenProject(null); return null; }
  return id;
}
export const setRestoring = (on: boolean) => void session((s) => (on ? s.setItem(BUSY, String(Number(s.getItem(BUSY) ?? 0) + 1)) : s.removeItem(BUSY)));
