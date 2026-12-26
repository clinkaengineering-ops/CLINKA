// The register of faults, the versions and the last result of every project, kept in this browser. A database of its own:
// the projects' (projectStore.ts) is never opened here, so nothing done here can harm a saved project. Nothing leaves
// the device; the file the engineer may save holds no drawing.
import { updateDefects, type Defect, type RunRecord } from "../engine/quality/defects";
import type { QualityRun } from "../engine/quality/run";
import { addVersion, type Version } from "../engine/quality/versions";

const DB = "clinka-quality", STORES = ["defects", "versions", "runs"] as const;
interface Row<T> { project: string; v: T }

function open(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    if (typeof indexedDB === "undefined") { no(new Error("no storage")); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { for (const s of STORES) r.result.createObjectStore(s, { keyPath: "project" }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.onblocked = () => no(new Error("blocked"));
  });
}
const all = <T,>(t: IDBTransaction, s: string) => new Promise<T[]>((ok, no) => { const r = t.objectStore(s).getAll(); r.onsuccess = () => ok((r.result as Row<T>[]).map((x) => x.v)); r.onerror = () => no(r.error); });
const one = <T,>(t: IDBTransaction, s: string, id: string) => new Promise<T | undefined>((ok, no) => { const r = t.objectStore(s).get(id); r.onsuccess = () => ok((r.result as Row<T> | undefined)?.v); r.onerror = () => no(r.error); });

export interface QualityHistory { defects: Defect[]; versions: Version[]; everyDefect: Defect[]; runs: RunRecord[] }

/** Writes one design down and gives back the whole register. One transaction: two tabs cannot half-write each other's. */
export async function record(project: string, name: string, run: QualityRun, version: Omit<Version, "n" | "project" | "open">, qualityVersion: string): Promise<QualityHistory> {
  const db = await open();
  try {
    const t = db.transaction([...STORES], "readwrite");
    const done = new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error ?? new Error("aborted")); });
    done.catch(() => undefined); // (awaited below; a failure before that is not left unhandled)
    const defects = updateDefects((await one<Defect[]>(t, "defects", project)) ?? [], run, project, version.at);
    const versions = addVersion((await one<Version[]>(t, "versions", project)) ?? [], { ...version, project, open: defects.filter((d) => d.status !== "resolved").length });
    const last: RunRecord = { project, name, at: version.at, ms: run.report.ms, overall: run.report.overall, gates: Object.fromEntries(run.report.gates.map((g) => [g.id, g.status])) as RunRecord["gates"], version: qualityVersion };
    for (const [s, v] of [["defects", defects], ["versions", versions], ["runs", last]] as const) t.objectStore(s).put({ project, v });
    const [every, runs] = [await all<Defect[]>(t, "defects"), await all<RunRecord>(t, "runs")];
    await done;
    return { defects, versions, everyDefect: every.flat(), runs };
  } finally {
    db.close();
  }
}
