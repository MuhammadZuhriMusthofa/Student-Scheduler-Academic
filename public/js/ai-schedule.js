/**
 * ====================================================================
 * FITUR AI SCHEDULE EXTRACTOR (ai-schedule.js)
 * ====================================================================
 * Frontend Handler untuk Google Gemini 3.5 Flash Lite Schedule Parser.
 * Menerima Teks Chat WhatsApp atau Foto Jadwal/Silabus,
 * mengirimkannya ke backend Express, dan secara otomatis langsung
 * memasukkan jadwal ke FullCalendar.js serta menampilkan status push notifikasi.
 * ====================================================================
 */

window.aiScheduleManager = {
  selectedFile: null,

  init() {
    const form = document.getElementById('form-ai-schedule');
    const photoInput = document.getElementById('ai-schedule-photo');
    const dropzone = document.getElementById('dropzone-photo');
    const btnRemovePhoto = document.getElementById('btn-remove-photo');

    // Setup Quick Samples
    this.setupQuickSamples();

    // Setup Drag and Drop Foto
    if (dropzone && photoInput) {
      ['dragenter', 'dragover'].forEach((eventName) => {
        dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.classList.add('dragover');
        });
      });

      ['dragleave', 'drop'].forEach((eventName) => {
        dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.classList.remove('dragover');
        });
      });

      dropzone.addEventListener('drop', (e) => {
        const files = e.dataTransfer.files;
        if (files.length > 0 && files[0].type.startsWith('image/')) {
          this.handleSelectedPhoto(files[0]);
        }
      });

      photoInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
          this.handleSelectedPhoto(e.target.files[0]);
        }
      });
    }

    if (btnRemovePhoto) {
      btnRemovePhoto.addEventListener('click', (e) => {
        e.stopPropagation();
        this.clearPhoto();
      });
    }

    // Form Submit Handler
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this.submitScheduleAI();
      });
    }
  },

  setupQuickSamples() {
    const sampleBtns = document.querySelectorAll('.btn-sample');
    const textarea = document.getElementById('ai-raw-text');
    if (!textarea) return;

    const samples = {
      kuliah: `Pengumuman kelas Pemrograman Web Lanjut:\nKuliah pengganti pertemuan ke-9 akan diadakan pada hari Kamis tanggal 2026-11-20 pukul 08:30 sampai 11:00 WIB di Lab Komputer RPL 3 bersama Dr. Hendra. Wajib bawa laptop!`,
      uts: `JADWAL UJIAN TENGAH SEMESTER GENAP:\nUjian Mata Kuliah Basis Data Lanjut dilaksanakan tanggal 2026-11-25 jam 09:00 - 11:30 di Ruang Auditorium Gedung Utama Lt 2. Sifat ujian closed book, bawa KTM asli dan kartu ujian.`,
      tugas: `Reminder Pengumpulan Tugas AI:\nDeadline Final Project Machine Learning klasifikasi citra dikumpulkan paling lambat tanggal 2026-11-22 jam 23:59 via Google Classroom. Keterlambatan pengurangan nilai 20%.`
    };

    sampleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.getAttribute('data-sample');
        if (samples[type]) {
          textarea.value = samples[type];
          textarea.focus();
          window.showToast?.(`Contoh "${type.toUpperCase()}" disisipkan ke formulir. Klik tombol ekstrak!`, 'info');
        }
      });
    });
  },

  handleSelectedPhoto(file) {
    this.selectedFile = file;
    const previewWrap = document.getElementById('photo-preview-wrap');
    const previewImg = document.getElementById('photo-preview-img');
    const previewName = document.getElementById('photo-preview-name');
    const dropzoneContent = document.querySelector('.dropzone-content');

    if (previewWrap && previewImg && previewName) {
      const reader = new FileReader();
      reader.onload = (e) => {
        previewImg.src = e.target.result;
        previewName.textContent = file.name;
        previewWrap.style.display = 'flex';
        if (dropzoneContent) dropzoneContent.style.display = 'none';
      };
      reader.readAsDataURL(file);
    }
  },

  clearPhoto() {
    this.selectedFile = null;
    const photoInput = document.getElementById('ai-schedule-photo');
    const previewWrap = document.getElementById('photo-preview-wrap');
    const dropzoneContent = document.querySelector('.dropzone-content');

    if (photoInput) photoInput.value = '';
    if (previewWrap) previewWrap.style.display = 'none';
    if (dropzoneContent) dropzoneContent.style.display = 'block';
  },

  async submitScheduleAI() {
    const textarea = document.getElementById('ai-raw-text');
    const rawText = textarea ? textarea.value.trim() : '';
    const submitBtn = document.getElementById('btn-run-ai');
    const spinner = submitBtn?.querySelector('.btn-spinner');
    const btnIcon = submitBtn?.querySelector('.fa-robot');
    const resultBanner = document.getElementById('ai-result-banner');
    const resultTitle = document.getElementById('ai-result-title');
    const resultDesc = document.getElementById('ai-result-desc');
    const onesignalStatusText = document.getElementById('onesignal-status-text');

    if (!rawText && !this.selectedFile) {
      window.showToast?.('Silakan masukkan teks chat WhatsApp atau unggah foto jadwal terlebih dahulu!', 'warning');
      if (textarea) textarea.focus();
      return;
    }

    // Siapkan FormData
    const formData = new FormData();
    if (rawText) formData.append('rawText', rawText);
    if (this.selectedFile) formData.append('schedulePhoto', this.selectedFile);

    // State Loading
    if (submitBtn) submitBtn.disabled = true;
    if (spinner) spinner.style.display = 'inline-block';
    if (btnIcon) btnIcon.style.display = 'none';

    try {
      const authToken = window.getAuthHeaders ? window.getAuthHeaders().Authorization : null;
      const fetchHeaders = authToken ? { Authorization: authToken } : {};
      const response = await fetch('/api/ai/parse-schedule', {
        method: 'POST',
        headers: fetchHeaders,
        body: formData
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Gagal memproses dengan Gemini AI');
      }

      // ====================================================================
      // AUTO-INSERTION KE FULLCALENDAR.JS TANPA PERLU MANUAL USER
      // ====================================================================
      if (window.calendarManager) {
        window.calendarManager.reload();

        // Lompat ke tanggal event pertama hasil ekstraksi
        if (data.events && data.events.length > 0 && data.events[0].start) {
          const firstDate = data.events[0].start.split('T')[0];
          window.calendarManager.navigateToDate(firstDate);
        }
      }

      // Tampilkan banner hasil & OneSignal status
      if (resultBanner) {
        resultBanner.style.display = 'block';
        if (resultTitle) {
          resultTitle.textContent = `Sukses! ${data.events.length} Jadwal Diekstrak Otomatis`;
        }

        const eventNames = data.events.map((e) => `• ${e.type}: ${e.title} (${e.start.split('T')[0]} di ${e.room})`).join('\n');
        if (resultDesc) {
          resultDesc.textContent = eventNames;
        }

        // Tampilkan status OneSignal Push Notification
        if (onesignalStatusText) {
          if (data.oneSignal?.status === 'sent') {
            onesignalStatusText.innerHTML = '<strong class="text-success">Notifikasi Terkirim!</strong> Push notifikasi OneSignal dikirim ke smartphone pengguna.';
          } else if (data.oneSignal?.status === 'simulated') {
            onesignalStatusText.innerHTML = '<strong>Notifikasi OneSignal Disimulasikan.</strong> (Siap dikirim ke HP setelah API Key dipasang di .env)';
          } else {
            onesignalStatusText.textContent = 'Notifikasi tersimpan di kalender akademik.';
          }
        }
      }

      // Bersihkan formulir
      if (textarea) textarea.value = '';
      this.clearPhoto();

      window.showToast?.(
        `🎉 Gemini AI berhasil mengekstrak ${data.events.length} jadwal ke kalender!`,
        'success'
      );

      // Scroll halus ke arah kalender pada tampilan mobile
      if (window.innerWidth < 1024) {
        const calSection = document.querySelector('.main-calendar-section');
        if (calSection) {
          calSection.scrollIntoView({ behavior: 'smooth' });
        }
      }
    } catch (error) {
      console.error('Error saat ekstraksi AI:', error);
      window.showToast?.(`Gagal mengekstrak jadwal: ${error.message}`, 'danger');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
      if (spinner) spinner.style.display = 'none';
      if (btnIcon) btnIcon.style.display = 'inline-block';
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  window.aiScheduleManager.init();
});

