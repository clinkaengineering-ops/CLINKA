import crypto from "crypto";

/**
 * The free allowance is for one engineer, not for one account. Two things tie
 * accounts of the same person together without asking for anything:
 *
 *  - the mailbox behind the address: Gmail delivers "a.hmed+x@gmail.com" and
 *    "ahmed@gmail.com" to the same person, and "+tag" works at most providers;
 *  - the browser: a random id kept in a cookie.
 *
 * Neither is proof (a second mailbox, a cleared browser get past them); they
 * make a new free allowance cost real effort each time instead of ten seconds.
 * An IP address is deliberately NOT used: mobile and home networks in the
 * region put thousands of people behind one address.
 */

/** The mailbox an address is delivered to, for comparing two accounts. */
export function emailKey(emailRaw: string): string {
  const email = String(emailRaw ?? "").trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at <= 0) return email;
  let local = email.slice(0, at), domain = email.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  // "+tag" is ignored by Gmail, Outlook, iCloud, Proton, Fastmail…
  local = local.split("+")[0];
  // Gmail ignores dots as well
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

export const DEVICE_COOKIE = "clk_sd";
const DEVICE_ID = /^[a-f0-9]{32}$/;

/** the device id a browser sent, if it is one of ours */
export function readDeviceId(cookies: Record<string, unknown> | undefined): string | null {
  const v = cookies?.[DEVICE_COOKIE];
  return typeof v === "string" && DEVICE_ID.test(v) ? v : null;
}

export const newDeviceId = () => crypto.randomBytes(16).toString("hex");
