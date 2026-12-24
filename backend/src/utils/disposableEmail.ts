/**
 * Throw-away mailboxes: an address that lives ten minutes is used to open a new
 * account for every free allowance. Registration refuses them.
 *
 * No list of these is ever complete — new domains appear every week. This one
 * holds the services people actually reach for, plus the name patterns most of
 * the others follow; the free-plan guard (one allowance per person and per
 * device, structural/freeGuard.ts) is what catches the rest.
 */
const DOMAINS = new Set([
  "mailinator.com", "mailinator.net", "mailinator.org", "mailinator2.com", "guerrillamail.com", "guerrillamail.net",
  "guerrillamail.org", "guerrillamail.biz", "guerrillamail.de", "guerrillamailblock.com", "grr.la", "sharklasers.com",
  "pokemail.net", "spam4.me", "10minutemail.com", "10minutemail.net", "10minutemail.org", "10minemail.com",
  "20minutemail.com", "temp-mail.org", "temp-mail.io", "tempmail.com", "tempmail.net", "tempmail.io", "tempmail.dev",
  "tempmailo.com", "tempmail.plus", "temp-mail.ru", "tempr.email", "tempail.com", "tempinbox.com", "tempmailaddress.com",
  "tmpmail.org", "tmpmail.net", "tmpeml.com", "tmail.ws", "tmails.net", "tmailor.com", "throwawaymail.com",
  "throwaway.email", "trashmail.com", "trashmail.net", "trashmail.de", "trash-mail.com", "trashmail.io", "trashmail.me",
  "trbvm.com", "yopmail.com", "yopmail.fr", "yopmail.net", "cool.fr.nf", "jetable.fr.nf", "nospam.ze.tc", "nomail.xl.cx",
  "mega.zik.dj", "speed.1s.fr", "courriel.fr.nf", "moncourrier.fr.nf", "monemail.fr.nf", "monmail.fr.nf", "getnada.com",
  "nada.email", "nada.ltd", "getairmail.com", "dispostable.com", "disposablemail.com", "discard.email", "discardmail.com",
  "discardmail.de", "maildrop.cc", "mailnesia.com", "mailcatch.com", "mailnull.com", "mailsac.com", "mailtemp.info",
  "mail-temp.com", "mail.tm", "mail.gw", "mailto.plus", "fexpost.com", "fexbox.org", "mailbox.in.ua", "rover.info",
  "inpwa.com", "intopwa.com", "tofeat.com", "chitthi.in", "fakeinbox.com", "fakemail.net", "fakemailgenerator.com",
  "fake-mail.net", "emailfake.com", "email-fake.com", "emailondeck.com", "emailtemporario.com.br", "mohmal.com",
  "mohmal.in", "mohmal.im", "moakt.com", "moakt.cc", "moakt.ws", "tmpbox.net", "bareed.ws", "disbox.net", "disbox.org",
  "burnermail.io", "33mail.com", "anonaddy.me", "inboxkitten.com", "inboxbear.com", "spamgourmet.com", "spambox.us",
  "spamex.com", "spamfree24.org", "mytemp.email", "mytrashmail.com", "mintemail.com", "minuteinbox.com", "muellmail.com",
  "wegwerfmail.de", "wegwerfmail.net", "wegwerfmail.org", "einrot.com", "cuvox.de", "dayrep.com", "fleckens.hu",
  "gustr.com", "jourrapide.com", "rhyta.com", "superrito.com", "teleworm.us", "armyspy.com", "harakirimail.com",
  "luxusmail.org", "linshiyouxiang.net", "crazymailing.com", "emltmp.com", "ezztt.com", "dropmail.me", "10mail.org",
  "yomail.info", "zeroe.ml", "laafd.com", "vusra.com", "cutradition.com", "byom.de", "owlymail.com", "1secmail.com",
  "1secmail.net", "1secmail.org", "esiix.com", "wwjmp.com", "xojxe.com", "yoggm.com", "kzccv.com", "qiott.com",
  "txcct.com", "dcctb.com", "vjuum.com", "oosln.com", "bheps.com", "rteet.com", "gufum.com", "nedoz.com", "cevipsa.com",
  "smailpro.com", "gmailnator.com", "emailnator.com", "generator.email",
  "temporary-mail.net", "tempemail.co", "tempemail.net", "temp-inbox.com", "instantemailaddress.com", "mailpoof.com",
  "mailhazard.com", "mailhazard.us", "mailimate.com", "sneakemail.com", "spamherelots.com", "thisisnotmyrealemail.com",
  "trashymail.com", "uroid.com", "venompen.com", "veryrealemail.com", "zetmail.com", "guerillamail.com", "anonbox.net",
  "deadaddress.com", "despam.it", "devnullmail.com", "dodgeit.com", "dodgit.com", "e4ward.com", "filzmail.com",
  "gishpuppy.com", "incognitomail.com", "incognitomail.org", "jetable.org", "kasmail.com", "klzlk.com", "lroid.com",
  "mailexpire.com", "mailforspam.com", "mailin8r.com", "mailmoat.com", "mailshell.com", "mailzilla.com", "nobulk.com",
  "noclickemail.com", "nogmailspam.info", "nomail.xl.cx", "nowmymail.com", "objectmail.com", "obobbo.com", "oneoffemail.com",
  "pookmail.com", "proxymail.eu", "rcpt.at", "safetymail.info", "sogetthis.com", "soodonims.com", "spamavert.com",
  "spambob.com", "spamcero.com", "spamday.com", "spamhole.com", "spaml.com", "tempemail.com", "temporaryemail.net",
  "temporaryinbox.com", "thankyou2010.com", "tradermail.info", "wh4f.org", "whyspam.me", "willselfdestruct.com",
  "xagloo.com", "yep.it", "zoemail.org", "mailna.co", "mailna.in", "mailna.me", "mozej.com", "vmani.com", "tafmail.com",
]);

/** names these services give their domains: "temp-mail", "10minute…", "trashmail", "disposable", "throwaway", "fakeinbox"… */
const PATTERN = /(^|[.-])(temp|tmp|trash|throwaway|disposable|fake|spam|burner|guerrilla|guerilla|mailinator|yopmail|minute)(-?)(e?mail|inbox|box|addr)|(^|\.)\d{1,2}(min|minute|minutes)(e?mail)?\b|mailinator|yopmail|guerrillamail|tempmail|temp-mail|trashmail|throwaway/i;

export function isDisposableEmail(email: string): boolean {
  const domain = String(email ?? "").trim().toLowerCase().split("@").pop() ?? "";
  if (!domain || !domain.includes(".")) return false;
  if (DOMAINS.has(domain)) return true;
  // a sub-domain of a listed one (abc.mailinator.com)
  const parts = domain.split(".");
  for (let i = 1; i < parts.length - 1; i++) if (DOMAINS.has(parts.slice(i).join("."))) return true;
  return PATTERN.test(domain);
}

export const DISPOSABLE_EMAIL_MESSAGE = "البريد المؤقت غير مقبول، استخدم بريدك الحقيقي. — Temporary email addresses are not accepted. Please use your real email address.";
