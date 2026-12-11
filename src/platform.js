'use strict';
// Everything that differs between Windows and macOS: where data lives, opening
// files/folders/windows, the folder picker, unzipping and killing processes.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

function launch(cmd, args, extra) {
  try {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, ...extra });
    p.on('error', () => {});
    p.unref();
    return p;
  } catch { return null; }
}

// Folder for state.json and settings.
function dataRoot() {
  if (isWin) return process.env.APPDATA || os.homedir();
  if (isMac) return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

// Find an installed macOS app bundle by name.
function macApp(name) {
  for (const dir of ['/Applications', path.join(os.homedir(), 'Applications')]) {
    if (fs.existsSync(path.join(dir, name + '.app'))) return name;
  }
  return null;
}
const MAC_BROWSERS = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'];

// Open the app UI as its own window (Chromium "app mode"), or in the default browser.
function openAppWindow(url) {
  if (isWin) {
    const edge = launch('cmd.exe', ['/c', 'start', '', 'msedge', `--app=${url}`, '--window-size=1100,680']);
    if (edge) edge.on('exit', (code) => { if (code) launch('cmd.exe', ['/c', 'start', '', url]); });
    return;
  }
  if (isMac) {
    const app = MAC_BROWSERS.map(macApp).find(Boolean);
    if (app) launch('open', ['-na', app, '--args', `--app=${url}`, '--window-size=1100,680']);
    else launch('open', [url]);
    return;
  }
  launch('xdg-open', [url]);
}

// Open a file with its default program.
function openFile(file) {
  if (isWin) launch('explorer.exe', [file]);
  else launch(isMac ? 'open' : 'xdg-open', [file]);
}

// Installed Chrome (then Edge) on Windows, so pages open as a new tab there.
function winBrowser() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  for (const rel of [['Google', 'Chrome', 'Application', 'chrome.exe'], ['Microsoft', 'Edge', 'Application', 'msedge.exe']]) {
    for (const r of roots) { const p = path.join(r, ...rel); if (fs.existsSync(p)) return p; }
  }
  return null;
}

// Open a web page as a new tab in Chrome (Edge if Chrome isn't installed, else the default browser).
function openUrl(url) {
  if (isWin) {
    const b = winBrowser();
    if (b) launch(b, [url]); else launch('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
    return;
  }
  if (isMac) {
    const app = ['Google Chrome', 'Microsoft Edge'].map(macApp).find(Boolean);
    launch('open', app ? ['-a', app, url] : [url]);
    return;
  }
  launch('xdg-open', [url]);
}

// Open a folder in Explorer / Finder.
function openFolder(dir) {
  if (isWin) launch('explorer.exe', [`"${path.resolve(dir)}"`], { windowsVerbatimArguments: true, windowsHide: false });
  else launch(isMac ? 'open' : 'xdg-open', [dir]);
}

// Show a file selected in its folder.
function revealFile(file) {
  // Explorer only understands /select,"C:\path with spaces" (quotes around the path, not the whole argument),
  // so pass the command line as-is instead of letting Node quote it.
  if (isWin) launch('explorer.exe', [`/select,"${path.resolve(file)}"`], { windowsVerbatimArguments: true, windowsHide: false });
  else if (isMac) launch('open', ['-R', file]);
  else launch('xdg-open', [path.dirname(file)]);
}

// Open the browser's extensions page so the user can "Load unpacked".
function openExtensionsPage(browser) {
  const chrome = browser === 'chrome';
  if (isWin) {
    launch('cmd.exe', ['/c', 'start', '', ...(chrome ? ['chrome', 'chrome://extensions'] : ['msedge', 'edge://extensions'])]);
    return;
  }
  if (isMac) {
    const app = macApp(chrome ? 'Google Chrome' : 'Microsoft Edge');
    if (app) launch('open', ['-na', app, '--args', chrome ? 'chrome://extensions' : 'edge://extensions']);
    return;
  }
  launch(chrome ? 'google-chrome' : 'microsoft-edge', [chrome ? 'chrome://extensions' : 'edge://extensions']);
}

const PICK_PROMPT = 'เลือกโฟลเดอร์เก็บไฟล์ดาวน์โหลด';

// Native "choose folder" dialog. Resolves '' when cancelled.
function pickFolder(initial) {
  return new Promise((resolve) => {
    const done = (err, out) => resolve(err ? '' : String(out).trim());
    if (isWin) {
      const script = `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = '${PICK_PROMPT}'; $f.SelectedPath = $env:TDL_INITIAL; $f.ShowNewFolderButton = $true; $w = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; if ($f.ShowDialog($w) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; Write-Output $f.SelectedPath }`;
      execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { env: { ...process.env, TDL_INITIAL: initial || '' }, windowsHide: true, encoding: 'utf8' }, done);
      return;
    }
    if (isMac) {
      const script = [
        'on run argv',
        '  activate',
        '  try',
        '    set d to (POSIX file (item 1 of argv)) as alias',
        `    return POSIX path of (choose folder with prompt "${PICK_PROMPT}" default location d)`,
        '  on error number n',
        '    if n is -128 then return ""',
        `    return POSIX path of (choose folder with prompt "${PICK_PROMPT}")`,
        '  end try',
        'end run',
      ];
      const args = [];
      for (const l of script) args.push('-e', l);
      execFile('osascript', [...args, initial || os.homedir()], { encoding: 'utf8' }, (err, out) => {
        const p = err ? '' : String(out).trim();
        resolve(p.length > 1 ? p.replace(/\/+$/, '') : p);
      });
      return;
    }
    execFile('zenity', ['--file-selection', '--directory', `--title=${PICK_PROMPT}`, `--filename=${(initial || os.homedir()) + '/'}`], { encoding: 'utf8' }, done);
  });
}

// Extract a .zip into dest.
function unzip(zip, dest) {
  return new Promise((resolve, reject) => {
    const cb = (err, out, errOut) => (err ? reject(new Error('แตกไฟล์อัปเดตไม่สำเร็จ: ' + (errOut || err.message))) : resolve());
    if (isWin) {
      execFile('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:SF_ZIP -DestinationPath $env:SF_DEST -Force'],
        { windowsHide: true, env: { ...process.env, SF_ZIP: zip, SF_DEST: dest }, timeout: 120000 }, cb);
    } else {
      fs.mkdirSync(dest, { recursive: true });
      execFile('unzip', ['-q', '-o', zip, '-d', dest], { timeout: 120000 }, cb);
    }
  });
}

// Spawn options for a child we may need to kill together with its own children.
const treeSpawnOptions = { windowsHide: true, detached: !isWin };

// Kill a process and everything it started (yt-dlp may run ffmpeg).
function killTree(pid) {
  if (!pid) return;
  if (isWin) { launch('taskkill', ['/pid', String(pid), '/T', '/F']); return; }
  try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch {} }
}

module.exports = { isWin, isMac, dataRoot, openAppWindow, openFile, openUrl, openFolder, revealFile, openExtensionsPage, pickFolder, unzip, treeSpawnOptions, killTree };
