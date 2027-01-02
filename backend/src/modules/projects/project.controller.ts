import { NextFunction, Request, Response } from "express";
import {
  createProjectSchema,
  requestRevisionSchema,
  submitWorkSchema,
  updateProgressSchema,
  updateProjectSchema,
} from "./project.validation";
import {
  createProject,
  deleteProject,
  getAssignedProjects,
  getMyProjects,
  getProjectById,
  getProjects,
  markProjectFinished,
  updateProject,
  getMyOpenProjects,
} from "./project.service";
import {
  approveProjectWork,
  getProjectSubmissions,
  requestProjectRevision,
  submitProjectWork,
  updateProjectProgress,
} from "./project.workflow.service";
import ApiResponse from "../../utils/ApiResponse";
import ApiError from "../../utils/ApiError";
import { AuthRequest } from "../../middlewares/auth.middleware";
import { assertUserNotBanned } from "../messages/ban.service";
import db from "../../config/db";
import fs from "fs";
import axios from "axios";
import {
  storedPathToAbsolute,
  isTrustedUpstreamHost,
  getAuthenticatedCloudinaryDownloadUrl,
} from "../../config/upload";

export async function markProjectFinishedController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const projectId = (req.params.id as string);
    const project = await markProjectFinished(req.user!.userId, projectId);
    res
      .status(200)
      .json(ApiResponse(200, "Project marked as finished", project));
  } catch (error) {
    next(error);
  }
}

export async function submitProjectWorkController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const projectId = (req.params.id as string);
    let links: { url: string; name?: string }[] | undefined;
    if (typeof req.body.links === "string" && req.body.links.trim()) {
      links = JSON.parse(req.body.links);
    } else if (Array.isArray(req.body.links)) {
      links = req.body.links;
    }
    const validated = submitWorkSchema.parse({
      notes: req.body.notes,
      links,
    });
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const result = await submitProjectWork(
      req.user!.userId,
      projectId,
      validated,
      files,
    );
    res
      .status(200)
      .json(ApiResponse(200, "Work submitted for review", result));
  } catch (error) {
    next(error);
  }
}

export async function requestProjectRevisionController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const validated = requestRevisionSchema.parse(req.body);
    const project = await requestProjectRevision(
      req.user!.userId,
      (req.params.id as string),
      validated,
    );
    res
      .status(200)
      .json(ApiResponse(200, "Revision requested", project));
  } catch (error) {
    next(error);
  }
}

export async function approveProjectWorkController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const payment = await approveProjectWork(
      req.user!.userId,
      (req.params.id as string),
    );
    res
      .status(200)
      .json(ApiResponse(200, "Work approved and payment released", payment));
  } catch (error) {
    next(error);
  }
}

export async function updateProjectProgressController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const validated = updateProgressSchema.parse(req.body);
    const project = await updateProjectProgress(
      req.user!.userId,
      (req.params.id as string),
      validated,
    );
    res
      .status(200)
      .json(ApiResponse(200, "Progress updated", project));
  } catch (error) {
    next(error);
  }
}

export async function getProjectSubmissionsController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const submissions = await getProjectSubmissions(
      (req.params.id as string),
      req.user!.userId,
    );
    res
      .status(200)
      .json(ApiResponse(200, "Submissions fetched", submissions));
  } catch (error) {
    next(error);
  }
}

