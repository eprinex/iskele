import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const templates = [
  { id: 'flutter', title: 'Flutter', group: 'Mobil · Web · Masaüstü', language: 'Dart', description: 'Flutter CLI ile Android, iOS, web ve masaüstü iskeleti üretir.', generator: 'flutter' },
  { id: 'expo-ts', title: 'Expo · TypeScript', group: 'Android · iOS', language: 'TypeScript', description: 'Expo’nun boş TypeScript uygulama şablonunu oluşturur.', generator: 'expo', expoTemplate: 'blank-typescript' },
  { id: 'expo-js', title: 'Expo · JavaScript', group: 'Android · iOS', language: 'JavaScript', description: 'Expo’nun boş JavaScript uygulama şablonunu oluşturur.', generator: 'expo', expoTemplate: 'blank' },
  { id: 'react-web', title: 'React Web', group: 'Web · PWA temeli', language: 'JavaScript', description: 'Vite ve React ile hızlı web başlangıç projesi.', generator: 'files' },
  { id: 'node-api', title: 'Node.js API', group: 'Backend · API', language: 'JavaScript', description: 'Node’un yerleşik HTTP sunucusuyla bağımlılıksız API örneği.', generator: 'files' },
  { id: 'capacitor', title: 'Capacitor Web App', group: 'Android · iOS · Web', language: 'JavaScript', description: 'Web uygulamasını sonradan Android/iOS’a taşıyabileceğin Vite iskeleti.', generator: 'files' },
  { id: 'electron', title: 'Electron Desktop', group: 'Windows · macOS · Linux', language: 'JavaScript', description: 'HTML arayüzlü basit masaüstü uygulaması.', generator: 'files' },
];

function cleanName(value) {
  const slug = String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ıİ]/g, 'i')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (!slug) throw new Error('Proje adı harf veya rakam içermeli.');
  return slug;
}

