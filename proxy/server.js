// HWR App web relay (no dependencies, Node ≥ 20).
//
// The browser cannot talk to HWR directly (CORS, cookies). This relay:
//   POST /api/relay          { sid, method, url, form?, json?, bodyBase64?, headers?, responseType? }
//   POST /api/cookies/clear  { sid }
//   POST /api/imap/recent    { username, password, sinceTs, max }
//   PUT  /api/feed/:token    { ics }         – stores the calendar feed
//   DELETE /api/feed/:token
//   GET  /feed/:token.ics                    – webcal subscription
//   POST /api/ai/messages, GET /api/ai/status – Claude access for registered devices (KI-Funktionen)
//   GET  /api/videos/search?site=&q=         – keyless YouTube/Studyflix results for study plans
// and serves the built web app from ../dist.
//
// Only https://*.hwr-berlin.de may be contacted. Cookie jars live in memory per sid.

import crypto from "node:crypto";
import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import tls from "node:tls";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSearchPage, SEARCH_HEADERS, searchPageUrl } from "../shared/videoSearch.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const DATA = path.join(ROOT, "proxy", "data");

// ------------------------------------------------------------------ .env
function loadEnv(file) {
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    /* no .env */
  }
}
loadEnv(path.join(ROOT, ".env"));

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 HWR-App/2.1";

function isAllowedHost(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && (h === "hwr-berlin.de" || h.endsWith(".hwr-berlin.de") || h === "www.stw.berlin");
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ cookie jar
/** sid → Map<"domain|path|name", cookie> */
const jars = new Map();
const JAR_TTL = 12 * 3600 * 1000;

function jarFor(sid) {
  let j = jars.get(sid);
  if (!j) {
    j = { cookies: new Map(), touched: Date.now() };
    jars.set(sid, j);
  }
  j.touched = Date.now();
  return j;
}
setInterval(() => {
  const now = Date.now();
  for (const [sid, j] of jars) if (now - j.touched > JAR_TTL) jars.delete(sid);
}, 600_000).unref();

function storeCookies(jar, url, setCookies) {
  const u = new URL(url);
  for (const raw of setCookies) {
    const parts = raw.split(";").map((s) => s.trim());
    const eq = parts[0].indexOf("=");
    if (eq < 1) continue;
    const name = parts[0].slice(0, eq);
    const value = parts[0].slice(eq + 1);
    let domain = u.hostname.toLowerCase();
    let hostOnly = true;
    let cpath = "/";
    let expires = null;
    let secure = false;
    for (const attr of parts.slice(1)) {
      const [k, ...rest] = attr.split("=");
      const v = rest.join("=");
      switch (k.toLowerCase()) {
        case "domain":
          domain = v.replace(/^\./, "").toLowerCase();
          hostOnly = false;
          break;
        case "path":
          cpath = v || "/";
          break;
        case "max-age":
          expires = Date.now() + Number(v) * 1000;
          break;
        case "expires":
          if (expires === null) expires = Date.parse(v);
          break;
        case "secure":
          secure = true;
          break;
      }
    }
    const key = `${domain}|${cpath}|${name}`;
    if (expires !== null && expires <= Date.now()) jar.cookies.delete(key);
    else jar.cookies.set(key, { name, value, domain, hostOnly, path: cpath, expires, secure });
  }
}

function cookieHeader(jar, url) {
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  const now = Date.now();
  const out = [];
  for (const [key, c] of jar.cookies) {
    if (c.expires !== null && c.expires <= now) {
      jar.cookies.delete(key);
      continue;
    }
    const domainOk = c.hostOnly ? host === c.domain : host === c.domain || host.endsWith(`.${c.domain}`);
    if (!domainOk || !u.pathname.startsWith(c.path)) continue;
    out.push(`${c.name}=${c.value}`);
  }
  return out.join("; ");
}

// ------------------------------------------------------------------ relay
async function relay({ sid, method, url, form, json, bodyBase64, headers, responseType }) {
  if (typeof sid !== "string" || sid.length < 8) throw httpError(400, "Ungültige Sitzung");
  if (!isAllowedHost(url)) throw httpError(403, "Nur HWR-Server sind erlaubt");
  const jar = jarFor(sid);

  let curMethod = method === "POST" ? "POST" : "GET";
  let body;
  const baseHeaders = { "user-agent": USER_AGENT, "accept-language": "de-DE,de;q=0.9,en;q=0.5" };
  for (const [k, v] of Object.entries(headers ?? {})) {
    const lk = k.toLowerCase();
    if (!["cookie", "host", "content-length"].includes(lk)) baseHeaders[lk] = String(v);
  }
  if (curMethod === "POST") {
    if (form) {
      body = new URLSearchParams(form).toString();
      baseHeaders["content-type"] ??= "application/x-www-form-urlencoded";
    } else if (json !== undefined && json !== null) {
      body = JSON.stringify(json);
      baseHeaders["content-type"] ??= "application/json";
    } else if (typeof bodyBase64 === "string") {
      // multipart upload (content-type with boundary comes from the client)
      body = Buffer.from(bodyBase64, "base64");
    }
  }

  let cur = url;
  for (let hop = 0; hop < 12; hop++) {
    const h = { ...baseHeaders };
    const ck = cookieHeader(jar, cur);
    if (ck) h.cookie = ck;
    if (curMethod === "GET") delete h["content-type"];
    const res = await fetch(cur, { method: curMethod, headers: h, body: curMethod === "POST" ? body : undefined, redirect: "manual" });
    storeCookies(jar, cur, res.headers.getSetCookie?.() ?? []);
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = new URL(loc, cur).toString();
      if (!isAllowedHost(next)) throw httpError(403, `Weiterleitung zu fremdem Server blockiert: ${new URL(next).hostname}`);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && curMethod === "POST")) {
        curMethod = "GET";
        body = undefined;
      }
      cur = next;
      await res.arrayBuffer().catch(() => undefined);
      continue;
    }
    const outHeaders = {};
    res.headers.forEach((v, k) => {
      if (k !== "set-cookie") outHeaders[k] = v;
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, url: cur, headers: outHeaders, buf, bytes: responseType === "bytes" };
  }
  throw httpError(508, "Zu viele Weiterleitungen");
}

