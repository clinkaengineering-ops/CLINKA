// Admin "messaging center": send one announcement to a group of users, as an
// email AND an in-app notification. Typical use: tell engineers about a new
// project. Emails are sent one by one in the background (the mailer has a rate
// limit), so the admin gets an immediate answer with the number of recipients.
import { z } from "zod";
import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import { getPublicClientUrl } from "../../config/clientUrl";
import { createNotification, type NotificationPrefs } from "../../utils/notifications";
import { notificationEmailHtml } from "../../utils/emailTemplate";
import { sendBrandedEmail } from "../../utils/sendEmail";
import type { Response, NextFunction } from "express";
import type { AuthRequest } from "../../middlewares/auth.middleware";
import ApiResponse from "../../utils/ApiResponse";
import { logSystemEvent } from "../../utils/auditLogger";
import { getContactWarnings } from "./admin.service";

export const broadcastSchema = z.object({
  audience: z.enum(["ENGINEERS", "CLIENTS", "ALL"]),
  /** Only for engineers: limit to one specialty. */
  specialty: z.enum(["CIVIL", "ARCHITECTURAL"]).optional(),
  subject: z.string().trim().min(3).max(120),
  message: z.string().trim().min(10).max(3000),
  /** Optional project to link to (e.g. a new project announcement). */
  projectId: z.string().trim().min(1).optional(),
  /** Send only to the admin's own inbox first, to check how it looks. */
  testOnly: z.boolean().optional(),
});

export type BroadcastInput = z.infer<typeof broadcastSchema>;

async function findRecipients(input: BroadcastInput) {
  const roleFilter =
    input.audience === "ENGINEERS"
      ? { role: "ENGINEER" as const, profile: { verificationStatus: "APPROVED" as const, ...(input.specialty ? { specialty: input.specialty } : {}) } }
      : input.audience === "CLIENTS"
        ? { role: "CLIENT" as const }
        : { role: { in: ["CLIENT" as const, "ENGINEER" as const] } };

  const users = await db.user.findMany({
    // Skip users who are currently suspended.
    where: { ...roleFilter, NOT: { ban: { is: { active: true } } } },
    select: { id: true, email: true, role: true, notificationPrefs: true },
  });
  // Project announcements respect engineers who turned "new projects" emails off.
  return users.filter((u) => {
    if (!input.projectId) return true;
    const prefs = (u.notificationPrefs ?? {}) as NotificationPrefs;
    return prefs.newProjectPosted !== false;
  });
}

/** How many people a broadcast would reach (shown before sending). */
export async function previewBroadcast(input: BroadcastInput) {
  const recipients = await findRecipients(input);
  return { recipients: recipients.length };
}

export async function startBroadcast(input: BroadcastInput, admin: { id: string; email?: string | null }) {
  let link: string | undefined;
  if (input.projectId) {
    const project = await db.project.findUnique({ where: { id: input.projectId }, select: { id: true } });
    if (!project) throw new ApiError(404, "Project not found");
    link = `/projects?id=${project.id}`;
  }
  const actionUrl = link ? `${getPublicClientUrl()}${link}` : getPublicClientUrl();
  const html = notificationEmailHtml({
    title: input.subject,
    body: input.message,
    actionUrl,
    actionLabel: link ? "عرض المشروع · View project" : "افتح CLINKA · Open CLINKA",
  });
  const text = `${input.subject}\n\n${input.message}\n\n${actionUrl}`;

  if (input.testOnly) {
    const me = await db.user.findUnique({ where: { id: admin.id }, select: { email: true } });
    if (!me?.email) throw new ApiError(400, "Your admin account has no email address");
    await sendBrandedEmail({ to: me.email, subject: input.subject, html, text });
    return { recipients: 1, test: true };
  }

  const recipients = await findRecipients(input);

  // Background: in-app notification + email per person, sequentially.
  void (async () => {
    let sent = 0;
    for (const r of recipients) {
      try {
        await createNotification(r.id, "ADMIN_ANNOUNCEMENT", input.subject, input.message, link, {
          force: true,
          skipEmail: true,
        });
        if (r.email && process.env.EMAIL_USER?.trim()) {
          await sendBrandedEmail({ to: r.email, subject: input.subject, html, text });
        }
        sent++;
      } catch (err) {
        console.error(`Broadcast to user ${r.id} failed:`, err instanceof Error ? err.message : err);
      }
    }
    console.log(`Admin broadcast "${input.subject}": delivered to ${sent}/${recipients.length}`);
  })();

  return { recipients: recipients.length, test: false };
}

// ── HTTP handlers ────────────────────────────────────────────────────────────

function parseBroadcast(body: unknown): BroadcastInput {
  const parsed = broadcastSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid broadcast");
  }
  return parsed.data;
}

export async function previewBroadcastController(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const data = await previewBroadcast(parseBroadcast(req.body));
    res.status(200).json(ApiResponse(200, "Broadcast preview", data));
  } catch (error) {
    next(error);
  }
}

export async function sendBroadcastController(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const input = parseBroadcast(req.body);
    const data = await startBroadcast(input, { id: req.user!.userId });
    await logSystemEvent({
      actorId: req.user!.userId,
      actorRole: "ADMIN",
      action: input.testOnly ? "admin.broadcast_test" : "admin.broadcast_sent",
      targetType: "Broadcast",
      targetId: input.projectId ?? input.audience,
      ipAddress: req.ip,
      userAgent: req.get("User-Agent"),
    });
    res.status(202).json(ApiResponse(202, "Broadcast started", data));
  } catch (error) {
    next(error);
  }
}

export async function getContactWarningsController(_req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const data = await getContactWarnings();
    res.status(200).json(ApiResponse(200, "Contact warnings", data));
  } catch (error) {
    next(error);
  }
}
