# 🎓 Acadix — Student Academic Planner, AI Scheduler & Grade Monitor

> **Aplikasi Web Manajemen Akademik Mahasiswa Modern**, dirancang khusus untuk berjalan mulus di browser laptop maupun saat dikemas menjadi aplikasi **Android APK** di smartphone.

---

## 🌟 Daftar Fitur Lengkap

### 1. Manajemen Akademik (Fitur Utama)
- **Jadwal Kuliah & Ujian**: Dilengkapi sistem pengingat otomatis (notification badge & countdown timer) yang menampilkan informasi ruangan, nama dosen pengampu, dan waktu perkuliahan/ujian.
- **Kalender Akademik Terintegrasi**: Menggunakan library interaktif **FullCalendar.js v6** untuk mencatat tanggal penting kampus seperti periode KRS-an, batas akhir pembayaran UKT, minggu tenang, UTS, UAS, dan libur semester.
- **Penyimpanan Berkas / Tugas**: Ruang terorganisir untuk mengunggah dan mengelompokkan berkas kuliah (PDF materi slide dosen, modul praktikum, scan KTM, atau file tugas/laporan) yang dikategorikan berdasarkan mata kuliah dengan fitur unduh dan pratinjau.

### 2. Pemantau Nilai & Kelulusan
- **Kalkulator Simulasi IPS & IPK**: Simulasi target nilai huruf (A, B+, B, C+, C, D, E) untuk menghitung Indeks Prestasi Semester (IPS) serta memproyeksikan IPK Kumulatif akhir secara *real-time* lengkap dengan status predikat kelulusan (misal: *Cum Laude*).
- **Target Kelulusan SKS**: Visualisasi interaktif berupa *Circular Progress Gauge* dan *Linear Progress Bar* untuk memantau sisa SKS yang harus ditempuh menuju target kelulusan standar 144 SKS (S1).

### 3. Produktivitas & Manajemen Waktu
- **To-Do List Tugas Kuliah**: Daftar tugas yang otomatis diurutkan berdasarkan *deadline* terdekat, lengkap dengan badge status sisa waktu (*Hari Ini, Besok / H-1, Lewat Deadline*), skala prioritas, dan filter tugas.
- **Catatan Digital Kuliah**: Tempat praktis mencatat poin-poin penting dan kisi-kisi ujian dari dosen saat kuliah berlangsung, dilengkapi fitur pencarian cepat (*search*), tag topik, dan tombol *Copy to Clipboard*.

---

## 🤖 2 Fitur Spesial: AI & Push Notification

### 1. FITUR AI (Input Otomatis)
- **Multi-Input**: Sedia area teks (*textarea*) untuk menempel chat WhatsApp grup kelas atau pengumuman dosen, serta tombol/drag-and-drop **Upload Foto Jadwal** (foto silabus / foto kartu ujian).
- **Google Gemini 2.5 Flash**: Terintegrasi pada backend Node.js/Express (`gemini-2.5-flash`) dengan prompt internal cerdas untuk mengekstrak data teks berantakan atau foto menjadi struktur JSON terstandar: `title`, `type` (*Kuliah/Ujian/Tugas/Akademik*), `date` (*YYYY-MM-DD*), `time` (*HH:MM*), `room`, dan `lecturer`.
- **Otomatis Tanpa Input Manual**: Hasil ekstraksi dari Gemini AI langsung otomatis disisipkan ke dalam **FullCalendar.js** di halaman utama dan kalender otomatis melompat (*gotoDate*) ke tanggal agenda baru.

### 2. FITUR NOTIFIKASI OTOMATIS (OneSignal REST API)
- Backend Express mengeksekusi HTTP POST Request ke endpoint REST API OneSignal (`https://onesignal.com/api/v1/notifications`).
- Begitu Fitur AI berhasil menambahkan jadwal baru, sistem otomatis menembak push notification massal ke HP seluruh pengguna terdaftar (`"Subscribed Users"`).
- Isi notifikasi dinamis sesuai hasil ekstraksi AI, contoh:
  > *"Jadwal Baru! [Jenis Kegiatan] [Nama Matkul] telah ditambahkan untuk tanggal [Tanggal] di [Ruangan]."*

---

