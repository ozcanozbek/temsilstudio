# Temsil Studio

> Düşünceden temsile, temsilden anlayışa.

Metin, kitap, fiziksel nesne, ekran, çizim ve benzetmelerle **doğaçlama anlatım** yapıp bunu **sesli video** olarak kaydetmek için kişisel bir web stüdyosu. Uygulama sizin yerinize düşünmez, hazır konuşma metni dayatmaz; okumayı, çizmeyi, göstermeyi ve anlatmayı kolaylaştırır.

Sunucu gerektirmez. Tüm medya işlemleri cihazda yapılır, hiçbir kayıt dışarı gönderilmez. Ücretli API yoktur.

---

## Çalıştırma

Kamera ve mikrofon için sayfa **HTTPS** (veya `localhost`) üzerinden açılmalıdır. Derleme adımı yoktur; klasörü herhangi bir statik sunucu ile yayınlamak yeterlidir.

```bash
cd temsil-studio
python3 -m http.server 8080      # ya da: npx serve .
# tarayıcıda: http://localhost:8080
```

iPhone/iPad'de denemek için klasörü HTTPS veren bir statik barındırmaya koyun (GitHub Pages, Cloudflare Pages, Netlify vb.). Sonra Safari'de **Paylaş › Ana Ekrana Ekle** ile PWA olarak kurabilirsiniz.

## Ekran düzeni

| Alan | İçerik |
|---|---|
| Üst çubuk | Logo, çalışma adı (arşivi açar), ekran oranı, sahne seçimi, tam ekran, ayarlar |
| Sol / alt araç çubuğu | Kalem, fosforlu kalem, şekiller-oklar, metin, lazer, silgi, seç, Move, el, renk-stil, geçici işaret, temsil bileşenleri, geri/ileri al, temizle |
| Anlatım alanı | Tek kompozisyon tuvali: kaynak pencereleri + çizimler (önizleme = kaydın kendisi) |
| Alt çubuk | Yüz, Kitap, Ekran, Tahta, Metin, (Dosya), Mikrofon + seviye, Kayıt, Sahne, Hazırlık/Anlatım, Yayın |
| Ayarlar çekmecesi | Açılır-kapanır bölümler (ayrıntılar varsayılan kapalı) |

Kaynak düğmesine **dokunmak** kaynağı açar/gizler; **basılı tutmak** (veya sağ tık) ayarlarını açar.

### Hareketler (çakışmasız)

- **Çizim araçları:** tek parmak çizer. İkinci parmak değerse çizim iptal edilir ve parmakların altındaki pencerenin içeriği yakınlaştırılır/kaydırılır (tahta, PDF, okuyucu, kamera).
- **Move:** tek parmak pencereyi taşır, iki parmak pencereyi büyütür/küçültür. Bırakılan yerde kalır.
- **El:** pencere içindeki görüntüyü kaydırır, iki parmak yakınlaştırır; çift dokunuş başlangıç görünümüne döner.
- **⠿ tutamağı** ve sağ alt köşe tutamağı hangi araç seçili olursa olsun pencereyi taşır/boyutlandırır.
- **Apple Pencil** algılanınca (ayar açıksa) parmak çizmez, kaydırır.
- Masaüstü: Ctrl/⌘ + tekerlek yakınlaştırır, tekerlek kaydırır. Kısayollar: P kalem, H fosforlu, A ok, L çizgi, R dikdörtgen, O elips, T metin, E silgi, V seç, M taşı, Boşluk el, X lazer, U altını çiz, C bağlantı, 1–9 sahne, F tam ekran, B yayın modu, Ctrl+Z / Ctrl+Shift+Z.

## Mimari

```
index.html, css/app.css, manifest.webmanifest, sw.js (PWA)
js/
  main.js          açılış, çalışma işlemleri (aç/yeni/çoğalt/dışa-içe aktar)
  app.js           paylaşılan durum + kalıcı ayarlar (localStorage, yalnızca küçük ayarlar)
  caps.js          tarayıcı yetenek tespiti (çalıştırmadan önce)
  db.js            IndexedDB: projeler, varlıklar, kayıtlar, kayıt parçaları
  project.js       çalışma modeli, sahne ön ayarları, düzen üretimi, SceneManager (tek sahne yöneticisi)
  sources.js       SourceManager (tek kaynak yöneticisi): Facecam, Bookcam, Screencam, Dosya
  audio.js         AudioManager: mikrofon → kazanç → sessize alma → kalıcı kayıt hedefi
  pcm-worklet.js   ayrı WAV için ham PCM yakalama
  compositor.js    tek kompozisyon tuvali + çizim döngüsü (gizli sekmede Worker zamanlayıcısı)
  stage.js         işaretçi/dokunma hareketleri, pencere kontrolleri (DOM, kayda girmez)
  recorder.js      Recorder (ortak kayıt yöneticisi): MediaRecorder, parçalı saklama, kurtarma
  webm-duration.js WebM süre bilgisi düzeltmesi
  reader.js        dijital metin okuyucu (kelime yerleşimi, RTL, işaretler, büyüteç)
  pdf.js           pdf.js yükleyici (vendor/pdfjs, yerel kopya — dış istek yok)
  draw/objects.js  çizim nesneleri: geometri, çizim, isabet testi
  draw/engine.js   araçlar, katmanlar, seçim/dönüştürme, geri al, geçici işaret, lazer
  draw/templates.js temsil bileşenleri
  ui/*             araç çubuğu, paneller, arşiv, diyaloglar, simgeler
  i18n.js          Türkçe / İngilizce
```

