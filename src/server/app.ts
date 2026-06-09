import express, { type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { Engine } from "../core/engine.js";
import type { EnvOverrides } from "../core/env.js";
import type { Settings } from "../core/types.js";

const ID_RE = /^[a-z0-9-]+$/i;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function asyncRoute(fn: (req: Request, res: Response) => unknown) {
  return (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req, res)).catch(next);
}

function reqId(v: unknown): string {
  if (typeof v !== "string" || v.length > 80 || !ID_RE.test(v)) throw new HttpError(400, "invalid id");
  return v;
}

function validateSettingsPatch(body: unknown): Partial<Settings> {
  if (typeof body !== "object" || body === null) throw new HttpError(400, "invalid body");
  const b = body as Record<string, unknown>;
  const patch: Partial<Settings> = {};
  if (b.schedule !== undefined) {
    if (!["manual", "daily", "weekly"].includes(b.schedule as string)) throw new HttpError(400, "bad schedule");
    patch.schedule = b.schedule as Settings["schedule"];
  }
  if (b.scope !== undefined) {
    if (!["all", "selected"].includes(b.scope as string)) throw new HttpError(400, "bad scope");
    patch.scope = b.scope as Settings["scope"];
  }
  if (b.recycleRetentionDays !== undefined) {
    if (![7, 30, 90].includes(b.recycleRetentionDays as number)) throw new HttpError(400, "bad retention");
    patch.recycleRetentionDays = b.recycleRetentionDays as Settings["recycleRetentionDays"];
  }
  if (b.telemetryEnabled !== undefined) {
    if (typeof b.telemetryEnabled !== "boolean") throw new HttpError(400, "bad telemetry flag");
    patch.telemetryEnabled = b.telemetryEnabled;
  }
  if (b.runtimes !== undefined) {
    if (!Array.isArray(b.runtimes)) throw new HttpError(400, "bad runtimes");
    patch.runtimes = b.runtimes.map((r) => {
      const rr = r as Record<string, unknown>;
      if (!["claude-code", "codex"].includes(rr.agent as string) || typeof rr.enabled !== "boolean")
        throw new HttpError(400, "bad runtime entry");
      return { agent: rr.agent as Settings["runtimes"][number]["agent"], enabled: rr.enabled };
    });
  }
  return patch;
}

function resolveDefaultDist(): string {
  try {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist");
  } catch {
    return path.resolve(process.cwd(), "dist");
  }
}

/** Desktop-shell options. The Electron main process mints a per-launch session token. */
export interface AppOptions {
  /** When set, every /api request must carry it (header or cookie) and Host/Origin
   *  must be a loopback value. Omitted in dev/test, where the server is not exposed. */
  sessionToken?: string;
}

/** A Host header is only acceptable if it names loopback (optionally with a port). */
function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return name === "127.0.0.1" || name === "localhost" || name === "::1";
}

/** An Origin header (when present) must point at a loopback origin. Same-origin
 *  fetches from our own page omit Origin; cross-site pages send their real origin. */
function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // absent Origin = same-origin / non-CORS request
  try {
    const u = new URL(origin);
    return isLoopbackHost(u.host);
  } catch {
    return false;
  }
}

