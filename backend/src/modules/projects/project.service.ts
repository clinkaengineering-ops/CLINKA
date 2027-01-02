import { CreateProjectInput, UpdateProjectInput } from "./project.validation";
import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import { redactContactInfo } from "../messages/content.scanner";
import { assertProjectTransition } from "./project.status";
import {
  assertCanEditContent,
  assertCanToggleStatus,
  computePermissions,
  CONTENT_FIELDS,
} from "./project.editlock";

import { createNotification } from "../../utils/notifications";
import { assertUserNotBanned } from "../messages/ban.service";
import { deleteUploadFiles } from "../../config/upload";

export { markProjectFinished } from "./project.workflow.service";

export async function createProject(
  clientId: string,
  data: CreateProjectInput,
) {
  const client = await db.user.findUnique({ where: { id: clientId } });
  if (!client || client.role !== "CLIENT") {
    throw new ApiError(403, "Only clients can post projects");
  }

  const { title, description, budget, serviceType } = data;

  const project = await db.project.create({
    data: {
      clientId,
      title,
      description,
      budget,
      serviceType,
    },
  });

  notifyEngineersAboutNewProject(project).catch((err) => {
    console.error("Failed to notify engineers about new project:", err);
  });

  // Notify the client that their project was created successfully
  createNotification(
    clientId,
    "NEW_PROJECT_POSTED",
    "Project Posted Successfully",
    `Your project "${project.title}" has been successfully posted. You will receive an email when engineers start placing bids.`,
    `/projects/${project.id}`,
    { force: true }
  ).catch(console.error);

  return project;
}

async function notifyEngineersAboutNewProject(project: { id: string; title: string }) {
  const engineers = await db.user.findMany({
    where: {
      role: "ENGINEER",
      profile: { verificationStatus: "APPROVED" },
    },
    select: { id: true },
  });

  // Sequential on purpose: each notification awaits its email through the
  // shared Resend rate-limit queue (see config/mailer.ts).
  for (const eng of engineers) {
    await createNotification(
      eng.id,
      "NEW_PROJECT_POSTED",
      "New Project Posted",
      `A new project "${project.title}" was just posted. Submit your bid now!`,
      `/projects?id=${project.id}`,
    );
  }
}

/** the open projects one request answers with: anyone may ask, so the answer has an end */
export const PROJECTS_PER_PAGE = 100;

