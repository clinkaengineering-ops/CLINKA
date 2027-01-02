import type { Request } from "express";
import { logSystemEvent } from "./auditLogger";

/** As it will be stored: dates and amounts become text. */
const plain = (v: unknown) => (v == null ? undefined : JSON.parse(JSON.stringify(v)));

/** One row in the audit log for a money action or an administrator's change: who, from where, the values before and after. */
export async function trail(
  req: Request & { user?: { userId: string; role: string } },
  action: string,
  targetType: string,
  targetId: string | number,
  beforeState?: unknown,
  afterState?: unknown,
) {
  await logSystemEvent({
    actorId: req.user?.userId ?? null,
    actorRole: req.user?.role ?? "ADMIN",
    action,
    targetType,
    targetId: String(targetId),
    beforeState: plain(beforeState),
    afterState: plain(afterState),
    ipAddress: req.ip,
    userAgent: req.get?.("User-Agent"),
  });
}
