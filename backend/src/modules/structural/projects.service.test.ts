/** A project kept on the account is its owner's alone, and later work is never written over. */
import db from "../../config/db";
import { getPart, listProjects, MAX_PART_BYTES, MAX_PROJECTS, openPlace, partOf, putPart, removeProject } from "./projects.service";

jest.mock("../../config/db", () => ({ __esModule: true, default: {} }));

type Row = Record<string, any>;
let rows: Row[];
const matches = (r: Row, w: Row = {}): boolean =>
  Object.entries(w).every(([k, v]) => {
    if (k === "userId_key") return r.userId === v.userId && r.key === v.key;
    if (v && typeof v === "object" && "not" in v) return v.not === null ? r[k] != null : r[k] !== v.not;
    if (v && typeof v === "object" && "lte" in v) return r[k] <= v.lte;
    return r[k] === v;
  });
const pick = (r: Row | undefined, select?: Row) => (r ? (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : { ...r }) : null);

beforeEach(() => {
  rows = [];
  (db as unknown as Row).structuralProject = {
    findMany: async (a: Row) => rows.filter((r) => matches(r, a.where)).map((r) => pick(r, a.select)),
    findUnique: async (a: Row) => pick(rows.find((r) => matches(r, a.where)), a.select),
    findFirst: async (a: Row) => pick(rows.find((r) => matches(r, a.where)), a.select),
    count: async (a: Row) => rows.filter((r) => matches(r, a.where)).length,
    aggregate: async (a: Row) => ({ _sum: { bytes: rows.filter((r) => matches(r, a.where)).reduce((s, r) => s + r.bytes, 0) } }),
    upsert: async (a: Row) => {
      const had = rows.find((r) => matches(r, a.where));
      if (had) return pick(had, a.select);
      const made = { id: rows.length + 1, sheet: "", project: "", drawing: null, drawingMark: null, state: null, bytes: 0, ...a.create };
      rows.push(made);
      return pick(made, a.select);
    },
    updateMany: async (a: Row) => { const hit = rows.filter((r) => matches(r, a.where)); hit.forEach((r) => Object.assign(r, a.data)); return { count: hit.length }; },
    deleteMany: async (a: Row) => { const n = rows.length; rows = rows.filter((r) => !matches(r, a.where)); return { count: n - rows.length }; },
  };
});

const keep = async (user: string, key: string, at: number, state = "state") => {
  const place = (await openPlace(user, { key, name: key, project: "Villa" }))!;
  await putPart(user, place.id, "drawing", Buffer.from("drawing"), { mark: "m1" });
  await putPart(user, place.id, "state", Buffer.from(state), { savedAt: at });
  return place.id;
};

it("comes back as it was sent, and is listed once both parts are there", async () => {
  const place = (await openPlace("me", { key: "a.dxf:10", name: "a.dxf", sheet: "ground", project: "Villa" }))!;
  await putPart("me", place.id, "drawing", Buffer.from([0, 1, 255]), { mark: "m1" });
  expect(await listProjects("me")).toEqual([]);
  await putPart("me", place.id, "state", Buffer.from("s"), { savedAt: 5000 });
  expect(await listProjects("me")).toMatchObject([{ key: "a.dxf:10", drawingMark: "m1", sheet: "ground", project: "Villa", bytes: 4 }]);
  expect([...(await getPart("me", place.id, "drawing"))]).toEqual([0, 1, 255]);
  expect(await openPlace("me", { key: "a.dxf:10", name: "a.dxf", project: "Renamed" })).toMatchObject({ id: place.id, project: "Renamed" });
});

it("another account cannot list it, read it, write on it or delete it", async () => {
  const id = await keep("me", "a.dxf:10", 5000);
  expect(await listProjects("other")).toEqual([]);
  for (const part of ["drawing", "state"] as const) await expect(getPart("other", id, part)).rejects.toMatchObject({ statusCode: 404 });
  await expect(putPart("other", id, "state", Buffer.from("x"), { savedAt: 9000 })).rejects.toMatchObject({ statusCode: 404 });
  await expect(removeProject("other", id)).rejects.toMatchObject({ statusCode: 404 });
  expect((await getPart("me", id, "state")).toString()).toBe("state");
  // the same file on two accounts is two projects
  expect(await keep("other", "a.dxf:10", 1)).not.toBe(id);
});

it("an older page does not write over later work", async () => {
  const id = await keep("me", "a.dxf:10", 5000, "later");
  await expect(putPart("me", id, "state", Buffer.from("older"), { savedAt: 4000 })).rejects.toMatchObject({ statusCode: 409 });
  expect((await getPart("me", id, "state")).toString()).toBe("later");
});

it("is bounded: the size of a part, the number of projects, the space of an account", async () => {
  const id = await keep("me", "a.dxf:10", 5000);
  await expect(putPart("me", id, "drawing", Buffer.alloc(MAX_PART_BYTES + 1), {})).rejects.toMatchObject({ statusCode: 413 });
  await expect(putPart("me", id, "drawing", Buffer.alloc(0), {})).rejects.toMatchObject({ statusCode: 400 });
  rows.push({ id: 900, userId: "me", key: "big", bytes: 299 * 1024 * 1024 });
  await expect(putPart("me", id, "drawing", Buffer.alloc(2 * 1024 * 1024), {})).rejects.toMatchObject({ statusCode: 413 });
  rows = Array.from({ length: MAX_PROJECTS }, (_, k) => ({ id: k + 1, userId: "me", key: `k${k}`, bytes: 1 }));
  await expect(openPlace("me", { key: "one more", name: "x" })).rejects.toMatchObject({ statusCode: 409 });
  expect(() => partOf("password")).toThrow();
});

it("deleted, it is gone", async () => {
  const id = await keep("me", "a.dxf:10", 5000);
  await removeProject("me", id);
  await expect(getPart("me", id, "state")).rejects.toMatchObject({ statusCode: 404 });
});
