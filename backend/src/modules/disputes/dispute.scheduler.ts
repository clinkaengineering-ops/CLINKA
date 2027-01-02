import { autoApproveProjects, autoEscalateDisputes } from "../../scripts/disputeCron";

const HOUR = 60 * 60 * 1000;
let timer: NodeJS.Timeout | undefined;

/** Work the client did not answer within the review days is approved, and its engineer paid, only when this says so. */
export const autoApprovalOn = () => process.env.AUTO_APPROVE_UNANSWERED_WORK === "true";

export async function runDisputeJobs() {
  // disputes first: one that is due to the admin is never read as silence
  await autoEscalateDisputes();
  if (autoApprovalOn()) await autoApproveProjects();
}

export function startDisputeScheduler() {
  console.log(`⏰ Starting dispute scheduler (approval of unanswered work: ${autoApprovalOn() ? "on" : "off"})...`);
  const run = () => runDisputeJobs().catch((error) => console.error("❌ Scheduled dispute jobs failed:", error));
  void run();
  timer = setInterval(run, HOUR);
}

export function stopDisputeScheduler() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
