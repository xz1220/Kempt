// Kempt desktop shell (Electron main process).
// Runs the bundled Express engine in-process on a random localhost port, then loads
// the built React UI into a frameless (hidden-inset) window so the macOS traffic lights
// sit over the sidebar — matching the design.
const { app, BrowserWindow, dialog, shell } = require("electron");
const path = require("node:path");
const crypto = require("node:crypto");

// Point the bundled server at the packaged frontend, regardless of where this file lives.
const distDir = path.join(__dirname, "..", "dist");
process.env.KEMPT_STATIC_DIR = distDir;
// Keep Kempt's own data under the OS app-data dir (scan targets ~/.claude / ~/.codex stay default).
if (!process.env.KEMPT_DATA_DIR) {
  process.env.KEMPT_DATA_DIR = path.join(app.getPath("userData"), "data");
}

// Per-launch secret that authorizes every /api call. Generated fresh each start so a
// stale/leaked token cannot be replayed against a later session.
const SESSION_TOKEN = crypto.randomBytes(32).toString("hex");

let win = null;
let server = null;
// The single origin the app window is ever allowed to be at. Set once the server is up.
let appOrigin = null;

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

  // Stamp the session token onto every request the renderer makes to our loopback
  // server, so the API can reject any request that lacks it (other local processes,
  // DNS-rebinding pages, etc.).
  win.webContents.session.webRequest.onBeforeSendHeaders((details, cb) => {
    let origin;
    try {
      origin = new URL(details.url).origin;
    } catch {
      origin = null;
    }
    if (origin && origin === appOrigin) {
      details.requestHeaders["X-Kempt-Session"] = SESSION_TOKEN;
    }
    cb({ requestHeaders: details.requestHeaders });
  });

  // open any external links in the user's browser, never in-app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  // Never let untrusted/remote content replace the app UI. Any navigation or redirect
  // away from the loaded loopback origin is blocked; http(s) targets open externally.
  const guardNavigation = (e, url) => {
    let target;
    try {
      target = new URL(url).origin;
    } catch {
      target = null;
    }
    if (target === appOrigin) return; // in-app navigation within our own origin is fine
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  };
  win.webContents.on("will-navigate", guardNavigation);
  win.webContents.on("will-redirect", guardNavigation);

  win.loadURL(`${appOrigin}/`);
  win.on("closed", () => (win = null));
}

function startServer() {
  return new Promise((resolve, reject) => {
    try {
      // Require the bundled server here (inside the try) so a missing/corrupt
      // build/server.cjs is caught by the startup error path instead of throwing at
      // module load before whenReady's handler can report it.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { createApp } = require(path.join(__dirname, "..", "build", "server.cjs"));
      const { app: expressApp } = createApp(undefined, { sessionToken: SESSION_TOKEN });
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
    appOrigin = `http://127.0.0.1:${port}`;
    createWindow(port);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("Kempt failed to start:", e);
    // Surface the failure to the user instead of vanishing silently.
    try {
      dialog.showErrorBox(
        "Kempt 启动失败",
        "无法启动本地引擎,请重新安装或运行 `npm run build:desktop` 后重试。",
      );
    } catch {
      /* dialog may be unavailable in headless contexts */
    }
    app.quit();
    return;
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