## 📱 Standar UI/UX Responsif & Mobile-First
- **Flexbox & CSS Grid**: Layout beradaptasi proporsional dari layar smartphone minimal **320px**, tablet, hingga monitor desktop **1440px**.
- **Perbedaan Layout Cerdas**:
  - **Layar Smartphone (Mobile)**: Bagian Input AI berada di **ATAS** dan Kalender berada di **BAWAH** secara vertikal.
  - **Layar Laptop / Monitor (Desktop)**: Bagian Input AI berjejer di sebelah **KIRI** (390px) dan FullCalendar berada di sebelah **KANAN** (1fr) secara harmonis.
- **Navigasi Khusus**:
  - **Desktop**: Menu navigasi horizontal lengkap di header atas.
  - **Mobile**: Navigasi bawah (*Bottom Navigation Bar*) yang ergonomis dan ramah jempol (*thumb-friendly*), ditambah menu samping *Drawer*.
- **Satuan Relatif**: Menggunakan `rem`, `em`, `clamp()`, dan `%` untuk menjaga konsistensi tipografi proporsional tanpa *hardcoded px* pada teks utama.
- **Safe Wrapper Padding**: Padding aman minimal `1rem` (16px) di mobile agar konten tidak menempel ke pinggiran bezel atau lekukan layar HP (*notch/island*).

---

## 📁 Struktur Direktori Proyek

```text
portofolio apk/
├── public/
│   ├── index.html                 # Struktur semantik HTML5 & antarmuka responsif
│   ├── manifest.json              # Web App Manifest PWA / APK
│   ├── sw.js                      # Service Worker offline cache
│   ├── css/
│   │   ├── style.css              # Desain visual, tema, typography scale, buttons & cards
│   │   ├── responsive.css         # Breakpoint mobile-first, grid adaptif, bottom navigation
│   │   └── fullcalendar-custom.css# Tema custom FullCalendar.js dark/light mode
│   ├── js/
│   │   ├── app.js                 # Kontrol tab navigasi, tema (Dark/Light), modal & toast
│   │   ├── calendar.js            # Inisialisasi FullCalendar, detail modal, countdown kelas
│   │   ├── ai-schedule.js         # Handler input AI Gemini (Chat WA / Foto) & auto-insert
│   │   ├── grades-calculator.js   # Kalkulator simulasi IPS/IPK & target SKS kelulusan
│   │   ├── file-manager.js        # Unggah & filter berkas kuliah per mata kuliah
│   │   ├── tasks-notes.js         # To-do list (urut deadline) & catatan kuliah dosen
│   │   └── onesignal-client.js    # Inisialisasi OneSignal Web SDK di sisi browser
│   └── assets/
│       ├── icon.svg               # Vektor logo Acadix
│       ├── icon-192.png           # Ikon aplikasi 192x192
│       └── icon-512.png           # Ikon aplikasi 512x512
├── data/
│   ├── events.json                # Database lokal jadwal & kalender akademik
│   ├── tasks.json                 # Database lokal to-do list tugas
│   ├── notes.json                 # Database lokal catatan dosen
│   ├── grades.json                # Database lokal riwayat & simulasi nilai
│   └── files.json                 # Database lokal metadata berkas kuliah
├── uploads/                       # Folder penyimpanan fisik file kuliah & foto silabus
├── .env.example                   # Contoh konfigurasi environment variables
├── .env                           # File konfigurasi API Key (Gemini & OneSignal)
├── package.json                   # Dependensi Node.js & Express
├── server.js                      # Server backend REST API, Gemini AI & OneSignal
└── README.md                      # Dokumentasi teknis proyek
```

---

## 🚀 Cara Menjalankan Aplikasi

### 1. Prasyarat
Pastikan komputer telah terinstal **Node.js** (versi 18 ke atas) dan **npm**.

### 2. Instalasi Dependensi
Buka terminal pada folder proyek ini, lalu jalankan:
```bash
npm install
```

### 3. Konfigurasi Environment Variables (`.env`)
Buka file `.env` di root folder dan masukkan API Key Anda:
```env
PORT=5556

# Dapatkan di Google AI Studio: https://aistudio.google.com/
GEMINI_API_KEY=AIzaSy...

# Dapatkan di Dashboard OneSignal: https://dashboard.onesignal.com/
ONESIGNAL_APP_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
ONESIGNAL_REST_KEY=os_v2_app_xxxxxxxxxxxxxxxxxxxxxxxxxx
```

> **Catatan Fleksibilitas**: Jika API Key belum diisi, aplikasi tetap dapat dijalankan secara instan! Backend Acadix dilengkapi modul *Smart Fallback Parser* yang menyimulasikan hasil ekstraksi AI dan notifikasi sehingga Anda dapat mendemokan seluruh fitur secara langsung.