function safeText(value, limit = 3000) {
  return String(value || '').trim().slice(0, limit);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function projectFiles(templateId, name, goal, platform) {
  const projectTitle = name.replace(/[-_]/g, ' ');
  const brief = `# ${projectTitle}\n\n## İskele başlangıç notu\n\n- Hedef: ${safeText(goal, 500) || 'Henüz açıklanmadı.'}\n- Platform: ${safeText(platform, 100) || 'Belirtilmedi.'}\n- Başlangıç şablonu: ${templateId}\n\nBu notu kendi ürün kararlarınla güncelle.\n`;
  if (templateId === 'node-api') {
    return {
      'package.json': JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', scripts: { dev: 'node --watch src/server.js', start: 'node src/server.js' } }, null, 2),
      '.gitignore': 'node_modules/\n.env\n.DS_Store\n',
      'src/server.js': `import { createServer } from 'node:http';\n\nconst port = Number(process.env.PORT) || 3000;\nconst server = createServer((request, response) => {\n  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });\n  response.end(JSON.stringify({ ok: true, message: 'API hazır', path: request.url }));\n});\n\nserver.listen(port, '127.0.0.1', () => {\n  console.log(\`API http://127.0.0.1:\${port} adresinde\`);\n});\n`,
      'README.md': `${brief}\n## Başlat\n\n\`\`\`sh\nnpm run dev\n\`\`\`\n\nSunucu varsayılan olarak http://127.0.0.1:3000 adresinde dinler.`,
    };
  }
  if (templateId === 'react-web') {
    return {
      'package.json': JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' }, dependencies: { '@vitejs/plugin-react': 'latest', vite: 'latest', react: 'latest', 'react-dom': 'latest' }, devDependencies: {} }, null, 2),
      '.gitignore': 'node_modules/\ndist/\n.env\n',
      'index.html': '<!doctype html>\n<html lang="tr"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><title>Uygulamam</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>\n',
      'src/main.jsx': `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport './style.css';\n\nfunction App() {\n  return <main><p className="tag">İSKELE · YENİ PROJE</p><h1>${escapeHtml(projectTitle)}</h1><p>İlk ekran hazır. İhtiyacını tanımla, sonra küçük parçalar halinde geliştir.</p><button onClick={() => alert('İlk etkileşim çalışıyor!')}>Başla</button></main>;\n}\n\ncreateRoot(document.getElementById('root')).render(<App />);\n`,
      'src/style.css': ':root{font-family:Inter,system-ui,sans-serif;color:#f3f4f6;background:#111318}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center}main{width:min(680px,calc(100% - 40px));padding:52px;border:1px solid #30333b;border-radius:20px;background:#181b22}h1{font-size:clamp(36px,8vw,64px);letter-spacing:-.06em;margin:12px 0}.tag{color:#e0b15a;font-size:12px;letter-spacing:.16em}p:not(.tag){color:#a9aeba;line-height:1.7}button{margin-top:14px;border:0;border-radius:9px;padding:12px 18px;background:#e0b15a;color:#241a0c;font-weight:700;cursor:pointer}\n',
      'README.md': `${brief}\n## Başlat\n\n\`\`\`sh\nnpm install\nnpm run dev\n\`\`\`\n`,
    };
  }
  if (templateId === 'capacitor') {
    return {
      'package.json': JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview', 'cap:sync': 'cap sync', 'cap:android': 'cap open android', 'cap:ios': 'cap open ios' }, dependencies: { '@capacitor/core': 'latest' }, devDependencies: { '@capacitor/cli': 'latest', vite: 'latest' } }, null, 2),
      'capacitor.config.json': JSON.stringify({ appId: `dev.iskele.${name.replace(/-/g, '')}`, appName: projectTitle, webDir: 'dist' }, null, 2),
      '.gitignore': 'node_modules/\ndist/\nandroid/\nios/\n.env\n',
      'index.html': '<!doctype html><html lang="tr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Uygulamam</title></head><body><main><span>İSKELE · MOBİL WEB</span><h1>İlk ekranın hazır</h1><p>Önce web uygulamanı geliştir. Daha sonra Capacitor ile Android veya iOS’a ekle.</p></main><script type="module" src="/src/main.js"></script></body></html>\n',
      'src/main.js': "import './style.css';\n",
      'src/style.css': 'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#12151a;color:#f4f1e9;font:16px system-ui}main{max-width:620px;padding:40px}span{color:#e0b15a;font-size:12px;letter-spacing:.15em}h1{font-size:48px;letter-spacing:-.05em}p{color:#a9aeba;line-height:1.7}\n',
      'README.md': `${brief}\n## İlk çalıştırma\n\n\`\`\`sh\nnpm install\nnpm run dev\n\`\`\`\n\nAndroid/iOS projelerini eklemek için Android Studio/Xcode kurulumunu tamamladıktan sonra \`npx cap add android\` veya \`npx cap add ios\` çalıştır. iOS derlemesi macOS gerektirir.`,
    };
  }
  if (templateId === 'electron') {
    return {
      'package.json': JSON.stringify({ name, version: '0.1.0', private: true, main: 'src/main.cjs', scripts: { start: 'electron .' }, devDependencies: { electron: 'latest' } }, null, 2),
      '.gitignore': 'node_modules/\n.env\n',
      'src/main.cjs': "const { app, BrowserWindow } = require('electron');\nconst path = require('node:path');\n\nfunction openWindow() {\n  const window = new BrowserWindow({ width: 1100, height: 760, webPreferences: { contextIsolation: true } });\n  window.loadFile(path.join(__dirname, 'index.html'));\n}\n\napp.whenReady().then(openWindow);\napp.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });\n",
      'src/index.html': `<!doctype html><html lang="tr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(projectTitle)}</title><style>body{margin:0;padding:48px;background:#111318;color:#f3f4f6;font:16px system-ui}small{color:#e0b15a;letter-spacing:.15em}h1{font-size:48px;letter-spacing:-.05em}p{color:#a9aeba;line-height:1.6}</style></head><body><small>İSKELE · ELECTRON</small><h1>${escapeHtml(projectTitle)}</h1><p>Masaüstü uygulamanın ilk penceresi hazır.</p></body></html>\n`,
      'README.md': `${brief}\n## Başlat\n\n\`\`\`sh\nnpm install\nnpm start\n\`\`\`\n`,
    };
  }
  throw new Error('Bu şablon dosya üreticisiyle desteklenmiyor.');
}

function runCli(executable, args, cwd) {
  return new Promise((resolve, reject) => {
    let child;
    if (process.platform === 'win32') {
      // Pass the executable and arguments as a PowerShell array. Quoting a
      // joined command through cmd /s /c corrupts quotes around the executable
      // (the failure seen as '"flutter" is not recognized'). The encoded
      // script avoids re-parsing user paths as PowerShell source.
      const psLiteral = (value) => `'${String(value).replaceAll("'", "''")}'`;
      const script = [
        "$ErrorActionPreference = 'Stop'",
        `$executable = ${psLiteral(executable)}`,
        `$cliArgs = @(${args.map(psLiteral).join(', ')})`,
        'try { & $executable @cliArgs; $result = $LASTEXITCODE; if ($null -eq $result) { $result = 0 }; exit [int]$result } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 127 }',
      ].join('\n');
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { cwd, windowsHide: true, env: process.env });
    } else {
      child = spawn(executable, args, { cwd, env: process.env });
    }
    let output = '';
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(new Error(`${error.message}${output ? `\n${output.slice(-5000)}` : ''}`));
      else resolve(output.slice(-5000));
    };
    child.stdout.on('data', (chunk) => { output = `${output}${chunk}`.slice(-20000); });
    child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-20000); });
    child.on('error', finish);
    child.on('close', (code) => code === 0 ? finish() : finish(new Error(`${executable} ${args[0]} kod ${code} ile tamamlandı.`)));
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* süreç kapanmış olabilir */ }
      finish(new Error('Şablon üretimi zaman aşımına uğradı. Klasörde kısmi dosyalar kalmış olabilir.'));
    }, 180000);
  });
}