**Temel kararlar**

- **Önizleme = kayıt.** Tüm kaynaklar, çizimler ve lazer tek bir `<canvas>` üzerinde birleştirilir; `canvas.captureStream()` ile kaydedilir. Pencere düğmeleri, seçim tutamaçları, güvenli alan kılavuzu ve paneller ayrı DOM/üst katmandadır → **videoya girmez**.
- **Kesintisiz ses.** Mikrofon Web Audio üzerinden kalıcı bir `MediaStreamDestination`'a bağlanır. Sahne, kaynak, hatta mikrofon cihazı değişse bile kayıttaki ses izi aynı kalır.
- **Sahneler akışları yeniden başlatmaz.** Sahne değişimi yalnızca pencere düzenini değiştirir. Bir kamera hiçbir sahnede görünmüyorsa veya kullanıcı “Kapat” derse serbest bırakılır.
- **Çözünürlükten bağımsız koordinatlar.** Sahne mantıksal boyutu orana göre sabittir (9:16 → 1080×1920). Çizimler katman koordinatlarında saklanır: sahne üstü, tahta dünyası, PDF/görsel sayfası, okuyucu metni, dondurulmuş kare. Yakınlaştırma/kaydırmada işaretler içerikle birlikte doğru yerde kalır.
- **Nesne modeli:** her çizim yerel geometri + (x, y, dönüş, sx, sy) dönüşümü taşır; taşıma/döndürme/ölçekleme kayıpsızdır. Geri al/ileri al katman anlık görüntüleriyle çalışır.
- **Parçalı kayıt:** MediaRecorder her saniye bir parça üretir, parçalar hemen IndexedDB'ye yazılır. Uzun kayıtta bellek dolmaz; sekme kapanırsa sonraki açılışta parçalar birleştirilip kurtarılır.

## Özellik durumu

### V1 — Temel stüdyo ✅
- Responsive, mobile-first arayüz; dikey/yatay telefon, tablet, masaüstü ve dikey monitör düzenleri
- Facecam (ön kamera, ayna, yuvarlak/köşe pencere), Bookcam (arka kamera, 90° döndürme, dondurma, dondurulmuş karede çizim, desteklenirse donanımsal zoom/odak/ışık/pozlama)
- Screencam (`getDisplayMedia`); desteklenmeyen cihazda otomatik olarak dosya yükleme (görsel, PDF, video, TXT)
- Mikrofon: cihaz seçimi, aç/kapat (sessize alma kaydı kesmez), seviye göstergesi, kazanç, gürültü azaltma/yankı/otomatik kazanç (varsayılan kapalı), 4 sn mikrofon testi, kulaklıkla dinleme, bağlantı kesintisi/sessizlik uyarısı ve otomatik yeniden bağlanma
- Whiteboard: sonsuz tahta, düz/kareli/çizgili/noktalı, renkli arka plan, çok sayfa, görsel ekleme, PNG dışa aktarma
- Pencereler: taşı, iki parmak/köşe ile boyutlandır (%5–100), içerik yakınlaştırma 1–5× (pencere boyutundan bağımsız), kaydırma, contain/cover/genişliğe sığdır, kırpma, ayna, köşe yuvarlaklığı, çerçeve renk/kalınlık/opaklık, pencere opaklığı, öne/arkaya, kilit, sınır dışına taşmama, otomatik kayıt
- Çizim: kalem, fosforlu kalem, düz çizgi, ok, çift yönlü ok, eğri ok, dikdörtgen, yuvarlatılmış dikdörtgen, daire, elips, karar kutusu, metin, altını çiz, bağlantı çizgisi (nesneler taşınınca bağlı kalır), silgi, seçim, Move, lazer; renk/kalınlık/opaklık/çizgi tipi/dolgu/yazı boyutu/yazı tipi; seç-taşı-döndür-boyutlandır-sil; geri/ileri al; onaylı temizleme
- 9:16, 16:9, 1:1, 4:5
- Sesli video kaydı: başlat/duraklat/devam/bitir, süre, geri sayım, kayıt göstergesi, ön izleme; kayıt sırasında sahne değiştirme, çizme, kamera taşıma, yakınlaştırma
- Dışa aktarma: 720p/1080p, 30/60 FPS, MP4 veya WebM (tarayıcı desteğine göre)

