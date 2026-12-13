import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const programs = process.env.ProgramFiles || 'C:\\Program Files';

function L(...parts) {
  return path.join(local, ...parts);
}
function R(...parts) {
  return path.join(roaming, ...parts);
}
function P(...parts) {
  return path.join(programs, ...parts);
}

function editor(spec) {
  return {
    kind: 'editör',
    mode: 'app',
    open: 'add',
    addOnExe: true,
    pathNames: [],
    bins: () => [],
    ...spec,
  };
}

function agentApp(spec) {
  return {
    kind: 'ajan',
    mode: 'app',
    open: 'add',
    addOnExe: false,
    pathNames: [],
    bins: () => [],
    ...spec,
  };
}

function agentCli(spec) {
  return {
    kind: 'ajan',
    mode: 'terminal',
    open: 'path',
    addOnExe: false,
    pathNames: [spec.command, `${spec.command}.cmd`, `${spec.command}.exe`],
    bins: () => [
      R('npm', `${spec.command}.cmd`),
      path.join(os.homedir(), '.local', 'bin', `${spec.command}.exe`),
      path.join(os.homedir(), '.local', 'bin', spec.command),
    ],
    ...spec,
  };
}

const SPECS = [
  editor({
    id: 'cursor',
    title: 'Cursor',
    about: 'Klasörü açık Cursor penceresine ekler.',
    pathNames: ['cursor.cmd', 'cursor.exe', 'cursor'],
    bins: () => [
      L('Programs', 'cursor', 'resources', 'app', 'bin', 'cursor.cmd'),
      L('Programs', 'cursor', 'Cursor.exe'),
    ],
  }),
  editor({
    id: 'vscode',
    title: 'VS Code',
    about: 'Klasörü açık VS Code penceresine ekler.',
    pathNames: ['code.cmd', 'code.exe', 'code'],
    bins: () => [
      L('Programs', 'Microsoft VS Code', 'bin', 'code.cmd'),
      L('Programs', 'Microsoft VS Code', 'Code.exe'),
      P('Microsoft VS Code', 'bin', 'code.cmd'),
      P('Microsoft VS Code', 'Code.exe'),
    ],
  }),
  editor({
    id: 'vscode-insiders',
    title: 'VS Code Insiders',
    about: 'Klasörü açık Insiders penceresine ekler.',
    pathNames: ['code-insiders.cmd', 'code-insiders.exe', 'code-insiders'],
    bins: () => [
      L('Programs', 'Microsoft VS Code Insiders', 'bin', 'code-insiders.cmd'),
      L('Programs', 'Microsoft VS Code Insiders', 'Code - Insiders.exe'),
    ],
  }),
  editor({
    id: 'windsurf',
    title: 'Windsurf',
    about: 'Klasörü açık Windsurf penceresine ekler.',
    pathNames: ['windsurf.cmd', 'windsurf.exe', 'windsurf'],
    bins: () => [
      L('Programs', 'Windsurf', 'resources', 'app', 'bin', 'windsurf.cmd'),
      L('Programs', 'Windsurf', 'Windsurf.exe'),
    ],
  }),
  editor({
    id: 'antigravity',
    title: 'Antigravity',
    about: 'Klasörü açık Antigravity penceresine ekler.',
    pathNames: ['antigravity.cmd', 'antigravity.exe', 'antigravity', 'agy.cmd', 'agy.exe', 'agy'],
    bins: () => [
      L('Programs', 'Antigravity', 'resources', 'app', 'bin', 'antigravity.cmd'),
      L('Programs', 'Antigravity', 'Antigravity.exe'),
      L('Programs', 'antigravity', 'Antigravity.exe'),
    ],
  }),
  editor({
    id: 'kiro',
    title: 'Kiro',
    about: 'Klasörü açık Kiro penceresine ekler.',
    pathNames: ['kiro.cmd', 'kiro.exe', 'kiro'],
    bins: () => [
      L('Programs', 'Kiro', 'resources', 'app', 'bin', 'kiro.cmd'),
      L('Programs', 'Kiro', 'Kiro.exe'),
    ],
  }),
  editor({
    id: 'trae',
    title: 'Trae',
    about: 'Klasörü açık Trae penceresine ekler.',
    pathNames: ['trae.cmd', 'trae.exe', 'trae'],
    bins: () => [
      L('Programs', 'Trae', 'resources', 'app', 'bin', 'trae.cmd'),
      L('Programs', 'Trae', 'Trae.exe'),
    ],
  }),
  editor({
    id: 'zed',
    title: 'Zed',
    about: 'Klasörü Zed’de açar.',
    open: 'path',
    addOnExe: false,
    pathNames: ['zed.exe', 'zed'],
    bins: () => [
      L('Programs', 'Zed', 'Zed.exe'),
      L('zed', 'Zed.exe'),
    ],
  }),
  editor({
    id: 'android-studio',
    title: 'Android Studio',
    about: 'Projeyi Android Studio’da açar.',
    open: 'path',
    addOnExe: false,
    pathNames: ['studio64.exe', 'studio64'],
    bins: () => [
      P('Android', 'Android Studio', 'bin', 'studio64.exe'),
      L('Programs', 'Android Studio', 'bin', 'studio64.exe'),
    ],
  }),
  editor({
    id: 'idea',
    title: 'IntelliJ IDEA',
    about: 'Projeyi IntelliJ IDEA’da açar.',
    open: 'path',
    addOnExe: false,
    pathNames: ['idea64.exe', 'idea64'],
    bins: () => jetbrainsBins('idea64.exe'),
  }),
  editor({
    id: 'webstorm',
    title: 'WebStorm',
    about: 'Projeyi WebStorm’da açar.',
    open: 'path',
    addOnExe: false,
    pathNames: ['webstorm64.exe', 'webstorm64'],
    bins: () => jetbrainsBins('webstorm64.exe'),
  }),
  editor({
    id: 'pycharm',
    title: 'PyCharm',
    about: 'Projeyi PyCharm’da açar.',
    open: 'path',
    addOnExe: false,
    pathNames: ['pycharm64.exe', 'pycharm64'],
    bins: () => jetbrainsBins('pycharm64.exe'),
  }),
  editor({
    id: 'sublime',
    title: 'Sublime Text',
    about: 'Klasörü Sublime Text’te açar.',
    open: 'path',
    addOnExe: false,
    pathNames: ['subl.exe', 'subl', 'sublime_text.exe'],
    bins: () => [
      P('Sublime Text', 'sublime_text.exe'),
      P('Sublime Text', 'subl.exe'),
    ],
  }),
  agentApp({
    id: 'devin',
    title: 'Devin',
    about: 'Klasörü açık Devin penceresine ekler.',
    pathNames: ['devin-desktop.cmd', 'devin-desktop'],
    bins: () => [
      L('Programs', 'Devin', 'bin', 'devin-desktop.cmd'),
      L('Programs', 'Devin', 'Devin.exe'),
    ],
  }),
  agentCli({
    id: 'gemini',
    title: 'Gemini CLI',
    command: 'gemini',
    about: 'Bu klasörde Gemini CLI oturumu açar. Sohbet İskele terminalinde kalır.',
  }),
  agentCli({
    id: 'claude',
    title: 'Claude Code',
    command: 'claude',
    about: 'Bu klasörde Claude Code oturumu açar. Sohbet İskele terminalinde kalır.',
    bins: () => [
      R('npm', 'claude.cmd'),
      path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
      path.join(os.homedir(), '.claude', 'local', 'claude.exe'),
    ],
  }),
  agentCli({
    id: 'codex',
    title: 'Codex CLI',
    command: 'codex',
    about: 'Bu klasörde Codex CLI oturumu açar. Sohbet İskele terminalinde kalır.',
  }),
  agentCli({
    id: 'aider',
    title: 'Aider',
    command: 'aider',
    about: 'Bu klasörde Aider oturumu açar.',
  }),
  agentCli({
    id: 'opencode',
    title: 'OpenCode',
    command: 'opencode',
    about: 'Bu klasörde OpenCode oturumu açar.',
  }),
  agentCli({
    id: 'amp',
    title: 'Amp',
    command: 'amp',
    about: 'Bu klasörde Amp oturumu açar.',
  }),
  agentCli({
    id: 'goose',
    title: 'Goose',
    command: 'goose',
    about: 'Bu klasörde Goose oturumu açar.',
  }),
  agentCli({
    id: 'copilot',
    title: 'Copilot CLI',
    command: 'copilot',
    about: 'Bu klasörde GitHub Copilot CLI oturumu açar.',
  }),
];

