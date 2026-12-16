// A project written by a guest before signing in. It is kept in this browser
// only, until the guest signs in (or signs up) as a client and publishes it.
import type { ServiceType } from "../api/project.api";

export interface PendingProjectDraft {
  title: string;
  description: string;
  budget: string;
  serviceType: ServiceType;
}

const KEY = "clinka.pendingProject";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function savePendingProjectDraft(draft: PendingProjectDraft): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {
    // Storage unavailable (private mode etc.): the guest just retypes after sign-in.
  }
}

export function loadPendingProjectDraft(): PendingProjectDraft | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingProjectDraft> & { savedAt?: number };
    if (!parsed.savedAt || Date.now() - parsed.savedAt > MAX_AGE_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    const serviceType =
      parsed.serviceType === "SUPERVISION" || parsed.serviceType === "REVIEW"
        ? parsed.serviceType
        : "DESIGN";
    return {
      title: String(parsed.title ?? ""),
      description: String(parsed.description ?? ""),
      budget: String(parsed.budget ?? ""),
      serviceType,
    };
  } catch {
    return null;
  }
}

export function hasPendingProjectDraft(): boolean {
  return loadPendingProjectDraft() !== null;
}

export function clearPendingProjectDraft(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
