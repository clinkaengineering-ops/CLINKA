// The projects kept on an account, on a real database: bytes come back as they went, and the owner's are his alone.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import db from "../../config/db";
import { getPart, listProjects, openPlace, putPart, removeProject } from "./projects.service";

describe("Structural projects on the account", () => {
  const ids: string[] = [];
  before(async () => {
    for (const n of ["owner", "other"]) {
      const u = await db.user.create({ data: { email: `${n}_projects_${Date.now()}@test.com`, password: "x", name: n, role: "ENGINEER" } });
      ids.push(u.id);
    }
  });
  after(async () => { await db.user.deleteMany({ where: { id: { in: ids } } }); });

  it("keeps the bytes, tells owners apart, refuses an older state, and goes with the account", async () => {
    const [owner, other] = ids, drawing = Buffer.from(Array.from({ length: 5000 }, (_, k) => k % 256));
    const place = (await openPlace(owner, { key: "a.dxf:1", name: "a.dxf", project: "فيلا" }))!;
    await putPart(owner, place.id, "drawing", drawing, { mark: "m" });
    await putPart(owner, place.id, "state", Buffer.from("later"), { savedAt: 2000 });
    assert.ok((await getPart(owner, place.id, "drawing")).equals(drawing));
    const list = await listProjects(owner);
    assert.equal(list.length, 1);
    assert.equal(list[0].project, "فيلا");
    assert.equal(list[0].bytes, 5005);

    await assert.rejects(putPart(owner, place.id, "state", Buffer.from("older"), { savedAt: 1000 }), /later version/);
    assert.equal((await listProjects(other)).length, 0);
    await assert.rejects(getPart(other, place.id, "state"), /not found/i);
    await assert.rejects(removeProject(other, place.id), /not found/i);

    // the same file on the other account is another project
    assert.notEqual((await openPlace(other, { key: "a.dxf:1", name: "a.dxf" }))!.id, place.id);
    await db.user.delete({ where: { id: other } });
    assert.equal(await db.structuralProject.count({ where: { userId: other } }), 0);
  });
});