// Constant-time-ish token compare that never throws on length mismatch.
function tokenMatches(expected: string, got: unknown): boolean {
  if (typeof got !== "string" || got.length !== expected.length) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createApp(overrides?: EnvOverrides, options?: AppOptions): { app: express.Express; engine: Engine } {
  const engine = new Engine(overrides);
  const sessionToken = options?.sessionToken;
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "128kb" }));

  // minimal security headers (no external deps)
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  const r = express.Router();

  // Desktop authorization gate: when a per-launch token is configured (Electron shell),
  // every /api call must present it and originate from a loopback Host/Origin. This
  // stops other local processes, a DNS-rebinding page that guessed the random port, or
  // a compromised cross-origin page from driving state-changing endpoints. In dev/test
  // (no token) the gate is inert so existing flows are unchanged.
  if (sessionToken) {
    r.use((req: Request, res: Response, next: NextFunction) => {
      if (!isLoopbackHost(req.headers.host) || !isLoopbackOrigin(req.headers.origin as string | undefined)) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      if (!tokenMatches(sessionToken, req.headers["x-kempt-session"])) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      next();
    });
  }

  r.get("/bootstrap", asyncRoute((_req, res) => res.json(engine.bootstrap())));

  r.post("/scan", asyncRoute((_req, res) => res.json({ scanId: engine.startScan() })));

  r.get("/scan/:id", asyncRoute((req, res) => {
    const p = engine.getProgress(reqId(req.params.id));
    if (!p) throw new HttpError(404, "scan not found");
    res.json(p);
  }));

  r.get("/report/latest", asyncRoute((_req, res) => res.json(engine.getLatestReport())));

  r.get("/report/:id", asyncRoute((req, res) => {
    const rep = engine.getReport(reqId(req.params.id));
    if (!rep) throw new HttpError(404, "report not found");
    res.json(rep);
  }));

  r.get("/clean/plan/:reportId", asyncRoute((req, res) => {
    const plan = engine.getCleanPlan(reqId(req.params.reportId));
    if (!plan) throw new HttpError(404, "plan not found");
    res.json(plan);
  }));

  r.post("/clean/apply", asyncRoute((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const reportId = reqId(body.reportId);
    if (!Array.isArray(body.itemIds) || body.itemIds.length > 64) throw new HttpError(400, "invalid itemIds");
    const itemIds = body.itemIds.map((x) => reqId(x));
    // Every clean is reversible (move-to-recycle); there is no separate archive mode.
    res.json(engine.applyClean(reportId, itemIds));
  }));

  r.get("/recycle", asyncRoute((_req, res) => res.json(engine.listRecycle())));

  r.post("/recycle/:id/restore", asyncRoute((req, res) => {
    const ok = engine.restore(reqId(req.params.id));
    res.json({ ok });
  }));

  r.delete("/recycle", asyncRoute((_req, res) => res.json({ removed: engine.emptyRecycle() })));

  r.get("/settings", asyncRoute((_req, res) => res.json(engine.getSettings())));

  r.put("/settings", asyncRoute((req, res) => res.json(engine.saveSettings(validateSettingsPatch(req.body)))));

  r.get("/telemetry/graph", asyncRoute((_req, res) => res.json(engine.skillGraph())));

  r.post("/telemetry/track", asyncRoute((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!Array.isArray(body.events) || body.events.length > 200) throw new HttpError(400, "invalid events");
    const events = body.events.map((e) => {
      const ee = e as Record<string, unknown>;
      if (!["kept", "cleaned", "invocation"].includes(ee.type as string)) throw new HttpError(400, "bad event type");
      if (typeof ee.skill !== "string" || ee.skill.length > 200) throw new HttpError(400, "bad skill");
      const count = typeof ee.count === "number" && ee.count > 0 && ee.count < 1e6 ? ee.count : 1;
      return { type: ee.type as "kept" | "cleaned" | "invocation", skill: ee.skill, count };
    });
    res.json({ ok: true, recorded: engine.track(events) });
  }));

  app.use("/api", r);

  // serve built frontend (prod / desktop) with SPA fallback; in dev Vite serves the UI.
  // KEMPT_STATIC_DIR lets the Electron shell point at the packaged dist regardless of
  // where the bundled server file lives.
  const dist = process.env.KEMPT_STATIC_DIR
    ? path.resolve(process.env.KEMPT_STATIC_DIR)
    : resolveDefaultDist();
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }

  // 404 for unmatched API
  app.use("/api", (_req, res) => res.status(404).json({ error: "not found" }));

  // error handler — never leak stack traces or filesystem paths.
  // Only intentional HttpErrors carry a safe, client-facing message; unexpected
  // errors (e.g. fs errors with absolute paths) are kept server-side only.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: "request error", detail: err.message });
      return;
    }
    res.status(500).json({ error: "internal error" });
  });

  return { app, engine };
}
