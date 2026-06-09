import { createApp } from "./app.js";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = "127.0.0.1"; // localhost only — never exposed to the network

const { app, engine } = createApp();

app.listen(PORT, HOST, () => {
  // eslint-disable-next-line no-console
  console.log(`Kempt server on http://${HOST}:${PORT}`);
  // eslint-disable-next-line no-console
  console.log(`  claude home: ${engine.env.claudeHome}`);
  // eslint-disable-next-line no-console
  console.log(`  codex home:  ${engine.env.codexHome}`);
  // eslint-disable-next-line no-console
  console.log(`  data dir:    ${engine.env.dataDir}`);
});
