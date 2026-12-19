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

function repoSlug(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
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

function extractCodeBlock(value) {
  const match = String(value || '').match(/```[^\n]*\n([\s\S]*?)```/);
  return match ? match[1].replace(/\n$/, '') : '';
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

function FolderBranch({ dir, depth, tree, expanded, selected, onToggle, onSelect, onOpen }) {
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
          onClick={() => entry.kind === 'dir' ? onSelect(entry.path) : onOpen(entry.path)}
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
          onOpen={onOpen}
        />
      ) : null}
    </div>
  ));
}

function StudioWorkspace({
  active, tab, setTab, templates, templateId, setTemplateId, projectName, setProjectName,
  goal, setGoal, targetPlatform, setTargetPlatform, parentPath, setParentPath,
  scaffolding, scaffoldError, scaffoldNotice, onScaffold, selectedPath, filePath, fileContent,
  setFileContent, fileDirty, fileLoading, fileError, onSave, onRunChecks, onNewEntry,
  createEntryOpen, setCreateEntryOpen, entryName, setEntryName, entryKind,
  setEntryKind, createError, onCreateEntry, fileConflict, onReloadFile, aiStatus, aiKey, setAiKey,
  aiModel, setAiModel, aiNotice, aiError, onConfigureAi, aiMessages,
  aiInput, setAiInput, aiSending, onSendAi, onApplyAiDraft, onInspectProject, projectCheck, checkingProject,
}) {
  const selectedTemplate = templates.find((item) => item.id === templateId) || templates[0];
  return (
    <section className="studio-page">
      <header className="studio-head">
        <div className="studio-brand"><span className="studio-mark">✳</span><div><p className="eyebrow">İSKELE · GELİŞTİRME ATÖLYESİ</p><h1>Fikrini çalışan projeye dönüştür</h1><p>Ne yapmak istediğini anlat. İskele başlangıç yapısını hazırlar, dosyalarını düzenlemene ve sonraki adımları öğrenmene yardım eder.</p></div></div>
        <div className="studio-progress"><span className={tab === 'create' ? 'current' : ''}>01 <b>Tanımla</b></span><i /><span className={tab === 'files' ? 'current' : ''}>02 <b>Geliştir</b></span><i /><span className={tab === 'ai' ? 'current' : ''}>03 <b>Yardım al</b></span></div>
      </header>
      <nav className="studio-tabs" aria-label="Atölye bölümleri">
        <button type="button" className={tab === 'create' ? 'selected' : ''} onClick={() => setTab('create')}><b>01</b> Yeni proje</button>
        <button type="button" className={tab === 'files' ? 'selected' : ''} onClick={() => setTab('files')}><b>02</b> Dosyalar ve kod {active ? <span>{active.name}</span> : null}</button>
        <button type="button" className={tab === 'ai' ? 'selected' : ''} onClick={() => setTab('ai')}><b>03</b> AI kod ajanı {aiStatus.configured ? <i className="ai-connected">bağlı</i> : null}</button>
      </nav>

      {tab === 'create' ? (
        <div className="studio-scroll">
          <div className="studio-section-title"><div><p className="eyebrow">ADIM 1 · NE YAPIYORSUN?</p><h2>Fikrini tarif et, sonra başlangıç ortamını seç</h2><p>Bu açıklama proje notuna eklenir ve AI rehberini açarsan bağlam olarak paylaşılır.</p></div><span className="studio-step-tag">Bir dakikada başlangıç</span></div>
          <label className="studio-field"><span>Uygulamanın amacı</span><textarea value={goal} onChange={(event) => setGoal(event.target.value)} rows={3} placeholder="Örnek: Kullanıcıların alışveriş listesini telefonlarında yönetip aileleriyle paylaşabildiği bir uygulama yapmak istiyorum." /></label>
          <div className="studio-section-title compact"><div><p className="eyebrow">ADIM 2 · PLATFORM VE TEKNOLOJİ</p><h2>Hangi ortamda geliştirmek istiyorsun?</h2></div><span className="quiet">Seçince dil ve üretim aracı gösterilir</span></div>
          <div className="template-grid">{templates.map((item) => <button type="button" key={item.id} className={item.id === templateId ? 'template-card chosen' : 'template-card'} onClick={() => setTemplateId(item.id)}><span className="template-icon">{item.title.slice(0, 1)}</span><strong>{item.title}</strong><small>{item.language} <i>·</i> {item.group}</small><p>{item.description}</p><span className="template-radio">{item.id === templateId ? 'Seçildi ✓' : 'Seç'}</span></button>)}</div>
          {selectedTemplate ? <div className="template-explainer"><span>SEÇİLİ BAŞLANGIÇ</span><strong>{selectedTemplate.title}</strong><p>{selectedTemplate.description} İskele bu şablonu üretirken amacını <code>ISKELE-BASLANGIC.md</code> dosyasına ekler.</p></div> : null}
          <div className="studio-form-grid"><label className="studio-field"><span>Proje adı</span><input value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="ör. aile-alisveris-listesi" /></label><label className="studio-field"><span>Hedef platform</span><select value={targetPlatform} onChange={(event) => setTargetPlatform(event.target.value)}><option>Android ve iOS</option><option>Android</option><option>iOS</option><option>Web</option><option>Windows, macOS ve Linux</option><option>Backend / API</option><option>Henüz emin değilim</option></select></label><label className="studio-field wide"><span>Projelerin kaydedileceği üst klasör</span><input value={parentPath} onChange={(event) => setParentPath(event.target.value)} placeholder="C:\Users\...\Projects" /><small>İskele klasörü kendi oluşturur; aynı isimli klasör varsa üzerine yazmaz.</small></label></div>
          {scaffoldError ? <p className="studio-alert error">{scaffoldError}</p> : null}{scaffoldNotice ? <p className="studio-alert success">{scaffoldNotice}</p> : null}
          <div className="studio-create-footer"><p>Oluşturunca proje İskele listene eklenir. Flutter ve Expo için ilgili araçlar gerekir; Expo ilk kurulumda internet kullanır.</p><button type="button" className="btn-primary studio-create" disabled={scaffolding || !projectName.trim() || !selectedTemplate} onClick={onScaffold}>{scaffolding ? 'Proje hazırlanıyor…' : `${selectedTemplate?.title || 'Projeyi'} oluştur`}</button></div>
        </div>
      ) : null}

      {tab === 'files' ? (
        <div className="studio-file-workspace">
          {active && !active.missing ? <button type="button" className="project-check-action" onClick={onRunChecks}>▶  Proje testlerini / kontrolünü çalıştır</button> : null}
          {!active || active.missing ? <div className="studio-empty"><span>⌘</span><h2>Önce bir proje aç</h2><p>Proje sihirbazından yeni proje oluştur veya sol listeden mevcut projeni seç. Sonra klasör ağacından bir dosyaya tıkla.</p><button type="button" className="btn-primary" onClick={() => setTab('create')}>Proje sihirbazını aç</button></div> : <>
              <div className="file-toolbar"><div><span className="studio-live-dot" /><strong>{active.name}</strong><code>{active.path}</code></div><div><button type="button" className="btn-ghost" onClick={() => onInspectProject()} title="Proje yapısını ve önemli başlangıç dosyalarını kontrol et">{checkingProject ? 'Kontrol ediliyor…' : 'Proje yapısını kontrol et'}</button><button type="button" className="btn-ghost" onClick={() => onNewEntry('file')}>＋ Dosya</button><button type="button" className="btn-ghost" onClick={() => onNewEntry('folder')}>＋ Klasör</button><button type="button" className="btn-primary" disabled={!fileDirty || fileLoading} onClick={onSave}>{fileLoading ? 'Kaydediliyor…' : fileDirty ? 'Kaydet  Ctrl+S' : 'Kaydedildi'}</button></div></div>
            {createEntryOpen ? <form className="new-entry-form" onSubmit={(event) => { event.preventDefault(); onCreateEntry(); }}><div><strong>{entryKind === 'folder' ? 'Yeni klasör' : 'Yeni dosya'}</strong><small>Hedef: {selectedPath || active.path}</small></div><input autoFocus value={entryName} onChange={(event) => setEntryName(event.target.value)} placeholder={entryKind === 'folder' ? 'components' : 'App.tsx'} aria-label="Yeni öğe adı" /><button type="submit" className="btn-primary">Oluştur</button><button type="button" className="btn-ghost" onClick={() => setCreateEntryOpen(false)}>İptal</button>{createError ? <p className="studio-alert error">{createError}</p> : null}</form> : null}
            {projectCheck ? <section className="project-check"><header><div><p className="eyebrow">İSKELE · HIZLI YAPI DENETİMİ</p><h2>{projectCheck.title}</h2></div><span>{projectCheck.checks.filter((item) => item.level === 'issue').length ? 'İncele' : 'Temel yapı hazır'}</span></header><div className="check-list">{projectCheck.checks.map((item, index) => <article className={`check-row ${item.level}`} key={`${item.title}-${index}`}><b>{item.level === 'ok' ? '✓' : item.level === 'issue' ? '!' : '·'}</b><div><strong>{item.title}</strong><p>{item.detail}</p></div></article>)}</div></section> : null}
            <div className="file-editor-wrap">{filePath ? <><div className="editor-file-head"><span>⌘</span><strong>{filePath.split(/[\\/]/).pop()}</strong><code>{filePath}</code>{fileDirty ? <em>Kaydedilmemiş değişiklik</em> : null}</div>{fileError ? <p className="studio-alert error">{fileError}</p> : null}{fileConflict ? <p className="studio-alert warning">Bu dosya başka bir editörde değişti. Yerel düzenlemelerini korudum. <button type="button" onClick={onReloadFile}>Diskteki sürümü yükle</button> veya kendi sürümünü kaydet.</p> : null}<textarea className="code-editor" spellCheck="false" value={fileContent} onChange={(event) => setFileContent(event.target.value)} aria-label="Dosya içeriği" /></> : <div className="studio-empty compact-empty"><span>⌘</span><h2>Kod alanın hazır</h2><p>Soldaki klasör ağacında bir dosyaya tıklayarak aç. Dosyayı İskele içinde düzenleyip <kbd>Ctrl+S</kbd> ile kaydedebilir, yeni dosya ve klasör oluşturabilirsin.</p><div className="editor-capabilities"><span>UTF‑8 metin dosyası</span><span>2 MB’a kadar</span><span>Proje klasörü içinde güvenli düzenleme</span></div></div>}</div>
            <div className="file-footer"><span>Hızlı yol</span><button type="button" onClick={() => setTab('ai')}>AI kod ajanına sor ↗</button><span>·</span><button type="button" onClick={() => setTab('create')}>Proje planı</button><span className="file-footer-hint">Kaydedilmemiş dosyada başka dosyaya geçerken uyarılırsın.</span></div>
          </>}
        </div>
      ) : null}

      {tab === 'ai' ? (
        <div className="ai-workspace">
          <section className="ai-setup"><div className="ai-setup-copy"><p className="eyebrow">İSKELE AI · İSTEĞE BAĞLI</p><h2>İskele kod ajanı</h2><p>Projeni inceler, dosyalar oluşturup düzenler, testleri çalıştırır ve hataları sonuçlara göre gidermeye çalışır.</p></div><div className="ai-connect"><label className="studio-field"><span>OpenAI API anahtarı</span><input type="password" autoComplete="off" value={aiKey} onChange={(event) => setAiKey(event.target.value)} placeholder={aiStatus.configured ? 'Anahtar kayıtlı · değiştirmek için yenisini gir' : 'sk-…'} /></label><label className="studio-field"><span>Model</span><input value={aiModel} onChange={(event) => setAiModel(event.target.value)} placeholder="gpt-6.2-sol" /></label><button type="button" className="btn-primary" onClick={onConfigureAi}>{aiStatus.configured ? 'Anahtarı güncelle' : 'AI’ı bağla'}</button>{aiStatus.configured ? <button type="button" className="btn-ghost" onClick={() => onConfigureAi(true)}>Bağlantıyı kes</button> : null}<small>Anahtar İskele’nin yerel sunucusunda yalnızca bu çalışma süresince bellekte tutulur; yeniden başlatınca silinir. İstekler OpenAI Responses API’ye gider.</small></div></section>
          <div className="ai-privacy"><b>Paylaşım kontrolü</b><span>Bir mesaj gönderdiğinde yazdığın soru, seçili proje adı/yolu ve varsa açık dosyanın içeriği AI sağlayıcısına gönderilir. Açık dosya gönderilmesini istemiyorsan dosyayı kapat. API kullanım ücreti hesabına yansıyabilir.</span></div>
          {aiNotice ? <p className="studio-alert success">{aiNotice}</p> : null}{aiError ? <p className="studio-alert error">{aiError}</p> : null}
        <section className="ai-chat"><header><div><span className="ai-avatar">✳</span><div><strong>İskele kod ajanı</strong><small>{active ? `${active.name} projesine bağlı` : 'Genel geliştirme rehberi'} · Türkçe, adım adım</small></div></div><span>{aiStatus.configured ? `● ${aiStatus.model}` : '○ API anahtarı bekleniyor'}</span></header><div className="ai-messages">{aiMessages.length ? aiMessages.map((message, index) => { const draft = message.role === 'assistant' ? extractCodeBlock(message.content) : ''; return <article key={`${message.role}-${index}`} className={`ai-message ${message.role}`}>{message.role === 'assistant' ? <span className="ai-message-mark">✳</span> : null}<div className="ai-message-body"><p>{message.content}</p>{draft && filePath ? <button type="button" className="ai-apply-draft" onClick={() => onApplyAiDraft(draft)}>Kodu editöre aktar ↗</button> : null}</div></article>; }) : <div className="ai-welcome"><span>✳</span><h3>İlk adımı beraber atalım</h3><p>Örneğin: “Bu uygulamayı nereden geliştirmeye başlamalıyım?”, “Bu dosyada ne yanlış?” veya bir terminal hatasını yapıştır.</p><div className="ai-suggestions">{['Proje yapımı incele ve sıradaki adımları söyle', 'Bu teknolojiyle ilk ekranı nasıl kurarım?', 'Bu hatayı basitçe açıkla'].map((item) => <button type="button" key={item} onClick={() => setAiInput(item)}>{item} ↗</button>)}</div></div>}</div><form className="ai-compose" onSubmit={(event) => { event.preventDefault(); onSendAi(); }}><textarea value={aiInput} onChange={(event) => setAiInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onSendAi(); } }} placeholder={aiStatus.configured ? 'Ne geliştirmek veya anlamak istiyorsun?  (Enter gönderir · Shift+Enter yeni satır)' : 'Önce API anahtarını bağla ve bir proje seç'} disabled={!aiStatus.configured || !active || aiSending} rows={3} /><button type="submit" className="btn-primary" disabled={!aiStatus.configured || !active || !aiInput.trim() || aiSending}>{aiSending ? 'Düşünüyor…' : 'Gönder ↑'}</button></form><p className="ai-footnote">AI ajanı seçili projede dosya araçlarını kullanır. Yazma işlemleri proje köküyle sınırlıdır; test çıktıları sohbette görünür.</p></section>
        </div>
      ) : null}
    </section>
  );
}

