import db from "../../config/db";
import ApiError from "../../utils/ApiError";

/**
 * The copy of a structural project on the engineer's account, kept only when they ask for it: the same two records the
 * browser has (the drawing as read, and everything said and done), packed by the page. The server does not look inside.
 * Every query carries the owner's id, so another account's project is simply not there.
 */
export const MAX_PROJECTS = 50;
/** one packed part */
export const MAX_PART_BYTES = 15 * 1024 * 1024;
/** everything of one account */
export const MAX_ACCOUNT_BYTES = 300 * 1024 * 1024;

const PARTS = ["drawing", "state"] as const;
export type Part = (typeof PARTS)[number];
export const partOf = (v: unknown): Part => {
  if (!PARTS.includes(v as Part)) throw new ApiError(404, "Not found");
  return v as Part;
};

const meta = { id: true, key: true, name: true, sheet: true, project: true, savedAt: true, drawingMark: true, bytes: true } as const;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export const listProjects = (userId: string) =>
  // (one whose two parts did not both arrive cannot be opened: it is not offered)
  db.structuralProject.findMany({ where: { userId, drawing: { not: null }, state: { not: null } }, select: meta, orderBy: { savedAt: "desc" } });

/** The project's place on the account, made when it is not there yet. */
export async function openPlace(userId: string, input: { key?: unknown; name?: unknown; sheet?: unknown; project?: unknown }) {
  const key = text(input.key, 400), name = text(input.name, 300);
  if (!key || !name) throw new ApiError(400, "Project key and name are required");
  const said = { name, sheet: text(input.sheet, 300), project: text(input.project, 300) };
  const now = await db.structuralProject.findUnique({ where: { userId_key: { userId, key } }, select: meta });
  if (now) {
    await db.structuralProject.updateMany({ where: { id: now.id, userId }, data: said });
    return { ...now, ...said };
  }
  if ((await db.structuralProject.count({ where: { userId } })) >= MAX_PROJECTS) {
    throw new ApiError(409, `The account holds ${MAX_PROJECTS} projects at most: delete one first`);
  }
  // (two tabs at once: the second finds the first's)
  return db.structuralProject.upsert({ where: { userId_key: { userId, key } }, create: { userId, key, ...said, savedAt: new Date(0) }, update: {}, select: meta });
}

/**
 * One part. The state carries the time it was saved in the browser: one older than what the account has is refused, so that
 * a page left open on another device does not write over later work.
 */
export async function putPart(userId: string, id: number, part: Part, body: Buffer, info: { mark?: unknown; savedAt?: unknown }) {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new ApiError(400, "Nothing was sent");
  if (body.length > MAX_PART_BYTES) throw new ApiError(413, "The project is too large to keep on the account");
  const row = await db.structuralProject.findFirst({ where: { id, userId }, select: { id: true, savedAt: true, bytes: true } });
  if (!row) throw new ApiError(404, "Project not found");

  const used = await db.structuralProject.aggregate({ where: { userId, id: { not: id } }, _sum: { bytes: true } });
  if ((used._sum.bytes ?? 0) + row.bytes + body.length > MAX_ACCOUNT_BYTES) throw new ApiError(413, "The account's space is full: delete a project first");

  const other = part === "drawing" ? "state" : "drawing";
  const kept = await db.structuralProject.findFirst({ where: { id, userId }, select: { [other]: true } as { drawing?: true; state?: true } });
  const bytes = body.length + ((kept as Record<string, Uint8Array | null> | null)?.[other]?.length ?? 0), data = new Uint8Array(body);
  if (part === "drawing") {
    await db.structuralProject.updateMany({ where: { id, userId }, data: { drawing: data, drawingMark: text(info.mark, 80) || null, bytes } });
    return { savedAt: row.savedAt };
  }
  const savedAt = new Date(Number(info.savedAt));
  if (Number.isNaN(savedAt.getTime()) || savedAt.getTime() <= 0) throw new ApiError(400, "The time it was saved is required");
  const wrote = await db.structuralProject.updateMany({
    where: { id, userId, savedAt: { lte: savedAt } },
    data: { state: data, savedAt, bytes },
  });
  if (wrote.count === 0) throw new ApiError(409, "A later version of this project is on the account");
  return { savedAt };
}

export async function getPart(userId: string, id: number, part: Part): Promise<Buffer> {
  const row = (await db.structuralProject.findFirst({ where: { id, userId }, select: { [part]: true } as { drawing?: true; state?: true } })) as Record<string, Uint8Array | null> | null;
  const data = row?.[part];
  if (!data) throw new ApiError(404, "Project not found");
  return Buffer.from(data);
}

export async function removeProject(userId: string, id: number) {
  const gone = await db.structuralProject.deleteMany({ where: { id, userId } });
  if (gone.count === 0) throw new ApiError(404, "Project not found");
}
