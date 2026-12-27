// Drawings placed far from their origin (P-167). The browser keeps a line's or a box's coordinates only up to 2^25 (33 km in
// millimetres) and draws nothing right beyond it, so such a plan showed empty. Only what is handed to the browser is
// brought near: the drawing, the layout, the saved edits and the exports keep the file's own coordinates.
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

export interface Offset { x: number; y: number }
const NONE: Offset = { x: 0, y: 0 };
/** mm: nearer than this everything is drawn as it is */
const FAR = 10_000_000;

/** What to take off the coordinates of a picture (y down, as in its viewBox) that starts here; nothing for an ordinary drawing. */
export function farOffset(v: { x: number; y: number }): Offset {
  if (!(Math.abs(v.x) > FAR || Math.abs(v.y) > FAR)) return NONE;
  return { x: Math.round(v.x / 1000) * 1000, y: Math.round(v.y / 1000) * 1000 };
}

export const nearBox = (v: { x: number; y: number; w: number; h: number }, o: Offset) => `${v.x - o.x} ${v.y - o.y} ${v.w} ${v.h}`;

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const numbers = (s: string) => (s.match(NUM) ?? []).map(Number);

/** A path: its absolute commands move, the relative ones stay. */
export function nearPath(d: string, o: Offset): string {
  // (the e of a number written 1e-7 is no command)
  return (d.match(/[a-df-z][^a-df-z]*/gi) ?? []).map((part, k) => {
    const c = part[0], n = numbers(part.slice(1));
    if (c === "H") return c + n.map((v) => v - o.x).join(" ");
    if (c === "V") return c + n.map((v) => v - o.y).join(" ");
    if (c === "A") return c + n.map((v, i) => (i % 7 === 5 ? v - o.x : i % 7 === 6 ? v - o.y : v)).join(" ");
    if ("MLTCSQ".includes(c)) return c + n.map((v, i) => v - (i % 2 ? o.y : o.x)).join(" ");
    // the first point of a path is absolute even when it is written small
    if (c === "m" && k === 0) return c + n.map((v, i) => (i === 0 ? v - o.x : i === 1 ? v - o.y : v)).join(" ");
    return part;
  }).join("");
}

const X = ["x", "x1", "x2", "cx"], Y = ["y", "y1", "y2", "cy"];

/** The same elements, drawn near the origin. Plain SVG elements only: a component's own drawing is not seen from here. */
export function brought(node: ReactNode, o: Offset): ReactNode {
  if (o.x === 0 && o.y === 0) return node;
  if (Array.isArray(node)) return node.map((n) => brought(n, o));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<Record<string, unknown>>, p = el.props, next: Record<string, unknown> = {};
  if (typeof el.type === "string") {
    const move = (keys: string[], by: number) => { for (const k of keys) if (p[k] !== undefined) next[k] = Number(p[k]) - by; };
    move(X, o.x);
    move(Y, o.y);
    if (typeof p.points === "string") next.points = numbers(p.points).map((v, i) => v - (i % 2 ? o.y : o.x)).reduce((s, v, i) => s + (i === 0 ? "" : i % 2 ? "," : " ") + v, "");
    if (typeof p.d === "string") next.d = nearPath(p.d, o);
    // turned about a point of the plan
    if (typeof p.transform === "string") next.transform = p.transform.replace(/rotate\(([^)]*)\)/g, (all, inside: string) => { const [a, x, y] = numbers(inside); return x === undefined || y === undefined ? all : `rotate(${a} ${x - o.x} ${y - o.y})`; });
  }
  if (p.children !== undefined) {
    const c = brought(p.children as ReactNode, o);
    // several children are handed over one by one, as they were written: a list would ask each for a key
    return Array.isArray(c) && !(typeof p.children === "string") ? cloneElement(el, next, ...c) : cloneElement(el, next, c);
  }
  return cloneElement(el, next);
}
