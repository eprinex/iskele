import { spawn } from 'node:child_process';
import process from 'node:process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const node = process.execPath;
const server = spawn(node, ['server/index.mjs'], { cwd: root, stdio: 'inherit' });
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const ui = spawn(node, [viteBin, '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
  cwd: root,
  stdio: 'inherit',
});

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  if (!server.killed) server.kill();
  if (!ui.killed) ui.kill();
  process.exit(code);
}

server.on('exit', (code) => {
  if (!stopping && code) stop(code);
});
ui.on('exit', (code) => {
  if (!stopping && code) stop(code ?? 1);
});
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

if (!process.env.ISKELE_NO_OPEN) {
  const url = 'http://127.0.0.1:5173/';
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) break;
    } catch {
      /* arayüz henüz ayakta değil */
    }
    await wait(200);
  }
  spawn('cmd.exe', ['/d', '/s', '/c', 'start', '""', url], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}
