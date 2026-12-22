import type { MailItem } from "../types";

export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  /** application/x-www-form-urlencoded body */
  form?: Array<[string, string]>;
  /** JSON body */
  json?: unknown;
  /** multipart/form-data body (file uploads). */
  multipart?: MultipartPart[];
  headers?: Record<string, string>;
  /** "bytes" returns `data`, "text" (default) returns `body`. */
  responseType?: "text" | "bytes";
}

export interface MultipartPart {
  name: string;
  value?: string;
  filename?: string;
  type?: string;
  data?: Uint8Array;
}

function bytesToBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** multipart/form-data body as base64 (native/relay transports). */
export function encodeMultipart(parts: MultipartPart[]): { contentType: string; base64: string } {
  const boundary = `----HwrApp${Math.random().toString(16).slice(2)}${Date.now()}`;
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const q = (s: string) => s.replace(/["\r\n]/g, "_");
  for (const p of parts) {
    const head = p.data
      ? `--${boundary}\r\nContent-Disposition: form-data; name="${q(p.name)}"; filename="${q(p.filename ?? "datei")}"\r\nContent-Type: ${p.type || "application/octet-stream"}\r\n\r\n`
      : `--${boundary}\r\nContent-Disposition: form-data; name="${q(p.name)}"\r\n\r\n`;
    chunks.push(enc.encode(head), p.data ?? enc.encode(p.value ?? ""), enc.encode("\r\n"));
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`));
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return { contentType: `multipart/form-data; boundary=${boundary}`, base64: bytesToBase64(all) };
}

export { bytesToBase64 };

export interface HttpResponse {
  status: number;
  /** Final URL after redirects. */
  url: string;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: string;
  data: Uint8Array | null;
}

/**
 * The only platform-specific piece of the networking stack.
 * - native: Rust reqwest + persistent cookie jar (Tauri commands, no CORS)
 * - capacitor: CapacitorHttp (Android/iOS native HTTP, shared WebView cookie store)
 * - web: relay (`proxy/server.js`) holding the cookie jar per session
 * All follow redirects and store cookies from every hop.
 */
export interface Transport {
  readonly kind: "native" | "capacitor" | "web";
  /** Request to an HWR host (with cookies). */
  request(req: HttpRequest): Promise<HttpResponse>;
  /** Anonymous GET of a public calendar (.ics) on any https host; returns the text. */
  fetchPublic(url: string): Promise<string>;
  clearCookies(): Promise<void>;
  /** IMAP fallback (mail.stud.hwr-berlin.de:993). Native reads credentials from the OS store. */
  imapRecent(username: string, password: string, sinceTs: number, max: number): Promise<MailItem[]>;
}

export class TransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransportError";
  }
}

/** Only HWR hosts and the canteen menu may be contacted – the relay and the native layer enforce the same rule. */
export function isAllowedHost(url: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && (h === "hwr-berlin.de" || h.endsWith(".hwr-berlin.de") || h === "www.stw.berlin");
  } catch {
    return false;
  }
}
