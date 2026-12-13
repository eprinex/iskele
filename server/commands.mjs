import fs from 'node:fs';
import path from 'node:path';

const FLUTTER_PLATFORMS = new Set(['android', 'ios', 'linux', 'macos', 'windows', 'web']);
const RANK = ['flutter', 'expo', 'capacitor', 'next', 'django', 'dotnet', 'rust', 'go', 'gradle', 'node', 'python', 'firebase', 'docker'];

const SCRIPT_ABOUT = {
  dev: 'Geliştirme sunucusunu açar. Dosya kaydedilince sayfa yenilenir.',
  start: 'Derlenmiş uygulamayı yerelde başlatır.',
  build: 'Dağıtım için üretim derlemesi yapar.',
  lint: 'Kod hatalarını ve stil uyarılarını tarar.',
  test: 'Projedeki testleri çalıştırır.',
  preview: 'Derlenmiş hali yerelde önizler.',
  format: 'Kaynak dosyaların biçimini düzeltir.',
};

function exists(folder, name) {
  return fs.existsSync(path.join(folder, name));
}

function readPkg(folder) {
  try {
    return JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

function dep(pkg, name) {
  if (!pkg) return false;
  return Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
}

function hasExt(folder, ext) {
  try {
    return fs.readdirSync(folder).some((name) => name.toLowerCase().endsWith(ext));
  } catch {
    return false;
  }
}

function cmd(id, label, command, about, group) {
  return { id, label, command, about, group };
}

function scriptCommands(pkg, group) {
  const names = Object.keys(pkg?.scripts || {}).filter((name) => /^[\w.\-]+$/.test(name));
  return names.map((name) => cmd(
    `npm-${group}-${name}`,
    name,
    `npm run ${name}`,
    SCRIPT_ABOUT[name] || `package.json içindeki ${name} betiğini çalıştırır.`,
    group,
  ));
}

function catalog(kind, folder) {
  const pkg = readPkg(folder);
  if (kind === 'flutter') {
    const run = 'Flutter · çalıştır';
    const build = 'Flutter · derle';
    const packs = 'Flutter · paket';
    const check = 'Flutter · kontrol';
    return {
      title: 'Flutter',
      commands: [
        cmd('flutter-run', 'run', 'flutter run', 'Hata ayıklama kipinde başlatır. Kayıt edilince arayüz yenilenir. r yeniden yükler, R tam yeniden başlatır, q kapatır.', run),
        cmd('flutter-get', 'pub get', 'flutter pub get', 'pubspec.yaml içindeki paketleri indirir ve pubspec.lock dosyasını günceller.', packs),
        cmd('flutter-devices', 'devices', 'flutter devices', 'Bağlı telefon, emülatör, Windows, Chrome ve Edge hedeflerini kimlikleriyle listeler.', check),
        cmd('flutter-apk-release', 'apk release', 'flutter build apk --release', 'Yayın APK üretir. Çıktı: build/app/outputs/flutter-apk/app-release.apk. İmza release anahtarınla yapılır.', build),
        cmd('flutter-run-release', 'run release', 'flutter run --release', 'Yayın kipinde çalıştırır. Hızlıdır, hata ayıklama ve hot reload yoktur.', run),
        cmd('flutter-run-profile', 'run profile', 'flutter run --profile', 'Profil kipinde çalıştırır. Performans ölçmek için kullanılır, hata ayıklama sembolleri sınırlıdır.', run),
        cmd('flutter-run-windows', 'run windows', 'flutter run -d windows', 'Uygulamayı bu bilgisayarda Windows masaüstü penceresi olarak açar.', run),
        cmd('flutter-run-windows-release', 'run windows release', 'flutter run --release -d windows', 'Windows hedefinde yayın kipiyle çalıştırır.', run),
        cmd('flutter-run-chrome', 'run chrome', 'flutter run -d chrome', 'Uygulamayı Chrome içinde web olarak açar.', run),
        cmd('flutter-run-edge', 'run edge', 'flutter run -d edge', 'Uygulamayı Edge içinde web olarak açar.', run),
        cmd('flutter-apk', 'apk debug', 'flutter build apk --debug', 'Hata ayıklama APK üretir. Büyük olur, mağazaya konmaz. Çıktı: app-debug.apk.', build),
        cmd('flutter-apk-profile', 'apk profile', 'flutter build apk --profile', 'Profil APK üretir. Boyut ve hız ölçümü içindir.', build),
        cmd('flutter-apk-plain', 'apk', 'flutter build apk', 'Bayraksız APK derler. Flutter bunu yayın kipine yakın bir paket olarak üretir.', build),
        cmd('flutter-apk-split', 'apk split', 'flutter build apk --release --split-per-abi', 'Her işlemci için ayrı yayın APK üretir: armeabi-v7a, arm64-v8a, x86_64. Dosyalar daha küçük olur.', build),
        cmd('flutter-apk-arm64', 'apk arm64', 'flutter build apk --release --target-platform android-arm64', 'Yalnız 64 bit ARM telefonlar için tek yayın APK üretir.', build),
        cmd('flutter-apk-obf', 'apk obfuscate', 'flutter build apk --release --obfuscate --split-debug-info=build/debug-info', 'Yayın APK içinde Dart kodunu karartır. Sembol dosyaları build/debug-info altına yazılır; çökme okumak için saklanır.', build),
        cmd('flutter-aab', 'appbundle', 'flutter build appbundle', 'Play Store paketini derler. Varsayılan çıktı yayın kipindedir.', build),
        cmd('flutter-aab-release', 'appbundle release', 'flutter build appbundle --release', 'Play Store için yayın App Bundle üretir. Çıktı: build/app/outputs/bundle/release/app-release.aab.', build),
        cmd('flutter-aab-obf', 'appbundle obfuscate', 'flutter build appbundle --release --obfuscate --split-debug-info=build/debug-info', 'Karartılmış yayın App Bundle üretir. Sembol klasörünü mağaza çökme raporları için sakla.', build),
        cmd('flutter-windows', 'windows', 'flutter build windows', 'Windows masaüstü uygulamasını derler.', build),
        cmd('flutter-windows-release', 'windows release', 'flutter build windows --release', 'Windows yayın derlemesi yapar. Çıktı build/windows/x64/runner/Release altındadır.', build),
        cmd('flutter-web', 'web', 'flutter build web', 'Web çıktısı üretir. Dosyalar build/web altına yazılır.', build),
        cmd('flutter-web-release', 'web release', 'flutter build web --release', 'Küçültülmüş web yayın derlemesi yapar.', build),
        cmd('flutter-web-wasm', 'web wasm', 'flutter build web --release --wasm', 'Web yayınını WebAssembly ile derler. Daha yeni tarayıcı ister.', build),
        cmd('flutter-upgrade-pkgs', 'pub upgrade', 'flutter pub upgrade', 'pubspec sınırları içinde paketleri yükseltir.', packs),
        cmd('flutter-major', 'pub upgrade major', 'flutter pub upgrade --major-versions', 'pubspec.yaml içindeki sürüm üst sınırlarını da yükselterek paketleri günceller.', packs),
        cmd('flutter-outdated', 'pub outdated', 'flutter pub outdated', 'Yüklü, güncel ve çözülen paket sürümlerini karşılaştırır.', packs),
        cmd('flutter-deps', 'pub deps', 'flutter pub deps', 'Paket ağacını, doğrudan ve dolaylı bağımlılıklarla yazar.', packs),
        cmd('flutter-cache', 'pub cache repair', 'flutter pub cache repair', 'Bozuk pub önbelleğini yeniden indirir.', packs),
        cmd('flutter-gen-l10n', 'gen-l10n', 'flutter gen-l10n', 'l10n.yaml ve arb dosyalarından yerelleştirme kodunu üretir.', packs),
        cmd('flutter-runner', 'build_runner', 'dart run build_runner build --delete-conflicting-outputs', 'json_serializable, freezed gibi üreteçleri çalıştırır. Eski çakışan dosyaları siler.', packs),
        cmd('flutter-doctor', 'doctor', 'flutter doctor', 'Flutter, Android SDK, Visual Studio ve lisans durumunu özetler.', check),
        cmd('flutter-doctor-v', 'doctor -v', 'flutter doctor -v', 'Kurulum kontrolünü araç yolları ve sürümlerle uzun yazar.', check),
        cmd('flutter-clean', 'clean', 'flutter clean', 'build klasörünü ve derleme önbelleğini siler. Ardından pub get gerekir.', check),
        cmd('flutter-analyze', 'analyze', 'flutter analyze', 'Çözümleyici uyarılarını ve hatalarını tarar.', check),
        cmd('flutter-test', 'test', 'flutter test', 'test klasöründeki birim testlerini çalıştırır.', check),
        cmd('flutter-test-cov', 'test coverage', 'flutter test --coverage', 'Testleri çalıştırır ve coverage/lcov.info dosyası üretir.', check),
        cmd('flutter-emulators', 'emulators', 'flutter emulators', 'Kurulu Android ve masaüstü emülatörlerini listeler.', check),
        cmd('flutter-version', 'version', 'flutter --version', 'Flutter ve Dart sürümünü, kanalı ve framework commitini yazar.', check),
        cmd('flutter-channel', 'channel', 'flutter channel', 'Kurulu Flutter kanallarını ve etkin kanalı gösterir.', check),
        cmd('flutter-upgrade', 'upgrade', 'flutter upgrade', 'Etkin kanaldaki Flutter SDK sürümünü yükseltir.', check),
      ],
    };
  }
  if (kind === 'expo') {
    const scripts = scriptCommands(pkg, 'Expo');
    return {
      title: 'Expo',
      commands: [
        cmd('expo-start', 'start', 'npx expo start', 'Expo geliştirme sunucusunu açar. Telefonda QR ile açılır.', 'Expo'),
        cmd('expo-android', 'android', 'npx expo start --android', 'Geliştirme sunucusunu Android hedefiyle açar.', 'Expo'),
        cmd('expo-web', 'web', 'npx expo start --web', 'Uygulamayı tarayıcıda açar.', 'Expo'),
        cmd('expo-prebuild', 'prebuild', 'npx expo prebuild', 'Yerel android ve ios klasörlerini üretir.', 'Expo'),
        cmd('expo-run-android', 'run android', 'npx expo run:android', 'Yerel Android projesini derleyip çalıştırır.', 'Expo'),
        ...scripts.filter((item) => !['dev', 'start'].includes(item.label)),
      ],
    };
  }
  if (kind === 'capacitor') {
    const scripts = scriptCommands(pkg, 'Capacitor');
    return {
      title: 'Capacitor',
      commands: [
        cmd('cap-build', 'web build', 'npm run build', 'Web arayüzünü derler. Sync öncesi bu çıktı gerekir.', 'Capacitor'),
        cmd('cap-sync', 'sync', 'npx cap sync', 'Web çıktısını Android ve iOS projelerine kopyalar.', 'Capacitor'),
        cmd('cap-android', 'run android', 'npx cap run android', 'Uygulamayı Android cihazda veya emülatörde açar.', 'Capacitor'),
        cmd('cap-open', 'open android', 'npx cap open android', 'Android projesini Android Studio içinde açar.', 'Capacitor'),
        cmd('cap-ios', 'run ios', 'npx cap run ios', 'Uygulamayı iOS simülatöründe veya cihazda açar. macOS ister.', 'Capacitor'),
        cmd('cap-open-ios', 'open ios', 'npx cap open ios', 'iOS projesini Xcode içinde açar. macOS ister.', 'Capacitor'),
        cmd('cap-copy', 'copy', 'npx cap copy', 'Web çıktısını yerli projelere kopyalar, eklenti güncellemez.', 'Capacitor'),
        ...scripts.filter((item) => item.command !== 'npm run build'),
      ],
    };
  }
  if (kind === 'next' || kind === 'node') {
    const title = kind === 'next' ? 'Next.js' : 'Node';
    const prefer = kind === 'next'
      ? ['dev', 'build', 'start', 'lint', 'test']
      : ['dev', 'start', 'build', 'test', 'lint', 'preview'];
    const all = scriptCommands(pkg, title);
    const rank = new Map(prefer.map((name, index) => [name, index]));
    all.sort((a, b) => (rank.get(a.label) ?? 50) - (rank.get(b.label) ?? 50));
    return { title, commands: all };
  }
  if (kind === 'django') {
    return {
      title: 'Django',
      commands: [
        cmd('dj-run', 'runserver', 'python manage.py runserver', 'Geliştirme sunucusunu açar.', 'Django'),
        cmd('dj-migrate', 'migrate', 'python manage.py migrate', 'Bekleyen veritabanı göçlerini uygular.', 'Django'),
        cmd('dj-make', 'makemigrations', 'python manage.py makemigrations', 'Model değişikliklerinden göç dosyası üretir.', 'Django'),
        cmd('dj-test', 'test', 'python manage.py test', 'Django testlerini çalıştırır.', 'Django'),
        cmd('dj-super', 'createsuperuser', 'python manage.py createsuperuser', 'Yönetici hesabı oluşturur. Ekrandan parola sorar.', 'Django'),
        cmd('dj-shell', 'shell', 'python manage.py shell', 'Proje modellerinin yüklü olduğu bir Python kabuğu açar.', 'Django'),
      ],
    };
  }
  if (kind === 'python') {
    const commands = [
      cmd('py-venv', 'venv', 'python -m venv .venv', 'Bu klasörde bir Python sanal ortamı oluşturur.', 'Python'),
    ];
    if (exists(folder, 'requirements.txt')) {
      commands.push(cmd('py-pip', 'pip install', 'python -m pip install -r requirements.txt', 'requirements.txt içindeki paketleri kurar.', 'Python'));
    }
    if (exists(folder, 'pyproject.toml')) {
      commands.push(cmd('py-pip-e', 'pip install .', 'python -m pip install -e .', 'Projeyi düzenlenebilir kipte kurar.', 'Python'));
    }
    commands.push(
      cmd('py-test', 'pytest', 'python -m pytest', 'pytest ile testleri çalıştırır.', 'Python'),
      cmd('py-compile', 'compile', 'python -m compileall .', 'Python dosyalarını derleyerek sözdizimi hatalarını arar.', 'Python'),
    );
    return { title: 'Python', commands };
  }
  if (kind === 'go') {
    return {
      title: 'Go',
      commands: [
        cmd('go-run', 'run', 'go run .', 'Bu modüldeki programı derleyip çalıştırır.', 'Go'),
        cmd('go-test', 'test', 'go test ./...', 'Modüldeki testleri çalıştırır.', 'Go'),
        cmd('go-build', 'build', 'go build', 'Çalıştırılabilir dosyayı derler.', 'Go'),
        cmd('go-tidy', 'mod tidy', 'go mod tidy', 'go.mod ve go.sum dosyalarını bağımlılıklara göre düzeltir.', 'Go'),
        cmd('go-fmt', 'fmt', 'go fmt ./...', 'Go kaynak dosyalarının biçimini düzeltir.', 'Go'),
        cmd('go-vet', 'vet', 'go vet ./...', 'Sık görülen kod hatalarını tarar.', 'Go'),
      ],
    };
  }
  if (kind === 'rust') {
    return {
      title: 'Rust',
      commands: [
        cmd('cargo-run', 'run', 'cargo run', 'Projeyi derleyip çalıştırır.', 'Rust'),
        cmd('cargo-build', 'build', 'cargo build', 'Hata ayıklama derlemesi yapar.', 'Rust'),
        cmd('cargo-test', 'test', 'cargo test', 'Rust testlerini çalıştırır.', 'Rust'),
        cmd('cargo-check', 'check', 'cargo check', 'Derlemeden tür ve sözdizimi kontrolü yapar.', 'Rust'),
        cmd('cargo-release', 'release', 'cargo build --release', 'İyileştirilmiş üretim derlemesi yapar.', 'Rust'),
        cmd('cargo-fmt', 'fmt', 'cargo fmt', 'Rust kaynak dosyalarının biçimini düzeltir.', 'Rust'),
      ],
    };
  }
  if (kind === 'dotnet') {
    return {
      title: '.NET',
      commands: [
        cmd('dotnet-run', 'run', 'dotnet run', 'Projeyi derleyip çalıştırır.', '.NET'),
        cmd('dotnet-build', 'build', 'dotnet build', 'Projeyi derler, çalıştırmaz.', '.NET'),
        cmd('dotnet-test', 'test', 'dotnet test', '.NET testlerini çalıştırır.', '.NET'),
        cmd('dotnet-watch', 'watch', 'dotnet watch run', 'Dosya değişince uygulamayı yeniden başlatır.', '.NET'),
        cmd('dotnet-restore', 'restore', 'dotnet restore', 'NuGet paketlerini indirir.', '.NET'),
        cmd('dotnet-publish', 'publish', 'dotnet publish', 'Dağıtım klasörü üretir.', '.NET'),
      ],
    };
  }
  if (kind === 'gradle') {
    const bat = exists(folder, 'gradlew.bat') ? 'gradlew.bat' : 'gradlew';
    return {
      title: 'Gradle',
      commands: [
        cmd('gradle-debug', 'assembleDebug', `${bat} assembleDebug`, 'Hata ayıklama APK dosyasını derler.', 'Gradle'),
        cmd('gradle-install', 'installDebug', `${bat} installDebug`, 'Hata ayıklama paketini bağlı cihaza kurar.', 'Gradle'),
        cmd('gradle-release', 'assembleRelease', `${bat} assembleRelease`, 'Yayın APK dosyasını derler.', 'Gradle'),
        cmd('gradle-test', 'test', `${bat} test`, 'Gradle birim testlerini çalıştırır.', 'Gradle'),
        cmd('gradle-clean', 'clean', `${bat} clean`, 'Gradle derleme çıktılarını siler.', 'Gradle'),
      ],
    };
  }
  if (kind === 'docker') {
    const compose = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].some((name) => exists(folder, name));
    if (compose) {
      return {
        title: 'Docker',
        commands: [
          cmd('dk-up', 'up', 'docker compose up', 'Servisleri bu terminalde başlatır. Günlükler burada akar.', 'Docker'),
          cmd('dk-upd', 'up -d', 'docker compose up -d', 'Servisleri arka planda başlatır.', 'Docker'),
          cmd('dk-down', 'down', 'docker compose down', 'Servisleri durdurur ve ağı kaldırır.', 'Docker'),
          cmd('dk-build', 'build', 'docker compose build', 'Servis imajlarını yeniden derler.', 'Docker'),
          cmd('dk-logs', 'logs', 'docker compose logs', 'Servis günlüklerini gösterir.', 'Docker'),
          cmd('dk-ps', 'ps', 'docker compose ps', 'Çalışan servisleri listeler.', 'Docker'),
        ],
      };
    }
    return {
      title: 'Docker',
      commands: [
        cmd('dk-build-one', 'build', 'docker build -t app .', 'Bu klasördeki Dockerfile ile imaj derler.', 'Docker'),
      ],
    };
  }
  if (kind === 'firebase') {
    return {
      title: 'Firebase',
      commands: [
        cmd('fb-emu', 'emulators', 'firebase emulators:start', 'Yerel Firebase emülatörlerini başlatır.', 'Firebase'),
        cmd('fb-deploy', 'deploy', 'firebase deploy', 'Tanımlı Firebase hedeflerinin tümünü yayınlar.', 'Firebase'),
        cmd('fb-hosting', 'hosting', 'firebase deploy --only hosting', 'Yalnız hosting sitesini yayınlar.', 'Firebase'),
        cmd('fb-fn', 'functions', 'firebase deploy --only functions', 'Yalnız Cloud Functions kodunu yayınlar.', 'Firebase'),
        cmd('fb-serve', 'serve', 'firebase serve', 'Hosting ve functions için yerel sunucu açar.', 'Firebase'),
      ],
    };
  }
  return { title: 'Kabuk', commands: [] };
}

function detectKinds(folder) {
  const pkg = readPkg(folder);
  const kinds = [];
  if (exists(folder, 'pubspec.yaml')) kinds.push('flutter');
  if (dep(pkg, 'expo') || exists(folder, 'app.json') && dep(pkg, 'expo')) kinds.push('expo');
  if (['capacitor.config.ts', 'capacitor.config.json', 'capacitor.config.js'].some((name) => exists(folder, name))) kinds.push('capacitor');
  if (['next.config.js', 'next.config.mjs', 'next.config.ts'].some((name) => exists(folder, name)) || dep(pkg, 'next')) kinds.push('next');
  if (exists(folder, 'manage.py')) kinds.push('django');
  if (hasExt(folder, '.csproj') || hasExt(folder, '.sln') || hasExt(folder, '.fsproj')) kinds.push('dotnet');
  if (exists(folder, 'Cargo.toml')) kinds.push('rust');
  if (exists(folder, 'go.mod')) kinds.push('go');
  if (exists(folder, 'gradlew') || exists(folder, 'gradlew.bat') || exists(folder, 'build.gradle') || exists(folder, 'build.gradle.kts')) kinds.push('gradle');
  if (pkg && !kinds.includes('next') && !kinds.includes('expo') && !kinds.includes('capacitor')) kinds.push('node');
  if (!kinds.includes('django') && (exists(folder, 'pyproject.toml') || exists(folder, 'requirements.txt') || exists(folder, 'Pipfile'))) kinds.push('python');
  if (exists(folder, 'firebase.json')) kinds.push('firebase');
  if (['Dockerfile', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].some((name) => exists(folder, name))) kinds.push('docker');
  return kinds;
}

function samePath(a, b) {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

function walk(projectRoot, selected) {
  const root = path.resolve(projectRoot);
  let current = path.resolve(selected || root);
  const chain = [];
  while (true) {
    chain.push(current);
    if (samePath(current, root)) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    const rel = path.relative(root, parent);
    if (rel.startsWith('..') || path.isAbsolute(rel)) break;
    current = parent;
  }
  for (const folder of chain) {
    const name = path.basename(folder).toLowerCase();
    const parent = path.dirname(folder);
    if (FLUTTER_PLATFORMS.has(name) && exists(parent, 'pubspec.yaml')) {
      const rel = path.relative(root, parent);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
        return { folder: parent, kinds: ['flutter'] };
      }
    }
    const kinds = detectKinds(folder);
    if (kinds.length) return { folder, kinds };
  }
  return { folder: path.resolve(selected || root), kinds: [] };
}

export function resolveCommands(projectRoot, selected) {
  const found = walk(projectRoot, selected);
  const ranked = RANK.filter((kind) => found.kinds.includes(kind));
  const folderName = path.basename(found.folder) || found.folder;
  if (!ranked.length) {
    return {
      cwd: found.folder,
      folderName,
      kind: 'klasör',
      title: 'Kabuk',
      summary: 'Bu klasörde tanınan bir geliştirme ortamı yok. Terminal kabuğu açabilirsin.',
      primary: [],
      more: [],
    };
  }
  const packs = ranked.map((kind) => ({ kind, ...catalog(kind, found.folder) }));
  const main = packs[0];
  const primary = main.commands.slice(0, 4).map((item) => ({ ...item, group: item.group || main.title }));
  const more = [];
  const seen = new Set(primary.map((item) => item.command));
  for (const pack of packs) {
    for (const item of pack.commands) {
      if (seen.has(item.command)) continue;
      seen.add(item.command);
      more.push({ ...item, group: item.group || pack.title });
    }
  }
  return {
    cwd: found.folder,
    folderName,
    kind: main.kind,
    title: main.title,
    summary: `${main.title}. Komutlar ${folderName} klasöründe çalışır.`,
    primary,
    more,
  };
}
