/** PL-28: the forgotten-password form gives the same answer for an address with an account and one without. */
import db from "../../config/db";
import transporter from "../../config/mailer";
import { forgotPassword } from "./auth.service";

jest.mock("../../config/db", () => ({ __esModule: true, default: { user: { findUnique: jest.fn() } } }));
jest.mock("../../config/mailer", () => ({ __esModule: true, default: { sendMail: jest.fn().mockResolvedValue({ messageId: "1", accepted: [] }) } }));

const find = (db as any).user.findUnique as jest.Mock, send = transporter.sendMail as unknown as jest.Mock;
beforeEach(() => { jest.clearAllMocks(); process.env.JWT_SECRET = "forgot-test"; jest.spyOn(console, "log").mockImplementation(() => undefined); });

it("an address with no account gets no error and no mail; one with an account gets its mail", async () => {
  find.mockResolvedValue(null);
  await expect(forgotPassword("nobody@example.test")).resolves.toBeUndefined();
  expect(send).not.toHaveBeenCalled();
  find.mockResolvedValue({ id: "u", email: "a@example.test", password: "hash" });
  await expect(forgotPassword("a@example.test")).resolves.toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});
