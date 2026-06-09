import { Button, fmtBytes } from "../components/ui";
import { Icon } from "../components/Icon";
import { BinRow } from "../components/blocks";
import type { RecycleEntry } from "../../core/types";

export function Recycle({
  entries,
  onRestore,
  onEmpty,
}: {
  entries: RecycleEntry[];
  onRestore: (id: string) => void;
  onEmpty: () => void;
}) {
  const total = entries.reduce((a, e) => a + (e.sizeBytes ?? 0), 0);
  return (
    <>
      <div className="chead">
        <div>
          <div className="bracket">[ recycle_bin / 可还原 ]</div>
          <h2>回收站</h2>
          <div className="note">
            <Icon name="recycle" size={15} />
            清理的东西都在这,到期前随时还原。
          </div>
        </div>
        <div className="tot">
          <b>{fmtBytes(total)}</b>
          <span>占用 · 到期自动清空</span>
        </div>
      </div>
      {entries.length === 0 ? (
        <div className="dsum" style={{ marginTop: 20 }}>
          回收站是空的。清理过的东西会先放这里,可随时还原。
        </div>
      ) : (
        entries.map((e) => <BinRow key={e.id} e={e} onRestore={() => onRestore(e.id)} />)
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
