import { ArrowDownToLine, CalendarPlus, Check, ExternalLink, Forward, Inbox as InboxIcon, Loader2, Megaphone, PenSquare, RefreshCw, Reply, ReplyAll, Search, Send, Sparkles, Star, UserCheck, UserX } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import MailBody from "../components/MailBody";
import { compose } from "../components/MailComposer";
import { Badge, Button, Card, EmptyState, ErrorBanner, Modal, Segmented, Skeleton, cx, inputClass, type BadgeTone } from "../components/ui";
import type { MailMetaRow } from "../core/db";
import { suggestFromMail } from "../core/overrides";
import type { MailItem, ManualLecture } from "../core/types";
import { findMeeting } from "../core/util";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime, fmtShortDate, fmtTime } from "../lib/format";
import { buildInbox, loadMailMeta, mailHashes, parseOverrides, runAiTriage, withTriage, withoutSenderRule, type InboxItem } from "../lib/inbox";
import { CATEGORY_LABEL, type MailCategory, type Triage } from "../lib/mailTriage";
import { openUrl } from "../lib/open";
import { useNow } from "../lib/platform";
import { useSwipePager } from "../lib/swipe";
import { useData } from "../lib/store";

const CATEGORY_TONE: Record<MailCategory, BadgeTone> = {
  pruefung: "red",
  frist: "amber",
  dozent: "blue",
  verwaltung: "purple",
  kurs: "teal",
  rundmail: "slate",
  newsletter: "slate",
  sonstiges: "slate",
};

const BY_LABEL = { manuell: "von dir", absender: "Absender-Regel", ki: "KI", regel: "Regel" } as const;

/** Fired when AI results were written in the background (store › auto triage). */
export const MAIL_META_EVENT = "hwr-app:mailmeta";

