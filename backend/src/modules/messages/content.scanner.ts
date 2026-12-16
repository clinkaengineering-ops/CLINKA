import ApiError from "../../utils/ApiError";

const FLAGGED_REASON =
  "Sharing contact information or external links is not allowed on this platform.";

export const CONTACT_INFO_ERROR =
  "ممنوع كتابة أرقام تليفون أو إيميل أو لينكات أو حسابات تواصل. التواصل يكون من خلال رسائل المنصة فقط. " +
  "Phone numbers, emails, links and social accounts are not allowed. Please communicate through CLINKA messages only.";

// Phone-number patterns. They are checked against normalized text (see below),
// so "٠١٠ ١٢٣ ٤٥٦٧٨" or "010-1234-5678" are caught as well.
const PHONE_PATTERNS: RegExp[] = [
  // Egyptian mobile: 01[0125] + 8 digits
  /01[0125]\d{8}\b/,
  // Saudi / Gulf mobile: 05 + 8 digits
  /\b05\d{8}\b/,
  // International phone
  /\+\d{1,3}\d{6,14}\b/,
  /\b00\d{7,15}\b/,
];

const OTHER_PATTERNS: RegExp[] = [
  // WhatsApp
  /whatsapp|واتساب|واتس اب|whats\s*app|wts|watsapp/i,
  // Telegram
  /t\.me\/|telegram|تيليجرام|تيليغرام|تلجرام/i,
  // External URLs
  /https?:\/\/|www\./i,
  /\b[\w-]+\.(com|net|org|io|co|app|me|ly|link)\b/i,
  // Email
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  // Social handles (@username, min 3 chars)
  /(?:^|[\s([{>])@[a-zA-Z0-9_.]{3,}\b/,
  // Bypass phrases
  /contact\s+me\s+on|call\s+me|تواصل\s+معي|كلمني\s+على|ابعتلي\s+على|كلمني\s+واتس/i,
  /outside\s+the\s+platform|خارج\s+المنصة|على\s+واتس|على\s+تيليجرام/i,
];

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits → 0-9. */
function toAsciiDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Normalizes text for detection: ASCII digits, and single spaces / dashes
 * between digits removed so "010 1234 5678", "010-1234-5678" and "0 1 0 1…"
 * read as one number. "/", "." and line breaks are NOT joined, so dates, times
 * and prices ("05/12/2026 10", "1.500.000") are not mistaken for phones.
 */
function normalizeForScan(text: string): string {
  return toAsciiDigits(text).replace(/(\d)[ \t -]{1,2}(?=\d)/g, "$1");
}

function looksLikePhone(text: string): boolean {
  const normalized = normalizeForScan(text);
  return PHONE_PATTERNS.some((p) => p.test(normalized));
}

/** True when the text contains a phone number, email, link or contact handle. */
export function containsContactInfo(text: string | null | undefined): boolean {
  if (!text || !text.trim()) return false;
  const normalized = normalizeForScan(text.trim());
  return [...PHONE_PATTERNS, ...OTHER_PATTERNS].some((p) => p.test(normalized));
}

export function scanMessageContent(text: string): {
  flagged: boolean;
  reason: string | null;
} {
  return containsContactInfo(text)
    ? { flagged: true, reason: FLAGGED_REASON }
    : { flagged: false, reason: null };
}

/**
 * Rejects a request (400) when any of the given fields contains contact info.
 * Used for bids and engineer profiles: the user is asked to edit the text,
 * nobody is banned for it.
 */
export function assertNoContactInfo(
  fields: Record<string, string | null | undefined>,
): void {
  for (const value of Object.values(fields)) {
    if (containsContactInfo(value)) {
      throw new ApiError(400, CONTACT_INFO_ERROR);
    }
  }
}

const REDACTED = "•••";
// A run of digits (any script) with optional separators, possibly starting with "+".
const DIGIT_RUN = /\+?[\d٠-٩۰-۹][\d٠-٩۰-۹ \t -]{6,}[\d٠-٩۰-۹]/g;
const REDACT_PATTERNS: RegExp[] = [
  /https?:\/\/\S+/gi,
  /www\.\S+/gi,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  /t\.me\/\S+/gi,
  /\b[\w-]+\.(com|net|org|io|co|app|me|ly|link)\b\S*/gi,
  /(^|[\s([{>])@[a-zA-Z0-9_.]{3,}\b/g,
];

/**
 * Hides contact details in text that was saved before the filter existed
 * (old bids, old bios). Other text is left exactly as written.
 */
export function redactContactInfo<T extends string | null | undefined>(text: T): T {
  if (!text) return text;
  let out: string = text.replace(DIGIT_RUN, (run) => (looksLikePhone(run) ? REDACTED : run));
  for (const pattern of REDACT_PATTERNS) {
    out = out.replace(pattern, (match, lead) =>
      typeof lead === "string" && pattern.source.startsWith("(^|") ? `${lead}${REDACTED}` : REDACTED,
    );
  }
  return out as T;
}
