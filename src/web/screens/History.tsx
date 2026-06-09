import { Button, fmtBytes } from "../components/ui";
import { Icon } from "../components/Icon";
import { HistoryRow } from "../components/blocks";
import type { RecycleEntry } from "../../core/types";

/**
 * V2 历史与回撤 (C5). Replaces the old 回收站. Only the most recent clean batch is
 * undoable; older records are view-only — kept for audit, no restore affordance.
 */
export function History({
  entries,
  onUndoRecent,
  onEmpty,
}: {
  entries: RecycleEntry[];
  onUndoRecent: (ids: string[]) => void;
  onEmpty: () => void;
}) {
  const sorted = [...entries].sort(
    (a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime(),
  );
  // Entries from one clean share a deletedAt; bucket to the minute to be robust.
  const batchKey = (e: RecycleEntry) => new Date(e.deletedAt).toISOString().slice(0, 16);
  const latestKey = sorted.length ? batchKey(sorted[0]) : null;
  const recent = sorted.filter((e) => batchKey(e) === latestKey);
  const older = sorted.filter((e) => batchKey(e) !== latestKey);
  const recentBytes = recent.reduce((a, e) => a + (e.sizeBytes ?? 0), 0);
  const total = entries.reduce((a, e) => a + (e.sizeBytes ?? 0), 0);
  const retentionDays = recent.length
    ? Math.max(0, Math.ceil((new Date(recent[0].expiresAt).getTime() - Date.now()) / 86400000))
    : 0;

  return (
    <>
      <div className="chead">
        <div>
          <div className="bracket">[ history / reversible ]</div>
          <h2>历史与回撤</h2>
          <div className="note">
            <Icon name="history" size={15} />
            只有最近一次清理可以撤回;更早的历史只保留记录与来源,不再提供恢复入口。
          </div>
        </div>
        <div className="tot">
          <b>{recent.length ? "1 次" : "0 次"}</b>
          <span>可撤回 · {fmtBytes(total)} 暂存</span>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="dsum" style={{ marginTop: 20 }}>
          还没有清理历史。清理过的东西会先进回收站,可撤回最近一次。
        </div>
      ) : (
        <>
          {recent.length > 0 && (
            <div className="binrow recent">
              <span className="bic">
                <Icon name="history" size={17} />
              </span>
              <div className="bn">
                最近一次 · 一键清理
                <small>
                  {recent.length} 项 · {fmtBytes(recentBytes)} · {retentionDays} 天内可还原
                </small>
              </div>
              <div className="bacts">
                <span className="st good">最近一次 · 可撤回</span>
                <Button
                  variant="dark"
                  size="sm"
                  arrow
                  onClick={() => onUndoRecent(recent.map((e) => e.id))}
                >
                  撤回最近一次
                </Button>
              </div>
            </div>
          )}
          {older.map((e) => (
            <HistoryRow key={e.id} e={e} />
          ))}
        </>
      )}

      {entries.length > 0 && (
        <div className="cbar">
          <div className="s" style={{ color: "var(--faint)" }}>
            永久删除后无法恢复
          </div>
          <div className="r">
            <Button variant="danger" onClick={onEmpty}>
              清空回收站
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
