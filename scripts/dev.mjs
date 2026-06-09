import { spawn } from "node:child_process";

// Run the Vite dev server (UI) and the Express API together.
const procs = [
  spawn("npx", ["vite"], { stdio: "inherit", shell: false }),
  spawn("npx", ["tsx", "watch", "src/server/index.ts"], { stdio: "inherit", shell: false }),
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
