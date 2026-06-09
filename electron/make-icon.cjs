// Render the Kempt brand icon (mint glass orb on a light squircle) to electron/icon.png
// at 1024×1024 with transparent corners, using a headless Electron capture.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1024px;height:1024px;background:transparent;overflow:hidden}
  .sq{
    width:1024px;height:1024px;border-radius:229px;
    background:linear-gradient(155deg,#FFFFFF 0%,#EAF0F5 100%);
    display:flex;align-items:center;justify-content:center;
    box-shadow: inset 0 3px 0 rgba(255,255,255,.9), inset 0 -10px 30px rgba(17,24,39,.04);
  }
  .orb{
    width:600px;height:600px;border-radius:50%;
    background:radial-gradient(circle at 34% 27%, #ffffff 0%, #A7F3D0 36%, #34D399 70%, #059669 100%);
    box-shadow:
      inset -64px -64px 150px rgba(5,150,105,.40),
      inset 54px 54px 120px rgba(255,255,255,.60),
      0 46px 100px -24px rgba(52,211,153,.55);
  }
</style></head><body><div class="sq"><div class="orb"></div></div></body></html>`;

app.whenReady().then(async () => {
  const w = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    useContentSize: true,
    webPreferences: { offscreen: false },
  });
  await w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(HTML));
  await new Promise((r) => setTimeout(r, 500));
  const img = await w.webContents.capturePage();
  const out = path.join(__dirname, "icon.png");
  fs.writeFileSync(out, img.toPNG());
  // eslint-disable-next-line no-console
  console.log("wrote", out, img.getSize());
  app.quit();
});
