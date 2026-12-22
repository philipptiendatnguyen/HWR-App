import CommandPalette from "./CommandPalette";
import { openUrl } from "../lib/open";
import {
  BookOpenCheck,
  CalendarDays,
  FolderOpen,
  GraduationCap,
  Inbox,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  School,
  Brain,
  MapPinned,
  Settings as SettingsIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useEdgeSwipeBack } from "../lib/swipe";
import { fmtRelative } from "../lib/format";
import { useCompactLayout, useNow } from "../lib/platform";
import { useData } from "../lib/store";
import ChangesSheet from "./ChangesSheet";
import StatusPill from "./StatusPill";
import UpdateBanner from "./UpdateBanner";
import { cx, useSheetDrag } from "./ui";

export type ViewId = "dashboard" | "timetable" | "inbox" | "tasks" | "courses" | "documents" | "study" | "learn" | "campus" | "exams" | "sam" | "settings";

const NAV: Array<{ id: ViewId; label: string; icon: typeof CalendarDays }> = [
  { id: "dashboard", label: "Übersicht", icon: LayoutDashboard },
  { id: "timetable", label: "Stundenplan", icon: CalendarDays },
  { id: "inbox", label: "Postfach", icon: Inbox },
  { id: "tasks", label: "Aufgaben", icon: ListChecks },
  { id: "courses", label: "Kurse", icon: School },
  { id: "documents", label: "Dokumente", icon: FolderOpen },
  { id: "study", label: "Lernplan", icon: BookOpenCheck },
  { id: "learn", label: "Lernen", icon: Brain },
  { id: "exams", label: "Prüfungen", icon: GraduationCap },
  { id: "sam", label: "S.A.M.", icon: Landmark },
  { id: "campus", label: "Campus & Praxis", icon: MapPinned },
  { id: "settings", label: "Einstellungen", icon: SettingsIcon },
];

/** Bottom tab bar on phones; everything else lives in the "Mehr" sheet. */
const MOBILE_TABS: ViewId[] = ["timetable", "inbox", "courses", "documents", "study"];

function SyncButton({ compact }: { compact: boolean }) {
  const { sync, syncing, progress, settings } = useData();
  const now = useNow();
  const last = Number(settings.last_sync ?? 0);
  return (
    <button
      onClick={() => sync()}
      disabled={syncing}
      title={progress?.message ?? "Jetzt synchronisieren"}
      className={cx(
        "flex items-center gap-2 rounded-xl text-sm text-slate-600 transition hover:bg-slate-900/5 disabled:opacity-80 dark:text-neutral-300 dark:hover:bg-white/10",
        compact ? "p-2" : "w-full px-3 py-2",
      )}
    >
      {syncing ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <RefreshCw className="h-4 w-4 shrink-0" />}
      {!compact && (
        <span className="min-w-0 truncate text-left">
          {syncing
            ? (progress?.message ?? "Synchronisiere …")
            : last > 0
              ? `Aktualisiert ${fmtRelative(Math.min(last, now), now)}`
              : "Noch nicht synchronisiert"}
        </span>
      )}
    </button>
  );
}

/** Toast; with change details it is tappable ("Details ›") and pauses while touched or hovered. */
function ToastBar({ compact }: { compact: boolean }) {
  const { toast, holdToast, dismissToast } = useData();
  const [details, setDetails] = useState<NonNullable<typeof toast>["details"]>(null);
  return (
    <>
      {toast && (
        <div className={cx("fixed z-50 flex", compact ? "inset-x-4 bottom-24 justify-center" : "bottom-6 right-6")}>
          <button
            key={toast.id}
            onPointerEnter={() => holdToast(true)}
            onPointerLeave={() => holdToast(false)}
            onPointerDown={() => holdToast(true)}
            onClick={() => {
              if (toast.details) setDetails(toast.details);
              dismissToast();
            }}
            className="glass-strong animate-fade-up flex max-w-md items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-sm shadow-lg"
          >
            <span className="min-w-0">{toast.msg}</span>
            {toast.details && <span className="shrink-0 text-xs font-semibold text-blue-600 dark:text-blue-400">Details ›</span>}
          </button>
        </div>
      )}
      <ChangesSheet entries={details} onClose={() => setDetails(null)} />
    </>
  );
}

const GITHUB = "https://github.com/philipptiendatnguyen";

/** Subtle developer credit at the end of the scrollable content (not fixed). */
function DevCredit() {
  return (
    <p className="pointer-events-none mt-10 text-center text-[11px] lowercase text-slate-500 dark:text-neutral-400">
      <a
        href={GITHUB}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.preventDefault();
          void openUrl(GITHUB);
        }}
        className="pointer-events-auto hover:underline"
      >
        built by philipp tien dat nguyen · github
      </a>
    </p>
  );
}