const jetbrainsCache = new Map();

function jetbrainsBins(exeName) {
  if (jetbrainsCache.has(exeName)) return jetbrainsCache.get(exeName);
  const roots = [P('JetBrains'), L('JetBrains', 'Toolbox', 'apps')];
  const found = findExe(roots, exeName);
  const list = found ? [found] : [];
  jetbrainsCache.set(exeName, list);
  return list;
}

function findExe(roots, exeName) {
  const skip = new Set(['jbr', 'lib', 'plugins', 'license', 'node_modules', 'help']);
  const queue = roots.filter((dir) => dir && fs.existsSync(dir)).map((dir) => ({ dir, depth: 0 }));
  let steps = 0;
  while (queue.length && steps < 500) {
    const current = queue.shift();
    steps += 1;
    let entries = [];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(current.dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === exeName.toLowerCase()) return full;
      if (entry.isDirectory() && current.depth < 4 && !skip.has(entry.name.toLowerCase())) {
        queue.push({ dir: full, depth: current.depth + 1 });
      }
    }
  }
  return null;
}

function pathIndex(names) {
  const hits = new Map();
  const need = new Set(names.map((name) => name.toLowerCase()));
  if (!need.size) return hits;
  const dirs = (process.env.PATH || '').split(';').map((item) => item.trim()).filter(Boolean);
  for (const dir of dirs) {
    if (hits.size === need.size) break;
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      const key = name.toLowerCase();
      if (!need.has(key) || hits.has(key)) continue;
      const full = path.join(dir, name);
      try {
        if (fs.statSync(full).isFile()) hits.set(key, full);
      } catch {
        /* okunamayan girdi */
      }
    }
  }
  return hits;
}

