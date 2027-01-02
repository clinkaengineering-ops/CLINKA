import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
vi.mock("@/lib/axios", () => ({ default: { get: (...a: unknown[]) => get(...a) } }));
import { fetchProjects } from "./project.api";

const some = (from: number, n: number) => ({ data: { data: Array.from({ length: n }, (_, i) => ({ id: `p${from + i}` })) } });

describe("the open projects, which the server sends a hundred at a time", () => {
  beforeEach(() => get.mockReset());
  it("are all fetched, each once", async () => {
    // (one was posted between the two: the last of the first page comes again)
    get.mockResolvedValueOnce(some(0, 100)).mockResolvedValueOnce(some(99, 41));
    const all = await fetchProjects({ q: "villa" });
    expect(all).toHaveLength(140);
    expect(get.mock.calls.map((c) => c[1].params)).toEqual([{ q: "villa", page: 1 }, { q: "villa", page: 2 }]);
  });
  it("one short page is the end", async () => {
    get.mockResolvedValueOnce(some(0, 3));
    expect(await fetchProjects()).toHaveLength(3);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it("a server that sends the same page again is not asked for ever", async () => {
    get.mockResolvedValue(some(0, 100));
    expect(await fetchProjects()).toHaveLength(100);
    expect(get).toHaveBeenCalledTimes(2);
  });
});