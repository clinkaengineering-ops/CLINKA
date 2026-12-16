import api from "@/lib/axios";
import type { ApiResponse } from "@/features/engineers/api/engineer.api";

export interface BroadcastInput {
  audience: "ENGINEERS" | "CLIENTS" | "ALL";
  specialty?: "CIVIL" | "ARCHITECTURAL";
  subject: string;
  message: string;
  projectId?: string;
  testOnly?: boolean;
}

export interface ContactWarning {
  id: number;
  createdAt: string;
  user: { id: string; name: string; role: string; email: string };
}

const unwrap = <T>(promise: Promise<{ data: ApiResponse<T> }>) =>
  promise.then((r) => r.data.data as T);

/** How many people would receive it. */
export const previewBroadcast = (input: BroadcastInput) =>
  unwrap<{ recipients: number }>(api.post("/admin/broadcast/preview", input));

/** Starts sending (email + in-app notification). */
export const sendBroadcast = (input: BroadcastInput) =>
  unwrap<{ recipients: number; test: boolean }>(api.post("/admin/broadcast", input));

export const fetchContactWarnings = () =>
  unwrap<ContactWarning[]>(api.get("/admin/contact-warnings"));
