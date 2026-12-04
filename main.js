'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const APP_VERSION = require('./package.json').version;
const path = require('path');
const ssh = require('./lib/ssh');
const checks = require('./lib/checks');
const transfer = require('./lib/transfer');

app.setName('NAS Transfer');
let win = null, lastPlan = null, lastRun = null, lastDest = null, busyNow = false, forceQuit = false;
function createWindow() {
  win = new BrowserWindow({
    width: 1020, height: 760, minWidth: 760, minHeight: 600, backgroundColor: '#ffffff',
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.on('close', (e) => {
    if (!busyNow || forceQuit) return;
    const c = dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Keep copying', 'Quit and stop'], defaultId: 0, cancelId: 0,
      message: 'A transfer is still running.', detail: 'If you quit now it stops. Files already copied stay on the NAS, and a half-copied file resumes next time.' });
    if (c === 0) e.preventDefault();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (process.env.NASTX_SHOT) { // developer check: save a screenshot of each page, then quit
    win.webContents.on('did-finish-load', async () => {
      const fs = require('fs');
      for (const pg of ['welcome', 'provider', 'connect', 'signin', 'setup']) {
        await win.webContents.executeJavaScript(`go(${JSON.stringify(pg)})`);
        await new Promise(r => setTimeout(r, 500));
        fs.writeFileSync(path.join(process.env.NASTX_SHOT, pg + '.png'), (await win.webContents.capturePage()).toPNG());
      }
      app.quit();
    });
  }
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
}
app.whenReady().then(() => {
  // The window may only load files that ship inside the app. Any network request from the page is refused,
  // so nothing the page knows (addresses, IDs, user names) can be sent anywhere by it.
  require('electron').session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|devtools|data|blob):/.test(d.url) }));
  if (process.platform === 'darwin' && app.dock) { try { app.dock.setIcon(path.join(__dirname, 'build', 'icon.png')); } catch (e) {} }
  createWindow();
});
app.on('window-all-closed', () => { ssh.disconnect(); app.quit(); });
app.on('before-quit', () => ssh.disconnect());
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { forceQuit = true; app.quit(); });
// Only our own window may call these handlers.
const trusted = (e) => e.senderFrame && e.senderFrame.url.startsWith('file://') && e.senderFrame.url.includes('/renderer/index.html');
const guard = (fn) => (e, ...a) => trusted(e) ? fn(e, ...a) : { ok: false, error: 'Blocked.' };

ipcMain.handle('app:version', () => APP_VERSION);
ipcMain.handle('qc:check', guard((_e, id) => checks.quickConnect(String(id).trim())));
ipcMain.handle('step:check', guard((_e, i, ip) => checks.step(i, String(ip).trim())));
ipcMain.handle('ssh:connect', guard((_e, a) => ssh.connect({ host: String(a.host).trim(), user: String(a.user).trim(), password: String(a.password), trustPrints: Array.isArray(a.trustPrints) ? a.trustPrints.map(String) : null })));
ipcMain.handle('nas:list', guard((_e, p) => ssh.listDirs(p)));
ipcMain.handle('pick:files', guard(async () => (await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })).filePaths));
ipcMain.handle('pick:folder', guard(async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory', 'multiSelections'] })).filePaths));
ipcMain.handle('transfer:plan', guard(async (_e, a) => {
  busyNow = true; lastRun = null;
  let r; try { r = await transfer.plan(a); } finally { busyNow = false; }
  lastPlan = r.ok ? r : null; lastDest = r.ok ? a.destDir : null;
  return r;
}));
ipcMain.handle('transfer:run', guard(async (_e, a) => {
  if (!lastPlan) return { ok: false, error: 'No plan.' };
  busyNow = true;
  try {
    const r = await transfer.run({ plan: lastPlan, decisions: a.decisions, destDir: a.destDir, opts: a.opts }, (type, data) => win && win.webContents.send('transfer:event', type, data));
    lastRun = { files: r.copiedFiles, destDir: a.destDir };
    const { copiedFiles, ...rest } = r;
    return { ok: true, ...rest };
  } finally { busyNow = false; }
}));
// Check the result. After a copy it checks what was copied; "check only" checks every file of the last plan against the NAS.
ipcMain.handle('transfer:verify', guard(async (_e, a) => {
  let files, destDir;
  if (a && a.fromPlan) { if (!lastPlan) return { ran: false, error: 'Nothing to check.' }; files = lastPlan.items; destDir = lastDest; }
  else { if (!lastRun) return { ran: false, error: 'Nothing to check.' }; files = lastRun.files; destDir = lastRun.destDir; }
  busyNow = true;
  try { return { ran: true, ...(await transfer.verify({ files, destDir, deep: !!(a && a.deep), cleanup: !(a && a.fromPlan) }, (t, d) => win && win.webContents.send('transfer:event', t, d))) }; }
  finally { busyNow = false; }
}));
ipcMain.handle('transfer:stop', guard(() => { transfer.stop(); }));
