// Kempt desktop shell (Electron main process).
// Runs the bundled Express engine in-process on a random localhost port, then loads
// the built React UI into a frameless (hidden-inset) window so the macOS traffic lights
// sit over the sidebar — matching the design.
const { app, BrowserWindow, shell } = require("electron");
const path = require("node:path");

// Point the bundled server at the packaged frontend, regardless of where this file lives.
const distDir = path.join(__dirname, "..", "dist");
process.env.KEMPT_STATIC_DIR = distDir;
// Keep Kempt's own data under the OS app-data dir (scan targets ~/.claude / ~/.codex stay default).
if (!process.env.KEMPT_DATA_DIR) {
  process.env.KEMPT_DATA_DIR = path.join(app.getPath("userData"), "data");
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createApp } = require(path.join(__dirname, "..", "build", "server.cjs"));

let win = null;
let server = null;

function createWindow(port) {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#EAEEF3",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 18 },
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once("ready-to-show", () => win.show());

  // open any external links in the user's browser, never in-app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  win.loadURL(`http://127.0.0.1:${port}/`);
  win.on("closed", () => (win = null));
}

function startServer() {
  return new Promise((resolve, reject) => {
    try {
      const { app: expressApp } = createApp();
      server = expressApp.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const port = typeof address === "object" && address ? address.port : 0;
        resolve(port);
      });
      server.on("error", reject);
    } catch (e) {
      reject(e);
    }
  });
}

app.whenReady().then(async () => {
  try {
    const port = await startServer();
    createWindow(port);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("Kempt failed to start:", e);
    app.quit();
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && server) {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      createWindow(port);
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("quit", () => {
  if (server) {
    try {
      server.close();
    } catch {
      /* ignore */
    }
  }
});
