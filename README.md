# İskele

Projelerini, terminallerini ve geliştirme adımlarını tek pencerede bir araya getirir. Kodunu Cursor, VS Code, Android Studio ve bilgisayarında bulunan diğer editörlerde aç; İskele proje klasöründeki kaydedilmiş değişiklikleri izler.

## Atölye

Üst çubuktaki **Atölye** yeni uygulama fikrini kısa bir tarifle başlatır. Hedef platformu ve teknoloji şablonunu seç; proje adıyla kaydetme konumunu belirle. Şu anda Flutter, Expo TypeScript/JavaScript, React Web, Node.js API, Capacitor ve Electron başlangıçları var. Proje oluşturulunca İskele listesine eklenir.

**Dosyalar ve kod** bölümünde proje ağacından metin dosyası aç, İskele içinde düzenle ve `Ctrl+S` ile kaydet. Yeni dosya ve klasör oluşturabilir, temel proje yapısını denetleyebilir, dış editörde açık dosya değiştiğinde yeniden yükleme uyarısı alabilirsin. Düzenleyici 2 MB'a kadar metin dosyalarını destekler; ikili dosyaları düzenlemez.

**AI kod ajanı** isteğe bağlıdır ve OpenAI API anahtarı ister. Anahtar yalnızca İskele sunucusu açıkken bellekte tutulur, uygulama kapanınca silinir. Atölyede bir proje seçip ajanla görev paylaş: ajan proje dosyalarını listeler ve arar, metin dosyalarını okur/yazar, klasör oluşturur, istenen dosyaları siler, Git farklarını ve proje yapısını inceler, projede tanımlı test/build/lint/typecheck betiklerini çalıştırır. Flutter, Rust ve Go projeleri için test komutlarını da bilir. Komut çıktısı tekrar modele verilir; ajan hataya göre dosyaları düzeltebilir ve kontrolü yeniden çalıştırabilir. Dosya erişimi seçili proje köküyle sınırlıdır; gizli anahtarlar ve bağımlılık klasörleri araçlardan korunur. Test betikleri proje içinden çalıştığı için proje kodunun yan etkileri olabilir. API istekleri hesabında ücret oluşturabilir.

Atölye görünüm ayarlarında yan panelleri daraltıp açabilir ve odak görünümünü değiştirebilirsin. Masaüstünde panel kenarlarını sürükleyerek genişliklerini ayarla; terminal oturumlarını sekme veya ızgara görünümünde aç, ızgarada sürükleyerek sırala ve büyüt.

## Projeler, Git ve komutlar

**Komut kütüphanesi** bölümünde proje açmadan Flutter, Expo, Capacitor, Node.js, Android, iOS, .NET MAUI, Tauri, Electron, Unity, Godot ve diğer geliştirme ailelerinin komutlarını arayıp açıklamalarını görebilirsin. Kütüphaneyi `Ctrl+K` ile aç.

**Git** seçili projede branch ve dosya durumunu gösterir. GitHub CLI ile hesabı bağla; eksik commit kimliğini yalnızca o projeye ayarla. “Depo oluştur · commit et · gönder” özel bir GitHub deposu oluşturur, Git dosyalarını hazırlar, commit eder ve push eder. Uzakta dosya varsa geçmişin üstüne yazmadan durur. Var olan commitleri Fetch, Pull ve Push düğmeleriyle yönetebilirsin.

İskele açıldığında desteklenen editörlerin son çalışma alanlarını tarar. **Yeni projeleri al** ile bulunan klasörleri listeye aktarabilir veya soldaki aramayla diskte proje ara. Her terminal kendi sürecidir ve seçili proje klasöründe çalışır.

## Çalıştırma

Node.js gerekir.

```bash
npm install
npm run build
npm run install-desktop
```

Masaüstündeki İskele simgesi uygulamayı kendi penceresinde açar. Sunucu yalnızca bu bilgisayarda, `127.0.0.1:4317` üzerinde durur.

Geliştirme sırasında arayüz ve sunucu ayrıdır:

```bash
npm run dev
```

Arayüz `http://127.0.0.1:5173` adresindedir.
