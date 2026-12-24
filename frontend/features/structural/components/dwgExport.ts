// The sheets as DWG: the browser writes the DXF, the server repacks it as DWG (LibreDWG). When the server cannot
// — the writer is not installed there, or it fails on this file — the caller gets null and keeps the DXF, which
// every CAD program opens.
import { resolveApiBaseUrl } from "@/lib/apiBaseUrl";

export async function dxfToDwg(dxf: string): Promise<Uint8Array | null> {
  const res = await fetch(`${resolveApiBaseUrl()}/cad/dxf-to-dwg`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: new Blob([dxf]),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  // a DWG starts with its version, "AC10xx"
  return bytes.length > 1000 && /^AC10\d\d$/.test(String.fromCharCode(...bytes.subarray(0, 6))) ? bytes : null;
}

/** Hands a file made in the browser to the user. */
export function saveBytes(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
