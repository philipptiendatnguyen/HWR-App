import { AlertTriangle, Bell, CalendarCheck, CalendarPlus, Copy, Loader2, LogOut, Mail, RefreshCw, Save } from "lucide-react";
import AiSettings from "../components/AiSettings";
import AlarmSettings from "../components/AlarmSettings";
import BackupSettings from "../components/BackupSettings";
import MoodleTokenSettings from "../components/MoodleTokenSettings";
import DevicesSettings from "../components/DevicesSettings";
import DualStudySettings from "../components/DualStudySettings";
import TimetableImport from "../components/TimetableImport";
import type { TimetableSource } from "../lib/api";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Card, SectionTitle, cx, inputClass } from "../components/ui";
import { parseDigest, type DigestConfig } from "../core/digest";
import { setPrivacy, usePrivacy } from "../lib/privacy";
import { notificationsAllowed, requestNotificationPermission } from "../core/notify";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { IS_TAURI } from "../core/platform";
import { IS_MOBILE, IS_WEB, PLATFORM } from "../lib/platform";
import { useData } from "../lib/store";
import { APP_VERSION, CAN_SELF_UPDATE, checkForUpdate } from "../lib/updates";
import { UPDATE_EVENT } from "../components/UpdateBanner";

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {hint && <div className="text-xs text-slate-500 dark:text-neutral-400">{hint}</div>}
      </div>
      <div className="shrink-0 sm:w-72">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cx("relative h-7 w-12 rounded-full transition", checked ? "bg-green-500" : "bg-slate-300 dark:bg-neutral-600")}
    >
      <span className={cx("absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all", checked ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}

function DigestRows({ value, onChange }: { value: string | undefined; onChange: (v: string) => void }) {
  const cfg = parseDigest(value);
  const save = (patch: Partial<DigestConfig>) => onChange(JSON.stringify({ ...cfg, ...patch }));
  return (
    <>
      <Row label="Smart-Digest" hint="Raumwechsel, Ausfälle, Dateien, Online-Links und Noten gebündelt statt einzeln">
        <div className="flex sm:justify-end">
          <Toggle checked={cfg.on} onChange={(on) => save({ on })} />
        </div>
      </Row>
      {cfg.on && (
        <>
          <Row label="Digest-Zeiten" hint="Leer lassen, um einen der beiden abzuschalten">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-500">
                Morgens
                <input type="time" className={inputClass} value={cfg.morning} onChange={(e) => save({ morning: e.target.value })} />
              </label>
              <label className="text-xs text-slate-500">
                Abends
                <input type="time" className={inputClass} value={cfg.evening} onChange={(e) => save({ evening: e.target.value })} />
              </label>
            </div>
          </Row>
          <Row label="Dringendes sofort melden" hint="Änderungen an Vorlesungen der nächsten 24 Stunden">
            <div className="flex sm:justify-end">
              <Toggle checked={cfg.urgent} onChange={(urgent) => save({ urgent })} />
            </div>
          </Row>
        </>
      )}
    </>
  );
}

export default function SettingsView({ username, onLoggedOut }: { username: string | null; onLoggedOut: () => void }) {
  const { settings, updateSetting, sync, syncing, report, showToast } = useData();
  const [source, setSource] = useState<TimetableSource | null>(null);
  const [draft, setDraft] = useState<TimetableSource | null>(null);
  const [editingSource, setEditingSource] = useState(false);
  const [mailCheck, setMailCheck] = useState<string[] | null>(null);
  const [mailBusy, setMailBusy] = useState(false);
  const [calUrl, setCalUrl] = useState(settings.moodle_calendar_url ?? "");
  const [calBusy, setCalBusy] = useState(false);
  const [calMsg, setCalMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [feedUrl, setFeedUrl] = useState<string | null>(null);
  const [webFeed, setWebFeed] = useState(settings.web_feed_enabled === "1");
  const [notifyPermission, setNotifyPermission] = useState<boolean | null>(null);
  const [autostart, setAutostart] = useState(true);
  const [checking, setChecking] = useState(false);
  const privacy = usePrivacy();

  useEffect(() => {
    api.timetableSource().then(setSource).catch(() => setSource(null));
    api.calendarFeedUrl().then(setFeedUrl).catch(() => undefined);
    notificationsAllowed().then(setNotifyPermission).catch(() => setNotifyPermission(false));
    if (IS_TAURI) api.autostart.get().then(setAutostart).catch(() => undefined);
  }, [report]);

  useEffect(() => {
    api.timetableSource().then(setSource).catch(() => setSource(null));
  }, [settings.timetable_ics_url, settings.timetable_label, settings.timetable_ics_name, settings.timetable_filter]);
  useEffect(() => setCalUrl(settings.moodle_calendar_url ?? ""), [settings.moodle_calendar_url]);

  async function change(key: string, value: string) {
    try {
      await updateSetting(key, value);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function saveTimetable() {
    if (!draft) return;
    try {
      await api.saveTimetableSource(draft);
      setSource(draft);
      setEditingSource(false);
      showToast("Gespeichert – Stundenplan wird neu geladen");
      await sync();
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function checkMail() {
    setMailBusy(true);
    setMailCheck(null);
    try {
      setMailCheck(await api.checkMail());
    } catch (e) {
      setMailCheck([`✖ ${errorMessage(e)}`]);
    } finally {
      setMailBusy(false);
    }
  }

  async function saveCalendar() {
    setCalBusy(true);
    setCalMsg(null);
    try {
      if (calUrl.trim()) {
        const n = await api.testCalendarUrl(calUrl);
        setCalMsg({ ok: true, text: `Verbunden – ${n} Termin${n === 1 ? "" : "e"}` });
      }
      await updateSetting("moodle_calendar_url", calUrl.trim());
      if (!calUrl.trim()) setCalMsg({ ok: true, text: "Entfernt" });
      await sync();
    } catch (e) {
      setCalMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setCalBusy(false);
    }
  }

  async function exportIcs() {
    try {
      const result = await api.exportCalendar();
      if (result) showToast(result.message);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function toggleWebFeed(enabled: boolean) {
    try {
      setFeedUrl(await api.setWebFeed(enabled));
      setWebFeed(enabled);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function enableNotifications() {
    const ok = await requestNotificationPermission();
    setNotifyPermission(ok);
    showToast(ok ? "Mitteilungen erlaubt" : "Mitteilungen wurden im Browser blockiert");
  }

  async function logout() {
    if (!window.confirm("Abmelden und alle lokal gespeicherten Daten (inkl. Offline-Dateien) löschen?")) return;
    try {
      await api.logout();
      onLoggedOut();
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  return (
    <div className="animate-fade-up pb-6">
      <SectionTitle>Konto</SectionTitle>
      <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
        <Row
          label="Angemeldet als"
          hint={
            IS_WEB
              ? "AES-GCM-verschlüsselt in diesem Browser (IndexedDB)"
              : IS_MOBILE
                ? "AES-GCM-verschlüsselt auf diesem Gerät (App-Speicher)"
                : "Gespeichert im Windows-Anmeldeinformationsspeicher"
          }
        >
          <div className="private text-sm font-medium sm:text-right">{username ?? "–"}</div>
        </Row>
        <MoodleTokenSettings />
        <Row label="S.A.M.-Benutzername" hint="Nur nötig, wenn er vom HWR-Login abweicht (Kennwort wird übernommen)">
          <input
            className={inputClass}
            placeholder={username ?? "wie HWR-Login"}
            defaultValue={settings.sam_username ?? ""}
            onBlur={(e) => e.target.value.trim() !== (settings.sam_username ?? "") && change("sam_username", e.target.value.trim())}
            autoCapitalize="off"
            autoCorrect="off"
          />
        </Row>
        <Row label="Abmelden" hint="Entfernt Zugangsdaten, Cache und Offline-Dateien">
          <Button variant="danger" className="w-full" onClick={logout}>
            <LogOut className="h-4 w-4" /> Abmelden
          </Button>
        </Row>
      </Card>

      <SectionTitle>Synchronisierung</SectionTitle>
      <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
        <Row
          label="Automatisch alle"
          hint={
            IS_WEB
              ? "Solange die Seite offen ist; installierte PWA (Chrome/Edge) auch im Hintergrund"
              : IS_MOBILE
                ? "Unter iOS beim Öffnen der App und solange sie aktiv ist"
                : "Läuft im Hintergrund, solange die App geöffnet ist"
          }
        >
          <select className={inputClass} value={settings.sync_interval_min ?? "30"} onChange={(e) => change("sync_interval_min", e.target.value)}>
            {[15, 30, 60, 120, 240].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} Minuten` : `${m / 60} Stunde${m > 60 ? "n" : ""}`}
              </option>
            ))}
          </select>
        </Row>
        <Row label="E-Mail-Quelle" hint="Für die Erkennung von Online-/Ausfall-/Raumhinweisen">
          <select className={inputClass} value={settings.mail_source ?? "auto"} onChange={(e) => change("mail_source", e.target.value)}>
            <option value="auto">Automatisch (Webmail, sonst IMAP)</option>
            <option value="ox">Nur Webmail (Open-Xchange)</option>
            <option value="imap">Nur IMAP</option>
            <option value="off">Aus</option>
          </select>
        </Row>
        <Row label="E-Mail-Verbindung testen" hint="Prüft Webmail-Anmeldung und Posteingang, sonst IMAP">
          <Button className="w-full" onClick={checkMail} disabled={mailBusy}>
            {mailBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />} Testen
          </Button>
        </Row>
        {mailCheck && (
          <div className="selectable space-y-1 px-4 py-3 text-sm">
            {mailCheck.map((l, i) => (
              <div key={i} className={l.startsWith("✔") ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
                {l}
              </div>
            ))}
          </div>
        )}
        <Row label="Nur aktuelle Kurse" hint="Vergangene Semester beim Abgleich ignorieren">
          <div className="flex sm:justify-end">
            <Toggle checked={(settings.moodle_only_current ?? "1") === "1"} onChange={(v) => change("moodle_only_current", v ? "1" : "0")} />
          </div>
        </Row>
        <Row label="Mitteilungen" hint="Bei Stundenplanänderungen, neuen Aufgaben und Folien">
          <div className="flex items-center gap-2 sm:justify-end">
            {notifyPermission === false && (
              <Button variant="ghost" onClick={enableNotifications}>
                <Bell className="h-4 w-4" /> Erlauben
              </Button>
            )}
            <Toggle checked={(settings.notify_enabled ?? "1") === "1"} onChange={(v) => change("notify_enabled", v ? "1" : "0")} />
          </div>
        </Row>
        <DigestRows value={settings.digest} onChange={(v) => change("digest", v)} />
        <Row label="Jetzt synchronisieren" hint={settings.last_sync ? `Zuletzt: ${fmtDateTime(Number(settings.last_sync))}` : undefined}>
          <Button className="w-full" onClick={() => sync()} disabled={syncing}>
            <RefreshCw className={cx("h-4 w-4", syncing && "animate-spin")} /> Synchronisieren
          </Button>
        </Row>
      </Card>

      {report && (report.errors.length > 0 || report.warnings.length > 0) && (
        <Card className="mt-3 space-y-1 p-4 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 text-amber-500" /> Hinweise der letzten Synchronisierung
          </div>
          {[...report.errors, ...report.warnings].map((m, i) => (
            <div key={i} className="selectable text-slate-600 dark:text-neutral-300">
              • {m}
            </div>
          ))}
        </Card>
      )}

      <SectionTitle>Stundenplan</SectionTitle>
      <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
        <Row
          label={source ? source.label : "Kein Stundenplan importiert"}
          hint={
            source
              ? source.url
                ? `Link · wird bei jeder Synchronisierung aktualisiert${source.filter.length ? ` · Filter: ${source.filter.join(", ")}` : ""}`
                : `Datei „${source.fileName ?? "Stundenplan.ics"}“${source.filter.length ? ` · Filter: ${source.filter.join(", ")}` : ""}`
              : ".ics-Datei hochladen oder Kalender-Link eintragen"
          }
        >
          <div className="flex sm:justify-end">
            <Button className="w-full sm:w-auto" onClick={() => setEditingSource((v) => !v)}>
              {editingSource ? "Schließen" : source ? "Ändern" : "Importieren"}
            </Button>
          </div>
        </Row>
        {editingSource && (
          <div className="space-y-3 px-4 py-4">
            <TimetableImport initial={source} onChange={setDraft} />
            <div className="flex justify-end">
              <Button variant="primary" onClick={saveTimetable} disabled={syncing || !draft}>
                <Save className="h-4 w-4" /> Speichern & neu laden
              </Button>
            </div>
          </div>
        )}
        <Row label="Pflicht-Anwesenheit" hint="Für den Fehlzeiten-Puffer pro Modul (Anwesend/Entschuldigt/Gefehlt auf den Karten)">
          <div className="flex items-center gap-2 sm:justify-end">
            <input type="number" min={0} max={100} className={cx(inputClass, "w-24")} defaultValue={settings.attendance_quota ?? "80"} onBlur={(e) => void updateSetting("attendance_quota", String(Math.min(100, Math.max(0, Number(e.target.value) || 80))))} />%
          </div>
        </Row>
        {IS_MOBILE && (
          <Row label="Fokus-Kurzbefehl (iOS)" hint="Name des Kurzbefehls, den „Fokus an“ startet; „… aus“ zum Beenden. Android schaltet „Nicht stören“ direkt.">
            <input className={cx(inputClass, "sm:w-48")} defaultValue={settings.focus_shortcut ?? "HWR Fokus"} onBlur={(e) => void updateSetting("focus_shortcut", e.target.value.trim() || "HWR Fokus")} />
          </Row>
        )}
        {IS_MOBILE && (
          <Row
            label="Auto-Stumm in Präsenzvorlesungen"
            hint={
              PLATFORM === "android"
                ? "2 min vor Beginn auf Vibration, danach wieder wie vorher (braucht „Nicht stören“-Zugriff). WLAN-Trigger „eduroam“: Android-Einstellungen › Modi/Routinen."
                : "iOS erlaubt Apps kein Stummschalten: Kurzbefehle › Automation › „WLAN eduroam verbunden“ → Fokus „Vorlesung“ an; zur Vorlesungszeit startet die App den Fokus-Kurzbefehl, wenn sie offen ist."
            }
          >
            <input type="checkbox" checked={settings.silent_mode === "1"} onChange={(e) => void updateSetting("silent_mode", e.target.checked ? "1" : "")} disabled={PLATFORM !== "android"} />
          </Row>
        )}
        <Row label="Exam Crunch" hint="Prüfungs-Card auf der Übersicht – automatisch 21 Tage vor der ersten Klausur">
          <select className={cx(inputClass, "sm:w-40")} value={settings.crunch_mode || "auto"} onChange={(e) => void updateSetting("crunch_mode", e.target.value)}>
            <option value="auto">Automatisch</option>
            <option value="on">Immer an</option>
            <option value="off">Aus</option>
          </select>
        </Row>
      </Card>

      <SectionTitle>Studienmodell</SectionTitle>
      <Card>
        <DualStudySettings />
      </Card>

      <SectionTitle>Wecker</SectionTitle>
      <Card>
        <AlarmSettings />
      </Card>

      <SectionTitle>Moodle-Kalender</SectionTitle>
      <Card className="space-y-2 p-4">
        <div className="text-sm text-slate-600 dark:text-neutral-300">
          Eigene Kalender-URL aus Moodle (<b>Kalender › Kalender exportieren › Kalender-URL abfragen</b>). Abgaben und Termine erscheinen dann
          unter Aufgaben. Die URL bleibt auf diesem Gerät und wird beim Teilen nie mitgeschickt.
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className={inputClass}
            placeholder="https://moodle.hwr-berlin.de/calendar/export_execute.php?userid=…&authtoken=…"
            value={calUrl}
            onChange={(e) => {
              setCalUrl(e.target.value);
              setCalMsg(null);
            }}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <Button variant="primary" onClick={saveCalendar} disabled={calBusy || calUrl.trim() === (settings.moodle_calendar_url ?? "")}>
            {calBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarCheck className="h-4 w-4" />} Speichern
          </Button>
        </div>
        {calMsg && <div className={calMsg.ok ? "text-sm text-green-700 dark:text-green-400" : "text-sm text-red-600 dark:text-red-400"}>{calMsg.text}</div>}
      </Card>

      <SectionTitle>Kalender</SectionTitle>
      <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
        <Row label=".ics exportieren" hint="Inklusive Online-/Ausfall-/Raumhinweisen aus E-Mails">
          <Button className="w-full" onClick={exportIcs}>
            <CalendarPlus className="h-4 w-4" /> Exportieren
          </Button>
        </Row>
        {IS_WEB && (
          <Row label="Kalender-Abo über das Relay" hint="Legt den Stundenplan unter einer geheimen Adresse auf dem Relay ab (für Google/Apple/Outlook-Kalender)">
            <div className="flex sm:justify-end">
              <Toggle checked={webFeed} onChange={toggleWebFeed} />
            </div>
          </Row>
        )}
        {feedUrl && (
          <Row
            label={IS_WEB ? "Abo-Adresse" : "Kalender-Abo (lokal)"}
            hint={IS_WEB ? "Aktualisiert sich bei jeder Synchronisierung" : "In Outlook/Thunderbird als Internetkalender hinzufügen – aktualisiert sich, solange die HWR App läuft"}
          >
            <Button
              className="w-full"
              onClick={async () => {
                await navigator.clipboard.writeText(feedUrl);
                showToast("Abo-Adresse kopiert");
              }}
            >
              <Copy className="h-4 w-4" /> Adresse kopieren
            </Button>
          </Row>
        )}
      </Card>

      <SectionTitle>KI</SectionTitle>
      <Card>
        <AiSettings />
      </Card>

      <SectionTitle>Geräte</SectionTitle>
      <Card>
        <DevicesSettings
          onSelfRevoked={async () => {
            await api.logout().catch(() => undefined);
            onLoggedOut();
          }}
        />
      </Card>

      <SectionTitle>Über die HWR App</SectionTitle>
      <Card>
        <Row
          label={`Version ${APP_VERSION}`}
          hint={CAN_SELF_UPDATE ? "Prüft beim Start und alle 6 Stunden auf GitHub-Releases" : "Die Web-App lädt neue Versionen automatisch"}
        >
          <Button
            className="w-full"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              try {
                const u = await checkForUpdate();
                if (u) window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: u }));
                showToast(u ? `Version ${u.version} ist verfügbar` : "Die HWR App ist auf dem neuesten Stand");
              } catch (e) {
                showToast(`Update-Prüfung fehlgeschlagen: ${errorMessage(e)}`);
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Nach Updates suchen
          </Button>
        </Row>
      </Card>

      <SectionTitle>Sicherung</SectionTitle>
      <Card>
        <BackupSettings />
      </Card>

      <SectionTitle>Darstellung</SectionTitle>
      <Card>
        <Row label="Erscheinungsbild">
          <select className={inputClass} value={settings.theme ?? "system"} onChange={(e) => change("theme", e.target.value)}>
            <option value="system">Wie System</option>
            <option value="light">Hell</option>
            <option value="dark">Dunkel</option>
            <option value="oled">OLED-Schwarz</option>
          </select>
        </Row>
        <Row label="Akzentfarbe">
          <div className="flex gap-2">
            {([["blue", "Blau", "#155dfc"], ["red", "HWR-Rot", "#d50c2f"]] as const).map(([id, label, color]) => (
              <Button key={id} aria-pressed={(settings.accent ?? "blue") === id} className={cx("flex-1", (settings.accent ?? "blue") === id && "ring-2 ring-blue-600")} onClick={() => change("accent", id)}>
                <span className="h-4 w-4 rounded-full" style={{ background: color }} /> {label}
              </Button>
            ))}
          </div>
        </Row>
        <Row label="Schriftgröße" hint="„Wie System“ folgt der Textgröße deines Geräts">
          <select className={inputClass} value={settings.font_scale ?? "system"} onChange={(e) => change("font_scale", e.target.value)}>
            <option value="system">Wie System</option>
            <option value="0.9">Klein</option>
            <option value="1">Standard</option>
            <option value="1.15">Groß</option>
            <option value="1.3">Sehr groß</option>
            <option value="1.5">Maximal</option>
          </select>
        </Row>
        <Row label="Privacy-Modus" hint="Macht Matrikelnummer, E-Mail, Noten, Finanzstatus und Nachrichten unkenntlich (auch per Strg/Cmd + K)">
          <div className="flex sm:justify-end">
            <Toggle checked={privacy} onChange={setPrivacy} />
          </div>
        </Row>
      </Card>

      {IS_TAURI && (
        <>
          <SectionTitle>System</SectionTitle>
          <Card>
            <Row
              label="Autostart mit dem System"
              hint="Startet die HWR App automatisch nach der Anmeldung (standardmäßig aktiv)"
            >
              <Toggle
                checked={autostart}
                onChange={async (v) => {
                  try {
                    await api.autostart.set(v);
                    setAutostart(v);
                    showToast(v ? "Autostart aktiviert" : "Autostart deaktiviert");
                  } catch (e) {
                    showToast(errorMessage(e));
                  }
                }}
              />
            </Row>
          </Card>
        </>
      )}
    </div>
  );
}
