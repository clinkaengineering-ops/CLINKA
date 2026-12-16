// Where a project is in its life, and what each side must do next.
// One source of truth for the step tracker on the project page and in chat,
// so the client and the engineer always see the same story from their side.

export type ProjectStepId = "posted" | "hire" | "payment" | "work" | "review" | "rating";
export type StepState = "done" | "current" | "upcoming";
export type Viewer = "client" | "engineer";

export interface StageInput {
  status: string;
  /** PENDING | FUNDED | RELEASED | REFUNDED, or null when no payment exists yet */
  paymentStatus: string | null;
  /** The client uploaded a bank/wallet transfer proof that admins have not checked yet */
  manualPaymentPending?: boolean;
  /** undefined = unknown (e.g. in chat); the rating step then follows the status */
  hasReview?: boolean;
  /** When the client's review window ends after a delivery (auto-approval) */
  reviewDeadline?: string | null;
}

export interface StageResult {
  steps: { id: ProjectStepId; state: StepState }[];
  current: ProjectStepId | "done" | "cancelled";
  /** i18n key of "what you need to do now", per viewer */
  todoKey: { client: string; engineer: string };
  /** whose turn it is: used to colour the box (action needed vs waiting) */
  turn: Viewer | "none";
  /** the engineer must NOT start yet (no payment secured) */
  engineerMustWait: boolean;
}

const ORDER: ProjectStepId[] = ["posted", "hire", "payment", "work", "review", "rating"];

function build(current: ProjectStepId | "done"): StageResult["steps"] {
  const idx = current === "done" ? ORDER.length : ORDER.indexOf(current);
  return ORDER.map((id, i) => ({ id, state: i < idx ? "done" : i === idx ? "current" : "upcoming" }));
}

export function getProjectStage(input: StageInput): StageResult {
  const { status, paymentStatus, manualPaymentPending, hasReview } = input;
  const funded = paymentStatus === "FUNDED" || paymentStatus === "RELEASED";

  if (status === "CANCELLED" || paymentStatus === "REFUNDED") {
    return {
      steps: build("hire").map((s) => (s.state === "current" ? { ...s, state: "upcoming" } : s)),
      current: "cancelled",
      todoKey: { client: "stage.cancelled.client", engineer: "stage.cancelled.engineer" },
      turn: "none",
      engineerMustWait: false,
    };
  }

  // 1–2. Still choosing an engineer.
  if (status === "OPEN" || status === "CLOSED") {
    return {
      steps: build("hire"),
      current: "hire",
      todoKey: { client: "stage.hire.client", engineer: "stage.hire.engineer" },
      turn: "client",
      engineerMustWait: true,
    };
  }

  // 3. Engineer chosen, money not secured yet.
  if (!funded && (status === "IN_PROGRESS" || status === "AWAITING_PAYMENT")) {
    if (manualPaymentPending) {
      return {
        steps: build("payment"),
        current: "payment",
        todoKey: { client: "stage.paymentReview.client", engineer: "stage.paymentReview.engineer" },
        turn: "none",
        engineerMustWait: true,
      };
    }
    return {
      steps: build("payment"),
      current: "payment",
      todoKey: { client: "stage.payment.client", engineer: "stage.payment.engineer" },
      turn: "client",
      engineerMustWait: true,
    };
  }

  // 4. Paid: engineer works (or fixes a requested revision).
  if (status === "IN_PROGRESS" || status === "AWAITING_PAYMENT") {
    return {
      steps: build("work"),
      current: "work",
      todoKey: { client: "stage.work.client", engineer: "stage.work.engineer" },
      turn: "engineer",
      engineerMustWait: false,
    };
  }
  if (status === "REVISION_REQUESTED") {
    return {
      steps: build("work"),
      current: "work",
      todoKey: { client: "stage.revision.client", engineer: "stage.revision.engineer" },
      turn: "engineer",
      engineerMustWait: false,
    };
  }

  // 5. Delivered: client reviews.
  if (status === "SUBMITTED_FOR_REVIEW" || status === "AWAITING_APPROVAL") {
    return {
      steps: build("review"),
      current: "review",
      todoKey: { client: "stage.review.client", engineer: "stage.review.engineer" },
      turn: "client",
      engineerMustWait: false,
    };
  }

  // 6. Approved & paid out: client rates the engineer.
  if (status === "COMPLETED" && hasReview === false) {
    return {
      steps: build("rating"),
      current: "rating",
      todoKey: { client: "stage.rating.client", engineer: "stage.rating.engineer" },
      turn: "client",
      engineerMustWait: false,
    };
  }

  return {
    steps: build("done"),
    current: "done",
    todoKey: { client: "stage.done.client", engineer: "stage.done.engineer" },
    turn: "none",
    engineerMustWait: false,
  };
}
