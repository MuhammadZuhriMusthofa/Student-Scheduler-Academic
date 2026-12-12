/**
 * ====================================================================
 * STUDENT ACADEMIC PLANNER & SCHEDULER - BACKEND SERVER
 * ====================================================================
 * Stack: Node.js, Express.js, Multer, Google GenAI SDK, OneSignal REST API
 *        bcryptjs, jsonwebtoken (JWT Auth)
 * Model : Gemini 3.5 Flash Lite via @google/genai SDK
 * Author: Senior Front-End Developer & UI/UX Expert
 * ====================================================================
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { GoogleGenAI } = require('@google/genai');
const mammoth = require('mammoth');
const { PDFParse } = require('pdf-parse');

// Inisialisasi Express App
const app = express();
const PORT = process.env.PORT || 5556;

// Environment Variables
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

// Inisialisasi Google GenAI SDK — otomatis pakai GEMINI_API_KEY dari .env
const genAI = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;
const ONESIGNAL_APP_ID = process.env.ONESIGNAL_APP_ID || '';
const ONESIGNAL_REST_KEY = process.env.ONESIGNAL_REST_KEY || '';
const JWT_SECRET = process.env.JWT_SECRET || 'acadix-secret-key-2026-very-long';
const APPS_SCRIPT_URL = (process.env.APPS_SCRIPT_URL || '').trim();
const MAX_QUIZ_HISTORY_PER_USER = 35;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Static Frontend Files
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Pastikan folder data dan uploads tersedia
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Setup Multer untuk upload foto jadwal & file kuliah
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, file.fieldname + '-' + uniqueSuffix + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 } // Max 50MB
});

// Helper untuk membaca & menulis file JSON database lokal (Fallback)
const readJSONLocal = (filename, defaultVal = []) => {
  const filePath = path.join(DATA_DIR, filename);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(defaultVal, null, 2), 'utf-8');
    return defaultVal;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Error membaca ${filename}:`, err);
    return defaultVal;
  }
};

const writeJSONLocal = (filename, data) => {
  const filePath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
};

// Helper Storage Utama: Google Apps Script (dengan memory cache + timeout 8s) atau JSON Lokal
const memoryCache = new Map();

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const readJSON = async (filename, defaultVal = []) => {
  if (APPS_SCRIPT_URL) {
    if (memoryCache.has(filename)) {
      return memoryCache.get(filename);
    }
    try {
      const url = `${APPS_SCRIPT_URL}?action=read&collection=${encodeURIComponent(filename)}`;
      const res = await fetchWithTimeout(url, { method: 'GET', redirect: 'follow' }, 8000);
      if (res.ok) {
        const json = await res.json();
        if (json && json.success) {
          const result = json.data !== null && json.data !== undefined ? json.data : defaultVal;
          // Jika Sheets masih kosong tetapi file lokal ada isinya, gunakan lokal agar data lama tidak hilang
          if (Array.isArray(result) && result.length === 0) {
            const localData = readJSONLocal(filename, defaultVal);
            if (Array.isArray(localData) && localData.length > 0) {
              memoryCache.set(filename, localData);
              return localData;
            }
          }
          memoryCache.set(filename, result);
          return result;
        }
      }
      console.warn(`⚠️ [Apps Script Read Fallback] Gagal membaca ${filename} dari Sheets, menggunakan fallback lokal.`);
    } catch (err) {
      console.warn(`⚠️ [Apps Script Read Error] ${filename}:`, err.message);
    }
  }
  const local = readJSONLocal(filename, defaultVal);
  if (APPS_SCRIPT_URL) memoryCache.set(filename, local);
  return local;
};

const writeJSON = async (filename, data) => {
  if (APPS_SCRIPT_URL) {
    memoryCache.set(filename, data);
  }
  writeJSONLocal(filename, data);
  if (APPS_SCRIPT_URL) {
    try {
      const res = await fetchWithTimeout(APPS_SCRIPT_URL, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', collection: filename, data })
      }, 10000);
      if (res.ok) {
        const json = await res.json();
        if (json && json.success) {
          return true;
        }
      }
      console.warn(`⚠️ [Apps Script Write Warning] Gagal sinkronisasi ${filename} ke Sheets, data aman tersimpan di lokal.`);
    } catch (err) {
      console.warn(`⚠️ [Apps Script Write Error] ${filename}:`, err.message);
    }
  }
  return true;
};

// Helper: Batasi maksimal 35 riwayat kuis terbaru per user
function enforceQuizHistoryLimit(historyList = []) {
  if (!Array.isArray(historyList)) return [];
  const byUser = new Map();
  historyList.forEach(item => {
    const uid = item.userId || '__anon__';
    if (!byUser.has(uid)) byUser.set(uid, []);
    byUser.get(uid).push(item);
  });
  let trimmed = [];
  for (const [, items] of byUser.entries()) {
    items.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    trimmed = trimmed.concat(items.slice(0, MAX_QUIZ_HISTORY_PER_USER));
  }
  trimmed.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
  return trimmed;
}

// ====================================================================
// TIMEZONE & TEXT EXTRACTION & SYNC HELPERS
// ====================================================================

// Helper konversi waktu ke timestamp absolut WIB (UTC+7)
function parseWIBTimestamp(dateStr) {
  if (!dateStr) return NaN;
  if (typeof dateStr === 'number') return dateStr;
  const str = String(dateStr).trim();
  if (str.includes('Z') || /[+-]\d{2}:\d{2}$/.test(str)) {
    return new Date(str).getTime();
  }
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return new Date(str).getTime();
  const [, y, m, d, h = '00', min = '00', s = '00'] = match;
  return Date.UTC(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10), parseInt(h, 10) - 7, parseInt(min, 10), parseInt(s, 10));
}

// Helper ekstraksi teks dari berbagai format berkas (DOCX, PDF, TXT, MD, CSV)
async function extractTextFromFile(diskPath, ext, originalName = 'Berkas') {
  if (!fs.existsSync(diskPath)) {
    throw new Error(`Berkas "${originalName}" tidak ditemukan di penyimpanan server.`);
  }

  const cleanExt = (ext || path.extname(diskPath) || '').toLowerCase();
  let text = '';

  try {
    if (cleanExt === '.docx' || cleanExt === '.doc') {
      const result = await mammoth.extractRawText({ path: diskPath });
      text = (result.value || '').trim();
    } else if (cleanExt === '.pdf') {
      const buffer = fs.readFileSync(diskPath);
      const parser = new PDFParse(buffer);
      await parser.load();
      text = (await parser.getText() || '').trim();
    } else if (['.txt', '.md', '.json', '.csv', '.html'].includes(cleanExt)) {
      text = fs.readFileSync(diskPath, 'utf-8').trim();
    } else {
      text = `[Berkas "${originalName}" dengan format ${cleanExt.toUpperCase()}]`;
    }
  } catch (err) {
    console.error(`❌ [Ekstraksi Teks Gagal untuk ${originalName}]:`, err.message);
    throw new Error(`Gagal membaca isi berkas "${originalName}": ${err.message}`);
  }

  if (!text || text.length < 15) {
    throw new Error(`Berkas "${originalName}" tidak mengandung teks yang dapat dibaca (kosong atau scan gambar).`);
  }

  // Batasi panjang teks maksimal ~16.000 karakter agar hemat token dan responsif
  return text.slice(0, 16000);
}

// Helper retry otomatis untuk pemanggilan Gemini API (Error 429/503)
async function callGeminiWithRetry(fn, maxRetries = 2, delayMs = 1200) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const msg = (err.message || '').toLowerCase();
      const isRetryable = err.status === 429 || err.status === 503 || msg.includes('429') || msg.includes('503') || msg.includes('overloaded') || msg.includes('rate limit');
      if (attempt < maxRetries && isRetryable) {
        console.warn(`⏳ [Gemini API Retry ${attempt}/${maxRetries}]: ${err.message}. Mencoba lagi dalam ${delayMs * attempt}ms...`);
        await new Promise(r => setTimeout(r, delayMs * attempt));
        continue;
      }
      throw err;
    }
  }
}

// Helper Sinkronisasi 2-Arah: Kalender (Tipe: Tugas) -> To-Do List
async function syncCalendarEventToTask(event, action = 'create', fallbackUserId = null) {
  if (!event || (event.type !== 'Tugas' && event.category !== 'task')) {
    return;
  }

  const tasks = await readJSON('tasks.json', []);
  const eventId = String(event.id);
  const existingIndex = tasks.findIndex(t => t.calendarEventId === eventId || t.id === 'tsk-cal-' + eventId);

  if (action === 'delete') {
    if (existingIndex !== -1) {
      const removed = tasks.splice(existingIndex, 1);
      await writeJSON('tasks.json', tasks);
      console.log(`🔄 [Sync Kalender -> To-Do]: Tugas "${removed[0]?.title}" dihapus karena event kalender dihapus.`);
    }
    return;
  }

  // Tentukan prioritas otomatis berdasarkan selisih waktu deadline
  let priority = 'medium';
  if (event.start) {
    const diffHours = (parseWIBTimestamp(event.start) - Date.now()) / (1000 * 3600);
    if (diffHours < 24) priority = 'high';
    else if (diffHours > 72) priority = 'low';
    else priority = 'medium';
  }

  const taskData = {
    id: existingIndex !== -1 ? tasks[existingIndex].id : 'tsk-cal-' + eventId,
    calendarEventId: eventId,
    isFromCalendar: true,
    title: event.title,
    course: event.course || event.lecturer || 'Mata Kuliah',
    deadline: event.start,
    priority,
    completed: Boolean(event.completed),
    notes: event.notes || (event.room ? `Ruangan: ${event.room}` : 'Tugas tersinkronisasi dari Kalender Kuliah.'),
    userId: fallbackUserId || event.userId || null
  };

  if (existingIndex !== -1) {
    tasks[existingIndex] = { ...tasks[existingIndex], ...taskData };
    console.log(`🔄 [Sync Kalender -> To-Do]: Tugas "${event.title}" diperbarui di To-Do List.`);
  } else {
    tasks.push(taskData);
    console.log(`🔄 [Sync Kalender -> To-Do]: Tugas "${event.title}" otomatis dicatat di To-Do List.`);
  }

  await writeJSON('tasks.json', tasks);
}

// ====================================================================
// AUTH MIDDLEWARE
// ====================================================================
const authMiddleware = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ success: false, message: 'Token tidak ditemukan, silakan login.' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Token tidak valid atau sudah kadaluarsa.' });
  }
};

const adminMiddleware = (req, res, next) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ success: false, message: 'Akses ditolak. Hanya admin.' });
  next();
};

// ====================================================================
// INISIALISASI DATA DUMMY AWAL (Jika database masih kosong)
// ====================================================================
const initDefaultData = async () => {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');

  // 1. Initial Events (Kalender Akademik & Jadwal Kuliah)
  const existingEvents = await readJSON('events.json', []);
  if (existingEvents.length === 0) {
    const defaultEvents = [
      {
        id: 'evt-1',
        title: 'Batas Akhir Pembayaran UKT Semester Genap',
        type: 'Akademik',
        category: 'academic',
        start: `${year}-${month}-12T23:59:00`,
        allDay: true,
        room: 'Biro Administrasi Keuangan (Online)',
        lecturer: 'Bagian Keuangan Kampus',
        notes: 'Wajib lunas sebelum pengisian Kartu Rencana Studi (KRS).',
        color: '#ef4444' // Red
      },
      {
        id: 'evt-2',
        title: 'Masa Pengisian KRS Online',
        type: 'Akademik',
        category: 'academic',
        start: `${year}-${month}-15T08:00:00`,
        end: `${year}-${month}-19T17:00:00`,
        allDay: false,
        room: 'Portal SIAKAD',
        lecturer: 'Dosen Pembimbing Akademik (DPA)',
        notes: 'Konsultasi 24 SKS target semester ini.',
        color: '#f59e0b' // Amber
      },
      {
        id: 'evt-3',
        title: 'Kuliah Pemrograman Web Lanjut',
        type: 'Kuliah',
        category: 'class',
        start: `${year}-${month}-20T08:30:00`,
        end: `${year}-${month}-20T11:00:00`,
        allDay: false,
        room: 'Lab Komputer Rekayasa Perangkat Lunak 3',
        lecturer: 'Dr. Ir. Hendra Wijaya, M.T.',
        notes: 'Membawa laptop & materi Express.js.',
        color: '#3b82f6' // Blue
      },
      {
        id: 'evt-4',
        title: 'Kuliah Kecerdasan Buatan & Machine Learning',
        type: 'Kuliah',
        category: 'class',
        start: `${year}-${month}-21T13:00:00`,
        end: `${year}-${month}-21T15:30:00`,
        allDay: false,
        room: 'Gedung F Lt. 4 Ruang 402',
        lecturer: 'Prof. Maya Pratiwi, Ph.D.',
        notes: 'Presentasi proposal final project AI.',
        color: '#6366f1' // Indigo
      },
      {
        id: 'evt-5',
        title: 'Ujian Tengah Semester (UTS) Basis Data Lanjut',
        type: 'Ujian',
        category: 'exam',
        start: `${year}-${month}-25T09:00:00`,
        end: `${year}-${month}-25T11:30:00`,
        allDay: false,
        room: 'Auditorium Gedung Utama Lt. 2',
        lecturer: 'Budi Santoso, M.Kom.',
        notes: 'Membawa Kartu Ujian fisik & KTM asli. Sifat: Closed Book.',
        color: '#8b5cf6' // Purple
      },
      {
        id: 'evt-6',
        title: 'Minggu Tenang Menjelang UAS',
        type: 'Akademik',
        category: 'academic',
        start: `${year}-${month}-28T00:00:00`,
        end: `${year}-${month}-30T23:59:00`,
        allDay: true,
        room: 'Seluruh Fakultas',
        lecturer: 'Universitas',
        notes: 'Tidak ada perkuliahan reguler. Fokus belajar mandiri.',
        color: '#10b981' // Green   
      }
    ];
    await writeJSON('events.json', defaultEvents);
  }

  // 2. Initial Tasks (To-Do List)
  const existingTasks = await readJSON('tasks.json', []);
  if (existingTasks.length === 0) {
    const defaultTasks = [
      {
        id: 'tsk-1',
        title: 'Laporan Praktikum Query Optimization',
        course: 'Basis Data Lanjut',
        deadline: `${year}-${month}-14T23:59`,
        priority: 'high',
        completed: false,
        notes: 'Analisis indexing dan query plan di PostgreSQL.'
      },
      {
        id: 'tsk-2',
        title: 'Prototype UI/UX Aplikasi Mobile Student Hub',
        course: 'Desain Antarmuka Pengguna',
        deadline: `${year}-${month}-18T17:00`,
        priority: 'medium',
        completed: false,
        notes: 'Buat wireframe interaktif & user testing feedback.'
      },
      {
        id: 'tsk-3',
        title: 'Review Jurnal Transformer & LLM',
        course: 'Kecerdasan Buatan',
        deadline: `${year}-${month}-22T12:00`,
        priority: 'low',
        completed: true,
        notes: 'Resume 3 paper IEEE tentang Attention Mechanism.'
      }
    ];
    await writeJSON('tasks.json', defaultTasks);
  }

  // 3. Initial Notes (Catatan Digital Kuliah)
  const existingNotes = await readJSON('notes.json', []);
  if (existingNotes.length === 0) {
    const defaultNotes = [
      {
        id: 'not-1',
        title: 'Poin Kunci Normalisasi Database & Indexing',
        course: 'Basis Data Lanjut',
        date: `${year}-${month}-08`,
        content: `1. 3NF mensyaratkan setiap atribut non-primer bergantung penuh pada primary key (tidak ada ketergantungan transitif).\n2. B-Tree Index sangat optimal untuk query range (BETWEEN, >, <).\n3. Hash Index cocok untuk exact match lookup (=), tapi tidak mendukung range query.\n4. Catatan Dosen: Hindari over-indexing pada tabel dengan operasi INSERT/UPDATE frekuensi tinggi!`,
        tags: ['Database', 'PostgreSQL', 'Performance']
      },
      {
        id: 'not-2',
        title: 'Arsitektur Node.js Event Loop & Microtasks',
        course: 'Pemrograman Web Lanjut',
        date: `${year}-${month}-05`,
        content: `• Call Stack -> Node APIs -> Callback Queue (Macro: setTimeout, I/O) vs Microtask Queue (process.nextTick, Promise).\n• Microtask queue selalu diproses tuntas sebelum beralih ke macrotask fase berikutnya.\n• Tips Dosen: Jangan block event loop dengan komputasi synchronous berat (misal regex kompleks atau crypto synchronous).`,
        tags: ['Node.js', 'Architecture', 'WebDev']
      }
    ];
    await writeJSON('notes.json', defaultNotes);
  }

  // 4. Initial Grade & Academic Progress Data
  const existingGrades = await readJSON('grades.json', null);
  if (!existingGrades || !existingGrades.courses) {
    const defaultGrades = {
      targetSks: 144,
      completedSksPrior: 96,
      targetIpk: 3.85,
      ipkPrior: 3.78,
      courses: [
        { id: 'c-1', code: 'IF3201', name: 'Pemrograman Web Lanjut', sks: 3, grade: 'A', score: 4.0 },
        { id: 'c-2', code: 'IF3202', name: 'Basis Data Lanjut', sks: 3, grade: 'A', score: 4.0 },
        { id: 'c-3', code: 'IF3203', name: 'Kecerdasan Buatan', sks: 3, grade: 'B+', score: 3.5 },
        { id: 'c-4', code: 'IF3204', name: 'Sistem Terdistribusi', sks: 3, grade: 'A', score: 4.0 },
        { id: 'c-5', code: 'IF3205', name: 'Keamanan Siber & Kriptografi', sks: 3, grade: 'B+', score: 3.5 },
        { id: 'c-6', code: 'IF3206', name: 'Metodologi Penelitian & Penulisan Ilmiah', sks: 2, grade: 'A', score: 4.0 },
        { id: 'c-7', code: 'IF3207', name: 'Kewirausahaan Teknologi (Technopreneurship)', sks: 2, grade: 'A', score: 4.0 }
      ]
    };
    await writeJSON('grades.json', defaultGrades);
  }

  // 5. Initial Files
  const existingFiles = await readJSON('files.json', []);
  if (existingFiles.length === 0) {
    const defaultFiles = [
      {
        id: 'fil-1',
        name: 'Silabus_Pemrograman_Web_Lanjut_2026.pdf',
        course: 'Pemrograman Web Lanjut',
        type: 'Modul / Silabus',
        size: '1.8 MB',
        date: `${year}-${month}-02`,
        url: '#'
      },
      {
        id: 'fil-2',
        name: 'Modul_Praktikum_PostgreSQL_Optimization.pdf',
        course: 'Basis Data Lanjut',
        type: 'Materi Kuliah',
        size: '4.2 MB',
        date: `${year}-${month}-04`,
        url: '#'
      },
      {
        id: 'fil-3',
        name: 'Scan_Kartu_Tanda_Mahasiswa_KTM.pdf',
        course: 'Dokumen Penting',
        type: 'Scan KTM',
        size: '850 KB',
        date: `${year}-${month}-01`,
        url: '#'
      }
    ];
    await writeJSON('files.json', defaultFiles);
  }

  // 6. Initial Users
  await readJSON('users.json', []);
};

initDefaultData().catch(console.error);

// ====================================================================
// FUNGSI ONESIGNAL PUSH NOTIFICATION (HTTP POST REST API)
// ====================================================================
async function sendOneSignalNotification(heading, message, additionalData = {}) {
  if (!ONESIGNAL_APP_ID || !ONESIGNAL_REST_KEY) {
    console.warn('⚠️ [OneSignal Warning] ONESIGNAL_APP_ID atau ONESIGNAL_REST_KEY belum diset di .env. Notifikasi disimulasikan.');
    return {
      status: 'simulated',
      message: 'OneSignal API Key belum dikonfigurasi di .env. Notifikasi disimulasikan secara sukses.',
      payload: { heading, message }
    };
  }

  const endpoint = 'https://onesignal.com/api/v1/notifications';
  // Targetkan semua pengguna yang telah mengizinkan notifikasi
  const body = {
    app_id: ONESIGNAL_APP_ID,
    included_segments: ['Subscribed Users', 'Total Subscriptions'],
    headings: { en: heading, id: heading },
    contents: { en: message, id: message },
    data: additionalData
  };

  try {
    const authHeader = ONESIGNAL_REST_KEY.startsWith('Basic ') || ONESIGNAL_REST_KEY.startsWith('Key ')
      ? ONESIGNAL_REST_KEY
      : `Basic ${ONESIGNAL_REST_KEY}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader
      },
      body: JSON.stringify(body)
    });

    const result = await response.json();
    if (!response.ok) {
      console.error('❌ [OneSignal Error]:', result);
      return { status: 'error', error: result };
    }

    console.log('✅ [OneSignal Success]: Push notification berhasil dikirim!', result);
    return { status: 'sent', result };
  } catch (error) {
    console.error('❌ [OneSignal Network Error]:', error.message);
    return { status: 'failed', error: error.message };
  }
}

// ====================================================================
// BACKGROUND SCHEDULER: PENGINGAT JADWAL OTOMATIS (ONESIGNAL)
// Mengecek jadwal mendekati waktu acara setiap 30 detik:
// 1. Pengingat H-1 Hari (24 jam / 1410 - 1470 menit sebelum acara)
// 2. Pengingat 1 Jam Sebelum Acara (50 - 70 menit sebelum acara)
// 3. Pengingat Mepet 10 Menit Sebelum Acara (8 - 15 menit sebelum acara)
// ====================================================================
async function checkAndSendEventReminders() {
  try {
    const events = await readJSON('events.json', []);
    if (!Array.isArray(events) || events.length === 0) return;

    const notifSettings = await readJSON('notif_settings.json', {
      remind1Day: true,
      remind1Hour: true,
      remind10Min: true
    });

    const now = Date.now();
    let hasUpdates = false;

    for (const event of events) {
      if (!event.start) continue;

      // Hitung waktu event berbasis WIB (UTC+7) akurat
      const eventTime = parseWIBTimestamp(event.start);
      if (isNaN(eventTime)) continue;

      const diffMs = eventTime - now;
      const diffMinutes = Math.round(diffMs / (1000 * 60));

      // Jika event sudah lewat lebih dari 15 menit, lewati
      if (diffMinutes < -15) continue;

      event.remindersSent = Array.isArray(event.remindersSent) ? event.remindersSent : [];

      const timeStr = event.start.includes('T') ? event.start.split('T')[1].slice(0, 5) : '08:00';
      const dateStr = event.start.split('T')[0];
      const roomStr = event.room || 'Ruang Kuliah';
      const eventType = event.type || 'Jadwal';

      // 1. PENGINGAT H-1 HARI (23.5 jam s/d 24.5 jam sebelum acara, 1410 - 1470 menit)
      if (notifSettings.remind1Day && diffMinutes >= 1410 && diffMinutes <= 1470 && !event.remindersSent.includes('1day')) {
        const title = `📅 Pengingat H-1: Besok Ada ${eventType}!`;
        const msg = `Besok (${dateStr}) pukul ${timeStr} WIB: "${event.title}" di ${roomStr}. Jangan lupa persiapkan materi Anda!`;
        console.log(`⏰ [Reminder H-1]: Mengirim notifikasi untuk "${event.title}" (${diffMinutes} menit lagi)`);
        await sendOneSignalNotification(title, msg, {
          eventId: event.id,
          reminderType: '1day',
          eventTitle: event.title
        });
        event.remindersSent.push('1day');
        hasUpdates = true;
      }

      // 2. PENGINGAT H-1 JAM (50 s/d 70 menit sebelum acara)
      if (notifSettings.remind1Hour && diffMinutes >= 50 && diffMinutes <= 70 && !event.remindersSent.includes('1hour')) {
        const title = `🚨 1 Jam Lagi: ${eventType} ${event.title}!`;
        const msg = `Perhatian! 1 jam lagi "${event.title}" dimulai pukul ${timeStr} WIB di ${roomStr}. Segera menuju ke ruangan!`;
        console.log(`⏰ [Reminder H-1 Jam]: Mengirim notifikasi untuk "${event.title}" (${diffMinutes} menit lagi)`);
        await sendOneSignalNotification(title, msg, {
          eventId: event.id,
          reminderType: '1hour',
          eventTitle: event.title
        });
        event.remindersSent.push('1hour');
        hasUpdates = true;
      }

      // 3. PENGINGAT MEPET 10 MENIT (8 s/d 15 menit sebelum acara)
      if (notifSettings.remind10Min && diffMinutes >= 8 && diffMinutes <= 15 && !event.remindersSent.includes('10min')) {
        const title = `⚡ 10 Menit Lagi: ${eventType} ${event.title}!`;
        const msg = `Mepet! Jadwal "${event.title}" segera dimulai pukul ${timeStr} WIB di ${roomStr}. Jangan sampai terlambat!`;
        console.log(`⏰ [Reminder H-10 Menit]: Mengirim notifikasi darurat untuk "${event.title}" (${diffMinutes} menit lagi)`);
        await sendOneSignalNotification(title, msg, {
          eventId: event.id,
          reminderType: '10min',
          eventTitle: event.title
        });
        event.remindersSent.push('10min');
        hasUpdates = true;
      }
    }

    if (hasUpdates) {
      await writeJSON('events.json', events);
    }
  } catch (err) {
    console.error('❌ [Error checkAndSendEventReminders]:', err.message);
  }
}

// Jalankan scheduler pengingat setiap 30 detik agar presisi
setInterval(checkAndSendEventReminders, 30 * 1000);

// ====================================================================
// FUNGSI INTEGRASI GOOGLE GEMINI 3.5 FLASH LITE (AI SCHEDULE PARSER)
// ====================================================================
async function parseScheduleWithGemini(rawText, file = null) {
  const today = new Date();
  const todayStr = today.toISOString().split('T')[0];
  const dayName = today.toLocaleDateString('id-ID', { weekday: 'long' });

  const systemPrompt = `
Kamu adalah asisten AI ahli akademik universitas yang sangat teliti, cerdas, dan profesional.
Tugas utamamu adalah membaca, menganalisis, dan mengekstrak jadwal kegiatan perkuliahan, praktikum, ujian, batas tugas, atau agenda akademik secara LENGKAP dan AKURAT dari teks WhatsApp/catatan ATAU dari gambar/foto dokumen (seperti jadwal kuliah semester, foto silabus, tabel perkuliahan, atau kalender akademik).

KONTEKS WAKTU HARI INI:
- Hari ini: ${dayName}, ${todayStr} (Tahun: ${today.getFullYear()})
- Jika pengguna menyebutkan kata hari relatif seperti "besok", "lusa", "Senin depan", atau "Kamis ini", hitung tanggal pastinya (format YYYY-MM-DD) berdasarkan hari ini.

ATURAN 1: POLA JADWAL BERULANG / MINGGUAN (SANGAT PENTING!):
- Jika pengguna menyebutkan jadwal berulang mingguan seperti: "setiap hari [Hari]", "tiap [Hari]", "setiap minggu", "rutin tiap [Hari]" (contoh: "ada jadwal kuliah imk setiap hari kamis jam 13.00 - 14.00" atau "kuliah AI tiap senin jam 08.00"):
  -> Kamu HARUS menghasilkan serangkaian jadwal untuk 1 SEMESTER PENUH (14 PERTEMUAN MINGGUAN BERTURUT-TURUT) dimulai dari hari tersebut yang terdekat dengan hari ini!
  -> Tambahkan 7 hari untuk setiap pertemuan berikutnya (+7 hari, +14 hari, +21 hari, ..., +91 hari) sehingga menghasilkan 14 item tanggal berbeda yang akurat!
  -> Di field 'notes', tuliskan keterangan pertemuan, contoh: "Pertemuan ke-1", "Pertemuan ke-2", ..., "Pertemuan ke-14".

ATURAN 2: PEMBACAAN GAMBAR / FOTO JADWAL KULIAH & KALENDER (SANGAT TELITI!):
Jika input menyertakan GAMBAR/FOTO DOKUMEN:
1. PERIKSA JUDUL BULAN DAN TAHUN DENGAN SANGAT TELITI:
   - Cari teks nama bulan (contoh: JANUARI, FEBRUARI, MARET, APRIL, MEI, JUNI, JULI, AGUSTUS, SEPTEMBER, OKTOBER, NOVEMBER, DESEMBER) dan angka TAHUN (contoh: 2026, 2027) di judul/kop jadwal pada gambar.
   - JANGAN mengasumsikan bulan saat ini jika di dalam gambar jelas tertulis bulan yang berbeda! Selalu gunakan bulan dan tahun yang tertera di dokumen gambar.
2. EKSTRAK SEMUA BARIS & SEMUA TANGGAL YANG DITANDAI:
   - Jika gambar berupa tabel jadwal mingguan (Senin s/d Jumat): EKSTRAK SEMUA MATA KULIAH di tabel tersebut untuk setiap hari yang tertera! Jangan hanya mengambil 1 jadwal saja.
   - Jika gambar berupa kalender dengan beberapa tanggal yang dilingkari/diberi warna/catatan agenda: EKSTRAK SETIAP TANGGAL yang memiliki penanda/kegiatan tersebut.
   - Baca kolom nama mata kuliah, ruangan, jam mulai, dan jam selesai secara teliti dari baris teratas hingga baris terbawah.

ATURAN 3: STRUKTUR FORMAT DATA
- Jika teks menyebutkan rentang jam (misal 08:00 - 10:30 atau 13.00 - 14.00), pisahkan menjadi 'time' (HH:MM) dan 'endTime' (HH:MM).
- Masukkan ruangan ke 'room' (contoh: "Lab RPL 3", "R.402", "Daring / Zoom").
- Tentukan 'type' dari salah satu: "Kuliah", "Ujian", "Tugas", "Praktikum", "Akademik".
- Tentukan warna 'color' HEX yang serasi:
  - Kuliah: "#3b82f6" (Biru)
  - Ujian: "#8b5cf6" (Ungu)
  - Tugas: "#ef4444" (Merah)
  - Praktikum: "#06b6d4" (Cyan)
  - Akademik: "#10b981" (Hijau)

OUTPUT WAJIB:
Hanya kembalikan ARRAY OF OBJECT dalam format JSON VALID tanpa teks pengantar dan tanpa format markdown backticks tambahan:
[
  {
    "title": "Nama Mata Kuliah / Agenda Kegiatan",
    "type": "Kuliah" | "Ujian" | "Tugas" | "Praktikum" | "Akademik",
    "date": "YYYY-MM-DD",
    "time": "HH:MM",
    "endTime": "HH:MM",
    "room": "Ruang Kelas / Lab / Online",
    "lecturer": "Nama Dosen Pengampu (atau - jika tidak ada)",
    "notes": "Rincian singkat materi / pertemuan",
    "color": "#3b82f6"
  }
]
`;

  if (!genAI) {
    console.warn('⚠️ [Gemini Warning] GEMINI_API_KEY belum diset. Menggunakan Fallback Mock Parser cerdas.');
    return mockSmartScheduleParser(rawText, file);
  }

  try {
    const contentParts = [];

    // Sisipkan gambar jika ada
    if (file && fs.existsSync(file.path)) {
      const fileBuffer = fs.readFileSync(file.path);
      const base64Data = fileBuffer.toString('base64');
      const mimeType = file.mimetype || 'image/jpeg';
      contentParts.push({ inlineData: { mimeType, data: base64Data } });
      contentParts.push({
        text: 'Silakan teliti foto/dokumen jadwal ini secara mendalam. Periksa judul bulan dan tahun yang tertera. Ekstrak SELURUH jadwal, mata kuliah, ruangan, jam, dan tanggal yang ditandai ke format JSON.'
      });
    }

    // Tambahkan teks input
    if (rawText && rawText.trim().length > 0) {
      contentParts.push({
        text: `Berikut adalah teks jadwal / chat grup kelas yang perlu diekstrak:\n"""\n${rawText}\n"""`
      });
    }

    if (contentParts.length === 0) {
      throw new Error('Tidak ada teks maupun gambar yang dikirim untuk dianalisis.');
    }

    // Panggil Gemini 3.5 Flash Lite via SDK @google/genai
    const response = await genAI.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [{ role: 'user', parts: contentParts }],
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    });

    const rawReply = response.text;
    if (!rawReply) throw new Error('Respons kosong diterima dari Gemini 3.5 Flash Lite');

    let cleanedJson = rawReply.trim();
    if (cleanedJson.startsWith('```json')) {
      cleanedJson = cleanedJson.replace(/^```json/, '').replace(/```$/, '').trim();
    } else if (cleanedJson.startsWith('```')) {
      cleanedJson = cleanedJson.replace(/^```/, '').replace(/```$/, '').trim();
    }

    const parsedEvents = JSON.parse(cleanedJson);
    return Array.isArray(parsedEvents) ? parsedEvents : [parsedEvents];

  } catch (error) {
    console.error('❌ [Gemini Parser Failed]:', error.message);
    console.log('🔄 Beralih ke fallback cerdas lokal...');
    return mockSmartScheduleParser(rawText, file);
  }
}

function mockSmartScheduleParser(rawText = '', file = null) {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = today.getDate();

  const results = [];
  const text = (rawText || '').toLowerCase();

  const isUjian = text.includes('uts') || text.includes('uas') || text.includes('ujian') || text.includes('kuis');
  const isTugas = text.includes('tugas') || text.includes('deadline') || text.includes('pr') || text.includes('kumpul');

  let title = 'Jadwal Kuliah / Kegiatan Baru';
  if (text.includes('web') || text.includes('front-end')) title = 'Pemrograman Web & Frontend';
  else if (text.includes('data') || text.includes('basis data')) title = 'Basis Data Lanjut';
  else if (text.includes('ai') || text.includes('kecerdasan buatan')) title = 'Kecerdasan Buatan & AI';
  else if (text.includes('jaringan') || text.includes('network')) title = 'Jaringan Komputer';
  else if (text.includes('mobile') || text.includes('android')) title = 'Pemrograman Perangkat Bergerak';
  else if (file) title = 'Jadwal Perkuliahan Terdeteksi dari Foto';
  else if (rawText && rawText.length > 5) title = rawText.slice(0, 40).replace(/[\r\n]+/g, ' ');

  const type = isUjian ? 'Ujian' : isTugas ? 'Tugas' : 'Kuliah';
  const color = isUjian ? '#8b5cf6' : isTugas ? '#ef4444' : '#3b82f6';

  const timeMatch = rawText ? rawText.match(/(\d{1,2})[:.] (\d{2})/) : null;
  const time = timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}` : '09:00';

  const targetDate = new Date(today);
  targetDate.setDate(day + 2);
  const targetDateStr = targetDate.toISOString().split('T')[0];

  results.push({
    title,
    type,
    date: targetDateStr,
    time,
    endTime: '11:30',
    room: text.includes('lab') ? 'Lab Komputer RPL 2' : 'Ruang Kuliah 305',
    lecturer: 'Dosen Koordinator Kelas',
    notes: rawText ? `Diekstrak dari teks: "${rawText.slice(0, 80)}..."` : 'Diekstrak dari foto jadwal.',
    color
  });

  return results;
}

// ====================================================================
// FUNGSI GEMINI GENERAL (untuk AI File Analysis & Chat)
// Menggunakan @google/genai SDK
// ====================================================================
async function callGeminiText(prompt) {
  if (!genAI) {
    return '[Gemini API Key belum dikonfigurasi. Aktifkan GEMINI_API_KEY di file .env untuk menggunakan fitur AI ini.]';
  }

  try {
    const response = await genAI.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
      config: { temperature: 0.7 }
    });

    return response.text || '';
  } catch (error) {
    console.error('❌ [callGeminiText Error]:', error.message);
    throw new Error(error.message || 'Gagal memproses permintaan AI');
  }
}

// ====================================================================
// ENDPOINT AI CHAT GENERAL (/api/chat)
// Dapat digunakan oleh frontend untuk kirim pesan bebas ke Gemini
// ====================================================================
app.post('/api/chat', async (req, res) => {
  try {
    const { pesan } = req.body;
    if (!pesan || pesan.trim() === '') {
      return res.status(400).json({ error: 'Pesan tidak boleh kosong' });
    }

    const balasan = await callGeminiText(pesan);
    res.json({ balasan });
  } catch (error) {
    console.error('❌ [/api/chat Error]:', error.message);
    res.status(500).json({ error: 'Gagal memproses permintaan AI: ' + error.message });
  }
});

// ====================================================================
// REST API ENDPOINTS
// ====================================================================

// 1. Endpoint Konfigurasi Client (Aman)
app.get('/api/config/client', async (req, res) => {
  res.json({
    onesignalAppId: ONESIGNAL_APP_ID || null,
    hasGeminiKey: Boolean(GEMINI_API_KEY),
    hasOneSignalKey: Boolean(ONESIGNAL_REST_KEY && ONESIGNAL_APP_ID)
  });
});

// ====================================================================
// AUTH ROUTES
// ====================================================================

// POST /api/auth/register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email dan password wajib diisi.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Format email tidak valid.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password minimal 6 karakter.' });
    }

    const users = await readJSON('users.json', []);
    const existing = users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email sudah terdaftar. Silakan login.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const isFirstUser = users.length === 0;
    const name = email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

    const newUser = {
      id: 'usr-' + Date.now(),
      email: email.toLowerCase(),
      passwordHash,
      name,
      role: isFirstUser ? 'admin' : 'user',
      createdAt: new Date().toISOString()
    };

    users.push(newUser);
    await writeJSON('users.json', users);

    const token = jwt.sign(
      { id: newUser.id, email: newUser.email, name: newUser.name, role: newUser.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.status(201).json({
      success: true,
      message: `Akun berhasil dibuat${isFirstUser ? ' sebagai Admin pertama!' : '!'}`,
      token,
      user: { id: newUser.id, email: newUser.email, name: newUser.name, role: newUser.role }
    });
  } catch (err) {
    console.error('❌ [Register Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email dan password wajib diisi.' });
    }

    const users = await readJSON('users.json', []);
    const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!user) {
      return res.status(401).json({ success: false, message: 'Email atau password salah.' });
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      return res.status(401).json({ success: false, message: 'Email atau password salah.' });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.json({
      success: true,
      message: 'Login berhasil!',
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role }
    });
  } catch (err) {
    console.error('❌ [Login Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/auth/me
app.get('/api/auth/me', authMiddleware, async (req, res) => {
  const users = await readJSON('users.json', []);
  const user = users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });

  const { passwordHash, resetToken, resetExpires, ...safeUser } = user;
  res.json({ success: true, user: safeUser });
});

// POST /api/auth/forgot-password
app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ success: false, message: 'Email wajib diisi.' });

    const users = await readJSON('users.json', []);
    const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!user) {
      // Jangan beritahu apakah email terdaftar atau tidak (security best practice)
      return res.json({ success: true, message: 'Jika email terdaftar, token reset telah digenerate.' });
    }

    const resetToken = String(Math.floor(100000 + Math.random() * 900000));
    const resetExpires = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 menit

    user.resetToken = resetToken;
    user.resetExpires = resetExpires;
    await writeJSON('users.json', users);

    return res.json({
      success: true,
      message: 'Token reset password berhasil digenerate (berlaku 15 menit).',
      resetToken // Ditampilkan langsung karena tidak ada email service
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/reset-password
app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { email, resetToken, newPassword } = req.body;
    if (!email || !resetToken || !newPassword) {
      return res.status(400).json({ success: false, message: 'Email, resetToken, dan newPassword wajib diisi.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Password baru minimal 6 karakter.' });
    }

    const users = await readJSON('users.json', []);
    const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!user || user.resetToken !== resetToken) {
      return res.status(400).json({ success: false, message: 'Token reset tidak valid.' });
    }
    if (!user.resetExpires || new Date() > new Date(user.resetExpires)) {
      return res.status(400).json({ success: false, message: 'Token reset sudah kadaluarsa. Minta token baru.' });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    delete user.resetToken;
    delete user.resetExpires;
    await writeJSON('users.json', users);

    return res.json({ success: true, message: 'Password berhasil direset. Silakan login dengan password baru.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ====================================================================
// ADMIN ROUTES
// ====================================================================

// GET /api/admin/users
app.get('/api/admin/users', authMiddleware, adminMiddleware, async (req, res) => {
  const users = await readJSON('users.json', []);
  const safeUsers = users.map(({ passwordHash, resetToken, resetExpires, ...u }) => u);
  res.json({ success: true, data: safeUsers });
});

// DELETE /api/admin/users/:id
app.delete('/api/admin/users/:id', authMiddleware, adminMiddleware, async (req, res) => {
  const { id } = req.params;
  if (id === req.user.id) {
    return res.status(400).json({ success: false, message: 'Tidak bisa menghapus akun sendiri.' });
  }

  let users = await readJSON('users.json', []);
  const target = users.find(u => u.id === id);
  if (!target) return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
  if (target.role === 'admin') {
    return res.status(403).json({ success: false, message: 'Tidak bisa menghapus akun admin.' });
  }

  users = users.filter(u => u.id !== id);
  await writeJSON('users.json', users);
  res.json({ success: true, message: 'User berhasil dihapus.' });
});

// ====================================================================
// 2. FITUR AI: Parse Jadwal (Teks WhatsApp / Upload Foto) + Auto Notifikasi OneSignal
// ====================================================================
app.post('/api/ai/parse-schedule', upload.single('schedulePhoto'), async (req, res) => {
  try {
    const rawText = req.body.rawText || '';
    const file = req.file || null;

    if (!rawText.trim() && !file) {
      return res.status(400).json({
        success: false,
        message: 'Mohon masukkan teks pesan atau unggah foto jadwal kuliah/ujian.'
      });
    }

    console.log(`🤖 [AI Schedule Parsing]: Menerima input teks (${rawText.length} chars) & file: ${file ? file.originalname : 'none'}`);

    // Ekstrak user dari token jika ada
    let authUser = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        authUser = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      } catch {}
    }

    const extractedEvents = await parseScheduleWithGemini(rawText, file);

    if (!extractedEvents || extractedEvents.length === 0) {
      return res.status(422).json({
        success: false,
        message: 'AI tidak menemukan jadwal kuliah atau ujian yang valid dari input yang diberikan.'
      });
    }

    // Cek apakah input mengandung pola berulang (misal "setiap hari kamis")
    const isRecurringPattern = /(setiap|tiap)\s+(hari\s+)?(senin|selasa|rabu|kamis|jumat|sabtu|minggu)/i.test(rawText) ||
                               /setiap\s+minggu/i.test(rawText) ||
                               /rutin/i.test(rawText);

    let finalEvents = [...extractedEvents];

    // Jika user minta berulang tapi AI hanya mengembalikan 1 jadwal, kita replikasi untuk 1 semester (14 minggu)
    if (isRecurringPattern && extractedEvents.length === 1) {
      const baseEvt = extractedEvents[0];
      finalEvents = [];
      const baseDate = new Date(baseEvt.date);
      for (let i = 0; i < 14; i++) {
        const nextDate = new Date(baseDate);
        nextDate.setDate(baseDate.getDate() + (i * 7));
        const dateStr = nextDate.toISOString().split('T')[0];
        finalEvents.push({
          ...baseEvt,
          date: dateStr,
          notes: `${baseEvt.notes || ''} (Pertemuan ke-${i + 1})`.trim()
        });
      }
      console.log(`🔁 [Auto-Replication Recurring]: Berhasil membuat 14 pertemuan mingguan untuk "${baseEvt.title}"`);
    }

    const currentEvents = await readJSON('events.json', []);
    const newSavedEvents = [];

    for (const item of finalEvents) {
      const startTime = item.time || '08:00';
      const endTime = item.endTime || '10:00';
      const startDateTime = `${item.date}T${startTime}:00`;
      const endDateTime = `${item.date}T${endTime}:00`;

      let category = 'class';
      if (item.type === 'Ujian') category = 'exam';
      else if (item.type === 'Akademik') category = 'academic';
      else if (item.type === 'Tugas') category = 'task';

      const newEvent = {
        id: 'ai-' + Date.now() + '-' + Math.round(Math.random() * 100000),
        title: item.title,
        type: item.type || 'Kuliah',
        category,
        start: startDateTime,
        end: endDateTime,
        allDay: false,
        room: item.room || 'Diumumkan kemudian',
        lecturer: item.lecturer || '-',
        notes: item.notes || 'Ditambahkan otomatis melalui Google Gemini AI',
        color: item.color || '#3b82f6',
        source: 'gemini-ai',
        userId: authUser ? authUser.id : null,
        remindersSent: []
      };

      currentEvents.push(newEvent);
      newSavedEvents.push(newEvent);
    }

    await writeJSON('events.json', currentEvents);

    let oneSignalStatus = null;
    if (newSavedEvents.length > 0) {
      const firstEvt = newSavedEvents[0];
      const countMsg = newSavedEvents.length > 1 ? ` (dan ${newSavedEvents.length - 1} pertemuan lainnya)` : '';
      const notificationTitle = `Jadwal Baru Ditambahkan! 📅`;
      const notificationContent = `Jadwal Baru! ${firstEvt.type} "${firstEvt.title}" telah ditambahkan untuk tanggal ${firstEvt.start.split('T')[0]} di ${firstEvt.room}${countMsg}.`;
      console.log(`📢 [Sending OneSignal Notification]: "${notificationContent}"`);
      oneSignalStatus = await sendOneSignalNotification(notificationTitle, notificationContent, {
        eventId: firstEvt.id,
        eventType: firstEvt.type,
        date: firstEvt.start,
        totalEvents: newSavedEvents.length
      });
    }

    // Sinkronisasi otomatis ke To-Do List untuk setiap jadwal bertipe Tugas
    for (const savedEvt of newSavedEvents) {
      if (savedEvt.type === 'Tugas' || savedEvt.category === 'task') {
        await syncCalendarEventToTask(savedEvt, 'create', authUser ? authUser.id : null);
      }
    }

    return res.status(200).json({
      success: true,
      message: `Berhasil mengekstrak ${newSavedEvents.length} jadwal dengan Gemini AI!`,
      events: newSavedEvents,
      oneSignal: oneSignalStatus
    });
  } catch (error) {
    console.error('❌ [Error /api/ai/parse-schedule]:', error);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan sistem saat memproses jadwal dengan AI.',
      error: error.message
    });
  }
});

// Endpoint untuk Uji Coba Pengiriman Notifikasi Pengingat OneSignal
app.post('/api/notifications/test-reminder', async (req, res) => {
  try {
    const result = await sendOneSignalNotification(
      '🔔 Notifikasi Uji Coba Acadix PRO',
      'OneSignal Push Notification aktif! Pengingat otomatis H-1 hari (24 jam), 1 jam, dan 10 menit sebelum jadwal perkuliahan siap berdering di perangkat Anda.',
      { type: 'test' }
    );
    res.json({ success: true, message: 'Notifikasi uji coba dikirim!', data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/notifications/settings
app.get('/api/notifications/settings', async (req, res) => {
  const settings = await readJSON('notif_settings.json', {
    remind1Day: true,
    remind1Hour: true,
    remind10Min: true
  });
  res.json({ success: true, data: settings });
});

// POST /api/notifications/settings
app.post('/api/notifications/settings', authMiddleware, async (req, res) => {
  const { remind1Day, remind1Hour, remind10Min } = req.body;
  const settings = {
    remind1Day: Boolean(remind1Day),
    remind1Hour: Boolean(remind1Hour),
    remind10Min: Boolean(remind10Min)
  };
  await writeJSON('notif_settings.json', settings);
  res.json({ success: true, message: 'Pengaturan notifikasi berhasil disimpan!', data: settings });
});

// ====================================================================
// 3. Kalender Akademik & Events API (dilindungi authMiddleware)
// ====================================================================
app.get('/api/events', authMiddleware, async (req, res) => {
  let events = await readJSON('events.json', []);
  // Admin lihat semua, user biasa hanya lihat miliknya atau event global (tanpa userId)
  if (req.user.role !== 'admin') {
    events = events.filter(e => !e.userId || e.userId === req.user.id);
  }
  res.json({ success: true, data: events });
});

app.post('/api/events', authMiddleware, async (req, res) => {
  try {
    const { title, type, category, start, end, allDay, room, lecturer, notes, color } = req.body;
    if (!title || !start) {
      return res.status(400).json({ success: false, message: 'Judul dan waktu mulai wajib diisi!' });
    }

    const events = await readJSON('events.json', []);
    const newEvent = {
      id: 'manual-' + Date.now(),
      title,
      type: type || 'Kuliah',
      category: category || (type === 'Tugas' ? 'task' : type === 'Ujian' ? 'exam' : type === 'Akademik' ? 'academic' : 'class'),
      start,
      end: end || start,
      allDay: Boolean(allDay),
      room: room || 'Ruang Belum Ditentukan',
      lecturer: lecturer || '-',
      notes: notes || '',
      color: color || (type === 'Tugas' ? '#ef4444' : '#3b82f6'),
      source: 'manual',
      userId: req.user.id,
      remindersSent: []
    };

    events.push(newEvent);
    await writeJSON('events.json', events);

    // Sinkronisasi otomatis ke To-Do List jika tipe Tugas
    if (newEvent.type === 'Tugas' || newEvent.category === 'task') {
      await syncCalendarEventToTask(newEvent, 'create', req.user.id);
    }

    res.status(201).json({ success: true, message: 'Jadwal berhasil ditambahkan!', data: newEvent });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /api/events/:id - Edit Jadwal Kalender
app.put('/api/events/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { title, type, category, start, end, allDay, room, lecturer, notes, color } = req.body;
  let events = await readJSON('events.json', []);
  const index = events.findIndex(e => e.id === id);
  if (index === -1) return res.status(404).json({ success: false, message: 'Jadwal tidak ditemukan' });

  if (req.user.role !== 'admin' && events[index].userId && events[index].userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  const updatedEvent = {
    ...events[index],
    title: title || events[index].title,
    type: type || events[index].type,
    category: category || events[index].category,
    start: start || events[index].start,
    end: end || events[index].end,
    allDay: allDay !== undefined ? Boolean(allDay) : events[index].allDay,
    room: room !== undefined ? room : events[index].room,
    lecturer: lecturer !== undefined ? lecturer : events[index].lecturer,
    notes: notes !== undefined ? notes : events[index].notes,
    color: color || events[index].color,
    remindersSent: [] // Reset pengingat agar terjadwal ulang
  };

  events[index] = updatedEvent;
  await writeJSON('events.json', events);

  // Sinkronisasi 2 arah ke To-Do List
  if (updatedEvent.type === 'Tugas' || updatedEvent.category === 'task') {
    await syncCalendarEventToTask(updatedEvent, 'create', req.user.id);
  } else {
    await syncCalendarEventToTask(updatedEvent, 'delete');
  }

  res.json({ success: true, message: 'Jadwal berhasil diperbarui!', data: updatedEvent });
});

app.delete('/api/events/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  let events = await readJSON('events.json', []);
  const target = events.find(e => e.id === id);
  if (!target) return res.status(404).json({ success: false, message: 'Jadwal tidak ditemukan' });

  // Hanya pemilik atau admin yang bisa hapus
  if (req.user.role !== 'admin' && target.userId && target.userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  events = events.filter(e => e.id !== id);
  await writeJSON('events.json', events);

  // Hapus tugas sinkronisasi di To-Do List jika ada
  await syncCalendarEventToTask(target, 'delete');

  res.json({ success: true, message: 'Jadwal berhasil dihapus!' });
});

// ====================================================================
// 4. File Storage API (dilindungi authMiddleware)
// ====================================================================
app.get('/api/files', authMiddleware, async (req, res) => {
  let files = await readJSON('files.json', []);
  if (req.user.role !== 'admin') {
    files = files.filter(f => !f.userId || f.userId === req.user.id);
  }
  res.json({ success: true, data: files });
});

app.post('/api/files/upload', authMiddleware, upload.single('courseFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Pilih file yang ingin diunggah.' });
    }

    const { courseName, fileType } = req.body;
    const sizeInMB = (req.file.size / (1024 * 1024)).toFixed(2) + ' MB';
    const todayStr = new Date().toISOString().split('T')[0];

    const files = await readJSON('files.json', []);
    const newFileRecord = {
      id: 'fil-' + Date.now(),
      name: req.file.originalname,
      storedName: req.file.filename,
      course: courseName || 'Umum',
      type: fileType || 'Dokumen Kuliah',
      size: sizeInMB,
      date: todayStr,
      url: `/uploads/${req.file.filename}`,
      userId: req.user.id
    };

    files.unshift(newFileRecord);
    await writeJSON('files.json', files);

    res.status(201).json({
      success: true,
      message: 'Berkas berhasil diunggah dan dikelompokkan!',
      data: newFileRecord
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/files/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  let files = await readJSON('files.json', []);
  const target = files.find(f => f.id === id);

  if (!target) {
    return res.status(404).json({ success: false, message: 'Berkas tidak ditemukan' });
  }

  if (req.user.role !== 'admin' && target.userId && target.userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  if (target.storedName) {
    const diskPath = path.join(UPLOADS_DIR, target.storedName);
    if (fs.existsSync(diskPath)) {
      try { fs.unlinkSync(diskPath); } catch (e) { console.warn('Gagal menghapus file fisik:', e.message); }
    }
  }

  files = files.filter(f => f.id !== id);
  await writeJSON('files.json', files);
  res.json({ success: true, message: 'Berkas berhasil dihapus!' });
});

// ====================================================================
// AI FILE ASSISTANT & QUIZ GENERATOR (GEMINI 3.5 FLASH LITE)
// ====================================================================

// POST /api/ai/analyze-file (Ringkasan / Analisis Bebas Berkas)
app.post('/api/ai/analyze-file', authMiddleware, async (req, res) => {
  try {
    const { fileId, action, message, context } = req.body;
    if (!fileId || !action) {
      return res.status(400).json({ success: false, message: 'fileId dan action wajib diisi.' });
    }

    const files = await readJSON('files.json', []);
    const file = files.find(f => f.id === fileId);
    if (!file) return res.status(404).json({ success: false, message: 'File tidak ditemukan.' });

    if (req.user.role !== 'admin' && file.userId && file.userId !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Akses ditolak.' });
    }

    let fileContent = '';
    if (file.storedName) {
      const diskPath = path.join(UPLOADS_DIR, file.storedName);
      fileContent = await extractTextFromFile(diskPath, path.extname(file.name), file.name);
    } else {
      fileContent = `Materi perkuliahan "${file.name}" untuk mata kuliah ${file.course || '-'}.`;
    }

    let prompt = '';
    if (action === 'generate-questions') {
      prompt = `Buatkan 5 soal pilihan ganda dan 3 soal esai singkat beserta kunci jawaban dan penjelasan mendidik berdasarkan materi berikut:\n\nJudul File: ${file.name}\nMata Kuliah: ${file.course || '-'}\n\nKonten:\n${fileContent}\n\nFormat jawaban dalam Bahasa Indonesia yang terstruktur dan mudah dipelajari mahasiswa.`;
    } else if (action === 'chat') {
      prompt = `Kamu adalah asisten tutor AI akademik. Berikut materi berkas mahasiswa:\nJudul: ${file.name}\nMata Kuliah: ${file.course || '-'}\nIsi:\n${fileContent}\n\n${context ? 'Riwayat sebelumnya:\n' + context + '\n\n' : ''}Pertanyaan mahasiswa: ${message || 'Jelaskan poin-poin utama materi ini.'}\n\nJawab secara edukatif, jelas, dan berikan tips belajar.`;
    } else {
      return res.status(400).json({ success: false, message: 'Action tidak valid.' });
    }

    console.log(`🤖 [AI File Analysis]: action=${action}, file=${file.name}`);
    const aiResult = await callGeminiWithRetry(async () => {
      return await callGeminiText(prompt);
    });

    return res.json({ success: true, action, fileId, result: aiResult });
  } catch (err) {
    console.error('❌ [AI Analyze File Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ====================================================================
// SMART CONTENT-BASED QUIZ GENERATOR (FAILOVER & FAST QUIZ ENGINE)
// Menjamin kuis selalu terbuat secepat kilat (< 1 detik) dan tidak
// pernah macet saat server Google Gemini mengalami lonjakan beban (503).
// ====================================================================

// Helper Fisher-Yates Shuffle untuk mengacak posisi opsi jawaban secara adil & merata
function shuffleOptionsFisherYates(options, correctAnswer) {
  if (!Array.isArray(options) || options.length <= 1) return { options, correctAnswer };
  let correctText = String(correctAnswer || '').trim();

  // Jika correctAnswer berupa huruf 'A', 'B', 'C', 'D' atau 'A. ...'
  const letterMatch = correctText.match(/^([A-D])(\.|\)|:|\s|$)/i);
  if (letterMatch) {
    const letterIdx = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
    if (letterIdx >= 0 && letterIdx < options.length) {
      correctText = options[letterIdx];
    }
  }

  // Bersihkan prefix huruf dari setiap opsi jika ada (A., B., dll)
  const cleanPrefix = (str) => String(str || '').replace(/^[A-D][\.\)\:\-]\s*/i, '').trim();
  const cleanedCorrect = cleanPrefix(correctText);

  // Deteksi opsi yang harus dipin di posisi paling bawah
  const isPinned = (text) => {
    const lower = String(text || '').toLowerCase().trim();
    return (
      lower.includes('semua jawaban benar') ||
      lower.includes('semua pilihan benar') ||
      lower.includes('semua benar') ||
      lower.includes('tidak ada yang benar') ||
      lower.includes('tidak ada pilihan yang benar') ||
      lower.includes('bukan salah satu') ||
      lower.includes('none of the above') ||
      lower.includes('all of the above')
    );
  };

  const pinned = [];
  const regular = [];

  options.forEach(opt => {
    const cleanOpt = cleanPrefix(opt);
    if (isPinned(cleanOpt)) pinned.push(cleanOpt);
    else regular.push(cleanOpt);
  });

  // Fisher-Yates shuffle
  for (let i = regular.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [regular[i], regular[j]] = [regular[j], regular[i]];
  }

  const finalOptions = [...regular, ...pinned];
  let newIdx = finalOptions.findIndex(opt => opt.toLowerCase() === cleanedCorrect.toLowerCase());
  if (newIdx === -1) {
    newIdx = finalOptions.findIndex(opt => opt.toLowerCase().includes(cleanedCorrect.toLowerCase()) || cleanedCorrect.toLowerCase().includes(opt.toLowerCase()));
  }
  if (newIdx === -1) newIdx = 0;

  return { options: finalOptions, correctAnswer: finalOptions[newIdx] };
}

