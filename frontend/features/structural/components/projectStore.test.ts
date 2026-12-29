import { beforeEach, describe, expect, it } from "vitest";
import { beyondKept, savedElsewhere, projectId, projectToRestore, setOpenProject, setRestoring, sizeMark, type ProjectMeta } from "./projectStore";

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

  it("P-274: a page left on an older save does not write over a later one", () => {
    // this tab read the save of 10; another has written at 20 since
    expect(savedElsewhere(p("a", 20), 10)).toBe(true);
    // its own last save, a first save, and a project begun again from its file
    expect(savedElsewhere(p("a", 20), 20)).toBe(false);
    expect(savedElsewhere(undefined, 10)).toBe(false);
    expect(savedElsewhere(p("a", 20), null)).toBe(false);
  });
});
