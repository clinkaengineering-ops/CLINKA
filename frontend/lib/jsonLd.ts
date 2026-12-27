/**
 * JSON for a <script> element. JSON.stringify leaves "<" as it is, so a title holding "</script>" would end the
 * element and the rest of it would be read as the page's own HTML. As \u003c it is the same text and closes nothing.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
