import { Button, Checkbox, fmtBytes } from "../components/ui";
import { Icon } from "../components/Icon";
import type { CleanPlan, CleanItem, CleanResult } from "../../core/types";

export function CleanReview({
  plan,
  selected,
  onToggle,
  onApply,
  onPreview,
  busy,
}: {
  plan: CleanPlan;
  selected: Set<string>;
  onToggle: (id: string, next: boolean) => void;
  onApply: (mode: "clean" | "archive") => void;
  onPreview: (item: CleanItem) => void;
  busy?: boolean;
}) {
  const safe = plan.items.filter((i) => i.group === "safe");
  const manual = plan.items.filter((i) => i.group === "manual");
  const selectedItems = plan.items.filter((i) => selected.has(i.id));
  const reclaim = selectedItems.reduce((a, i) => a + (i.sizeBytes ?? 0), 0);

  return (
    <>
      <div className="chead">
        <div>
          <div className="bracket">[ cleaner / reversible ]</div>
          <h2>一键清理</h2>
          <div className="note">
            <Icon name="recycle" size={15} />
            全部进回收站,随时可还原。不碰密钥与活跃会话。
          </div>
        </div>
        <div className="tot">
          <b>{fmtBytes(plan.totalReclaimableBytes)}</b>
          <span>可回收 · {plan.items.length} 项</span>
        </div>
      </div>

      <div className="group">
        <div className="glabel safe">
          <span className="gt">
            <Icon name="shield-check" size={16} />
            可安全清理(高置信)
          </span>
          <span className="gc">// 已默认勾选 · 可逆</span>
        </div>
        {safe.map((it) => (
          <div className="grow" key={it.id}>
            <Checkbox checked={selected.has(it.id)} onChange={(n) => onToggle(it.id, n)} />
            <div className="what">
              {it.what}
              <small>{it.detail}</small>
            </div>
            <div className="act">{it.action}</div>
            <div className="sz">{fmtBytes(it.sizeBytes)}</div>
          </div>
        ))}
        {safe.length === 0 && <div className="dsum">没有可安全清理的项。</div>}
      </div>

      {manual.length > 0 && (
        <div className="group">
          <div className="glabel manual">
            <span className="gt">
              <Icon name="conflict" size={16} />
              建议人工确认
            </span>
            <span className="gc">// 改记忆 / 动配置 · 默认不勾</span>
          </div>
          {manual.map((it) => (
            <div className="grow manual" key={it.id}>
              <Checkbox checked={selected.has(it.id)} onChange={(n) => onToggle(it.id, n)} />
              <div className="what">
                {it.what}
                <small>{it.detail}</small>
              </div>
              <span className="prev" onClick={() => onPreview(it)}>
                <Icon name="eye" size={14} />
                预览改动
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="cbar">
        <div className="s">
          已选 <b>{selectedItems.length} 项</b> · 预计回收 <b>{fmtBytes(reclaim)}</b> · 可还原
        </div>
        <div className="r">
          <Button variant="glass" onClick={() => onApply("archive")} disabled={busy || selectedItems.length === 0}>
            仅归档
          </Button>
          <Button variant="dark" arrow onClick={() => onApply("clean")} disabled={busy || selectedItems.length === 0}>
            {busy ? "清理中…" : "清理选中项"}
          </Button>
        </div>
      </div>
    </>
  );
}

export function DiffModal({
  item,
  onCancel,
  onConfirm,
}: {
  item: CleanItem;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const p = item.preview;
  return (
    <div className="scrim" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dh">
          <div className="bracket">[ preview_diff / 合并记忆 ]</div>
          <h3 className="thin">{item.what}</h3>
          <p>{item.detail} 确认前不会动你的文件。</p>
        </div>
        <div className="db">
          {p ? (
            <>
              <div className="diffrow">
                <div className="diffblock keep">
                  <div className="dlab">
                    <Icon name="check" size={14} strokeWidth={2.4} />
                    保留
                  </div>
                  <div className="file">{p.keepFile}</div>
                  <div className="txt">{p.keepText}</div>
                </div>
                <div className="diffblock rm">
                  <div className="dlab">
                    <Icon name="x" size={14} strokeWidth={2.4} />
                    移除
                  </div>
                  <div className="file">{p.removeFile}</div>
                  <div className="txt">{p.removeText}</div>
                </div>
              </div>
              <div className="resultblock">
                <div className="dlab">合并后 · 单条生效</div>
                <div className="txt">{p.resultText}</div>
              </div>
            </>
          ) : (
            <div className="resultblock">
              <div className="dlab">改动</div>
              <div className="txt">{item.action}：{item.detail}</div>
            </div>
          )}
        </div>
        <div className="dfoot">
          <span className="note">原文件已备份至回收站,可还原</span>
          <div className="r">
            <Button variant="glass" onClick={onCancel}>
              取消
            </Button>
            <Button variant="dark" arrow onClick={onConfirm}>
              确认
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
  onRecycle,
  onUndo,
  undoing,
}: {
  result: CleanResult;
  retentionDays: number;
  onViewReport: () => void;
  onRecycle: () => void;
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
        <Button variant="glass" onClick={onRecycle}>
          打开回收站
        </Button>
        <Button variant="glass" onClick={onUndo} disabled={undoing}>
          {undoing ? "撤销中…" : "撤销本次清理"}
        </Button>
      </div>
      <div className="srestore">
        <Icon name="recycle" size={14} />
        所有改动已进回收站,{retentionDays} 天内随时还原。
      </div>
    </div>
  );
}
