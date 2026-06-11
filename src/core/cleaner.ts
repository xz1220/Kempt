import type { Store } from "./store.js";
import type { KemptEnv } from "./env.js";
import type { CleanAction } from "./analyzer.js";
import { statSafe, shortHash } from "./util.js";

export interface ApplyOutcome {
  recycleEntryIds: string[];
  reclaimedBytes: number;
  itemsCleaned: number;
  skillsDownshelved: number;
  memoriesFixed: number;
}

/**
 * Apply the selected clean items. Every action is reversible (move into recycle bin).
 * Nothing is ever hard-deleted here. Paths are validated to live under an agent home.
 */
export function applyPlan(
  store: Store,
  env: KemptEnv,
  actions: CleanAction[],
  selectedItemIds: string[],
): ApplyOutcome {
  const allowedRoots = [env.claudeHome, env.codexHome];
  const recycleEntryIds: string[] = [];
  let reclaimedBytes = 0;
  let itemsCleaned = 0;
  let skillsDownshelved = 0;
  let memoriesFixed = 0;

  for (const id of selectedItemIds) {
    const action = actions.find((a) => a.itemId === id);
    if (!action) continue;
    if (action.kind === "noop") {
      itemsCleaned++;
      continue;
    }
    let paths = action.paths;
    if (action.kind === "recycle-move-oldest") {
      const withSt = paths.map((p) => ({ p, st: statSafe(p) })).filter((x) => x.st);
      withSt.sort((a, b) => a.st!.mtimeMs - b.st!.mtimeMs);
      paths = withSt.length ? [withSt[0].p] : [];
    }
    if (!paths.length) continue;
    try {
      const entryId = `rb-${shortHash(id + ":" + paths.join("|"))}-${recycleEntryIds.length}`;
      const entry = store.moveToRecycle({
        id: entryId,
        name: `${action.label} ×${paths.length}`,
        source: action.source,
        originalPaths: paths,
        allowedRoots,
        // Directory moves: lstat(dir).size is just the dirent, so pass the true
        // recursive size computed at scan time for an honest reclaimed-bytes count.
        sizeBytes: action.sizeBytes,
      });
      recycleEntryIds.push(entry.id);
      reclaimedBytes += entry.sizeBytes ?? 0;
      itemsCleaned++;
      if (id === "ci-skills") skillsDownshelved += paths.length;
      if (id === "ci-stale-memory" || id === "ci-merge") memoriesFixed += paths.length;
    } catch {
      // nothing eligible to move (already gone / outside allowed roots) — skip safely
    }
  }

  return { recycleEntryIds, reclaimedBytes, itemsCleaned, skillsDownshelved, memoriesFixed };
}
