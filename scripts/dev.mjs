import { spawn } from "node:child_process";

// Run the Vite dev server (UI) and the Express API together.
// KEMPT_API_PORT moves the API (and the Vite proxy) off 8787 when it's taken.
const apiPort = process.env.KEMPT_API_PORT ?? "8787";
const env = { ...process.env, PORT: apiPort, KEMPT_API_PORT: apiPort };
const procs = [
  spawn("npx", ["vite"], { stdio: "inherit", shell: false, env }),
  spawn("npx", ["tsx", "watch", "src/server/index.ts"], { stdio: "inherit", shell: false, env }),
];

const kill = () => procs.forEach((p) => p.kill("SIGTERM"));
process.on("SIGINT", kill);
process.on("SIGTERM", kill);
procs.forEach((p) =>
  p.on("exit", (code) => {
    if (code) {
      kill();
      process.exit(code);
    }
  }),
);