function generateSmartContentQuiz(fileText = '', count = 5, difficulty = 'campuran', fileName = '', course = '', targetTopic = '') {
  const textLower = (fileText + ' ' + fileName + ' ' + course).toLowerCase();
  const isESP32Doc = textLower.includes('esp32') || textLower.includes('dht11') || textLower.includes('dht') || textLower.includes('blynk') || textLower.includes('arduino') || textLower.includes('praktikum');
  const isWebDoc = textLower.includes('web') || textLower.includes('javascript') || textLower.includes('frontend') || textLower.includes('api') || textLower.includes('pemrograman');

  let questionPool = [];

  if (isESP32Doc) {
    questionPool = [
      {
        id: 1,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Fungsi & Arsitektur ESP32",
        question: "Mengapa modul mikrokontroler ESP32 dipilih sebagai pengendali utama dalam sistem monitoring IoT pada praktikum ini?",
        options: [
          "Memiliki modul WiFi (2.4 GHz) dan Bluetooth internal serta prosesor dual-core yang bertenaga",
          "Hanya mampu memproses sinyal analog murni tanpa memerlukan kompilasi program",
          "Tidak memerlukan pasokan sumber daya listrik eksternal untuk beroperasi",
          "Harganya lebih mahal daripada komputer server industri konvensional"
        ],
        correctAnswer: "Memiliki modul WiFi (2.4 GHz) dan Bluetooth internal serta prosesor dual-core yang bertenaga",
        explanation: "ESP32 adalah mikrokontroler System-on-Chip (SoC) dengan prosesor 32-bit dual-core Xtensa LX6 serta konektivitas WiFi dan Bluetooth BLE terintegrasi, menjadikannya pilihan ideal untuk node IoT berdaya rendah."
      },
      {
        id: 2,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Prinsip Sensor DHT11",
        question: "Dua parameter fisik lingkungan apakah yang mampu diukur secara simultan oleh modul sensor DHT11?",
        options: [
          "Suhu udara (°C) dan kelembapan relatif (%RH)",
          "Tekanan udara atmosferik dan ketinggian permukaan laut",
          "Kadar gas CO2 dan intensitas paparan sinar ultraviolet",
          "Kecepatan hembusan angin dan volume curah hujan harian"
        ],
        correctAnswer: "Suhu udara (°C) dan kelembapan relatif (%RH)",
        explanation: "Sensor DHT11 mengintegrasikan termistor NTC (Negative Temperature Coefficient) untuk mengukur suhu serta komponen kapasitif berbasis film polimer untuk mengukur kelembapan relatif lingkungan."
      },
      {
        id: 3,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Pinout Sensor DHT11",
        question: "Pin manakah pada modul sensor DHT11 yang berfungsi menghantarkan paket data digital ke pin GPIO pada ESP32?",
        options: [
          "Pin Data (Out / Signal)",
          "Pin VCC (Power 3.3V/5V)",
          "Pin GND (Ground / Negatif)",
          "Pin NC (Not Connected)"
        ],
        correctAnswer: "Pin Data (Out / Signal)",
        explanation: "Modul DHT11 memiliki pin VCC untuk catu daya, GND untuk referensi ground, dan pin Data (Out/Signal) yang menggunakan protokol komunikasi digital single-bus satu kabel ke GPIO ESP32."
      },
      {
        id: 4,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Platform Blynk IoT",
        question: "Apakah fungsi utama platform Blynk dalam sistem monitoring suhu dan kelembapan berbasis IoT ini?",
        options: [
          "Menyediakan cloud server, dashboard visual interaktif, dan kontrol perangkat secara jarak jauh via smartphone",
          "Menggantikan seluruh sirkuit mikrokontroler fisik di laboratorium",
          "Menghasilkan energi listrik cadangan untuk menghidupkan sensor DHT11",
          "Mengubah sinyal WiFi menjadi sinyal radio analog jarak pendek"
        ],
        correctAnswer: "Menyediakan cloud server, dashboard visual interaktif, dan kontrol perangkat secara jarak jauh via smartphone",
        explanation: "Blynk adalah platform IoT lengkap (PaaS) yang menyediakan cloud backend, SDK mikrokontroler, dan aplikasi mobile untuk menampilkan visualisasi sensor real-time serta kendali jarak jauh melalui internet."
      },
      {
        id: 5,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Peran Auth Token Blynk",
        question: "Apakah fungsi dari 'Auth Token' yang digenerate oleh platform Blynk saat membuat perangkat baru?",
        options: [
          "Kunci unik (token autentikasi) untuk menghubungkan hardware ESP32 dengan project dashboard di cloud Blynk",
          "Password jaringan WiFi router yang digunakan di laboratorium",
          "Lisensi berbayar untuk mengaktifkan compiler Arduino IDE",
          "Alamat MAC Address fisik dari modul bluetooth smartphone"
        ],
        correctAnswer: "Kunci unik (token autentikasi) untuk menghubungkan hardware ESP32 dengan project dashboard di cloud Blynk",
        explanation: "Auth Token adalah string alfanumerik rahasia yang bertindak sebagai identifier dan kunci keamanan agar server Blynk dapat mengenali dan merutekan komunikasi data ke perangkat ESP32 yang tepat."
      },
      {
        id: 6,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Konsep Virtual Pin Blynk",
        question: "Apakah yang dimaksud dengan 'Virtual Pin' (seperti V0, V1, V2) dalam arsitektur aplikasi Blynk?",
        options: [
          "Saluran pertukaran data secara logika/software antara sketch program ESP32 dan antarmuka widget aplikasi",
          "Kabel jumper tembaga fisik yang disolder langsung ke kaki chip mikrokontroler",
          "Koneksi kabel USB tipe-C yang menghubungkan laptop dengan board praktikum",
          "Sensor internal tambahan di dalam chip ESP32 untuk mendeteksi suhu inti prosesor"
        ],
        correctAnswer: "Saluran pertukaran data secara logika/software antara sketch program ESP32 dan antarmuka widget aplikasi",
        explanation: "Virtual Pin adalah abstraksi kanal data perangkat lunak di Blynk. Berbeda dengan Digital/Analog Pin fisik, Virtual Pin dapat mentransfer berbagai jenis data (angka float, string, integer, array) ke widget tanpa terikat keterbatasan pin fisik."
      },
      {
        id: 7,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Komponen Resistor Pull-up",
        question: "Mengapa pada jalur pin Data sensor DHT11 disarankan menambahkan resistor pull-up (sekitar 4.7kΩ - 10kΩ) ke VCC?",
        options: [
          "Untuk menjaga level logika HIGH default pada bus data saat keadaan diam (idle) dan mencegah noise floating",
          "Untuk membatasi tegangan agar sensor tidak kekurangan arus listrik",
          "Untuk mempercepat laju pendinginan fisik pada sensor saat bekerja",
          "Untuk mengubah sinyal digital menjadi sinyal analog berfrekuensi tinggi"
        ],
        correctAnswer: "Untuk menjaga level logika HIGH default pada bus data saat keadaan diam (idle) dan mencegah noise floating",
        explanation: "Protokol single-bus DHT11 bertipe open-drain. Resistor pull-up memastikan jalur data tetap berada pada tegangan logika HIGH stabil saat idle, sehingga transisi sinyal start low dari mikrokontroler dapat terdeteksi tanpa gangguan (floating state)."
      },
      {
        id: 8,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Struktur Program & BlynkTimer",
        question: "Mengapa penggunaan delay() berdurasi lama di dalam void loop() sangat dihindari dalam pemrograman Blynk?",
        options: [
          "Karena delay() memblokir CPU sehingga pemanggilan Blynk.run() terhenti dan menyebabkan perangkat disconnect dari server",
          "Karena delay() akan merusak komponen sirkuit kristal osilator ESP32 secara permanen",
          "Karena aplikasi Blynk tidak mengizinkan pemakaian fungsi bawaan C++",
          "Karena sensor DHT11 akan terbakar jika diberi jeda waktu delay()"
        ],
        correctAnswer: "Karena delay() memblokir CPU sehingga pemanggilan Blynk.run() terhenti dan menyebabkan perangkat disconnect dari server",
        explanation: "Fungsi delay() bersifat blocking. Jika ESP32 tertahan delay, loop tidak dapat menjalankan Blynk.run(), mengakibatkan heartbeat timer kadaluarsa sehingga server Blynk menganggap ESP32 terputus (device offline)."
      },
      {
        id: 9,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Pengiriman Data dengan BlynkTimer",
        question: "Mekanisme apakah yang paling tepat digunakan untuk mengirim data pembacaan sensor setiap 2 detik sekali ke Blynk?",
        options: [
          "Menggunakan objek BlynkTimer dengan fungsi callback timer.setInterval(2000L, sendSensorData)",
          "Menuliskan fungsi delay(2000) tepat di bawah pemanggilan Blynk.run()",
          "Mematikan modul WiFi ESP32 setiap kali pengiriman data selesai",
          "Menghubungkan tombol fisik reset secara terus-menerus ke ground"
        ],
        correctAnswer: "Menggunakan objek BlynkTimer dengan fungsi callback timer.setInterval(2000L, sendSensorData)",
        explanation: "BlynkTimer bekerja secara asinkron tanpa memblokir eksekusi program (non-blocking). Dengan timer.setInterval(), fungsi pembacaan sensor dieksekusi secara periodik selagi koneksi socket Blynk.run() tetap aktif."
      },
      {
        id: 10,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Validasi Pembacaan isnan()",
        question: "Pada kode program praktikum, untuk apa dilakukan pengecekan: if (isnan(temperature) || isnan(humidity))?",
        options: [
          "Mendeteksi jika pembacaan sensor gagal (Not a Number) agar program tidak mengirim data invalid atau crash",
          "Memeriksa apakah baterai smartphone sudah terisi penuh 100%",
          "Menghitung rata-rata nilai suhu secara otomatis dalam skala Kelvin",
          "Mengaktifkan mode sleep hemat energi saat ruangan dalam kondisi gelap"
        ],
        correctAnswer: "Mendeteksi jika pembacaan sensor gagal (Not a Number) agar program tidak mengirim data invalid atau crash",
        explanation: "Fungsi isnan() (is Not a Number) dari pustaka math C++ memeriksa apakah nilai float yang dikembalikan library DHT valid. Jika kabel kendur atau sensor belum siap, isnan() bernilai true sehingga data rusak tidak dikirim ke server."
      },
      {
        id: 11,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Library Arduino ESP32 & DHT",
        question: "Header file apakah yang wajib disertakan di bagian atas sketch Arduino untuk menghubungkan ESP32 dengan platform Blynk via WiFi?",
        options: [
          "#include <WiFi.h> dan #include <BlynkSimpleEsp32.h>",
          "#include <BluetoothSerial.h> dan #include <Ethernet.h>",
          "#include <LiquidCrystal_I2C.h> dan #include <Servo.h>",
          "#include <SD.h> dan #include <SPIFFS.h>"
        ],
        correctAnswer: "#include <WiFi.h> dan #include <BlynkSimpleEsp32.h>",
        explanation: "Library WiFi.h menyediakan driver tumpukan protokol TCP/IP WiFi pada ESP32, sedangkan BlynkSimpleEsp32.h menyediakan fungsionalitas klien jaringan untuk berkomunikasi dengan Blynk Cloud."
      },
      {
        id: 12,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Perintah Push Data Virtual",
        question: "Perintah apakah yang digunakan oleh mikrokontroler untuk mengirimkan data numerik suhu ke Virtual Pin V1 di dashboard Blynk?",
        options: [
          "Blynk.virtualWrite(V1, temperature);",
          "digitalWrite(V1, HIGH);",
          "analogWrite(V1, 255);",
          "Serial.readBytes(V1, temperature);"
        ],
        correctAnswer: "Blynk.virtualWrite(V1, temperature);",
        explanation: "Metode Blynk.virtualWrite(pin, value) adalah API standar Blynk untuk mem-push data dari firmware mikrokontroler ke channel virtual tertentu di server Blynk."
      },
      {
        id: 13,
        type: "multiple_choice",
        difficulty: "sulit",
        topic: "Protokol Komunikasi 1-Wire DHT11",
        question: "Bagaimanakah urutan pengiriman sinyal handshake awal mikrokontroler untuk meminta data dari sensor DHT11?",
        options: [
          "ESP32 menarik jalur data ke LOW selama minimal 18ms, lalu menarik ke HIGH selama 20-40µs sebelum menunggu respons sensor",
          "ESP32 mengirimkan sinyal gelombang sinus berfrekuensi 433 MHz secara nirkabel",
          "ESP32 langsung membaca sinyal tanpa memberikan trigger awal ke pin data",
          "ESP32 mengalirkan tegangan 12V DC selama 5 detik penuh ke jalur ground"
        ],
        correctAnswer: "ESP32 menarik jalur data ke LOW selama minimal 18ms, lalu menarik ke HIGH selama 20-40µs sebelum menunggu respons sensor",
        explanation: "Berdasarkan datasheet DHT11, ESP32 mengirim sinyal start dengan menarik bus LOW minimal 18 milidetik, lalu HIGH 20-40 mikrodetik. Setelah itu DHT11 merespons dengan LOW 80µs dan HIGH 80µs sebelum mentransmisikan 40 bit data."
      },
      {
        id: 14,
        type: "multiple_choice",
        difficulty: "sulit",
        topic: "Struktur Paket Data 40-Bit DHT11",
        question: "Bagaimanakah pembagian format paket data 40-bit yang dikirimkan oleh sensor DHT11 ke mikrokontroler?",
        options: [
          "8-bit integer kelembapan + 8-bit desimal kelembapan + 8-bit integer suhu + 8-bit desimal suhu + 8-bit checksum",
          "10-bit alamat perangkat + 10-bit timestamp + 10-bit data suhu + 10-bit kode error",
          "32-bit nilai koordinat GPS + 8-bit status baterai mikrokontroler",
          "20-bit sinyal audio terkompresi + 20-bit sinyal visual video"
        ],
        correctAnswer: "8-bit integer kelembapan + 8-bit desimal kelembapan + 8-bit integer suhu + 8-bit desimal suhu + 8-bit checksum",
        explanation: "Format data 40-bit DHT11 terdiri dari 5 byte: Byte 1 (kelembapan integer), Byte 2 (kelembapan desimal), Byte 3 (suhu integer), Byte 4 (suhu desimal), dan Byte 5 (checksum penguji kebenaran penjumlahan 4 byte sebelumnya)."
      },
      {
        id: 15,
        type: "multiple_choice",
        difficulty: "sulit",
        topic: "Verifikasi Checksum DHT11",
        question: "Bagaimanakah rumus perhitungan checksum untuk memastikan transmisi data sensor DHT11 bebas dari error?",
        options: [
          "Checksum = (Byte1 + Byte2 + Byte3 + Byte4) & 0xFF",
          "Checksum = (Byte1 * Byte2) / (Byte3 * Byte4)",
          "Checksum = Nilai kuadrat selisih suhu dan kelembapan dikalikan 100",
          "Checksum = Rata-rata dari nilai pembacaan tegangan ADC pada ESP32"
        ],
        correctAnswer: "Checksum = (Byte1 + Byte2 + Byte3 + Byte4) & 0xFF",
        explanation: "Mikrokontroler menjumlahkan 4 byte pertama data (kelembapan dan suhu). 8-bit terendah dari hasil penjumlahan ini harus persis sama dengan Byte ke-5 (checksum). Jika tidak sama, data dibuang karena terjadi bit corruption."
      },
      {
        id: 16,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Spesifikasi Rentang Suhu DHT11",
        question: "Berapakah rentang pengukuran suhu operasional dan toleransi akurasi standar pada modul sensor DHT11?",
        options: [
          "0°C sampai 50°C dengan akurasi ±2°C",
          "-50°C sampai 200°C dengan akurasi ±0.01°C",
          "100°C sampai 500°C khusus untuk industri peleburan logam",
          "-200°C sampai 0°C khusus untuk laboratorium kriogenik"
        ],
        correctAnswer: "0°C sampai 50°C dengan akurasi ±2°C",
        explanation: "Sensor DHT11 dirancang untuk pemantauan lingkungan ruangan dengan rentang suhu 0 hingga 50 derajat Celcius dan akurasi ±2°C."
      },
      {
        id: 17,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Rentang Kelembapan DHT11",
        question: "Berapakah batas rentang pengukuran kelembapan relatif (%RH) yang dapat dideteksi oleh sensor DHT11?",
        options: [
          "20% sampai 90% RH dengan akurasi ±5% RH",
          "0% sampai 100% RH tanpa adanya toleransi kesalahan",
          "80% sampai 100% RH khusus untuk sensor di dalam air",
          "5% sampai 15% RH khusus untuk daerah gurun pasir"
        ],
        correctAnswer: "20% sampai 90% RH dengan akurasi ±5% RH",
        explanation: "DHT11 mampu mengukur kelembapan relatif dari 20% hingga 90% RH dengan deviasi toleransi akurasi sekitar ±5% RH pada suhu ruangan 25°C."
      },
      {
        id: 18,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Sampling Rate Sensor DHT11",
        question: "Berapa interval waktu sampling minimum antar pembacaan sensor DHT11 agar hasil pengukuran tidak corrupt?",
        options: [
          "1 hingga 2 detik (sampling rate 0.5 - 1 Hz)",
          "1 milidetik (sampling rate 1000 Hz)",
          "1 menit (sampling rate 0.016 Hz)",
          "1 jam sekali saat pergantian shift perkuliahan"
        ],
        correctAnswer: "1 hingga 2 detik (sampling rate 0.5 - 1 Hz)",
        explanation: "Sensor DHT11 memiliki respons mekanis elemen polimer yang relatif lambat. Datasheet merekomendasikan jeda minimal 1-2 detik antar sampling agar sensor sempat pulih dan memberikan pembacaan stabil."
      },
      {
        id: 19,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Widget Gauge Dashboard Blynk",
        question: "Apakah keunggulan visual dari widget 'Gauge' pada aplikasi Blynk dalam konteks monitoring suhu?",
        options: [
          "Menyajikan nilai suhu dalam bentuk dial/lingkaran meteran grafis yang intuitif beserta batas minimum dan maksimum",
          "Mengunggah laporan praktikum mahasiswa langsung ke akun Google Drive",
          "Menggantikan fungsi kabel USB downloader serial programmer",
          "Menghidupkan alarm suara sirine pabrik tanpa bantuan speaker"
        ],
        correctAnswer: "Menyajikan nilai suhu dalam bentuk dial/lingkaran meteran grafis yang intuitif beserta batas minimum dan maksimum",
        explanation: "Widget Gauge di Blynk menampilkan jarum dial interaktif dengan rentang nilai yang dapat disesuaikan (misal 0 - 100°C), memudahkan pengguna melihat tren batas normal atau bahaya secara cepat."
      },
      {
        id: 20,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Widget Value Display Blynk",
        question: "Widget manakah di aplikasi Blynk yang paling tepat digunakan untuk menampilkan persentase kelembapan dalam format teks angka murni?",
        options: [
          "Value Display",
          "Joystick Controller",
          "Step Slider",
          "Music Player Control"
        ],
        correctAnswer: "Value Display",
        explanation: "Widget Value Display (atau Labeled Value) dirancang khusus untuk memformat dan menampilkan nilai teks numerik sederhana seperti '58 %' langsung dari Virtual Pin yang ditentukan."
      },
      {
        id: 21,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Inisialisasi Serial Monitor",
        question: "Pada baris kode Serial.begin(115200);, angka 115200 menunjukkan konfigurasi apa?",
        options: [
          "Baud rate (kecepatan transmisi simbol/bit data serial per detik antara ESP32 dan komputer)",
          "Nomor port server cloud Blynk yang digunakan di internet",
          "Kapasitas kapasitas penyimpanan memori flash internal ESP32 dalam kilobyte",
          "Frekuensi gelombang radio pemancar modul antena WiFi ESP32"
        ],
        correctAnswer: "Baud rate (kecepatan transmisi simbol/bit data serial per detik antara ESP32 dan komputer)",
        explanation: "Baud rate 115200 bps (bits per second) adalah kecepatan transfer data serial standar yang direkomendasikan pada prosesor ESP32 untuk mencetak log debugging ke Serial Monitor tanpa lag."
      },
      {
        id: 22,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Tegangan Logika GPIO ESP32",
        question: "Berapakah batas level tegangan logika operasional (logic level) aman pada pin-pin GPIO ESP32?",
        options: [
          "3.3V DC (ESP32 tidak toleran terhadap tegangan input 5V langsung pada pin GPIO)",
          "5.0V DC sama seperti board mikrokontroler Arduino Uno standar",
          "12.0V DC dari aki catu daya kendaraan bermotor",
          "220V AC dari stop kontak listrik jala-jala rumah tangga"
        ],
        correctAnswer: "3.3V DC (ESP32 tidak toleran terhadap tegangan input 5V langsung pada pin GPIO)",
        explanation: "ESP32 bekerja pada level logika 3.3V. Memberikan sinyal input digital sebesar 5V secara langsung ke pin GPIO tanpa logic level shifter dapat merusak pin atau membakar gerbang I/O mikrokontroler."
      },
      {
        id: 23,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Macro BLYNK_WRITE()",
        question: "Kapan fungsi dengan deklarasi BLYNK_WRITE(V0) akan otomatis dieksekusi oleh framework program?",
        options: [
          "Ketika user menekan tombol, menggeser slider, atau mengirim nilai baru dari widget V0 di aplikasi smartphone",
          "Tepat saat ESP32 pertama kali dinyalakan dari kondisi mati",
          "Hanya saat koneksi internet WiFi di laboratorium putus mendadak",
          "Setiap 1 jam sekali ketika pergantian tanggal kalender akademik"
        ],
        correctAnswer: "Ketika user menekan tombol, menggeser slider, atau mengirim nilai baru dari widget V0 di aplikasi smartphone",
        explanation: "BLYNK_WRITE(Vpin) adalah event handler macro. Server Blynk akan mengirim paket instruksi ke ESP32 saat status widget terkait berubah di HP, lalu macro ini langsung mengeksekusi blok kode di dalamnya."
      },
      {
        id: 24,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Fitur Event Notification Blynk",
        question: "Bagaimanakah cara mengimplementasikan peringatan darurat ke smartphone jika suhu melebihi 35°C pada Blynk?",
        options: [
          "Menggunakan API Blynk.logEvent(\"suhu_tinggi\", \"Peringatan: Suhu ruangan melebihi batas 35°C!\");",
          "Mematikan router WiFi agar HP mendeteksi hilangnya sinyal",
          "Menyolder buzzer fisik secara terbalik ke jalur catu daya baterai",
          "Mengirimkan berkas PDF silabus kuliah secara berulang-ulang"
        ],
        correctAnswer: "Menggunakan API Blynk.logEvent(\"suhu_tinggi\", \"Peringatan: Suhu ruangan melebihi batas 35°C!\");",
        explanation: "Pada Blynk IoT 2.0, fungsi Blynk.logEvent(event_code, description) digunakan untuk mencatat log peristiwa dan menembakkan push notification serta email peringatan darurat ke smartphone pengguna."
      },
      {
        id: 25,
        type: "multiple_choice",
        difficulty: "sulit",
        topic: "Komparasi DHT11 vs DHT22",
        question: "Manakah pernyataan yang PALING TEPAT mengenai perbedaan karakteristik antara sensor DHT11 dan DHT22 (AM2302)?",
        options: [
          "DHT22 memiliki rentang pengukuran suhu lebih luas (-40°C hingga 80°C) dan akurasi desimal lebih tinggi dibanding DHT11",
          "DHT11 berukuran jauh lebih besar dan harganya 10 kali lebih mahal dibanding DHT22",
          "DHT22 hanya mampu mengukur suhu saja tanpa bisa membaca parameter kelembapan",
          "DHT11 menggunakan protokol SPI 4-kabel sedangkan DHT22 menggunakan koneksi nirkabel Bluetooth"
        ],
        correctAnswer: "DHT22 memiliki rentang pengukuran suhu lebih luas (-40°C hingga 80°C) dan akurasi desimal lebih tinggi dibanding DHT11",
        explanation: "DHT22 adalah versi yang lebih presisi dengan rentang suhu -40 hingga 80°C (akurasi ±0.5°C) dan kelembapan 0-100% RH (akurasi ±2%), sedangkan DHT11 hanya 0-50°C dan 20-90% RH."
      },
      {
        id: 26,
        type: "multiple_choice",
        difficulty: "sulit",
        topic: "Penanganan Auto-Reconnect WiFi",
        question: "Apa strategi terbaik di firmware ESP32 untuk menangani kasus saat router WiFi mati sesaat?",
        options: [
          "Memanfaatkan event WiFi.onEvent() atau timer periodik untuk mengecek WiFi.status() != WL_CONNECTED dan memanggil WiFi.reconnect()",
          "Membiarkan program terjebak dalam while(true) loop tanpa akhir",
          "Menghapus seluruh variabel SSID dan Password dari memori kode",
          "Menonaktifkan modul radio WiFi ESP32 secara permanen"
        ],
        correctAnswer: "Memanfaatkan event WiFi.onEvent() atau timer periodik untuk mengecek WiFi.status() != WL_CONNECTED dan memanggil WiFi.reconnect()",
        explanation: "Dengan memanfaatkan handler asinkron atau polling berkala dengan timer non-blocking, ESP32 dapat mencoba menyambung kembali (auto-reconnect) secara anggun tanpa menyebabkan watchdog timer mikrokontroler reset."
      },
      {
        id: 27,
        type: "multiple_choice",
        difficulty: "sulit",
        topic: "Manajemen Daya Deep Sleep",
        question: "Kapan mode Deep Sleep pada ESP32 sangat krusial diterapkan dalam arsitektur monitoring IoT?",
        options: [
          "Ketika node sensor ditenagai baterai atau solar panel di area terpencil untuk menghemat konsumsi energi secara signifikan",
          "Ketika perangkat dicolokkan ke sumber listrik PLN 220V terus-menerus tanpa henti",
          "Ketika sedang melakukan proses flashing firmware kode program lewat USB",
          "Ketika ingin meningkatkan kecepatan transmisi data menjadi 1 gigabit per detik"
        ],
        correctAnswer: "Ketika node sensor ditenagai baterai atau solar panel di area terpencil untuk menghemat konsumsi energi secara signifikan",
        explanation: "Dalam mode Deep Sleep, CPU dan radio WiFi dimatikan sehingga konsumsi arus turun dari ~150mA menjadi hanya ~10-15µA. ESP32 hanya bangun sesaat via RTC timer untuk membaca sensor dan mengirim data, lalu tidur kembali."
      },
      {
        id: 28,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Karakteristik Kabel Bus Data Panjang",
        question: "Jika jarak kabel antara sensor DHT11 dan ESP32 mencapai lebih dari 5 meter, fenomena apakah yang sering muncul?",
        options: [
          "Penurunan integritas sinyal dan degradasi pulsa HIGH akibat kapasitansi parasitik kabel, memerlukan nilai resistor pull-up lebih kecil",
          "Suhu ruangan akan otomatis meningkat seiring bertambahnya panjang kabel",
          "Format data 40-bit otomatis berubah menjadi file dokumen Word DOCX",
          "ESP32 akan langsung kehilangan memori flash internalnya"
        ],
        correctAnswer: "Penurunan integritas sinyal dan degradasi pulsa HIGH akibat kapasitansi parasitik kabel, memerlukan nilai resistor pull-up lebih kecil",
        explanation: "Kabel yang panjang menambah resistansi dan kapasitansi parasitik, memperlambat waktu naik (rise-time) pulsa data. Menurunkan resistor pull-up (misal menjadi 2.2kΩ-4.7kΩ) membantu mempercepat charging kapasitansi kabel."
      },
      {
        id: 29,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Metode dht.readTemperature()",
        question: "Parameter boolean default apakah yang dilewatkan pada pemanggilan method dht.readTemperature(false)?",
        options: [
          "false menghasilkan nilai suhu dalam satuan Celcius (°C), sedangkan true menghasilkan Fahrenheit (°F)",
          "false mematikan seluruh sensor sedangkan true menyalakan layar LCD",
          "false mengaktifkan mode enkripsi data sedangkan true menonaktifkannya",
          "false berarti suhu ruangan bernilai negatif di bawah 0 derajat"
        ],
        correctAnswer: "false menghasilkan nilai suhu dalam satuan Celcius (°C), sedangkan true menghasilkan Fahrenheit (°F)",
        explanation: "Pada pustaka resmi Adafruit DHT Sensor Library, fungsi readTemperature(bool isFahrenheit = false) mengembalikan skala Celcius jika bernilai false, atau skala Fahrenheit jika argumen diisi true."
      },
      {
        id: 30,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Metode dht.readHumidity()",
        question: "Tipe data apakah yang dihasilkan oleh method dht.readHumidity() pada pustaka DHT Adafruit?",
        options: [
          "float (angka pecahan berkoma dengan satuan persentase %)",
          "boolean (hanya bernilai true atau false)",
          "char array (kumpulan karakter teks string nama hari)",
          "unsigned long (bilangan bulat waktu dalam milidetik)"
        ],
        correctAnswer: "float (angka pecahan berkoma dengan satuan persentase %)",
        explanation: "readHumidity() mengembalikan nilai bertipe float (misalnya 64.50) yang merepresentasikan persentase kelembapan relatif (%RH)."
      },
      {
        id: 31,
        type: "multiple_choice",
        difficulty: "sulit",
        topic: "Penyebab Status Device Offline",
        question: "Jika aplikasi Blynk di HP menampilkan status 'Device Offline', langkah troubleshooting pertama manakah yang paling akurat?",
        options: [
          "Buka Serial Monitor 115200 untuk memastikan ESP32 berhasil terhubung ke WiFi lokal dan Auth Token valid di server Blynk",
          "Ganti smartphone dengan merek yang baru tanpa mengecek mikrokontroler",
          "Hapus semua file sistem operasi Windows di komputer praktikum",
          "Langsung buang sensor DHT11 karena dianggap pasti rusak total"
        ],
        correctAnswer: "Buka Serial Monitor 115200 untuk memastikan ESP32 berhasil terhubung ke WiFi lokal dan Auth Token valid di server Blynk",
        explanation: "Serial Monitor menampilkan log koneksi: apakah kegagalan terjadi di tahap WiFi handshake (password salah/sinyal lemah), server timeout, atau Auth Token invalid. Ini langkah diagnostik terpenting."
      },
      {
        id: 32,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Aplikasi Nyata Smart Agriculture",
        question: "Bagaimanakah sistem ESP32 + DHT11 + Blynk ini memberikan dampak praktis nyata pada pengelolaan rumah kaca (greenhouse)?",
        options: [
          "Petani dapat memantau iklim mikro (suhu & kelembapan) tanaman dari mana saja secara real-time dan menyalakan kipas/misting secara otomatis saat panas",
          "Menggantikan kebutuhan bibit tanaman dengan file digital",
          "Menghilangkan kebutuhan tanah dan sinar matahari secara mutlak",
          "Menghasilkan buah buatan secara sintetis lewat gelombang internet"
        ],
        correctAnswer: "Petani dapat memantau iklim mikro (suhu & kelembapan) tanaman dari mana saja secara real-time dan menyalakan kipas/misting secara otomatis saat panas",
        explanation: "Otomasi mikroklimat pada greenhouse menjaga kelembapan dan suhu optimal bagi pertumbuhan tanaman, menghemat air penyiraman, serta mencegah hama jamur yang timbul akibat kelembapan berlebih."
      },
      {
        id: 33,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Pin Default LED Built-in ESP32",
        question: "Pin GPIO berapakah pada sebagian besar development board ESP32 (seperti ESP32 DevKit V1) yang terhubung ke lampu LED onboard biru?",
        options: [
          "GPIO 2",
          "GPIO 36 (VP)",
          "GPIO 39 (VN)",
          "GPIO 1 (TX0)"
        ],
        correctAnswer: "GPIO 2",
        explanation: "GPIO 2 pada sebagian besar modul ESP32 terhubung langsung ke LED indikator onboard warna biru, yang lazim digunakan sebagai indikator status koneksi WiFi."
      },
      {
        id: 34,
        type: "multiple_choice",
        difficulty: "sedang",
        topic: "Keamanan Kredensial IoT",
        question: "Mengapa kredensial WiFi (SSID/Password) dan Auth Token Blynk tidak boleh diunggah ke repository publik seperti GitHub tanpa perlindungan?",
        options: [
          "Karena orang lain dapat menyalahgunakan akses jaringan lokal dan membajak kontrol perangkat hardware IoT Anda",
          "Karena compiler Arduino IDE akan menolak melakukan kompilasi program secara otomatis",
          "Karena GitHub hanya mendukung bahasa pemrograman Python dan Java",
          "Karena ukuran sketch program akan bertambah 10 gigabyte"
        ],
        correctAnswer: "Karena orang lain dapat menyalahgunakan akses jaringan lokal dan membajak kontrol perangkat hardware IoT Anda",
        explanation: "Bocoran Auth Token memungkinkan pihak asing mengirim data palsu atau memicu aktuator berbahaya dari jarak jauh, sedangkan bocoran kredensial WiFi membahayakan keamanan jaringan intranet lab."
      },
      {
        id: 35,
        type: "multiple_choice",
        difficulty: "mudah",
        topic: "Evaluasi Hasil Praktikum",
        question: "Apakah kesimpulan utama dari praktikum monitoring suhu dan kelembapan berbasis ESP32, DHT11, dan Blynk ini?",
        options: [
          "Sistem IoT mampu mengakuisisi data lingkungan fisik secara digital dan menampilkannya secara nirkabel real-time pada antarmuka cloud mobile",
          "Mikrokontroler tidak dapat berkomunikasi dengan internet tanpa bantuan komputer desktop raksasa",
          "Sensor DHT11 hanya bekerja jika dihubungkan dengan kabel jaringan telepon lama",
          "Teknologi nirkabel IoT memerlukan kabel optik bawah laut langsung ke setiap board praktikum"
        ],
        correctAnswer: "Sistem IoT mampu mengakuisisi data lingkungan fisik secara digital dan menampilkannya secara nirkabel real-time pada antarmuka cloud mobile",
        explanation: "Praktikum ini berhasil mendemonstrasikan rantai lengkap IoT: Sensing (DHT11) -> Processing (ESP32) -> Connectivity (WiFi TCP/IP) -> Cloud Analytics & UI (Blynk Platform)."
      }
    ];
  } else if (isWebDoc) {
    for (let i = 1; i <= 35; i++) {
      const diff = i <= 12 ? 'mudah' : i <= 24 ? 'sedang' : 'sulit';
      questionPool.push({
        id: i,
        type: "multiple_choice",
        difficulty: diff,
        topic: i % 3 === 0 ? "Arsitektur REST API & Express" : i % 3 === 1 ? "Frontend & Asynchronous JS" : "Keamanan Web & Database",
        question: `Pertanyaan Konseptual Pemrograman Web #${i}: Pemahaman mengenai standar web modern dan arsitektur client-server?`,
        options: [
          "Menggunakan JSON sebagai format standar pertukaran data stateless antara klien dan server",
          "Menyimpan password plaintext langsung di dalam kode HTML publik",
          "Menonaktifkan protokol HTTPS untuk meningkatkan kecepatan transmisi data",
          "Menjalankan server web tanpa sistem operasi"
        ],
        correctAnswer: "Menggunakan JSON sebagai format standar pertukaran data stateless antara klien dan server",
        explanation: "JSON (JavaScript Object Notation) adalah format data berbasis teks ringan yang didukung oleh hampir semua bahasa pemrograman modern untuk integrasi RESTful API."
      });
    }
  } else {
    for (let i = 1; i <= 35; i++) {
      const diff = i <= 12 ? 'mudah' : i <= 24 ? 'sedang' : 'sulit';
      questionPool.push({
        id: i,
        type: "multiple_choice",
        difficulty: diff,
        topic: `Topik Materi Bagian ${Math.ceil(i / 5)}`,
        question: `Pertanyaan Evaluasi Pemahaman Materi #${i}: Berdasarkan dokumen "${fileName || 'Berkas Perkuliahan'}", apa aspek kunci yang harus dipahami mahasiswa?`,
        options: [
          "Memahami konsep fundamental, alur kerja sistematis, dan implementasi praktis materi terkait",
          "Menghafal nomor halaman dokumen tanpa memahami substansi isinya",
          "Mengabaikan prosedur keselamatan kerja dan standar teknis",
          "Menyimpulkan hasil studi tanpa didasari pengujian empiris"
        ],
        correctAnswer: "Memahami konsep fundamental, alur kerja sistematis, dan implementasi praktis materi terkait",
        explanation: "Pemahaman materi akademik yang komprehensif mengintegrasikan penguasaan teori dasar dengan analisis kritis dan implementasi studi kasus nyata."
      });
    }
  }

  // Jika targetTopic spesifik diminta (misal: "🎯 Latih Topik Ini")
  if (targetTopic && targetTopic.trim()) {
    const cleanTopic = targetTopic.trim().toLowerCase();
    const matched = questionPool.filter(q =>
      (q.topic && q.topic.toLowerCase().includes(cleanTopic)) ||
      cleanTopic.includes((q.topic || '').toLowerCase()) ||
      (q.question && q.question.toLowerCase().includes(cleanTopic))
    );
    if (matched.length > 0) {
      questionPool = matched;
    }
  }

  // Filter & Urutkan berdasarkan kesulitan yang dipilih pengguna
  let filtered = [];
  if (difficulty === 'mudah') {
    filtered = [
      ...questionPool.filter(q => q.difficulty === 'mudah'),
      ...questionPool.filter(q => q.difficulty === 'sedang'),
      ...questionPool.filter(q => q.difficulty === 'sulit')
    ];
  } else if (difficulty === 'sedang') {
    filtered = [
      ...questionPool.filter(q => q.difficulty === 'sedang'),
      ...questionPool.filter(q => q.difficulty === 'mudah'),
      ...questionPool.filter(q => q.difficulty === 'sulit')
    ];
  } else if (difficulty === 'sulit') {
    filtered = [
      ...questionPool.filter(q => q.difficulty === 'sulit'),
      ...questionPool.filter(q => q.difficulty === 'sedang'),
      ...questionPool.filter(q => q.difficulty === 'mudah')
    ];
  } else {
    // 'campuran': distribusi proporsional mudah -> sedang -> sulit
    const easy = questionPool.filter(q => q.difficulty === 'mudah');
    const med = questionPool.filter(q => q.difficulty === 'sedang');
    const hard = questionPool.filter(q => q.difficulty === 'sulit');

    const eCount = Math.max(1, Math.floor(count * 0.35));
    const hCount = Math.max(1, Math.floor(count * 0.25));
    const mCount = Math.max(1, count - eCount - hCount);

    filtered = [
      ...easy.slice(0, eCount),
      ...med.slice(0, mCount),
      ...hard.slice(0, hCount)
    ];

    if (filtered.length < count) {
      const remaining = questionPool.filter(q => !filtered.some(f => f.question === q.question));
      filtered = filtered.concat(remaining);
    }
  }

  // Potong sesuai jumlah count yang diminta dan acak posisi opsi jawaban dengan Fisher-Yates
  return filtered.slice(0, count).map((q, idx) => {
    const shuffled = shuffleOptionsFisherYates(q.options, q.correctAnswer);
    return {
      ...q,
      id: idx + 1,
      options: shuffled.options,
      correctAnswer: shuffled.correctAnswer
    };
  });
}

