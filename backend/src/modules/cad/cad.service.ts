// DWG → DXF with LibreDWG's `dwg2dxf`, for the structural assistant.
// The browser cannot read DWG (a closed format), so it sends the file here,
// gets DXF bytes back and reads them itself. Nothing is stored: the file
// lives in a private temp folder only while it is converted.
import { execFile } from "node:child_process";
import { chown, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ApiError from "../../utils/ApiError";

export const DWG_MAX_BYTES = 40 * 1024 * 1024; // 40 MB
const TIMEOUT_MS = 120_000;
const MAX_RUNNING = 2;
const MAX_WAITING = 6;

/** "AC1012"…"AC1032" — R13 up to AutoCAD 2018+ (the format has not changed since). */
export function dwgVersion(buf: Buffer): string | null {
  const head = buf.subarray(0, 6).toString("latin1");
  return /^AC10(1[2-9]|2\d|3[0-2])$/.test(head) ? head : null;
}

// A tiny queue so a burst of uploads cannot run many converters at once.
let running = 0;
const waiting: { go: () => void; member: boolean }[] = [];
/** `member`: someone signed in. He is served before the visitors who wait, and two places in the queue are kept for him. */
async function slot(member: boolean): Promise<() => void> {
  if (running >= MAX_RUNNING) {
    if (waiting.length >= (member ? MAX_WAITING : MAX_WAITING - 2)) throw new ApiError(503, "The converter is busy. Please try again in a minute.");
    await new Promise<void>((resolve) => {
      const first = member ? waiting.findIndex((w) => !w.member) : -1;
      waiting.splice(first < 0 ? waiting.length : first, 0, { go: resolve, member });
    });
  }
  running++;
  return () => {
    running--;
    waiting.shift()?.go();
  };
}

/**
 * What the converter is given of the server's environment: where programs and temporary files are, and nothing else. It
 * reads files of unknown origin, and the database's address and the keys are none of its business.
 */
export function converterEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const kept = /^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|home|lang|lc_all|ld_library_path)$/i;
  return Object.fromEntries(Object.entries(env).filter(([k]) => kept.test(k))) as NodeJS.ProcessEnv;
}

/**
 * Who the converter runs as. In the server's container the site runs as root, and the converter reads files of unknown
 * origin: there it runs as "nobody", who owns nothing but its own temporary folder. Elsewhere (Windows, a server that is
 * not root) it runs as the site does.
 */
const NOBODY = 65534;
export function converterUser(uid: number | undefined = process.getuid?.()): { uid?: number; gid?: number } {
  return uid === 0 ? { uid: NOBODY, gid: NOBODY } : {};
}
/** hands the converter's folder over to it: made by root, nobody else could write in it */
async function handOver(dir: string): Promise<void> {
  const who = converterUser();
  if (who.uid !== undefined) await chown(dir, who.uid, who.gid!);
}

/** the largest file the converter may hand back: the text of a 40 MB drawing, with room */
const OUTPUT_MAX_BYTES = 600 * 1024 * 1024;
async function readOutput(file: string): Promise<Buffer> {
  if ((await stat(file)).size > OUTPUT_MAX_BYTES) throw new ApiError(413, "The drawing is too large once converted.");
  return readFile(file);
}

function run(bin: string, args: string[], cwd: string): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Runs inside the temp folder with plain file names: the converter cannot
    // open paths with non-ASCII folder names on Windows.
    execFile(bin, args, { cwd, ...converterUser(), env: converterEnv(), timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, _stdout, stderr) => {
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") return reject(new ApiError(503, "DWG conversion is not available on this server yet."));
      if (err && err.killed) return reject(new ApiError(504, "The drawing took too long to convert."));
      // dwg2dxf returns non-zero for warnings too; the output file decides.
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stderr: String(stderr ?? "") });
    });
  });
}

/** The oldest LibreDWG whose output the structural assistant was tested on. */
export const MIN_LIBREDWG = [0, 15];

/**
 * True when `dwg2dxf --version` names a release older than MIN_LIBREDWG.
 * LibreDWG 0.13.3 (what a distribution's package manager installs) was tried on
 * 116 real drawings: 21 came out empty and 24 with most of their lines missing —
 * a plan read in part is worse than a refusal, so such a converter is not used.
 * A build that prints no version (the Windows release) is accepted.
 */
