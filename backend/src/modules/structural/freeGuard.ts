import crypto from "crypto";

/**
 * The free allowance is for one engineer, not for one account. Three things tie
 * accounts of the same person together without asking for anything:
 *
 *  - the mailbox behind the address: Gmail delivers "a.hmed+x@gmail.com" and
 *    "ahmed@gmail.com" to the same person, and "+tag" works at most providers;
 *  - the browser: a random id kept in a cookie;
 *  - the network: the address the request comes from, for FREE_IP_DAYS only.
 *
 * None is proof (a second mailbox, a cleared browser, a restarted router get
 * past them one at a time); together they make a new free allowance cost real
 * effort each time instead of ten seconds.
 *
 * The network tie is the blunt one, which is why it expires: a home line gets
 * a new address every few days, and a mobile network puts many strangers
 * behind one address — so an engineer may find the free projects "used" by
 * someone they never met. The time limit keeps that rare and temporary.
 */

/** how long free projects counted from a network address use the allowance of every account on that address; 0 = off */
export const FREE_IP_DAYS = (() => {
  const n = Number(process.env.STRUCTURAL_FREE_IP_DAYS ?? 30);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 365) : 30;
})();

/**
 * A network address as it is stored: a keyed hash, so the table never holds
 * anyone's address. An IPv6 address is cut to its /64 — the part that names the
 * line; the rest changes with every device and every day.
 */
export function ipKey(ipRaw: string | undefined | null): string | null {
  let ip = String(ipRaw ?? "").trim().toLowerCase();
  if (!ip) return null;
  if (ip.startsWith("::ffff:")) ip = ip.slice(7); // IPv4 written as IPv6
  if (ip === "::1" || ip === "127.0.0.1") return null; // the machine itself: not a network
  if (ip.includes(":")) {
    // expand "::" and keep the first four groups
    const [head, tail = ""] = ip.split("::");
    const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
    const groups = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
    ip = groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
  }
  const secret = process.env.JWT_SECRET ?? "clinka-structural";
  return crypto.createHmac("sha256", secret).update(ip).digest("hex").slice(0, 32);
}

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
