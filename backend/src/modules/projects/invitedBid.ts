import type { Prisma } from "../../generated/prisma/client";
import ApiError from "../../utils/ApiError";

/** Marks the bid written for an accepted invitation; no engineer's own bid has this text. */
export const INVITED_BID = "Direct invitation accepted";

/**
 * The whole site knows a project's engineer by its accepted bid: delivering, the project's page, the chat, disputes,
 * reviews. An accepted invitation wrote none, so the client paid and the engineer could not deliver. It is written
 * here at the project's budget, which is what the client is charged for an invitation.
 */
export async function ensureInvitedEngineerBid(tx: Prisma.TransactionClient, projectId: string) {
  await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
  const accepted = await tx.bid.findFirst({ where: { projectId, status: "ACCEPTED" } });
  if (accepted) return accepted;

  const invitation = await tx.projectInvitation.findFirst({ where: { projectId, status: "ACCEPTED" } });
  if (!invitation) return null;
  const [profile, project] = await Promise.all([
    tx.engineerProfile.findUnique({ where: { userId: invitation.engineerId }, select: { id: true } }),
    tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { budget: true } }),
  ]);
  if (!profile) throw new ApiError(400, "Complete your engineer profile before accepting an invitation");

  return tx.bid.create({
    data: {
      projectId,
      engineerId: profile.id,
      price: project.budget,
      duration: "-",
      description: INVITED_BID,
      status: "ACCEPTED",
    },
  });
}
