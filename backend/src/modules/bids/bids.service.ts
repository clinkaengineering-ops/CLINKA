import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import { createNotification } from "../../utils/notifications";
import { CreateBidInput } from "./bids.validation";
import { assertUserNotBanned } from "../messages/ban.service";
import { assertNoContactInfo, redactContactInfo } from "../messages/content.scanner";
import { publicBidEngineerSelect } from "../projects/project.service";

export async function createBid(
  engineerUserId: string,
  projectId: string,
  data: CreateBidInput,
) {
  await assertUserNotBanned(engineerUserId, "place bids");

  const { price, duration, description } = data;
  assertNoContactInfo({ description, duration });

  // Check user is an engineer
  const user = await db.user.findUnique({ where: { id: engineerUserId } });
  if (!user || user.role === "ADMIN") {
    throw new ApiError(403, "Admins cannot place bids");
  }
  if (user.role !== "ENGINEER") {
    throw new ApiError(403, "Only engineers can place bids");
  }

  // Get engineer profile
  const profile = await db.engineerProfile.findUnique({
    where: { userId: engineerUserId },
  });
  if (!profile) throw new ApiError(404, "Engineer profile not found");
  if (profile.verificationStatus !== "APPROVED") {
    throw new ApiError(
      403,
      "Your engineer account must be verified before bidding",
    );
  }

  // Check project exists
  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project) throw new ApiError(404, "Project not found");

  // Check project is still open
  if (project.status !== "OPEN") {
    throw new ApiError(400, "Bidding is closed for this project");
  }

  // Check engineer hasn't already bid
  const existingBid = await db.bid.findFirst({
    where: { engineerId: profile.id, projectId },
  });
  if (existingBid) {
    throw new ApiError(400, "You already placed a bid on this project");
  }

  // Create the bid
  const bid = await db.bid.create({
    data: {
      engineerId: profile.id,
      projectId,
      price,
      duration,
      description,
    },
  });

  await createNotification(
    project.clientId,
    "NEW_BID",
    "New bid received",
    `${user.name} placed a bid on "${project.title}"`,
    `/projects?project=${projectId}`,
  );

  // Open a project thread so client and engineer can discuss before bid acceptance
  await db.conversation.upsert({
    where: { projectId },
    create: {
      projectId,
      clientId: project.clientId,
      engineerId: engineerUserId,
    },
    update: {},
  });

  return bid;
}

export async function getBidsForProject(
  projectId: string,
  userId?: string,
  role?: string,
) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { clientId: true },
  });
  if (!project) throw new ApiError(404, "Project not found");

  const isClient = project.clientId === userId;
  const isAdmin = role === "ADMIN";
  const isEngineer = role === "ENGINEER";

  const rawBids = await db.bid.findMany({
    where: { projectId },
    include: {
      // Public fields only: bids are visible to other engineers.
      engineer: { select: publicBidEngineerSelect },
    },
    orderBy: { createdAt: "desc" },
  });
  // Hide any contact details left in older bids from before the filter existed.
  const bids = rawBids.map((b) => ({
    ...b,
    description: redactContactInfo(b.description),
  }));

  // Owner, admins and engineers see every bid so engineers can compare offers.
  if (isClient || isAdmin || isEngineer) {
    return bids;
  }

  // Everyone else can only view the accepted bid or their own bid
  return bids.filter(
    (b) =>
      b.status === "ACCEPTED" ||
      (userId && b.engineer?.user?.id === userId),
  );
}

export async function approveBid(clientId: string, bidId: number) {
  // Get the bid
  const bid = await db.bid.findUnique({ where: { id: bidId } });
  if (!bid) throw new ApiError(404, "Bid not found");

  // Get the project
  const project = await db.project.findUnique({ where: { id: bid.projectId } });
  if (!project) throw new ApiError(404, "Project not found");

  // Check client owns this project
  if (project.clientId !== clientId) {
    throw new ApiError(403, "Not your project");
  }

  // Check project is still open
  if (project.status !== "OPEN") {
    throw new ApiError(400, "Project is not open for bidding");
  }

  await db.$transaction(async (tx) => {
    // Move project to IN_PROGRESS, only while it is still open: an invitation may be accepted at the same moment
    const claimed = await tx.project.updateMany({
      where: { id: project.id, status: "OPEN" },
      data: { status: "IN_PROGRESS" },
    });
    if (claimed.count === 0) throw new ApiError(409, "Project is not open for bidding");

    // Accept this bid
    await tx.bid.update({
      where: { id: bidId },
      data: { status: "ACCEPTED" },
    });

    // Reject all other bids on this project
    await tx.bid.updateMany({
      where: {
        projectId: project.id,
        id: { not: bidId },
      },
      data: { status: "REJECTED" },
    });
  });

  // Create or synchronize conversation between client and the accepted engineer
  const engineerUser = await db.user.findFirst({
    where: { profile: { id: bid.engineerId } },
    select: { id: true },
  });

  if (engineerUser) {
    await db.conversation.upsert({
      where: { projectId: project.id },
      create: {
        projectId: project.id,
        clientId: project.clientId,
        engineerId: engineerUser.id,
      },
      update: {
        engineerId: engineerUser.id,
      },
    });
  }

  if (engineerUser) {
    await createNotification(
      engineerUser.id,
      "BID_ACCEPTED",
      "Bid accepted",
      `Your bid on "${project.title}" was accepted. The client has NOT paid yet — please don't start the work until you receive the "payment secured" notification.`,
      `/messages?project=${project.id}`,
    );
  }

  // Tell the client right away that payment is the next step.
  await createNotification(
    project.clientId,
    "FUND_REMINDER",
    "Next step: pay to start the project",
    `You accepted an engineer for "${project.title}". Pay the project amount so the engineer can start — it stays held by CLINKA until you approve the work.`,
    `/checkout?projectId=${project.id}`,
    { force: true },
  ).catch(console.error);

  // Let the other bidders know, so they are not left waiting.
  const otherBids = await db.bid.findMany({
    where: { projectId: project.id, id: { not: bidId } },
    select: { engineer: { select: { userId: true } } },
  });
  for (const other of otherBids) {
    await createNotification(
      other.engineer.userId,
      "BID_NOT_SELECTED",
      "Another offer was selected",
      `The client chose another offer for "${project.title}". Keep bidding — new projects are posted every day.`,
      "/projects",
      { skipEmail: true },
    ).catch(console.error);
  }

  return { message: "Bid approved and project assigned to engineer" };
}

export async function listMyBids(engineerUserId: string) {
  await assertUserNotBanned(engineerUserId, "view your bids");

  const profile = await db.engineerProfile.findUnique({
    where: { userId: engineerUserId },
  });
  if (!profile) throw new ApiError(404, "Engineer profile not found");

  return db.bid.findMany({
    where: { engineerId: profile.id },
    include: {
      project: {
        select: {
          id: true,
          title: true,
          status: true,
          serviceType: true,
          budget: true,
          updatedAt: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
}