### 4. Menjalankan Server
```bash
npm start
```
Buka browser dan akses:
```
http://localhost:5556
```

---

## 🔒 Checklist Kesiapan Produksi (Production Deployment Checklist)

Untuk memastikan seluruh fitur (terutama **OneSignal Push Notifications**, **Background Service Worker**, dan **PWA**) berjalan optimal di server produksi (Vercel, Railway, Render, VPS Ubuntu / Cloudflare), ikuti panduan berikut:

### 1. Wajib HTTPS (SSL/TLS)
- Web Push Notification dan Service Worker modern **hanya dapat berjalan di protokol aman HTTPS** (kecuali `localhost` untuk mode pengembangan).
- Pastikan domain publik Anda memiliki sertifikat SSL aktif (misalnya melalui Let's Encrypt atau Cloudflare SSL).

### 2. Service Worker di Root Domain
- File `OneSignalSDKWorker.js` wajib dapat diakses langsung pada path root: `https://domain-anda.com/OneSignalSDKWorker.js`.
- Express di `server.js` telah dikonfigurasi melayani file dari folder `public/`, sehingga `public/OneSignalSDKWorker.js` otomatis dapat diakses pada root.

### 3. Konfigurasi Dashboard OneSignal
- Masuk ke [OneSignal Dashboard](https://dashboard.onesignal.com/).
- Buka **Settings** ➔ **Platforms** ➔ **Web Push**.
- Masukkan URL situs produksi Anda (misal: `https://acadix.my.id`).
- Jika menggunakan Safari Web Push di macOS, masukkan `Safari Web ID` yang dibuat di dashboard OneSignal.

### 4. Apple Web Push di iOS Safari (iPhone / iPad)
- Sejak iOS 16.4, Apple mendukung Web Push Notification untuk aplikasi web dengan syarat:
  1. Pengguna wajib menambahkan website ke layar utama menggunakan menu Share ➔ **"Add to Home Screen" (Tambahkan ke Layar Utama)**.
  2. Izin notifikasi diminta setelah aplikasi dibuka dari ikon layar utama tersebut.
  3. Acadix sudah memiliki `manifest.json` dan ikon PWA lengkap (192px & 512px) untuk memenuhi standar ini.

### 5. Background Scheduler & Timezone WIB (UTC+7)
- Server backend menjalankan cron background setiap 30 detik untuk memonitor jadwal yang mendekati waktu mulai.
- Tiga lapis pengingat otomatis:
  * **H-1 Hari (24 Jam)**: Pengingat persiapan materi & berkas.
  * **1 Jam Sebelum Acara**: Pengingat bersiap menuju ruangan kelas.
  * **10 Menit Sebelum Acara (Mepet)**: Peringatan darurat agar tidak terlambat.
- Seluruh timestamp dihitung presisi berdasarkan waktu Indonesia Barat (WIB, UTC+7) sehingga tidak terjadi pergeseran jam pada server VPS luar negeri.

---

## 📲 Cara Mengubah Web Menjadi Aplikasi Android (APK)

Aplikasi ini sudah berstandar **Progressive Web App (PWA)** dengan `manifest.json` dan `sw.js` aktif:

1. **Opsi 1 — Langsung Install dari Browser HP (Chrome / Samsung Internet)**:
   - Akses web melalui HP Anda.
   - Ketuk menu titik tiga di pojok kanan atas Chrome, lalu pilih **"Tambahkan ke Layar Utama" (Add to Home screen)** / **"Install App"**.
   - Aplikasi akan terpasang di HP layaknya aplikasi native tanpa URL bar browser!

2. **Opsi 2 — Build Jadi APK Resmi dengan PWABuilder (Gratis & Cepat)**:
   - Deploy web ini (misal via Vercel, Railway, atau Render).
   - Masukkan URL web Anda ke situs [PWABuilder.com](https://www.pwabuilder.com/).
   - Klik **Package for Android** -> Download file `.apk` / `.aab` siap pasang di HP atau rilis ke Google Play Store.

3. **Opsi 3 — Menggunakan Capacitor / Bubblewrap CLI**:
   ```bash
   npm i -g @bubblewrap/cli
   bubblewrap init --manifest="http://your-domain.com/manifest.json"
   bubblewrap build
   ```