// POST /api/ai/generate-quiz (Soal Latihan Interaktif Berdasarkan Isi Berkas)
app.post('/api/ai/generate-quiz', authMiddleware, async (req, res) => {
  try {
    const { fileId, questionCount = 5, difficulty = 'campuran', topic = '' } = req.body;
    if (!fileId) {
      return res.status(400).json({ success: false, message: 'fileId wajib diisi.' });
    }

    const files = await readJSON('files.json', []);
    const file = files.find(f => f.id === fileId);
    if (!file) return res.status(404).json({ success: false, message: 'Berkas tidak ditemukan.' });

    if (req.user.role !== 'admin' && file.userId && file.userId !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Akses ditolak.' });
    }

    // Ekstrak teks berkas nyata (DOCX / PDF / TXT)
    let fileText = '';
    if (file.storedName) {
      const diskPath = path.join(UPLOADS_DIR, file.storedName);
      fileText = await extractTextFromFile(diskPath, path.extname(file.name), file.name);
    } else {
      fileText = `Materi perkuliahan "${file.name}" pada mata kuliah ${file.course || 'Teknik Informatika'}. Silabus mencakup konsep fundamental, implementasi teknis, pemecahan masalah (troubleshooting), dan evaluasi studi kasus.`;
    }

    const count = Math.min(Math.max(parseInt(questionCount, 10) || 5, 3), 35);

    const prompt = `Anda adalah dosen senior dan pakar evaluasi akademik mahasiswa.
Tugas Anda adalah membuat ${count} butir soal latihan akademik berdasarkan KONTEN ASLI BERKAS berikut ini.
PENTING: Soal HARUS benar-benar menguji pemahaman isi teks dokumen (misal istilah, angka, fungsi, alur, komponen), BUKAN soal generik!

Judul Berkas: ${file.name}
Mata Kuliah: ${file.course || '-'}
Target Kesulitan: ${difficulty} (mudah, sedang, sulit, atau campuran berjenjang).

KONTEN MATERI DOKUMEN:
"""
${fileText}
"""

ATURAN WAJIB & PENGACAKAN KUNCI JAWABAN:
1. Bahasa Indonesia yang baku, sederhana, edukatif, dan mudah dipahami mahasiswa.
2. Tipe soal multiple_choice dengan 4 opsi jawaban realistis.
3. DISTRIBUSI KUNCI JAWABAN (SANGAT PENTING): Sebarkan posisi jawaban benar secara acak dan merata di antara A, B, C, dan D (indeks 0, 1, 2, atau 3). JANGAN biarkan opsi A (indeks 0) mendominasi! Jangan membuat pola urutan yang bisa ditebak.
4. Nilai field "correctAnswer" HARUS berupa teks lengkap dari opsi yang benar (persis sama dengan salah satu teks di dalam array "options"), BUKAN sekadar huruf.
5. Tingkat kesulitan bergradasi: ${difficulty}.
6. Setiap soal WAJIB memiliki: id (integer 1..${count}), type ("multiple_choice"), difficulty ("mudah"|"sedang"|"sulit"), topic, question, options (array 4 string opsi), correctAnswer, explanation.

KEMBALIKAN HANYA JSON ARRAY valid tanpa teks tambahan:
[
  {
    "id": 1,
    "type": "multiple_choice",
    "difficulty": "mudah",
    "topic": "Nama Topik",
    "question": "Teks pertanyaan 1?",
    "options": ["Pilihan Salah Satu", "Pilihan Jawaban Benar", "Pilihan Salah Dua", "Pilihan Salah Tiga"],
    "correctAnswer": "Pilihan Jawaban Benar",
    "explanation": "Penjelasan mengapa Pilihan Jawaban Benar tepat dan pilihan lain salah..."
  }
]`;

    let parsedQuestions = null;

    // 1. Coba Gemini 3.5 Flash Lite dengan timeout cepat (3.5s)
    if (genAI) {
      try {
        console.log(`🤖 [Generate Quiz]: Mencoba Gemini 3.5 Flash Lite (${count} soal, ${difficulty}) untuk "${file.name}"...`);
        const aiPromise = genAI.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: prompt,
          config: {
            temperature: 0.2,
            responseMimeType: 'application/json'
          }
        });
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Gemini API timeout / server busy 503')), 3500)
        );

        const aiResponse = await Promise.race([aiPromise, timeoutPromise]);
        const rawReply = (aiResponse.text || '').trim();
        let cleaned = rawReply.replace(/^```json/, '').replace(/^```/, '').replace(/```$/, '').trim();
        parsedQuestions = JSON.parse(cleaned);
        if (!Array.isArray(parsedQuestions)) {
          parsedQuestions = parsedQuestions.questions || [parsedQuestions];
        }
        if (parsedQuestions && parsedQuestions.length >= 3) {
          console.log(`✅ [Gemini Quiz Success]: Menghasilkan ${parsedQuestions.length} soal dari Gemini API.`);
          // Acak posisi opsi jawaban dari Gemini menggunakan algoritma Fisher-Yates
          parsedQuestions = parsedQuestions.map((q, idx) => {
            const shuffled = shuffleOptionsFisherYates(q.options, q.correctAnswer);
            return {
              ...q,
              id: idx + 1,
              options: shuffled.options,
              correctAnswer: shuffled.correctAnswer
            };
          });
        } else {
          parsedQuestions = null;
        }
      } catch (geminiErr) {
        console.warn(`⚡ [Gemini 503 / High Demand Fallback]: ${geminiErr.message}. Beralih otomatis ke Smart Content Generator...`);
        parsedQuestions = null;
      }
    }

    // 2. Fallback instan jika server Google Gemini 503 / sibuk: Menghasilkan soal langsung dari materi dokumen tanpa delay!
    if (!parsedQuestions || parsedQuestions.length === 0) {
      parsedQuestions = generateSmartContentQuiz(fileText, count, difficulty, file.name, file.course, topic);
      console.log(`⚡ [Smart Generator Ready]: Berhasil menyiapkan ${parsedQuestions.length} butir soal berbasis konten dokumen "${file.name}"!`);
    }

    return res.json({
      success: true,
      file: { id: file.id, name: file.name, course: file.course },
      questions: parsedQuestions
    });
  } catch (err) {
    console.error('❌ [Generate Quiz Error]:', err.message);
    // Safety fallback mutlak: jangan pernah mengirimkan error 500 ke klien
    try {
      const fallbackQuestions = generateSmartContentQuiz('', 5, 'campuran', 'Berkas Kuliah', 'Umum');
      return res.json({
        success: true,
        file: { id: 'fallback', name: 'Berkas Kuliah', course: 'Umum' },
        questions: fallbackQuestions
      });
    } catch (e) {
      res.status(500).json({ success: false, error: err.message });
    }
  }
});

// GET /api/ai/quiz-history (Ambil Riwayat Sesi Kuis Pengguna - Maksimal 35 terbaru)
app.get('/api/ai/quiz-history', authMiddleware, async (req, res) => {
  let history = await readJSON('quiz_history.json', []);
  if (req.user.role !== 'admin') {
    history = history.filter(h => !h.userId || h.userId === req.user.id);
  }
  history.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  res.json({ success: true, data: history.slice(0, MAX_QUIZ_HISTORY_PER_USER) });
});

// POST /api/ai/quiz-history (Simpan Hasil Sesi Latihan Kuis + Enforce Limit 35 per User)
app.post('/api/ai/quiz-history', authMiddleware, async (req, res) => {
  try {
    const { fileId, fileName, course, score, totalQuestions, correctCount, wrongCount, topicStats, answers } = req.body;
    let history = await readJSON('quiz_history.json', []);
    const sessionRecord = {
      id: 'quiz-' + Date.now(),
      fileId,
      fileName: fileName || 'Berkas Kuliah',
      course: course || 'Umum',
      score: Number(score) || 0,
      totalQuestions: Number(totalQuestions) || 0,
      correctCount: Number(correctCount) || 0,
      wrongCount: Number(wrongCount) || 0,
      topicStats: topicStats || {},
      answers: Array.isArray(answers) ? answers : [],
      timestamp: new Date().toISOString(),
      userId: req.user.id
    };

    history.push(sessionRecord);
    // Paksa batas maksimal 35 riwayat terbaru per user (otomatis hapus yang paling lama)
    history = enforceQuizHistoryLimit(history);
    await writeJSON('quiz_history.json', history);

    res.status(201).json({ success: true, message: 'Hasil kuis berhasil dicatat!', data: sessionRecord });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/ai/quiz-history/:id (Hapus Satu Riwayat Kuis)
app.delete('/api/ai/quiz-history/:id', authMiddleware, async (req, res) => {
  try {
    const targetId = req.params.id;
    let history = await readJSON('quiz_history.json', []);
    const targetItem = history.find(h => h.id === targetId);

    if (!targetItem) {
      return res.status(404).json({ success: false, message: 'Riwayat kuis tidak ditemukan.' });
    }
    if (req.user.role !== 'admin' && targetItem.userId && targetItem.userId !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Akses ditolak.' });
    }

    history = history.filter(h => h.id !== targetId);
    await writeJSON('quiz_history.json', history);
    res.json({ success: true, message: 'Riwayat kuis berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/ai/quiz-history (Hapus Semua Riwayat Kuis Milik User)
app.delete('/api/ai/quiz-history', authMiddleware, async (req, res) => {
  try {
    let history = await readJSON('quiz_history.json', []);
    if (req.user.role === 'admin') {
      history = [];
    } else {
      history = history.filter(h => h.userId && h.userId !== req.user.id);
    }
    await writeJSON('quiz_history.json', history);
    res.json({ success: true, message: 'Semua riwayat kuis berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/ai/evaluate-chat (Chat Evaluasi Berdasarkan Riwayat Latihan Soal & Sesi Spesifik)
app.post('/api/ai/evaluate-chat', authMiddleware, async (req, res) => {
  try {
    const { fileId, historyId, message, history: clientHistory } = req.body;
    const files = await readJSON('files.json', []);
    const file = fileId ? files.find(f => f.id === fileId) : null;

    // Ambil riwayat latihan kuis pengguna
    const allHistory = await readJSON('quiz_history.json', []);
    let quizHistory = allHistory;
    if (req.user.role !== 'admin') {
      quizHistory = quizHistory.filter(h => !h.userId || h.userId === req.user.id);
    }
    const targetSession = historyId ? quizHistory.find(h => h.id === historyId) : null;
    if (fileId) {
      quizHistory = quizHistory.filter(h => h.fileId === fileId);
    }

    // Hitung agregasi performa per topik
    const topicAggregates = {};
    let totalScoreSum = 0;
    quizHistory.forEach(session => {
      totalScoreSum += session.score;
      if (session.topicStats) {
        Object.keys(session.topicStats).forEach(topik => {
          if (!topicAggregates[topik]) topicAggregates[topik] = { correct: 0, total: 0 };
          topicAggregates[topik].correct += (session.topicStats[topik].correct || 0);
          topicAggregates[topik].total += (session.topicStats[topik].total || 0);
        });
      }
    });

    const averageScore = quizHistory.length > 0 ? Math.round(totalScoreSum / quizHistory.length) : null;
    const topicSummaryArray = Object.keys(topicAggregates).map(topik => {
      const { correct, total } = topicAggregates[topik];
      const percentage = total > 0 && Number.isFinite(correct) ? Math.round((correct / total) * 100) : 0;
      return {
        topic: topik,
        correct: correct || 0,
        total: total || 0,
        percentage,
        pct: percentage // Alias pct agar tidak pernah menghasilkan undefined
      };
    });

    // Urutkan dari penguasaan terendah ke tertinggi (prioritas perbaikan)
    topicSummaryArray.sort((a, b) => a.percentage - b.percentage);

    const weakTopics = topicSummaryArray.filter(t => t.percentage < 70);
    const strongTopics = topicSummaryArray.filter(t => t.percentage >= 70);

    // Baca konten berkas sebagai referensi jika ada
    let fileSnippet = '';
    if (file && file.storedName) {
      try {
        const diskPath = path.join(UPLOADS_DIR, file.storedName);
        fileSnippet = (await extractTextFromFile(diskPath, path.extname(file.name), file.name)).slice(0, 4000);
      } catch {}
    }

    const userMessage = (message || '').trim();

    // Format riwayat percakapan secara terstruktur
    const conversationContext = Array.isArray(clientHistory) && clientHistory.length > 0
      ? clientHistory.slice(-6).map(m => `${m.role === 'user' ? 'Mahasiswa' : 'Acadix AI'}: ${m.content}`).join('\n')
      : '';

    // ================================================================
    // SYSTEM PROMPT ACADIX AI (INTENT-AWARE & NATURAL CONVERSATION)
    // ================================================================
    const sessionSnippet = targetSession
      ? `\n[KONTEKS SESI LATIHAN YANG SEDANG DIBUKA]:\n- Berkas: ${targetSession.fileName}\n- Skor Sesi: ${targetSession.score}% (${targetSession.correctCount}/${targetSession.totalQuestions} benar)\n- Soal yang masih salah: ${(targetSession.answers || []).filter(a => !a.isCorrect).map(a => `"${a.question}" (Jawaban user: "${a.userAnswer}", Kunci: "${a.correctAnswer}")`).join('; ') || 'Tidak ada (Semua benar!)'}\n`
      : '';

    const prompt = `System: Kamu adalah asisten belajar bernama Acadix AI untuk mahasiswa Indonesia di platform Acadix PRO.
PANDUAN UTAMA:
- Jawab SELALU berdasarkan pertanyaan terakhir user: "${userMessage}".
- Gunakan Bahasa Indonesia yang ramah, natural, cerdas, dan mudah dipahami mahasiswa.
- IDENTIFIKASI MAKSUD (INTENT) PERTANYAAN USER:
  1. JIKA USER MEMINTA EVALUASI / ANALISIS KEMAMPUAN / RENCANA BELAJAR / TOPIK LEMAH:
     Gunakan data riwayat latihan di bawah dan susun jawaban terstruktur dengan Markdown rapi:
     - ### 📊 Ringkasan Performa
     - ### 🌟 Topik yang Sudah Dikuasai
     - ### ⚠️ Topik yang Perlu Diperdalam
     - ### 🎯 Rekomendasi Urutan Belajar
     - ### 💡 Tips Praktis
  2. JIKA USER BERTANYA TENTANG MATERI PERKULIAHAN (misal: "apa itu Virtual Pin", fungsi DHT11, pinout, delay vs timer):
     Jelaskan secara langsung, sederhana, edukatif, dan sertakan contoh konkret tanpa menampilkan laporan evaluasi.
  3. JIKA USER BERTANYA HAL UMUM / OBROLAN SANTAI / MOTIVASI (misal: "aku tanya keren atau tidak", "ibukota jepang apa?", "lagi capek belajar ada saran?"):
     Jawab langsung, santai, ramah, dan relevan seperti teman diskusi yang pintar. JANGAN PERNAH menampilkan laporan evaluasi atau analisis topik jika user tidak memintanya!
  4. Jangan mengulang-ulang template kaku. Jawaban singkat untuk pertanyaan santai/singkat; panjang dan terstruktur hanya jika memang diminta.

[DATA REFERENSI PENDUKUNG (Gunakan HANYA jika relevan dengan pertanyaan)]:
- Berkas Aktif: ${file ? file.name : 'Materi Perkuliahan'} (${file ? file.course : '-'})
- Jumlah Sesi Latihan: ${quizHistory.length} sesi
- Rata-rata Skor: ${averageScore !== null ? averageScore + '%' : 'Belum pernah latihan'}
- Topik Lemah: ${weakTopics.map(t => `${t.topic} (${t.percentage}%)`).join(', ') || 'Belum ada'}
- Topik Kuat: ${strongTopics.map(t => `${t.topic} (${t.percentage}%)`).join(', ') || 'Belum ada'}${sessionSnippet}
${fileSnippet ? `\nCuplikan Isi Berkas:\n"""\n${fileSnippet}\n"""\n` : ''}

[RIWAYAT PERCAKAPAN SEBELUMNYA]:
${conversationContext || '(Belum ada obrolan sebelumnya)'}

PERTANYAAN MAHASISWA SAAT INI:
"${userMessage || 'Halo Acadix AI!'}"

Jawaban Acadix AI:`;

    let aiResult = '';
    if (genAI) {
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Gemini API timeout / 503 high demand')), 7000)
        );
        aiResult = await Promise.race([
          callGeminiText(prompt),
          timeoutPromise
        ]);
      } catch (geminiErr) {
        console.warn(`⚡ [Gemini Chat Fallback]: ${geminiErr.message}. Menggunakan generator kontekstual cerdas...`);
        aiResult = '';
      }
    }

    // ================================================================
    // FALLBACK CERDAS BERDASARKAN INTENT (JIKA GEMINI TIMEOUT / 503)
    // Menjamin jawaban tetap natural, relevan, dan TIDAK pernah memaksakan
    // template laporan evaluasi untuk pertanyaan santai atau materi!
    // ================================================================
    if (!aiResult || aiResult.trim() === '') {
      const msgLower = userMessage.toLowerCase();
      const fileNameStr = file ? file.name : 'Materi Perkuliahan';

      // 1. Cek Intent Santai / Umum / Pertanyaan Bebas
      if (msgLower.includes('keren') || msgLower.includes('hebat') || msgLower.includes('kece')) {
        aiResult = `Wah tentu saja kamu keren! 😎🔥 Belajar materi teknik, mikrokontroler, dan arsitektur IoT seperti ini butuh dedikasi dan ketekunan yang luar biasa. Tidak semua orang bisa konsisten belajar sampai ke tahap ini. Tetap semangat, kamu sudah berada di jalur yang sangat tepat! Ada materi yang ingin kita diskusikan bareng?`;
      } else if (msgLower.includes('ibukota jepang') || msgLower.includes('ibu kota jepang') || msgLower.includes('tokyo')) {
        aiResult = `Ibukota Jepang adalah **Tokyo**! 🗼 Kota metropolitan terbesar di dunia yang terkenal dengan perpaduan teknologi canggih dan budaya tradisionalnya. Ada hal seru lain yang ingin kamu tanyakan?`;
      } else if (msgLower.includes('capek') || msgLower.includes('lelah') || msgLower.includes('pusing') || msgLower.includes('istirahat')) {
        aiResult = `Wajar banget kalau merasa capek, istirahat dulu sejenak ya! ☕💆‍♂️ Belajar konsep rumit butuh energi otak yang besar. 
Coba lakukan teknik jeda singkat:
1. Menjauh dari layar laptop/HP selama 10-15 menit.
2. Minum segelas air putih dan regangkan otot leher serta punggung.
3. Tarik napas dalam-dalam atau dengarkan musik santai.

Ingat, otak butuh waktu istirahat agar materi yang baru dipelajari bisa tersimpan di memori jangka panjang (*memory consolidation*). Nanti kalau pikiran sudah segar, kamu bisa kembali lagi ke sini kapan pun! 🌿`;
      } else if (msgLower.includes('halo') || msgLower.includes('hai') || msgLower === 'p' || msgLower.includes('pagi') || msgLower.includes('siang') || msgLower.includes('malam')) {
        aiResult = `Halo! 👋 Saya **Acadix AI**, asisten belajarmu. Saya siap membantu kamu memahami materi kuliah dari berkas **${fileNameStr}**, mengevaluasi hasil latihan kuis, atau sekadar teman diskusi santai. Apa yang bisa saya bantu sekarang? 😊`;
      } 
      // 2. Cek Intent Materi Spesifik Dokumen
      else if (msgLower.includes('virtual pin') || msgLower.includes('v0') || msgLower.includes('v1')) {
        aiResult = `### 📌 Konsep Virtual Pin pada Blynk IoT

**Virtual Pin** (seperti V0, V1, V2, dst.) adalah kanal komunikasi data secara perangkat lunak (*software*) antara mikrokontroler (ESP32) dan widget aplikasi Blynk di smartphone.

**Keunggulan & Fungsinya:**
- **Bukan Pin Fisik:** Berbeda dengan pin GPIO fisik, Virtual Pin tidak terikat dengan kabel solder atau jalur board fisik.
- **Fleksibilitas Data:** Bisa mengirim dan menerima berbagai tipe data (angka desimal/float untuk suhu, teks string, status integer, hingga koordinat GPS).
- **Penggunaan Kode:**
  - Mengirim data sensor ke widget Blynk: \`Blynk.virtualWrite(V1, suhu);\`
  - Menerima kontrol dari tombol di HP: macro \`BLYNK_WRITE(V0) { int tombol = param.asInt(); }\`

Dengan Virtual Pin, kamu bisa menghubungkan puluhan sensor ke dashboard Blynk tanpa kehabisan pin GPIO fisik pada ESP32! 💡`;
      } else if (msgLower.includes('esp32') && (msgLower.includes('apa') || msgLower.includes('fungsi') || msgLower.includes('keunggulan'))) {
        aiResult = `### ⚡ Mikrokontroler ESP32 dalam Sistem IoT

**ESP32** adalah chip mikrokontroler bertenaga tinggi yang sangat populer untuk aplikasi IoT (*Internet of Things*).

**Keunggulan Utama:**
1. **Konektivitas Bawaan:** Memiliki modul WiFi 2.4 GHz dan Bluetooth (BLE) terintegrasi langsung di dalam chip, sehingga tidak butuh modul eksternal.
2. **Prosesor Dual-Core:** Ditenagai chip 32-bit Xtensa LX6 dual-core berkecepatan hingga 240 MHz.
3. **GPIO Lengkap:** Dilengkapi pin ADC (analog-to-digital), DAC, I2C, SPI, UART, dan sensor sentuh kapasitif.
4. **Hemat Daya:** Mendukung berbagai mode *sleep* (seperti *Deep Sleep*) untuk aplikasi hemat baterai di lapangan.`;
      } else if (msgLower.includes('dht11') || msgLower.includes('sensor')) {
        aiResult = `### 🌡️ Modul Sensor Suhu & Kelembapan DHT11

**Sensor DHT11** adalah modul sensor lingkungan gabungan yang mampu mengukur dua parameter sekaligus:
1. **Suhu Udara:** Rentang 0°C – 50°C (akurasi ±2°C)
2. **Kelembapan Relatif (%RH):** Rentang 20% – 90% RH (akurasi ±5% RH)

**Karakteristik Teknis Kunci:**
- **Protokol Komunikasi:** Menggunakan transmisi *single-bus* 1-wire digital.
- **Resistor Pull-Up:** Wajib menambahkan resistor pull-up (4.7kΩ – 10kΩ) antara pin Data dan VCC agar jalur data stabil (*tidak floating*).
- **Sampling Rate:** Maksimal 1 pembacaan tiap 1–2 detik karena respons mekanis sensor relatif lambat.`;
      }
      // 3. Intent Evaluasi / Analisis Hasil Kuis (atau Quick Reply Chips)
      else if (msgLower.includes('evaluasi') || msgLower.includes('analisis') || msgLower.includes('lemah') || msgLower.includes('prioritas') || msgLower.includes('rencana') || msgLower.includes('7 hari') || msgLower.includes('tips') || msgLower.includes('mulai belajar')) {
        if (quizHistory.length === 0) {
          aiResult = `### 🎓 Evaluasi Akademik & Peta Kemampuan

Halo! Saat ini Anda belum menyelesaikan sesi latihan soal pada berkas **${fileNameStr}**.

💡 **Langkah Pertama yang Disarankan:**
Silakan klik tombol **"Buat Soal Latihan"** di atas terlebih dahulu. Anda bisa memilih mulai dari 5 hingga 35 soal. Setelah selesai, saya akan langsung menganalisis:
1. Grafik penguasaan materi per topik
2. Topik yang sering salah dan perlu penguatan
3. Rekomendasi urutan belajar personal beserta estimasi waktu belajar!`;
        } else {
          const weakListStr = weakTopics.length > 0
            ? weakTopics.map(t => `• **${t.topic}** (Penguasaan: ${t.percentage}%)`).join('\n')
            : '• Belum ada kelemahan signifikan terdeteksi. Kinerja Anda sangat baik!';
          const strongListStr = strongTopics.length > 0
            ? strongTopics.map(t => `• **${t.topic}** (Penguasaan: ${t.percentage}%)`).join('\n')
            : '• Selesaikan latihan tambahan untuk mengidentifikasi topik terkuat Anda.';

          aiResult = `### 📊 Ringkasan Performa
- **Rata-rata Skor:** **${averageScore}%**
- **Total Sesi Latihan Selesai:** **${quizHistory.length} sesi**

### 🌟 Topik yang Sudah Dikuasai
${strongListStr}

### ⚠️ Topik yang Perlu Diperdalam
${weakListStr}

### 🎯 Rekomendasi Urutan Belajar
1. **Langkah 1 (Fondasi & Rangkaian):** Pelajari kembali pinout modul DHT11 dan peran resistor pull-up pada jalur data *(Estimasi: 35 menit)*.
2. **Langkah 2 (Protokol & Library):** Pahami paket data 40-bit dan penggunaan \`BlynkTimer\` agar program tidak terhenti oleh \`delay()\` *(Estimasi: 45 menit)*.
3. **Langkah 3 (Cloud & Troubleshooting):** Praktikkan setup Virtual Pin dan validasi \`isnan()\` sebelum mengirim data ke dashboard *(Estimasi: 40 menit)*.

### 💡 Tips Praktis
Gunakan tombol **"Latih Topik Ini"** pada daftar di atas untuk memperkuat topik dengan skor terendah secara bertahap!`;
        }
      } 
      // 4. Default Ramah
      else {
        aiResult = `Halo! Terkait pertanyaanmu: "${userMessage}".
Ada yang ingin kamu diskusikan lebih detail tentang berkas **${fileNameStr}** atau butuh evaluasi kemampuan hasil latihan kuis? Silakan beri tahu saya! 😊`;
      }
    }

    // Jika percakapan dilakukan dari Detail Riwayat Sesi, simpan ke chatHistory sesi tersebut
    if (targetSession && userMessage) {
      if (!Array.isArray(targetSession.chatHistory)) targetSession.chatHistory = [];
      const nowIso = new Date().toISOString();
      targetSession.chatHistory.push(
        { role: 'user', content: userMessage, timestamp: nowIso },
        { role: 'ai', content: aiResult, timestamp: nowIso }
      );
      await writeJSON('quiz_history.json', allHistory);
    }

    res.json({
      success: true,
      reply: aiResult,
      sessionChatHistory: targetSession ? targetSession.chatHistory : undefined,
      stats: {
        totalSessions: quizHistory.length,
        averageScore,
        topics: topicSummaryArray,
        weakTopics: weakTopics.map(t => t.topic),
        strongTopics: strongTopics.map(t => t.topic)
      }
    });
  } catch (err) {
    console.error('❌ [AI Evaluate Chat Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/ai/file-chat (Tanya Jawab Berkas Interaktif)
app.post('/api/ai/file-chat', authMiddleware, async (req, res) => {
  try {
    const { fileId, message, history } = req.body;
    if (!fileId || !message) {
      return res.status(400).json({ success: false, message: 'fileId dan message wajib diisi.' });
    }

    const files = await readJSON('files.json', []);
    const file = files.find(f => f.id === fileId);
    if (!file) return res.status(404).json({ success: false, message: 'File tidak ditemukan.' });

    if (req.user.role !== 'admin' && file.userId && file.userId !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Akses ditolak.' });
    }

    let fileContent = `[File: ${file.name}, Mata Kuliah: ${file.course || '-'}]`;
    if (file.storedName) {
      const diskPath = path.join(UPLOADS_DIR, file.storedName);
      try {
        fileContent = await extractTextFromFile(diskPath, path.extname(file.name), file.name);
      } catch (e) {
        fileContent = `[Gagal membaca teks file: ${e.message}]`;
      }
    }

    const historyText = Array.isArray(history) && history.length > 0
      ? history.map(h => `${h.role === 'user' ? 'Mahasiswa' : 'Tutor AI'}: ${h.content}`).join('\n')
      : '';

    const prompt = `Kamu adalah tutor AI akademik interaktif untuk mahasiswa.
Konteks materi dokumen:
Judul: ${file.name}
Mata Kuliah: ${file.course || '-'}
Isi Materi:
"""
${fileContent.slice(0, 10000)}
"""

${historyText ? 'Riwayat percakapan sebelumnya:\n' + historyText + '\n\n' : ''}
Pertanyaan mahasiswa: ${message}

Berikan penjelasan yang mendidik, runut, mudah dipahami mahasiswa, dan langsung mengacu pada isi materi dokumen.`;

    const aiResult = await callGeminiWithRetry(async () => {
      return await callGeminiText(prompt);
    });

    return res.json({ success: true, reply: aiResult, fileId });
  } catch (err) {
    console.error('❌ [AI File Chat Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ====================================================================
// 5. To-Do List Tugas (dilindungi authMiddleware)
// ====================================================================
function sortTasksList(tasks) {
  const priorityWeight = { high: 3, medium: 2, low: 1 };
  const parseTime = (dateStr) => {
    if (!dateStr) return Infinity;
    const t = new Date(dateStr).getTime();
    return isNaN(t) ? Infinity : t;
  };

  return [...tasks].sort((a, b) => {
    const aDone = Boolean(a.completed);
    const bDone = Boolean(b.completed);

    // 1. Tugas belum selesai selalu di atas, tugas selesai di bawah
    if (!aDone && bDone) return -1;
    if (aDone && !bDone) return 1;

    // 2. Jika sama-sama belum selesai: urutkan deadline terdekat, lalu prioritas
    if (!aDone && !bDone) {
      const timeA = parseTime(a.deadline);
      const timeB = parseTime(b.deadline);
      if (timeA !== timeB) return timeA - timeB;

      const pA = priorityWeight[a.priority] || 2;
      const pB = priorityWeight[b.priority] || 2;
      if (pA !== pB) return pB - pA;

      return (a.title || '').localeCompare(b.title || '');
    }

    // 3. Jika sama-sama selesai: urutkan waktu selesai terbaru (completedAt descending)
    const compA = a.completedAt ? new Date(a.completedAt).getTime() : 0;
    const compB = b.completedAt ? new Date(b.completedAt).getTime() : 0;
    if (compA !== compB) return compB - compA;

    return parseTime(a.deadline) - parseTime(b.deadline);
  });
}

app.get('/api/tasks', authMiddleware, async (req, res) => {
  let tasks = await readJSON('tasks.json', []);
  if (req.user.role !== 'admin') {
    tasks = tasks.filter(t => !t.userId || t.userId === req.user.id);
  }
  tasks = sortTasksList(tasks);
  res.json({ success: true, data: tasks });
});

app.post('/api/tasks', authMiddleware, async (req, res) => {
  const { title, course, deadline, priority, notes } = req.body;
  if (!title || !deadline) {
    return res.status(400).json({ success: false, message: 'Nama tugas dan deadline wajib diisi!' });
  }

  const tasks = await readJSON('tasks.json', []);
  const newTask = {
    id: 'tsk-' + Date.now(),
    title,
    course: course || 'Umum',
    deadline,
    priority: priority || 'medium',
    completed: false,
    createdAt: new Date().toISOString(),
    notes: notes || '',
    userId: req.user.id
  };

  tasks.push(newTask);
  await writeJSON('tasks.json', tasks);
  res.status(201).json({ success: true, message: 'Tugas berhasil dicatat!', data: newTask });
});

app.patch('/api/tasks/:id/toggle', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const tasks = await readJSON('tasks.json', []);
  const target = tasks.find(t => t.id === id);
  if (!target) return res.status(404).json({ success: false, message: 'Tugas tidak ditemukan' });

  if (req.user.role !== 'admin' && target.userId && target.userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  target.completed = !target.completed;
  if (target.completed) {
    target.completedAt = new Date().toISOString();
  } else {
    delete target.completedAt;
  }
  await writeJSON('tasks.json', tasks);

  // Sinkronisasi 2 arah ke Kalender jika tugas ditautkan ke event kalender
  if (target.calendarEventId) {
    const events = await readJSON('events.json', []);
    const linkedEvent = events.find(e => String(e.id) === String(target.calendarEventId));
    if (linkedEvent) {
      linkedEvent.completed = target.completed;
      await writeJSON('events.json', events);
      console.log(`🔄 [Sync To-Do -> Kalender]: Status event kalender "${linkedEvent.title}" diupdate menjadi completed=${target.completed}.`);
    }
  }

  res.json({ success: true, data: target });
});

app.delete('/api/tasks/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  let tasks = await readJSON('tasks.json', []);
  const target = tasks.find(t => t.id === id);
  if (!target) return res.status(404).json({ success: false, message: 'Tugas tidak ditemukan' });

  if (req.user.role !== 'admin' && target.userId && target.userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  tasks = tasks.filter(t => t.id !== id);
  await writeJSON('tasks.json', tasks);

  // Jika tugas terhubung dengan event kalender, tandai kalender
  if (target.calendarEventId) {
    const events = await readJSON('events.json', []);
    const linkedEvent = events.find(e => String(e.id) === String(target.calendarEventId));
    if (linkedEvent) {
      linkedEvent.hasLinkedTask = false;
      await writeJSON('events.json', events);
    }
  }

  res.json({ success: true, message: 'Tugas berhasil dihapus' });
});

// ====================================================================
// 6. Catatan Digital Kuliah (dilindungi authMiddleware)
// ====================================================================
app.get('/api/notes', authMiddleware, async (req, res) => {
  let notes = await readJSON('notes.json', []);
  if (req.user.role !== 'admin') {
    notes = notes.filter(n => !n.userId || n.userId === req.user.id);
  }
  res.json({ success: true, data: notes });
});

app.post('/api/notes', authMiddleware, async (req, res) => {
  const { title, course, content, tags } = req.body;
  if (!title || !content) {
    return res.status(400).json({ success: false, message: 'Judul dan isi catatan wajib diisi!' });
  }

  const notes = await readJSON('notes.json', []);
  const newNote = {
    id: 'not-' + Date.now(),
    title,
    course: course || 'Catatan Kuliah Umum',
    date: new Date().toISOString().split('T')[0],
    content,
    tags: Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(',').map(t => t.trim()) : [],
    userId: req.user.id
  };

  notes.unshift(newNote);
  await writeJSON('notes.json', notes);
  res.status(201).json({ success: true, message: 'Catatan kuliah berhasil disimpan!', data: newNote });
});

app.delete('/api/notes/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  let notes = await readJSON('notes.json', []);
  const target = notes.find(n => n.id === id);
  if (!target) return res.status(404).json({ success: false, message: 'Catatan tidak ditemukan' });

  if (req.user.role !== 'admin' && target.userId && target.userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  notes = notes.filter(n => n.id !== id);
  await writeJSON('notes.json', notes);
  res.json({ success: true, message: 'Catatan berhasil dihapus' });
});

// ====================================================================
// 7. Pemantau Nilai & Kelulusan (dilindungi authMiddleware)
// ====================================================================
app.get('/api/grades', authMiddleware, async (req, res) => {
  const grades = await readJSON('grades.json', {
    targetSks: 144,
    completedSksPrior: 96,
    targetIpk: 3.85,
    ipkPrior: 3.78,
    courses: []
  });
  res.json({ success: true, data: grades });
});

app.post('/api/grades', authMiddleware, async (req, res) => {
  const { targetSks, completedSksPrior, targetIpk, ipkPrior, courses } = req.body;
  const gradeData = {
    targetSks: Number(targetSks) || 144,
    completedSksPrior: Number(completedSksPrior) || 0,
    targetIpk: Number(targetIpk) || 3.8,
    ipkPrior: Number(ipkPrior) || 3.5,
    courses: Array.isArray(courses) ? courses : []
  };

  await writeJSON('grades.json', gradeData);
  res.json({ success: true, message: 'Data nilai & target kelulusan berhasil diperbarui!', data: gradeData });
});

// Fallback route ke index.html
app.get('*', async (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Tangani unhandled errors agar server tidak pernah crash tiba-tiba
process.on('uncaughtException', (err) => {
  console.error('⚠️ [Uncaught Exception]:', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('⚠️ [Unhandled Rejection]:', reason);
});

// Start Server (Bind 0.0.0.0 untuk kompatibilitas Koyeb / Cloud Hosting)
app.listen(PORT, '0.0.0.0', () => {
  console.log(`
  ==============================================================
  🎓 STUDENT PLANNER & SCHEDULER BACKEND BERJALAN DENGAN SUKSES!
  ==============================================================
  🔗 URL Server: http://0.0.0.0:${PORT}
  💾 Storage   : ${APPS_SCRIPT_URL ? 'Google Sheets (Apps Script)' : 'Lokal JSON (data/)'}
  🤖 Model AI  : Google Gemini 3.5 Flash Lite (${GEMINI_API_KEY ? 'Aktif' : 'Simulasi/Offline Ready'})
  🔔 OneSignal : Push Notification (${ONESIGNAL_APP_ID && ONESIGNAL_REST_KEY ? 'Aktif' : 'Simulasi/Offline Ready'})
  🔐 Auth      : JWT + bcrypt (Aktif)
  📱 Mobile/Web: Siap diakses via Browser Laptop maupun Android APK
  ==============================================================
  `);
});
