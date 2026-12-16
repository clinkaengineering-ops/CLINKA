// Notifications are stored in English by the server. In Arabic we show a
// translated title (by type) and, when the message names a project in quotes,
// a translated message with that project's title. Anything we cannot translate
// is shown as stored, so nothing is ever lost.
type Translate = (k: string, params?: Record<string, string | number>) => string;

export function localizeNotification(
  n: { type: string; title: string; body?: string | null },
  t: Translate,
  lang: "ar" | "en",
): { title: string; body?: string | null } {
  if (lang === "en") return { title: n.title, body: n.body };

  const titleKey = `notifType.${n.type}`;
  const title = t(titleKey);
  const translatedTitle = title !== titleKey ? title : n.title;

  const bodyKey = `notifBody.${n.type}`;
  const template = t(bodyKey, { project: "{project}" });
  const project = n.body?.match(/"([^"]+)"/)?.[1];
  let body = n.body;
  if (template !== bodyKey && (project || !template.includes("{project}"))) {
    body = template.replace("{project}", project ?? "");
  }
  return { title: translatedTitle, body };
}