// ------------------------------------------------------------------ IMAP (minimal, read-only)
const IMAP_HOST = "mail.stud.hwr-berlin.de";

function decodeWords(s) {
  return s.replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
    try {
      const bytes = enc.toUpperCase() === "B" ? Buffer.from(txt, "base64") : qpBytes(txt.replace(/_/g, " "));
      return new TextDecoder(cs.toLowerCase()).decode(bytes);
    } catch {
      return txt;
    }
  });
}
function qpBytes(s) {
  const out = [];
  const src = s.replace(/=\r?\n/g, "");
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 1, i + 3))) {
      out.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(...Buffer.from(src[i], "latin1"));
  }
  return Buffer.from(out);
}
function headerValue(headers, name) {
  const m = headers.replace(/\r?\n[ \t]+/g, " ").match(new RegExp(`^${name}:\\s*(.*)$`, "im"));
  return m ? decodeWords(m[1].trim()) : "";
}
function htmlToText(h) {
  return h
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"');
}
/** Very small MIME walker: returns the first text/plain (or text/html) part as text. */
function mimeText(headers, body) {
  const ctype = headerValue(headers, "Content-Type") || "text/plain";
  const cte = headerValue(headers, "Content-Transfer-Encoding").toLowerCase();
  const charset = (ctype.match(/charset="?([^";\s]+)"?/i)?.[1] ?? "utf-8").toLowerCase();
  const boundary = ctype.match(/boundary="?([^";]+)"?/i)?.[1];
  if (/^multipart\//i.test(ctype) && boundary) {
    const parts = body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith("--"));
    let html = null;
    for (const p of parts) {
      const sep = p.search(/\r?\n\r?\n/);
      if (sep < 0) continue;
      const ph = p.slice(0, sep);
      const pb = p.slice(sep).replace(/^\r?\n\r?\n/, "");
      const pct = headerValue(ph, "Content-Type").toLowerCase();
      if (/attachment/i.test(headerValue(ph, "Content-Disposition"))) continue;
      const t = mimeText(ph, pb);
      if (pct.startsWith("text/plain") && t) return t;
      if (t && html === null) html = t;
    }
    return html ?? "";
  }
  let bytes;
  if (cte === "base64") bytes = Buffer.from(body.replace(/\s+/g, ""), "base64");
  else if (cte === "quoted-printable") bytes = qpBytes(body);
  else bytes = Buffer.from(body, "latin1");
  let text;
  try {
    text = new TextDecoder(charset).decode(bytes);
  } catch {
    text = bytes.toString("utf8");
  }
  if (/text\/html/i.test(ctype)) text = htmlToText(text);
  return text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

