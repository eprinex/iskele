import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';
import { resolveCommands } from './commands.mjs';
import { listTools, openInstalledTool } from './tools.mjs';
import { commandLibrary } from './command-library.mjs';
import { templates, scaffoldProject, readProjectFile, saveProjectFile, createProjectEntry, inspectProject } from './scaffold.mjs';
import { aiStatus, configureAi, askAi, runAiAgent } from './ai.mjs';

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
const PROJECT_MARKERS = new Set([
  'package.json', 'pubspec.yaml', 'Cargo.toml', 'go.mod', 'pyproject.toml',
  'requirements.txt', 'Pipfile', 'composer.json', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'package.swift',
  'tauri.conf.json', 'capacitor.config.ts', 'capacitor.config.json', 'firebase.json',
  'Dockerfile', 'docker-compose.yml', 'compose.yaml', 'project.godot', 'Gemfile',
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
let diskProjectCache = { at: 0, projects: [] };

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

let editorFolderCache = { at: 0, folders: [] };

function editorFolders(force = false) {
  if (!force && Date.now() - editorFolderCache.at < 10000) return editorFolderCache.folders;
  const appData = process.env.APPDATA || '';
  const localAppData = process.env.LOCALAPPDATA || '';
  const roots = [
    ['Cursor', path.join(appData, 'Cursor', 'User', 'workspaceStorage')],
    ['VS Code', path.join(appData, 'Code', 'User', 'workspaceStorage')],
    ['VS Code Insiders', path.join(appData, 'Code - Insiders', 'User', 'workspaceStorage')],
    ['Windsurf', path.join(appData, 'Windsurf', 'User', 'workspaceStorage')],
    ['Kiro', path.join(appData, 'Kiro', 'User', 'workspaceStorage')],
    ['Trae', path.join(appData, 'Trae', 'User', 'workspaceStorage')],
    ['Antigravity', path.join(appData, 'Antigravity', 'User', 'workspaceStorage')],
    ['VSCodium', path.join(appData, 'VSCodium', 'User', 'workspaceStorage')],
  ];
  if (existsDir(localAppData)) {
    try {
      for (const entry of fs.readdirSync(localAppData, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(localAppData, entry.name, 'User', 'workspaceStorage');
        if (existsDir(candidate) && !roots.some((item) => item[1].toLowerCase() === candidate.toLowerCase())) roots.push([entry.name, candidate]);
      }
    } catch { /* tarama erişilemeyen bir uygulamayla sınırlı kalır */ }
  }
  if (existsDir(appData)) {
    try {
      for (const entry of fs.readdirSync(appData, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(appData, entry.name, 'User', 'workspaceStorage');
        if (existsDir(candidate) && !roots.some((item) => item[1].toLowerCase() === candidate.toLowerCase())) roots.push([entry.name, candidate]);
      }
    } catch { /* tarama erişilemeyen bir uygulamayla sınırlı kalır */ }
  }
  const found = new Map();
  for (const [editor, root] of roots) {
    if (!existsDir(root)) continue;
    let dirs = [];
    try { dirs = fs.readdirSync(root); } catch { continue; }
    for (const dir of dirs) {
      const file = path.join(root, dir, 'workspace.json');
      let stat;
      try { stat = fs.statSync(file); } catch { continue; }
      let json;
      try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      const folder = fileUriToPath(json.folder);
      if (!folder || !existsDir(folder)) continue;
      const key = folder.toLowerCase();
      const prev = found.get(key);
      if (!prev || prev.seen < stat.mtimeMs) found.set(key, { path: folder, name: path.basename(folder), seen: stat.mtimeMs, editors: new Set([...(prev?.editors || []), editor]) });
      else prev.editors.add(editor);
    }
  }
  const jetbrainsRoot = path.join(appData, 'JetBrains');
  if (existsDir(jetbrainsRoot)) {
    try {
      for (const entry of fs.readdirSync(jetbrainsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const recentFile = path.join(jetbrainsRoot, entry.name, 'options', 'recentProjects.xml');
        let source = '';
        try { source = fs.readFileSync(recentFile, 'utf8'); } catch { continue; }
        const paths = [...source.matchAll(/<option\s+value="([^"]+)"/g)]
          .map((match) => match[1].replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('$USER_HOME$', os.homedir()))
          .map((candidate) => candidate.startsWith('file:///') ? fileUriToPath(candidate) : candidate)
          .filter((candidate) => path.isAbsolute(candidate) && existsDir(candidate));
        for (const folder of paths) {
          const key = folder.toLowerCase();
          const previous = found.get(key);
          if (previous) previous.editors.add(entry.name);
          else found.set(key, { path: folder, name: path.basename(folder), seen: 0, editors: new Set([entry.name]) });
        }
      }
    } catch { /* JetBrains yapılandırmasına erişim zorunlu değildir */ }
  }
  const folders = [...found.values()]
    .sort((a, b) => b.seen - a.seen)
    .slice(0, 100)
    .map(({ path: folder, name, editors }) => ({ path: folder, name, editors: [...editors] }));
  editorFolderCache = { at: Date.now(), folders };
  return folders;
}

function scanDiskProjects() {
  if (Date.now() - diskProjectCache.at < 20000) return diskProjectCache.projects;
  const home = os.homedir();
  const oneDrive = process.env.OneDrive || path.join(home, 'OneDrive');
  const roots = [
    path.join(home, 'Projects'), path.join(home, 'source'), path.join(home, 'dev'),
    path.join(home, 'workspace'), path.join(home, 'Workspace'), path.join(home, 'Documents'),
    path.join(home, 'Desktop'), path.join(oneDrive, 'Projects'), path.join(oneDrive, 'Desktop'),
    path.join(oneDrive, 'Documents'), 'C:\\dev',
  ];
  const queue = [];
  const seenDirs = new Set();
  for (const root of roots) {
    if (!existsDir(root)) continue;
    try {
      const real = fs.realpathSync(root);
      const key = real.toLowerCase();
      if (!seenDirs.has(key)) { seenDirs.add(key); queue.push({ folder: real, depth: 0 }); }
    } catch { /* erişilemeyen kök atlanır */ }
  }
  const found = new Map();
  let queueIndex = 0;
  let visited = 0;
  while (queueIndex < queue.length && visited < 12000 && found.size < 1000) {
    const current = queue[queueIndex++];
    visited += 1;
    let entries = [];
    try { entries = fs.readdirSync(current.folder, { withFileTypes: true }); } catch { continue; }
    const isProject = entries.some((entry) => PROJECT_MARKERS.has(entry.name.toLowerCase()) || entry.name === '.git');
    if (isProject) {
      const key = current.folder.toLowerCase();
      found.set(key, { name: path.basename(current.folder), path: current.folder, kind: kindOf(current.folder) });
    }
    if (current.depth >= 6) continue;
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const child = path.join(current.folder, entry.name);
      let key;
      try { key = fs.realpathSync(child).toLowerCase(); } catch { continue; }
      if (seenDirs.has(key)) continue;
      seenDirs.add(key);
      queue.push({ folder: child, depth: current.depth + 1 });
    }
  }
  diskProjectCache = { at: Date.now(), projects: [...found.values()] };
  return diskProjectCache.projects;
}

function addProject(folder, persist = true) {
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
  if (persist) saveProjects();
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
    .filter((entry) => (entry.isDirectory() || entry.isFile()) && !SKIP.has(entry.name) && !entry.name.startsWith('.'))
    .map((entry) => ({
      name: entry.name,
      path: path.join(folder, entry.name),
      kind: entry.isDirectory() ? 'dir' : 'file',
    }))
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, 'tr');
    });
}

function agentTarget(root, relative) {
  const raw = String(relative || '');
  if (!raw || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw)) throw new Error('Ajan araçları proje içi göreli yollar ister.');
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (parts.some((part) => {
    const name = part.toLowerCase();
    return part === '.' || part === '..' || SKIP.has(name) || name === '.git'
      || (name.startsWith('.env') && !['.env.example', '.env.sample'].includes(name))
      || ['id_rsa', 'id_ed25519', 'credentials.json'].includes(name)
      || name.startsWith('secret.') || name.endsWith('.pem') || name.endsWith('.key');
  })) throw new Error('Gizli bilgi veya korunan dosyalar ajan araçlarıyla okunamaz.');
  const absolute = path.resolve(root, ...parts);
  const relativePath = path.relative(path.resolve(root), absolute);
  if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) throw new Error('Proje kök dizini düzenlenemez.');
  let cursor = absolute;
  while (!fs.existsSync(cursor)) cursor = path.dirname(cursor);
  if (!inside(root, cursor)) throw new Error('Sembolik bağlantı proje klasörünün dışına çıkıyor.');
  if (fs.existsSync(absolute) && fs.lstatSync(absolute).isSymbolicLink()) throw new Error('Sembolik bağlantıya erişim kapalı.');
  return absolute;
}

