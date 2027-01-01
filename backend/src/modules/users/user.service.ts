import { deleteUploadFile, deleteUploadFiles } from "../../config/upload";
import { searchQuerySchema, type updateProfileInput } from "./user.validation";
import db from "../../config/db";
import { calculateProfessionalScore } from "../../utils/ranking";
import ApiError from "../../utils/ApiError";
import { z } from "zod";
import { assertNoContactInfo, redactContactInfo } from "../messages/content.scanner";

// ── Helper: strip password from any user object ───────────────────────────────
function stripPassword<T extends { password: string }>({
  password: _,
  ...safe
}: T) {
  return safe;
}

// ── Public engineer view ──────────────────────────────────────────────────────
// Engineer list/profile endpoints are public. Never send private fields
// (email, Google id, notification settings, national ID), and hide contact
// details written in free-text fields before the contact filter existed.
const PROFILE_TEXT_FIELDS = [
  "bio",
  "about",
  "professionalHeadline",
  "currentPosition",
  "currentCompany",
] as const;

function toPublicEngineer<
  T extends {
    password: string;
    email?: unknown;
    googleId?: unknown;
    notificationPrefs?: unknown;
    profile?: ({ nationalId?: unknown; portfolio?: unknown[] } & Record<string, unknown>) | null;
  },
>(engineer: T) {
  const {
    password: _password,
    email: _email,
    googleId: _googleId,
    notificationPrefs: _notificationPrefs,
    profile,
    ...rest
  } = engineer;
  if (!profile) return { ...rest, profile };

  const { nationalId: _nationalId, ...publicProfile } = profile;
  for (const field of PROFILE_TEXT_FIELDS) {
    const value = publicProfile[field];
    if (typeof value === "string") publicProfile[field] = redactContactInfo(value);
  }
  if (Array.isArray(publicProfile.portfolio)) {
    publicProfile.portfolio = publicProfile.portfolio.map((item) => {
      const p = item as Record<string, unknown>;
      return {
        ...p,
        title: redactContactInfo(p.title as string | null | undefined),
        description: redactContactInfo(p.description as string | null | undefined),
        clientName: redactContactInfo(p.clientName as string | null | undefined),
      };
    });
  }
  return { ...rest, profile: publicProfile };
}