function initials(name: string): string {
  const parts = name.replace(/["<>]/g, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function when(ts: number, now: number): string {
  return now - ts < 20 * 3600 ? fmtTime(ts) : fmtShortDate(ts);
}

function MailRow({
  item,
  now,
  onOpen,
  onMove,
}: {
  item: InboxItem;
  now: number;
  onOpen: () => void;
  onMove: (t: Triage, scope: "mail" | "sender") => void;
}) {
  const { mail } = item;
  const other: Triage = item.important ? "unimportant" : "important";
  const shortSender = mail.sender.split(/\s+/).slice(0, 2).join(" ") || mail.senderAddr;
  return (
    <Card className="p-3.5 sm:p-4">
      <div className="flex items-start gap-3">
        <div
          className={cx(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
            mail.source === "moodle" ? "bg-purple-500/15 text-purple-700 dark:text-purple-300" : "bg-blue-600/10 text-blue-700 dark:text-blue-300",
          )}
        >
          {mail.source === "moodle" ? <Megaphone className="h-4 w-4" /> : <span className="private">{initials(mail.sender || mail.senderAddr)}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="private truncate text-sm font-semibold">{mail.sender || mail.senderAddr}</span>
            <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-neutral-400">{when(mail.receivedTs, now)}</span>
          </div>
          <button onClick={onOpen} className="block w-full text-left">
            <div className="private truncate text-sm font-medium text-slate-800 hover:underline dark:text-neutral-100">{mail.subject || "(ohne Betreff)"}</div>
          </button>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={CATEGORY_TONE[item.category]}>{CATEGORY_LABEL[item.category]}</Badge>
            <span className="text-xs text-slate-500 dark:text-neutral-400">{item.reason}</span>
            {item.by === "ki" && (
              <Badge tone="purple">
                <Sparkles className="h-3 w-3" /> KI
              </Badge>
            )}
          </div>
          {item.tldr.length > 0 && (
            <ul className="private mt-2 list-disc space-y-0.5 pl-5 text-sm text-slate-700 dark:text-neutral-300">
              {item.tldr.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          )}
          <div className="-ml-2 mt-1.5 flex flex-wrap gap-0.5">
            <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => onMove(other, "mail")}>
              {item.important ? <ArrowDownToLine className="h-3.5 w-3.5" /> : <Star className="h-3.5 w-3.5" />}
              {item.important ? "Unwichtig" : "Wichtig"}
            </Button>
            {mail.senderAddr && (
              <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => onMove(other, "sender")} title={mail.senderAddr}>
                {item.important ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                Immer {item.important ? "unwichtig" : "wichtig"}
                <span className="private hidden sm:inline">: {shortSender}</span>
              </Button>
            )}
            <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={onOpen}>
              Ganze Mail
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

type Pill = "alle" | "online" | "fristen" | "moodle";
const PILLS: Array<[Pill, string]> = [
  ["alle", "Alle"],
  ["online", "Online-Links"],
  ["fristen", "Prüfungen & Fristen"],
  ["moodle", "Moodle"],
];
const PILL_TEST: Record<Exclude<Pill, "alle">, (i: InboxItem) => boolean> = {
  online: (i) => findMeeting(`${i.mail.subject}\n${i.mail.body}`) != null,
  fristen: (i) => i.category === "pruefung" || i.category === "frist",
  moodle: (i) => i.mail.source === "moodle" || /moodle/i.test(i.mail.senderAddr),
};

/** "Im Stundenplan übernehmen": time/room change or replacement date from the mail. */
function AdoptButton({
  mail,
  lectures,
  raw,
  onSave,
}: {
  mail: MailItem;
  lectures: import("../core/types").Lecture[];
  raw: string | undefined;
  onSave: (list: ManualLecture[], msg: string) => Promise<void>;
}) {
  const list = useMemo<ManualLecture[]>(() => {
    try {
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }, [raw]);
  const taken = list.find((m) => m.mailId === mail.id);
  // Suggest against the plain timetable: entries taken over earlier don't count as the base.
  const sug = useMemo(() => (taken ? null : suggestFromMail(mail, lectures.filter((l) => !l.uid.startsWith("manual:")))), [mail, lectures, taken]);
  if (taken)
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-green-600/10 p-3 text-sm">
        <Check className="h-4 w-4 text-green-600" /> Im Stundenplan übernommen: {taken.title}, {fmtDateTime(taken.startTs)}
        {taken.room && ` · ${taken.room}`}
        <Button className="ml-auto" onClick={() => void onSave(list.filter((m) => m !== taken), "Übernahme rückgängig gemacht")}>
          Rückgängig
        </Button>
      </div>
    );
  if (!sug) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-blue-600/[0.06] p-3 text-sm">
      <CalendarPlus className="h-4 w-4 text-blue-600" />
      <span className="min-w-0 flex-1">
        <b>{sug.title}</b> · {fmtDateTime(sug.startTs)}–{fmtTime(sug.endTs)}
        {sug.room && ` · Raum ${sug.room}`}
        {!sug.replaces && " (Ersatztermin)"}
      </span>
      <Button
        variant="primary"
        onClick={() =>
          void onSave(
            [...list.filter((m) => !sug.replaces || m.replaces !== sug.replaces), { uid: `manual:${mail.id}`, mailId: mail.id, ...sug }].map(
              ({ summary: _s, ...m }: ManualLecture & { summary?: string }) => m,
            ),
            `Im Stundenplan übernommen: ${sug.title}`,
          )
        }
      >
        Im Stundenplan übernehmen
      </Button>
    </div>
  );
}

export default function Inbox() {
  const { lectures, settings, updateSetting, showToast, report, sync, syncing, reload } = useData();
  const [pill, setPill] = useState<Pill>("alle");
  const now = useNow();
  const [mails, setMails] = useState<MailItem[]>([]);
  const [meta, setMeta] = useState<Map<string, MailMetaRow>>(new Map());
  const [hashes, setHashes] = useState<Map<string, string>>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Triage>("important");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [aiProgress, setAiProgress] = useState<{ done: number; total: number } | null>(null);
  const overrides = useMemo(() => parseOverrides(settings.mail_triage), [settings.mail_triage]);
  const aiOn = (settings.ai_mode ?? "off") !== "off";

  const load = useCallback(async () => {
    const all = await api.mails();
    const [m, h] = await Promise.all([loadMailMeta(), mailHashes(all)]);
    setMails(all);
    setMeta(m);
    setHashes(h);
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => showToast(errorMessage(e)));
  }, [load, report, showToast]);

  useEffect(() => {
    const onMeta = () => void load();
    window.addEventListener(MAIL_META_EVENT, onMeta);
    return () => window.removeEventListener(MAIL_META_EVENT, onMeta);
  }, [load]);

  const items = useMemo(() => buildInbox(mails, meta, hashes, overrides, lectures), [mails, meta, hashes, overrides, lectures]);
  const counts = useMemo(() => ({ important: items.filter((i) => i.important).length, unimportant: items.filter((i) => !i.important).length }), [items]);
  const pendingAi = useMemo(() => items.filter((i) => i.needsAi), [items]);

  const visible = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => {
      if (pill !== "alle" && !PILL_TEST[pill](i)) return false;
      if (terms.length === 0 && pill === "alle" && (tab === "important") !== i.important) return false;
      if (terms.length === 0) return true;
      const hay = `${i.mail.sender} ${i.mail.senderAddr} ${i.mail.subject} ${i.mail.body} ${i.tldr.join(" ")}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [items, tab, query, pill]);

  const openItem = items.find((i) => i.mail.id === openId) ?? null;
  // Swipe left/right on the list switches between "Wichtig" and "Unwichtig".
  const tabPager = useSwipePager(
    useCallback((dir: 1 | -1) => {
      const next: Triage = dir > 0 ? "unimportant" : "important";
      if (next === tab || query) return false;
      setTab(next);
    }, [tab, query]),
  );

  async function move(item: InboxItem, triage: Triage, scope: "mail" | "sender") {
    try {
      await updateSetting("mail_triage", JSON.stringify(withTriage(overrides, item.mail, triage, scope)));
      showToast(
        scope === "sender"
          ? `Alle Mails von ${item.mail.sender || item.mail.senderAddr} gelten jetzt als ${triage === "important" ? "wichtig" : "unwichtig"}`
          : `Nach „${triage === "important" ? "Wichtig" : "Unwichtig"}“ verschoben`,
      );
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  const [sent, setSent] = useState<null | "loading" | string | Awaited<ReturnType<typeof api.mailSent>>>(null);
  async function openSent() {
    setSent("loading");
    setSent(await api.mailSent().catch((e) => `Gesendet-Ordner nicht lesbar: ${errorMessage(e)}`));
  }

  async function answer(mail: MailItem, kind: "reply" | "replyall" | "forward") {
    try {
      const p = await api.mailPrepare(mail.id, kind);
      compose({ to: p.to, cc: p.cc, subject: p.subject, html: p.html, msgref: p.msgref, sendtype: kind === "forward" ? 2 : 1 });
      setOpenId(null);
    } catch (e) {
      // Fallback: own quote when Webmail cannot prepare the answer.
      const re = kind === "forward" ? "Fwd: " : "Re: ";
      compose({
        to: kind === "forward" ? [] : [mail.senderAddr].filter(Boolean),
        subject: mail.subject.startsWith(re) ? mail.subject : re + mail.subject,
        html: `<blockquote>${mail.body.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, "<br>")}</blockquote>`,
      });
      showToast(`Webmail-Vorlage nicht verfügbar (${errorMessage(e)}) – Zitat aus dem Cache`);
      setOpenId(null);
    }
  }

  async function removeSenderRule(addr: string) {
    await updateSetting("mail_triage", JSON.stringify(withoutSenderRule(overrides, addr)));
  }

  async function runAi() {
    const batch = pendingAi.slice(0, 60).map((i) => i.mail);
    setAiProgress({ done: 0, total: batch.length });
    try {
      const n = await runAiTriage(batch, lectures, (done, total) => setAiProgress({ done, total }));
      await load();
      showToast(`${n} E-Mail(s) von der KI eingeordnet und zusammengefasst`);
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setAiProgress(null);
    }
  }

  if (loaded && mails.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<InboxIcon className="h-8 w-8" />}
          title="Noch keine E-Mails"
          text="Nach der Synchronisierung erscheinen hier deine Mails aus dem HWR-Webmail (oder IMAP) und Moodle-Ankündigungen. Prüfe sonst unter Einstellungen › Synchronisierung die E-Mail-Verbindung."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={() => sync()} disabled={syncing}>
                <RefreshCw className={cx("h-4 w-4", syncing && "animate-spin")} /> Synchronisieren
              </Button>
              <Button variant="primary" onClick={() => compose({})}>
                <PenSquare className="h-4 w-4" /> Verfassen
              </Button>
            </div>
          }
        />
      </Card>
    );
  }

  return (
    <div className="animate-fade-up space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Segmented<Triage>
          value={tab}
          onChange={setTab}
          options={[
            { value: "important", label: "Wichtig", count: counts.important },
            { value: "unimportant", label: "Unwichtig", count: counts.unimportant },
          ]}
        />
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input className={cx(inputClass, "pl-9")} placeholder="Alle Mails durchsuchen" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => compose({})}>
            <PenSquare className="h-4 w-4" /> Verfassen
          </Button>
          <Button onClick={openSent} title="Gesendete Mails (Webmail)">
            <Send className="h-4 w-4" /> Gesendet
          </Button>
        </div>
      </div>
      <Modal open={sent !== null} onClose={() => setSent(null)} title="Gesendet">
        {sent === "loading" ? (
          <Skeleton rows={4} />
        ) : typeof sent === "string" ? (
          <ErrorBanner>{sent}</ErrorBanner>
        ) : (
          <ul className="divide-y divide-slate-900/5 dark:divide-white/5 text-sm">
            {(sent ?? []).map((m) => (
              <li key={m.id} className="py-2">
                <div className="private truncate font-medium">{m.subject || "(kein Betreff)"}</div>
                <div className="private text-xs text-slate-400">an {m.to} · {fmtDateTime(m.ts)}</div>
              </li>
            ))}
            {sent?.length === 0 && <li className="py-2 text-slate-400">Noch nichts gesendet.</li>}
          </ul>
        )}
      </Modal>

      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
        {PILLS.map(([value, label]) => (
          <button
            key={value}
            onClick={() => setPill(value)}
            className={cx(
              "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition",
              pill === value ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-600 hover:bg-slate-900/10 dark:bg-white/10 dark:text-neutral-300",
            )}
          >
            {label}
            {value !== "alle" && <span className="ml-1 font-normal tabular-nums">{items.filter(PILL_TEST[value]).length}</span>}
          </button>
        ))}
      </div>

      {aiOn && (pendingAi.length > 0 || aiProgress) && (
        <Card className="flex flex-wrap items-center gap-3 p-3">
          <Sparkles className="h-5 w-5 text-purple-500" />
          <div className="min-w-0 flex-1 text-sm">
            {aiProgress ? (
              <span>
                KI ordnet ein … {aiProgress.done}/{aiProgress.total}
              </span>
            ) : (
              <span>
                {pendingAi.length} E-Mail(s) noch nicht von der KI eingeordnet – bis dahin gelten die eingebauten Regeln.
              </span>
            )}
          </div>
          <Button variant="primary" onClick={runAi} disabled={!!aiProgress}>
            {aiProgress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {pendingAi.length > 60 ? "60 neueste einordnen" : "Jetzt einordnen"}
          </Button>
        </Card>
      )}

      {query && <div className="px-1 text-xs text-slate-500">{visible.length} Treffer in allen Mails</div>}

      {visible.length === 0 ? (
        <Card className="p-6 text-center text-sm text-slate-500 dark:text-neutral-400">
          {query ? "Keine Treffer." : tab === "important" ? "Keine wichtigen Mails – alles erledigt." : "Keine unwichtigen Mails."}
        </Card>
      ) : (
        <div className="space-y-2.5" ref={tabPager.ref} style={tabPager.style} {...tabPager.handlers}>
          {visible.map((item) => (
            <MailRow key={item.mail.id} item={item} now={now} onOpen={() => setOpenId(item.mail.id)} onMove={(t, scope) => move(item, t, scope)} />
          ))}
        </div>
      )}

      <Modal open={openItem != null} onClose={() => setOpenId(null)} wide title={<span className="private truncate">{openItem?.mail.subject || "Nachricht"}</span>}>
        {openItem && (
          <div className="selectable space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500 dark:text-neutral-400">
              <Badge tone={CATEGORY_TONE[openItem.category]}>{CATEGORY_LABEL[openItem.category]}</Badge>
              <span className="private font-medium text-slate-700 dark:text-neutral-200">{openItem.mail.sender}</span>
              {openItem.mail.senderAddr && <span className="private">&lt;{openItem.mail.senderAddr}&gt;</span>}
              <span>· {fmtDateTime(openItem.mail.receivedTs)}</span>
              {openItem.mail.courseName && <Badge tone="purple">{openItem.mail.courseName}</Badge>}
            </div>
            {openItem.tldr.length > 0 && (
              <div className="rounded-2xl bg-blue-600/[0.06] p-3">
                <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                  {openItem.by === "ki" ? <Sparkles className="h-3.5 w-3.5" /> : null} Kurz gesagt
                </div>
                <ul className="private list-disc space-y-0.5 pl-5 text-sm">
                  {openItem.tldr.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="private">
              <MailBody mail={openItem.mail} />
            </div>
            <AdoptButton
              mail={openItem.mail}
              lectures={lectures}
              raw={settings.manual_lectures}
              onSave={async (list, msg) => {
                await updateSetting("manual_lectures", list.length ? JSON.stringify(list) : "");
                await reload();
                showToast(msg);
              }}
            />
            <div className="text-xs text-slate-500">
              Eingeordnet als <b>{openItem.important ? "wichtig" : "unwichtig"}</b> ({BY_LABEL[openItem.by]}): {openItem.reason}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => move(openItem, openItem.important ? "unimportant" : "important", "mail")}>
                {openItem.important ? <ArrowDownToLine className="h-4 w-4" /> : <Star className="h-4 w-4" />}
                {openItem.important ? "Als unwichtig markieren" : "Als wichtig markieren"}
              </Button>
              {openItem.by === "absender" && openItem.mail.senderAddr && (
                <Button variant="ghost" onClick={() => removeSenderRule(openItem.mail.senderAddr)}>
                  Absender-Regel entfernen
                </Button>
              )}
              {openItem.mail.source === "ox" &&
                ([["reply", "Antworten", Reply], ["replyall", "Allen antworten", ReplyAll], ["forward", "Weiterleiten", Forward]] as const).map(([kind, label, Icon]) => (
                  <Button key={kind} onClick={() => void answer(openItem.mail, kind)}>
                    <Icon className="h-4 w-4" /> {label}
                  </Button>
                ))}
              {openItem.mail.url && (
                <Button variant="ghost" onClick={() => openUrl(openItem.mail.url!)}>
                  <ExternalLink className="h-4 w-4" /> {openItem.mail.source === "moodle" ? "In Moodle öffnen" : "Im Webmail öffnen"}
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