function agentFileTree(root, start = root) {
  const base = fs.realpathSync(root);
  const directory = start === root ? base : agentTarget(base, path.relative(base, start));
  if (!fs.statSync(directory).isDirectory()) throw new Error('Dosya listesi için klasör seçilmeli.');
  const output = [];
  const walk = (folder, depth = 0) => {
    if (depth > 8 || output.length >= 500) return;
    let entries;
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (output.length >= 500) break;
      if (entry.name.startsWith('.') || SKIP.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile()) output.push(path.relative(base, full).replaceAll('\\', '/'));
    }
  };
  walk(directory);
  return output;
}

function aiAgentTools(project) {
  const root = fs.realpathSync(project.path);
  const getFile = (relative) => readProjectFile(root, agentTarget(root, relative));
  return {
    list_project_files: ({ path: folder = '' }) => {
      const directory = folder ? agentTarget(root, folder) : root;
      return agentFileTree(root, directory).slice(0, 500);
    },
    search_project: ({ query }) => {
      const needle = String(query || '').toLocaleLowerCase('tr');
      if (!needle || needle.length > 160) throw new Error('Arama metni 1–160 karakter olmalı.');
      const found = [];
      for (const relative of agentFileTree(root).slice(0, 200)) {
        try {
          const file = getFile(relative);
          if (Buffer.byteLength(file.content, 'utf8') > 260_000) continue;
          file.content.split(/\r?\n/).forEach((line, index) => {
            if (found.length < 40 && line.toLocaleLowerCase('tr').includes(needle)) found.push({ path: relative, line: index + 1, text: line.slice(0, 300) });
          });
        } catch { /* binary or protected file */ }
        if (found.length >= 40) break;
      }
      return found;
    },
    read_project_file: ({ path: relative }) => {
      const file = getFile(relative);
      if (file.content.length > 30_000) return { path: relative, truncated: true, content: file.content.slice(0, 30_000) };
      return { path: relative, content: file.content };
    },
    write_project_file: ({ path: relative, content }) => {
      const target = agentTarget(root, relative);
      const body = String(content ?? '');
      if (Buffer.byteLength(body, 'utf8') > 2_000_000) throw new Error('Dosya 2 MB sınırını aşıyor.');
      const parent = path.dirname(target);
      fs.mkdirSync(parent, { recursive: true });
      if (!inside(root, parent)) throw new Error('Proje dışına yazma engellendi.');
      if (fs.existsSync(target)) return saveProjectFile(root, target, body);
      const entry = createProjectEntry(root, parent, path.basename(target), 'file');
      return saveProjectFile(root, entry.path, body);
    },
    create_project_directory: ({ path: relative }) => {
      const target = agentTarget(root, relative);
      fs.mkdirSync(target, { recursive: true });
      if (!inside(root, target)) throw new Error('Proje dışına klasör oluşturma engellendi.');
      return { path: path.relative(root, target).replaceAll('\\', '/') };
    },
    delete_project_file: ({ path: relative }) => {
      const target = agentTarget(root, relative);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error('Yalnızca var olan tek bir dosya silinebilir.');
      fs.unlinkSync(target);
      return { deleted: path.relative(root, target).replaceAll('\\', '/') };
    },
    get_project_diff: () => new Promise((resolve, reject) => {
      execFile('git', ['-C', root, 'status', '--short'], { windowsHide: true, timeout: 15000, maxBuffer: 100000 }, (statusError, statusOut, statusErr) => {
        if (statusError) return reject(new Error(String(statusErr || statusError.message).trim()));
        execFile('git', ['-C', root, 'diff', '--stat'], { windowsHide: true, timeout: 15000, maxBuffer: 100000 }, (diffError, diffOut, diffErr) => {
          if (diffError) return reject(new Error(String(diffErr || diffError.message).trim()));
          resolve({ status: String(statusOut || '').trim(), diff: String(diffOut || '').trim() });
        });
      });
    }),
    inspect_project: () => inspectProject(root),
    run_project_check: ({ check }) => runAgentProjectCheck(root, check),
  };
}

