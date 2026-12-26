import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { AddressInfo } from "node:net";

import express from "express";
import helmet from "helmet";

jest.mock("multer-storage-cloudinary", () => {
  const multer = require("multer");
  const crypto = require("crypto");
  const p = require("path");
  const f = require("fs");

  return {
    CloudinaryStorage: jest.fn().mockImplementation((options: any) => {
      const folder = options?.params?.folder || "images";
      return multer.diskStorage({
        destination: (_req: any, _file: any, cb: any) => {
          const dir = p.join(process.env.UPLOAD_DIR || "/tmp", folder);
          f.mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req: any, file: any, cb: any) => {
          const ext = p.extname(file.originalname).toLowerCase() || ".png";
          cb(null, `${crypto.randomUUID()}${ext}`);
        },
      });
    }),
  };
});

jest.mock("./cloudinary", () => ({
  __esModule: true,
  default: {
    uploader: {
      destroy: jest.fn().mockResolvedValue({ result: "ok" }),
    },
    config: jest.fn(),
  },
}));

import { isAllowedOrigin } from "./cors";
import {
  createUploadMiddleware,
  ensureUploadRoot,
  getStoredUploadPath,
  getUploadRoot,
} from "./upload";
import { errorHandler } from "../middlewares/errorHandler.middleware";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function listen(
  app: express.Express,
): Promise<{ server: http.Server; origin: string }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}` };
}

function createUploadApp() {
  const app = express();
  const uploadDir = getUploadRoot();
  const imageUpload = createUploadMiddleware("images", {
    allowedMimeTypes: new Set(["image/jpeg", "image/png", "image/webp"]),
    maxFileSize: 1024,
  });

  app.use("/uploads", express.static(uploadDir, {
    setHeaders: (res, filePath) => {
      const origin = res.req.headers.origin;
      if (origin && isAllowedOrigin(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
      }
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

      const normalized = filePath.replace(/\\/g, "/");
      if (normalized.includes("/portfolios/")) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        return;
      }
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    },
  }));

  app.use(helmet());

  app.post("/upload/image", imageUpload.single("file"), (req, res) => {
    res.status(201).json({ path: getStoredUploadPath(req.file, "images") });
  });

  app.use(errorHandler);
  return app;
}

async function postFile(
  origin: string,
  route: string,
  filename: string,
  contentType: string,
  body: Buffer,
): Promise<Response> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(body)], { type: contentType }),
    filename,
  );
  return fetch(`${origin}${route}`, {
    method: "POST",
    body: form,
    headers: { connection: "close" },
  });
}

describe("local upload HTTP flow", () => {
  const originalEnv = { ...process.env };
  let tempUploadDir = "";
  let server: http.Server;
  let origin = "";

  beforeAll(async () => {
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "clinka-upload-http-"));
    process.env.UPLOAD_DIR = tempUploadDir;
    process.env.CLIENT_URL = "https://clinkaeng.com";
    delete process.env.UPLOAD_BASE_URL;
    ensureUploadRoot();
    ({ server, origin } = await listen(createUploadApp()));
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      if ((server as any)?.closeAllConnections) {
        (server as any).closeAllConnections();
      }
      server.close((err) => (err ? reject(err) : resolve()));
    });
    process.env = { ...originalEnv };
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
  });

  it("stores an image on disk and serves it from /uploads", async () => {
    const uploaded = await postFile(
      origin,
      "/upload/image",
      "avatar.png",
      "image/png",
      PNG_1X1,
    );
    expect(uploaded.status).toBe(201);
    const payload = (await uploaded.json()) as { path: string };
    expect(payload.path).toMatch(/^\/uploads\/images\/[0-9a-f-]+\.png$/i);

    const absolute = path.join(tempUploadDir, payload.path.replace("/uploads/", ""));
    expect(fs.existsSync(absolute)).toBe(true);
    expect(fs.readFileSync(absolute)).toEqual(PNG_1X1);

    const served = await fetch(`${origin}${payload.path}`, {
      headers: { Origin: "https://clinkaeng.com", connection: "close" },
    });
    expect(served.status).toBe(200);
    expect(served.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(served.headers.get("access-control-allow-origin")).toBe("https://clinkaeng.com");
    expect(served.headers.get("cache-control") ?? "").toMatch(/immutable/);
    expect(Buffer.from(await served.arrayBuffer())).toEqual(PNG_1X1);
  });

  it("rejects executable disguises and oversized files", async () => {
    const blocked = await postFile(
      origin,
      "/upload/image",
      "payload.php",
      "image/png",
      PNG_1X1,
    );
    expect(blocked.status).toBe(400);
    const blockedBody = (await blocked.json()) as { message: string };
    expect(blockedBody.message).toMatch(/not allowed/i);

    const oversized = await postFile(
      origin,
      "/upload/image",
      "huge.png",
      "image/png",
      Buffer.alloc(2048, 1),
    );
    expect(oversized.status).toBe(400);
    const oversizedBody = (await oversized.json()) as { message: string };
    expect(oversizedBody.message).toMatch(/too large/i);
  });

  it.each(["a[b][c][d]", "items[4294967294]"])(
    "refuses a field name built to block the server: %s",
    async (name) => {
      const form = new FormData();
      form.append(name, "x");
      form.append("file", new Blob([new Uint8Array(PNG_1X1)], { type: "image/png" }), "a.png");
      const res = await fetch(`${origin}/upload/image`, {
        method: "POST",
        body: form,
        headers: { connection: "close" },
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { message: string }).message).toMatch(/field name/i);
    },
  );

  it("does not serve files outside the upload root", async () => {
    const leaked = await fetch(`${origin}/uploads/images/../../package.json`, {
      headers: { connection: "close" },
    });
    expect(leaked.status).not.toBe(200);
  });
});