export async function downloadDeliverableController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const projectId = req.params.id as string;
    const deliverableId = Number(req.params.deliverableId);
    const userId = req.user!.userId;

    const project = await db.project.findUnique({
      where: { id: projectId },
      include: {
        bids: {
          where: { status: "ACCEPTED" },
          take: 1,
          include: { engineer: { include: { user: { select: { id: true } } } } },
        },
      },
    });
    if (!project) throw new ApiError(404, "Project not found");

    const isClient = project.clientId === userId;
    const isEngineer = project.bids?.[0]?.engineer?.user?.id === userId;
    const isAdmin = req.user!.role === "ADMIN";

    if (!isClient && !isEngineer && !isAdmin) {
      throw new ApiError(403, "You do not have access to this deliverable");
    }

    const deliverable = await db.projectDeliverable.findFirst({
      where: { id: deliverableId, submission: { projectId } },
    });
    if (!deliverable) {
      throw new ApiError(404, "Deliverable not found");
    }

    if (/^https?:\/\//i.test(deliverable.url)) {
      if (deliverable.type === "FILE" || isTrustedUpstreamHost(deliverable.url)) {
        if (!isTrustedUpstreamHost(deliverable.url)) {
          throw new ApiError(400, "Untrusted or invalid deliverable file URL host");
        }

        const signedFetchUrl = getAuthenticatedCloudinaryDownloadUrl(deliverable.url);
        try {
          const remoteStream = await axios.get(signedFetchUrl, {
            responseType: "stream",
            timeout: 20000,
          });
          res.setHeader("Cache-Control", "private, no-store");
          res.setHeader("X-Content-Type-Options", "nosniff");
          if (remoteStream.headers["content-type"]) {
            res.setHeader("Content-Type", String(remoteStream.headers["content-type"]));
          }
          const filename = deliverable.name || "deliverable";
          res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(filename)}"`);
          return remoteStream.data.pipe(res);
        } catch (streamErr: any) {
          if (streamErr instanceof ApiError) throw streamErr;
          throw new ApiError(502, "Failed to stream deliverable file from remote storage provider");
        }
      }
      throw new ApiError(400, "Cannot download deliverable: item is an external link, not a downloadable file");
    }

    const absolute = storedPathToAbsolute(deliverable.url);
    if (!absolute || !fs.existsSync(absolute)) {
      throw new ApiError(404, "Deliverable file not found on disk");
    }

    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.download(absolute, deliverable.name || "deliverable");
  } catch (error) {
    next(error);
  }
}

export async function createProjectController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const validatedData = createProjectSchema.parse(req.body);
    const project = await createProject(req.user!.userId, validatedData);
    res
      .status(201)
      .json(ApiResponse(201, "Project created successfully", project));
  } catch (error) {
    next(error);
  }
}

export async function getProjectsController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    if (req.user?.role === "ENGINEER") {
      await assertUserNotBanned(req.user.userId, "browse projects");
    }

    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const serviceType =
      typeof req.query.serviceType === "string"
        ? req.query.serviceType
        : undefined;
    const asked = Number(req.query.page);
    const page = Number.isInteger(asked) && asked >= 1 && asked <= 10_000 ? asked : 1;
    const projects = await getProjects({ q, serviceType, page });

    res
      .status(200)
      .json(ApiResponse(200, "Projects fetched successfully", projects));
  } catch (error) {
    next(error);
  }
}

export async function getProjectByIdController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    if (req.user?.role === "ENGINEER") {
      await assertUserNotBanned(req.user.userId, "view project details");
    }

    const project = await getProjectById(
      (req.params.id as string),
      req.user?.userId,
      req.user?.role,
    );
    res
      .status(200)
      .json(ApiResponse(200, "Project fetched successfully", project));
  } catch (error) {
    next(error);
  }
}

export async function getMyProjectsController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const projects = await getMyProjects(req.user!.userId);
    res
      .status(200)
      .json(ApiResponse(200, "My projects fetched successfully", projects));
  } catch (error) {
    next(error);
  }
}

export async function getMyOpenProjectsController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const projects = await getMyOpenProjects(req.user!.userId);
    res
      .status(200)
      .json(ApiResponse(200, "My open projects fetched successfully", projects));
  } catch (error) {
    next(error);
  }
}

export async function getAssignedProjectsController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const projects = await getAssignedProjects(req.user!.userId);
    res
      .status(200)
      .json(
        ApiResponse(200, "Assigned projects fetched successfully", projects),
      );
  } catch (error) {
    next(error);
  }
}

export async function updateProjectController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const validatedData = updateProjectSchema.parse(req.body);

    const updatedProject = await updateProject(
      req.user!.userId,
      (req.params.id as string),
      validatedData,
    );
    res
      .status(200)
      .json(ApiResponse(200, "Project updated successfully", updatedProject));
  } catch (error) {
    next(error);
  }
}

export async function deleteProjectController(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    await deleteProject(req.user!.userId, (req.params.id as string));
    res.status(200).json(ApiResponse(200, "Project deleted successfully"));
  } catch (error) {
    next(error);
  }
}