function TerminalPane({ session, active, epoch, onReady, onInput, onResize, onCopy, className = '', onMaximize, onDropSession }) {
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

  return <div ref={hostRef} className={`term-host ${active ? 'active' : ''} ${className}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData('text/session-id'); if (id && id !== session.id) onDropSession(id, session.id); }}><button type="button" className="terminal-drag" draggable onDragStart={(event) => event.dataTransfer.setData('text/session-id', session.id)} title="Terminali taşımak için sürükle">⠿ {session.command || session.cwd.split(/[\\/]/).pop()}</button><button type="button" className="terminal-pop" onClick={onMaximize}>{className ? 'Geri küçült' : 'Büyüt'}</button></div>;
}

function GitWorkspace({ active, status, loading, busy, error, notice, message, setMessage, remote, setRemote, remoteName, setRemoteName, remoteUrl, setRemoteUrl, github, githubLoading, repositoryName, setRepositoryName, visibility, setVisibility, onRefresh, onRefreshGitHub, onConnectGitHub, onPublishGitHub, onAction }) {
  if (!active) return <div className="git-empty"><h2>Önce bir proje seç</h2><p>Git durumu seçili proje klasörüne göre gösterilir.</p></div>;
  return (
    <section className="git-page">
      <header className="git-head">
        <div><p className="eyebrow">İSKELE · PROJE GİT KONTROLÜ</p><h1>{active.name}</h1><p>{active.path}</p></div>
        <button type="button" className="btn-ghost" onClick={onRefresh} disabled={loading || Boolean(busy)}>{loading ? 'Denetleniyor…' : 'Durumu yenile'}</button>
      </header>
      {error ? <p className="git-alert error">{error}</p> : null}
      {notice ? <p className="git-alert success">{notice}</p> : null}
      {loading && !status ? <p className="git-loading">Git deposu denetleniyor…</p> : null}
      <section className="git-card github-card">
        <div className="github-card-main"><div className="github-account-icon">GH</div><div className="github-account-copy"><p className="eyebrow">HESAP BAĞLANTISI</p><h2>{github?.authenticated ? `GitHub · @${github.login}` : github?.installed ? 'GitHub hesabını bağla' : 'GitHub CLI bulunamadı'}</h2><p>{github?.authenticated ? 'Giriş anahtarı GitHub CLI’de kalır; commit adı ve gizli e-posta yalnız bu projeye yazılır.' : github?.installed ? 'Bir kez tarayıcıda giriş yap; sonra bu projede commit ve gönderim adımlarını İskele tamamlar.' : 'Tek tıkla otomatik GitHub bağlantısı için GitHub CLI kurulumuna ihtiyaç var.'}</p></div><button type="button" className="btn-ghost" disabled={githubLoading || Boolean(busy)} onClick={github?.authenticated ? onRefreshGitHub : onConnectGitHub}>{githubLoading ? 'Kontrol ediliyor…' : github?.authenticated ? 'Hesabı yenile' : github?.installed ? 'GitHub hesabını bağla' : 'GitHub CLI kur'}</button></div>
        {github?.authenticated ? <div className="github-publish-form">
          <label><span>GitHub depo adı</span><input value={repositoryName} onChange={(event) => setRepositoryName(event.target.value)} placeholder={active.name} maxLength={100} /></label>
          <label className="visibility-field"><span>Görünürlük</span><select value={visibility} onChange={(event) => setVisibility(event.target.value)}><option value="private">Özel · yalnızca sen</option><option value="public">Herkese açık</option></select></label>
          {github.repoNameCollision ? <small className="github-collision-note">{github.existingRepository} zaten var ve içerik taşıyor. Varsayılan ad mevcut depoya dokunmamak için değiştirildi.</small> : null}
          <button type="button" className="btn-primary" disabled={Boolean(busy) || !status || !status.gitInstalled || !repositoryName.trim() || (status.isRepo && !status.rootMatchesProject)} onClick={onPublishGitHub}>{busy === 'github-publish' ? 'GitHub’a gönderiliyor…' : 'Depo oluştur · commit et · gönder'}</button>
          <small>Tek tıkla: eksik Git kimliğini bu projeye ayarlar, dosyaları hazırlar, commit oluşturur, `origin` adresini bağlar ve push eder. Uzakta içerik varsa üstüne yazmadan durur.</small>
        </div> : githubLoading ? null : github?.installed ? <p className="github-card-hint">Tıklayınca İskele terminalinde GitHub’ın güvenli tarayıcı giriş akışı açılır. Giriş bitince Git sekmesine dönüp “Hesabı yenile”ye bas.</p> : <p className="github-card-hint">Kurulum komutu terminalde açılır. Kurulum bittikten sonra İskele’yi yeniden başlat.</p>}
      </section>
      {status && !status.gitInstalled ? (
        <div className="git-empty"><span className="git-icon">G</span><h2>Git bulunamadı</h2><p>İskele bu bilgisayarda Git komutunu bulamıyor. Git’i kurup İskele’yi yeniden başlattıktan sonra bu projeyi tekrar denetleyebilirsin.</p></div>
      ) : null}
      {status?.gitInstalled && !status.isRepo ? (
        <div className="git-empty"><span className="git-icon">G</span><h2>Bu proje henüz Git deposu değil</h2><p>Depo başlatmak, klasördeki dosyalar için yerel bir Git geçmişi oluşturur. Henüz hiçbir şey internete gönderilmez.</p><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => onAction('init')}>{busy === 'init' ? 'Başlatılıyor…' : 'Bu projede Git başlat'}</button></div>
      ) : null}
      {status?.isRepo ? (
        <div className="git-content">
          {!status.rootMatchesProject ? <div className="git-alert warning">Bu klasör üst bir deponun içinde: <code>{status.root}</code>. Durumu okuyabilirsin; stage, commit ve push için deponun kök klasörünü İskele’ye ekle.</div> : null}
          <section className="git-overview">
            <div className="git-branch"><span className="git-icon">⑂</span><div><small>ETKİN BRANCH</small><strong>{status.branch}</strong><span>{status.tracking ? `Uzak eşleşme: ${status.tracking}` : 'Uzak branch’e bağlı değil'}</span></div></div>
            <div className="git-counts"><div><strong>{status.changes.length}</strong><span>değişen dosya</span></div><div><strong>{status.stagedCount}</strong><span>commit’e hazır</span></div><div><strong>{status.ahead}</strong><span>push bekliyor</span></div><div><strong>{status.behind}</strong><span>uzaktan geride</span></div></div>
            <div className="git-last"><small>SON COMMIT</small><strong>{status.lastCommit ? status.lastCommit.replace('\t', ' · ') : 'Henüz commit yok'}</strong></div>
          </section>

          <section className="git-card">
            <div className="git-card-head"><div><h2>Uzak depo eşitleme</h2><p>Fetch durumu kontrol eder. Pull değişiklikleri alır. Push commit’lerini gönderir.</p></div><div className="git-action-row"><button type="button" className="btn-ghost" disabled={Boolean(busy) || !status.remotes.length || !status.rootMatchesProject} onClick={() => onAction('fetch')}>{busy === 'fetch' ? 'Alınıyor…' : 'Fetch · kontrol et'}</button><button type="button" className="btn-ghost" disabled={Boolean(busy) || !status.tracking || !status.clean || !status.rootMatchesProject} onClick={() => onAction('pull')}>{busy === 'pull' ? 'Alınıyor…' : 'Pull · değişiklikleri al'}</button><button type="button" className="btn-primary" disabled={Boolean(busy) || !status.tracking || !status.ahead || !status.rootMatchesProject} onClick={() => onAction('push')}>{busy === 'push' ? 'Gönderiliyor…' : `Push · gönder${status.ahead ? ` (${status.ahead})` : ''}`}</button></div></div>
            {status.tracking ? <p className="git-explanation">Bu branch <code>{status.tracking}</code> ile eşleşiyor. Pull yalnızca hızlı ileri alınabiliyorsa çalışır; yerel değişikliklerini ezmez.</p> : status.remotes.length ? <div className="git-first-push"><span><strong>İlk gönderim</strong><small>Branch’i bir uzak depoya bağlar ve commit’lerini gönderir. Remote listesi: {status.remotes.join(', ')}</small></span><select aria-label="Uzak depo seç" value={remote || status.remotes[0]} onChange={(event) => setRemote(event.target.value)}>{status.remotes.map((item) => <option key={item} value={item}>{item}</option>)}</select><button type="button" className="btn-primary" disabled={Boolean(busy) || !status.hasCommit || !status.rootMatchesProject} onClick={() => onAction('publish', { remote: remote || status.remotes[0] })}>{busy === 'publish' ? 'Gönderiliyor…' : 'İlk push ve branch bağlantısı'}</button>{!status.hasCommit ? <small>Önce en az bir commit oluştur.</small> : null}</div> : <div className="git-no-remote"><p className="git-explanation">Bu depoya henüz GitHub gibi bir uzak depo bağlanmamış. Uzak adresini ekleyince İskele burada fetch ve push durumunu izler.</p><form className="git-remote-form" onSubmit={(event) => { event.preventDefault(); onAction('remote-add', { remoteName, remoteUrl }); }}><input value={remoteName} onChange={(event) => setRemoteName(event.target.value)} aria-label="Remote adı" placeholder="origin" /><input value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} aria-label="Uzak depo adresi" placeholder="https://github.com/kullanici/proje.git veya git@github.com:kullanici/proje.git" /><button type="submit" className="btn-ghost" disabled={Boolean(busy) || !remoteName.trim() || !remoteUrl.trim() || !status.rootMatchesProject}>{busy === 'remote-add' ? 'Ekleniyor…' : 'Uzak depo ekle'}</button></form></div>}
            {status.tracking && !status.clean ? <p className="git-blocked-note">Pull, yerel değişiklik varken kapalıdır. Önce değişiklikleri commit et; İskele onları ezmez.</p> : null}
            {status.tracking && status.clean && !status.ahead ? <p className="git-blocked-note">Push edilecek yerel commit yok. Yeni commit oluşturunca Push düğmesi etkinleşir.</p> : null}
          </section>

          <section className="git-card">
            <div className="git-card-head"><div><h2>Dosya değişiklikleri</h2><p>Stage, bir sonraki commit’e hangi değişiklikleri alacağını seçer. Bu işlem dosya içeriğini silmez.</p></div><button type="button" className="btn-ghost" disabled={Boolean(busy) || !status.changes.length || !status.rootMatchesProject} onClick={() => onAction('stage')}>{busy === 'stage' ? 'Hazırlanıyor…' : 'Tüm değişiklikleri hazırla'}</button></div>
            {status.changes.length ? <div className="git-files">{status.changes.map((item) => <div className="git-file" key={`${item.code}:${item.path}`}><code>{item.code}</code><span>{item.path}</span><em className={item.conflict ? 'conflict' : item.untracked ? 'new' : item.staged && item.unstaged ? 'mixed' : item.staged ? 'staged' : 'modified'}>{item.conflict ? 'çakışma' : item.untracked ? 'yeni dosya' : item.staged && item.unstaged ? 'hazır + yeni değişiklik' : item.staged ? 'hazır' : 'değişti'}</em></div>)}</div> : <p className="git-clean">Çalışma ağacı temiz. Commit edilmemiş değişiklik yok.</p>}
          </section>

          <section className="git-card git-commit-card">
            <div><h2>Commit oluştur</h2><p>Commit, hazır durumdaki değişikliklerin yerel bir kayıt noktasıdır. Push yapana kadar uzak depoya gitmez. GitHub hesabın bağlıysa eksik yazar bilgisi bu proje için otomatik ayarlanır.</p></div>
            <form onSubmit={(event) => { event.preventDefault(); onAction('commit'); }}><input maxLength={200} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Örn. Tarayıcı başlatma hatasını düzelt" aria-label="Commit mesajı" /><button type="submit" className="btn-primary" disabled={Boolean(busy) || !status.stagedCount || !message.trim() || !status.rootMatchesProject}>{busy === 'commit' ? 'Kaydediliyor…' : 'Commit et'}</button></form>
          </section>

          <details className="git-guide"><summary>Git’i kısaca öğren</summary><div className="git-guide-grid"><p><strong>Değişiklik</strong> Bilgisayarındaki dosya farkıdır; henüz Git kaydına eklenmemiş olabilir.</p><p><strong>Stage / hazırla</strong> Bir sonraki commit’e dahil edilecek dosyaları seçer. “Tüm değişiklikleri hazırla” hepsini seçer.</p><p><strong>Commit</strong> Seçilen değişiklikleri açıklamalı, yerel bir kayıt noktasına dönüştürür.</p><p><strong>Push</strong> Yerel commit’leri GitHub gibi bağlı uzak depoya gönderir.</p><p><strong>Fetch</strong> Uzak branch’lerde yeni kayıt var mı diye kontrol eder; dosyalarını değiştirmez.</p><p><strong>Pull</strong> Uzak commit’leri alır. İskele çakışma çıkarmamak için yalnız hızlı ileri alınabilen durumda çalıştırır.</p></div></details>
        </div>
      ) : null}
    </section>
  );
}

export default function App() {
  const [projects, setProjects] = useState([]);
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
  const [page, setPage] = useState('projects');
  const [focusStudio, setFocusStudio] = useState(true);
  const [collapsed, setCollapsed] = useState(() => ({ projects: false, tree: false, inspector: false }));
  const [terminalLayout, setTerminalLayout] = useState(() => localStorage.getItem('iskele-terminal-layout') || 'tabs');
  const [terminalMaximized, setTerminalMaximized] = useState(null);
  const [terminalOrder, setTerminalOrder] = useState(() => { try { return JSON.parse(localStorage.getItem('iskele-terminal-order') || '[]'); } catch { return []; } });
  const reorderTerminals = (from, to) => setTerminalOrder((current) => {
    const ids = [...new Set([...current, ...sessions.map((session) => session.id)])];
    const next = ids.filter((id) => id !== from);
    next.splice(Math.max(0, next.indexOf(to)), 0, from);
    localStorage.setItem('iskele-terminal-order', JSON.stringify(next));
    return next;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [panelWidths, setPanelWidths] = useState(() => { try { return { projects: 240, tree: 272, inspector: 312, ...JSON.parse(localStorage.getItem('iskele-panel-widths') || '{}') }; } catch { return { projects: 240, tree: 272, inspector: 312 }; } });
  const panelDrag = useRef(null);
  const beginPanelResize = (event, name) => {
    if (window.innerWidth <= 950) return;
    event.preventDefault();
    panelDrag.current = { name, startX: event.clientX, width: panelWidths[name] };
    const move = (next) => {
      if (!panelDrag.current) return;
      const { name: target, startX, width } = panelDrag.current;
      const direction = target === 'inspector' ? -1 : 1;
      const value = Math.max(150, Math.min(520, width + (next.clientX - startX) * direction));
      setPanelWidths((old) => ({ ...old, [target]: value }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      panelDrag.current = null;
      setPanelWidths((current) => { localStorage.setItem('iskele-panel-widths', JSON.stringify(current)); return current; });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  };
  const [platforms, setPlatforms] = useState([]);
  const [platformFilter, setPlatformFilter] = useState('all');
  const [commandSearch, setCommandSearch] = useState('');
  const [editorProjects, setEditorProjects] = useState([]);
  const [discovering, setDiscovering] = useState(false);
  const [diskProjects, setDiskProjects] = useState([]);
  const [searchingDisk, setSearchingDisk] = useState(false);
  const librarySearchRef = useRef(null);
  const projectSearchRef = useRef(null);
  const [projectSearch, setProjectSearch] = useState('');
  const [gitStatus, setGitStatus] = useState(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [gitBusy, setGitBusy] = useState('');
  const [gitError, setGitError] = useState('');
  const [gitNotice, setGitNotice] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [gitRemote, setGitRemote] = useState('');
  const [gitRemoteName, setGitRemoteName] = useState('origin');
  const [gitRemoteUrl, setGitRemoteUrl] = useState('');
  const [githubInfo, setGithubInfo] = useState(null);
  const [githubLoading, setGithubLoading] = useState(false);
  const [githubRepositoryName, setGithubRepositoryName] = useState('');
  const [githubVisibility, setGithubVisibility] = useState('private');
  const [studioTab, setStudioTab] = useState('create');
  const [templates, setTemplates] = useState([]);
  const [templateId, setTemplateId] = useState('expo-ts');
  const [projectName, setProjectName] = useState('');
  const [projectGoal, setProjectGoal] = useState('');
  const [targetPlatform, setTargetPlatform] = useState('Android ve iOS');
  const [parentPath, setParentPath] = useState('');
  const [scaffolding, setScaffolding] = useState(false);
  const [scaffoldError, setScaffoldError] = useState('');
  const [scaffoldNotice, setScaffoldNotice] = useState('');
  const [studioFilePath, setStudioFilePath] = useState('');
  const [studioFileContent, setStudioFileContent] = useState('');
  const [savedFileContent, setSavedFileContent] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState('');
  const [fileConflict, setFileConflict] = useState(false);
  const [createEntryOpen, setCreateEntryOpen] = useState(false);
  const [entryName, setEntryName] = useState('');
  const [entryKind, setEntryKind] = useState('file');
  const [createEntryError, setCreateEntryError] = useState('');
  const [aiStatus, setAiStatus] = useState({ configured: false, model: 'gpt-6.2-sol' });
  const [aiKey, setAiKey] = useState('');
  const [aiModel, setAiModel] = useState('gpt-6.2-sol');
  const [aiNotice, setAiNotice] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiMessages, setAiMessages] = useState([]);
  const [aiInput, setAiInput] = useState('');
  const [aiSending, setAiSending] = useState(false);
  const [projectCheck, setProjectCheck] = useState(null);
  const [checkingProject, setCheckingProject] = useState(false);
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
  const fileDirty = studioFileContent !== savedFileContent;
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
    api('/api/editor-projects').then(async (data) => {
      const folders = data.folders || [];
      setEditorProjects(folders);
      if (folders.length) {
        const imported = await api('/api/projects/import', { method: 'POST', body: JSON.stringify({ paths: folders.map((folder) => folder.path) }) });
        setProjects(imported.projects || []);
      } else {
        const current = await api('/api/projects');
        setProjects(current.projects || []);
      }
    }).catch((err) => api('/api/projects').then((data) => setProjects(data.projects || [])).catch(() => setFormError(err.message)));
    api('/api/catalog').then((data) => setPlatforms(data.platforms || [])).catch(() => {});
    api('/api/studio/templates').then((data) => {
      setTemplates(data.templates || []);
      setParentPath(data.defaultParent || '');
    }).catch(() => {});
    api('/api/ai/status').then((data) => {
      setAiStatus(data);
      setAiModel(data.model || 'gpt-6.2-sol');
    }).catch(() => {});
    api('/api/tools').then((data) => setTools(data.tools || [])).catch(() => {}).finally(() => setToolsLoaded(true));
    const timer = setInterval(() => setTick((value) => value + 1), 700);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPage('catalog');
        requestAnimationFrame(() => librarySearchRef.current?.focus());
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setPage('projects');
        requestAnimationFrame(() => projectSearchRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  useEffect(() => {
    const query = projectSearch.trim();
    if (query.length < 2) {
      setDiskProjects([]);
      setSearchingDisk(false);
      return undefined;
    }
    let cancelled = false;
    setSearchingDisk(true);
    const timer = setTimeout(() => {
      api(`/api/discover-projects?q=${encodeURIComponent(query)}`)
        .then((data) => { if (!cancelled) setDiskProjects(data.projects || []); })
        .catch(() => { if (!cancelled) setDiskProjects([]); })
        .finally(() => { if (!cancelled) setSearchingDisk(false); });
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [projectSearch]);

  useEffect(() => {
    if (page !== 'git' || !active) return undefined;
    let cancelled = false;
    setGitStatus(null);
    setGitLoading(true);
    setGitError('');
    api(`/api/git/status?projectId=${encodeURIComponent(active.id)}`)
      .then((data) => {
        if (!cancelled) {
          setGitStatus(data.status);
          setGitRemote(data.status.remotes?.[0] || '');
        }
      })
      .catch((err) => { if (!cancelled) setGitError(err.message); })
      .finally(() => { if (!cancelled) setGitLoading(false); });
    return () => { cancelled = true; };
  }, [page, active?.id]);

  useEffect(() => {
    if (page !== 'git' || !active) return undefined;
    let cancelled = false;
    setGithubLoading(true);
    api(`/api/github/status?projectId=${encodeURIComponent(active.id)}`)
      .then((data) => {
        if (!cancelled) {
          setGithubInfo(data);
          setGithubRepositoryName((current) => current === repoSlug(active.name) ? (data.repoNameSuggestion || current) : current);
        }
      })
      .catch(() => { if (!cancelled) setGithubInfo({ installed: false, authenticated: false }); })
      .finally(() => { if (!cancelled) setGithubLoading(false); });
    return () => { cancelled = true; };
  }, [page, active?.id]);

  useEffect(() => {
    if (active?.name) setGithubRepositoryName(repoSlug(active.name));
  }, [active?.id]);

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

  const loadTree = useCallback(async (dir, force = false) => {
    if (loading.current.has(dir) || (!force && tree[dir])) return;
    loading.current.add(dir);
    try {
      const data = await api(`/api/tree?path=${encodeURIComponent(dir)}`);
      setTree((current) => {
        const entries = data.entries || [];
        return JSON.stringify(current[dir]) === JSON.stringify(entries) ? current : { ...current, [dir]: entries };
      });
    } catch {
      setTree((current) => ({ ...current, [dir]: [] }));
    } finally {
      loading.current.delete(dir);
    }
  }, [tree]);

  useEffect(() => {
    for (const dir of expanded) {
      if (!tree[dir]) loadTree(dir);
    }
  }, [expanded, tree, loadTree]);

  useEffect(() => {
    if (!active || !['projects', 'studio'].includes(page)) return undefined;
    const timer = setInterval(() => {
      for (const dir of expanded) loadTree(dir, true);
    }, 4000);
    return () => clearInterval(timer);
  }, [active?.id, page, expanded, loadTree]);

  useEffect(() => {
    if (!active || page !== 'studio' || studioTab !== 'files' || !studioFilePath) return undefined;
    let cancelled = false;
    const syncFile = async () => {
      try {
        const result = await api(`/api/file?projectId=${encodeURIComponent(active.id)}&path=${encodeURIComponent(studioFilePath)}`);
        if (cancelled || result.content === savedFileContent) return;
        if (!fileDirty) {
          setStudioFileContent(result.content);
          setSavedFileContent(result.content);
          setFileConflict(false);
        } else {
          setFileConflict(true);
        }
      } catch {
        /* Ağaç yenileme sırasında silinen dosyanın uyarısı kullanıcı eyleminde gösterilir. */
      }
    };
    const timer = setInterval(syncFile, 1800);
    return () => { cancelled = true; clearInterval(timer); };
  }, [active?.id, page, studioTab, studioFilePath, fileDirty, savedFileContent]);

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
    setStudioFilePath('');
    setStudioFileContent('');
    setSavedFileContent('');
    setFileError('');
    setFileConflict(false);
    setProjectCheck(null);
    setCreateEntryOpen(false);
  }, [active?.id]);

  useEffect(() => {
    const onSaveShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && page === 'studio' && studioTab === 'files' && studioFilePath) {
        event.preventDefault();
        saveStudioFile();
      }
    };
    window.addEventListener('keydown', onSaveShortcut);
    return () => window.removeEventListener('keydown', onSaveShortcut);
  }, [page, studioTab, studioFilePath, studioFileContent, savedFileContent, active?.id, fileLoading]);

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
    if (fileDirty && !window.confirm('Kod alanında kaydedilmemiş değişiklik var. Proje değiştirince kaybolabilir. Yine de devam edeyim mi?')) return;
    setFormError('');
    const data = await api('/api/projects', { method: 'POST', body: JSON.stringify({ path: folder }) });
    setProjects(data.projects);
    setActiveId(data.project.id);
    showToast(data.existed ? 'Bu klasör zaten listede' : 'Proje eklendi');
  }

  async function pickFolder() {
    if (fileDirty && !window.confirm('Kod alanında kaydedilmemiş değişiklik var. Proje değiştirince kaybolabilir. Yine de devam edeyim mi?')) return;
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
    if (active?.id === id && fileDirty && !window.confirm('Bu projede kaydedilmemiş dosya değişikliği var. Projeyi listeden kaldırayım mı?')) return;
    const data = await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setProjects(data.projects);
    setPendingRemove(null);
    showToast('Proje listeden kalktı');
  }

  function selectProject(id) {
    if (id === active?.id) return;
    if (fileDirty && !window.confirm('Kod alanında kaydedilmemiş değişiklik var. Proje değiştirince kaybolabilir. Yine de devam edeyim mi?')) return;
    setActiveId(id);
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

  async function discoverEditorProjects() {
    setDiscovering(true);
    try {
      const data = await api('/api/editor-projects?fresh=1');
      setEditorProjects(data.folders || []);
      showToast(`${(data.folders || []).length} editör klasörü bulundu`);
    } catch (err) { showToast(err.message); }
    finally { setDiscovering(false); }
  }

  async function importEditorProjects() {
    const pending = editorProjects.filter((folder) => !projects.some((project) => norm(project.path) === norm(folder.path)));
    if (!pending.length) { showToast('Yeni klasör bulunamadı'); return; }
    try {
      const data = await api('/api/projects/import', { method: 'POST', body: JSON.stringify({ paths: pending.map((folder) => folder.path) }) });
      setProjects(data.projects || []);
      const addedCount = (data.imported || []).filter((item) => !item.existed).length;
      showToast(data.rejected?.length ? `${addedCount} eklendi, ${data.rejected.length} klasör atlandı` : `${addedCount} proje İskele’ye eklendi`);
    } catch (err) { showToast(err.message); }
  }

  async function createStudioProject() {
    if (fileDirty && !window.confirm('Kod alanında kaydedilmemiş değişiklik var. Yeni projeye geçince kaybolabilir. Yine de devam edeyim mi?')) return;
    setScaffoldError('');
    setScaffoldNotice('');
    setScaffolding(true);
    try {
      const result = await api('/api/scaffold', {
        method: 'POST',
        body: JSON.stringify({ templateId, name: projectName, parentPath, goal: projectGoal, platform: targetPlatform }),
      });
      setProjects(result.projects || []);
      setActiveId(result.project.id);
      setPage('studio');
      setStudioTab('files');
      setStudioFilePath('');
      setFileConflict(false);
      setProjectCheck(null);
      setScaffoldNotice(`${result.template} projesi oluşturuldu ve İskele’ye eklendi: ${result.path}`);
      showToast('Yeni proje hazır');
    } catch (err) {
      setScaffoldError(err.message);
    } finally {
      setScaffolding(false);
    }
  }

  async function openStudioFile(filePath) {
    if (!active || active.missing) return;
    if (fileDirty && !window.confirm('Bu dosyada kaydedilmemiş değişiklik var. Değişiklikleri bırakıp başka dosyayı açayım mı?')) return;
    setFileLoading(true);
    setFileError('');
    try {
      const result = await api(`/api/file?projectId=${encodeURIComponent(active.id)}&path=${encodeURIComponent(filePath)}`);
      setStudioFilePath(result.path);
      setStudioFileContent(result.content);
      setSavedFileContent(result.content);
      setFileConflict(false);
      setPage('studio');
      setStudioTab('files');
    } catch (err) {
      setFileError(err.message);
      setPage('studio');
      setStudioTab('files');
    } finally {
      setFileLoading(false);
    }
  }

  async function saveStudioFile() {
    if (!active || !studioFilePath || !fileDirty || fileLoading) return;
    if (fileConflict && !window.confirm('Açık dosya başka bir editörde değişmiş. Kaydedersen disk üzerindeki o değişikliği kendi metninle değiştireceksin. Devam edeyim mi?')) return;
    setFileLoading(true);
    setFileError('');
    try {
      await api('/api/file', {
        method: 'PUT',
        body: JSON.stringify({ projectId: active.id, path: studioFilePath, content: studioFileContent }),
      });
      setSavedFileContent(studioFileContent);
      setFileConflict(false);
      showToast('Dosya kaydedildi');
    } catch (err) {
      setFileError(err.message);
    } finally {
      setFileLoading(false);
    }
  }

  function openCreateEntry(kind) {
    setEntryKind(kind);
    setEntryName('');
    setCreateEntryError('');
    setCreateEntryOpen(true);
  }

  async function createStudioEntry() {
    if (!active) return;
    setCreateEntryError('');
    try {
      const result = await api('/api/file', {
        method: 'POST',
        body: JSON.stringify({ projectId: active.id, parentPath: selectedPath || active.path, name: entryName, kind: entryKind }),
      });
      setCreateEntryOpen(false);
      setEntryName('');
      refreshTree();
      if (result.kind === 'file') await openStudioFile(result.path);
      else showToast('Klasör oluşturuldu');
    } catch (err) {
      setCreateEntryError(err.message);
    }
  }

  async function inspectActiveProject() {
    if (!active) return;
    setCheckingProject(true);
    setProjectCheck(null);
    try {
      const result = await api(`/api/project/inspect?projectId=${encodeURIComponent(active.id)}`);
      setProjectCheck(result);
    } catch (err) {
      setFileError(err.message);
    } finally {
      setCheckingProject(false);
    }
  }

  async function runProjectChecks() {
    if (!active || active.missing) return;
    let command = active.kind === 'flutter' ? 'flutter test' : '';
    if (!command) {
      try {
        const packageFile = await api(`/api/file?projectId=${encodeURIComponent(active.id)}&path=package.json`);
        const scripts = JSON.parse(packageFile.content).scripts || {};
        command = scripts.test ? 'npm test' : scripts.check ? 'npm run check' : scripts.lint ? 'npm run lint' : '';
      } catch { /* Project does not have a Node package manifest. */ }
    }
    if (!command) { showToast('Test komutu bulunamadı · AI’dan proje için test planı iste'); return; }
    setPage('projects');
    runCommand({ command, cwd: active.path, label: 'Proje doğrulaması', about: 'Proje testleri' });
  }

  async function configureAi(disconnect = false) {
    setAiError('');
    setAiNotice('');
    try {
      const result = await api('/api/ai/configure', {
        method: 'POST',
        body: JSON.stringify({ apiKey: disconnect ? '' : aiKey, model: aiModel }),
      });
      setAiStatus(result);
      setAiModel(result.model || aiModel);
      setAiKey('');
      setAiNotice(disconnect ? 'AI bağlantısı kesildi.' : 'AI kod ajanı bu sunucu oturumu için bağlandı.');
    } catch (err) {
      setAiError(err.message);
    }
  }

  async function sendAiMessage() {
    const text = aiInput.trim();
    if (!text || !aiStatus.configured || aiSending) return;
    if (fileDirty) {
      if (!window.confirm('Kod ajanı disk üzerindeki proje dosyalarıyla çalışır. Açık dosyadaki kaydedilmemiş değişiklikleri önce kaydedeyim mi?')) return;
      try {
        await api('/api/file', { method: 'PUT', body: JSON.stringify({ projectId: active.id, path: studioFilePath, content: studioFileContent }) });
        setSavedFileContent(studioFileContent);
        setFileConflict(false);
      } catch (error) { setAiError(error.message); return; }
    }
    const nextMessages = [...aiMessages, { role: 'user', content: text }];
    setAiMessages(nextMessages);
    setAiInput('');
    setAiSending(true);
    setAiError('');
    try {
      const result = await api('/api/ai/agent', {
        method: 'POST',
        body: JSON.stringify({
          projectId: active?.id || '',
          messages: nextMessages.slice(-10),
        }),
      });
      if (studioFilePath) {
        try {
          const fresh = await api(`/api/file?projectId=${encodeURIComponent(active.id)}&path=${encodeURIComponent(studioFilePath)}`);
          setStudioFileContent(fresh.content);
          setSavedFileContent(fresh.content);
        } catch { /* Agent may have deleted or renamed the open file. */ }
      }
      refreshTree();
      const activity = (result.steps || []).map((step) => {
        const action = ({ list_project_files: 'Dosyaları inceledi', search_project: 'Kod içinde aradı', read_project_file: 'Dosya okudu', write_project_file: 'Dosyayı yazdı', create_project_directory: 'Klasör oluşturdu', delete_project_file: 'Dosyayı sildi', get_project_diff: 'Git farklarını inceledi', inspect_project: 'Proje yapısını kontrol etti', run_project_check: 'Kontrol çalıştırdı' })[step.tool] || step.tool;
        const output = step.result ? `\n${step.result.slice(0, 1800)}` : '';
        return `${step.status === 'done' ? '✓' : '!' } ${action}${step.detail ? ` · ${step.detail}` : ''}${step.status === 'error' ? ` · ${step.detail}` : ''}${output}`;
      }).join('\n');
      setAiMessages((current) => [...current, { role: 'assistant', content: `${activity ? `İskele araçları\n${activity}\n\n` : ''}${result.text}` }]);
    } catch (err) {
      setAiError(err.message);
    } finally {
      setAiSending(false);
    }
  }

  function applyAiDraft(content) {
    if (!active || !studioFilePath || fileLoading) return;
    if (!window.confirm(`AI taslağı ${studioFilePath} dosyasının tamamını değiştirecek ve diske kaydedecek. Devam edeyim mi?`)) return;
    setFileLoading(true);
    setFileError('');
    api('/api/file', { method: 'PUT', body: JSON.stringify({ projectId: active.id, path: studioFilePath, content }) })
      .then(() => { setStudioFileContent(content); setSavedFileContent(content); setFileConflict(false); showToast('AI değişikliği kaydedildi · proje doğrulaması başlıyor'); runProjectChecks(); })
      .catch((err) => setFileError(err.message))
      .finally(() => setFileLoading(false));
  }

  function useLibraryCommand(item) {
    const canRun = /^[\w.\-@/\\:,= ]+$/.test(item.command);
    if (active && !active.missing && canRun) {
      runCommand({ ...item, cwd: active.path });
      return;
    }
    copyText(item.command, 'Komut panoya kopyalandı');
  }

  async function refreshGitHub() {
    if (!active) return;
    setGithubLoading(true);
    try {
      const data = await api(`/api/github/status?projectId=${encodeURIComponent(active.id)}`);
      setGithubInfo(data);
      if (!githubRepositoryName) setGithubRepositoryName(data.repoNameSuggestion || active.name);
    } catch (err) {
      setGitError(err.message);
    } finally {
      setGithubLoading(false);
    }
  }

  function connectGitHub() {
    if (!active) return;
    setPage('projects');
    const command = githubInfo?.installed
      ? 'gh auth login --hostname github.com --git-protocol https --web'
      : 'winget install --id GitHub.cli --exact';
    runCommand({ command, cwd: active.path });
    showToast(githubInfo?.installed ? 'GitHub giriş terminali açılıyor; işlemi tamamlayınca Git sekmesini yenile' : 'GitHub CLI kurulum terminali açılıyor');
  }

  async function publishToGitHub() {
    if (!active || !githubInfo?.authenticated || gitBusy) return;
    const visibilityLabel = githubVisibility === 'public' ? 'HERKESE AÇIK' : 'ÖZEL';
    const remoteNote = gitStatus?.remotes?.length ? `\nMevcut remote ayarı: ${gitStatus.remotes.join(', ')}. origin yeni depoya bağlanacak.` : '';
    const confirmText = `GitHub’da ${githubInfo.login}/${githubRepositoryName} adlı ${visibilityLabel} depo oluşturulacak. İskele dosyaları hazırlar, eksik kimliği yalnız bu projeye ayarlar, commit oluşturur ve push eder.${remoteNote}\n\n${githubVisibility === 'public' ? 'Bu depodaki kod herkese görünür olacak.' : 'Kod özel depoda kalacak.'}\nDevam edeyim mi?`;
    if (!window.confirm(confirmText)) return;
    setGitBusy('github-publish');
    setGitError('');
    setGitNotice('');
    try {
      const data = await api('/api/github/publish', {
        method: 'POST',
        body: JSON.stringify({ projectId: active.id, repositoryName: githubRepositoryName, visibility: githubVisibility, message: commitMessage }),
      });
      setGitStatus(data.status);
      setCommitMessage('');
      setGitNotice(`${data.repository} deposu oluşturuldu ve ${data.visibility === 'public' ? 'herkese açık' : 'özel'} olarak gönderildi: ${data.repositoryUrl}`);
      await refreshGitHub();
    } catch (err) {
      setGitError(err.message);
      try {
        const latest = await api(`/api/git/status?projectId=${encodeURIComponent(active.id)}`);
        setGitStatus(latest.status);
      } catch { /* İlk hata görünür kalır. */ }
    } finally {
      setGitBusy('');
    }
  }

  async function refreshGit() {
    if (!active) return;
    setGitLoading(true);
    setGitError('');
    try {
      const data = await api(`/api/git/status?projectId=${encodeURIComponent(active.id)}`);
      setGitStatus(data.status);
      if (!gitRemote && data.status.remotes?.length) setGitRemote(data.status.remotes[0]);
    } catch (err) { setGitError(err.message); }
    finally { setGitLoading(false); }
  }

  async function performGitAction(action, details = {}) {
    if (!active || gitBusy) return;
    setGitBusy(action);
    setGitError('');
    setGitNotice('');
    try {
      const data = await api('/api/git/action', {
        method: 'POST',
        body: JSON.stringify({ projectId: active.id, action, message: commitMessage, ...details }),
      });
      setGitStatus(data.status);
      if (action === 'commit') setCommitMessage('');
      const notices = {
        init: 'Git deposu oluşturuldu.',
        stage: 'Dosyalar commit için hazırlandı.',
        commit: 'Commit yerel Git geçmişine kaydedildi.',
        fetch: 'Uzak depo kontrol edildi.',
        pull: 'Uzak değişiklikler güvenli şekilde alındı.',
        push: 'Commit’ler uzak depoya gönderildi.',
        publish: 'Branch uzak depoya gönderildi ve eşleştirildi.',
      'remote-add': 'Uzak depo eklendi. İstersen ilk commit’ten sonra push yapabilirsin.',
      };
      setGitNotice(notices[action] || 'Git işlemi tamamlandı.');
      if (data.status.remotes?.length && !gitRemote) setGitRemote(data.status.remotes[0]);
    } catch (err) {
      setGitError(err.message);
      try {
        const latest = await api(`/api/git/status?projectId=${encodeURIComponent(active.id)}`);
        setGitStatus(latest.status);
      } catch { /* ilk hata görünür kalır */ }
    } finally { setGitBusy(''); }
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
    if (terminalLayout === 'grid' && terminalOrder.length) {
      const ai = terminalOrder.indexOf(a.id), bi = terminalOrder.indexOf(b.id);
      if (ai !== bi) return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
    }
    if (a.running !== b.running) return a.running ? -1 : 1;
    return b.createdAt - a.createdAt;
  });
  const activeConflict = activeSession ? (cwdCount.get(norm(activeSession.cwd)) || 0) > 1 : false;
  const projectNeedle = projectSearch.trim().toLocaleLowerCase('tr');
  const visibleProjects = projects.filter((project) => !projectNeedle || [project.name, project.path, project.kind].join(' ').toLocaleLowerCase('tr').includes(projectNeedle));
  const visibleEditorProjects = editorProjects.filter((folder) => !projectNeedle || [folder.name, folder.path, ...(folder.editors || [])].join(' ').toLocaleLowerCase('tr').includes(projectNeedle));
  const newEditorProjectCount = editorProjects.filter((folder) => !projects.some((project) => norm(project.path) === norm(folder.path))).length;
  const filteredPlatforms = platforms.filter((item) => platformFilter === 'all' || item.id === platformFilter);
  const searchNeedle = commandSearch.trim().toLocaleLowerCase('tr');
  const visiblePlatforms = filteredPlatforms.map((item) => ({
    ...item,
    commands: item.commands.filter((command) => !searchNeedle || [item.name, item.family, item.summary, command.label, command.command, command.about, command.tags].join(' ').toLocaleLowerCase('tr').includes(searchNeedle)),
  })).filter((item) => !searchNeedle || item.commands.length || [item.name, item.family, item.summary].join(' ').toLocaleLowerCase('tr').includes(searchNeedle));

  return (
    <div className={`app ${page === 'studio' && focusStudio ? 'studio-focus' : ''} ${Object.entries(collapsed).filter(([, value]) => value).map(([key]) => `panel-${key}-collapsed`).join(' ')}`} style={{ '--projects-width': `${panelWidths.projects}px`, '--tree-width': `${panelWidths.tree}px`, '--inspector-width': `${panelWidths.inspector}px` }}>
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
        <nav className="top-nav" aria-label="Ana bölümler">
          <button type="button" className={page === 'projects' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('projects')}>Projeler & terminaller</button>
          <button type="button" className={page === 'studio' ? 'nav-item active' : 'nav-item'} onClick={() => { setPage('studio'); setStudioTab('create'); }}>Atölye</button>
          <button type="button" className={page === 'git' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('git')}>Git</button>
          <button type="button" className={page === 'catalog' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('catalog')}>Komut kütüphanesi <span>{platforms.length}</span></button>
        </nav>
        <div className="settings-wrap"><button type="button" className="focus-toggle" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((value) => !value)}>Görünüm ayarları ▾</button>{settingsOpen ? <div className="settings-menu"><strong>Çalışma alanı</strong><label><input type="checkbox" checked={focusStudio} onChange={(event) => setFocusStudio(event.target.checked)} /> Atölye odak görünümü</label><label><input type="checkbox" checked={!collapsed.projects} onChange={() => setCollapsed((s) => ({ ...s, projects: !s.projects }))} /> Projeler paneli</label><label><input type="checkbox" checked={!collapsed.tree} onChange={() => setCollapsed((s) => ({ ...s, tree: !s.tree }))} /> Dosya ağacı</label><label><input type="checkbox" checked={!collapsed.inspector} onChange={() => setCollapsed((s) => ({ ...s, inspector: !s.inspector }))} /> Durum paneli</label><span>Terminal düzeni</span><button type="button" className="btn-ghost" onClick={() => { const next = terminalLayout === 'grid' ? 'tabs' : 'grid'; setTerminalLayout(next); localStorage.setItem('iskele-terminal-layout', next); }}>Sekmeler / Izgara · {terminalLayout === 'grid' ? 'Izgara' : 'Sekmeler'}</button></div> : null}</div>
        {ptyError ? <p className="banner">Terminal katmanı kurulamadı. {ptyError}</p> : null}
        <div className="top-meta">
          <span className={online ? 'pill ok' : 'pill bad'}>{online ? 'bağlı' : 'yeniden bağlanıyor'}</span>
          <span className="pill">{projects.length} proje</span>
        </div>
      </header>

      <aside className="projects">
        <button type="button" className="resize-handle" aria-label="Projeler paneli genişliğini değiştir" onPointerDown={(event) => beginPanelResize(event, 'projects')} />
        <h2 className="section-label">Projeler <button type="button" className="panel-toggle" onClick={() => setCollapsed((s) => ({ ...s, projects: !s.projects }))}>{collapsed.projects ? 'Aç' : 'Daralt'}</button></h2>
        <div className="pad stack">
          <button type="button" className="btn-primary" disabled={busyPick} onClick={pickFolder}>
            {busyPick ? 'Klasör seçiliyor' : 'Klasör ekle'}
          </button>
          <button type="button" className="btn-ghost" onClick={() => { setPage('studio'); setStudioTab('create'); }}>＋ Yeni proje oluştur</button>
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
          <label className="project-search"><span>⌕</span><input ref={projectSearchRef} value={projectSearch} onChange={(event) => setProjectSearch(event.target.value)} placeholder="Projelerde ara…" aria-label="Projelerde ara" /><kbd>Ctrl F</kbd>{projectSearch ? <button type="button" aria-label="Aramayı temizle" onClick={() => setProjectSearch('')}>×</button> : null}</label>
          {formError ? <p className="form-error">{formError}</p> : null}
        </div>
        <div className="project-list grow">
          {projects.length === 0 ? (
            <div className="empty-side">
              <h2>Liste boş</h2>
              <p>Proje ekle ile klasör seç. Her proje yanda ayrı satır olur. İstediğin kadar ekleyebilirsin.</p>
            </div>
          ) : visibleProjects.length === 0 ? <p className="empty-mini pad">“{projectSearch}” için proje bulunamadı.</p> : visibleProjects.map((project) => (
            <div key={project.id} className={project.id === activeId ? 'project-row active' : 'project-row'}>
              <button type="button" className="project" onClick={() => selectProject(project.id)}>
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
        <div className="editor-discovery">
          <div className="discovery-heading"><h2 className="section-label">Editörler · {editorProjects.length} bulundu</h2><button type="button" className="icon-btn" title="Editörleri yeniden tara" onClick={discoverEditorProjects}>{discovering ? '…' : '↻'}</button></div>
          <label className="project-search editor-search"><span>⌕</span><input value={projectSearch} onChange={(event) => setProjectSearch(event.target.value)} placeholder="Projelerde ara…" aria-label="Editör projelerinde ara" />{projectSearch ? <button type="button" aria-label="Aramayı temizle" onClick={() => setProjectSearch('')}>×</button> : null}</label>
          {editorProjects.length > 0 ? <button type="button" className="btn-ghost import-all" onClick={importEditorProjects}>Yeni projeleri al ({newEditorProjectCount})</button> : <p className="note pad">Desteklenen editörlerin son açtığı klasörleri tara.</p>}
          {projectNeedle.length >= 2 ? (
            <div className="disk-project-results">
              <h3>{searchingDisk ? 'Diskte aranıyor…' : `Diskte bulunanlar · ${diskProjects.length}`}</h3>
              {diskProjects.map((project) => {
                const existing = projects.some((item) => norm(item.path) === norm(project.path));
                return <div className="disk-project-row" key={project.path}><span className={`badge ${project.kind}`}>{badge(project.kind)}</span><span className="project-copy"><strong>{project.name}</strong><span title={project.path}>{project.path}</span></span>{existing ? <em>listede</em> : <button type="button" className="text-btn" onClick={() => addPath(project.path).catch((err) => setFormError(err.message))}>Ekle</button>}</div>;
              })}
              {!searchingDisk && diskProjects.length === 0 ? <p className="empty-mini">Eşleşen proje bulunamadı.</p> : null}
            </div>
          ) : null}
        </div>
        {visibleEditorProjects.length > 0 ? (
          <>
            <h2 className="section-label">Son açılan klasörler</h2>
            <div className="cursor-list">
              {visibleEditorProjects.map((folder) => {
                const existing = projects.find((project) => norm(project.path) === norm(folder.path));
                return (
                  <button
                    key={folder.path}
                    type="button"
                    className="cursor-item"
                    onClick={() => (existing ? selectProject(existing.id) : addPath(folder.path).catch((err) => setFormError(err.message)))}
                  >
                    <span className="project-copy">
                      <strong>{folder.name}</strong>
                    <span>{folder.editors?.join(', ') || 'Kod editörü'} · {folder.path}</span>
                    </span>
                    <em>{existing ? 'listede' : 'ekle'}</em>
                  </button>
                );
              })}
            </div>
          </>
        ) : projectNeedle && editorProjects.length > 0 ? <p className="empty-mini pad">Editör klasörlerinde eşleşme yok.</p> : null}
      </aside>

      <aside className="tree">
        <button type="button" className="resize-handle" aria-label="Dosya ağacı genişliğini değiştir" onPointerDown={(event) => beginPanelResize(event, 'tree')} />
        <h2 className="section-label">Dosya ağacı <button type="button" className="panel-toggle" onClick={() => setCollapsed((s) => ({ ...s, tree: !s.tree }))}>{collapsed.tree ? 'Aç' : 'Daralt'}</button></h2>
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
                onOpen={openStudioFile}
              />
            </div>
            <p className="note pad">Dosya ağacı 4 saniyede güncellenir. node_modules, build, .git ve gizli klasörler gösterilmez.</p>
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
        {page === 'studio' ? <StudioWorkspace
          active={active}
          tab={studioTab}
          setTab={setStudioTab}
          templates={templates}
          templateId={templateId}
          setTemplateId={setTemplateId}
          projectName={projectName}
          setProjectName={setProjectName}
          goal={projectGoal}
          setGoal={setProjectGoal}
          targetPlatform={targetPlatform}
          setTargetPlatform={setTargetPlatform}
          parentPath={parentPath}
          setParentPath={setParentPath}
          scaffolding={scaffolding}
          scaffoldError={scaffoldError}
          scaffoldNotice={scaffoldNotice}
          onScaffold={createStudioProject}
          selectedPath={selectedPath}
          filePath={studioFilePath}
          fileContent={studioFileContent}
          setFileContent={setStudioFileContent}
          fileDirty={studioFileContent !== savedFileContent}
          fileLoading={fileLoading}
          fileError={fileError}
          fileConflict={fileConflict}
          onReloadFile={() => openStudioFile(studioFilePath)}
          onSave={saveStudioFile}
          onRunChecks={runProjectChecks}
          onNewEntry={openCreateEntry}
          createEntryOpen={createEntryOpen}
          setCreateEntryOpen={setCreateEntryOpen}
          entryName={entryName}
          setEntryName={setEntryName}
          entryKind={entryKind}
          setEntryKind={setEntryKind}
          createError={createEntryError}
          onCreateEntry={createStudioEntry}
          aiStatus={aiStatus}
          aiKey={aiKey}
          setAiKey={setAiKey}
          aiModel={aiModel}
          setAiModel={setAiModel}
          aiNotice={aiNotice}
          aiError={aiError}
          onConfigureAi={configureAi}
          aiMessages={aiMessages}
          aiInput={aiInput}
          setAiInput={setAiInput}
          aiSending={aiSending}
          onSendAi={sendAiMessage}
          onApplyAiDraft={applyAiDraft}
          onInspectProject={inspectActiveProject}
          projectCheck={projectCheck}
          checkingProject={checkingProject}
        /> : page === 'git' ? <GitWorkspace
          active={active}
          status={gitStatus}
          loading={gitLoading}
          busy={gitBusy}
          error={gitError}
          notice={gitNotice}
          message={commitMessage}
          setMessage={setCommitMessage}
          remote={gitRemote}
          setRemote={setGitRemote}
          remoteName={gitRemoteName}
          setRemoteName={setGitRemoteName}
          remoteUrl={gitRemoteUrl}
          setRemoteUrl={setGitRemoteUrl}
          github={githubInfo}
          githubLoading={githubLoading}
          repositoryName={githubRepositoryName}
          setRepositoryName={setGithubRepositoryName}
          visibility={githubVisibility}
          setVisibility={setGithubVisibility}
          onRefresh={refreshGit}
          onRefreshGitHub={refreshGitHub}
          onConnectGitHub={connectGitHub}
          onPublishGitHub={publishToGitHub}
          onAction={performGitAction}
        /> : page === 'catalog' ? (
          <section className="library-page">
            <header className="library-head">
              <div><p className="eyebrow">İSKELE · REFERANS</p><h1>Geliştirme komutları</h1><p>Proje eklemeden platformları keşfet, komutların ne yaptığını öğren ve ihtiyacın olduğunda kopyala.</p></div>
              <div className="library-count">{visiblePlatforms.reduce((sum, item) => sum + item.commands.length, 0)} komut <span>·</span> {platforms.length} teknoloji ailesi</div>
            </header>
            <div className="library-controls">
              <label className="library-search"><span>⌕</span><input ref={librarySearchRef} value={commandSearch} onChange={(event) => setCommandSearch(event.target.value)} placeholder="Flutter, APK, cihaz, npm install... ara" aria-label="Komut ara" /><kbd>Ctrl K</kbd></label>
              <div className="platform-filters"><button type="button" className={platformFilter === 'all' ? 'filter-pill selected' : 'filter-pill'} onClick={() => setPlatformFilter('all')}>Tümü</button>{platforms.map((item) => <button key={item.id} type="button" className={platformFilter === item.id ? 'filter-pill selected' : 'filter-pill'} onClick={() => setPlatformFilter(item.id)}>{item.name}</button>)}</div>
            </div>
            <div className="library-results">
              {visiblePlatforms.map((item) => <section key={item.id} className="platform-section"><header><div><span className="platform-icon">{item.name.slice(0, 1)}</span><div><h2>{item.name}</h2><p>{item.family}</p></div></div><p className="platform-summary">{item.summary}</p></header><div className="command-grid">{item.commands.map((command) => <article className="library-command" key={command.id}><div className="library-command-title"><strong>{command.label}</strong><button type="button" className="copy-command" onClick={() => useLibraryCommand(command)}>{active && !active.missing && /^[\w.\-@/\\:,= ]+$/.test(command.command) ? 'Çalıştır ↗' : 'Kopyala ↗'}</button></div><code>{command.command}</code><p>{command.about}</p></article>)}</div></section>)}
              {!visiblePlatforms.length ? <div className="library-empty"><h2>Sonuç bulunamadı</h2><p>Başka bir terim veya teknoloji seçmeyi dene.</p></div> : null}
            </div>
          </section>
        ) : <>
        {palette ? (
          <div className="stage-head">
            <div className="chips">
              {palette.primary.map((hint) => (
                <button key={hint.id} type="button" className="chip" onClick={() => runCommand({ ...hint, cwd: hint.cwd || palette.cwd })}>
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
                        <button key={`m-${hint.id}`} type="button" className="cmd-item" onClick={() => runCommand({ ...hint, cwd: hint.cwd || palette.cwd })}>
                          <strong>{hint.command}</strong>
                          <span>{hint.about}</span>
                        </button>
                      ))}
                      {groupCommands(palette.more).map(([group, items]) => (
                        <div key={group}>
                          <p className="cmd-group">{group}</p>
                          {items.map((hint) => (
                            <button key={hint.id} type="button" className="cmd-item" onClick={() => runCommand({ ...hint, cwd: hint.cwd || palette.cwd })}>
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
              <button type="button" className="text-btn" onClick={() => { const next = terminalLayout === 'grid' ? 'tabs' : 'grid'; setTerminalLayout(next); localStorage.setItem('iskele-terminal-layout', next); }}>Düzen: {terminalLayout === 'grid' ? 'Izgara' : 'Sekmeler'}</button>
              <button type="button" className="text-btn" onClick={copySelection}>Seçimi kopyala</button>
              <button type="button" className="text-btn" onClick={() => copyTail(activeSession.id)}>Çıktıyı kopyala</button>
            </span>
          </div>
        ) : null}
        <div className={`term-stage ${terminalLayout === 'grid' ? 'term-grid' : ''}`}>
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
              className={terminalMaximized === session.id ? 'terminal-maximized' : ''}
              onMaximize={() => setTerminalMaximized(terminalMaximized === session.id ? null : session.id)}
              onDropSession={reorderTerminals}
              onReady={onReady}
              onInput={(id, data) => send({ type: 'input', id, data })}
              onResize={(id, cols, rows) => send({ type: 'resize', id, cols, rows })}
              onCopy={(text) => copyText(text, 'Seçim panoya kopyalandı')}
            />
          )) : null}
        </div>
        </>}
      </main>

      <aside className="inspector">
        <button type="button" className="resize-handle left" aria-label="Durum paneli genişliğini değiştir" onPointerDown={(event) => beginPanelResize(event, 'inspector')} />
        <h2 className="section-label">Durum <button type="button" className="panel-toggle" onClick={() => setCollapsed((s) => ({ ...s, inspector: !s.inspector }))}>{collapsed.inspector ? 'Aç' : 'Daralt'}</button></h2>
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
