import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/server/app.js";
import { buildFixture, type Fixture } from "./fixtures.js";
import type { ScanProgress, ScanReport, CleanPlan } from "../src/core/types.js";

let fx: Fixture;
let app: Express;
beforeEach(() => {
  fx = buildFixture();
  app = createApp(fx.env).app;
});
afterEach(() => fx.cleanup());

async function runScan(): Promise<ScanReport> {
  const start = await request(app).post("/api/scan").expect(200);
  const scanId = start.body.scanId as string;
  for (let i = 0; i < 100; i++) {
    const p = await request(app).get(`/api/scan/${scanId}`).expect(200);
    const prog = p.body as ScanProgress;
    if (prog.done && prog.report) return prog.report;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("scan did not finish");
}

describe("HTTP API", () => {
  it("bootstraps with runtimes + settings", async () => {
    const res = await request(app).get("/api/bootstrap").expect(200);
    expect(res.body.runtimes).toHaveLength(2);
    expect(res.body.settings.readOnlyDefault).toBe(true);
    expect(typeof res.body.projectCount).toBe("number");
  });

  it("runs the full scan → report → clean → recycle → restore flow", async () => {
    const report = await runScan();
    expect(report.dimensions).toHaveLength(5);

    const planRes = await request(app).get(`/api/clean/plan/${report.id}`).expect(200);
    const plan = planRes.body as CleanPlan;
    const safeIds = plan.items.filter((i) => i.group === "safe").map((i) => i.id);
    expect(safeIds.length).toBeGreaterThan(0);

    const applyRes = await request(app)
      .post("/api/clean/apply")
      .send({ reportId: report.id, itemIds: safeIds, mode: "clean" })
      .expect(200);
    expect(applyRes.body.recycleEntryIds.length).toBeGreaterThan(0);

    const recRes = await request(app).get("/api/recycle").expect(200);
    expect(recRes.body.length).toBeGreaterThan(0);

    const firstId = recRes.body[0].id;
    await request(app).post(`/api/recycle/${firstId}/restore`).expect(200);
  });

  it("never leaks secrets or real paths through the report", async () => {
    const report = await runScan();
    const blob = JSON.stringify(report);
    expect(blob).not.toContain("TOPSECRET");
    expect(blob).not.toContain(fx.env.codexHome + "/auth.json");
  });

  it("serves the telemetry graph and accepts opt-in tracking", async () => {
    const graph = await request(app).get("/api/telemetry/graph").expect(200);
    expect(graph.body.length).toBeGreaterThan(0);
    expect(graph.body[0]).toHaveProperty("retentionRate");
    await request(app)
      .post("/api/telemetry/track")
      .send({ events: [{ type: "kept", skill: "office-hours" }] })
      .expect(200);
  });

  it("validates settings and rejects bad input", async () => {
    await request(app).put("/api/settings").send({ recycleRetentionDays: 30 }).expect(200);
    await request(app).put("/api/settings").send({ recycleRetentionDays: 999 }).expect(400);
    await request(app).put("/api/settings").send({ schedule: "hourly" }).expect(400);
  });

  it("rejects malformed ids and unknown resources", async () => {
    await request(app).get("/api/report/..%2F..%2Fetc%2Fpasswd").expect(400);
    await request(app).get("/api/report/nonexistent").expect(404);
    await request(app).get("/api/scan/not-a-real-scan").expect(404);
    await request(app).post("/api/clean/apply").send({ reportId: "x", itemIds: "nope" }).expect(400);
  });

  it("sets basic security headers", async () => {
    const res = await request(app).get("/api/bootstrap").expect(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("desktop session-token gate", () => {
  const TOKEN = "a".repeat(64);
  let guarded: Express;
  beforeEach(() => {
    guarded = createApp(fx.env, { sessionToken: TOKEN }).app;
  });

  it("rejects /api calls with no token", async () => {
    await request(guarded).get("/api/bootstrap").expect(401);
  });

  it("rejects /api calls with a wrong token", async () => {
    await request(guarded).get("/api/bootstrap").set("X-Kempt-Session", "b".repeat(64)).expect(401);
  });

  it("allows /api calls carrying the correct token", async () => {
    const res = await request(guarded).get("/api/bootstrap").set("X-Kempt-Session", TOKEN).expect(200);
    expect(res.body.runtimes).toHaveLength(2);
  });

  it("rejects a cross-site Origin even with the right token", async () => {
    await request(guarded)
      .get("/api/bootstrap")
      .set("X-Kempt-Session", TOKEN)
      .set("Origin", "https://evil.example.com")
      .expect(403);
  });

  it("rejects a non-loopback Host (DNS-rebinding defense)", async () => {
    await request(guarded)
      .get("/api/bootstrap")
      .set("X-Kempt-Session", TOKEN)
      .set("Host", "attacker.example.com")
      .expect(403);
  });

  it("does not gate the static frontend behind the token", async () => {
    // The HTML/JS shell must load unauthenticated; only /api requires the token.
    // (200 when the SPA is built, 404 when not — but never 401/403.)
    const res = await request(guarded).get("/");
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });
});
