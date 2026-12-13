import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';
import { resolveCommands } from './commands.mjs';
import { listTools, openInstalledTool } from './tools.mjs';

const require = createRequire(import.meta.url);
const PORT = Number(process.env.ISKELE_PORT) || 4317;
const uiRoot = process.env.ISKELE_UI ? path.resolve(process.env.ISKELE_UI) : '';
const dataDir = path.join(os.homedir(), '.iskele');
const storePath = path.join(dataDir, 'projects.json');
const SKIP = new Set([
  'node_modules', '.git', '.dart_tool', '.gradle', 'Pods', '.idea',
  'coverage', '.next', '.nuxt', 'DerivedData', '.fvm', 'dist', 'build',
  'target', 'out', 'ephemeral', '.symlinks', '.plugin_symlinks',
]);

let pty = null;
let ptyError = null;
try {
  pty = require('node-pty');
} catch (err) {
  ptyError = err.message;
}

let projects = loadProjects();
const sessions = new Map();
const sockets = new Set();

function loadProjects() {
  try {
    const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    if (Array.isArray(raw.projects)) {
      return raw.projects.filter((p) => p && typeof p.id === 'string' && typeof p.path === 'string');
    }
  } catch {
    /* ilk açılış */
  }
  return [];
}

function saveProjects() {
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${storePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ projects }, null, 2));
  fs.renameSync(tmp, storePath);
}

function inside(root, target) {
  let base;
  let candidate;
  try {
    base = fs.realpathSync(path.resolve(root));
    candidate = fs.realpathSync(path.resolve(target));
  } catch {
    return false;
  }
  const rel = path.relative(base, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function existsDir(folder) {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

function kindOf(folder) {
  if (!existsDir(folder)) return 'klasör';
  const has = (name) => fs.existsSync(path.join(folder, name));
  if (has('pubspec.yaml')) return 'flutter';
  if (has('capacitor.config.ts') || has('capacitor.config.json') || has('capacitor.config.js')) return 'capacitor';
  if (has('package.json')) return 'node';
  return 'klasör';
}

function publicProject(project) {
  return {
    id: project.id,
    name: project.name,
    path: project.path,
    kind: kindOf(project.path),
    missing: !existsDir(project.path),
  };
}

function fileUriToPath(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('file:///')) return null;
  let folder = decodeURIComponent(uri.slice('file:///'.length));
  if (/^[A-Za-z]:/.test(folder.slice(0, 2)) === false && /^[A-Za-z]%3A/i.test(uri.slice(8, 12))) {
    folder = decodeURIComponent(uri.slice(8));
  }
  if (folder.startsWith('/') && /^[A-Za-z]:/.test(folder.slice(1, 3))) folder = folder.slice(1);
  return path.normalize(folder.replace(/\//g, path.sep));
}

function cursorFolders() {
  const root = path.join(process.env.APPDATA || '', 'Cursor', 'User', 'workspaceStorage');
  if (!existsDir(root)) return [];
  const found = new Map();
  let dirs = [];
  try {
    dirs = fs.readdirSync(root);
  } catch {
    return [];
  }
  for (const dir of dirs) {
    const file = path.join(root, dir, 'workspace.json');
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    let json;
    try {
      json = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const folder = fileUriToPath(json.folder);
    if (!folder || !existsDir(folder)) continue;
    const key = folder.toLowerCase();
    const prev = found.get(key);
    if (!prev || prev.seen < stat.mtimeMs) {
      found.set(key, { path: folder, name: path.basename(folder), seen: stat.mtimeMs });
    }
  }
  return [...found.values()]
    .sort((a, b) => b.seen - a.seen)
    .slice(0, 8)
    .map(({ path: folder, name }) => ({ path: folder, name }));
}

function addProject(folder) {
  const resolved = path.resolve(String(folder || '').trim());
  if (!resolved || resolved.includes('"')) {
    const error = new Error('Geçerli bir klasör yolu yaz');
    error.status = 400;
    throw error;
  }
  if (!existsDir(resolved)) {
    const error = new Error('Bu yol bir klasör değil');
    error.status = 400;
    throw error;
  }
  const canonical = fs.realpathSync(resolved);
  const existing = projects.find((p) => {
    try {
      return fs.realpathSync(p.path).toLowerCase() === canonical.toLowerCase();
    } catch {
      return p.path.toLowerCase() === canonical.toLowerCase();
    }
  });
  if (existing) return { project: publicProject(existing), existed: true };
  const project = {
    id: randomUUID(),
    name: path.basename(canonical) || canonical,
    path: canonical,
    addedAt: Date.now(),
  };
  projects.push(project);
  saveProjects();
  return { project: publicProject(project), existed: false };
}

function removeProject(id) {
  const project = projects.find((p) => p.id === id);
  if (!project) return;
  for (const session of [...sessions.values()]) {
    if (session.projectId === id) discardSession(session.id);
  }
  projects = projects.filter((p) => p.id !== id);
  saveProjects();
}

function listDir(folder) {
  const owner = projects.find((p) => inside(p.path, folder));
  if (!owner) {
    const error = new Error('Klasör ekli bir projenin içinde değil');
    error.status = 400;
    throw error;
  }
  let listed;
  try {
    listed = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    const error = new Error('Klasör okunamadı');
    error.status = 400;
    throw error;
  }
  return listed
    .filter((entry) => entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.'))
    .map((entry) => ({
      name: entry.name,
      path: path.join(folder, entry.name),
      kind: 'dir',
    }))
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, 'tr');
    });
}

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('İstek çok büyük'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON okunamadı'));
      }
    });
    req.on('error', reject);
  });
}