function runAgentProjectCheck(root, check) {
  const manifestPath = path.join(root, 'package.json');
  let scripts = {};
  if (fs.existsSync(manifestPath)) {
    try { scripts = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).scripts || {}; } catch { throw new Error('package.json okunamadı.'); }
  }
  let executable;
  let args;
  if (check === 'test' && fs.existsSync(path.join(root, 'pubspec.yaml'))) { executable = 'flutter'; args = ['test']; }
  else if (check === 'lint' && fs.existsSync(path.join(root, 'pubspec.yaml'))) { executable = 'flutter'; args = ['analyze']; }
  else if (check === 'test' && fs.existsSync(path.join(root, 'Cargo.toml'))) { executable = 'cargo'; args = ['test']; }
  else if (check === 'test' && fs.existsSync(path.join(root, 'go.mod'))) { executable = 'go'; args = ['test', './...']; }
  else if (scripts[check]) { executable = process.platform === 'win32' ? 'npm.cmd' : 'npm'; args = ['run', check]; }
  else throw new Error(`Bu projede “${check}” için tanımlı kontrol komutu bulunamadı.`);
  return new Promise((resolve) => {
    execFile(executable, args, { cwd: root, windowsHide: true, timeout: 180_000, maxBuffer: 1_500_000, shell: process.platform === 'win32' }, (error, stdout, stderr) => {
      resolve({ command: `${executable} ${args.join(' ')}`, exitCode: error ? (error.code || error.status || 1) : 0, stdout: String(stdout || '').slice(-30000), stderr: String(stderr || '').slice(-15000), timedOut: error?.killed || false });
    });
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

function runGit(folder, args) {
  return new Promise((resolve, reject) => {
    const trustedPath = path.resolve(folder).replaceAll('\\', '/');
    execFile('git', ['-c', `safe.directory=${trustedPath}`, '-C', folder, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 2_000_000,
    }, (error, stdout, stderr) => {
      if (error) {
        error.details = String(stderr || stdout || '').trim();
        reject(error);
        return;
      }
      resolve(String(stdout || '').trimEnd());
    });
  });
}

function runGh(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile('gh', args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 1_000_000,
    }, (error, stdout, stderr) => {
      if (error) {
        error.details = String(stderr || stdout || '').trim();
        reject(error);
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

async function githubAccount() {
  try {
    const raw = await runGh(['api', 'user', '--jq', '{id:.id,login:.login,name:.name}']);
    const account = JSON.parse(raw);
    if (!account.login || !Number.isFinite(Number(account.id))) return { installed: true, authenticated: false };
    return { installed: true, authenticated: true, id: Number(account.id), login: account.login, name: account.name || account.login };
  } catch (error) {
    return { installed: error.code !== 'ENOENT', authenticated: false };
  }
}

async function ensureProjectGitIdentity(root, account) {
  const name = await runGit(root, ['config', 'user.name']).catch(() => '');
  const email = await runGit(root, ['config', 'user.email']).catch(() => '');
  if (!name) await runGit(root, ['config', '--local', 'user.name', account.name || account.login]);
  if (!email) await runGit(root, ['config', '--local', 'user.email', `${account.id}+${account.login}@users.noreply.github.com`]);
}

function cleanRepositoryName(value) {
  const name = String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  if (!name || name === '.' || name === '..') {
    const error = new Error('GitHub deposu için bir ad yaz.');
    error.status = 400;
    throw error;
  }
  return name;
}

async function githubStatus(project) {
  const account = await githubAccount();
  let repoNameSuggestion = project?.name ? cleanRepositoryName(project.name) : '';
  let repoNameCollision = false;
  if (account.authenticated && repoNameSuggestion) {
    const checkName = async (name) => {
      try { await runGh(['api', `repos/${account.login}/${name}`, '--jq', '.full_name']); return true; }
      catch { return false; }
    };
    repoNameCollision = await checkName(repoNameSuggestion);
    if (repoNameCollision) {
      const base = `${repoNameSuggestion.slice(0, 90)}-iskele`;
      repoNameSuggestion = base;
      let suffix = 2;
      while (suffix < 20 && await checkName(repoNameSuggestion)) {
        repoNameSuggestion = `${base.slice(0, 96)}-${suffix}`;
        suffix += 1;
      }
    }
  }
  const result = {
    installed: account.installed,
    authenticated: account.authenticated,
    login: account.login || '',
    name: account.name || '',
    repoNameSuggestion,
    repoNameCollision,
    existingRepository: repoNameCollision ? `${account.login}/${cleanRepositoryName(project.name)}` : '',
    identityConfigured: false,
    rootMatchesProject: false,
  };
  if (project && existsDir(project.path)) {
    try {
      const current = await gitStatus(project);
      result.rootMatchesProject = Boolean(current.rootMatchesProject);
      if (current.isRepo && current.rootMatchesProject) {
        const [name, email] = await Promise.all([
          runGit(current.root, ['config', 'user.name']).catch(() => ''),
          runGit(current.root, ['config', 'user.email']).catch(() => ''),
        ]);
        result.identityConfigured = Boolean(name && email);
      }
    } catch { /* Git status already has its own error display. */ }
  }
  return result;
}

async function publishProjectToGitHub(project, body = {}) {
  let current = await gitStatus(project);
  if (!current.gitInstalled) {
    const error = new Error(current.message);
    error.status = 400;
    throw error;
  }
  if (!current.isRepo) {
    await runGit(project.path, ['init', '-b', 'main']);
    current = await gitStatus(project);
  }
  if (!current.rootMatchesProject) {
    const error = new Error('Git deposu bu proje klasörünün dışında. Yanlış klasörü yayınlamamak için depo kökünü ayrıca seç.');
    error.status = 400;
    throw error;
  }
  const account = await githubAccount();
  if (!account.installed) {
    const error = new Error('GitHub CLI bulunamadı. İskele hesabını bağlamak için GitHub CLI kurulmalı.');
    error.status = 400;
    throw error;
  }
  if (!account.authenticated) {
    const error = new Error('Önce GitHub hesabını bağla, sonra tek tıkla yayınlayabilirsin.');
    error.status = 401;
    throw error;
  }

  const repositoryName = cleanRepositoryName(body.repositoryName || project.name);
  const visibility = body.visibility === 'public' ? 'public' : 'private';
  const fullName = `${account.login}/${repositoryName}`;
  let remoteInfo = null;
  try {
    remoteInfo = JSON.parse(await runGh(['api', `repos/${fullName}`, '--jq', '{full_name:.full_name,private:.private,size:.size,default_branch:.default_branch}']));
  } catch { /* Reponun yokluğu oluşturma akışına gider. */ }
  if (remoteInfo && Number(remoteInfo.size) > 0) {
    const error = new Error(`GitHub’da ${fullName} deposu zaten dosya içeriyor. İskele uzak geçmişin üzerine yazmaz; başka bir depo adı seç veya önce bu depoyu ayrı olarak eşitle.`);
    error.status = 409;
    throw error;
  }

  // Bind Git's HTTPS credential flow to the already authenticated gh account.
  await runGh(['auth', 'setup-git', '--hostname', 'github.com']);
  await ensureProjectGitIdentity(current.root, account);

  await runGit(current.root, ['add', '-A']);
  current = await gitStatus(project);
  if (current.stagedCount) {
    const message = String(body.message || '').trim().slice(0, 200) || `İlk sürüm: ${project.name}`;
    await runGit(current.root, ['commit', '-m', message]);
    current = await gitStatus(project);
  }
  if (!current.hasCommit) {
    const error = new Error('Gönderilecek dosya yok; önce projeye bir dosya ekle.');
    error.status = 400;
    throw error;
  }

  const repositoryUrl = `https://github.com/${fullName}.git`;
  const remoteNames = current.remotes;
  if (remoteInfo) {
    if (remoteNames.includes('origin')) await runGit(current.root, ['remote', 'set-url', 'origin', repositoryUrl]);
    else await runGit(current.root, ['remote', 'add', 'origin', repositoryUrl]);
  } else {
    const visibilityFlag = visibility === 'public' ? '--public' : '--private';
    await runGh(['repo', 'create', fullName, visibilityFlag, '--description', `İskele ile oluşturuldu: ${project.name}`], current.root);
    const afterCreate = await gitStatus(project);
    if (afterCreate.remotes.includes('origin')) await runGit(current.root, ['remote', 'set-url', 'origin', repositoryUrl]);
    else await runGit(current.root, ['remote', 'add', 'origin', repositoryUrl]);
  }

  const branch = current.branch === '(ayrık HEAD)' ? 'main' : current.branch;
  if (current.branch === '(ayrık HEAD)') await runGit(current.root, ['switch', '-c', branch]);
  await runGit(current.root, ['push', '--set-upstream', 'origin', branch]);
  return {
    status: await gitStatus(project),
    account: account.login,
    repository: fullName,
    repositoryUrl: `https://github.com/${fullName}`,
    visibility,
  };
}

async function gitStatus(project) {
  if (!existsDir(project.path)) return { gitInstalled: true, isRepo: false, message: 'Proje klasörü bulunamadı.' };
  let root;
  try {
    root = path.resolve((await runGit(project.path, ['rev-parse', '--show-toplevel'])).trim());
  } catch (error) {
    if (error.code === 'ENOENT') return { gitInstalled: false, isRepo: false, message: 'Git bu bilgisayarda kurulu değil veya PATH içinde bulunmuyor.' };
    return { gitInstalled: true, isRepo: false, message: 'Bu proje Git deposu değil. İstersen burada Git deposu başlatabilirsin.' };
  }
  const raw = await runGit(root, ['status', '--porcelain=v1', '--branch', '--untracked-files=all']);
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const branchLine = lines.find((line) => line.startsWith('## ')) || '';
  const branchInfo = branchLine.slice(3);
  const branch = branchInfo.split('...')[0].replace(/^No commits yet on /, '').trim() || '(ayrık HEAD)';
  const tracking = branchInfo.includes('...') ? branchInfo.split('...').slice(1)[0].split(' ')[0] : '';
  const aheadBehind = branchInfo.match(/\[([^\]]+)\]/)?.[1] || '';
  const ahead = Number(aheadBehind.match(/ahead (\d+)/)?.[1] || 0);
  const behind = Number(aheadBehind.match(/behind (\d+)/)?.[1] || 0);
  const changes = lines.filter((line) => !line.startsWith('## ')).map((line) => {
    const code = line.slice(0, 2);
    return {
      code,
      path: line.slice(3).replace(/^"|"$/g, ''),
      staged: code !== '??' && code[0] !== ' ',
      unstaged: code !== '??' && code[1] !== ' ',
      untracked: code === '??',
      conflict: code.includes('U') || ['AA', 'DD'].includes(code),
    };
  });
  const remotes = (await runGit(root, ['remote'])).split(/\r?\n/).filter(Boolean);
  let lastCommit = '';
  try { lastCommit = await runGit(root, ['log', '-1', '--format=%h%x09%s']); } catch { /* ilk commit henüz yok */ }
  const repoRoot = fs.realpathSync(root);
  const rootMatchesProject = repoRoot.toLowerCase() === fs.realpathSync(project.path).toLowerCase();
  return {
    gitInstalled: true,
    isRepo: true,
    projectPath: project.path,
    root: repoRoot,
    rootMatchesProject,
    branch,
    tracking,
    ahead,
    behind,
    hasCommit: Boolean(lastCommit),
    lastCommit,
    remotes,
    changes,
    stagedCount: changes.filter((change) => change.staged).length,
    unstagedCount: changes.filter((change) => change.unstaged || change.untracked).length,
    clean: changes.length === 0,
  };
}

function gitProject(id) {
  const project = projects.find((item) => item.id === id);
  if (!project || !existsDir(project.path)) {
    const error = new Error('Git işlemi için geçerli bir proje seç');
    error.status = 400;
    throw error;
  }
  return project;
}

function projectById(id) {
  const project = projects.find((item) => item.id === id);
  if (!project || !existsDir(project.path)) {
    const error = new Error('Geçerli bir proje seç.');
    error.status = 400;
    throw error;
  }
  return project;
}

async function performGitAction(project, action, body = {}) {
  const current = await gitStatus(project);
  if (!current.gitInstalled) {
    const error = new Error(current.message);
    error.status = 400;
    throw error;
  }
  if (action === 'init') {
    if (current.isRepo) return current;
    await runGit(project.path, ['init', '-b', 'main']);
    return gitStatus(project);
  }
  if (!current.isRepo) {
    const error = new Error(current.message);
    error.status = 400;
    throw error;
  }
  if (!current.rootMatchesProject) {
    const error = new Error('Bu klasör üst bir Git deposunun içinde. Yanlışlıkla diğer projeleri eklememek için Git işlemlerini depo köküne eklediğin projede aç.');
    error.status = 400;
    throw error;
  }
  const root = current.root;
  if (action === 'stage') await runGit(root, ['add', '-A']);
  else if (action === 'commit') {
    const message = String(body.message || '').trim();
    if (!message || message.length > 200) {
      const error = new Error('Commit mesajı 1–200 karakter arasında olmalı.');
      error.status = 400;
      throw error;
    }
    if (!current.stagedCount) {
      const error = new Error('Commit için önce değişiklikleri hazırla.');
      error.status = 400;
      throw error;
    }
    const [authorName, authorEmail] = await Promise.all([
      runGit(root, ['config', 'user.name']).catch(() => ''),
      runGit(root, ['config', 'user.email']).catch(() => ''),
    ]);
    if (!authorName || !authorEmail) {
      const account = await githubAccount();
      if (!account.authenticated) {
        const error = new Error('Commit yazarı ayarlı değil. GitHub hesabını bağla; İskele adı ve gizli e-postayı yalnız bu projeye ayarlasın.');
        error.status = 400;
        throw error;
      }
      await ensureProjectGitIdentity(root, account);
    }
    await runGit(root, ['commit', '-m', message]);
  } else if (action === 'fetch') {
    if (!current.remotes.length) {
      const error = new Error('Bu depoya bağlı bir uzak depo yok. Önce Git remote eklemelisin.');
      error.status = 400;
      throw error;
    }
    const account = await githubAccount();
    if (account.authenticated) await runGh(['auth', 'setup-git', '--hostname', 'github.com']);
    await runGit(root, ['fetch', '--all', '--prune']);
  } else if (action === 'pull') {
    if (!current.tracking) {
      const error = new Error('Bu branch uzak branch’e bağlı değil. Push bölümünden ilk gönderimi ayarla.');
      error.status = 400;
      throw error;
    }
    if (!current.clean) {
      const error = new Error('Önce yerel değişiklikleri commit et veya güvenli bir yere kaydet; pull yalnız temiz çalışma ağacında çalışır.');
      error.status = 400;
      throw error;
    }
    const account = await githubAccount();
    if (account.authenticated) await runGh(['auth', 'setup-git', '--hostname', 'github.com']);
    await runGit(root, ['pull', '--ff-only']);
  } else if (action === 'push') {
    if (!current.tracking) {
      const error = new Error('Bu branch için uzak eşleşme yok. “İlk push” ile bir remote seç.');
      error.status = 400;
      throw error;
    }
    const account = await githubAccount();
    if (account.authenticated) await runGh(['auth', 'setup-git', '--hostname', 'github.com']);
    await runGit(root, ['push']);
  } else if (action === 'publish') {
    const remote = String(body.remote || '');
    if (!current.remotes.includes(remote) || !/^[\w.-]+$/.test(remote)) {
      const error = new Error('Listeden geçerli bir remote seç.');
      error.status = 400;
      throw error;
    }
    if (!current.hasCommit) {
      const error = new Error('Önce ilk commit’i oluştur, sonra branch’i remote’a gönderebilirsin.');
      error.status = 400;
      throw error;
    }
    if (current.branch === '(ayrık HEAD)') {
      const error = new Error('Ayrık HEAD durumunda push yapılamaz. Önce bir branch seç.');
      error.status = 400;
      throw error;
    }
    const account = await githubAccount();
    if (account.authenticated) await runGh(['auth', 'setup-git', '--hostname', 'github.com']);
    await runGit(root, ['push', '--set-upstream', remote, current.branch]);
  } else if (action === 'remote-add') {
    const name = String(body.remoteName || '').trim();
    const url = String(body.remoteUrl || '').trim();
    const validUrl = /^(https:\/\/[^\s@]+|ssh:\/\/[^\s]+|git@[^:\s]+:[^\s]+|file:\/\/[^\s]+)$/i.test(url);
    if (!/^[\w.-]{1,50}$/.test(name) || !validUrl) {
      const error = new Error('Remote adı ve HTTPS, SSH veya file:// biçiminde geçerli depo adresi gir. HTTPS adresinde kullanıcı/parola kullanma.');
      error.status = 400;
      throw error;
    }
    if (current.remotes.includes(name)) {
      const error = new Error(`“${name}” adlı remote zaten var.`);
      error.status = 400;
      throw error;
    }
    await runGit(root, ['remote', 'add', name, url]);
  } else {
    const error = new Error('Bilinmeyen Git işlemi');
    error.status = 400;
    throw error;
  }
  return gitStatus(project);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 3_000_000) {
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
    sendJson(res, 200, { folders: editorFolders() });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/editor-projects') {
    sendJson(res, 200, { folders: editorFolders(url.searchParams.get('fresh') === '1') });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/discover-projects') {
    const query = (url.searchParams.get('q') || '').trim().toLocaleLowerCase('tr');
    if (query.length < 2) {
      sendJson(res, 200, { projects: [] });
      return;
    }
    const matches = scanDiskProjects()
      .filter((project) => `${project.name} ${project.path} ${project.kind}`.toLocaleLowerCase('tr').includes(query))
      .sort((a, b) => {
        const aName = a.name.toLocaleLowerCase('tr');
        const bName = b.name.toLocaleLowerCase('tr');
        const aRank = aName === query ? 0 : aName.startsWith(query) ? 1 : 2;
        const bRank = bName === query ? 0 : bName.startsWith(query) ? 1 : 2;
        return aRank - bRank || a.name.localeCompare(b.name, 'tr');
      })
      .slice(0, 50);
    sendJson(res, 200, { projects: matches });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/catalog') {
    sendJson(res, 200, { platforms: commandLibrary });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/git/status') {
    const project = gitProject(url.searchParams.get('projectId') || '');
    sendJson(res, 200, { status: await gitStatus(project) });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/github/status') {
    const projectId = url.searchParams.get('projectId') || '';
    const project = projectId ? projectById(projectId) : null;
    sendJson(res, 200, await githubStatus(project));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/github/publish') {
    const body = await readBody(req);
    const project = projectById(String(body.projectId || ''));
    sendJson(res, 200, await publishProjectToGitHub(project, body));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/studio/templates') {
    const home = os.homedir();
    const preferred = path.join(home, 'Projects');
    sendJson(res, 200, { templates, defaultParent: existsDir(preferred) ? preferred : home });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/scaffold') {
    const body = await readBody(req);
    const created = await scaffoldProject(body);
    const added = addProject(created.path);
    sendJson(res, 200, { ...created, project: added.project, existed: added.existed, projects: projects.map(publicProject) });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/project/inspect') {
    const project = projectById(url.searchParams.get('projectId') || '');
    sendJson(res, 200, inspectProject(project.path));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/file') {
    const project = projectById(url.searchParams.get('projectId') || '');
    const filePath = url.searchParams.get('path') || '';
    sendJson(res, 200, readProjectFile(project.path, filePath));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/file') {
    const body = await readBody(req);
    const project = projectById(String(body.projectId || ''));
    sendJson(res, 200, createProjectEntry(project.path, String(body.parentPath || project.path), body.name, body.kind));
    return;
  }
  if (req.method === 'PUT' && url.pathname === '/api/file') {
    const body = await readBody(req);
    const project = projectById(String(body.projectId || ''));
    sendJson(res, 200, saveProjectFile(project.path, String(body.path || ''), body.content));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/ai/status') {
    sendJson(res, 200, aiStatus());
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/ai/configure') {
    const body = await readBody(req);
    sendJson(res, 200, configureAi(body.apiKey, body.model));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/ai/agent') {
    const body = await readBody(req);
    const project = projectById(String(body.projectId || ''));
    if (!project) {
      const error = new Error('Kod ajanı için önce bir proje seç.');
      error.status = 400;
      throw error;
    }
    const result = await runAiAgent({ messages: body.messages, projectName: project.name, projectPath: project.path, tools: aiAgentTools(project) });
    sendJson(res, 200, result);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/ai/chat') {
    const body = await readBody(req);
    const project = body.projectId ? projects.find((item) => item.id === String(body.projectId)) : null;
    if (body.projectId && !project) {
      const error = new Error('Seçilen proje bulunamadı.');
      error.status = 400;
      throw error;
    }
    const file = project && body.filePath ? readProjectFile(project.path, String(body.filePath)) : null;
    const answer = await askAi({
      messages: body.messages,
      projectName: project?.name,
      projectPath: project?.path,
      filePath: file?.path,
      fileContent: typeof body.fileContent === 'string' ? body.fileContent.slice(0, 30000) : file?.content,
    });
    sendJson(res, 200, answer);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/git/action') {
    const body = await readBody(req);
    const project = gitProject(String(body.projectId || ''));
    sendJson(res, 200, { status: await performGitAction(project, String(body.action || ''), body) });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/projects') {
    const body = await readBody(req);
    const result = addProject(body.path);
    sendJson(res, 200, { ...result, projects: projects.map(publicProject) });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/projects/import') {
    const body = await readBody(req);
    const paths = Array.isArray(body.paths) ? body.paths.slice(0, 100) : [];
    const imported = [];
    const rejected = [];
    for (const folder of paths) {
      try {
        const result = addProject(folder, false);
        imported.push({ path: folder, existed: result.existed });
      } catch (error) { rejected.push({ path: folder, message: error.message }); }
    }
    if (imported.some((item) => !item.existed)) saveProjects();
    sendJson(res, 200, { imported, rejected, projects: projects.map(publicProject) });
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
