import { beforeEach, describe, expect, it } from "vitest";
import { beyondKept, projectId, projectToRestore, setOpenProject, setRestoring, type ProjectMeta } from "./projectStore";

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