function decodePowerShell(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString('utf16le');
  const utf8 = buffer.toString('utf8');
  if (utf8.includes('\u0000')) return buffer.toString('utf16le');
  return utf8;
}

function pickFolder() {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Proje klasörünü seç'
$dialog.UseDescriptionForTitle = $true
$dialog.ShowNewFolderButton = $false
$result = $dialog.ShowDialog($owner)
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.Write($dialog.SelectedPath)
}
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', encoded], {
      windowsHide: false,
    });
    const chunks = [];
    const errs = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Klasör seçimi zaman aşımına uğradı'));
    }, 180000);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => errs.push(chunk));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const text = decodePowerShell(Buffer.concat(chunks)).replace(/\u0000/g, '').trim();
      if (text) return resolve(text);
      if (code && errs.length) {
        reject(new Error(decodePowerShell(Buffer.concat(errs)).trim() || 'Klasör seçilemedi'));
        return;
      }
      resolve(null);
    });
  });
}

function shellEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value;
  }
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  return env;
}

function dims(cols, rows) {
  const c = Number(cols);
  const r = Number(rows);
  return {
    cols: Number.isFinite(c) ? Math.max(20, Math.min(400, Math.floor(c))) : 110,
    rows: Number.isFinite(r) ? Math.max(5, Math.min(160, Math.floor(r))) : 30,
  };
}

function broadcast(msg) {
  let raw;
  try {
    raw = JSON.stringify(msg);
  } catch (err) {
    console.error(err);
    return;
  }
  for (const socket of sockets) {
    if (socket.readyState === 1) socket.send(raw);
  }
}

function send(socket, msg) {
  if (socket.readyState === 1) socket.send(JSON.stringify(msg));
}

function sessionMeta(session) {
  return {
    id: session.id,
    projectId: session.projectId,
    cwd: session.cwd,
    mode: session.mode,
    command: session.command,
    title: session.title,
    lastCommand: session.lastCommand,
    running: session.running,
    exitCode: session.exitCode,
    killedByUser: session.killedByUser,
    createdAt: session.createdAt,
  };
}

function pushData(session, data) {
  session.buffer += data;
  if (session.buffer.length > 300000) {
    const drop = session.buffer.length - 250000;
    session.buffer = session.buffer.slice(drop);
    session.base += drop;
  }
  broadcast({
    type: 'data',
    id: session.id,
    data,
    cursor: session.base + session.buffer.length,
  });
}

function killTree(proc) {
  if (process.platform === 'win32' && proc.pid) {
    spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  try {
    proc.kill();
  } catch {
    /* süreç çoktan kapanmış olabilir */
  }
}

function discardSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  session.discarded = true;
  session.killedByUser = true;
  session.running = false;
  try {
    killTree(session.proc);
  } catch {
    /* kapanış hatası oturumu listede tutmaz */
  }
  sessions.delete(id);
  broadcast({ type: 'gone', id });
}

function stopSession(id) {
  const session = sessions.get(id);
  if (!session || !session.running) return;
  session.killedByUser = true;
  killTree(session.proc);
}