export function converterTooOld(versionOutput: string): boolean {
  const m = /(\d+)\.(\d+)(?:\.\d+)?/.exec(versionOutput);
  if (!m) return false;
  const major = Number(m[1]), minor = Number(m[2]);
  return major < MIN_LIBREDWG[0] || (major === MIN_LIBREDWG[0] && minor < MIN_LIBREDWG[1]);
}

// asked once per converter path
const tooOld = new Map<string, Promise<boolean>>();
function isTooOld(bin: string): Promise<boolean> {
  let p = tooOld.get(bin);
  if (!p) {
    p = new Promise<boolean>((resolve) => {
      execFile(bin, ["--version"], { ...converterUser(), env: converterEnv(), timeout: 15_000, windowsHide: true }, (_err, stdout, stderr) => resolve(converterTooOld(`${stdout ?? ""} ${stderr ?? ""}`)));
    });
    tooOld.set(bin, p);
  }
  return p;
}

export const DXF_MAX_BYTES = 40 * 1024 * 1024; // 40 MB
/** Does the text start as a DXF file does ("0 / SECTION")? */
export function looksLikeDxf(buf: Buffer): boolean {
  return /^\uFEFF?\s*0\s*\r?\n\s*SECTION\s*\r?\n/.test(buf.subarray(0, 64).toString("latin1").replace(/^\xEF\xBB\xBF/, ""));
}

/**
 * DXF → DWG with LibreDWG's `dxf2dwg`, for the sheets the structural assistant makes: the browser writes the DXF,
 * the server only repacks it. Nothing is stored. LibreDWG calls its DWG writer experimental: the result is checked
 * to be a DWG before it is sent, and when the program is missing or fails the caller is told so (the DXF it already
 * has opens in every CAD program).
 */
export async function convertDxfToDwg(buf: Buffer, bin = process.env.DXF2DWG_PATH || "dxf2dwg", member = false): Promise<Buffer> {
  if (!buf?.length) throw new ApiError(400, "No file received.");
  if (buf.length > DXF_MAX_BYTES) throw new ApiError(413, "The drawing is larger than 40 MB.");
  if (!looksLikeDxf(buf)) throw new ApiError(400, "This is not a DXF file.");
  const release = await slot(member);
  let dir: string | null = null;
  try {
    dir = await mkdtemp(path.join(tmpdir(), "clinka-dxf-"));
    try {
      await writeFile(path.join(dir, "in.dxf"), buf);
    } catch {
      throw new ApiError(503, "The converter is busy. Please try again in a minute.");
    }
    await handOver(dir);
    await run(bin, ["-y", "-o", "out.dwg", "in.dxf"], dir);
    let dwg: Buffer;
    try {
      dwg = await readOutput(path.join(dir, "out.dwg"));
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(422, "The drawing could not be written as DWG. Use the DXF file: it opens in AutoCAD.");
    }
    if (dwg.length < 1000 || !dwgVersion(dwg)) throw new ApiError(422, "The drawing could not be written as DWG. Use the DXF file: it opens in AutoCAD.");
    return dwg;
  } finally {
    release();
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function convertDwgToDxf(buf: Buffer, bin = process.env.DWG2DXF_PATH || "dwg2dxf", member = false): Promise<Buffer> {
  if (!buf?.length) throw new ApiError(400, "No file received.");
  if (buf.length > DWG_MAX_BYTES) throw new ApiError(413, "The drawing is larger than 40 MB.");
  if (!dwgVersion(buf)) throw new ApiError(400, "This is not an AutoCAD DWG file (or its version is not supported).");
  // an old converter reads real drawings in part: the same answer as no converter at all
  if (await isTooOld(bin)) throw new ApiError(503, "DWG conversion is not available on this server yet.");

  const release = await slot(member);
  let dir: string | null = null;
  try {
    dir = await mkdtemp(path.join(tmpdir(), "clinka-dwg-"));
    const output = path.join(dir, "out.dxf");
    try {
      await writeFile(path.join(dir, "in.dwg"), buf);
    } catch {
      // e.g. the server's disk is full
      throw new ApiError(503, "The converter is busy. Please try again in a minute.");
    }
    await handOver(dir);
    await run(bin, ["-y", "-o", "out.dxf", "in.dwg"], dir);
    let dxf: Buffer;
    try {
      dxf = await readOutput(output);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(422, "The drawing could not be converted. Save it as DXF from AutoCAD and upload that.");
    }
    if (dxf.length < 200) throw new ApiError(422, "The drawing could not be converted. Save it as DXF from AutoCAD and upload that.");
    return dxf;
  } finally {
    release();
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
