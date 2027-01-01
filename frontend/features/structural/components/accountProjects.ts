// A copy of the engineer's projects on his account, when he asks for it: another computer, or a browser whose data was
// cleared, opens them as they were left. Off until he turns it on: the drawings are his client's. The browser's own copy
// (projectStore.ts) stays the one that is worked on; this one follows it a little later.
import api from "@/lib/axios";
import { listProjects, loadProject, putProject, type ProjectMeta } from "./projectStore";
import { pack, unpack } from "./packRecord";

export interface AccountProject { id: number; key: string; name: string; sheet: string; project: string; savedAt: string; drawingMark: string | null; bytes: number }

const CHOICE = "clinka.st.account:";
/** the choice is each account's own, on this browser */
export const copyWanted = (user: string): boolean => { try { return localStorage.getItem(CHOICE + user) === "1"; } catch { return false; } };
export const wantCopy = (user: string, on: boolean): void => { try { if (on) localStorage.setItem(CHOICE + user, "1"); else localStorage.removeItem(CHOICE + user); } catch { /* blocked: not remembered */ } };

const quiet = { silent: true, skipAuthRedirect: true } as object;
const body = { headers: { "Content-Type": "application/octet-stream" }, ...quiet };
export const accountProjects = (): Promise<AccountProject[]> => api.get<{ data: AccountProject[] }>("/structural/projects", quiet).then((r) => r.data.data);
export const deleteAccountProject = (id: number) => api.delete(`/structural/projects/${id}`, quiet);

const markOf = async (b: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].slice(0, 16).map((x) => x.toString(16).padStart(2, "0")).join("");

export type CopyResult = "kept" | "newer" | "full" | "failed";
/** The project as this browser has it, onto the account. The drawing goes only when it is another one than is there. */
export async function copyToAccount(key: string): Promise<CopyResult> {
  try {
    const [p, meta] = [await loadProject(key), (await listProjects()).find((m) => m.id === key)];
    if (!p || !meta) return "failed";
    const place = (await api.post<{ data: AccountProject }>("/structural/projects", { key, name: meta.name, sheet: meta.sheet, project: meta.project }, quiet)).data.data;
    if (new Date(place.savedAt).getTime() > meta.savedAt) return "newer";
    const drawing = await pack(p.drawing), mark = await markOf(drawing);
    if (place.drawingMark !== mark) await api.put(`/structural/projects/${place.id}/drawing?mark=${mark}`, drawing, body);
    await api.put(`/structural/projects/${place.id}/state?savedAt=${meta.savedAt}`, await pack(p.state), body);
    return "kept";
  } catch (e) {
    const status = (e as { response?: { status?: number } }).response?.status;
    return status === 409 ? "newer" : status === 413 ? "full" : "failed";
  }
}

/** From the account into this browser, in the place of what it has of the same project. */
export async function bringFromAccount(p: AccountProject): Promise<void> {
  const part = async (name: string) => unpack((await api.get<ArrayBuffer>(`/structural/projects/${p.id}/${name}`, { responseType: "arraybuffer", ...quiet })).data);
  const [drawing, state] = [await part("drawing"), await part("state")];
  await putProject({ id: p.key, name: p.name, sheet: p.sheet, project: p.project, savedAt: new Date(p.savedAt).getTime() }, drawing, state);
}

/** what the account has that this browser has not, or has an older one of */
export const onlyOnAccount = (here: ProjectMeta[], there: AccountProject[]): AccountProject[] =>
  there.filter((p) => { const own = here.find((m) => m.id === p.key); return !own || new Date(p.savedAt).getTime() > own.savedAt; });