function trackLine(session, data) {
  if (session.mode !== 'shell') return;
  const state = session.line;
  for (let i = 0; i < data.length; i += 1) {
    const ch = data[i];
    if (state.mode === 'esc') {
      state.mode = ch === '[' ? 'csi' : 'normal';
      continue;
    }
    if (state.mode === 'csi') {
      if (ch >= '@' && ch <= '~') state.mode = 'normal';
      continue;
    }
    if (ch === '\u001b') {
      state.mode = 'esc';
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      const command = state.buffer.trim();
      state.buffer = '';
      if (command) {
        session.lastCommand = command;
        broadcast({ type: 'meta', id: session.id, lastCommand: command });
      }
      continue;
    }
    if (ch === '\u007f' || ch === '\b') {
      state.buffer = state.buffer.slice(0, -1);
      continue;
    }
    if (ch === '\u0003') {
      state.buffer = '';
      continue;
    }
    if (ch >= ' ') state.buffer += ch;
  }
}

function createSession(socket, msg) {
  if (!pty) {
    send(socket, { type: 'toast', message: `Terminal açılamadı: ${ptyError || 'node-pty yok'}` });
    return;
  }
  if ([...sessions.values()].filter((s) => s.running).length >= 16) {
    send(socket, { type: 'toast', message: 'Açık oturum sınırı 16. Birini durdurup kapat.' });
    return;
  }
  const project = projects.find((p) => p.id === msg.projectId);
  if (!project) {
    send(socket, { type: 'toast', message: 'Önce projeyi ekle' });
    return;
  }
  const cwd = path.resolve(String(msg.cwd || project.path));
  if (!existsDir(cwd) || !inside(project.path, cwd)) {
    send(socket, { type: 'toast', message: 'Terminal yalnız bu projenin klasöründe açılır' });
    return;
  }
  const command = typeof msg.command === 'string' ? msg.command.trim() : '';
  if (command && !/^[\w.\-@/\\:,= ]+$/.test(command)) {
    send(socket, { type: 'toast', message: 'Bu komut düğmesi çalıştırılamadı' });
    return;
  }
  const hold = msg.hold === true && Boolean(command);
  if (hold) {
    const allowed = new Set(listTools().filter((tool) => tool.mode === 'terminal' && tool.command).map((tool) => tool.command));
    if (!allowed.has(command)) {
      send(socket, { type: 'toast', message: 'Bu ajan bu bilgisayarda yok' });
      return;
    }
  }
  const mode = hold ? 'agent' : (command ? 'command' : 'shell');
  const size = dims(msg.cols, msg.rows);
  const args = ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass'];
  const shown = command.replace(/'/g, "''");
  if (mode === 'command') {
    args.push('-Command', `Write-Host ('› ' + '${shown}') -ForegroundColor DarkYellow; & { ${command} }; if (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }`);
  } else if (mode === 'agent') {
    args.push('-NoExit', '-Command', `Write-Host ('› ' + '${shown}') -ForegroundColor DarkYellow; ${command}`);
  } else {
    args.push('-NoExit');
  }
  let proc;
  try {
    proc = pty.spawn('powershell.exe', args, {
      name: 'xterm-256color',
      cols: size.cols,
      rows: size.rows,
      cwd,
      env: shellEnv(),
      useConpty: true,
    });
  } catch (err) {
    send(socket, { type: 'toast', message: `Terminal açılamadı: ${err.message}` });
    return;
  }
  const session = {
    id: randomUUID(),
    projectId: project.id,
    cwd,
    mode,
    command: command || null,
    title: command || path.basename(cwd) || cwd,
    lastCommand: command || '',
    running: true,
    exitCode: null,
    killedByUser: false,
    discarded: false,
    createdAt: Date.now(),
    buffer: '',
    base: 0,
    proc,
    line: { mode: 'normal', buffer: '' },
  };
  sessions.set(session.id, session);
  proc.onData((data) => {
    if (session.discarded) return;
    pushData(session, data);
  });
  proc.onExit(({ exitCode }) => {
    if (session.discarded) return;
    session.running = false;
    session.exitCode = typeof exitCode === 'number' ? exitCode : null;
    pushData(session, `\r\n\x1b[90m[oturum kapandı · kod ${session.exitCode ?? '?'}]\x1b[0m\r\n`);
    broadcast({
      type: 'meta',
      id: session.id,
      running: false,
      exitCode: session.exitCode,
      killedByUser: session.killedByUser,
    });
  });
  broadcast({ type: 'session', session: sessionMeta(session) });
}

function onClientMessage(socket, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'create') createSession(socket, msg);
  if (msg.type === 'input') {
    const session = sessions.get(msg.id);
    if (!session || !session.running || typeof msg.data !== 'string') return;
    session.proc.write(msg.data);
    trackLine(session, msg.data);
  }
  if (msg.type === 'resize') {
    const session = sessions.get(msg.id);
    if (!session || !session.running) return;
    const size = dims(msg.cols, msg.rows);
    try {
      session.proc.resize(size.cols, size.rows);
    } catch {
      /* kapanan oturum */
    }
  }
  if (msg.type === 'kill') stopSession(msg.id);
  if (msg.type === 'close') discardSession(msg.id);
}

