import type { Prisma } from "../../generated/prisma/client";

type Db = Pick<Prisma.TransactionClient, "conversation" | "message">;

/**
 * The project's chat belongs to the client and the engineer hired for it. It may have been opened by another engineer's
 * bid: that talk stays theirs, off the project, and the hired engineer gets a chat of their own. The row's engineer used to
 * be changed in place, and the new one read everything the other had written; an invited engineer was left outside.
 */
export async function giveProjectChatTo(tx: Db, p: { projectId: string; clientId: string; engineerId: string; invitationId?: number }) {
  const invitation = p.invitationId === undefined ? {} : { invitationId: p.invitationId };
  const now = await tx.conversation.findUnique({ where: { projectId: p.projectId } });
  if (now && now.engineerId === p.engineerId) {
    return tx.conversation.update({ where: { id: now.id }, data: invitation });
  }
  if (now) await tx.conversation.update({ where: { id: now.id }, data: { projectId: null, invitationId: null } });
  return tx.conversation.create({ data: { projectId: p.projectId, clientId: p.clientId, engineerId: p.engineerId, ...invitation } });
}

/**
 * In chats whose engineer was changed in place before that, what was said up to the last message of the engineer before
 * is not the present one's to read. The client, who was in both, reads it all.
 */
export async function hiddenUpTo(db: Db, conv: { id: number; clientId: string; engineerId: string }, userId: string): Promise<number> {
  if (conv.clientId === userId) return 0;
  const last = await db.message.findFirst({
    where: { conversationId: conv.id, senderId: { notIn: [conv.clientId, conv.engineerId] } },
    orderBy: { id: "desc" },
    select: { id: true },
  });
  return last?.id ?? 0;
}
