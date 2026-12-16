import { describe, expect, it } from "vitest";
import { getProjectStage } from "./projectStage";

describe("getProjectStage", () => {
  it("open project: client chooses, engineer waits", () => {
    const s = getProjectStage({ status: "OPEN", paymentStatus: null });
    expect(s.current).toBe("hire");
    expect(s.turn).toBe("client");
    expect(s.steps[0].state).toBe("done");
    expect(s.steps[1].state).toBe("current");
  });

  it("engineer accepted but not paid: client must pay, engineer must not start", () => {
    const s = getProjectStage({ status: "IN_PROGRESS", paymentStatus: "PENDING" });
    expect(s.current).toBe("payment");
    expect(s.turn).toBe("client");
    expect(s.engineerMustWait).toBe(true);
    expect(s.todoKey.engineer).toBe("stage.payment.engineer");
  });

  it("no payment record yet is treated as unpaid", () => {
    expect(getProjectStage({ status: "IN_PROGRESS", paymentStatus: null }).current).toBe("payment");
  });

  it("transfer proof under review: nobody's turn", () => {
    const s = getProjectStage({ status: "IN_PROGRESS", paymentStatus: "PENDING", manualPaymentPending: true });
    expect(s.current).toBe("payment");
    expect(s.turn).toBe("none");
    expect(s.todoKey.client).toBe("stage.paymentReview.client");
  });

  it("paid: engineer works", () => {
    const s = getProjectStage({ status: "IN_PROGRESS", paymentStatus: "FUNDED" });
    expect(s.current).toBe("work");
    expect(s.turn).toBe("engineer");
    expect(s.engineerMustWait).toBe(false);
  });

  it("revision requested: engineer's turn", () => {
    const s = getProjectStage({ status: "REVISION_REQUESTED", paymentStatus: "FUNDED" });
    expect(s.current).toBe("work");
    expect(s.todoKey.engineer).toBe("stage.revision.engineer");
  });

  it("delivered: client reviews", () => {
    const s = getProjectStage({ status: "SUBMITTED_FOR_REVIEW", paymentStatus: "FUNDED" });
    expect(s.current).toBe("review");
    expect(s.turn).toBe("client");
  });

  it("completed without a review asks the client to rate", () => {
    const s = getProjectStage({ status: "COMPLETED", paymentStatus: "RELEASED", hasReview: false });
    expect(s.current).toBe("rating");
  });

  it("completed with a review (or unknown) is done", () => {
    expect(getProjectStage({ status: "COMPLETED", paymentStatus: "RELEASED", hasReview: true }).current).toBe("done");
    expect(getProjectStage({ status: "COMPLETED", paymentStatus: "RELEASED" }).current).toBe("done");
  });

  it("cancelled or refunded", () => {
    expect(getProjectStage({ status: "CANCELLED", paymentStatus: null }).current).toBe("cancelled");
    expect(getProjectStage({ status: "IN_PROGRESS", paymentStatus: "REFUNDED" }).current).toBe("cancelled");
  });
});
