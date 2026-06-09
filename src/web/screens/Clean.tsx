import { Button, fmtBytes } from "../components/ui";
import { Icon } from "../components/Icon";
import type { CleanItem, CleanResult } from "../../core/types";

/**
 * V2 一键清理 · 确认 (C2). The standalone C1 review page is gone — cleaning is launched
 * from the report and confirmed here in a modal over it. Safe items go straight to the
 * recycle bin (reversible); memory-merge style changes show their before/after first.
 */
export function CleanConfirm({
  items,
  retentionDays,
  busy,
  onCancel,
  onConfirm,
}: {
  items: CleanItem[];
  retentionDays: number;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const safe = items.filter((i) => i.group === "safe");
  const manual = items.filter((i) => i.group === "manual");
  const reclaim = items.reduce((a, i) => a + (i.sizeBytes ?? 0), 0);
  const memMerge = manual.find((i) => i.preview);

  return (
    <div className="scrim" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dh">
          <div className="bracket">[ cleaner / reversible ]</div>
          <h3 className="thin">确认清理 · {items.length} 项</h3>
          <p>安全项直接进回收站、可还原;改记忆这类下面给你看清楚再动。不碰密钥与活跃会话。</p>
        </div>
        <div className="db">
          {safe.length > 0 && (
            <div className="resultblock" style={{ marginBottom: memMerge ? 16 : 0 }}>
              <div className="dlab">可安全清理 · {safe.length} 项 · 默认进回收站</div>
              <div className="txt">
                {safe.map((i) => i.what).join("、")} —— 回收约 {fmtBytes(reclaim)},可还原。
              </div>
            </div>
          )}
          {memMerge?.preview && (
            <>
              <div className="diffrow">
                <div className="diffblock keep">
                  <div className="dlab">
                    <Icon name="check" size={14} strokeWidth={2.4} />
                    保留
                  </div>
                  <div className="file">{memMerge.preview.keepFile}</div>
                  <div className="txt">{memMerge.preview.keepText}</div>
                </div>
                <div className="diffblock rm">
                  <div className="dlab">
                    <Icon name="x" size={14} strokeWidth={2.4} />
                    移除
                  </div>
                  <div className="file">{memMerge.preview.removeFile}</div>
                  <div className="txt">{memMerge.preview.removeText}</div>
                </div>
              </div>
              <div className="resultblock">
                <div className="dlab">合并后 · 单条生效</div>
                <div className="txt">{memMerge.preview.resultText}</div>
              </div>
            </>
          )}
        </div>
        <div className="dfoot">
          <span className="note">全部进回收站,{retentionDays} 天内随时还原</span>
          <div className="r">
            <Button variant="glass" onClick={onCancel}>
              取消
            </Button>
            <Button variant="dark" arrow onClick={onConfirm} disabled={busy || items.length === 0}>
              {busy ? "清理中…" : `确认清理 ${items.length} 项`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CleanSuccess({
  result,
  retentionDays,
  onViewReport,
  onHistory,
  onUndo,
  undoing,
}: {
  result: CleanResult;
  retentionDays: number;
  onViewReport: () => void;
  onHistory: () => void;
  onUndo: () => void;
  undoing?: boolean;
}) {
  const delta = result.healthAfter - result.healthBefore;
  return (
    <div className="success">
      <div className="successorb">
        <Icon name="check" size={54} strokeWidth={2.4} />
      </div>
      <h2 className="thin">收拾干净了。</h2>
      <div className="ssub">健康度上来了,Agent 的脑子也清爽了。</div>
      <div className="sstats">
        <div className="sstat">
          <b>{fmtBytes(result.reclaimedBytes)}</b>
          <span>已回收</span>
        </div>
        <div className="sstat">
          <b>{result.skillsDownshelved}</b>
          <span>技能下架</span>
        </div>
        <div className="sstat">
          <b>{result.memoriesFixed}</b>
          <span>记忆修好</span>
        </div>
      </div>
      <div className="delta">
        <span className="up">↑</span>健康度{" "}
        <b>
          {result.healthBefore} → {result.healthAfter}
        </b>{" "}
        · +{delta}
      </div>
      <div className="sactions">
        <Button variant="dark" arrow onClick={onViewReport}>
          查看新报告
        </Button>
        <Button variant="glass" onClick={onHistory}>
          打开历史
        </Button>
        <Button variant="glass" onClick={onUndo} disabled={undoing}>
          {undoing ? "撤销中…" : "撤销本次清理"}
        </Button>
      </div>
      <div className="srestore">
        <Icon name="history" size={14} />
        所有改动已进回收站,{retentionDays} 天内随时还原。
      </div>
    </div>
  );
}