export default function Layout({
  view,
  onNavigate,
  onBack,
  children,
}: {
  view: ViewId;
  onNavigate: (v: ViewId) => void;
  /** Previous view (edge swipe / Android back). */
  onBack: () => void;
  children: ReactNode;
}) {
  const compact = useCompactLayout();
  const edgeBack = useEdgeSwipeBack(onBack);

  const mainRef = useRef<HTMLElement>(null);
  // iOS could pan the content sideways and keep that offset across tabs → always back to the left edge.
  useEffect(() => {
    mainRef.current?.scrollTo({ left: 0, top: 0 });
  }, [view]);
  const keepLeft = () => {
    if (mainRef.current && mainRef.current.scrollLeft !== 0) mainRef.current.scrollLeft = 0;
  };
  const { syncing, progress } = useData();
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMoreOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);
  const moreDrag = useSheetDrag(closeMore);
  const current = NAV.find((n) => n.id === view);

  if (compact) {
    const tabs = NAV.filter((n) => MOBILE_TABS.includes(n.id));
    const more = NAV.filter((n) => !MOBILE_TABS.includes(n.id));
    const moreActive = more.some((n) => n.id === view);
    return (
      <div className="app-bg flex h-full flex-col" {...edgeBack}>
        <header className="glass-strong pt-safe pl-safe pr-safe sticky top-0 z-30 border-b border-slate-900/5 dark:border-white/5">
          <div className="flex h-12 items-center justify-between gap-2 px-4">
            <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">{current?.label}</h1>
            <div className="flex min-w-0 shrink-0 items-center gap-1">
              <StatusPill />
              <SyncButton compact />
              <button
                onClick={() => onNavigate("settings")}
                className={cx(
                  "rounded-xl p-2 transition hover:bg-slate-900/5 dark:hover:bg-white/10",
                  view === "settings" ? "text-blue-600" : "text-slate-600 dark:text-neutral-300",
                )}
                aria-label="Einstellungen"
              >
                <SettingsIcon className="h-5 w-5" />
              </button>
            </div>
          </div>
          {syncing && progress && (
            <div className="truncate px-4 pb-2 text-xs text-slate-500 dark:text-neutral-400">{progress.message}</div>
          )}
        </header>
        <main
          ref={mainRef}
          onScroll={keepLeft}
          className="scroll-area touch-pan-y min-w-0 flex-1 overflow-x-hidden pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
        >
          <UpdateBanner />
          {children}
          <DevCredit />
          <CommandPalette views={NAV} onNavigate={onNavigate} />
        </main>
        <nav className="glass-strong pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-slate-900/5 dark:border-white/5">
          <div className="mx-auto flex max-w-lg justify-around px-2 pt-1.5">
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                className={cx(
                  "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium transition",
                  view === id ? "text-blue-600 dark:text-blue-400" : "text-slate-500 dark:text-neutral-400",
                )}
              >
                <Icon className="h-6 w-6" strokeWidth={view === id ? 2.2 : 1.8} />
                <span className="truncate">{label}</span>
              </button>
            ))}
            <button
              onClick={() => setMoreOpen(true)}
              className={cx(
                "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium transition",
                moreActive ? "text-blue-600 dark:text-blue-400" : "text-slate-500 dark:text-neutral-400",
              )}
            >
              <MoreHorizontal className="h-6 w-6" strokeWidth={moreActive ? 2.2 : 1.8} />
              <span className="truncate">Mehr</span>
            </button>
          </div>
        </nav>
        {moreOpen && (
          <div className="fixed inset-0 z-40 flex items-end bg-black/30 backdrop-blur-sm" onClick={() => setMoreOpen(false)}>
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Weitere Bereiche"
              className="glass-strong animate-fade-up max-h-[90dvh] w-full overflow-y-auto rounded-t-2xl p-3 pb-[calc(12px+env(safe-area-inset-bottom))]"
              style={moreDrag.dy ? { transform: `translate3d(0, ${moreDrag.dy}px, 0)` } : undefined}
              onClick={(e) => e.stopPropagation()}
            >
              <div {...moreDrag.handlers} className="-mt-1 touch-none pb-2 pt-1">
                <div className="mx-auto h-1 w-10 rounded-full bg-slate-900/15 dark:bg-white/20" />
              </div>
              {more.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => {
                    setMoreOpen(false);
                    onNavigate(id);
                  }}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-medium transition",
                    view === id ? "bg-blue-600 text-white" : "hover:bg-slate-900/5 dark:hover:bg-white/10",
                  )}
                >
                  <Icon className="h-5 w-5" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <ToastBar compact />
      </div>
    );
  }

  return (
    <div className="app-bg flex h-full">
      <aside className="glass m-3 mr-0 flex w-60 shrink-0 flex-col rounded-3xl p-3">
        <div className="mb-4 flex items-center gap-2.5 px-2 pt-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 text-white shadow">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold leading-tight">HWR App</div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">HWR Berlin · FB2</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => onNavigate(id)}
              className={cx(
                "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
                view === id
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-700 hover:bg-slate-900/5 dark:text-neutral-300 dark:hover:bg-white/10",
              )}
            >
              <Icon className="h-[18px] w-[18px]" />
              {label}
            </button>
          ))}
        </nav>
        <SyncButton compact={false} />
      </aside>
      <main ref={mainRef} onScroll={keepLeft} className="scroll-area min-w-0 flex-1 overflow-x-hidden px-6 py-6 lg:px-10">
        <div className="mx-auto max-w-5xl">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{current?.label}</h1>
            <StatusPill />
          </div>
          <UpdateBanner />
          {children}
          <DevCredit />
          <CommandPalette views={NAV} onNavigate={onNavigate} />
        </div>
      </main>
      <ToastBar compact={false} />
    </div>
  );
}
