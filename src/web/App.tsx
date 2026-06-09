import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { SvgDefs, Spinner } from "./components/ui";
import { Sidebar, type NavKey } from "./components/Sidebar";
import { Onboarding } from "./screens/Onboarding";
import { Home } from "./screens/Home";
import { Scanning } from "./screens/Scanning";
import { Report } from "./screens/Report";
import { Detail } from "./screens/Detail";
import { CleanReview, DiffModal, CleanSuccess } from "./screens/Clean";
import { Recycle } from "./screens/Recycle";
import { Settings, Privacy } from "./screens/Settings";
import type {
  ScanReport,
  ScanProgress,
  CleanPlan,
  CleanItem,
  CleanResult,
  RecycleEntry,
  RuntimeInfo,
  Settings as SettingsT,
  DebtDimension,
} from "../core/types";

type View =
  | "loading"
  | "onboarding"
  | "home"
  | "scanning"
  | "report"
  | "detail"
  | "clean"
  | "success"
  | "recycle"
  | "settings"
  | "privacy";

const ONBOARDED_KEY = "kempt.onboarded";

export function App() {
  const [view, setView] = useState<View>("loading");
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>([]);
  const [projectCount, setProjectCount] = useState(0);
  const [settings, setSettings] = useState<SettingsT | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [detailDim, setDetailDim] = useState<DebtDimension>("memory");
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [plan, setPlan] = useState<CleanPlan | null>(null);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [selectedFindings, setSelectedFindings] = useState<Set<string>>(new Set());
  const [previewItem, setPreviewItem] = useState<CleanItem | null>(null);
  const [cleanResult, setCleanResult] = useState<CleanResult | null>(null);
  const [recycle, setRecycle] = useState<RecycleEntry[]>([]);
  const [recycleCount, setRecycleCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  // bootstrap
  useEffect(() => {
    api
      .bootstrap()
      .then((b) => {
        setRuntimes(b.runtimes);
        setProjectCount(b.projectCount);
        setSettings(b.settings);
        setReport(b.latestReport);
        setRecycleCount(b.recycleCount);
        const onboarded = localStorage.getItem(ONBOARDED_KEY) === "1";
        setView(onboarded ? "home" : "onboarding");
      })
      .catch((e) => {
        flash("加载失败:" + e.message);
        setView("home");
      });
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [flash]);

  const cleanBadge = report ? report.summary.safeCount + report.summary.manualCount : undefined;

  const startScan = useCallback(async () => {
    try {
      setView("scanning");
      setProgress(null);
      const { scanId } = await api.startScan();
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(async () => {
        try {
          const p = await api.scanProgress(scanId);
          setProgress(p);
          if (p.done && p.report) {
            if (pollRef.current) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setReport(p.report);
            setView("report");
          }
        } catch (e) {
          if (pollRef.current) window.clearInterval(pollRef.current);
          flash("扫描失败:" + (e as Error).message);
          setView("home");
        }
      }, 350);
    } catch (e) {
      flash("扫描启动失败:" + (e as Error).message);
      setView("home");
    }
  }, [flash]);

  const openClean = useCallback(
    async (fromDetail = false) => {
      if (!report) {
        setView("home");
        return;
      }
      try {
        const p = await api.cleanPlan(report.id);
        setPlan(p);
        // When the user came from the detail view, honor their per-finding keep/clean
        // choices: a plan item is pre-selected iff it carries a finding the user marked
        // for cleaning (plus the always-safe defaults). Otherwise fall back to the
        // plan's own defaultSelected (safe items checked, manual items unchecked).
        setSelectedItems(
          new Set(
            p.items
              .filter((i) =>
                fromDetail
                  ? i.defaultSelected || i.findingIds.some((id) => selectedFindings.has(id))
                  : i.defaultSelected,
              )
              .map((i) => i.id),
          ),
        );
        setView("clean");
      } catch (e) {
        flash("生成清理计划失败:" + (e as Error).message);
      }
    },
    [report, selectedFindings, flash],
  );

  const applyClean = useCallback(
    async () => {
      if (!report || !plan) return;
      setBusy(true);
      try {
        const ids = [...selectedItems];
        const result = await api.applyClean(report.id, ids);
        setCleanResult(result);
        // Cleaned-skill telemetry is recorded once, server-side in Engine.applyClean.
        // Do NOT re-send it here or opt-in telemetry double-counts cleaned events.
        const rec = await api.recycle().catch(() => [] as RecycleEntry[]);
        setRecycle(rec);
        setRecycleCount(rec.length);
        const latest = await api.latestReport().catch(() => report);
        if (latest) setReport(latest);
        setView("success");
      } catch (e) {
        flash("清理失败:" + (e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [report, plan, selectedItems, flash],
  );

  const undoClean = useCallback(async () => {
    if (!cleanResult) return;
    setBusy(true);
    try {
      await Promise.all(cleanResult.recycleEntryIds.map((id) => api.restore(id).catch(() => null)));
      flash("已撤销本次清理,改动已还原。");
      const rec = await api.recycle().catch(() => [] as RecycleEntry[]);
      setRecycle(rec);
      setRecycleCount(rec.length);
      setView("report");
    } finally {
      setBusy(false);
    }
  }, [cleanResult, flash]);

  const openRecycle = useCallback(async () => {
    const rec = await api.recycle().catch((e) => {
      flash("加载回收站失败:" + (e as Error).message);
      return [] as RecycleEntry[];
    });
    setRecycle(rec);
    setRecycleCount(rec.length);
    setView("recycle");
  }, [flash]);

  const navigate = useCallback(
    (k: NavKey) => {
      if (k === "home") setView("home");
      else if (k === "report") setView(report ? "report" : "home");
      else if (k === "clean") openClean();
      else if (k === "settings") setView("settings");
    },
    [report, openClean],
  );

  const saveSettings = useCallback((patch: Partial<SettingsT>) => {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    api.saveSettings(patch).then(setSettings).catch(() => {});
  }, []);

  if (view === "loading" || !settings) {
    return (
      <div className="app-shell">
        <SvgDefs />
        <div className="titlebar-drag" data-tauri-drag-region />
        <div className="center-fill">
          <Spinner />
          正在加载…
        </div>
      </div>
    );
  }

  if (view === "onboarding") {
    return (
      <div className="app-shell" style={{ display: "block" }}>
        <SvgDefs />
        <div className="titlebar-drag" data-tauri-drag-region />
        <main className="main" style={{ height: "100vh" }}>
          <Onboarding
            runtimes={runtimes}
            projectCount={projectCount}
            onStart={() => {
              localStorage.setItem(ONBOARDED_KEY, "1");
              startScan();
            }}
          />
        </main>
      </div>
    );
  }

  const activeNav: NavKey =
    view === "settings" || view === "privacy"
      ? "settings"
      : view === "clean" || view === "success" || view === "recycle"
        ? "clean"
        : view === "report" || view === "detail"
          ? "report"
          : "home";

  return (
    <div className="app-shell">
      <SvgDefs />
      <div className="titlebar-drag" data-tauri-drag-region />
      <Sidebar
        active={activeNav}
        onNavigate={navigate}
        runtimes={runtimes}
        cleanBadge={cleanBadge}
        projectCount={projectCount}
      />
      <main className="main">
        {view === "home" && (
          <Home
            report={report}
            runtimes={runtimes}
            projectCount={projectCount}
            onScan={startScan}
            onViewReport={() => setView("report")}
            onViewChecks={() => setView("privacy")}
          />
        )}
        {view === "scanning" && progress && <Scanning progress={progress} />}
        {view === "scanning" && !progress && (
          <div className="center-fill">
            <Spinner />
            正在准备扫描…
          </div>
        )}
        {view === "report" && report && (
          <Report
            report={report}
            onRescan={startScan}
            onClean={() => openClean()}
            onDimension={(d) => {
              setDetailDim(d);
              // pre-select safe/high-confidence findings for this dimension
              setSelectedFindings((prev) => {
                const next = new Set(prev);
                report.findings
                  .filter((f) => f.dimension === d && f.confidence === "high")
                  .forEach((f) => next.add(f.id));
                return next;
              });
              setView("detail");
            }}
          />
        )}
        {view === "detail" && report && (
          <Detail
            dimension={detailDim}
            report={report}
            selected={selectedFindings}
            onToggle={(id, next) =>
              setSelectedFindings((prev) => {
                const s = new Set(prev);
                if (next) s.add(id);
                else s.delete(id);
                return s;
              })
            }
            onBack={() => setView("report")}
            onApply={() => openClean(true)}
          />
        )}
        {view === "clean" && plan && (
          <CleanReview
            plan={plan}
            selected={selectedItems}
            busy={busy}
            onToggle={(id, next) =>
              setSelectedItems((prev) => {
                const s = new Set(prev);
                if (next) s.add(id);
                else s.delete(id);
                return s;
              })
            }
            onApply={applyClean}
            onPreview={setPreviewItem}
          />
        )}
        {view === "success" && cleanResult && (
          <CleanSuccess
            result={cleanResult}
            retentionDays={settings.recycleRetentionDays}
            undoing={busy}
            onViewReport={() => setView("report")}
            onRecycle={openRecycle}
            onUndo={undoClean}
          />
        )}
        {view === "recycle" && (
          <Recycle
            entries={recycle}
            onRestore={async (id) => {
              await api.restore(id).catch((e) => flash("还原失败:" + e.message));
              const rec = await api.recycle().catch(() => recycle);
              setRecycle(rec);
              setRecycleCount(rec.length);
              flash("已还原。");
            }}
            onEmpty={async () => {
              await api.emptyRecycle().catch((e) => flash("清空失败:" + e.message));
              setRecycle([]);
              setRecycleCount(0);
              flash("回收站已清空。");
            }}
          />
        )}
        {view === "settings" && (
          <Settings settings={settings} onChange={saveSettings} onOpenPrivacy={() => setView("privacy")} />
        )}
        {view === "privacy" && (
          <Privacy settings={settings} onChange={saveSettings} onBack={() => setView("settings")} />
        )}
      </main>

      {previewItem && (
        <DiffModal
          item={previewItem}
          onCancel={() => setPreviewItem(null)}
          onConfirm={() => {
            setSelectedItems((prev) => new Set(prev).add(previewItem.id));
            setPreviewItem(null);
            flash("已加入清理清单(确认时生效)。");
          }}
        />
      )}

      {recycleCount > 0 && view === "clean" && null}
      {toast && (
        <div className="toast">
          <span className="spinner" style={{ display: busy ? "inline-block" : "none" }} />
          {toast}
        </div>
      )}
    </div>
  );
}