function resolveBin(spec, pathHits) {
  for (const candidate of spec.bins()) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  for (const name of spec.pathNames || []) {
    const hit = pathHits.get(name.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

function discoverEditors(coveredBins) {
  const root = L('Programs');
  if (!fs.existsSync(root)) return [];
  const covered = coveredBins.map((bin) => bin.toLowerCase());
  const extras = [];
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return extras;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const prefix = `${dir.toLowerCase()}\\`;
    if (covered.some((bin) => bin.startsWith(prefix))) continue;
    const binDir = path.join(dir, 'resources', 'app', 'bin');
    if (!fs.existsSync(binDir)) continue;
    let cmds = [];
    try {
      cmds = fs.readdirSync(binDir).filter((name) => name.toLowerCase().endsWith('.cmd') && !/tunnel/i.test(name));
    } catch {
      continue;
    }
    if (!cmds.length) continue;
    const preferred = cmds.find((name) => name.toLowerCase() === `${entry.name.toLowerCase()}.cmd`)
      || cmds.slice().sort((a, b) => a.length - b.length)[0];
    const slug = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'uygulama';
    extras.push({
      id: `app-${slug}`,
      title: entry.name,
      kind: 'editör',
      mode: 'app',
      open: 'add',
      addOnExe: true,
      about: 'Klasörü açık pencereye ekler.',
      command: null,
      bin: path.join(binDir, preferred),
    });
  }
  return extras;
}

let cache = { at: 0, tools: [] };

function resolveAll(force) {
  if (!force && cache.tools.length && Date.now() - cache.at < 20000) return cache.tools;
  const names = [...new Set(SPECS.flatMap((spec) => spec.pathNames || []))];
  const pathHits = pathIndex(names);
  const found = [];
  for (const spec of SPECS) {
    const bin = resolveBin(spec, pathHits);
    if (!bin) continue;
    found.push({
      id: spec.id,
      title: spec.title,
      kind: spec.kind,
      mode: spec.mode,
      open: spec.open,
      addOnExe: spec.addOnExe,
      about: spec.about,
      command: spec.command || null,
      bin,
    });
  }
  const extras = discoverEditors(found.map((tool) => tool.bin));
  const editors = found.filter((tool) => tool.kind === 'editör');
  const agents = found.filter((tool) => tool.kind !== 'editör');
  const tools = [...editors, ...extras, ...agents];
  cache = { at: Date.now(), tools };
  return tools;
}

export function listTools(force = false) {
  return resolveAll(force).map(({ id, title, kind, mode, about, command }) => ({
    id,
    title,
    kind,
    mode,
    about,
    command,
  }));
}

function quoteCmd(value) {
  return `"${value}"`;
}

function spawnTool(tool, folder) {
  const cmd = tool.bin.toLowerCase().endsWith('.cmd') || tool.bin.toLowerCase().endsWith('.bat');
  const args = tool.open === 'add' && (cmd || tool.addOnExe) ? ['-a', folder] : [folder];
  const child = cmd
    ? spawn('cmd.exe', ['/d', '/s', '/c', [tool.bin, ...args].map(quoteCmd).join(' ')], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    : spawn(tool.bin, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

export function openInstalledTool(id, folder) {
  if (!folder || /["&|<>^%\n]/.test(folder)) {
    const error = new Error('Klasör yolu açılmaya uygun değil');
    error.status = 400;
    throw error;
  }
  let tool = resolveAll(false).find((item) => item.id === id);
  if (!tool) tool = resolveAll(true).find((item) => item.id === id);
  if (!tool) {
    const error = new Error('Bu araç bu bilgisayarda yok');
    error.status = 404;
    throw error;
  }
  if (tool.mode === 'terminal') {
    return {
      mode: 'terminal',
      id: tool.id,
      title: tool.title,
      command: tool.command,
      about: tool.about,
    };
  }
  spawnTool(tool, folder);
  return { mode: 'app', id: tool.id, title: tool.title, about: tool.about };
}