function imapRecent(username, password, sinceTs, max) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host: IMAP_HOST, port: 993, servername: IMAP_HOST });
    sock.setTimeout(30_000, () => sock.destroy(new Error("IMAP-Zeitüberschreitung")));
    let buf = Buffer.alloc(0);
    let tagN = 0;
    let pending = null; // { tag, resolve, reject }
    let greeted = false;
    let onGreeting;

    const quote = (s) => `"${String(s).replace(/(["\\])/g, "\\$1")}"`;
    const cmd = (line) =>
      new Promise((res, rej) => {
        const tag = `A${++tagN}`;
        pending = { tag, res, rej };
        sock.write(`${tag} ${line}\r\n`);
      });

    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!greeted) {
        const nl = buf.indexOf("\r\n");
        if (nl >= 0) {
          greeted = true;
          buf = buf.subarray(nl + 2);
          onGreeting();
        }
      }
      if (pending) {
        const s = buf.toString("latin1");
        const re = new RegExp(`(^|\\r\\n)${pending.tag} (OK|NO|BAD)([^\\r\\n]*)\\r\\n`);
        const m = s.match(re);
        if (m) {
          const end = m.index + m[0].length;
          const text = s.slice(0, m.index + m[1].length);
          buf = buf.subarray(Buffer.byteLength(s.slice(0, end), "latin1"));
          const p = pending;
          pending = null;
          if (m[2] === "OK") p.res(text);
          else p.rej(new Error(`IMAP: ${m[3].trim()}`));
        }
      }
    });
    sock.on("error", reject);

    onGreeting = async () => {
      try {
        // SASL PLAIN (initial response) works with any characters in the password, unlike LOGIN.
        const plain = Buffer.from(`\0${username}\0${password}`, "utf8").toString("base64");
        await cmd(`AUTHENTICATE PLAIN ${plain}`).catch(async () => cmd(`LOGIN ${quote(username)} ${quote(password)}`));
        await cmd("EXAMINE INBOX");
        const d = new Date(sinceTs * 1000);
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const search = await cmd(`UID SEARCH SINCE ${d.getUTCDate()}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`);
        const uids = (search.match(/\* SEARCH([^\r\n]*)/)?.[1] ?? "").trim().split(/\s+/).filter(Boolean).map(Number);
        const pick = uids.sort((a, b) => b - a).slice(0, max);
        const items = [];
        if (pick.length) {
          const raw = await cmd(`UID FETCH ${pick.join(",")} (UID BODY.PEEK[HEADER] BODY.PEEK[TEXT]<0.20000>)`);
          // Split into messages by "* n FETCH"
          const msgs = raw.split(/\r\n(?=\* \d+ FETCH)|^(?=\* \d+ FETCH)/);
          for (const m of msgs) {
            const uid = m.match(/UID (\d+)/)?.[1];
            const lit = (label) => {
              const re = new RegExp(`${label}(?:<0>)? \\{(\\d+)\\}\\r\\n`);
              const mm = m.match(re);
              if (!mm) return "";
              const start = mm.index + mm[0].length;
              return Buffer.from(m.slice(start), "latin1").subarray(0, Number(mm[1])).toString("latin1");
            };
            const hdr = lit("BODY\\[HEADER\\]");
            if (!uid || !hdr) continue;
            const text = lit("BODY\\[TEXT\\]");
            const fromRaw = headerValue(hdr, "From");
            const addr = fromRaw.match(/<([^>]+)>/)?.[1] ?? fromRaw.trim();
            const name = fromRaw.replace(/<[^>]+>/, "").replace(/"/g, "").trim() || addr;
            const date = Date.parse(headerValue(hdr, "Date"));
            items.push({
              id: `imap:${uid}`,
              source: "imap",
              sender: name,
              senderAddr: addr,
              subject: headerValue(hdr, "Subject"),
              receivedTs: Number.isFinite(date) ? Math.floor(date / 1000) : sinceTs,
              body: mimeText(hdr, text).slice(0, 20000),
              url: null,
              courseName: null,
            });
          }
        }
        await cmd("LOGOUT").catch(() => undefined);
        sock.end();
        resolve(items.sort((a, b) => b.receivedTs - a.receivedTs));
      } catch (e) {
        sock.destroy();
        reject(e);
      }
    };
  });
}

