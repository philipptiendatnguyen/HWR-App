import { Bold, Italic, Link2, List, Loader2, Paperclip, Save, Send, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MailItem } from "../core/types";
import { api, errorMessage } from "../lib/api";
import { sanitizeHtml } from "../lib/sanitize";
import { DRAFT_KEY, latestDraft, THIS_DEVICE } from "../lib/resume";
import { useData } from "../lib/store";
import { Button, Modal, Segmented, cx, inputClass } from "./ui";

export interface ComposeInit {
  to?: string[];
  cc?: string[];
  subject?: string;
  html?: string;
  msgref?: string;
  sendtype?: 0 | 1 | 2;
  /** Files attached up front (e.g. "an Drucker senden"). */
  files?: File[];
}

/** Opens the composer from anywhere (e.g. print helper, participants). */
export const COMPOSE_EVENT = "hwr-app:compose";
export const compose = (init: ComposeInit) => window.dispatchEvent(new CustomEvent(COMPOSE_EVENT, { detail: init }));

const splitAddr = (s: string) => s.split(/[,;]\s*/).map((x) => x.trim()).filter(Boolean);
const validAddr = (a: string) => /[^\s@<]+@[^\s@>]+\.[a-z]{2,}/i.test(a);

/** Recipient field with chips and autocomplete (earlier contacts, mail senders, course participants). */
function Recipients({ label, value, onChange, contacts }: { label: string; value: string[]; onChange: (v: string[]) => void; contacts: string[] }) {
  const [text, setText] = useState("");
  const id = `ac-${label}`;
  const commit = (raw = text) => {
    const add = splitAddr(raw).filter((a) => !value.includes(a));
    if (add.length) onChange([...value, ...add]);
    setText("");
  };
  return (
    <label className="flex flex-wrap items-center gap-1 border-b border-slate-900/10 py-1.5 text-sm dark:border-white/10">
      <span className="w-10 shrink-0 text-xs text-slate-500">{label}</span>
      {value.map((a) => (
        <span key={a} className={cx("private flex items-center gap-1 rounded-full px-2 py-0.5 text-xs", validAddr(a) ? "bg-blue-500/15 text-blue-800 dark:text-blue-200" : "bg-red-500/15 text-red-700 dark:text-red-200")}>
          {a}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== a))} aria-label={`${a} entfernen`}>
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        list={id}
        value={text}
        onChange={(e) => (/[,;]$/.test(e.target.value) ? commit(e.target.value) : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.preventDefault(), commit());
          if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => commit()}
        className="min-w-32 flex-1 bg-transparent px-1 py-0.5 outline-none"
      />
      <datalist id={id}>
        {contacts.slice(0, 300).map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </label>
  );
}

export default function MailComposer() {
  const { settings, updateSetting, showToast } = useData();
  const [mails, setMails] = useState<MailItem[]>([]);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState("");
  const [mode, setMode] = useState<"html" | "text">("html");
  const [plainText, setPlainText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [ref, setRef] = useState<{ msgref?: string; sendtype?: 0 | 1 | 2 }>({});
  const [busy, setBusy] = useState<"" | "send" | "draft">("");
  const editor = useRef<HTMLDivElement>(null);
  const initialHtml = useRef("");

  const remoteDraft = useRef(settings.resume_draft);
  remoteDraft.current = settings.resume_draft;

  useEffect(() => {
    const onCompose = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as ComposeInit;
      const saved = !d.to && !d.subject && !d.html && !d.files ? latestDraft(remoteDraft.current) : null;
      const init = saved ?? d;
      setTo(init.to ?? []);
      setCc(init.cc ?? []);
      setBcc([]);
      setShowCc(!!init.cc?.length);
      setSubject(init.subject ?? "");
      setPlainText(saved?.text ?? "");
      setMode(saved?.text ? "text" : "html");
      initialHtml.current = init.html ? sanitizeHtml(`<p><br></p><br>${init.html}`) : "";
      setFiles(d.files ?? []);
      setRef({ msgref: init.msgref, sendtype: init.sendtype });
      setOpen(true);
      void api.mails().then(setMails);
      if (saved) showToast("Entwurf wiederhergestellt");
    };
    window.addEventListener(COMPOSE_EVENT, onCompose);
    return () => window.removeEventListener(COMPOSE_EVENT, onCompose);
  }, [showToast]);

  useEffect(() => {
    if (open && mode === "html" && editor.current && !editor.current.innerHTML) editor.current.innerHTML = initialHtml.current;
  }, [open, mode]);

  const contacts = useMemo(() => {
    const own: string[] = JSON.parse(settings.mail_contacts || "[]");
    const fromMails = mails.filter((m) => m.senderAddr && validAddr(m.senderAddr)).map((m) => (m.sender && m.sender !== m.senderAddr ? `${m.sender} <${m.senderAddr}>` : m.senderAddr));
    return [...new Set([...own, ...fromMails])];
  }, [mails, settings.mail_contacts]);

  const body = () => (mode === "html" ? editor.current?.innerHTML ?? "" : plainText);

  /** Keeps the text on this device and (up to 60 kB) for the user's other devices; attachments are not included. */
  function keep(): boolean {
    if (!to.length && !subject && !body().replace(/<[^>]+>|&nbsp;|\s/g, "")) return false;
    const raw = JSON.stringify({ to, cc, subject, msgref: ref.msgref, sendtype: ref.sendtype, at: Date.now(), device: THIS_DEVICE, ...(mode === "html" ? { html: body() } : { text: body() }) });
    localStorage.setItem(DRAFT_KEY, raw);
    if (raw.length < 60_000) void updateSetting("resume_draft", raw);
    return true;
  }
  // App switched away or closed while writing: the draft is already safe.
  const keepRef = useRef(keep);
  keepRef.current = keep;
  useEffect(() => {
    if (!open) return;
    const onHide = () => document.visibilityState === "hidden" && keepRef.current();
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [open]);

  function close(keepDraft: boolean) {
    if (keepDraft && keep()) showToast("Entwurf gespeichert");
    else {
      localStorage.removeItem(DRAFT_KEY);
      if (settings.resume_draft) void updateSetting("resume_draft", "");
    }
    if (editor.current) editor.current.innerHTML = "";
    setOpen(false);
  }

  async function submit(draft: boolean) {
    const bad = [...to, ...cc, ...bcc].filter((a) => !validAddr(a));
    if (!draft && (!to.length || bad.length)) return showToast(bad.length ? `Ungültige Adresse: ${bad[0]}` : "Bitte mindestens einen Empfänger angeben");
    setBusy(draft ? "draft" : "send");
    try {
      const data = await Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) })));
      await api.mailSend({ to, cc, bcc, subject, html: body(), plain: mode === "text", files: data, ...ref }, draft);
      if (!draft) {
        const known = new Set<string>(JSON.parse(settings.mail_contacts || "[]"));
        [...to, ...cc, ...bcc].forEach((a) => known.add(a));
        await updateSetting("mail_contacts", JSON.stringify([...known].slice(-500)));
      }
      showToast(draft ? "Entwurf im Webmail gespeichert" : "E-Mail gesendet – liegt in „Gesendet“");
      close(false);
    } catch (e) {
      showToast(`${draft ? "Speichern" : "Senden"} fehlgeschlagen: ${errorMessage(e)}`);
    } finally {
      setBusy("");
    }
  }

  const fmt = (cmd: string, arg?: string) => {
    editor.current?.focus();
    document.execCommand(cmd, false, arg);
  };

  return (
    <Modal open={open} onClose={() => close(true)} title={ref.sendtype === 2 || /^(fwd?|wg):/i.test(subject) ? "Weiterleiten" : ref.msgref || /^(re|aw):/i.test(subject) ? "Antworten" : "Neue E-Mail"} wide>
      <div className="space-y-2">
        <Recipients label="An" value={to} onChange={setTo} contacts={contacts} />
        {showCc ? (
          <>
            <Recipients label="Cc" value={cc} onChange={setCc} contacts={contacts} />
            <Recipients label="Bcc" value={bcc} onChange={setBcc} contacts={contacts} />
          </>
        ) : (
          <button type="button" className="text-xs text-blue-700 dark:text-blue-300" onClick={() => setShowCc(true)}>
            Cc/Bcc hinzufügen
          </button>
        )}
        <input className={inputClass} placeholder="Betreff" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <div className="flex flex-wrap items-center gap-1">
          <Segmented<"html" | "text">
            value={mode}
            onChange={(m) => {
              if (m === "text") setPlainText((editor.current?.innerText ?? "").trim());
              else initialHtml.current = plainText.split("\n").map((l) => `<div>${l.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`) || "<br>"}</div>`).join("");
              setMode(m);
            }}
            options={[
              { value: "html", label: "Formatiert" },
              { value: "text", label: "Nur Text" },
            ]}
          />
          {mode === "html" && (
            <div className="ml-auto flex gap-1">
              <Button variant="ghost" className="px-2 py-1" onClick={() => fmt("bold")} title="Fett"><Bold className="h-4 w-4" /></Button>
              <Button variant="ghost" className="px-2 py-1" onClick={() => fmt("italic")} title="Kursiv"><Italic className="h-4 w-4" /></Button>
              <Button variant="ghost" className="px-2 py-1" onClick={() => fmt("insertUnorderedList")} title="Liste"><List className="h-4 w-4" /></Button>
              <Button variant="ghost" className="px-2 py-1" title="Link" onClick={() => { const u = window.prompt("Link-Adresse (https://…)"); if (u && /^https?:\/\//.test(u)) fmt("createLink", u); }}>
                <Link2 className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
        {mode === "html" ? (
          <div ref={editor} contentEditable suppressContentEditableWarning className={cx(inputClass, "min-h-48 break-words sm:max-h-[45vh] sm:overflow-y-auto [&_a]:text-blue-700 dark:[&_a]:text-blue-300 [&_blockquote]:border-l-2 [&_blockquote]:border-slate-900/20 dark:[&_blockquote]:border-white/20 [&_blockquote]:pl-2")} />
        ) : (
          <textarea className={cx(inputClass, "min-h-48")} value={plainText} onChange={(e) => setPlainText(e.target.value)} />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/5">
            <Paperclip className="h-4 w-4" /> Anhang
            <input type="file" multiple className="hidden" onChange={(e) => setFiles((f) => [...f, ...Array.from(e.target.files ?? [])])} />
          </label>
          {files.map((f) => (
            <span key={f.name + f.size} className="flex items-center gap-1 rounded-full bg-slate-900/5 px-2 py-0.5 text-xs dark:bg-white/5">
              {f.name} ({Math.max(1, Math.round(f.size / 1024))} KB)
              <button type="button" onClick={() => setFiles((x) => x.filter((y) => y !== f))} aria-label="Anhang entfernen"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={() => close(false)}>Verwerfen</Button>
          <Button onClick={() => submit(true)} disabled={!!busy}>
            {busy === "draft" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Entwurf
          </Button>
          <Button variant="primary" onClick={() => submit(false)} disabled={!!busy}>
            {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Senden
          </Button>
        </div>
      </div>
    </Modal>
  );
}
