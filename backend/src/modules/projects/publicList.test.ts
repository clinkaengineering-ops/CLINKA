// What anyone may ask without an account: the open projects, and whether an address may register.
const findMany = jest.fn(), findUnique = jest.fn();
jest.mock("../../config/db", () => ({ __esModule: true, default: { project: { findMany: (...a: unknown[]) => findMany(...a) }, user: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import type { Request, Response } from "express";
import { getProjectsController } from "./project.controller";
import { getProjects, PROJECTS_PER_PAGE } from "./project.service";
import { checkRegistrationEmail } from "../auth/auth.service";

describe("the public project list", () => {
  beforeEach(() => findMany.mockReset().mockResolvedValue([]));
  const asked = async (page?: unknown) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as unknown as Response, next = jest.fn();
    await getProjectsController({ query: page === undefined ? {} : { page } } as unknown as Request, res, next);
    expect(next).not.toHaveBeenCalled();
    return findMany.mock.calls[0][0];
  };
  it("never answers with more than one page", async () => {
    expect(await asked()).toMatchObject({ where: { status: "OPEN" }, skip: 0, take: PROJECTS_PER_PAGE });
  });
  it("goes on where the page before it ended, in an order that does not change", async () => {
    await getProjects({ page: 3 });
    expect(findMany.mock.calls[0][0]).toMatchObject({ skip: 2 * PROJECTS_PER_PAGE, take: PROJECTS_PER_PAGE, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  });
  it.each(["0", "-2", "1.5", "x", "1e9", ["2", "3"]])("takes a page of %p as the first", async (page) => {
    expect((await asked(page)).skip).toBe(0);
  });
});

describe("whether an address may register", () => {
  it("does not say whose account it is", async () => {
    findUnique.mockResolvedValue({ googleId: null, role: "ADMIN", profile: null });
    expect(await checkRegistrationEmail("a@example.com")).toEqual({ status: "exists" });
  });
});