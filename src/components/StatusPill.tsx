import { AlertTriangle, CloudOff, Download, EyeOff, Loader2, RefreshCw, RotateCcw, Upload, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import { useAutoSyncStatus } from "../lib/autoSync";
import { fmtDateTime, fmtRelative } from "../lib/format";
import { clearLog, logError, useJobs } from "../lib/jobs";
import { useNow } from "../lib/platform";
import { setPrivacy, usePrivacy } from "../lib/privacy";
import { useData } from "../lib/store";
import { Button, Modal, cx } from "./ui";

function useOnline(): boolean {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const f = () => setOn(navigator.onLine);
    window.addEventListener("online", f);
    window.addEventListener("offline", f);
    return () => (window.removeEventListener("online", f), window.removeEventListener("offline", f));
  }, []);
  return on;
}

const DEVICE = { off: "nicht eingerichtet", idle: "bereit", syncing: "läuft …", ok: "aktuell", offline: "offline", error: "Fehler" } as const;

/** Header pill: connection, last sync, running and failed transfers; opens the details with retry and error log. */
export default function StatusPill() {
  const { settings, syncing, progress, report, sync } = useData();
  const online = useOnline();
  const { jobs, log } = useJobs();
  const device = useAutoSyncStatus();
  const privacy = usePrivacy();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const last = Number(settings.last_sync ?? 0);
  const running = jobs.filter((j) => j.state === "running").length;
  const failed = jobs.length - running;
  const syncErrors = report?.errors.length ?? 0;

  useEffect(() => report?.errors.forEach(logError), [report]);
  useEffect(() => {
    if (device.state === "error" && device.error) logError(`Geräte-Sync: ${device.error}`);
  }, [device.state, device.error]);

  const text = !online ? "Offline" : failed ? `${failed} fehlgeschlagen` : running ? `${running} aktiv` : syncing ? "Sync läuft" : last > 0 ? fmtRelative(Math.min(last, now), now) : "Kein Sync";
  const bad = failed > 0 || (online && syncErrors > 0);
  const Icon = !online ? CloudOff : bad ? AlertTriangle : syncing || running ? Loader2 : Wifi;
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label={`Status: ${online ? "online" : "offline"}, ${text}`}
        className={cx(
          "flex min-w-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition hover:brightness-95",
          bad ? "bg-red-600/10 text-red-700 dark:text-red-300" : !online ? "bg-amber-400/20 text-amber-800 dark:text-amber-300" : "bg-slate-900/5 text-slate-700 dark:bg-white/10 dark:text-neutral-200",
        )}
      >
        {privacy && <EyeOff className="h-3.5 w-3.5 shrink-0" />}
        <Icon className={cx("h-3.5 w-3.5 shrink-0", Icon === Loader2 && "animate-spin", Icon === Wifi && "text-green-600")} />
        <span className="truncate">{text}</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Status">
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5">
            <dt className="text-slate-500">Verbindung</dt>
            <dd>{online ? "Online" : "Offline – gespeicherte Daten"}</dd>
            <dt className="text-slate-500">Letzter Sync</dt>
            <dd>{syncing ? (progress?.message ?? "läuft …") : last > 0 ? fmtDateTime(last) : "noch nie"}</dd>
            <dt className="text-slate-500">Geräte-Sync</dt>
            <dd>
              {DEVICE[device.state]}
              {device.pending && " · Änderungen warten"}
            </dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={syncing || !online} onClick={() => void sync()}>
              <RefreshCw className={cx("h-4 w-4", syncing && "animate-spin")} /> Synchronisieren
            </Button>
            {privacy && (
              <Button onClick={() => setPrivacy(false)}>
                <EyeOff className="h-4 w-4" /> Privacy-Modus beenden
              </Button>
            )}
          </div>
          {jobs.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-semibold text-slate-500">Übertragungen</h3>
              <ul className="space-y-1.5">
                {jobs.map((j) => (
                  <li key={j.id} className="flex items-center gap-2">
                    {j.state === "running" ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : j.kind === "upload" ? <Upload className="h-4 w-4 shrink-0 text-red-600" /> : <Download className="h-4 w-4 shrink-0 text-red-600" />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{j.label}</div>
                      {j.error && <div className="text-xs text-red-600">{j.error}</div>}
                    </div>
                    {j.state === "failed" && (
                      <Button className="!px-2.5 !py-1 text-xs" onClick={j.retry}>
                        <RotateCcw className="h-3.5 w-3.5" /> Erneut
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-500">Fehlerprotokoll</h3>
              {log.length > 0 && (
                <button className="text-xs font-medium text-blue-600" onClick={clearLog}>
                  Leeren
                </button>
              )}
            </div>
            {log.length === 0 ? (
              <p className="text-xs text-slate-500">Keine Fehler seit dem Start.</p>
            ) : (
              <ul className="selectable max-h-48 space-y-1 overflow-y-auto text-xs">
                {log.map((l, i) => (
                  <li key={i}>
                    <span className="tabular-nums text-slate-500">{fmtDateTime(l.at)}</span> {l.text}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </Modal>
    </>
  );
}