### V2 — Gelişmiş anlatım ✅
- Sahne yönetimi: 9 hazır sahne + yeni/çoğalt/adlandır/sil/ön ayara dön; her sahne **her ekran oranı için ayrı** düzen saklar (kaynaklar, konum, boyut, zoom, katman sırası, arka plan, çerçeve boşlukları, çizimler)
- Dijital metin okuyucu: yapıştırma, TXT, PDF metni; yazı boyutu, satır aralığı, yazı/arka plan rengi, yazı tipi (Nesih dahil); kelime/cümle vurgulama, altını çizme, seçili metni büyütme (büyüteç); yan sütunda açıklama veya notlar; metin üstüne çizim; orijinal metin değişmez; Türkçe, İngilizce, Arapça, Osmanlıca, **sağdan sola** doğru dizim
- PDF: sayfa sayfa gösterim, sayfaya bağlı işaretler (yakınlaştırmada yerinde kalır)
- 12 temsil bileşeni (düzenlenebilir, gruplu): Problem→Çözüm, Sebep→Sonuç, Önce/Sonra, İki ihtimal, İkilem, Karar ağacı, Akış şeması, Kavram haritası, Zaman çizelgesi, İç/Dış sahne, Karakter kartları, Bilgiden beceriye
- Geçici işaretleme (süre sonunda kaybolur) ve kalıcı işaretleme; lazer işaretçi
- Çerçeve boşlukları: üst/alt/sol/sağ 0–200 px veya %, bağlı değiştirme, renk (varsayılan siyah), Shorts güvenli alan kılavuzu (videoya dahil etme seçimi), iPhone çentik/ev çubuğu güvenli alanları (CSS `env(safe-area-inset-*)`)
- Hazırlık / Anlatım / Yayın modları; tarayıcı tam ekranı ya da uygulama içi genişletilmiş görünüm (akışlar yeniden başlatılmaz)