export async function getProjects(query?: { q?: string; serviceType?: string; page?: number }) {
  const q = query?.q?.trim();
  const projects = await db.project.findMany({
    where: {
      status: "OPEN",
      ...(query?.serviceType
        ? { serviceType: query.serviceType as "DESIGN" | "SUPERVISION" | "REVIEW" }
        : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { description: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      client: {
        select: { id: true, name: true },
      },
      _count: {
        select: { bids: true },
      },
    },
    // (the id settles projects of one moment: none is on two pages or on none)
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: ((query?.page ?? 1) - 1) * PROJECTS_PER_PAGE,
    take: PROJECTS_PER_PAGE,
  });
  return projects;
}

// Public engineer fields sent with a bid. Bids are shown to clients and to
// other engineers, so private fields (e.g. nationalId) must never be added here.
export const publicBidEngineerSelect = {
  id: true,
  slug: true,
  specialty: true,
  professionalHeadline: true,
  averageRating: true,
  totalReviews: true,
  verificationStatus: true,
  user: { select: { id: true, name: true } },
} as const;

export async function getMyProjects(clientId: string) {
  const projects = await db.project.findMany({
    where: { clientId },
    include: {
      bids: {
        include: {
          engineer: { select: publicBidEngineerSelect },
        },
        orderBy: { createdAt: "desc" },
      },
      _count: {
        select: { bids: true },
      },
    },
  });
  return projects;
}

export async function getMyOpenProjects(clientId: string) {
  const projects = await db.project.findMany({
    where: { clientId, status: "OPEN" },
    include: {
      _count: {
        select: { bids: true, invitations: true },
      },
    },
    orderBy: { createdAt: "desc" }
  });
  return projects;
}

export async function getProjectById(
  projectId: string,
  requestingUserId?: string,
  requestingUserRole?: string,
) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      client: {
        select: { id: true, name: true },
      },
      bids: {
        include: {
          engineer: { select: publicBidEngineerSelect },
        },
        orderBy: { createdAt: "desc" },
      },
      review: {
        include: {
          client: { select: { id: true, name: true } },
        },
      },
      payment: {
        include: {
          manualSubmissions: true,
        },
      },
      submissions: {
        include: { deliverables: true },
        orderBy: { createdAt: "desc" },
        take: 5,
      },
    },
  });

  if (!project) throw new ApiError(404, "Project not found");

  // Compute permissions in response mapper — Prisma model stays pure
  const bidCount = project.bids?.length ?? 0;
  const hasAcceptedBid =
    project.bids?.some((b) => b.status === "ACCEPTED") ?? false;
  const permissions = computePermissions(
    bidCount,
    hasAcceptedBid,
    project.status,
  );

  const isClient = Boolean(requestingUserId && project.clientId === requestingUserId);
  // The hired engineer: through an accepted bid, or through an accepted
  // invitation (that flow creates no bid).
  const acceptedBidEngineerId =
    project.bids?.find((b) => b.status === "ACCEPTED")?.engineer?.user?.id ?? null;
  const acceptedEngineerUserId =
    acceptedBidEngineerId ??
    (
      await db.projectInvitation.findFirst({
        where: { projectId, status: "ACCEPTED" },
        select: { engineerId: true },
      })
    )?.engineerId ??
    null;
  const isAcceptedEngineer = Boolean(
    requestingUserId && acceptedEngineerUserId === requestingUserId,
  );
  const isAdmin = requestingUserRole === "ADMIN";
  const isAuthorizedParticipant = isClient || isAcceptedEngineer || isAdmin;

  // Filter sensitive fields for unauthorized or unauthenticated viewers
  // the engineer is told where the transfer stands; the receipt, its reference and the accounts are the client's
  const sanitizedPayment = !isAuthorizedParticipant
    ? null
    : project.payment && !isClient && !isAdmin
      ? { ...project.payment, manualSubmissions: (project.payment.manualSubmissions ?? []).map((s) => ({ status: s.status })) }
      : project.payment;
  const sanitizedSubmissions = isAuthorizedParticipant ? project.submissions : [];

  // Clients (owner), admins and engineers see every bid on the project, so
  // engineers can compare offers. Guests and other clients see only the
  // accepted bid; the total count is still returned in `_count`.
  const isEngineer = requestingUserRole === "ENGINEER";
  let filteredBids = project.bids;
  if (!isClient && !isAdmin && !isEngineer) {
    filteredBids = project.bids.filter(
      (b) =>
        b.status === "ACCEPTED" ||
        (requestingUserId && b.engineer?.user?.id === requestingUserId),
    );
  }

  return {
    ...project,
    progressNote: isAuthorizedParticipant ? project.progressNote : null,
    // Hide any contact details left in older bids from before the filter existed.
    bids: filteredBids.map((b) => ({
      ...b,
      description: redactContactInfo(b.description),
    })),
    // Total bid count for every viewer. `bids` above is filtered for privacy,
    // so its length is not the real count for guests or other engineers.
    _count: { bids: bidCount },
    // Only told to the two people in the deal (and admins).
    acceptedEngineerUserId: isAuthorizedParticipant ? acceptedEngineerUserId : null,
    payment: sanitizedPayment,
    submissions: sanitizedSubmissions,
    permissions,
  };
}

