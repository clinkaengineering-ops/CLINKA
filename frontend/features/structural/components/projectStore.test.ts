import { beforeEach, describe, expect, it } from "vitest";
import { beyondKept, projectId, projectToRestore, setOpenProject, setRestoring, sizeMark, type ProjectMeta } from "./projectStore";

const p = (id: string, savedAt: number): ProjectMeta => ({ id, name: id, sheet: "", project: "", savedAt });

describe("the projects kept in the browser", () => {
  beforeEach(() => sessionStorage.clear());

  it("the oldest goes first, and never the one that is open", () => {
    const list = [p("a", 1), p("b", 2), p("c", 3), p("d", 4)];
    expect(beyondKept(list, "d", 2).map((x) => x.id)).toEqual(["a", "b"]);
    expect(beyondKept(list, "a", 2).map((x) => x.id)).toEqual(["b", "c"]);
    expect(beyondKept(list, "a", 6)).toEqual([]);
  });

  it("a file changed since is another project", () => {
    expect(projectId("m.dxf", 10)).not.toBe(projectId("m.dxf", 11));
  });

  it("a PDF read at another scale keeps its answers apart; a DXF, and a PDF saved before its layers were read, keep their name", () => {
    const d = (w: number, layers: string[]) => ({ layers, bounds: { min: { x: 0, y: 0 }, max: { x: w, y: 9000 } } });
    expect(sizeMark("a.pdf", d(10000, ["0", "win"]))).not.toBe(sizeMark("a.pdf", d(8600, ["0", "win"])));
    expect(sizeMark("a.pdf + b.pdf", d(8600, ["PDF", "PDF-TEXT"]))).toBe("");
    expect(sizeMark("m.dxf", d(8600, ["0"]))).toBe("");
  });

  it("a refresh comes back to the project that was open", () => {
    expect(projectToRestore()).toBeNull();
    setOpenProject("m.dxf:10");
    expect(projectToRestore()).toBe("m.dxf:10");
  });

  it("a project whose opening froze the page is not opened by itself again", () => {
    setOpenProject("m.dxf:10");
    setRestoring(true);
    // refreshed once more while it was opening: it still comes back
    expect(projectToRestore()).toBe("m.dxf:10");
    setRestoring(true);
    expect(projectToRestore()).toBeNull();
    // …and the tab is free again
    expect(projectToRestore()).toBeNull();
    setOpenProject("m.dxf:10");
    expect(projectToRestore()).toBe("m.dxf:10");
  });
});
