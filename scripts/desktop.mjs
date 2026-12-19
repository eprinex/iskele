import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist', 'index.html');
const logDir = path.join(os.homedir(), '.iskele');
const logFile = path.join(logDir, 'desktop.log');
const appUrl = `http://127.0.0.1:4317/?desktop=${Date.now()}`;

function note(message) {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
  } catch {
    /* kayıt tutulamasa da pencere açılmaya çalışılır */
  }
}

function edgePath() {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  return candidates.find((file) => fs.existsSync(file)) || '';
}

function openWindow(url) {
  const edge = edgePath();
  if (edge) {
    const profile = path.join(logDir, 'app-profile');
    fs.mkdirSync(profile, { recursive: true });
    spawn(edge, [
      `--app=${url}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
    ], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    return;
  }
  spawn('cmd.exe', ['/d', '/s', '/c', 'start', '""', url], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

async function probe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(800) });
    const type = response.headers.get('content-type') || '';
    const text = await response.text();
    return { ok: response.ok, type, text };
  } catch {
    return { ok: false, type: '', text: '' };
  }
}

function tell(message) {
  note(message);
  spawn('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show(${JSON.stringify(message)}, 'İskele')`,
  ], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

if (!fs.existsSync(dist)) {
  tell('İskele arayüzü derli değil. Proje klasöründe npm run build çalıştır.');
  process.exit(1);
}

const current = await probe(appUrl);
if (current.ok && current.type.includes('text/html')) {
  openWindow(appUrl);
} else if (current.ok && current.text.includes('"ui"')) {
  openWindow('http://127.0.0.1:5173/');
} else if (current.ok) {
  openWindow(appUrl);
} else {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ISKELE_UI: path.join(root, 'dist') },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  let up = false;
  for (let i = 0; i < 40; i += 1) {
    const again = await probe(appUrl);
    if (again.ok) {
      up = true;
      break;
    }
    await wait(150);
  }
  if (!up) {
    tell('İskele açılamadı. Ayrıntı ~/.iskele/desktop.log dosyasında.');
    process.exit(1);
  }
  openWindow(appUrl);
}