export async function updateProject(
  clientId: string,
  projectId: string,
  data: UpdateProjectInput,
) {
  await assertUserNotBanned(clientId, "update project");

  return db.$transaction(async (tx) => {
    // 1. AUTHORIZE: Fetch project, verify ownership
    const project = await tx.project.findUnique({ where: { id: projectId } });
    if (!project) throw new ApiError(404, "Project not found");
    if (project.clientId !== clientId) {
      throw new ApiError(403, "Not your project");
    }

    // 2. FRESH STATE: Count bids + check for accepted bid (optimistic concurrency)
    const [bidCount, acceptedBid] = await Promise.all([
      tx.bid.count({ where: { projectId } }),
      tx.bid.findFirst({ where: { projectId, status: "ACCEPTED" } }),
    ]);

    // 3. COMPUTE PERMISSIONS from latest DB state
    const permissions = computePermissions(
      bidCount,
      !!acceptedBid,
      project.status,
    );

    // 4. VALIDATE: Check if request contains content fields
    //    Uses hasOwnProperty to safely handle budget:0 or title:""
    const hasContentFields = CONTENT_FIELDS.some((field) =>
      Object.prototype.hasOwnProperty.call(data, field),
    );
    if (hasContentFields) {
      // Fails loudly with 409 — never silently drops forbidden fields
      assertCanEditContent(permissions);
    }

    // 5. VALIDATE: Check if request contains status change
    if (data.status) {
      assertCanToggleStatus(permissions);
      assertProjectTransition(project.status, data.status);
    }

    // 6. APPLY: Build update payload based on permissions
    const updateData: Record<string, unknown> = {};

    if (permissions.canEditContent) {
      // FULL tier — apply content fields if present
      if (Object.prototype.hasOwnProperty.call(data, "title")) updateData.title = data.title;
      if (Object.prototype.hasOwnProperty.call(data, "description"))
        updateData.description = data.description;
      if (Object.prototype.hasOwnProperty.call(data, "budget")) updateData.budget = data.budget;
      if (Object.prototype.hasOwnProperty.call(data, "serviceType"))
        updateData.serviceType = data.serviceType;
    }

    if (data.status) {
      updateData.status = data.status;
    }

    if (Object.keys(updateData).length === 0) {
      throw new ApiError(400, "No valid changes provided");
    }

    return tx.project.update({
      where: { id: projectId },
      data: updateData,
    });
  });
}

export async function deleteProject(clientId: string, projectId: string) {
  await assertUserNotBanned(clientId, "delete project");

  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project) throw new ApiError(404, "Project not found");

  if (project.clientId !== clientId) {
    throw new ApiError(403, "Not your project");
  }

  if (project.status !== "OPEN") {
    throw new ApiError(400, "Cannot delete a project that is no longer open");
  }

  // Find any submitted deliverables before cascade deletion
  const deliverables = await db.projectDeliverable.findMany({
    where: { submission: { projectId } },
    select: { url: true },
  });

  try {
    await db.project.delete({ where: { id: projectId } });
  } catch (error) {
    // the database keeps the engineers' offers, and the project with them: it is closed, not deleted
    if (["P2003", "P2014"].includes((error as { code?: string })?.code ?? "")) {
      throw new ApiError(409, "This project has offers and cannot be deleted. Close it instead.");
    }
    throw error;
  }

  if (deliverables.length > 0) {
    const urls = deliverables.map((d) => d.url).filter(Boolean);
    await deleteUploadFiles(urls);
  }
}

/** Projects where the engineer has an accepted bid (active contracts). */
export async function getAssignedProjects(engineerUserId: string) {
  await assertUserNotBanned(engineerUserId, "view assigned projects");

  const profile = await db.engineerProfile.findUnique({
    where: { userId: engineerUserId },
  });
  if (!profile) throw new ApiError(404, "Engineer profile not found");

  const acceptedBids = await db.bid.findMany({
    where: { engineerId: profile.id, status: "ACCEPTED" },
    include: {
      project: {
        include: {
          client: { select: { id: true, name: true } },
          payment: true,
          bids: {
            where: { status: "ACCEPTED" },
            take: 1,
            include: {
              engineer: {
                include: { user: { select: { id: true, name: true } } },
              },
            },
          },
          _count: { select: { bids: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return acceptedBids.map((b) => b.project);
}
