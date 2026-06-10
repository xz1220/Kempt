#!/usr/bin/env node
import { runCli } from "./cli.js";

runCli(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    console.error("kempt: " + (e as Error).message);
    process.exit(1);
  },
);
