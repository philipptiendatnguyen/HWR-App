import { useCallback, useEffect, useRef, useState } from "react";
import { IS_CAPACITOR } from "./core/platform";
import { Loader2 } from "lucide-react";
import { api } from "./lib/api";
import { DataProvider } from "./lib/store";
import { NAV_EVENT } from "./lib/nav";
import { PATCH_EVENT, PENDING_PATCH_KEY } from "./components/LectureEditor";
import type { AuthStatus } from "./core/types";
import Layout, { type ViewId } from "./components/Layout";
import Onboarding from "./views/Onboarding";
import Dashboard from "./views/Dashboard";
import Timetable from "./views/Timetable";
import Inbox from "./views/Inbox";
import StudyPlanView from "./views/StudyPlan";
import Tasks from "./views/Tasks";
import Documents from "./views/Documents";
import Courses from "./views/Courses";
import Learn from "./views/Learn";
import Campus from "./views/Campus";
import FocusCountdown from "./components/FocusCountdown";
import MailComposer from "./components/MailComposer";
import ErrorBoundary from "./components/ErrorBoundary";
import Exams from "./views/Exams";
import SamView from "./views/Sam";
import SettingsView from "./views/Settings";
import Setup, { clearSharedCourseParam, sharedCourseFromUrl } from "./views/Setup";

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  const [view, setView] = useState<ViewId>("timetable");
  const viewRef = useRef(view);
  viewRef.current = view;
  const history = useRef<ViewId[]>([]);
  const navigate = useCallback((v: ViewId) => {
    if (v === viewRef.current) return;
    history.current = [...history.current.slice(-30), viewRef.current];
    setView(v);
  }, []);
  /** Back to the previous view; false when there is none. */
  const back = useCallback((): boolean => {
    const prev = history.current.pop();
    if (!prev) return false;
    setView(prev);
    return true;
  }, []);

  // Android hardware/gesture back: previous view, otherwise send the app to the background.
  useEffect(() => {
    if (!IS_CAPACITOR) return;
    let handle: { remove: () => Promise<void> } | null = null;
    void import("@capacitor/app").then(({ App: CapApp }) =>
      CapApp.addListener("backButton", () => {
        if (!back()) void CapApp.minimizeApp();
      }).then((h) => (handle = h)),
    );
    return () => void handle?.remove();
  }, [back]);

  // A3: course update links – web (?patch=…) and app (hwrapp://patch?d=…).
  useEffect(() => {
    const take = (text: string) => {
      sessionStorage.setItem(PENDING_PATCH_KEY, text);
      navigate("timetable");
      window.dispatchEvent(new Event(PATCH_EVENT));
    };
    const p = new URLSearchParams(window.location.search).get("patch");
    if (p) {
      take(`?patch=${p}`);
      const u = new URL(window.location.href);
      u.searchParams.delete("patch");
      window.history.replaceState(null, "", u.toString());
    }
    if (!IS_CAPACITOR) return;
    let handle: { remove: () => Promise<void> } | null = null;
    void import("@capacitor/app").then(({ App: CapApp }) =>
      CapApp.addListener("appUrlOpen", ({ url }) => {
        if (url.startsWith("hwrapp://patch")) take(url);
      }).then((h) => (handle = h)),
    );
    return () => void handle?.remove();
  }, [navigate]);
  // Navigation requests from cards/sheets (lib/nav.ts).
  useEffect(() => {
    const onNav = (e: Event) => navigate((e as CustomEvent<ViewId>).detail);
    window.addEventListener(NAV_EVENT, onNav);
    return () => window.removeEventListener(NAV_EVENT, onNav);
  }, [navigate]);
  useEffect(() => {
    // Auto-login: credentials and the cached timetable are stored locally, so the app opens
    // straight into the (offline-available) timetable and refreshes in the background.
    Promise.all([api.authStatus(), api.settings()])
      .then(async ([a, s]) => {
        setAuth(a);
        const done = s.setup_done === "1";
        setSetupDone(done);
        // A course shared by a friend (?kurs=…) while already set up: offer to switch.
        const shared = sharedCourseFromUrl();
        if (a.loggedIn && done && shared) {
          if (shared.icsUrl !== s.timetable_ics_url && window.confirm(`Stundenplan „${shared.label}“ aus dem geteilten Link übernehmen?`)) {
            await api.saveTimetableSource({ url: shared.icsUrl, data: null, fileName: null, label: shared.label, filter: [] });
          }
          clearSharedCourseParam();
        }
      })
      .catch(() => {
        setAuth({ loggedIn: false, username: null, mailOk: null });
        setSetupDone(false);
      });
  }, []);

  if (!auth || setupDone === null) {
    return (
      <div className="app-bg flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }

  if (!auth.loggedIn) {
    return <Onboarding onDone={(a) => setAuth(a)} />;
  }

  if (!setupDone) {
    return <Setup onDone={() => setSetupDone(true)} />;
  }

  return (
    <DataProvider>
      <Layout view={view} onNavigate={navigate} onBack={() => back()}>
        <ErrorBoundary resetKey={view}>
        {view === "dashboard" && <Dashboard onNavigate={navigate} />}
        {view === "timetable" && <Timetable onNavigate={navigate} />}
        {view === "inbox" && <Inbox />}
        {view === "tasks" && <Tasks />}
        {view === "courses" && <Courses />}
        {view === "learn" && <Learn />}
        {view === "campus" && <Campus />}
        {view === "documents" && <Documents />}
        {view === "study" && <StudyPlanView />}
        {view === "exams" && <Exams />}
        {view === "sam" && <SamView />}
        {view === "settings" && (
          <SettingsView
            username={auth.username}
            onLoggedOut={() => {
              setView("timetable");
              setSetupDone(false);
              setAuth({ loggedIn: false, username: null, mailOk: null });
            }}
          />
        )}
        </ErrorBoundary>
        <MailComposer />
        <FocusCountdown />
      </Layout>
    </DataProvider>
  );
}