// ── getMe ─────────────────────────────────────────────────────────────────────
export async function getMe(userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    include: {
      profile: {
        include: {
          portfolio: true,
          reviews: {
            include: { client: { select: { id: true, name: true } } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });
  if (!user) throw new ApiError(404, "User not found");

  const safeUser = stripPassword(user);
  let needsPortfolioUpload = false;

  if (safeUser.role === "ENGINEER") {
    if (!safeUser.profile) {
      needsPortfolioUpload = true;
    } else if (
      safeUser.profile.verificationStatus === "PENDING" &&
      safeUser.profile.portfolio.length < 3
    ) {
      needsPortfolioUpload = true;
    }
  }

  return { ...safeUser, needsPortfolioUpload };
}

// ── updateMe ──────────────────────────────────────────────────────────────────
// FIX 1: Always includes profile in the response so the frontend Me type is complete.
// FIX 2: bio can be "" (empty string) — use `bio !== undefined` not `bio &&`.
export async function updateMe(userId: string, data: updateProfileInput) {
  const { 
    name, 
    specializationIds, 
    skillIds, 
    serviceAreaIds, 
    languages, 
    certifications, 
    ...profileData 
  } = data;

  // Engineers must not put phone numbers, emails or links in their public profile.
  assertNoContactInfo({
    name,
    bio: profileData.bio,
    about: profileData.about,
    professionalHeadline: profileData.professionalHeadline,
    currentPosition: profileData.currentPosition,
    currentCompany: profileData.currentCompany,
  });

  const user = await db.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!user) throw new ApiError(404, "User not found");

  // Prepare relational updates if present
  let nestedWrites = {};
  
  if (specializationIds !== undefined) {
    nestedWrites = {
      ...nestedWrites,
      specializations: {
        deleteMany: {}, // clear old
        create: specializationIds.map(id => ({ specializationId: id }))
      }
    };
  }

  if (skillIds !== undefined) {
    nestedWrites = {
      ...nestedWrites,
      skills: {
        deleteMany: {},
        create: skillIds.map(id => ({ skillId: id }))
      }
    };
  }

  if (serviceAreaIds !== undefined) {
    nestedWrites = {
      ...nestedWrites,
      serviceAreas: {
        deleteMany: {},
        create: serviceAreaIds.map(id => ({ serviceAreaId: id }))
      }
    };
  }

  if (languages !== undefined) {
    nestedWrites = {
      ...nestedWrites,
      languages: {
        deleteMany: {},
        create: languages.map(l => ({ languageId: l.languageId, proficiency: l.proficiency }))
      }
    };
  }

  if (certifications !== undefined) {
    nestedWrites = {
      ...nestedWrites,
      certifications: {
        deleteMany: {},
        create: certifications.map(c => ({ certificationId: c.certificationId, year: c.year }))
      }
    };
  }
  
  // Clean up undefined from profileData to avoid overriding with undefined
  const cleanedProfileData = Object.fromEntries(
    Object.entries(profileData).filter(([_, v]) => v !== undefined)
  );

  const updatedUser = await db.user.update({
    where: { id: userId },
    data: {
      ...(name !== undefined && { name }),
      ...(user.profile && (Object.keys(cleanedProfileData).length > 0 || Object.keys(nestedWrites).length > 0)
        ? { profile: { update: { ...cleanedProfileData, ...nestedWrites } } }
        : {}),
    },
    include: {
      profile: {
        include: {
          portfolio: true,
          specializations: { include: { specialization: true } },
          skills: { include: { skill: true } },
          serviceAreas: { include: { serviceArea: true } },
          languages: { include: { language: true } },
          certifications: { include: { certification: true } },
          reviews: {
            include: { client: { select: { id: true, name: true } } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });

  return stripPassword(updatedUser);
}

export async function updateAvatar(userId: string, avatarUrl: string) {
  const existing = await db.user.findUnique({
    where: { id: userId },
    select: { avatarUrl: true },
  });

  const user = await db.user.update({
    where: { id: userId },
    data: { avatarUrl },
    include: {
      profile: {
        include: {
          portfolio: true,
          reviews: {
            include: { client: { select: { id: true, name: true } } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });

  if (existing?.avatarUrl && existing.avatarUrl !== avatarUrl) {
    if (!(await isFileInUse(existing.avatarUrl))) await deleteUploadFile(existing.avatarUrl);
  }

  return stripPassword(user);
}

export async function updateCoverImage(userId: string, coverImageUrl: string) {
  const profile = await db.engineerProfile.findUnique({ where: { userId } });
  if (!profile) throw new ApiError(404, "Engineer profile not found");

  await db.engineerProfile.update({
    where: { userId },
    data: { coverImageUrl },
  });

  if (profile.coverImageUrl && profile.coverImageUrl !== coverImageUrl) {
    if (!(await isFileInUse(profile.coverImageUrl))) await deleteUploadFile(profile.coverImageUrl);
  }

  return getMe(userId);
}

// ── getEngineers ──────────────────────────────────────────────────────────────
export async function getEngineers(query: z.infer<typeof searchQuerySchema>) {
  const {
    q, specialty, nationality, disciplineId, skillIds, serviceAreaId,
    hourlyRateMax, startingPriceMax, availabilityStatus, sortBy, page, limit
  } = query;

  // Build the nested profile where clause
  const profileWhere: any = { verificationStatus: "APPROVED" };

  if (specialty) profileWhere.specialty = specialty;
  if (nationality) profileWhere.nationality = nationality;
  if (availabilityStatus) profileWhere.availabilityStatus = availabilityStatus;
  
  if (hourlyRateMax !== undefined) profileWhere.hourlyRateUSD = { lte: hourlyRateMax };
  if (startingPriceMax !== undefined) profileWhere.startingProjectPriceUSD = { lte: startingPriceMax };

  if (disciplineId) {
    profileWhere.specializations = { some: { specialization: { disciplineId } } };
  }

  if (skillIds) {
    const ids = Array.isArray(skillIds) ? skillIds.map(Number) : skillIds.split(',').map(Number);
    if (ids.length > 0) {
      profileWhere.skills = { some: { skillId: { in: ids } } };
    }
  }

  if (serviceAreaId) {
    profileWhere.serviceAreas = { some: { serviceAreaId } };
  }

  // Text search OR conditions
  const textQuery = q?.trim();
  const orConditions: any[] = [];
  
  if (textQuery) {
    orConditions.push(
      { name: { contains: textQuery, mode: "insensitive" } },
      { profile: { bio: { contains: textQuery, mode: "insensitive" } } },
      { profile: { professionalHeadline: { contains: textQuery, mode: "insensitive" } } },
      { profile: { about: { contains: textQuery, mode: "insensitive" } } },
      { profile: { skills: { some: { skill: { name: { contains: textQuery, mode: "insensitive" } } } } } }
    );
  }

  const where: any = {
    role: "ENGINEER",
    profile: profileWhere,
  };

  if (orConditions.length > 0) {
    where.OR = orConditions;
  }

  const listInclude = {
    profile: {
      include: {
        portfolio: true,
        specializations: { include: { specialization: { include: { discipline: true } } } },
        skills: { include: { skill: true } },
        serviceAreas: { include: { serviceArea: true } },
        reviews: {
          include: { client: { select: { id: true, name: true } } },
          orderBy: { createdAt: "desc" as const },
        },
      },
    },
  };

  // Rank with a slim query, then hydrate only the current page.
  const rankingRows = await db.user.findMany({
    where,
    select: {
      id: true,
      createdAt: true,
      profile: {
        select: {
          id: true,
          verificationLevel: true,
          averageRating: true,
          profileCompletion: true,
          totalReviews: true,
          availabilityStatus: true,
          yearsOfExperience: true,
          hourlyRateUSD: true,
          startingProjectPriceUSD: true,
        },
      },
    },
  });

  const profileIds = rankingRows.flatMap((eng) =>
    eng.profile?.id ? [eng.profile.id] : [],
  );
  const completedByEngineer = new Map<number, number>();
  if (profileIds.length > 0) {
    const grouped = await db.bid.groupBy({
      by: ["engineerId"],
      where: {
        engineerId: { in: profileIds },
        status: "ACCEPTED",
        project: { status: "COMPLETED" },
      },
      _count: { engineerId: true },
    });
    for (const row of grouped) {
      completedByEngineer.set(row.engineerId, row._count.engineerId);
    }
  }

  const ranked = rankingRows.map((eng) => {
    const completedProjects = eng.profile
      ? completedByEngineer.get(eng.profile.id) ?? 0
      : 0;
    const professionalScore = calculateProfessionalScore(eng.profile, completedProjects);
    return { ...eng, completedProjects, professionalScore };
  });

  ranked.sort((a, b) => {
    switch (sortBy) {
      case "RELEVANCE":
        return b.professionalScore - a.professionalScore;
      case "HIGHEST_RATED":
        return (b.profile?.averageRating || 0) - (a.profile?.averageRating || 0);
      case "MOST_EXPERIENCED":
        return (b.profile?.yearsOfExperience || 0) - (a.profile?.yearsOfExperience || 0);
      case "NEWEST":
        return b.createdAt.getTime() - a.createdAt.getTime();
      case "MOST_REVIEWED":
        return (b.profile?.totalReviews || 0) - (a.profile?.totalReviews || 0);
      case "MOST_COMPLETED_PROJECTS":
        return b.completedProjects - a.completedProjects;
      case "LOWEST_HOURLY_RATE":
        return (Number(a.profile?.hourlyRateUSD) || 999999) - (Number(b.profile?.hourlyRateUSD) || 999999);
      case "LOWEST_STARTING_BUDGET":
        return (Number(a.profile?.startingProjectPriceUSD) || 999999) - (Number(b.profile?.startingProjectPriceUSD) || 999999);
      default:
        return b.professionalScore - a.professionalScore;
    }
  });

  const totalCount = ranked.length;
  const totalPages = Math.ceil(totalCount / limit);
  const currentPage = totalPages === 0 ? 1 : Math.min(page, totalPages);
  const skip = (currentPage - 1) * limit;
  const pageRows = ranked.slice(skip, skip + limit);
  const pageIds = pageRows.map((row) => row.id);

  const hydrated =
    pageIds.length === 0
      ? []
      : await db.user.findMany({
          where: { id: { in: pageIds } },
          include: listInclude,
        });
  const hydratedById = new Map(hydrated.map((eng) => [eng.id, eng]));

  return {
    engineers: pageRows.flatMap((row) => {
      const eng = hydratedById.get(row.id);
      if (!eng) return [];
      return [{
        ...toPublicEngineer(eng),
        completedProjects: row.completedProjects,
        professionalScore: row.professionalScore,
      }];
    }),
    totalCount,
    page: currentPage,
    limit,
    totalPages,
  };
}

// ── getEngineerById ───────────────────────────────────────────────────────────
// FIX: Added role guard so direct URL access cannot expose non-ENGINEER users.
export async function getEngineerById(idOrSlug: string | number) {
  const key = String(idOrSlug);
  const isUuid =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
      key,
    );
  const isProfileId = /^\d+$/.test(key);

  const engineer = await db.user.findFirst({
    where: {
      role: "ENGINEER",
      ...(isUuid
        ? { id: key }
        : isProfileId
          ? { profile: { id: Number(key) } }
          : { profile: { slug: key } }),
    },
    include: {
      profile: {
        include: {
          portfolio: {
            where: { status: "PUBLISHED" },
            include: { files: true, skills: { include: { skill: true } } }
          },
          specializations: { include: { specialization: { include: { discipline: true } } } },
          skills: { include: { skill: true } },
          serviceAreas: { include: { serviceArea: true } },
          languages: { include: { language: true } },
          certifications: { include: { certification: true } },
          reviews: {
            include: { client: { select: { id: true, name: true } } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });
  if (!engineer) throw new ApiError(404, "Engineer not found");

  const profileId = engineer.profile ? engineer.profile.id : undefined;
  let completedProjects = 0;
  if (profileId) {
    completedProjects = await db.project.count({
      where: {
        status: "COMPLETED",
        bids: { some: { engineerId: profileId, status: "ACCEPTED" } },
      },
    });

    // Increment profile views asynchronously (do not block)
    db.profileAnalytics.upsert({
      where: { engineerId: profileId },
      create: { engineerId: profileId, views: 1 },
      update: { views: { increment: 1 } }
    }).catch(console.error);
  }

  const professionalScore = engineer.profile ? calculateProfessionalScore(engineer.profile, completedProjects) : 0;

  return { ...toPublicEngineer(engineer), completedProjects, professionalScore };
}

// ── addPortfolioItem ──────────────────────────────────────────────────────────
export async function addPortfolioItem(
  userId: string,
  data: import("./user.validation").AddPortfolioItemInput,
) {
  const profile = await db.engineerProfile.findUnique({ where: { userId } });
  if (!profile) throw new ApiError(404, "Engineer profile not found");

  const { skillIds, files, ...projectData } = data;
  assertNoContactInfo({
    title: projectData.title,
    description: projectData.description,
    clientName: projectData.clientName,
    ...Object.fromEntries((files ?? []).map((f, i) => [`file${i}`, f.title])),
  });

  return db.portfolioProject.create({
    data: {
      engineerId: profile.id,
      ...projectData,
      skills: skillIds ? {
        create: skillIds.map(id => ({ skillId: id }))
      } : undefined,
      files: files ? {
        create: files.map((f, i) => ({
          fileUrl: f.fileUrl,
          fileType: f.fileType,
          title: f.title,
          sortOrder: i
        }))
      } : undefined
    },
    include: {
      skills: { include: { skill: true } },
      files: true,
      discipline: true
    }
  });
}

/** Is the file still shown by an account or another portfolio item? Compared by its own name: one file has many addresses. */
export async function isFileInUse(path: string): Promise<boolean> {
  const name = path.split(/[?#]/)[0].split("/").pop()?.replace(/\.[^.]*$/, "") ?? "";
  if (name.length < 6) return true; // too short to tell files apart: leave it
  const contains = { contains: name };
  const [avatars, banners, covers, files] = await Promise.all([
    db.user.count({ where: { avatarUrl: contains } }),
    db.engineerProfile.count({ where: { coverImageUrl: contains } }),
    db.portfolioProject.count({ where: { coverImageUrl: contains } }),
    db.portfolioFile.count({ where: { fileUrl: contains } }),
  ]);
  return avatars + banners + covers + files > 0;
}

// ── deletePortfolioItem ───────────────────────────────────────────────────────
export async function deletePortfolioItem(userId: string, itemId: number) {
  const [item, profile] = await Promise.all([
    db.portfolioProject.findUnique({
      where: { id: itemId },
      include: { files: true },
    }),
    db.engineerProfile.findUnique({ where: { userId } }),
  ]);

  if (!item) throw new ApiError(404, "Portfolio item not found");
  if (!profile) throw new ApiError(404, "Engineer profile not found");
  if (item.engineerId !== profile.id)
    throw new ApiError(403, "Not your portfolio item");

  await db.portfolioProject.delete({ where: { id: itemId } });

  // Security: only delete files belonging to portfolio/image folders,
  // preventing arbitrary deletion of sensitive categories (documents, projects, etc.)
  const candidatePaths = [
    item.coverImageUrl,
    ...item.files.map((file) => file.fileUrl),
  ];

  const safePaths = candidatePaths.filter((p): p is string => {
    if (!p) return false;
    const lower = p.toLowerCase();
    // Block deleting documents, project deliverables, or other categories
    if (lower.includes("/documents/") || lower.includes("/projects/")) {
      return false;
    }
    return true;
  });

  // An item takes any address, so one may name a file that belongs to someone else: a file still in use stays.
  const unused: string[] = [];
  for (const path of safePaths) if (!(await isFileInUse(path))) unused.push(path);
  if (unused.length > 0) {
    await deleteUploadFiles(unused);
  }
}