function writeTemplate(target, files) {
  fs.mkdirSync(target, { recursive: false });
  for (const [relative, content] of Object.entries(files)) {
    const file = path.resolve(target, relative);
    if (!file.startsWith(`${target}${path.sep}`)) throw new Error('Şablon içinde güvenli olmayan dosya yolu var.');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' });
  }
}

export async function scaffoldProject({ templateId, name: rawName, parentPath, goal, platform }) {
  const template = templates.find((item) => item.id === templateId);
  if (!template) throw new Error('Geçerli bir başlangıç şablonu seç.');
  const name = cleanName(rawName);
  const folderName = templateId === 'flutter' ? name.replace(/-/g, '_') : name;
  const parent = path.resolve(String(parentPath || '').trim());
  if (!path.isAbsolute(parent) || !fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) throw new Error('Proje konumu var olan bir klasör olmalı.');
  const target = path.join(parent, name);
  if (fs.existsSync(target)) throw new Error('Bu adla bir klasör zaten var. Başka ad veya konum seç.');
  let output = '';
  if (template.generator === 'flutter') {
    output = await runCli('flutter', ['create', '--empty', '--project-name', folderName, target], parent);
  } else if (template.generator === 'expo') {
    output = await runCli('npx', ['--yes', 'create-expo-app@latest', target, '--template', template.expoTemplate, '--no-install', '--yes'], parent);
  } else {
    writeTemplate(target, projectFiles(templateId, name, goal, platform));
  }
  const note = `\n## İskele proje özeti\n\n- Amaç: ${safeText(goal, 1000) || 'Belirtilmedi.'}\n- Platform: ${safeText(platform, 100) || template.group}\n- Teknoloji: ${template.title} (${template.language})\n`;
  const notePath = path.join(target, 'ISKELE-BASLANGIC.md');
  if (fs.existsSync(target) && !fs.existsSync(notePath)) fs.writeFileSync(notePath, `# ${name}${note}`, 'utf8');
  return { name, path: fs.realpathSync(target), template: template.title, output };
}

