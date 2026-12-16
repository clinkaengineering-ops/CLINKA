import db from "../../config/db";
import { CreateSupportTicketInput } from "./public.validation";
import { notifyAdminsSupportTicket } from "../../utils/adminNotifications";
import { redactContactInfo } from "../messages/content.scanner";

export function getSupportContactEmail() {
  return (
    process.env.SUPPORT_EMAIL?.trim() ||
    process.env.EMAIL_USER?.trim() ||
    "support@clinka.com"
  );
}

export async function createSupportTicket(
  data: CreateSupportTicketInput,
  userId?: string,
) {
  const ticket = await db.supportTicket.create({
    data: {
      name: data.name,
      email: data.email,
      subject: data.subject,
      message: data.message,
      userId: userId ?? null,
    },
  });

  // Notify admins asynchronously with ticket details
  try {
    await notifyAdminsSupportTicket({
      ticketId: ticket.id,
      name: ticket.name,
      email: ticket.email,
      subject: ticket.subject,
      message: ticket.message,
      userId: ticket.userId ?? undefined,
      submissionDate: ticket.createdAt,
    });
  } catch (err) {
    console.error("Failed to dispatch admin notification for support ticket:", err);
  }

  return ticket;
}

function formatCompactCurrency(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 1_000) return `$${Math.round(amount / 1_000)}K`;
  return `$${Math.round(amount)}`;
}

function toNumber(value: number | { toString(): string }) {
  return typeof value === "number" ? value : Number(value.toString());
}

/**
 * Engineers always shown first on the homepage, chosen by the platform owner
 * (user ids). Only verified engineers are listed, so an id that is not
 * approved is simply skipped.
 */
const PINNED_ENGINEER_IDS = [
  "24d030e2-4273-4939-961c-740538ebc84d", // Dr. Engr. Abdelkader Ahmed — consulting engineer
  "357b4e78-52bf-4654-92aa-6b68c4ab72c4", // Mohamed Rafea Shaheen — 42 years of experience
];

export async function getLandingSnapshot() {
  const [
    totalProjects,
    openProjects,
    completedProjects,
    totalBids,
    verifiedEngineers,
    releasedPayments,
    engineers,
    recentReviews,
  ] = await Promise.all([
    db.project.count(),
    db.project.count({ where: { status: "OPEN" } }),
    db.project.count({ where: { status: "COMPLETED" } }),
    db.bid.count(),
    db.engineerProfile.count({ where: { verificationStatus: "APPROVED" } }),
    db.payment.findMany({
      where: { status: "RELEASED" },
      select: { amountUsd: true },
    }),
    // All verified engineers (public fields only); the best are picked below.
    db.user.findMany({
      where: {
        role: "ENGINEER",
        profile: { verificationStatus: "APPROVED" },
      },
      select: {
        id: true,
        name: true,
        avatarUrl: true,
        profile: {
          select: {
            slug: true,
            specialty: true,
            nationality: true,
            professionalHeadline: true,
            yearsOfExperience: true,
            hourlyRateUSD: true,
            profileCompletion: true,
            bio: true,
            reviews: { select: { rating: true } },
          },
        },
      },
    }),
    db.review.findMany({
      where: { comment: { not: null } },
      take: 6,
      orderBy: { createdAt: "desc" },
      include: {
        client: { select: { name: true } },
        engineer: {
          include: {
            user: { select: { name: true } },
          },
        },
      },
    }),
  ]);

  const escrowReleasedTotal = releasedPayments.reduce(
    (s, p) => s + toNumber(p.amountUsd),
    0,
  );

  // Featured = the most trustworthy-looking profiles: reviews first, then a
  // photo, a headline, a bio and overall profile completeness.
  const featuredEngineers = engineers
    .map((e) => {
      const ratings = e.profile?.reviews ?? [];
      const avg =
        ratings.length > 0
          ? ratings.reduce((s, r) => s + r.rating, 0) / ratings.length
          : 0;
      const score =
        ratings.length * 20 +
        avg * 5 +
        (e.avatarUrl ? 15 : 0) +
        (e.profile?.professionalHeadline ? 10 : 0) +
        ((e.profile?.bio?.length ?? 0) > 60 ? 10 : 0) +
        (e.profile?.profileCompletion ?? 0) / 10;
      return {
        id: e.id,
        slug: e.profile?.slug ?? null,
        name: e.name,
        avatarUrl: e.avatarUrl ?? null,
        specialty: e.profile?.specialty ?? "ENGINEERING",
        headline: redactContactInfo(e.profile?.professionalHeadline ?? null),
        nationality: e.profile?.nationality ?? null,
        yearsOfExperience: e.profile?.yearsOfExperience ?? null,
        hourlyRateUSD: e.profile?.hourlyRateUSD != null ? toNumber(e.profile.hourlyRateUSD) : null,
        rating: Math.round(avg * 10) / 10,
        projectCount: ratings.length,
        skills: [] as string[],
        score,
      };
    })
    // Pinned engineers always come first (in this order), then the rest by score.
    .map((e) => {
      const pin = PINNED_ENGINEER_IDS.indexOf(e.id);
      return pin === -1 ? e : { ...e, score: 1_000_000 - pin };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ score: _score, ...rest }) => rest);

  const countries = new Set(
    engineers.map((e) => e.profile?.nationality).filter((n): n is string => !!n),
  ).size;

  // Open projects worth showing on the homepage: a real description and a
  // meaningful budget, most active first.
  const openProjectRows = await db.project.findMany({
    where: { status: "OPEN" },
    select: {
      id: true,
      title: true,
      description: true,
      serviceType: true,
      budget: true,
      createdAt: true,
      _count: { select: { bids: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  const openProjectsPreview = openProjectRows
    .filter((p) => p.description.trim().length >= 30 && toNumber(p.budget) >= 500)
    .sort((a, b) => b._count.bids - a._count.bids)
    .slice(0, 3)
    .map((p) => ({
      id: p.id,
      title: redactContactInfo(p.title),
      description: redactContactInfo(p.description).slice(0, 180),
      serviceType: p.serviceType,
      budget: toNumber(p.budget),
      bidCount: p._count.bids,
      createdAt: p.createdAt,
    }));

  const testimonials = recentReviews
    .filter((r) => r.comment?.trim())
    .slice(0, 3)
    .map((r) => ({
      quote: redactContactInfo(r.comment!.trim()),
      name: r.client.name,
      role: r.engineer.user.name,
      rating: r.rating,
    }));

  return {
    stats: {
      totalProjects,
      openProjects,
      completedProjects,
      totalBids,
      verifiedEngineers,
      escrowReleasedTotal,
      escrowReleasedLabel: formatCompactCurrency(escrowReleasedTotal),
      avgBidsPerOpenProject:
        openProjects > 0 ? Math.round(totalBids / openProjects) : totalBids,
      // Average bids across all projects that have been posted.
      avgBidsPerProject:
        totalProjects > 0 ? Math.round(totalBids / totalProjects) : 0,
      engineerCountries: countries,
    },
    featuredEngineers,
    testimonials,
    openProjectsPreview,
  };
}

export async function getPublicConfig() {
  const settings = await db.platformSettings.findFirst();
  return {
    platformFeePercent: settings?.platformFeePercent ?? 10,
  };
}
