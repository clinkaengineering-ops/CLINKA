// DWG → DXF with LibreDWG's `dwg2dxf`, for the structural assistant.
// The browser cannot read DWG (a closed format), so it sends the file here,
// gets DXF bytes back and reads them itself. Nothing is stored: the file
// lives in a private temp folder only while it is converted.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
const waiting: (() => void)[] = [];
async function slot(): Promise<() => void> {
  if (running >= MAX_RUNNING) {
    if (waiting.length >= MAX_WAITING) throw new ApiError(503, "The converter is busy. Please try again in a minute.");
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  return () => {
    running--;
    waiting.shift()?.();
  };
}

function run(bin: string, args: string[], cwd: string): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Runs inside the temp folder with plain file names: the converter cannot
    // open paths with non-ASCII folder names on Windows.
    execFile(bin, args, { cwd, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, _stdout, stderr) => {
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") return reject(new ApiError(503, "DWG conversion is not available on this server yet."));
      if (err && err.killed) return reject(new ApiError(504, "The drawing took too long to convert."));
      // dwg2dxf returns non-zero for warnings too; the output file decides.
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stderr: String(stderr ?? "") });
    });
  });
}

export async function convertDwgToDxf(buf: Buffer, bin = process.env.DWG2DXF_PATH || "dwg2dxf"): Promise<Buffer> {
  if (!buf?.length) throw new ApiError(400, "No file received.");
  if (buf.length > DWG_MAX_BYTES) throw new ApiError(413, "The drawing is larger than 40 MB.");
  if (!dwgVersion(buf)) throw new ApiError(400, "This is not an AutoCAD DWG file (or its version is not supported).");

  const release = await slot();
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
    await run(bin, ["-y", "-o", "out.dxf", "in.dwg"], dir);
    let dxf: Buffer;
    try {
      dxf = await readFile(output);
    } catch {
      throw new ApiError(422, "The drawing could not be converted. Save it as DXF from AutoCAD and upload that.");
    }
    if (dxf.length < 200) throw new ApiError(422, "The drawing could not be converted. Save it as DXF from AutoCAD and upload that.");
    return dxf;
  } finally {
    release();
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