function projectFilePath(projectPath, targetPath, mode = 'read') {
  const root = fs.realpathSync(projectPath);
  const target = path.resolve(String(targetPath || root));
  const relative = path.relative(root, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Dosya proje klasörünün dışına çıkamaz.');
  const checkPath = mode === 'create' ? path.dirname(target) : target;
  if (!fs.existsSync(checkPath)) throw new Error('Hedef klasör bulunamadı.');
  const realCheck = fs.realpathSync(checkPath);
  const realRelative = path.relative(root, realCheck);
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) throw new Error('Sembolik bağlantı proje klasörünün dışına çıkıyor.');
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('Sembolik bağlantılar düzenlenemez.');
  return target;
}

export function readProjectFile(projectPath, targetPath) {
  const file = projectFilePath(projectPath, targetPath, 'read');
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 2_000_000) throw new Error('Yalnızca 2 MB’tan küçük dosyalar metin düzenleyicide açılır.');
  const content = fs.readFileSync(file);
  if (content.includes(0)) throw new Error('Bu ikili dosya metin düzenleyicide açılamaz.');
  return { path: file, content: content.toString('utf8'), size: stat.size };
}

export function saveProjectFile(projectPath, targetPath, content) {
  const file = projectFilePath(projectPath, targetPath, 'read');
  if (!fs.statSync(file).isFile()) throw new Error('Yalnızca dosyalar kaydedilebilir.');
  const text = String(content ?? '');
  if (Buffer.byteLength(text, 'utf8') > 2_000_000) throw new Error('Dosya 2 MB sınırını aşıyor.');
  fs.writeFileSync(file, text, 'utf8');
  return { path: file, size: Buffer.byteLength(text, 'utf8') };
}