### V3 — Profesyonel üretim (kısmen)
- ✅ Ayrı ses dosyası: **WAV (kayıpsız PCM)** veya sıkıştırılmış (Opus/AAC); videoyla aynı anda başlar, duraklar, biter
- ✅ Parçalı kayıt, kurtarma, performans/depolama/sessizlik izleme, ekran uyanık tutma (Wake Lock)
- ✅ Çalışma arşivi: yeni, adlandır, aç, çoğalt, sil (onaylı), dışa aktar (varlıklar gömülü JSON), içe aktar; kayıt listesi, oynat, indir, sil (onaylı); depolama bilgisi ve kalıcı depolama isteği
- ✅ Harici kamera: masaüstünde her kaynak için cihaz seçimi (USB kamera, Mac'te iPhone Süreklilik Kamerası)
- ❌ **İkinci cihazı kamera olarak bağlama (WebRTC)** yapılmadı: sinyal sunucusu gerektirir; “gereksiz sunucu bağımlılığı oluşturma” ilkesi gereği ertelendi
- ❌ Tarayıcı içinde WebM→MP4 dönüştürme yok (ffmpeg.wasm ~30 MB ve özel başlıklar ister). Gerekirse: `ffmpeg -i kayit.webm -c:v libx264 -crf 18 -c:a aac -b:a 192k kayit.mp4`

## Test raporu

Otomatik testler **Chromium (Playwright) + sahte kamera/mikrofon** ile çalıştırıldı. Gerçek iPhone/iPad Safari'de **test edilmedi**; aşağıdaki “test edilmedi” satırları başarılı sayılmamalıdır.

| Kabul testi | Sonuç |
|---|---|
| Ön kamera açılıp kapanıyor mu? | ✅ Chromium (sahte cihaz) |
| Arka kamera kullanılabiliyor mu? | ✅ Chromium (sahte cihaz; `facingMode: environment` gerçek cihazda test edilmedi) |
| Ekran paylaşımı destekleniyor mu? | ✅ Chromium; iOS'ta desteklenmediği tespit edilip dosya alternatifi sunuluyor (gerçek iOS'ta test edilmedi) |
| Birden fazla kaynak birlikte | ✅ Facecam + Bookcam + Tahta + Dosya (Chromium). iPhone'da iki kameranın eşzamanlılığı çalışma anında ölçülüp hızlı geçişe düşülüyor — **gerçek cihazda test edilmedi** |
| Pencereler taşınıp boyutlandırılabiliyor mu? / bırakılan yerde kalıyor mu? | ✅ Move aracı, ⠿ tutamağı, iki parmak (CDP dokunma) |
| Görüntü içinde yakınlaştırma | ✅ İki parmak ve el aracı (PDF 1→3,67×, tahta) |
| Çizimler doğru yerde kalıyor mu? | ✅ PDF'de yakınlaştırma sonrası işaret içerik katmanında; sayfa değişince ayrı katman |
| Çizimler seçilip düzenlenebiliyor mu? | ✅ seç, taşı, ölçekle (1,75×), döndür (61°), sil, geri al/ileri al |
| Tam ekran geçişinde görüntü/ses korunuyor mu? | ⚠️ Tasarım gereği akışlara dokunulmuyor; otomatik testte tam ekran API'si çalıştırılmadı |
| Sahne değişiminde mikrofon kaydı kesiliyor mu? | ✅ Kesilmiyor: kayıt sırasında sahne değiştirildi, mikrofon ve kamera canlı kaldı; çıktıda ses baştan sona var |
| Ses ve görüntü senkron mu? | ✅ Video 6,44 sn ↔ ayrı WAV 6,45 sn. Dudak senkronu gerçek cihazda **ölçülmedi** |
| Sahne video olarak kaydediliyor mu? / çizimler kayıtta görünüyor mu? | ✅ ffmpeg ile kare çıkarıldı: kamera + yuvarlak facecam + kalem + ok + tahta çizimi görünüyor |
| Kontrol panelleri kaydın dışında mı? | ✅ Kareler incelendi, arayüz öğesi yok |
| 9:16 ve 16:9 doğru oranlarda mı? | ✅ 9:16 kayıtlar ffprobe ile 1080×1920 ve 720×1280 doğrulandı; 16:9'da tuval 1920×1080 oluyor (16:9 kayıt dosyası ayrıca ffprobe'lanmadı) |
| Kayıt dosyası oynatılabiliyor mu? | ✅ MP4 (H.264) ve WebM (VP9+Opus, süre bilgisi düzeltilmiş) ffprobe/ffmpeg ile okundu. Cihaz oynatıcısında test edilmedi |
| Ayarlar yeniden açıldığında korunuyor mu? | ✅ Sayfa yenilendi: oran, sahne, tahta çizimleri, metin işaretleri, PDF geri geldi |
| Desteklenmeyen özelliklerde anlaşılır uyarı | ✅ Ekran paylaşımı yok, HTTPS yok, kayıt yok, iki kamera yok, kamera denetimi yok, MP4 yok uyarıları |

**Test edilemeyen / bilinen sınırlamalar**

- iPhone/iPad Safari, Firefox ve gerçek kameralar/mikrofonlar test edilmedi (bu ortamda gerçek cihaz yok).
- iOS: ekran paylaşımı yok; uygulamadan çıkınca kamera durur (kayıt devam eder ama görüntü donar); ön+arka kamera çoğu iPhone'da aynı anda çalışmaz; tarayıcı tam ekranı iPhone'da yok (uygulama içi genişletilmiş görünüm kullanılır).
- Başka sekmeye geçildiğinde (ekran paylaşımı sırasında) çizim döngüsü bir Worker zamanlayıcısıyla sürdürülür; bu davranış otomatik testte doğrulanmadı.
- Headless Chromium AAC kodlayıcı içermediği için testte MP4 sesi Opus çıktı; normal Chrome/Edge ve Safari'de AAC (`mp4a.40.2`) tercih edilir. Opus'lu MP4'ü bazı eski oynatıcılar açmayabilir.
- Okuyucuda “açıklama yan sütunu” dar (dikey) pencerede metni küçültür; yakınlaştırma/el aracıyla okunur.
- Dondurulmuş kare ve üzerindeki çizimler oturum boyunca tutulur, çalışmaya kaydedilmez.
- Okuyucu metni işaretlerden sonra ortadan değiştirilirse kelime dizinli işaretler kayabilir (sona ekleme güvenlidir).
- Tarayıcı deposu silinebilir (Safari 7 gün kuralı, depo temizliği). Önemli kayıtları hemen indirin; “Kalıcı depolama iste” düğmesi vardır.

## Gizlilik

- Kamera/mikrofon izni yalnızca kullanıcı bir kaynağı açtığında istenir; izin olmadan kayıt başlamaz.
- Açık kaynaklar alt çubukta nokta ile, kayıt kırmızı gösterge ile görünür.
- Kapatılan kameralar serbest bırakılır.
- Medya, kayıt ve çalışmalar yalnızca cihazdaki IndexedDB'de tutulur; ağa gönderilmez. Uygulamada gizli anahtar yoktur.

## Lisanslar

- pdf.js (`vendor/pdfjs`) — Apache License 2.0, Mozilla.