async function handle(req, res) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJson(res, 200, { ok: true, pty: Boolean(pty), ptyError });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/projects') {
    sendJson(res, 200, { projects: projects.map(publicProject) });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/cursor-folders') {
    sendJson(res, 200, { folders: cursorFolders() });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/projects') {
    const body = await readBody(req);
    const result = addProject(body.path);
    sendJson(res, 200, { ...result, projects: projects.map(publicProject) });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/pick-folder') {
    const picked = await pickFolder();
    if (!picked) {
      sendJson(res, 200, { path: null, projects: projects.map(publicProject) });
      return;
    }
    const result = addProject(picked);
    sendJson(res, 200, { ...result, path: result.project.path, projects: projects.map(publicProject) });
    return;
  }
  const projectRoute = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (req.method === 'DELETE' && projectRoute) {
    removeProject(decodeURIComponent(projectRoute[1]));
    sendJson(res, 200, { projects: projects.map(publicProject) });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/commands') {
    const folder = url.searchParams.get('path') || '';
    const owner = projects.find((project) => inside(project.path, folder));
    if (!owner) {
      sendJson(res, 400, { message: 'Klasör ekli bir projenin içinde değil' });
      return;
    }
    sendJson(res, 200, resolveCommands(owner.path, folder));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/tree') {
    const folder = url.searchParams.get('path') || '';
    sendJson(res, 200, { entries: listDir(folder) });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/tools') {
    sendJson(res, 200, { tools: listTools(url.searchParams.get('fresh') === '1') });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/open-tool') {
    const body = await readBody(req);
    const folder = path.resolve(String(body.path || ''));
    const owner = projects.find((project) => inside(project.path, folder));
    if (!owner || !existsDir(folder)) {
      sendJson(res, 400, { message: 'Klasör ekli bir projenin içinde değil' });
      return;
    }
    sendJson(res, 200, openInstalledTool(String(body.id || ''), folder));
    return;
  }
  if (serveUi(req, res, url)) return;
  if (req.method === 'GET' && url.pathname === '/') {
    sendJson(res, 200, { name: 'İskele', ui: 'http://127.0.0.1:5173' });
    return;
  }
  sendJson(res, 404, { message: 'Yok' });
}

const UI_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function serveUi(req, res, url) {
  if (!uiRoot || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) return false;
  let rel = 'index.html';
  try {
    const raw = decodeURIComponent(url.pathname);
    if (raw !== '/') rel = raw.replace(/^[/\\]+/, '');
  } catch {
    return false;
  }
  if (!rel || rel.includes('\0')) return false;
  const root = path.resolve(uiRoot);
  let target = path.resolve(root, rel);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return false;
  try {
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) target = path.join(root, 'index.html');
  } catch {
    return false;
  }
  if (!target.startsWith(`${root}${path.sep}`) || !fs.existsSync(target)) return false;
  const body = fs.readFileSync(target);
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': UI_TYPES[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    const code = err.status || 500;
    if (!res.headersSent) sendJson(res, code, { message: err.message || 'Sunucu hatası' });
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (socket) => {
  sockets.add(socket);
  send(socket, {
    type: 'hello',
    sessions: [...sessions.values()].map((session) => ({
      ...sessionMeta(session),
      replay: session.buffer,
      cursor: session.base + session.buffer.length,
    })),
  });
  socket.on('message', (buf) => {
    try {
      onClientMessage(socket, JSON.parse(buf.toString()));
    } catch {
      /* bozuk çerçeve */
    }
  });
  socket.on('close', () => sockets.delete(socket));
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error('4317 portu dolu. Açık bir İskele varsa onu kapat.');
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`İskele API http://127.0.0.1:${PORT}`);
});

function shutdown() {
  for (const session of sessions.values()) {
    session.discarded = true;
    try {
      killTree(session.proc);
    } catch {
      /* kapanış */
    }
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
