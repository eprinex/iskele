import { useCallback, useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

const ERROR_LINE = [
  /npm ERR!/i,
  /\bError:/,
  /\bException\b/,
  /FullyQualifiedErrorId/,
  /CommandNotFoundException/,
  /BUILD FAILED/i,
  /\bFAILURE:/,
  /\bFAILED\b/,
  /Command failed/i,
  /is not recognized/i,
  /tanınmıyor/i,
  /^\[error\]/i,
  /^error\b/i,
  /\berror TS\d+/i,
  /ELIFECYCLE/,
  /✖/,
];

function norm(value) {
  return String(value || '').replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();
}

function relPath(root, target) {
  const base = norm(root);
  const full = norm(target);
  if (!base || !full) return target || '';
  if (full === base) return '.';
  const rawRoot = String(root).replace(/[\\/]+$/, '');
  if (full.startsWith(`${base}\\`)) return String(target).slice(rawRoot.length).replace(/^[\\/]/, '');
  return target;
}

function stripAnsi(value) {
  return String(value || '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[@-_]/g, '');
}

function isErrorLine(line) {
  const text = line.trim();
  if (!text) return false;
  return ERROR_LINE.some((pattern) => pattern.test(text));
}

function formatBlock(block) {
  return [
    'İskele',
    `Proje: ${block.projectName || ''}`,
    `Klasör: ${block.cwd || ''}`,
    `Komut: ${block.command || ''}`,
    '---',
    String(block.text || '').trim(),
  ].join('\n');
}

function statusWord(session) {
  if (session.running && session.mode === 'agent') return 'ajan';
  if (session.running && session.mode === 'command') return 'çalışıyor';
  if (session.running) return 'hazır';
  if (session.exitCode) return `hata · ${session.exitCode}`;
  if (session.mode === 'command') return 'bitti';
  return 'kapandı';
}

function dotClass(session, streaming) {
  if (!session.running && session.exitCode) return 'dot bad';
  if (session.running && (session.mode === 'command' || streaming)) return 'dot live';
  if (session.running) return 'dot ok';
  return 'dot idle';
}

function ago(timestamp) {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 5) return 'şimdi';
  if (seconds < 60) return `${seconds} sn`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} dk`;
  return `${Math.round(minutes / 60)} sa`;
}

function baseLabel(session) {
  if (session.mode === 'command' || session.mode === 'agent') return session.command || 'komut';
  return session.cwd.split(/[/\\]/).pop() || session.cwd;
}

function sessionLabel(session, all) {
  const base = baseLabel(session);
  const twins = all.filter((item) => baseLabel(item) === base).sort((a, b) => a.createdAt - b.createdAt);
  if (twins.length < 2) return base;
  return `${base} · ${twins.findIndex((item) => item.id === session.id) + 1}`;
}

function groupCommands(commands) {
  const groups = new Map();
  for (const command of commands || []) {
    const key = command.group || 'Diğer';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(command);
  }
  return [...groups.entries()];
}

function badge(kind) {
  if (kind === 'flutter') return 'F';
  if (kind === 'capacitor') return 'C';
  if (kind === 'node') return 'N';
  return 'K';
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'İstek başarısız');
  return data;
}

function FolderBranch({ dir, depth, tree, expanded, selected, onToggle, onSelect }) {
  const entries = tree[dir];
  if (!entries) return depth === 0 ? <p className="empty-mini pad">Klasör okunuyor</p> : null;
  return entries.map((entry) => (
    <div key={entry.path}>
      <div className={entry.kind === 'dir' && norm(selected) === norm(entry.path) ? 'row selected' : 'row'} style={{ paddingLeft: 8 + depth * 14 }}>
        {entry.kind === 'dir' ? (
          <button type="button" className="chev" aria-label="Klasörü aç veya kapat" onClick={() => onToggle(entry.path)}>
            {expanded.has(entry.path) ? '▾' : '▸'}
          </button>
        ) : <span className="file-gap" />}
        <button
          type="button"
          className={entry.kind === 'dir' ? 'row-name' : 'row-name file'}
          onClick={() => entry.kind === 'dir' && onSelect(entry.path)}
        >
          {entry.name}
        </button>
      </div>
      {entry.kind === 'dir' && expanded.has(entry.path) ? (
        <FolderBranch
          dir={entry.path}
          depth={depth + 1}
          tree={tree}
          expanded={expanded}
          selected={selected}
          onToggle={onToggle}
          onSelect={onSelect}
        />
      ) : null}
    </div>
  ));
}

function TerminalPane({ session, active, epoch, onReady, onInput, onResize, onCopy }) {
  const hostRef = useRef(null);
  const onReadyRef = useRef(onReady);
  const onInputRef = useRef(onInput);
  const onResizeRef = useRef(onResize);
  const onCopyRef = useRef(onCopy);
  onReadyRef.current = onReady;
  onInputRef.current = onInput;
  onResizeRef.current = onResize;
  onCopyRef.current = onCopy;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.35,
      scrollback: 4000,
      convertEol: true,
      theme: {
        background: '#0c0d10',
        foreground: '#e6e2d8',
        cursor: '#e0b15a',
        cursorAccent: '#0c0d10',
        selectionBackground: 'rgba(224,177,90,0.28)',
        black: '#1b1e25',
        red: '#e07a6a',
        green: '#8fbf8a',
        yellow: '#e0b15a',
        blue: '#8eb4d4',
        magenta: '#d4a0c0',
        cyan: '#8ec8c0',
        white: '#e6e2d8',
        brightBlack: '#6e6a62',
        brightWhite: '#fffaf0',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    let applied = 0;
    const write = (data, cursor) => {
      const start = cursor - data.length;
      if (cursor <= applied) return;
      term.write(start >= applied ? data : data.slice(applied - start));
      applied = cursor;
    };
    const fitNow = () => {
      fit.fit();
      if (term.cols > 0 && term.rows > 0) onResizeRef.current(session.id, term.cols, term.rows);
    };
    term.onData((data) => onInputRef.current(session.id, data));
    term.attachCustomKeyEventHandler((event) => {
      if (event.type === 'keydown' && event.ctrlKey && event.shiftKey && event.code === 'KeyC') {
        const selected = term.getSelection();
        if (selected) onCopyRef.current(selected);
        return false;
      }
      return true;
    });
    onReadyRef.current(session.id, {
      write,
      fit: fitNow,
      focus: () => term.focus(),
      selection: () => term.getSelection(),
    });
    const observer = new ResizeObserver(() => fitNow());
    observer.observe(host);
    const frame = requestAnimationFrame(fitNow);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      onReadyRef.current(session.id, null);
      term.dispose();
    };
  }, [session.id, epoch]);

  useEffect(() => {
    if (!active) return undefined;
    const frame = requestAnimationFrame(() => {
      const api = hostRef.current;
      if (!api) return;
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);

  return <div ref={hostRef} className={active ? 'term-host active' : 'term-host'} />;
}

export default function App() {
  const [projects, setProjects] = useState([]);
  const [cursorFolders, setCursorFolders] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [tree, setTree] = useState({});
  const [expanded, setExpanded] = useState(() => new Set());
  const [selectedPath, setSelectedPath] = useState('');
  const [sessions, setSessions] = useState([]);
  const [activeTerm, setActiveTerm] = useState(null);
  const [errors, setErrors] = useState([]);
  const [toast, setToast] = useState('');
  const [formError, setFormError] = useState('');
  const [pathDraft, setPathDraft] = useState('');
  const [busyPick, setBusyPick] = useState(false);
  const [pendingRemove, setPendingRemove] = useState(null);
  const [online, setOnline] = useState(false);
  const [ptyError, setPtyError] = useState('');
  const [epoch, setEpoch] = useState(0);
  const [tick, setTick] = useState(0);
  const [palette, setPalette] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tools, setTools] = useState([]);
  const [toolsLoaded, setToolsLoaded] = useState(false);
  const [toolOpen, setToolOpen] = useState(false);
  const [toolId, setToolId] = useState(() => {
    try { return localStorage.getItem('iskele-tool') || ''; } catch { return ''; }
  });

  const wsRef = useRef(null);
  const apis = useRef(new Map());
  const replays = useRef(new Map());
  const queues = useRef(new Map());
  const sessionsRef = useRef([]);
  const projectsRef = useRef([]);
  const scanState = useRef(new Map());
  const lastData = useRef(new Map());
  const toastTimer = useRef(0);
  const loading = useRef(new Set());
  const mounted = useRef(true);
  const onMsg = useRef(() => {});
  const menuRef = useRef(null);
  const toolRef = useRef(null);

  const active = projects.find((project) => project.id === activeId) || null;
  const activeSession = sessions.find((session) => session.id === activeTerm) || null;
  projectsRef.current = projects;
  sessionsRef.current = sessions;

  const showToast = useCallback((message) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2200);
  }, []);

  const streaming = (id) => {
    void tick;
    return Date.now() - (lastData.current.get(id) || 0) < 1500;
  };

  const flush = useCallback((id) => {
    const state = scanState.current.get(id);
    if (!state?.block?.length) return;
    const text = state.block.join('\n').trim();
    state.block = null;
    state.left = 0;
    clearTimeout(state.timer);
    if (!text) return;
    const session = sessionsRef.current.find((item) => item.id === id);
    const meta = state.meta || {};
    const project = projectsRef.current.find((item) => item.id === (session?.projectId || meta.projectId));
    const next = {
      terminalId: id,
      text,
      at: Date.now(),
      command: session?.lastCommand || session?.command || meta.command || meta.lastCommand || '',
      cwd: session?.cwd || meta.cwd || '',
      projectName: project?.name || '',
    };
    setErrors((prev) => {
      const recentIndex = prev.findIndex((item) => item.terminalId === id && Date.now() - item.at < 4000);
      if (recentIndex >= 0) {
        const recent = prev[recentIndex];
        const first = text.split('\n').map((line) => line.trim()).find(Boolean) || '';
        const better = first && recent.text.includes(first)
          ? (text.length > recent.text.length ? text : recent.text)
          : `${recent.text}\n${text}`.trim();
        const rest = prev.filter((_, itemIndex) => itemIndex !== recentIndex);
        return [{ ...recent, ...next, text: better }, ...rest].slice(0, 30);
      }
      return [{ id: crypto.randomUUID(), ...next }, ...prev].slice(0, 30);
    });
  }, []);

  const schedule = useCallback((id) => {
    const state = scanState.current.get(id);
    clearTimeout(state.timer);
    state.timer = setTimeout(() => flush(id), 500);
  }, [flush]);

  const ingest = useCallback((id, chunk, meta) => {
    let state = scanState.current.get(id);
    if (!state) {
      state = { pending: '', block: null, left: 0, lines: [], timer: 0, meta };
      scanState.current.set(id, state);
    }
    if (meta) state.meta = meta;
    state.pending += stripAnsi(chunk);
    const parts = state.pending.split('\n');
    state.pending = parts.pop() ?? '';
    for (const raw of parts) {
      const line = raw.replace(/\r/g, '');
      state.lines.push(line);
      if (state.lines.length > 100) state.lines.shift();
      if (state.block && /^PS [A-Z]:\\/.test(line.trim())) {
        flush(id);
        continue;
      }
      if (!state.block && isErrorLine(line)) {
        state.block = [line];
        state.left = 14;
        schedule(id);
      } else if (state.block) {
        state.block.push(line);
        state.left -= 1;
        if (state.left <= 0 || (line.trim() === '' && state.block.length > 3)) flush(id);
        else schedule(id);
      }
    }
  }, [flush, schedule]);

  const emitData = useCallback((id, data, cursor) => {
    const apiTerm = apis.current.get(id);
    if (apiTerm) apiTerm.write(data, cursor);
    else {
      const queued = queues.current.get(id) || [];
      queued.push({ data, cursor });
      queues.current.set(id, queued);
    }
  }, []);

  onMsg.current = (msg) => {
    if (msg.type === 'hello') {
      for (const state of scanState.current.values()) clearTimeout(state.timer);
      scanState.current.clear();
      setErrors([]);
      const metas = [];
      for (const session of msg.sessions || []) {
        replays.current.set(session.id, { data: session.replay || '', cursor: session.cursor || 0 });
        queues.current.set(session.id, []);
        if (session.replay) ingest(session.id, session.replay, session);
        const { replay, cursor, ...meta } = session;
        void replay;
        void cursor;
        metas.push(meta);
      }
      sessionsRef.current = metas;
      setSessions(metas);
      setActiveTerm((current) => (metas.some((session) => session.id === current) ? current : metas[0]?.id ?? null));
      setEpoch((value) => value + 1);
    }
    if (msg.type === 'session') {
      const next = sessionsRef.current.some((session) => session.id === msg.session.id)
        ? sessionsRef.current.map((session) => (session.id === msg.session.id ? { ...session, ...msg.session } : session))
        : [...sessionsRef.current, msg.session];
      sessionsRef.current = next;
      setSessions(next);
      setActiveTerm(msg.session.id);
    }
    if (msg.type === 'data') {
      lastData.current.set(msg.id, Date.now());
      emitData(msg.id, msg.data, msg.cursor);
      const session = sessionsRef.current.find((item) => item.id === msg.id);
      ingest(msg.id, msg.data, session || { id: msg.id });
    }
    if (msg.type === 'meta') {
      const next = sessionsRef.current.map((session) => (
        session.id === msg.id
          ? {
            ...session,
            lastCommand: msg.lastCommand ?? session.lastCommand,
            running: msg.running ?? session.running,
            exitCode: msg.exitCode === undefined ? session.exitCode : msg.exitCode,
            killedByUser: msg.killedByUser ?? session.killedByUser,
          }
          : session
      ));
      sessionsRef.current = next;
      setSessions(next);
      if (msg.running === false && msg.exitCode && !msg.killedByUser) {
        const id = msg.id;
        setTimeout(() => {
          if (!mounted.current) return;
          setErrors((prev) => {
            if (prev.some((item) => item.terminalId === id && Date.now() - item.at < 8000)) return prev;
            const state = scanState.current.get(id);
            const session = sessionsRef.current.find((item) => item.id === id);
            const project = projectsRef.current.find((item) => item.id === session?.projectId);
            const text = (state?.lines || []).filter(Boolean).slice(-25).join('\n').trim() || `Komut ${msg.exitCode} koduyla bitti.`;
            return [{
              id: crypto.randomUUID(),
              terminalId: id,
              text,
              at: Date.now(),
              command: session?.command || session?.lastCommand || '',
              cwd: session?.cwd || '',
              projectName: project?.name || '',
            }, ...prev].slice(0, 30);
          });
        }, 650);
      }
    }
    if (msg.type === 'gone') {
      const next = sessionsRef.current.filter((session) => session.id !== msg.id);
      sessionsRef.current = next;
      setSessions(next);
      queues.current.delete(msg.id);
      replays.current.delete(msg.id);
    }
    if (msg.type === 'toast' && msg.message) showToast(msg.message);
  };

  useEffect(() => {
    mounted.current = true;
    api('/api/health').then((data) => {
      if (!data.pty) setPtyError(data.ptyError || 'Terminal katmanı yok');
    }).catch(() => setFormError('İskele sunucusuna ulaşılamadı'));
    api('/api/projects').then((data) => setProjects(data.projects || [])).catch((err) => setFormError(err.message));
    api('/api/cursor-folders').then((data) => setCursorFolders(data.folders || [])).catch(() => {});
    api('/api/tools').then((data) => setTools(data.tools || [])).catch(() => {}).finally(() => setToolsLoaded(true));
    const timer = setInterval(() => setTick((value) => value + 1), 700);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let socket;
    let closed = false;
    let retry;
    const connect = () => {
      const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${protocol}://${location.host}/ws`);
      wsRef.current = socket;
      socket.onopen = () => setOnline(true);
      socket.onmessage = (event) => {
        try {
          onMsg.current(JSON.parse(event.data));
        } catch {
          /* bozuk mesaj */
        }
      };
      socket.onclose = () => {
        setOnline(false);
        if (!closed) retry = setTimeout(connect, 1500);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    if (!active?.id || !active.path) return;
    setSelectedPath(active.path);
    setExpanded(new Set([active.path]));
    setTree({});
    loading.current.clear();
  }, [active?.id, active?.path]);

  const loadTree = useCallback(async (dir) => {
    if (loading.current.has(dir)) return;
    loading.current.add(dir);
    try {
      const data = await api(`/api/tree?path=${encodeURIComponent(dir)}`);
      setTree((current) => ({ ...current, [dir]: data.entries || [] }));
    } catch {
      setTree((current) => ({ ...current, [dir]: [] }));
    } finally {
      loading.current.delete(dir);
    }
  }, []);

  useEffect(() => {
    for (const dir of expanded) {
      if (!tree[dir]) loadTree(dir);
    }
  }, [expanded, tree, loadTree]);

  useEffect(() => {
    if (!selectedPath) {
      setPalette(null);
      return undefined;
    }
    let cancel = false;
    setMenuOpen(false);
    api(`/api/commands?path=${encodeURIComponent(selectedPath)}`)
      .then((data) => { if (!cancel) setPalette(data); })
      .catch(() => { if (!cancel) setPalette(null); });
    return () => { cancel = true; };
  }, [selectedPath]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointer = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!toolOpen) return undefined;
    const onPointer = (event) => {
      if (!toolRef.current?.contains(event.target)) setToolOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setToolOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [toolOpen]);

  useEffect(() => {
    if (activeTerm && sessions.some((session) => session.id === activeTerm)) return;
    setActiveTerm(sessions[0]?.id ?? null);
  }, [sessions, activeTerm]);

  useEffect(() => {
    if (activeId && projects.some((project) => project.id === activeId)) return;
    setActiveId(projects[0]?.id ?? null);
  }, [projects, activeId]);

  useEffect(() => {
    if (!activeTerm) return;
    const apiTerm = apis.current.get(activeTerm);
    apiTerm?.fit();
    apiTerm?.focus();
  }, [activeTerm, epoch]);

  function send(message) {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== 1) {
      showToast('Bağlantı yok, yeniden deneniyor');
      return;
    }
    socket.send(JSON.stringify(message));
  }

  function onReady(id, termApi) {
    if (!termApi) {
      apis.current.delete(id);
      return;
    }
    const replay = replays.current.get(id);
    if (replay?.data) termApi.write(replay.data, replay.cursor || replay.data.length);
    apis.current.set(id, termApi);
    const queued = queues.current.get(id) || [];
    queues.current.set(id, []);
    for (const item of queued) termApi.write(item.data, item.cursor);
    if (id === activeTerm) {
      termApi.fit();
      termApi.focus();
    }
  }

  async function addPath(folder) {
    setFormError('');
    const data = await api('/api/projects', { method: 'POST', body: JSON.stringify({ path: folder }) });
    setProjects(data.projects);
    setActiveId(data.project.id);
    showToast(data.existed ? 'Bu klasör zaten listede' : 'Proje eklendi');
  }

  async function pickFolder() {
    setBusyPick(true);
    setFormError('');
    try {
      const data = await api('/api/pick-folder', { method: 'POST', body: '{}' });
      setProjects(data.projects);
      if (data.project) {
        setActiveId(data.project.id);
        showToast(data.existed ? 'Bu klasör zaten listede' : 'Proje eklendi');
      }
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusyPick(false);
    }
  }

  async function removeProject(id) {
    const data = await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setProjects(data.projects);
    setPendingRemove(null);
    showToast('Proje listeden kalktı');
  }

  function toggleDir(dir) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  }

  function selectDir(dir) {
    setSelectedPath(dir);
    setExpanded((current) => new Set(current).add(dir));
  }

  function refreshTree() {
    if (!active) return;
    loading.current.clear();
    const root = norm(active.path);
    setTree((current) => {
      const next = {};
      for (const [key, value] of Object.entries(current)) {
        if (!norm(key).startsWith(root)) next[key] = value;
      }
      return next;
    });
  }

  function openShell(cwd, forceNew) {
    if (!active) return;
    const same = sessions.filter((session) => session.running && session.mode === 'shell' && norm(session.cwd) === norm(cwd));
    if (same.length && !forceNew) {
      setActiveTerm(same[same.length - 1].id);
      showToast('Bu klasördeki terminale geçildi');
      return;
    }
    send({ type: 'create', projectId: active.id, cwd });
  }

  function runCommand(hint) {
    if (!active || !hint?.command) return;
    const cwd = hint.cwd || palette?.cwd || active.path;
    const existing = sessions.find((session) => (
      session.running
      && session.mode === 'command'
      && session.command === hint.command
      && norm(session.cwd) === norm(cwd)
    ));
    setMenuOpen(false);
    if (existing) {
      setActiveTerm(existing.id);
      showToast('Bu komut çalışıyor, o oturuma geçildi');
      return;
    }
    send({ type: 'create', projectId: active.id, cwd, command: hint.command });
  }

  async function refreshTools() {
    try {
      const data = await api('/api/tools?fresh=1');
      setTools(data.tools || []);
      setToolsLoaded(true);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function openInTool(tool, folder) {
    if (!active || !tool) return;
    setToolOpen(false);
    try { localStorage.setItem('iskele-tool', tool.id); } catch { /* tarayıcı saklayamazsa düğme yine çalışır */ }
    setToolId(tool.id);
    try {
      const result = await api('/api/open-tool', { method: 'POST', body: JSON.stringify({ id: tool.id, path: folder }) });
      if (result.mode === 'terminal') {
        const existing = sessions.find((session) => (
          session.running
          && session.mode === 'agent'
          && session.command === result.command
          && norm(session.cwd) === norm(folder)
        ));
        if (existing) {
          setActiveTerm(existing.id);
          showToast(`${tool.title} oturumuna geçildi`);
          return;
        }
        send({ type: 'create', projectId: active.id, cwd: folder, command: result.command, hold: true });
        showToast(`${tool.title} bu klasörde açılıyor`);
        return;
      }
      showToast(`${tool.title} açıldı`);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(message);
    } catch {
      showToast('Kopyalanamadı');
    }
  }

  function copySelection() {
    const text = apis.current.get(activeTerm)?.selection?.() || '';
    if (!text.trim()) {
      showToast('Önce terminalde metin seç');
      return;
    }
    copyText(text, 'Seçim panoya kopyalandı');
  }

  function copyTail(id) {
    const state = scanState.current.get(id);
    const session = sessions.find((item) => item.id === id);
    const project = projects.find((item) => item.id === session?.projectId);
    const text = (state?.lines || []).slice(-80).join('\n').trim();
    if (!text) {
      showToast('Kopyalanacak çıktı yok');
      return;
    }
    copyText(formatBlock({
      projectName: project?.name || '',
      cwd: session?.cwd || '',
      command: session?.command || session?.lastCommand || '',
      text,
    }), 'Çıktı panoya kopyalandı');
  }

  const shellsHere = sessions.filter((session) => session.running && session.mode === 'shell' && norm(session.cwd) === norm(selectedPath));
  const preferredTool = tools.find((tool) => tool.id === toolId) || tools.find((tool) => tool.id === 'cursor') || tools[0] || null;
  const editorTools = tools.filter((tool) => tool.kind === 'editör');
  const agentTools = tools.filter((tool) => tool.kind !== 'editör');
  const runningCount = sessions.filter((session) => session.running && session.mode === 'command').length;
  const cwdCount = new Map();
  for (const session of sessions) {
    if (!session.running) continue;
    const key = norm(session.cwd);
    cwdCount.set(key, (cwdCount.get(key) || 0) + 1);
  }
  const ordered = [...sessions].sort((a, b) => {
    if (a.running !== b.running) return a.running ? -1 : 1;
    return b.createdAt - a.createdAt;
  });
  const activeConflict = activeSession ? (cwdCount.get(norm(activeSession.cwd)) || 0) > 1 : false;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 20h16M6 20V8h4v12M14 20V4h4v16" fill="none" stroke="#e0b15a" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
          <div>
            <strong>İskele</strong>
            <div className="quiet">Kod kendi aracında, terminal burada</div>
          </div>
        </div>
        {ptyError ? <p className="banner">Terminal katmanı kurulamadı. {ptyError}</p> : null}
        <div className="top-meta">
          <span className={online ? 'pill ok' : 'pill bad'}>{online ? 'bağlı' : 'yeniden bağlanıyor'}</span>
          <span className="pill">{projects.length} proje</span>
        </div>
      </header>

      <aside className="projects">
        <h2 className="section-label">Projeler</h2>
        <div className="pad stack">
          <button type="button" className="btn-primary" disabled={busyPick} onClick={pickFolder}>
            {busyPick ? 'Klasör seçiliyor' : 'Proje ekle'}
          </button>
          <form className="path-form" onSubmit={(event) => {
            event.preventDefault();
            if (!pathDraft.trim()) return;
            addPath(pathDraft.trim()).then(() => setPathDraft('')).catch((err) => setFormError(err.message));
          }}>
            <input
              value={pathDraft}
              spellCheck={false}
              placeholder="veya klasör yolu"
              aria-label="Klasör yolu"
              onChange={(event) => setPathDraft(event.target.value)}
            />
            <button type="submit" className="btn-ghost">Ekle</button>
          </form>
          {formError ? <p className="form-error">{formError}</p> : null}
        </div>
        <div className="project-list grow">
          {projects.length === 0 ? (
            <div className="empty-side">
              <h2>Liste boş</h2>
              <p>Proje ekle ile klasör seç. Her proje yanda ayrı satır olur. İstediğin kadar ekleyebilirsin.</p>
            </div>
          ) : projects.map((project) => (
            <div key={project.id} className={project.id === activeId ? 'project-row active' : 'project-row'}>
              <button type="button" className="project" onClick={() => setActiveId(project.id)}>
                <span className={`badge ${project.kind}`}>{badge(project.kind)}</span>
                <span className="project-copy">
                  <strong>{project.name}</strong>
                  <span>{project.missing ? 'klasör yok' : project.kind} · {project.path}</span>
                </span>
              </button>
              {pendingRemove === project.id ? (
                <span className="confirm">
                  <button type="button" onClick={() => removeProject(project.id)}>Kaldır</button>
                  <button type="button" onClick={() => setPendingRemove(null)}>Vazgeç</button>
                </span>
              ) : (
                <button type="button" className="icon-btn" aria-label="Projeyi kaldır" onClick={() => setPendingRemove(project.id)}>×</button>
              )}
            </div>
          ))}
        </div>
        {cursorFolders.length > 0 ? (
          <>
            <h2 className="section-label">Cursor klasörleri</h2>
            <div className="cursor-list">
              {cursorFolders.map((folder) => {
                const existing = projects.find((project) => norm(project.path) === norm(folder.path));
                return (
                  <button
                    key={folder.path}
                    type="button"
                    className="cursor-item"
                    onClick={() => (existing ? setActiveId(existing.id) : addPath(folder.path).catch((err) => setFormError(err.message)))}
                  >
                    <span className="project-copy">
                      <strong>{folder.name}</strong>
                      <span>{folder.path}</span>
                    </span>
                    <em>{existing ? 'listede' : 'ekle'}</em>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </aside>

      <aside className="tree">
        <h2 className="section-label">Klasör</h2>
        {active && !active.missing ? (
          <>
            <div className="grow">
              <button
                type="button"
                className={norm(selectedPath) === norm(active.path) ? 'row root-row selected' : 'row root-row'}
                onClick={() => selectDir(active.path)}
              >
                {active.name}
              </button>
              <FolderBranch
                dir={active.path}
                depth={0}
                tree={tree}
                expanded={expanded}
                selected={selectedPath}
                onToggle={toggleDir}
                onSelect={selectDir}
              />
            </div>
            <p className="note pad">node_modules, build, .git ve nokta ile başlayan klasörler gizli.</p>
            <div className="tree-foot">
              <strong>{relPath(active.path, selectedPath) === '.' ? active.name : relPath(active.path, selectedPath)}</strong>
              <p className="path-full" title={selectedPath}>{selectedPath}</p>
              <div className="foot-actions">
                {shellsHere.length ? (
                  <>
                    <button type="button" className="btn-primary" onClick={() => openShell(selectedPath, false)}>Açık terminale geç</button>
                    <button type="button" className="btn-ghost" onClick={() => openShell(selectedPath, true)}>Ayrı oturum aç</button>
                  </>
                ) : (
                  <button type="button" className="btn-primary" onClick={() => openShell(selectedPath, true)}>Terminal aç</button>
                )}
                {tools.length ? (
                  <div className="tool-menu" ref={toolRef}>
                    <button type="button" className="btn-ghost" onClick={() => openInTool(preferredTool, selectedPath || active.path)}>
                      {preferredTool ? `${preferredTool.title} ile aç` : 'Araçta aç'}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost tool-caret"
                      aria-expanded={toolOpen}
                      aria-label="Kurulu araçlar"
                      onClick={() => {
                        const next = !toolOpen;
                        setToolOpen(next);
                        if (next) refreshTools();
                      }}
                    >
                      ▾
                    </button>
                    {toolOpen ? (
                      <div className="cmd-panel tool-panel" role="menu">
                        {editorTools.length ? <p className="cmd-group">Editör</p> : null}
                        {editorTools.map((tool) => (
                          <button key={tool.id} type="button" className="cmd-item" onClick={() => openInTool(tool, selectedPath || active.path)}>
                            <strong>{tool.title}</strong>
                            <span>{tool.about}</span>
                          </button>
                        ))}
                        {agentTools.length ? <p className="cmd-group">Ajan</p> : null}
                        {agentTools.map((tool) => (
                          <button key={tool.id} type="button" className="cmd-item" onClick={() => openInTool(tool, selectedPath || active.path)}>
                            <strong>{tool.title}</strong>
                            <span>{tool.about}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : toolsLoaded ? (
                  <p className="note">Bu bilgisayarda tanınan editör veya ajan yok.</p>
                ) : null}
                <button type="button" className="text-btn" onClick={refreshTree}>Yenile</button>
              </div>
              {shellsHere.length ? <p className="note">Bu klasörde {shellsHere.length} kabuk açık. Yeni oturum kendi sürecinde açılır.</p> : null}
            </div>
          </>
        ) : (
          <div className="empty-side">
            <h2>Klasör yok</h2>
            <p>Soldan bir proje seç. Ağaç o projenin içinde kalır.</p>
          </div>
        )}
      </aside>

      <main className="stage">
        {palette ? (
          <div className="stage-head">
            <div className="chips">
              {palette.primary.map((hint) => (
                <button key={hint.id} type="button" className="chip" onClick={() => runCommand({ ...hint, cwd: palette.cwd })}>
                  {hint.command}
                  <span className="tip" role="tooltip">
                    <strong>{hint.about}</strong>
                    <code>{hint.command}</code>
                    <em>{palette.folderName} içinde</em>
                  </span>
                </button>
              ))}
              {palette.primary.length + palette.more.length > 0 ? (
                <div className="cmd-menu" ref={menuRef}>
                  <button type="button" className="chip menu-btn" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
                    Komutlar
                  </button>
                  {menuOpen ? (
                    <div className="cmd-panel" role="menu">
                      <p className="cmd-group">Sık kullanılan</p>
                      {palette.primary.map((hint) => (
                        <button key={`m-${hint.id}`} type="button" className="cmd-item" onClick={() => runCommand({ ...hint, cwd: palette.cwd })}>
                          <strong>{hint.command}</strong>
                          <span>{hint.about}</span>
                        </button>
                      ))}
                      {groupCommands(palette.more).map(([group, items]) => (
                        <div key={group}>
                          <p className="cmd-group">{group}</p>
                          {items.map((hint) => (
                            <button key={hint.id} type="button" className="cmd-item" onClick={() => runCommand({ ...hint, cwd: palette.cwd })}>
                              <strong>{hint.command}</strong>
                              <span>{hint.about}</span>
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            <p className="note">{palette.summary} Aynı komut bu klasörde çalışıyorsa o oturuma geçer.</p>
          </div>
        ) : null}
        {sessions.length ? (
          <div className="tabs">
            {ordered.map((session) => {
              const project = projects.find((item) => item.id === session.projectId);
              const label = sessionLabel(session, sessions);
              return (
                <div key={session.id} className={session.id === activeTerm ? 'tab active' : 'tab'} role="tab" tabIndex={0} onClick={() => setActiveTerm(session.id)} onKeyDown={(event) => { if (event.key === 'Enter') setActiveTerm(session.id); }}>
                  <i className={dotClass(session, streaming(session.id))} />
                  <strong>{label}</strong>
                  <em>{project?.name}</em>
                  <button type="button" className="icon-btn" aria-label="Oturumu kapat" onClick={(event) => { event.stopPropagation(); send({ type: 'close', id: session.id }); }}>×</button>
                </div>
              );
            })}
          </div>
        ) : null}
        {activeSession ? (
          <div className="term-toolbar">
            <strong>{relPath(projects.find((item) => item.id === activeSession.projectId)?.path || '', activeSession.cwd)}</strong>
            <span>{activeSession.cwd}</span>
            {activeConflict ? <em className="conflict">Aynı klasörde {cwdCount.get(norm(activeSession.cwd))} oturum</em> : null}
            <span className="spacer">
              <button type="button" className="text-btn" onClick={copySelection}>Seçimi kopyala</button>
              <button type="button" className="text-btn" onClick={() => copyTail(activeSession.id)}>Çıktıyı kopyala</button>
            </span>
          </div>
        ) : null}
        <div className="term-stage">
          {sessions.length === 0 ? (
            <div className="empty-stage">
              <h2>Terminal klasörle açılır</h2>
              <p>Ağaçtan klasör seç, Terminal aç. Her basış yeni bir süreçtir; açık olan kabuğun klasörü değişmez. Çalışan komuta ikinci kez basmak aynı oturuma döner.</p>
            </div>
          ) : null}
          {epoch > 0 ? sessions.map((session) => (
            <TerminalPane
              key={`${session.id}:${epoch}`}
              session={session}
              epoch={epoch}
              active={session.id === activeTerm}
              onReady={onReady}
              onInput={(id, data) => send({ type: 'input', id, data })}
              onResize={(id, cols, rows) => send({ type: 'resize', id, cols, rows })}
              onCopy={(text) => copyText(text, 'Seçim panoya kopyalandı')}
            />
          )) : null}
        </div>
      </main>

      <aside className="inspector">
        <h2 className="section-label">Durum</h2>
        {activeSession ? (
          <div className="now">
            <span>Şu an</span>
            <strong>{activeSession.mode === 'command' || activeSession.mode === 'agent' ? activeSession.command : (activeSession.lastCommand || 'Kabuk hazır')}</strong>
            <em className="quiet">{statusWord(activeSession)} · {relPath(projects.find((item) => item.id === activeSession.projectId)?.path || '', activeSession.cwd)}</em>
          </div>
        ) : <p className="note pad">Açık oturum yok.</p>}
        <div className="grow">
          {ordered.map((session) => {
            const project = projects.find((item) => item.id === session.projectId);
            const same = (cwdCount.get(norm(session.cwd)) || 0) > 1;
            return (
              <div key={session.id}>
                <button type="button" className={session.id === activeTerm ? 'session active' : 'session'} onClick={() => setActiveTerm(session.id)}>
                  <i className={dotClass(session, streaming(session.id))} />
                  <span className="session-copy">
                    <strong>{sessionLabel(session, sessions)}</strong>
                    <span>{project?.name} · {statusWord(session)}{same ? ' · aynı klasör' : ''}</span>
                  </span>
                </button>
                <div className="session-actions">
                  {session.running ? <button type="button" className="text-btn" onClick={() => send({ type: 'kill', id: session.id })}>Durdur</button> : null}
                  <button type="button" className="text-btn" onClick={() => send({ type: 'close', id: session.id })}>Kapat</button>
                </div>
              </div>
            );
          })}
          <h2 className="section-label">Hatalar</h2>
          {errors.length === 0 ? <p className="note pad">Hata satırı yok.</p> : errors.map((item) => (
            <article key={item.id} className="error-card">
              <header>
                <strong>{item.command || 'çıktı'}</strong>
                <span>{item.projectName} · {ago(item.at)}</span>
              </header>
              <pre className="error-text">{item.text}</pre>
              <div className="error-actions">
                <span className="quiet">{item.cwd}</span>
                <button type="button" className="btn-ghost" onClick={() => copyText(formatBlock(item), 'Hata panoya kopyalandı')}>Kopyala</button>
              </div>
            </article>
          ))}
        </div>
        <div className="inspector-actions">
          <button type="button" className="btn-primary" disabled={!errors.length} onClick={() => copyText(errors.map(formatBlock).join('\n\n==========\n\n'), 'Hatalar panoya kopyalandı')}>
            Son hataları kopyala
          </button>
          <button type="button" className="text-btn" onClick={() => setErrors([])}>Temizle</button>
        </div>
      </aside>

      <footer className="status">
        <span><strong>{sessions.length}</strong> oturum</span>
        <span><strong>{runningCount}</strong> çalışıyor</span>
        <span><strong>{errors.length}</strong> hata</span>
        {activeSession ? <span>{activeSession.cwd}</span> : <span>Klasör seç, terminal aç</span>}
        <span className="quiet">Ctrl+Shift+C seçimi kopyalar</span>
      </footer>
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}
