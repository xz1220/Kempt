import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { SvgDefs, Spinner } from "./components/ui";
import { Sidebar, type NavKey } from "./components/Sidebar";
import { Onboarding } from "./screens/Onboarding";
import { Home } from "./screens/Home";
import { Scanning } from "./screens/Scanning";
import { Report } from "./screens/Report";
import { Detail } from "./screens/Detail";
import { CleanConfirm, CleanSuccess } from "./screens/Clean";
import { History } from "./screens/History";
import { Settings, Privacy } from "./screens/Settings";
import type {
  ScanReport,
  ScanProgress,
  CleanPlan,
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
  | "success"
  | "history"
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
  const [confirming, setConfirming] = useState(false);
  const [cleanResult, setCleanResult] = useState<CleanResult | null>(null);
  const [recycle, setRecycle] = useState<RecycleEntry[]>([]);
  const [, setRecycleCount] = useState(0);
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
      }, 200);
    } catch (e) {
      flash("扫描启动失败:" + (e as Error).message);
      setView("home");
    }
  }, [flash]);

  // V2: cleaning launches from the report and is confirmed in a modal over it — no
  // standalone review page. From the report we offer to clean everything detected
  // (reversible); from a dimension detail we honor the user's per-finding choices.
  const openClean = useCallback(
    async (fromDetail = false) => {
      if (!report) {
        setView("home");
        return;
      }
      try {
        const p = await api.cleanPlan(report.id);
        // From a dimension detail we honor ONLY the user's per-finding choices —
        // pulling in other dimensions' default items here would surprise the user
        // ("I picked 3 memories, why is it cleaning caches?").
        const selectable = p.items.filter((i) =>
          fromDetail ? i.findingIds.some((id) => selectedFindings.has(id)) : true,
        );
        if (selectable.length === 0) {
          flash(
            fromDetail
              ? "所选项暂无可自动清理的内容 —— 指令冲突这类需要到来源文件手动裁决。"
              : "当前没有可自动清理的项 —— 报告里的问题需要手动处理。",
          );
          return;
        }
        setPlan(p);
        setSelectedItems(new Set(selectable.map((i) => i.id)));
        setConfirming(true);
      } catch (e) {
        flash("生成清理计划失败:" + (e as Error).message);
      }
    },
    [report, selectedFindings, flash],
  );

  const applyClean = useCallback(async () => {
    if (!report || !plan) return;
    setBusy(true);
    try {
      const ids = [...selectedItems];
      const result = await api.applyClean(report.id, ids);
      setCleanResult(result);
      // Cleaned-skill telemetry is recorded once, server-side in Engine.applyClean.
      const rec = await api.recycle().catch(() => [] as RecycleEntry[]);
      setRecycle(rec);
      setRecycleCount(rec.length);
      const latest = await api.latestReport().catch(() => report);
      if (latest) setReport(latest);
      setConfirming(false);
      setView("success");
    } catch (e) {
      flash("清理失败:" + (e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [report, plan, selectedItems, flash]);

  const restoreIds = useCallback(
    async (ids: string[], msg: string, goReport: boolean) => {
      setBusy(true);
      try {
        const outcomes = await Promise.all(
          ids.map((id) => api.restore(id).then(() => true).catch(() => false)),
        );
        const ok = outcomes.filter(Boolean).length;
        // Report restore failures honestly instead of always claiming success.
        flash(
          ok === ids.length
            ? msg
            : ok > 0
              ? `部分撤回:${ok}/${ids.length} 项已还原,其余失败,请重试。`
              : "撤回失败,内容仍在回收站,请重试。",
        );
        const rec = await api.recycle().catch(() => recycle);
        setRecycle(rec);
        setRecycleCount(rec.length);
        const latest = await api.latestReport().catch(() => report);
        if (latest) setReport(latest);
        if (goReport) setView("report");
      } finally {
        setBusy(false);
      }
    },
    [recycle, report, flash],
  );

  const undoClean = useCallback(() => {
    if (!cleanResult) return;
    return restoreIds(cleanResult.recycleEntryIds, "已撤销本次清理,改动已还原。", true);
  }, [cleanResult, restoreIds]);

  const openHistory = useCallback(async () => {
    const rec = await api.recycle().catch((e) => {
      flash("加载历史失败:" + e.message);
      return [] as RecycleEntry[];
    });
    setRecycle(rec);
    setRecycleCount(rec.length);
    setView("history");
  }, [flash]);

  const navigate = useCallback(
    (k: NavKey) => {
      if (k === "home") setView("home");
      else if (k === "report") setView(report ? "report" : "home");
      else if (k === "history") openHistory();
      else if (k === "settings") setView("settings");
    },
    [report, openHistory],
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
      : view === "success" || view === "history"
        ? "history"
        : view === "report" || view === "detail"
          ? "report"
          : "home";

  return (
    <div className="app-shell">
      <SvgDefs />
      <div className="titlebar-drag" data-tauri-drag-region />
      <Sidebar active={activeNav} onNavigate={navigate} runtimes={runtimes} projectCount={projectCount} />
      <main className="main">
        {view === "home" && (
          <Home
            report={report}
            runtimes={runtimes}
            projectCount={projectCount}
            onScan={startScan}
            onViewReport={() => setView("report")}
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
        {view === "success" && cleanResult && (
          <CleanSuccess
            result={cleanResult}
            retentionDays={settings.recycleRetentionDays}
            undoing={busy}
            onViewReport={() => setView("report")}
            onHistory={openHistory}
            onUndo={() => undoClean()}
          />
        )}
        {view === "history" && (
          <History
            entries={recycle}
            onUndoRecent={(ids) => restoreIds(ids, "已撤回最近一次清理。", false)}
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

      {confirming && plan && (
        <CleanConfirm
          items={plan.items.filter((i) => selectedItems.has(i.id))}
          retentionDays={settings.recycleRetentionDays}
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={applyClean}
        />
      )}

      {toast && (
        <div className="toast">
          <span className="spinner" style={{ display: busy ? "inline-block" : "none" }} />
          {toast}
        </div>
      )}
    </div>
  );
}
