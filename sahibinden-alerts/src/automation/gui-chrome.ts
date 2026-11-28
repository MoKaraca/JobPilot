import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { config } from '../config.js';
import { generateUserscript } from '../services/userscript.js';

const EXTENSION_DIR = '/tmp/sla-chrome-extension';
const DISPLAY = ':99';
const NOVNC_DIR = '/usr/share/novnc';

let started = false;
let shuttingDown = false;
const children = new Set<ChildProcess>();

function findChromeBinary(): string | null {
  const roots = ['/ms-playwright'];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const entries = fs
      .readdirSync(root)
      .filter((name) => name.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const entry of entries) {
      const candidates = [
        path.join(root, entry, 'chrome-linux64', 'chrome'),
        path.join(root, entry, 'chrome-linux', 'chrome'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

function writeExtensionFiles(port: number): void {
  fs.mkdirSync(EXTENSION_DIR, { recursive: true });

  const manifest = {
    manifest_version: 3,
    name: 'Sahibinden Live Alerts — TrueNAS Bridge',
    version: '1.5.0',
    description: 'Runs Sahibinden Live Alerts inside the 24/7 TrueNAS GUI Chrome browser.',
    host_permissions: [
      `http://127.0.0.1:${port}/*`,
      `http://localhost:${port}/*`,
      'https://*.sahibinden.com/*',
    ],
    background: {
      service_worker: 'background.js',
    },
    content_scripts: [
      {
        matches: ['https://www.sahibinden.com/*', 'https://banaozel.sahibinden.com/*'],
        js: ['content.js'],
        run_at: 'document_idle',
      },
    ],
  };

  const backgroundJs = `chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'SLA_API_REQUEST') return;
  (async () => {
    try {
      const res = await fetch(msg.url, {
        method: msg.method || 'GET',
        headers: msg.headers || {},
        body: msg.body,
      });
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = {};
      }
      if (res.ok) {
        sendResponse({ ok: true, status: res.status, data });
      } else {
        sendResponse({
          ok: false,
          status: res.status,
          data,
          error: (data && data.error) || 'HTTP ' + res.status,
        });
      }
    } catch (err) {
      sendResponse({
        ok: false,
        status: 0,
        error: err && err.message ? err.message : 'Network error',
      });
    }
  })();
  return true;
});
`;

  const contentJs = generateUserscript(`http://127.0.0.1:${port}`, false);

  fs.writeFileSync(path.join(EXTENSION_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(EXTENSION_DIR, 'background.js'), backgroundJs, 'utf8');
  fs.writeFileSync(path.join(EXTENSION_DIR, 'content.js'), contentJs, 'utf8');
}

function writeNovncIndexRedirect(): void {
  if (!fs.existsSync(NOVNC_DIR)) return;
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Sahibinden Live Alerts — GUI Chrome</title>
  <meta http-equiv="refresh" content="0;url=/vnc.html?autoconnect=true&resize=scale" />
  <script>location.replace('/vnc.html?autoconnect=true&resize=scale');</script>
</head>
<body style="background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;padding:24px;">
  Redirecting to GUI Chrome (<a href="/vnc.html?autoconnect=true&resize=scale" style="color:#facc15;">open now</a>)...
</body>
</html>
`;
  fs.writeFileSync(path.join(NOVNC_DIR, 'index.html'), html, 'utf8');
}

function removeIfExists(filePath: string): void {
  try {
    if (fs.lstatSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore missing file
  }
}

function cleanChromeLocks(profileDir: string): void {
  removeIfExists(path.join(profileDir, 'SingletonLock'));
  removeIfExists(path.join(profileDir, 'SingletonCookie'));
  removeIfExists(path.join(profileDir, 'SingletonSocket'));
}

function cleanX11Locks(): void {
  removeIfExists('/tmp/.X99-lock');
  removeIfExists('/tmp/.X11-unix/X99');
}

function waitForDisplaySocket(timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (fs.existsSync('/tmp/.X11-unix/X99') || Date.now() - start >= timeoutMs) {
        clearInterval(timer);
        resolve();
      }
    }, 100);
  });
}

function spawnManaged(
  label: string,
  cmd: string,
  args: string[],
  envOverrides?: Record<string, string>
): ChildProcess {
  const proc = spawn(cmd, args, {
    env: { ...process.env, ...envOverrides },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(proc);

  proc.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString().trim();
    if (text) console.log(`[gui-chrome:${label}] ${text}`);
  });

  proc.on('error', (err) => {
    console.error(`[gui-chrome:${label}] spawn error:`, err.message);
  });

  proc.on('exit', () => {
    children.delete(proc);
  });

  return proc;
}

export function startGuiChromeService(port: number): void {
  if (started) return;
  if (process.platform !== 'linux') return;
  if (process.env.ENABLE_GUI_CHROME === 'false') return;
  if (!fs.existsSync('/usr/bin/Xvfb')) {
    console.log('[gui-chrome] Xvfb not installed; skipping built-in GUI Chrome startup.');
    return;
  }

  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    console.error('[gui-chrome] Chromium binary not found under /ms-playwright.');
    return;
  }

  started = true;
  const profileDir = path.join(config.dataDir, 'gui-chrome-profile');
  fs.mkdirSync(profileDir, { recursive: true });

  writeExtensionFiles(port);
  writeNovncIndexRedirect();
  cleanX11Locks();
  cleanChromeLocks(profileDir);

  const launchChrome = () => {
    if (shuttingDown) return;
    cleanChromeLocks(profileDir);
    console.log(`[gui-chrome] Launching Chrome (${chromeBin}) on DISPLAY=${DISPLAY}`);

    const chrome = spawnManaged(
      'chrome',
      chromeBin,
      [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-search-engine-choice-screen',
        '--disable-features=ForYouFre,ChromeWhatsNewUI,Translate',
        '--disable-blink-features=AutomationControlled',
        '--window-size=1366,860',
        '--window-position=0,0',
        `--user-data-dir=${profileDir}`,
        `--disable-extensions-except=${EXTENSION_DIR}`,
        `--load-extension=${EXTENSION_DIR}`,
        'https://www.sahibinden.com/?sla_auto=1',
      ],
      { DISPLAY, LANG: 'en_US.UTF-8' }
    );

    chrome.on('exit', (code, signal) => {
      if (shuttingDown) return;
      console.warn(`[gui-chrome] Chrome exited (code=${code}, signal=${signal}); restarting in 5s...`);
      setTimeout(launchChrome, 5000);
    });
  };

  spawnManaged('xvfb', 'Xvfb', [
    DISPLAY,
    '-screen',
    '0',
    '1366x860x24',
    '-ac',
    '+extension',
    'GLX',
    '+render',
    '-noreset',
  ]);

  void waitForDisplaySocket().then(() => {
    if (shuttingDown) return;
    if (fs.existsSync('/usr/bin/fluxbox')) {
      spawnManaged('fluxbox', 'fluxbox', [], { DISPLAY });
    }
    spawnManaged(
      'x11vnc',
      'x11vnc',
      ['-display', DISPLAY, '-forever', '-shared', '-nopw', '-rfbport', '5900', '-quiet'],
      { DISPLAY }
    );
    spawnManaged('websockify', 'websockify', [`--web=${NOVNC_DIR}`, '3002', '127.0.0.1:5900']);
    setTimeout(launchChrome, 500);
  });

  const cleanup = () => {
    shuttingDown = true;
    for (const child of children) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  };

  process.once('SIGTERM', cleanup);
  process.once('SIGINT', cleanup);
}
