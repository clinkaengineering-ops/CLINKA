// A project's record as bytes, and back exactly as it was. JSON alone is not enough: the sheets of a drawing are found by
// identity — the same object in two places must come back as ONE object — and a record holds undefined, maps, sets, dates
// and numbers JSON has no word for. What is in one place only is written where it is; what is shared goes in a table.

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
interface Packed { v: 1; shared: Json[]; root: Json }

const isObject = (v: unknown): v is object => typeof v === "object" && v !== null;
const VIEWS = { Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array } as const;
const toText = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const toBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function toPacked(root: unknown): Packed {
  // how many places each object is in
  const seen = new Map<object, number>(), stack: unknown[] = [root];
  while (stack.length) {
    const v = stack.pop();
    if (!isObject(v)) continue;
    const n = seen.get(v) ?? 0;
    seen.set(v, n + 1);
    if (n) continue;
    if (v instanceof Map) for (const [a, b] of v) stack.push(a, b);
    else if (v instanceof Set || Array.isArray(v)) for (const a of v) stack.push(a);
    else if (!ArrayBuffer.isView(v) && !(v instanceof Date)) for (const a of Object.values(v)) stack.push(a);
  }
  const shared: Json[] = [], at = new Map<object, number>();
  const body = (v: object): Json => {
    if (v instanceof Date) return { $t: "date", v: v.getTime() };
    if (v instanceof Map) return { $t: "map", v: [...v].map(([a, b]) => [write(a), write(b)]) };
    if (v instanceof Set) return { $t: "set", v: [...v].map(write) };
    if (ArrayBuffer.isView(v)) {
      const name = v.constructor.name;
      if (!(name in VIEWS)) throw new Error(`cannot keep a ${name}`);
      return { $t: name, v: toText(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
    }
    if (Array.isArray(v)) return Array.from(v, write); // (a hole becomes undefined)
    const keys = Object.entries(v);
    // (a key of its own that looks like one of these marks)
    if (keys.some(([k]) => k === "$t" || k === "$r")) return { $t: "object", v: keys.map(([k, x]) => [k, write(x)]) };
    return Object.fromEntries(keys.map(([k, x]) => [k, write(x)]));
  };
  const write = (v: unknown): Json => {
    if (v === undefined) return { $t: "undefined" };
    if (typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0))) return { $t: "number", v: Object.is(v, -0) ? "-0" : String(v) };
    if (!isObject(v)) {
      if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
      throw new Error(`cannot keep a ${typeof v}`);
    }
    if (seen.get(v)! < 2) return body(v);
    let i = at.get(v);
    if (i === undefined) { i = shared.length; at.set(v, i); shared.push(null); shared[i] = body(v); }
    return { $r: i };
  };
  const packedRoot = write(root);
  return { v: 1, shared, root: packedRoot };
}

export function fromPacked(p: Packed): unknown {
  if (p?.v !== 1 || !Array.isArray(p.shared)) throw new Error("not a project");
  const made = new Map<number, unknown>();
  const read = (j: Json, place?: number): unknown => {
    const keep = <T>(v: T): T => { if (place !== undefined) made.set(place, v); return v; };
    if (!isObject(j)) return j;
    if (Array.isArray(j)) { const a: unknown[] = keep([]); for (const x of j) a.push(read(x)); return a; }
    if (typeof j.$r === "number") { if (!made.has(j.$r)) read(p.shared[j.$r], j.$r); return made.get(j.$r); }
    if (typeof j.$t === "string") {
      const v = j.v;
      if (j.$t === "undefined") return undefined;
      if (j.$t === "number") return Number(v);
      if (j.$t === "date") return keep(new Date(v as number));
      if (j.$t === "map") { const m = keep(new Map()); for (const [a, b] of v as Json[][]) m.set(read(a), read(b)); return m; }
      if (j.$t === "set") { const s = keep(new Set()); for (const a of v as Json[]) s.add(read(a)); return s; }
      if (j.$t === "object") { const o: Record<string, unknown> = keep({}); for (const [k, x] of v as [string, Json][]) o[k] = read(x); return o; }
      const View = VIEWS[j.$t as keyof typeof VIEWS];
      if (!View) throw new Error("not a project");
      return keep(new View(toBytes(v as string).buffer));
    }
    const o: Record<string, unknown> = keep({});
    for (const [k, x] of Object.entries(j)) if (k !== "__proto__") o[k] = read(x);
    return o;
  };
  return read(p.root);
}

const through = async (b: BlobPart, s: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(s as unknown as TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)).arrayBuffer());
export const pack = (v: unknown) => through(JSON.stringify(toPacked(v)), new CompressionStream("gzip"));
export const unpack = async (b: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<unknown> => fromPacked(JSON.parse(new TextDecoder().decode(await through(b, new DecompressionStream("gzip")))) as Packed);