export function createProjectEntry(projectPath, parentPath, name, kind) {
  const rawName = String(name || '').trim();
  if (!rawName || rawName.length > 100 || /[\\/:*?"<>|\r\n]/.test(rawName) || rawName === '.' || rawName === '..') {
    throw new Error('Geçerli bir dosya veya klasör adı yaz.');
  }
  const parent = projectFilePath(projectPath, parentPath, 'read');
  if (!fs.statSync(parent).isDirectory()) throw new Error('Yeni öğe bir klasörün içinde oluşturulmalı.');
  const target = path.resolve(parent, rawName);
  projectFilePath(projectPath, target, 'create');
  if (fs.existsSync(target)) throw new Error('Bu ad zaten kullanılıyor.');
  if (kind === 'folder') fs.mkdirSync(target);
  else if (kind === 'file') fs.writeFileSync(target, '', { encoding: 'utf8', flag: 'wx' });
  else throw new Error('Yeni öğe dosya veya klasör olmalı.');
  return { path: target, kind };
}

export function inspectProject(projectPath) {
  const root = fs.realpathSync(projectPath);
  const names = fs.readdirSync(root, { withFileTypes: true }).map((entry) => ({ name: entry.name, directory: entry.isDirectory() }));
  const has = (name) => names.some((entry) => entry.name.toLowerCase() === name.toLowerCase());
  const folderEntries = names.filter((entry) => entry.directory && !entry.name.startsWith('.')).map((entry) => entry.name);
  const fileEntries = names.filter((entry) => !entry.directory && !entry.name.startsWith('.')).map((entry) => entry.name);
  const folders = folderEntries.slice(0, 30);
  const files = fileEntries.slice(0, 30);
  const checks = [];
  let manifest = '';
  for (const marker of ['pubspec.yaml', 'package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml', 'requirements.txt', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'project.godot']) {
    if (has(marker)) { manifest = marker; break; }
  }
  const detected = manifest === 'pubspec.yaml' ? 'Flutter / Dart' : manifest === 'package.json' ? (has('capacitor.config.ts') || has('capacitor.config.json') ? 'Capacitor' : has('electron-builder.yml') ? 'Electron' : 'Node.js / JavaScript') : manifest || 'Tanınmayan proje türü';
  if (manifest) checks.push({ level: 'ok', title: `${detected} proje işareti bulundu`, detail: `${manifest} dosyası proje kökünde.` });
  else checks.push({ level: 'issue', title: 'Tanıdık başlangıç dosyası bulunamadı', detail: 'pubspec.yaml, package.json, Cargo.toml veya benzeri bir manifest dosyası kök klasörde görünmüyor.' });

  if (manifest === 'package.json') {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      const scripts = Object.keys(pkg.scripts || {});
      checks.push({ level: pkg.name ? 'ok' : 'warn', title: pkg.name ? `Paket adı: ${pkg.name}` : 'package.json içinde paket adı eksik', detail: scripts.length ? `Komutlar: ${scripts.join(', ')}` : 'scripts bölümü yok; çalıştırma komutları tanımlanmamış.' });
      if (!scripts.length) checks.push({ level: 'warn', title: 'Çalıştırma komutu tanımlı değil', detail: 'package.json içindeki scripts bölümüne dev, start veya build gibi komutlar eklenebilir.' });
      const lock = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock'].find(has);
      checks.push(lock ? { level: 'ok', title: 'Paket kilit dosyası bulundu', detail: `${lock} dosyası bağımlılık sürümlerini sabitler.` } : { level: 'warn', title: 'Paket kilit dosyası yok', detail: 'npm install veya kullandığın paket yöneticisiyle bağımlılıkları kurduğunda kilit dosyası oluşur.' });
      checks.push(fs.existsSync(path.join(root, 'node_modules')) ? { level: 'ok', title: 'Bağımlılıklar kurulu görünüyor', detail: 'node_modules klasörü mevcut.' } : { level: 'warn', title: 'Bağımlılıklar henüz kurulu değil', detail: 'Proje terminalinde npm install çalıştır.' });
    } catch (error) {
      checks.push({ level: 'issue', title: 'package.json okunamadı', detail: `JSON biçimini kontrol et: ${error.message}` });
    }
    if (has('capacitor.config.ts') || has('capacitor.config.json') || has('capacitor.config.js')) checks.push({ level: 'ok', title: 'Capacitor ayar dosyası bulundu', detail: 'Mobil platform ekleme komutları kullanılabilir.' });
  }
  if (manifest === 'pubspec.yaml') {
    checks.push(has(path.join('lib', 'main.dart')) || fs.existsSync(path.join(root, 'lib', 'main.dart'))
      ? { level: 'ok', title: 'Flutter giriş dosyası bulundu', detail: 'lib/main.dart proje içinde.' }
      : { level: 'issue', title: 'lib/main.dart bulunamadı', detail: 'Flutter uygulamasının başlangıç dosyası genellikle lib/main.dart olur.' });
    checks.push({ level: 'warn', title: 'Flutter paketlerini kontrol et', detail: 'Çalışma ortamında Flutter kuruluysa terminalden flutter pub get çalıştır.' });
  }
  if (!has('.git')) checks.push({ level: 'warn', title: 'Git deposu başlatılmamış', detail: 'İstersen Git ekranından depoyu başlatıp değişiklik geçmişini tutabilirsin.' });
  else checks.push({ level: 'ok', title: 'Git deposu mevcut', detail: 'Bu proje klasöründe .git işareti bulundu.' });
  checks.push({ level: 'ok', title: `${folderEntries.length} üst seviye klasör, ${fileEntries.length} dosya`, detail: `Klasörler: ${folders.join(', ') || 'yok'} · Dosyalar: ${files.join(', ') || 'yok'}${folderEntries.length + fileEntries.length > 60 ? ' · İlk 30’u gösteriliyor' : ''}` });
  return { title: `${path.basename(root)} · ${detected}`, path: root, detected, checks };
}
