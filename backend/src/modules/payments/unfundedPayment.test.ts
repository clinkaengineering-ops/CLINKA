import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import { initiateProjectCheckout } from "./payments.service";
import { isPayoutOutcomeUnknown } from "./paymob.payout.api";

jest.mock("../../config/db", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    payment: { update: jest.fn() },
    bid: { findFirst: jest.fn() },
    platformSettings: { findFirst: jest.fn() },
  },
}));
jest.mock("../exchange-rate", () => ({
  exchangeRateService: { convert: jest.fn().mockResolvedValue({ amountConverted: 5000, rateUsed: { rate: 50, provider: "MOCK", timestamp: new Date() } }) },
}));

const m = db as unknown as Record<string, Record<string, jest.Mock>>;

it("a payment confirmed while the checkout was opening stays confirmed", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p", clientId: "c", status: "IN_PROGRESS", budget: 100, payment: { id: 1, status: "PENDING" } });
  m.bid.findFirst.mockResolvedValue({ engineerId: 10, price: 100 });
  m.payment.update.mockRejectedValue(Object.assign(new Error("No record was found"), { code: "P2025" }));

  await expect(initiateProjectCheckout("c", "p", {})).rejects.toMatchObject({ statusCode: 409 });
  for (const [arg] of m.payment.update.mock.calls) expect(arg.where).toEqual({ id: 1, status: { in: ["PENDING", "REFUNDED"] } });
});

it("a transfer with no clear answer is not a failed one", () => {
  expect(isPayoutOutcomeUnknown(new TypeError("fetch failed"))).toBe(true);
  expect(isPayoutOutcomeUnknown(Object.assign(new ApiError(502, "x"), { outcomeUnknown: true }))).toBe(true);
  expect(isPayoutOutcomeUnknown(new ApiError(502, "National ID is not valid"))).toBe(false);
});