// ------------------------------------------------------------------ feeds (persisted)
fs.mkdirSync(DATA, { recursive: true });
const feedFile = (token) => path.join(DATA, `feed-${token}.ics`);
const validToken = (t) => /^[a-f0-9]{32,64}$/.test(t);

// ------------------------------------------------------------------ public calendars (any host)

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}

/** Anonymous GET of a public .ics (no cookies). Blocks local/private targets so the relay is no SSRF hop. */
async function fetchPublicIcs(rawUrl) {
  let url = String(rawUrl ?? "").trim().replace(/^webcals?:\/\//i, "https://");
  for (let hop = 0; hop < 6; hop++) {
    let u;
    try {
      u = new URL(url);
    } catch {
      throw httpError(400, "Ungültige Adresse");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw httpError(400, "Nur http(s)-Adressen");
    const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
    if (addrs.length === 0) throw httpError(502, `Server ${u.hostname} nicht gefunden`);
    if (addrs.some((a) => isPrivateAddress(a.address))) throw httpError(403, "Lokale Adressen sind nicht erlaubt");
    const res = await fetch(u, { headers: { "user-agent": USER_AGENT, accept: "text/calendar, */*" }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      url = new URL(loc, u).toString();
      continue;
    }
    if (!res.ok) throw httpError(502, `Kalender-Server antwortet mit HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 10 * 1024 * 1024) throw httpError(413, "Kalenderdatei ist zu groß (> 10 MB)");
    const text = buf.toString("utf8");
    if (!text.includes("BEGIN:VCALENDAR")) throw httpError(422, "Die Adresse liefert keinen Kalender (.ics)");
    return text;
  }
  throw httpError(508, "Zu viele Weiterleitungen");
}

// ------------------------------------------------------------------ multi-device sync
// Accounts are bound to the HWR login: registering a device requires a successful Moodle login
// (checked here, the password is not stored). Each device gets its own random token; only its
// SHA-256 hash is kept, so a revoked device can never sync again.

const ACCOUNTS = path.join(DATA, "accounts");
fs.mkdirSync(ACCOUNTS, { recursive: true });
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const accountFile = (user) => path.join(ACCOUNTS, `${sha256(String(user).trim().toLowerCase())}.json`);
const MAX_STATE_BYTES = 8 * 1024 * 1024;

function loadAccount(user) {
  try {
    return JSON.parse(fs.readFileSync(accountFile(user), "utf8"));
  } catch {
    return { user: String(user).trim().toLowerCase(), devices: [], state: {}, rev: 0 };
  }
}
function saveAccount(acc) {
  const f = accountFile(acc.user);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(acc));
  fs.renameSync(`${f}.tmp`, f);
}

/** token → { user, deviceId }, rebuilt from disk at start. */
const tokenIndex = new Map();
for (const f of fs.readdirSync(ACCOUNTS).filter((n) => n.endsWith(".json"))) {
  try {
    const acc = JSON.parse(fs.readFileSync(path.join(ACCOUNTS, f), "utf8"));
    for (const d of acc.devices) tokenIndex.set(d.tokenHash, { user: acc.user, deviceId: d.id });
  } catch {
    /* skip broken file */
  }
}

/** Simple fixed-window rate limit for login checks. */
const attempts = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || now - a.start > windowMs) {
    attempts.set(key, { start: now, n: 1 });
    return;
  }
  if (++a.n > max) throw httpError(429, "Zu viele Versuche – bitte später erneut");
}

async function verifyMoodleLogin(username, password) {
  const sid = `verify-${crypto.randomUUID()}`;
  try {
    const loginUrl = "https://moodle.hwr-berlin.de/login/index.php";
    const page = await relay({ sid, method: "GET", url: loginUrl });
    const html = page.buf.toString("utf8");
    const token = html.match(/name="logintoken"\s+value="([^"]+)"/)?.[1];
    const form = [["anchor", ""], ["username", username], ["password", password]];
    if (token) form.push(["logintoken", token]);
    const res = await relay({ sid, method: "POST", url: loginUrl, form });
    return !res.url.includes("/login/index.php");
  } finally {
    jars.delete(sid);
  }
}

function authDevice(req) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,})$/.exec(req.headers.authorization ?? "");
  const entry = m ? tokenIndex.get(sha256(m[1])) : null;
  if (!entry) {
    const e = httpError(401, "Dieses Gerät ist nicht (mehr) angemeldet");
    e.extra = { revoked: true };
    throw e;
  }
  const acc = loadAccount(entry.user);
  const device = acc.devices.find((d) => d.id === entry.deviceId);
  if (!device) {
    tokenIndex.delete(sha256(m[1]));
    const e = httpError(401, "Dieses Gerät wurde entfernt");
    e.extra = { revoked: true };
    throw e;
  }
  return { acc, device };
}

const publicDevice = (d, selfId) => ({ id: d.id, name: d.name, os: d.os, createdAt: d.createdAt, lastSeen: d.lastSeen, lastSync: d.lastSync, current: d.id === selfId });
const clip = (v, n) => String(v ?? "").slice(0, n);

async function handleSync(req, res, pathname, ip) {
  if (req.method === "POST" && pathname === "/api/sync/register") {
    rateLimit(`reg:${ip}`, 10, 10 * 60_000);
    const { username, password, name, os } = await readJson(req, 64 * 1024);
    if (!username || !password) throw httpError(400, "Zugangsdaten fehlen");
    if (!(await verifyMoodleLogin(String(username), String(password)))) throw httpError(403, "HWR-Anmeldung fehlgeschlagen");
    const acc = loadAccount(username);
    const token = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    const device = { id: crypto.randomUUID(), name: clip(name, 60) || "Gerät", os: clip(os, 60), tokenHash: sha256(token), createdAt: now, lastSeen: now, lastSync: null };
    acc.devices.push(device);
    saveAccount(acc);
    tokenIndex.set(device.tokenHash, { user: acc.user, deviceId: device.id });
    return sendJson(res, 200, { deviceId: device.id, token });
  }

  const { acc, device } = authDevice(req);
  device.lastSeen = Date.now();

  if (req.method === "GET" && pathname === "/api/sync/devices") {
    saveAccount(acc);
    return sendJson(res, 200, acc.devices.map((d) => publicDevice(d, device.id)));
  }
  if (req.method === "PATCH" && pathname === "/api/sync/devices/self") {
    const { name, os } = await readJson(req, 16 * 1024);
    if (name) device.name = clip(name, 60);
    if (os) device.os = clip(os, 60);
    saveAccount(acc);
    return sendJson(res, 200, publicDevice(device, device.id));
  }
  const del = pathname.match(/^\/api\/sync\/devices\/([0-9a-f-]{36})$/);
  if (req.method === "DELETE" && del) {
    const victim = acc.devices.find((d) => d.id === del[1]);
    if (!victim) throw httpError(404, "Gerät nicht gefunden");
    acc.devices = acc.devices.filter((d) => d.id !== victim.id);
    tokenIndex.delete(victim.tokenHash);
    saveAccount(acc);
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === "POST" && pathname === "/api/sync/exchange") {
    const { since, changes } = await readJson(req, MAX_STATE_BYTES);
    // Last writer wins per key (client timestamps).
    let changed = false;
    for (const [key, entry] of Object.entries(changes ?? {})) {
      if (!/^[a-z0-9_]{1,64}$/.test(key) || typeof entry !== "object" || entry === null) continue;
      const ts = Number(entry.ts) || 0;
      const v = entry.v === null ? null : String(entry.v);
      const cur = acc.state[key];
      if (!cur || ts > cur.ts) {
        acc.state[key] = { v, ts, rev: acc.rev + 1, by: device.id };
        changed = true;
      }
    }
    if (changed) acc.rev += 1;
    if (Buffer.byteLength(JSON.stringify(acc.state)) > MAX_STATE_BYTES) throw httpError(413, "Sync-Daten zu groß");
    device.lastSync = Date.now();
    saveAccount(acc);
    const out = {};
    for (const [key, e] of Object.entries(acc.state)) if (e.rev > (Number(since) || 0) && e.by !== device.id) out[key] = { v: e.v, ts: e.ts };
    return sendJson(res, 200, { rev: acc.rev, changes: out });
  }
  throw httpError(404, "Unbekannter Endpunkt");
}

// ------------------------------------------------------------------ Claude API (KI-Funktionen)
// Registered devices of an account may use the server's Claude access (ANTHROPIC_API_KEY in .env,
// or the credentials of `ant auth login` on this machine). Only the request shape the app needs
// is forwarded: allow-listed models, capped max_tokens, JSON output, web search on video sites.

const AI_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]);
const AI_FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
const AI_SEARCH_DOMAINS = new Set(["youtube.com", "www.youtube.com", "youtu.be", "studyflix.de"]);
const AI_DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT ?? 300);
const aiUsage = new Map(); // account → { day, n }

let aiClientPromise = null;
async function aiClient() {
  if (!aiClientPromise) {
    aiClientPromise = import("@anthropic-ai/sdk")
      .then(({ default: Anthropic }) => ({ Anthropic, client: new Anthropic({ maxRetries: 2 }) }))
      .catch((e) => {
        aiClientPromise = null;
        throw httpError(503, `KI auf dem Server nicht eingerichtet: ${e.message}`);
      });
  }
  return aiClientPromise;
}

function sanitizeAiParams(body) {
  const { model, max_tokens, system, messages, output_config, tools } = body ?? {};
  if (!AI_MODELS.has(model)) throw httpError(400, "Modell nicht erlaubt");
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 12) throw httpError(400, "Ungültige Nachrichten");
  if (system !== undefined && typeof system !== "string") throw httpError(400, "Ungültige Systemanweisung");
  const params = {
    model,
    max_tokens: Math.min(32000, Math.max(256, Number(max_tokens) || 16000)),
    messages,
    ...(system ? { system } : {}),
  };
  if (output_config && typeof output_config === "object") {
    const oc = {};
    if (["low", "medium", "high"].includes(output_config.effort)) oc.effort = output_config.effort;
    if (output_config.format?.type === "json_schema" && typeof output_config.format.schema === "object") oc.format = output_config.format;
    params.output_config = oc;
  }
  if (tools !== undefined) {
    if (!Array.isArray(tools) || tools.length !== 1) throw httpError(400, "Werkzeuge nicht erlaubt");
    const t = tools[0];
    const domains = Array.isArray(t?.allowed_domains) ? t.allowed_domains : [];
    if (t?.type !== "web_search_20260318" || domains.length === 0 || domains.some((d) => !AI_SEARCH_DOMAINS.has(d))) {
      throw httpError(400, "Nur Websuche auf Video-Plattformen ist erlaubt");
    }
    params.tools = [{ type: "web_search_20260318", name: "web_search", allowed_domains: domains, max_uses: Math.min(10, Number(t.max_uses) || 5) }];
  }
  return params;
}

async function handleAi(req, res, pathname) {
  if (req.method === "GET" && pathname === "/api/ai/status") {
    const hasCredentials =
      !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE) ||
      fs.existsSync(path.join(os.homedir(), ".config", "anthropic"));
    try {
      await aiClient();
      return sendJson(res, 200, hasCredentials
        ? { available: true, models: [...AI_MODELS] }
        : { available: false, reason: "Kein Claude-Zugang auf dem Server: ANTHROPIC_API_KEY in .env setzen oder `ant auth login` ausführen" });
    } catch (e) {
      return sendJson(res, 200, { available: false, reason: e.message });
    }
  }
  if (req.method === "POST" && pathname === "/api/ai/messages") {
    const { acc } = authDevice(req);
    const day = new Date().toISOString().slice(0, 10);
    const u = aiUsage.get(acc.user);
    const n = u && u.day === day ? u.n : 0;
    if (n >= AI_DAILY_LIMIT) throw httpError(429, `Tageslimit von ${AI_DAILY_LIMIT} KI-Anfragen erreicht`);
    aiUsage.set(acc.user, { day, n: n + 1 });

    const params = sanitizeAiParams(await readJson(req, 4 * 1024 * 1024));
    const { Anthropic, client } = await aiClient();
    try {
      const message = await client.beta.messages.create({
        ...params,
        ...(AI_FALLBACK_MODELS.has(params.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
      });
      return sendJson(res, 200, message);
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw httpError(502, "Claude-Zugang des Servers ungültig (ANTHROPIC_API_KEY oder `ant auth login` prüfen)");
      if (e instanceof Anthropic.CredentialsError) throw httpError(503, "Kein Claude-Zugang auf dem Server: ANTHROPIC_API_KEY in .env setzen oder `ant auth login` ausführen");
      if (e instanceof Anthropic.RateLimitError) throw httpError(429, "Claude-API: zu viele Anfragen, bitte gleich erneut versuchen");
      if (e instanceof Anthropic.BadRequestError) throw httpError(400, `Claude-API: ${e.message}`);
      if (e instanceof Anthropic.APIError) throw httpError(502, `Claude-API-Fehler ${e.status ?? ""}: ${e.message}`);
      throw httpError(502, `Claude-API nicht erreichbar: ${e.message}`);
    }
  }
  throw httpError(404, "Unbekannter Endpunkt");
}

// ------------------------------------------------------------------ learning videos (keyless)
// YouTube and Studyflix search pages, parsed by shared/videoSearch.js (no API key needed).

const videoCache = new Map(); // site|query → { at, items }

async function videoSearch(site, rawQuery) {
  if (site !== "youtube" && site !== "studyflix") throw httpError(400, "Unbekannte Plattform");
  const q = String(rawQuery ?? "").trim().slice(0, 100);
  if (!q) throw httpError(400, "Suchbegriff fehlt");
  const key = `${site}|${q.toLowerCase()}`;
  const hit = videoCache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.items;
  const res = await fetch(searchPageUrl(site, q), { headers: SEARCH_HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw httpError(502, `${site === "youtube" ? "YouTube" : "Studyflix"} antwortet mit HTTP ${res.status}`);
  const items = parseSearchPage(site, await res.text(), 4);
  videoCache.set(key, { at: Date.now(), items });
  if (videoCache.size > 1000) videoCache.delete(videoCache.keys().next().value);
  return items;
}

// ------------------------------------------------------------------ http server
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
function sendJson(res, status, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": b.length, "cache-control": "no-store" });
  res.end(b);
}
async function readJson(req, limit = 20 * 1024 * 1024) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) throw httpError(413, "Anfrage zu groß");
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw httpError(400, "Ungültiges JSON");
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/+/, "");
  let file = path.join(DIST, rel);
  if (!file.startsWith(DIST)) return sendJson(res, 403, { error: "forbidden" });
  if (!rel || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
  if (!fs.existsSync(file)) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Web-App nicht gebaut. Bitte `npm run build` ausführen.");
  }
  const ext = path.extname(file);
  const immutable = rel.startsWith("assets/");
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  const ip = req.socket.remoteAddress ?? "?";
  // The sync API is used by the desktop/mobile apps from other origins; it is token-based (no cookies).
  if (
    pathname.startsWith("/api/sync/") ||
    pathname.startsWith("/api/ai/") ||
    pathname.startsWith("/api/videos/") ||
    pathname === "/api/imap/recent" ||
    pathname === "/api/public-ics"
  ) {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "authorization, content-type");
    res.setHeader("access-control-allow-methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader("access-control-max-age", "600");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
  }
  try {
    if (pathname.startsWith("/api/sync/")) return await handleSync(req, res, pathname, ip);
    if (pathname.startsWith("/api/ai/")) return await handleAi(req, res, pathname);
    if (req.method === "GET" && pathname === "/api/videos/search") {
      rateLimit(`videos:${ip}`, 90, 60_000);
      const params = new URL(req.url, "http://x").searchParams;
      return sendJson(res, 200, await videoSearch(params.get("site"), params.get("q")));
    }
    if (req.method === "POST" && pathname === "/api/public-ics") {
      const { url } = await readJson(req, 16 * 1024);
      return sendJson(res, 200, { text: await fetchPublicIcs(url) });
    }
    if (req.method === "POST" && pathname === "/api/relay") {
      const r = await relay(await readJson(req));
      if (r.bytes) {
        const meta = encodeURIComponent(JSON.stringify({ status: r.status, url: r.url, headers: r.headers }));
        res.writeHead(200, { "content-type": "application/octet-stream", "x-relay-meta": meta, "content-length": r.buf.length });
        return res.end(r.buf);
      }
      const ct = r.headers["content-type"] ?? "";
      const charset = ct.match(/charset=([^;]+)/i)?.[1]?.trim().toLowerCase();
      let body;
      try {
        body = new TextDecoder(charset && charset !== "utf8" ? charset : "utf-8").decode(r.buf);
      } catch {
        body = r.buf.toString("utf8");
      }
      return sendJson(res, 200, { status: r.status, url: r.url, headers: r.headers, body });
    }
    if (req.method === "POST" && pathname === "/api/cookies/clear") {
      const { sid } = await readJson(req);
      jars.delete(sid);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && pathname === "/api/imap/recent") {
      const { username, password, sinceTs, max } = await readJson(req);
      if (!username || !password) throw httpError(400, "Zugangsdaten fehlen");
      const items = await imapRecent(username, password, Number(sinceTs) || 0, Math.min(Number(max) || 50, 200));
      return sendJson(res, 200, items);
    }
    const feedApi = pathname.match(/^\/api\/feed\/([a-f0-9]+)$/);
    if (feedApi) {
      const token = feedApi[1];
      if (!validToken(token)) throw httpError(400, "Ungültiger Token");
      if (req.method === "PUT") {
        const { ics } = await readJson(req);
        if (typeof ics !== "string" || !ics.includes("BEGIN:VCALENDAR")) throw httpError(400, "Kein ICS");
        fs.writeFileSync(feedFile(token), ics);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "DELETE") {
        fs.rmSync(feedFile(token), { force: true });
        return sendJson(res, 200, { ok: true });
      }
    }
    const feedGet = pathname.match(/^\/feed\/([a-f0-9]+)\.ics$/);
    if (req.method === "GET" && feedGet) {
      const f = feedFile(feedGet[1]);
      if (!validToken(feedGet[1]) || !fs.existsSync(f)) throw httpError(404, "Feed nicht gefunden");
      res.writeHead(200, { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-cache" });
      return fs.createReadStream(f).pipe(res);
    }
    if (pathname.startsWith("/api/")) throw httpError(404, "Unbekannter Endpunkt");
    if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, pathname);
    throw httpError(405, "Methode nicht erlaubt");
  } catch (e) {
    const status = e.status ?? 502;
    if (status >= 500) console.error(`[relay] ${req.method} ${pathname}:`, e.message);
    sendJson(res, status, { error: e.message ?? String(e), ...(e.extra ?? {}) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`HWR-App-Relay läuft auf http://${HOST}:${PORT}`);
});
