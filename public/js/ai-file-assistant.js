/**
 * ====================================================================
 * AI FILE ASSISTANT & INTERACTIVE QUIZ (ai-file-assistant.js)
 * ====================================================================
 * Fitur Komprehensif:
 * 1. Pemilihan Berkas dari Library Mahasiswa (dengan validasi & auto-unlock)
 * 2. Pembuat Soal Latihan Interaktif berbasis Konten Nyata Dokumen
 *    - Pilihan Ganda (A/B/C/D), Isian Singkat, & Esai
 *    - Feedback instan Benar/Salah + Penjelasan Kunci Jawaban
 *    - Progress bar, Tingkat Kesulitan, & Analisis Skor per Topik
 * 3. Chat Evaluasi AI Akademik
 *    - Visualisasi Grafik Penguasaan Topik (Chart.js Radar/Bar)
 *    - Rekomendasi urutan belajar konkret & estimasi alokasi waktu
 *    - Quick Action Prompt Pills untuk pertanyaan instan
 * ====================================================================
 */

window.aiFileAssistant = {
  selectedFileId: null,
  selectedFileName: '',
  selectedFileCourse: '',
  questions: [],
  currentIndex: 0,
  score: 0,
  userAnswers: [],
  topicStats: {},
  chatHistory: [],
  isLoading: false,
  topicChartInstance: null,
  currentViewMode: 'bars', // 'bars' | 'radar'
  allTopics: [],
  showAllTopics: false,
  showAllRadarTopics: false,
  radarTopicsCache: [],
  extraTopicsCache: [],
  topicFilterQuery: '',
  lastUserMessage: '',
  isRecording: false,
  recognition: null,
  activeSpeakBtn: null,
  quizHistoryItems: [],
  activeHistoryItem: null,
  isHistoryChatLoading: false,
  historyIsRecording: false,
  historyRecognition: null,

  init() {
    this.bindEvents();
    // Inisialisasi selector berkas
    setTimeout(() => this.updateFileSelector(), 800);
    setTimeout(() => this.updateFileSelector(), 2000);
  },

  updateFileSelector() {
    const sel = document.getElementById('ai-file-selector');
    if (!sel) return;

    const files = window.fileManager?.files || [];
    const currentValue = this.selectedFileId || sel.value;

    if (files.length === 0) {
      sel.innerHTML = '<option value="">-- Belum ada berkas, unggah dulu di tab Berkas --</option>';
      this.toggleButtons(false);
      return;
    }

    let optionsHtml = '<option value="">-- Pilih berkas yang sudah diunggah --</option>';
    files.forEach((f) => {
      const isSelected = f.id === currentValue ? 'selected' : '';
      optionsHtml += `<option value="${f.id}" ${isSelected}>📄 ${f.name} (${f.course || 'Mata Kuliah'})</option>`;
    });

    sel.innerHTML = optionsHtml;

    // Jika sudah ada yang terpilih, aktifkan tombol
    if (sel.value) {
      this.selectedFileId = sel.value;
      const chosen = files.find(f => f.id === sel.value);
      if (chosen) {
        this.selectedFileName = chosen.name;
        this.selectedFileCourse = chosen.course || '';
      }
      this.toggleButtons(true);
      this.updateFileInfoDisplay();
    } else {
      this.toggleButtons(false);
    }
  },

  toggleButtons(enabled) {
    const btnGen = document.getElementById('btn-ai-generate-questions');
    const btnChat = document.getElementById('btn-ai-open-chat');
    if (btnGen) btnGen.disabled = !enabled;
    if (btnChat) btnChat.disabled = !enabled;
  },

  updateFileInfoDisplay() {
    const infoEl = document.getElementById('ai-selected-file-info');
    if (!infoEl) return;
    if (this.selectedFileId && this.selectedFileName) {
      infoEl.innerHTML = `<span style="color:var(--success); font-weight:600;"><i class="fa-solid fa-circle-check"></i> Berkas Aktif:</span> <strong>${this.selectedFileName}</strong> <span style="opacity:0.75;">(${this.selectedFileCourse})</span>`;
    } else {
      infoEl.textContent = '';
    }
  },

  bindEvents() {
    // Selector berkas
    document.addEventListener('change', (e) => {
      if (e.target.id === 'ai-file-selector') {
        const val = e.target.value || null;
        this.selectedFileId = val;

        const files = window.fileManager?.files || [];
        const chosen = files.find(f => f.id === val);
        if (chosen) {
          this.selectedFileName = chosen.name;
          this.selectedFileCourse = chosen.course || '';
        } else {
          this.selectedFileName = '';
          this.selectedFileCourse = '';
        }

        this.toggleButtons(Boolean(val));
        this.updateFileInfoDisplay();

        // Update nama berkas di panel kuis & chat
        const chatFileName = document.getElementById('ai-chat-file-name');
        if (chatFileName) {
          chatFileName.textContent = this.selectedFileName ? `Berkas: ${this.selectedFileName}` : 'Berkas: -';
        }
      }
    });

    // Tombol-tombol aksi
    document.addEventListener('click', (e) => {
      // Generate Soal Latihan
      if (e.target.closest('#btn-ai-generate-questions')) {
        this.generateQuiz();
      }
      // Coba Lagi jika kuis error
      if (e.target.closest('#btn-quiz-retry')) {
        this.generateQuiz();
      }
      // Buka Chat Evaluasi AI
      if (e.target.closest('#btn-ai-open-chat') || e.target.closest('#btn-quiz-consult-ai')) {
        this.openEvaluationChat();
      }
      // Tombol Aksi Chat Dinamis (Mic / Kirim ala WhatsApp)
      if (e.target.closest('#btn-ai-send-chat')) {
        this.handleChatActionButton();
      }
      // Tutup Chat AI
      if (e.target.closest('#btn-ai-close-chat')) {
        this.closeEvaluationChat();
      }
      // Refresh Daftar Berkas
      if (e.target.closest('#btn-ai-refresh-files')) {
        window.fileManager?.fetchFiles?.().then(() => {
          this.updateFileSelector();
          window.showToast?.('Daftar berkas berhasil diperbarui!', 'info');
        });
      }
      // Keluar Kuis
      if (e.target.closest('#btn-quiz-exit')) {
        this.exitQuiz();
      }
      // Soal Selanjutnya
      if (e.target.closest('#btn-quiz-next')) {
        this.nextQuestion();
      }
      // Ulangi Kuis
      if (e.target.closest('#btn-quiz-restart')) {
        this.restartQuiz();
      }
      // Buat Soal Baru
      if (e.target.closest('#btn-quiz-generate-new')) {
        this.generateQuiz();
      }
      // Periksa Jawaban Teks / Esai
      if (e.target.closest('#btn-quiz-submit-text')) {
        this.submitTextAnswer();
      }
      // Quick Prompt Pills
      if (e.target.closest('.ai-quick-btn')) {
        const btn = e.target.closest('.ai-quick-btn');
        const promptText = btn.getAttribute('data-prompt');
        if (promptText) {
          this.sendChatMessage(promptText);
        }
      }
      // Switch view ke Bars / Daftar
      if (e.target.closest('#btn-view-bars')) {
        this.switchViewMode('bars');
      }
      // Switch view ke Radar Ringkas
      if (e.target.closest('#btn-view-radar')) {
        this.switchViewMode('radar');
      }
      // Toggle lihat semua topik (Daftar & Bar)
      if (e.target.closest('#btn-toggle-all-topics')) {
        this.showAllTopics = !this.showAllTopics;
        this.renderTopicBarsList();
      }
      // Toggle lihat semua topik detail (Radar Ringkas)
      if (e.target.closest('#btn-toggle-radar-legend')) {
        this.showAllRadarTopics = !this.showAllRadarTopics;
        this.renderRadarLegend(this.radarTopicsCache, this.extraTopicsCache);
      }
      // Latih topik spesifik
      if (e.target.closest('.btn-train-topic')) {
        const btn = e.target.closest('.btn-train-topic');
        const topic = btn.getAttribute('data-topic');
        if (topic) {
          this.startTopicQuiz(topic);
        }
      }
      // Salin isi bubble chat
      if (e.target.closest('.btn-copy-bubble')) {
        const btn = e.target.closest('.btn-copy-bubble');
        this.copyBubbleText(btn);
      }
      // Bacakan isi bubble chat (Text-to-Speech Manual)
      if (e.target.closest('.btn-speak-bubble')) {
        const btn = e.target.closest('.btn-speak-bubble');
        this.toggleSpeakBubble(btn);
      }
      // Buat ulang jawaban
      if (e.target.closest('.btn-regenerate-bubble')) {
        if (this.lastUserMessage) {
          this.sendChatMessage(this.lastUserMessage);
        }
      }
      // Hapus satu riwayat kuis (stopPropagation agar tidak membuka detail riwayat)
      if (e.target.closest('.btn-delete-quiz-history')) {
        e.stopPropagation();
        const btn = e.target.closest('.btn-delete-quiz-history');
        const historyId = btn.getAttribute('data-id');
        if (historyId) {
          this.showConfirmDialog(
            'Hapus Riwayat Latihan',
            'Apakah Anda yakin ingin menghapus riwayat sesi latihan ini?',
            () => this.deleteQuizHistoryItem(historyId)
          );
        }
        return;
      }
      // Klik kartu riwayat kuis -> buka detail & lanjutkan percakapan AI
      if (e.target.closest('.ai-quiz-history-item')) {
        const card = e.target.closest('.ai-quiz-history-item');
        const historyId = card.getAttribute('data-id');
        if (historyId) {
          this.openHistoryDetailModal(historyId);
        }
      }
      // Tutup detail riwayat
      if (e.target.closest('#btn-close-history-detail') || e.target.closest('.ai-history-detail-backdrop')) {
        this.closeHistoryDetailModal();
      }
      // Toggle pembahasan soal pada detail riwayat
      if (e.target.closest('#btn-toggle-history-answers')) {
        const list = document.getElementById('ai-history-answers-list');
        const chev = document.getElementById('ai-history-answers-chevron');
        if (list) {
          const isOpen = list.style.display !== 'none';
          list.style.display = isOpen ? 'none' : 'flex';
          if (chev) chev.className = isOpen ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-up';
        }
      }
      // Quick prompt pada detail riwayat
      if (e.target.closest('.ai-history-quick-btn')) {
        const btn = e.target.closest('.ai-history-quick-btn');
        const promptText = btn.getAttribute('data-prompt');
        if (promptText) this.sendHistoryChatMessage(promptText);
      }
      // Tombol aksi dinamis chat detail riwayat (Mic / Kirim)
      if (e.target.closest('#btn-ai-history-send')) {
        this.handleHistoryChatActionButton();
      }
      // Hapus semua riwayat kuis
      if (e.target.closest('#btn-delete-all-quiz-history')) {
        this.showConfirmDialog(
          'Hapus Semua Riwayat',
          'Semua riwayat sesi latihan Anda akan dihapus permanen. Lanjutkan?',
          () => this.deleteAllQuizHistory()
        );
      }
    });

    // Search filter topik materi & WhatsApp-style Mic/Send morphing
    document.addEventListener('input', (e) => {
      if (e.target.id === 'ai-topic-search') {
        this.topicFilterQuery = (e.target.value || '').trim().toLowerCase();
        this.renderTopicBarsList();
      }
      if (e.target.id === 'ai-chat-input') {
        this.updateChatActionButton();
      }
      if (e.target.id === 'ai-history-chat-input') {
        this.updateHistoryChatActionButton();
      }
    });

    // Listener perubahan tema (Dark/Light mode)
    const onThemeSwitch = () => {
      if (this.allTopics && (this.currentViewMode === 'radar' || this.activeView === 'radar')) {
        this.renderTopicRadarChart(this.allTopics);
      }
    };
    document.addEventListener('themeChanged', onThemeSwitch);
    document.getElementById('btn-theme-toggle')?.addEventListener('click', () => setTimeout(onThemeSwitch, 50));

    // Observasi perubahan class pada body (mode terang/gelap)
    try {
      const observer = new MutationObserver((mutations) => {
        mutations.forEach((m) => {
          if (m.attributeName === 'class') onThemeSwitch();
        });
      });
      observer.observe(document.body, { attributes: true });
    } catch (_) {}

    // Listener orientasi layar dan resize (Mobile < 640px vs Desktop Radar)
    let resizeTimer = null;
    const handleViewportChange = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (this.topicChartInstance && this.allTopics && this.allTopics.length >= 3 && this.currentViewMode === 'radar') {
          this.renderTopicRadarChart(this.allTopics);
        }
      }, 180);
    };
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', () => setTimeout(handleViewportChange, 220));

    // Enter untuk kirim chat
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && e.target.id === 'ai-chat-input') {
        e.preventDefault();
        if (this.isRecording) this.stopVoiceRecording();
        this.sendChatMessage();
      }
      if (e.key === 'Enter' && !e.shiftKey && e.target.id === 'ai-history-chat-input') {
        e.preventDefault();
        if (this.historyIsRecording) this.stopHistoryVoiceRecording();
        this.sendHistoryChatMessage();
      }
    });
    this.updateChatActionButton();
  },

  // ==================================================================
  // BAGIAN 1: PEMBUAT SOAL LATIHAN INTERAKTIF (QUIZ PLAYER)
  // ==================================================================
  async generateQuiz(targetTopic = null) {
    if (!this.selectedFileId) {
      window.showToast?.('Pilih berkas terlebih dahulu!', 'warning');
      return;
    }
    if (this.isLoading) return;

    const countSel = document.getElementById('ai-quiz-count');
    const diffSel = document.getElementById('ai-quiz-difficulty');
    const questionCount = targetTopic ? 5 : (countSel ? parseInt(countSel.value, 10) : 5);
    const difficulty = diffSel ? diffSel.value : 'campuran';

    const quizContainer = document.getElementById('ai-quiz-container');
    const loadingBox = document.getElementById('ai-quiz-loading');
    const errorBox = document.getElementById('ai-quiz-error');
    const playerBox = document.getElementById('ai-quiz-player');
    const summaryBox = document.getElementById('ai-quiz-summary');
    const btnGen = document.getElementById('btn-ai-generate-questions');

    if (quizContainer) quizContainer.style.display = 'block';
    if (loadingBox) loadingBox.style.display = 'block';
    if (errorBox) errorBox.style.display = 'none';
    if (playerBox) playerBox.style.display = 'none';
    if (summaryBox) summaryBox.style.display = 'none';

    if (btnGen) {
      btnGen.disabled = true;
      btnGen.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Menyusun Soal...';
    }

    this.isLoading = true;

    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const res = await fetch('/api/ai/generate-quiz', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          fileId: this.selectedFileId,
          questionCount,
          difficulty,
          topic: targetTopic || ''
        })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.message || data.error || `Gagal membuat soal latihan (Error ${res.status})`);
      }

      if (!Array.isArray(data.questions) || data.questions.length === 0) {
        throw new Error('AI tidak dapat menemukan materi yang cukup untuk membuat soal latihan.');
      }

      // Acak posisi opsi jawaban menggunakan algoritma Fisher-Yates dan catat distribusinya di console
      this.questions = this.shuffleAllQuestions(data.questions);
      this.currentIndex = 0;
      this.score = 0;
      this.userAnswers = [];
      this.topicStats = {};

      // Inisialisasi statistik topik
      this.questions.forEach(q => {
        const top = q.topic || 'Umum';
        if (!this.topicStats[top]) this.topicStats[top] = { correct: 0, total: 0 };
        this.topicStats[top].total += 1;
      });

      if (loadingBox) loadingBox.style.display = 'none';
      if (playerBox) playerBox.style.display = 'block';

      this.renderCurrentQuestion();
      window.showToast?.(`Berhasil membuat ${this.questions.length} butir soal latihan!`, 'success');

      // Scroll halus ke player
      playerBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      console.error('❌ [Generate Quiz Failed]:', err);
      if (loadingBox) loadingBox.style.display = 'none';
      if (errorBox) {
        errorBox.style.display = 'block';
        const msgEl = document.getElementById('ai-quiz-error-msg');
        if (msgEl) msgEl.textContent = err.message;
      }
      window.showToast?.(`Gagal: ${err.message}`, 'danger');
    } finally {
      this.isLoading = false;
      if (btnGen) {
        btnGen.disabled = false;
        btnGen.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Buat Soal Latihan';
      }
    }
  },

  // Helper Fisher-Yates Shuffle untuk mengacak posisi opsi pilihan ganda
  shuffleQuestionOptions(q) {
    if (!q || q.type !== 'multiple_choice' || !Array.isArray(q.options) || q.options.length <= 1) {
      return q;
    }

    const originalOptions = [...q.options];

    // Temukan teks kunci jawaban yang benar sebelum diacak
    let correctText = '';
    const rawAns = q.correctAnswer;
    const letterMatch = String(rawAns || '').trim().match(/^([A-D])(\.|\)|:|\s|$)/i);

    if (letterMatch) {
      const letterIdx = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
      if (letterIdx >= 0 && letterIdx < originalOptions.length) {
        correctText = originalOptions[letterIdx];
      }
    } else if (typeof rawAns === 'number' && rawAns >= 0 && rawAns < originalOptions.length) {
      correctText = originalOptions[rawAns];
    } else {
      correctText = String(rawAns || '').trim();
    }

    // Bersihkan prefix huruf "A. ", "B. ", dll dari setiap opsi jika ada
    const cleanPrefix = (str) => String(str || '').replace(/^[A-D][\.\)\:\-]\s*/i, '').trim();
    const cleanedCorrect = cleanPrefix(correctText);

    // Deteksi opsi yang harus dipin di posisi paling bawah
    const isPinnedOption = (text) => {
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

    const regular = [];
    const pinned = [];

    originalOptions.forEach(opt => {
      const cleanedOpt = cleanPrefix(opt);
      if (isPinnedOption(cleanedOpt)) {
        pinned.push(cleanedOpt);
      } else {
        regular.push(cleanedOpt);
      }
    });

    // Algoritma Fisher-Yates Shuffle murni (bukan Math.random() - 0.5)
    for (let i = regular.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = regular[i];
      regular[i] = regular[j];
      regular[j] = temp;
    }

    const finalOptions = [...regular, ...pinned];

    // Tentukan posisi index dan huruf baru (A, B, C, D) untuk jawaban yang benar
    let newIdx = finalOptions.findIndex(opt => opt.toLowerCase() === cleanedCorrect.toLowerCase());
    if (newIdx === -1) {
      newIdx = finalOptions.findIndex(opt => opt.toLowerCase().includes(cleanedCorrect.toLowerCase()) || cleanedCorrect.toLowerCase().includes(opt.toLowerCase()));
    }
    if (newIdx === -1) newIdx = 0;

    const newLetter = String.fromCharCode(65 + newIdx);
    q.options = finalOptions;
    q.correctAnswer = finalOptions[newIdx];
    q.correctAnswerLetter = newLetter;
    return q;
  },

  shuffleAllQuestions(questions) {
    if (!Array.isArray(questions)) return [];
    const shuffled = questions.map(q => this.shuffleQuestionOptions(q));
    this.logAnswerDistribution(shuffled);
    return shuffled;
  },

  logAnswerDistribution(questions) {
    const dist = { A: 0, B: 0, C: 0, D: 0, Lainnya: 0 };
    (questions || []).forEach(q => {
      if (q.type === 'multiple_choice' && Array.isArray(q.options)) {
        const idx = q.options.findIndex(opt => this.isAnswerCorrect(opt, q.correctAnswer));
        if (idx >= 0 && idx < 4) {
          const letter = String.fromCharCode(65 + idx);
          dist[letter] = (dist[letter] || 0) + 1;
        } else {
          dist['Lainnya'] = (dist['Lainnya'] || 0) + 1;
        }
      }
    });
    console.log('📊 [Distribusi Kunci Jawaban]:', dist);
  },

  renderCurrentQuestion() {
    const q = this.questions[this.currentIndex];
    if (!q) {
      this.finishQuiz();
      return;
    }

    const total = this.questions.length;
    const progressFill = document.getElementById('ai-quiz-progress-fill');
    const progressText = document.getElementById('ai-quiz-progress-text');
    const badgeDiff = document.getElementById('ai-quiz-badge-difficulty');
    const badgeTopic = document.getElementById('ai-quiz-badge-topic');
    const questionText = document.getElementById('ai-quiz-question-text');
    const optionsContainer = document.getElementById('ai-quiz-options-container');
    const textContainer = document.getElementById('ai-quiz-text-container');
    const explanationBox = document.getElementById('ai-quiz-explanation');
    const nextBtn = document.getElementById('btn-quiz-next');

    // Progress Bar
    const pct = Math.round(((this.currentIndex + 1) / total) * 100);
    if (progressFill) progressFill.style.width = `${pct}%`;
    if (progressText) progressText.textContent = `Soal ${this.currentIndex + 1} dari ${total}`;

    // Badges
    const diff = (q.difficulty || 'sedang').toLowerCase();
    if (badgeDiff) {
      badgeDiff.textContent = diff === 'mudah' ? '🌱 Mudah' : diff === 'sulit' ? '🔥 Sulit' : '⚡ Sedang';
      badgeDiff.className = `badge-difficulty badge-${diff}`;
    }
    if (badgeTopic) {
      badgeTopic.textContent = `📌 ${q.topic || 'Materi Berkas'}`;
    }

    // Question
    if (questionText) questionText.textContent = q.question;

    // Reset feedback & next button
    if (explanationBox) explanationBox.style.display = 'none';
    if (nextBtn) {
      nextBtn.style.display = 'none';
      nextBtn.innerHTML = this.currentIndex === total - 1
        ? '<i class="fa-solid fa-flag-checkered"></i> Lihat Skor Akhir'
        : 'Pertanyaan Selanjutnya <i class="fa-solid fa-arrow-right"></i>';
    }

    // Tipe Pilihan Ganda
    if (q.type === 'multiple_choice' && Array.isArray(q.options) && q.options.length > 0) {
      if (textContainer) textContainer.style.display = 'none';
      if (optionsContainer) {
        optionsContainer.style.display = 'flex';
        optionsContainer.innerHTML = q.options.map((opt, idx) => {
          const letter = String.fromCharCode(65 + idx);
          return `
            <button class="ai-quiz-opt-btn" data-option="${this.escapeHtml(opt)}" data-letter="${letter}">
              <span class="opt-letter">${letter}</span>
              <span class="opt-text">${this.escapeHtml(opt)}</span>
            </button>
          `;
        }).join('');

        // Bind klik opsi
        optionsContainer.querySelectorAll('.ai-quiz-opt-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            const chosen = btn.getAttribute('data-option');
            this.handleAnswerSelection(chosen, btn);
          });
        });
      }
    } else {
      // Tipe Isian / Esai Singkat
      if (optionsContainer) optionsContainer.style.display = 'none';
      if (textContainer) {
        textContainer.style.display = 'block';
        const txtInput = document.getElementById('ai-quiz-text-input');
        if (txtInput) {
          txtInput.value = '';
          txtInput.disabled = false;
        }
      }
    }
  },

  handleAnswerSelection(chosenAnswer, clickedBtn) {
    const q = this.questions[this.currentIndex];
    if (!q) return;

    const optionsContainer = document.getElementById('ai-quiz-options-container');
    const allBtns = optionsContainer.querySelectorAll('.ai-quiz-opt-btn');
    allBtns.forEach(b => b.disabled = true);

    const isCorrect = this.isAnswerCorrect(chosenAnswer, q.correctAnswer);
    const top = q.topic || 'Umum';

    if (isCorrect) {
      clickedBtn.classList.add('correct');
      this.score += 1;
      if (this.topicStats[top]) this.topicStats[top].correct += 1;
    } else {
      clickedBtn.classList.add('wrong');
      // Beri tanda hijau pada jawaban yang benar
      allBtns.forEach(b => {
        if (this.isAnswerCorrect(b.getAttribute('data-option'), q.correctAnswer)) {
          b.classList.add('correct');
        }
      });
    }

    this.userAnswers.push({
      questionId: q.id,
      question: q.question,
      topic: top,
      userAnswer: chosenAnswer,
      correctAnswer: q.correctAnswer,
      isCorrect,
      explanation: q.explanation
    });

    this.showExplanation(isCorrect, q.explanation, q.correctAnswer);

    const nextBtn = document.getElementById('btn-quiz-next');
    if (nextBtn) nextBtn.style.display = 'inline-flex';
  },

  submitTextAnswer() {
    const q = this.questions[this.currentIndex];
    const txtInput = document.getElementById('ai-quiz-text-input');
    const submitBtn = document.getElementById('btn-quiz-submit-text');
    if (!q || !txtInput) return;

    const userText = txtInput.value.trim();
    if (!userText) {
      window.showToast?.('Tuliskan jawaban Anda terlebih dahulu!', 'warning');
      return;
    }

    txtInput.disabled = true;
    if (submitBtn) submitBtn.style.display = 'none';

    const isCorrect = true; // Untuk esai/isian kita tampilkan pembahasan kunci jawaban
    const top = q.topic || 'Umum';
    this.score += 1;
    if (this.topicStats[top]) this.topicStats[top].correct += 1;

    this.userAnswers.push({
      questionId: q.id,
      question: q.question,
      topic: top,
      userAnswer: userText,
      correctAnswer: q.correctAnswer,
      isCorrect: true,
      explanation: q.explanation
    });

    this.showExplanation(true, q.explanation, q.correctAnswer, 'Kunci Jawaban & Pembahasan Model:');

    const nextBtn = document.getElementById('btn-quiz-next');
    if (nextBtn) nextBtn.style.display = 'inline-flex';
  },

  isAnswerCorrect(ansA, ansB) {
    if (!ansA || !ansB) return false;
    const cleanA = ansA.trim().toLowerCase();
    const cleanB = ansB.trim().toLowerCase();
    return cleanA === cleanB || cleanA.includes(cleanB) || cleanB.includes(cleanA);
  },

  showExplanation(isCorrect, explanation, correctAnswer, customTitle = null) {
    const box = document.getElementById('ai-quiz-explanation');
    const icon = document.getElementById('ai-quiz-feedback-icon');
    const title = document.getElementById('ai-quiz-feedback-title');
    const text = document.getElementById('ai-quiz-feedback-text');
    if (!box) return;

    box.style.display = 'block';

    if (isCorrect) {
      box.style.background = 'rgba(16, 185, 129, 0.12)';
      box.style.border = '1px solid rgba(16, 185, 129, 0.35)';
      if (icon) {
        icon.className = 'fa-solid fa-circle-check';
        icon.style.color = '#10b981';
      }
      if (title) {
        title.textContent = customTitle || '✅ Jawaban Anda Tepat!';
        title.style.color = '#10b981';
      }
    } else {
      box.style.background = 'rgba(239, 68, 68, 0.12)';
      box.style.border = '1px solid rgba(239, 68, 68, 0.35)';
      if (icon) {
        icon.className = 'fa-solid fa-circle-xmark';
        icon.style.color = '#f87171';
      }
      if (title) {
        const q = this.questions[this.currentIndex];
        const letter = q?.correctAnswerLetter ? `[${q.correctAnswerLetter}] ` : '';
        title.textContent = `❌ Jawaban Kurang Tepat (Kunci: ${letter}${correctAnswer})`;
        title.style.color = '#f87171';
      }
    }

    if (text) {
      text.innerHTML = this.formatAIText(explanation || 'Penjelasan tidak tersedia.');
    }
  },

  nextQuestion() {
    this.currentIndex += 1;
    if (this.currentIndex < this.questions.length) {
      this.renderCurrentQuestion();
    } else {
      this.finishQuiz();
    }
  },

  async finishQuiz() {
    const playerBox = document.getElementById('ai-quiz-player');
    const summaryBox = document.getElementById('ai-quiz-summary');
    if (playerBox) playerBox.style.display = 'none';
    if (summaryBox) summaryBox.style.display = 'block';

    const total = this.questions.length;
    const correctCount = this.score;
    const finalScore = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    const scoreVal = document.getElementById('ai-quiz-score-val');
    const headingEl = document.getElementById('ai-quiz-summary-heading');
    const descEl = document.getElementById('ai-quiz-summary-desc');
    const topicMount = document.getElementById('ai-quiz-topic-breakdown');

    if (scoreVal) scoreVal.textContent = finalScore;

    if (headingEl) {
      if (finalScore >= 80) {
        headingEl.textContent = '🎉 Luar Biasa! Pemahaman Sangat Baik';
        headingEl.style.color = '#10b981';
      } else if (finalScore >= 60) {
        headingEl.textContent = '👍 Bagus! Pemahaman Cukup Baik';
        headingEl.style.color = '#f59e0b';
      } else {
        headingEl.textContent = '📚 Perlu Penguatan Pemahaman Materi';
        headingEl.style.color = '#ef4444';
      }
    }

    if (descEl) {
      descEl.textContent = `Anda berhasil menjawab ${correctCount} dari ${total} pertanyaan dengan tepat (${finalScore}%).`;
    }

    // Render Breakdown Topik
    if (topicMount) {
      topicMount.innerHTML = Object.keys(this.topicStats).map(topik => {
        const { correct, total: topTotal } = this.topicStats[topik];
        const topPct = topTotal > 0 ? Math.round((correct / topTotal) * 100) : 0;
        const color = topPct >= 75 ? '#10b981' : topPct >= 50 ? '#f59e0b' : '#ef4444';
        return `
          <div style="font-size:0.8rem;">
            <div style="display:flex; justify-content:space-between; margin-bottom:0.25rem;">
              <span><strong>${this.escapeHtml(topik)}</strong></span>
              <span style="font-weight:700; color:${color};">${correct}/${topTotal} (${topPct}%)</span>
            </div>
            <div class="ai-quiz-bar-track" style="width:100%; height:6px; border-radius:999px; overflow:hidden;">
              <div style="width:${topPct}%; height:100%; background:${color}; border-radius:999px;"></div>
            </div>
          </div>
        `;
      }).join('');
    }

    // Simpan hasil sesi kuis ke backend
    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      await fetch('/api/ai/quiz-history', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          fileId: this.selectedFileId,
          fileName: this.selectedFileName,
          course: this.selectedFileCourse,
          score: finalScore,
          totalQuestions: total,
          correctCount,
          wrongCount: total - correctCount,
          topicStats: this.topicStats,
          answers: this.userAnswers
        })
      });
      console.log('✅ [Quiz History Saved]: Hasil sesi kuis tersimpan di database.');
      this.fetchQuizHistory();
    } catch (e) {
      console.warn('⚠️ Gagal menyimpan riwayat kuis:', e);
    }

    summaryBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  restartQuiz() {
    this.currentIndex = 0;
    this.score = 0;
    this.userAnswers = [];
    Object.keys(this.topicStats).forEach(t => this.topicStats[t].correct = 0);

    // Acak ulang urutan opsi saat kuis diulang agar tidak monoton
    this.questions = this.shuffleAllQuestions(this.questions);

    const summaryBox = document.getElementById('ai-quiz-summary');
    const playerBox = document.getElementById('ai-quiz-player');
    if (summaryBox) summaryBox.style.display = 'none';
    if (playerBox) playerBox.style.display = 'block';

    this.renderCurrentQuestion();
  },

  exitQuiz() {
    const quizContainer = document.getElementById('ai-quiz-container');
    if (quizContainer) quizContainer.style.display = 'none';
  },

  // ==================================================================
  // BAGIAN 2: EVALUASI AI AKADEMIK & VISUALISASI TOPIK SKALABEL
  // ==================================================================
  async openEvaluationChat() {
    if (!this.selectedFileId) {
      window.showToast?.('Pilih berkas terlebih dahulu!', 'warning');
      return;
    }

    const panel = document.getElementById('ai-chat-panel');
    const nameEl = document.getElementById('ai-chat-file-name');
    if (!panel) return;

    if (nameEl) {
      nameEl.textContent = `Berkas: ${this.selectedFileName} (${this.selectedFileCourse})`;
    }

    panel.style.display = 'block';
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Panggil evaluasi awal dari AI & muat daftar riwayat latihan (maks 35)
    await Promise.all([
      this.fetchEvaluationAndRenderChart(),
      this.fetchQuizHistory()
    ]);
  },

  closeEvaluationChat() {
    const panel = document.getElementById('ai-chat-panel');
    if (panel) panel.style.display = 'none';
  },

  async fetchEvaluationAndRenderChart() {
    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const res = await fetch('/api/ai/evaluate-chat', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          fileId: this.selectedFileId,
          message: 'Berikan evaluasi menyeluruh terhadap hasil latihan saya dan urutan belajar yang disarankan.',
          history: []
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || data.error || 'Gagal mengambil evaluasi');
      }

      // Render Dashboard Statistik & Peta Topik Skalabel
      this.renderTopicAnalytics(data.stats);

      // Render Bubble Pesan Pertama dari AI
      const messagesContainer = document.getElementById('ai-chat-messages');
      if (messagesContainer) {
        messagesContainer.innerHTML = '';
        this.appendBubble('ai', data.reply);
      }
    } catch (err) {
      console.error('❌ [Fetch Evaluation Error]:', err);
      this.appendBubble('ai', `⚠️ Gagal memuat data evaluasi otomatis: ${err.message}. Anda tetap dapat mengajukan pertanyaan manual di bawah.`);
    }
  },

  switchViewMode(mode) {
    this.currentViewMode = mode;
    const btnBars = document.getElementById('btn-view-bars');
    const btnRadar = document.getElementById('btn-view-radar');
    const viewBars = document.getElementById('ai-topic-bars-view');
    const viewRadar = document.getElementById('ai-topic-radar-view');

    if (mode === 'bars') {
      if (btnBars) btnBars.classList.add('active');
      if (btnRadar) btnRadar.classList.remove('active');
      if (viewBars) viewBars.style.display = 'block';
      if (viewRadar) viewRadar.style.display = 'none';
      this.renderTopicBarsList();
    } else {
      if (btnRadar) btnRadar.classList.add('active');
      if (btnBars) btnBars.classList.remove('active');
      if (viewBars) viewBars.style.display = 'none';
      if (viewRadar) viewRadar.style.display = 'block';
      this.renderTopicRadarChart(this.allTopics);
    }
  },

  renderTopicAnalytics(stats) {
    const avgScoreEl = document.getElementById('ai-stat-avg-score');
    const totalSessionsEl = document.getElementById('ai-stat-total-sessions');
    const strongCountEl = document.getElementById('ai-stat-strong-count');
    const weakCountEl = document.getElementById('ai-stat-weak-count');
    const emptyEl = document.getElementById('ai-analytics-empty');
    const barsView = document.getElementById('ai-topic-bars-view');
    const radarView = document.getElementById('ai-topic-radar-view');

    const totalSessions = stats?.totalSessions || 0;
    const avgScore = stats?.averageScore !== null && Number.isFinite(stats?.averageScore) ? stats.averageScore : null;
    const topics = Array.isArray(stats?.topics) ? stats.topics : [];
    this.allTopics = topics;

    const strongTopics = topics.filter(t => (t.percentage || 0) >= 70);
    const weakTopics = topics.filter(t => (t.percentage || 0) < 70);

    if (avgScoreEl) avgScoreEl.textContent = avgScore !== null ? `${avgScore}%` : '-';
    if (totalSessionsEl) totalSessionsEl.textContent = totalSessions;
    if (strongCountEl) strongCountEl.textContent = strongTopics.length;
    if (weakCountEl) weakCountEl.textContent = weakTopics.length;

    if (totalSessions === 0 && topics.length === 0) {
      if (emptyEl) emptyEl.style.display = 'block';
      if (barsView) barsView.style.display = 'none';
      if (radarView) radarView.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (this.currentViewMode === 'bars') {
      if (barsView) barsView.style.display = 'block';
      if (radarView) radarView.style.display = 'none';
      this.renderTopicBarsList();
    } else {
      if (barsView) barsView.style.display = 'none';
      if (radarView) radarView.style.display = 'block';
      this.renderTopicRadarChart(topics);
    }
  },

  renderTopicBarsList() {
    const listContainer = document.getElementById('ai-topic-list-items');
    const searchWrap = document.getElementById('ai-topic-search-wrap');
    const expandWrap = document.getElementById('ai-topic-expand-wrap');
    const hiddenCountEl = document.getElementById('ai-topic-hidden-count');
    if (!listContainer) return;

    let topics = [...this.allTopics];

    // Search filter live
    if (this.topicFilterQuery) {
      topics = topics.filter(t => (t.topic || '').toLowerCase().includes(this.topicFilterQuery));
    }

    // Toggle search bar jika total topik > 6
    if (searchWrap) {
      searchWrap.style.display = this.allTopics.length > 6 ? 'block' : 'none';
    }

    if (topics.length === 0) {
      listContainer.innerHTML = `
        <div style="text-align:center; padding:1.25rem 0.5rem; color:var(--text-muted); font-size:0.8rem;">
          <i class="fa-solid fa-filter-circle-xmark" style="font-size:1.5rem; display:block; margin-bottom:0.4rem; opacity:0.5;"></i>
          Tidak ada topik yang cocok dengan "${this.escapeHtml(this.topicFilterQuery)}"
        </div>`;
      if (expandWrap) expandWrap.style.display = 'none';
      return;
    }

    const totalTopics = topics.length;
    const limit = 6;
    let displayedTopics = topics;

    if (!this.showAllTopics && totalTopics > limit && !this.topicFilterQuery) {
      displayedTopics = topics.slice(0, limit);
      if (expandWrap) {
        expandWrap.style.display = 'block';
        expandWrap.innerHTML = `
          <button id="btn-toggle-all-topics" class="btn btn-sm btn-ghost" style="font-size:0.75rem; color:var(--primary); font-weight:600;">
            <i class="fa-solid fa-chevron-down"></i> Lebih Banyak (${totalTopics - limit} lagi)
          </button>`;
      }
    } else {
      if (expandWrap) {
        if (totalTopics > limit && !this.topicFilterQuery) {
          expandWrap.style.display = 'block';
          expandWrap.innerHTML = `
            <button id="btn-toggle-all-topics" class="btn btn-sm btn-ghost" style="font-size:0.75rem; color:var(--primary); font-weight:600;">
              <i class="fa-solid fa-chevron-up"></i> Ciutkan Daftar Topik
            </button>`;
        } else {
          expandWrap.style.display = 'none';
        }
      }
    }

    listContainer.innerHTML = displayedTopics.map(t => {
      const pct = Number.isFinite(t.percentage) ? t.percentage : 0;
      const color = pct >= 75 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444';
      const badgeCls = pct >= 75 ? 'badge-strong' : pct >= 50 ? 'badge-medium' : 'badge-weak';
      const badgeText = pct >= 75 ? '🌱 Kuat' : pct >= 50 ? '⚡ Cukup' : '🔥 Perlu Latihan';
      const cleanTopic = this.escapeHtml(t.topic || 'Topik');

      return `
        <div class="ai-topic-item">
          <div class="ai-topic-header">
            <div class="ai-topic-title-wrap">
              <span class="ai-topic-badge ${badgeCls}">${badgeText}</span>
              <span class="ai-topic-name" title="${cleanTopic}">${cleanTopic}</span>
            </div>
            <div class="ai-topic-actions">
              <span class="ai-topic-score" style="color:${color};">
                ${t.correct}/${t.total} (${pct}%)
              </span>
              <button class="btn-train-topic" data-topic="${cleanTopic}" title="Buat latihan soal khusus topik ini">
                <i class="fa-solid fa-bullseye"></i> Latih Topik Ini
              </button>
            </div>
          </div>
          <div class="ai-topic-bar-bg">
            <div class="ai-topic-bar-fill" style="width:${pct}%; background:${color};"></div>
          </div>
        </div>
      `;
    }).join('');
  },

  getRadarThemeTokens() {
    const isLight = document.body.classList.contains('light-theme');
    const style = getComputedStyle(document.body);

    const textMain = style.getPropertyValue('--text-main').trim() || (isLight ? '#0f172a' : '#ffffff');
    const textMuted = style.getPropertyValue('--text-muted').trim() || (isLight ? '#475569' : '#cbd5e1');

    return {
      isLight,
      // WCAG AA Compliant Text Colors:
      // Mode Terang: #0f172a di atas putih = 18.7:1 (melebihi standar AAA 7:1)
      // Mode Gelap: #ffffff di atas gelap = 17.5:1 (melebihi standar AAA 7:1)
      labelColor: isLight ? '#0f172a' : '#ffffff',
      tickColor: isLight ? '#334155' : '#e2e8f0',
      tickBackdrop: isLight ? 'rgba(255, 255, 255, 0.9)' : 'rgba(15, 23, 42, 0.9)',
      gridColor: isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.16)',
      angleLinesColor: isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.16)',
      areaFill: isLight ? 'rgba(59, 130, 246, 0.26)' : 'rgba(99, 102, 241, 0.35)',
      areaBorder: isLight ? '#2563eb' : '#818cf8',
      pointBg: isLight ? '#2563eb' : '#a855f7',
      pointBorder: isLight ? '#ffffff' : '#0f172a',
      pointHoverBorder: isLight ? '#2563eb' : '#38bdf8',
      tooltipBg: isLight ? 'rgba(15, 23, 42, 0.95)' : 'rgba(30, 41, 59, 0.96)',
      tooltipTitle: '#ffffff',
      tooltipBody: isLight ? '#93c5fd' : '#c7d2fe'
    };
  },

  formatRadarLabel(name) {
    if (!name) return 'Umum';
    const clean = String(name).trim();
    if (clean.length <= 15) return clean;
    // Potong rapi menjadi 2 baris (array of strings didukung native oleh Chart.js)
    const words = clean.split(' ');
    if (words.length > 1) {
      const mid = Math.ceil(words.length / 2);
      const line1 = words.slice(0, mid).join(' ');
      const line2 = words.slice(mid).join(' ');
      return [
        line1.length > 18 ? line1.slice(0, 16) + '…' : line1,
        line2.length > 18 ? line2.slice(0, 16) + '…' : line2
      ];
    }
    return clean.slice(0, 16) + '…';
  },

  renderTopicRadarChart(topics) {
    const canvas = document.getElementById('ai-topic-chart');
    if (!canvas || typeof Chart === 'undefined') return;

    if (this.topicChartInstance) {
      this.topicChartInstance.destroy();
      this.topicChartInstance = null;
    }

    const validTopics = Array.isArray(topics) ? topics.filter(t => t && (t.topic || t.name)) : [];
    const fallbackBox = document.getElementById('ai-topic-radar-fallback');
    const canvasWrap = document.getElementById('ai-topic-radar-canvas-wrap');
    const noteEl = document.getElementById('ai-radar-info-note');
    const legendContainer = document.getElementById('ai-topic-radar-legend');

    // Persyaratan Masalah 1: Jika topik kurang dari 3, tampilkan fallback yang tetap rapi
    if (validTopics.length < 3) {
      if (fallbackBox) {
        fallbackBox.style.display = 'block';
        const countEl = document.getElementById('ai-radar-fallback-count');
        if (countEl) countEl.textContent = validTopics.length;
        const barsMount = document.getElementById('ai-radar-fallback-bars');
        if (barsMount) {
          if (validTopics.length === 0) {
            barsMount.innerHTML = `<p style="font-size:0.8rem; color:var(--text-muted); text-align:center;">Belum ada topik yang dievaluasi.</p>`;
          } else {
            barsMount.innerHTML = validTopics.map(t => {
              const name = t.topic || t.name || 'Umum';
              const pct = Number.isFinite(t.percentage) ? t.percentage : 0;
              const color = pct >= 70 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444';
              return `
                <div style="margin-bottom:0.65rem;">
                  <div style="display:flex; justify-content:space-between; font-size:0.8rem; margin-bottom:0.25rem;">
                    <span style="font-weight:600; color:var(--text-main);">${this.escapeHtml(name)}</span>
                    <span style="font-weight:700; color:${color};">${pct}%</span>
                  </div>
                  <div style="height:6px; background:var(--border-color); border-radius:999px; overflow:hidden;">
                    <div style="width:${pct}%; height:100%; background:${color}; border-radius:999px;"></div>
                  </div>
                </div>
              `;
            }).join('');
          }
        }
      }
      if (canvasWrap) canvasWrap.style.display = 'none';
      if (noteEl) noteEl.style.display = 'none';
      if (legendContainer) legendContainer.style.display = 'none';
      return;
    }

    // Jika >= 3 topik, tampilkan canvas radar dan legenda
    if (fallbackBox) fallbackBox.style.display = 'none';
    if (canvasWrap) canvasWrap.style.display = 'flex';
    if (noteEl) noteEl.style.display = 'block';

    const tokens = this.getRadarThemeTokens();
    const isMobile = window.innerWidth < 640;

    // Batasi radar maksimal 8 topik jika jumlah topik > 8 (prioritaskan topik terlemah/terpenting)
    let radarTopics = validTopics;
    let extraTopics = [];

    if (validTopics.length > 8) {
      const sortedByWeakest = [...validTopics].sort((a, b) => {
        const pctA = Number.isFinite(a.percentage) ? a.percentage : 0;
        const pctB = Number.isFinite(b.percentage) ? b.percentage : 0;
        return pctA - pctB;
      });
      radarTopics = sortedByWeakest.slice(0, 8);
      extraTopics = sortedByWeakest.slice(8);
    }

    // Label sumbu radar:
    // Pada mobile (< 640px): gunakan nomor singkat ("1", "2", "3", ...) agar tidak saling menimpa
    // Pada desktop (>= 640px): gunakan nama topik yang dipotong rapi (max ~18 char)
    const labels = isMobile
      ? radarTopics.map((_, idx) => String(idx + 1))
      : radarTopics.map(t => this.formatRadarLabel(t.topic || t.name));

    const values = radarTopics.map(t => Number.isFinite(t.percentage) ? t.percentage : 0);

    const ctx = canvas.getContext('2d');
    this.topicChartInstance = new Chart(ctx, {
      type: 'radar',
      data: {
        labels,
        datasets: [{
          label: 'Tingkat Penguasaan (%)',
          data: values,
          tension: 0.15, // Sudut poligon halus dan rounded
          backgroundColor: tokens.areaFill,
          borderColor: tokens.areaBorder,
          borderWidth: 2.2,
          pointBackgroundColor: tokens.pointBg,
          pointBorderColor: tokens.pointBorder,
          pointBorderWidth: 1.8,
          pointHoverBackgroundColor: '#ffffff',
          pointHoverBorderColor: tokens.pointHoverBorder,
          pointHoverBorderWidth: 2.2,
          pointRadius: isMobile ? 3.5 : 5,
          pointHoverRadius: isMobile ? 6 : 8
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: {
          duration: 550,
          easing: 'easeOutQuart'
        },
        layout: {
          padding: isMobile ? {
            top: 10,
            right: 14,
            bottom: 10,
            left: 14
          } : {
            top: 18,
            right: 28,
            bottom: 18,
            left: 28
          }
        },
        scales: {
          r: {
            beginAtZero: true,
            min: 0,
            max: 100,
            ticks: {
              stepSize: 25,
              display: true,
              color: tokens.tickColor,
              backdropColor: tokens.tickBackdrop,
              backdropPadding: 2,
              borderRadius: 3,
              z: 3,
              showLabelBackdrop: true,
              font: { size: 9, weight: '700' },
              callback: (value) => value + '%'
            },
            grid: {
              circular: false, // Poligon konsentris
              color: tokens.gridColor,
              lineWidth: 0.9
            },
            angleLines: {
              display: true,
              color: tokens.angleLinesColor,
              lineWidth: 0.9
            },
            pointLabels: {
              display: true,
              color: tokens.labelColor,
              font: {
                size: isMobile ? 12 : 11,
                weight: isMobile ? '800' : '700',
                family: "'Outfit', 'Inter', -apple-system, sans-serif"
              },
              padding: isMobile ? 6 : 12
            }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: tokens.tooltipBg,
            titleColor: tokens.tooltipTitle,
            bodyColor: tokens.tooltipBody,
            titleFont: { size: 12, weight: '700' },
            bodyFont: { size: 11, weight: '600' },
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              title: (items) => {
                const idx = items[0]?.dataIndex;
                const t = radarTopics[idx];
                const topicName = t?.topic || t?.name || 'Topik ' + (idx + 1);
                return isMobile ? `[#${idx + 1}] ${topicName}` : topicName;
              },
              label: (item) => {
                const val = item.raw;
                const status = val >= 70 ? '🌱 Kuat' : val >= 50 ? '⚡ Cukup' : '🔥 Perlu Penguatan';
                return ` Penguasaan: ${val}% (${status})`;
              }
            }
          }
        }
      }
    });

    // Update Catatan Informasi di Bawah Radar
    const noteTextEl = document.getElementById('ai-radar-note-text');
    if (noteTextEl) {
      if (validTopics.length > 8) {
        noteTextEl.innerHTML = `Menampilkan <strong>8 topik prioritas penguatan</strong> pada radar (skor terendah). Lihat legenda di bawah untuk seluruh <strong>${validTopics.length} topik</strong>.`;
      } else if (isMobile) {
        noteTextEl.innerHTML = `Angka <strong>1–${radarTopics.length}</strong> pada sudut radar mewakili nomor topik pada legenda di bawah. Sentuh titik radar untuk detail.`;
      } else {
        noteTextEl.textContent = 'Label topik dirancang dinamis dengan skala penguasaan 0–100%. Arahkan kursor atau sentuh titik radar untuk detail.';
      }
    }

    // Render Legenda HTML Responsif (Daftar Nomor & Nama Topik Lengkap dengan Collapse/Expand)
    this.radarTopicsCache = radarTopics;
    this.extraTopicsCache = extraTopics;
    this.renderRadarLegend(radarTopics, extraTopics);
  },

  renderRadarLegend(radarTopics = [], extraTopics = []) {
    const legendContainer = document.getElementById('ai-topic-radar-legend');
    if (!legendContainer) return;

    const allLegendItems = [
      ...(radarTopics || []).map((t, idx) => ({ ...t, radarNum: idx + 1, isPlotted: true })),
      ...(extraTopics || []).map((t, idx) => ({ ...t, radarNum: (radarTopics?.length || 0) + idx + 1, isPlotted: false }))
    ];

    if (allLegendItems.length === 0) {
      legendContainer.style.display = 'none';
      return;
    }

    legendContainer.style.display = 'block';
    const limit = 6;
    const total = allLegendItems.length;
    const displayedItems = (!this.showAllRadarTopics && total > limit)
      ? allLegendItems.slice(0, limit)
      : allLegendItems;

    const toggleBtnHtml = total > limit
      ? `<div class="ai-radar-legend-expand-wrap">
          <button id="btn-toggle-radar-legend" class="btn btn-sm btn-ghost" style="font-size:0.75rem; color:var(--primary); font-weight:600;">
            ${this.showAllRadarTopics
              ? '<i class="fa-solid fa-chevron-up"></i> Ciutkan Topik Detail'
              : `<i class="fa-solid fa-chevron-down"></i> Lebih Banyak (${total - limit} lagi)`}
          </button>
        </div>`
      : '';

    legendContainer.innerHTML = `
      <div class="ai-radar-legend-header">
        <span class="ai-radar-legend-title">
          <i class="fa-solid fa-list-check text-primary"></i> Detail Penguasaan per Topik
        </span>
        <span class="ai-radar-legend-badge-info">${total} Topik Total</span>
      </div>
      <div class="ai-radar-legend-list">
        ${displayedItems.map(item => {
          const name = item.topic || item.name || 'Umum';
          const pct = Number.isFinite(item.percentage) ? item.percentage : 0;
          const statusClass = pct >= 70 ? 'kuat' : pct >= 50 ? 'cukup' : 'lemah';
          const statusIcon = pct >= 70 ? 'fa-circle-check' : pct >= 50 ? 'fa-bolt' : 'fa-fire';
          const statusText = pct >= 70 ? 'Kuat' : pct >= 50 ? 'Cukup' : 'Perlu Penguatan';
          const numClass = item.isPlotted ? 'ai-radar-legend-num' : 'ai-radar-legend-num radar-extra';
          const numTitle = item.isPlotted ? `Plot radar nomor #${item.radarNum}` : `Topik nomor #${item.radarNum}`;

          return `
            <div class="ai-radar-legend-row" title="${this.escapeHtml(name)}">
              <div class="ai-radar-legend-left">
                <span class="${numClass}" title="${numTitle}">${item.radarNum}</span>
                <span class="ai-radar-legend-name">${this.escapeHtml(name)}</span>
              </div>
              <div class="ai-radar-legend-right">
                <span class="ai-radar-legend-pct ${statusClass}" title="${statusText}">
                  <i class="fa-solid ${statusIcon}"></i> ${pct}%
                </span>
                <button class="ai-radar-legend-btn" data-topic="${this.escapeHtml(name)}" title="Latih topik ini">
                  <i class="fa-solid fa-play"></i> Latih
                </button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
      ${toggleBtnHtml}
    `;

    // Bind tombol Latih pada setiap baris legenda
    legendContainer.querySelectorAll('.ai-radar-legend-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const topic = btn.getAttribute('data-topic');
        if (topic) this.startTopicQuiz(topic);
      });
    });
  },

  startTopicQuiz(topicName) {
    if (!topicName) return;
    window.showToast?.(`🎯 Menyiapkan 5 butir soal latihan khusus topik: "${topicName}"...`, 'info');

    const quizContainer = document.getElementById('ai-quiz-container');
    if (quizContainer) {
      quizContainer.style.display = 'block';
      quizContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    this.generateQuiz(topicName);
  },

  async sendChatMessage(customPrompt = null) {
    const input = document.getElementById('ai-chat-input');
    const sendBtn = document.getElementById('btn-ai-send-chat');
    const message = customPrompt || (input ? input.value.trim() : '');

    if (!message || this.isLoading) return;
    if (!this.selectedFileId) {
      window.showToast?.('Pilih berkas terlebih dahulu!', 'warning');
      return;
    }

    if (!customPrompt && input) {
      input.value = '';
      this.updateChatActionButton();
    }
    this.lastUserMessage = message;
    this.isLoading = true;
    if (sendBtn) sendBtn.disabled = true;

    this.appendBubble('user', message);
    this.chatHistory.push({ role: 'user', content: message });

    const loadingId = this.showLoadingBubble();

    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const res = await fetch('/api/ai/evaluate-chat', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          fileId: this.selectedFileId,
          message,
          history: this.chatHistory.slice(-6)
        })
      });

      const data = await res.json();
      this.removeLoadingBubble(loadingId);

      if (data.success) {
        this.appendBubble('ai', data.reply);
        this.chatHistory.push({ role: 'ai', content: data.reply });

        // Update dashboard grafik & progress jika ada update statistik
        if (data.stats) {
          this.renderTopicAnalytics(data.stats);
        }
      } else {
        throw new Error(data.message || data.error || 'Gagal memproses balasan AI');
      }
    } catch (err) {
      this.removeLoadingBubble(loadingId);
      this.appendBubble('ai', `❌ Gagal menghubungi AI: ${err.message}`);
    } finally {
      this.isLoading = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  },

  appendBubble(role, content) {
    const container = document.getElementById('ai-chat-messages');
    if (!container) return;

    const isUser = role === 'user';
    const div = document.createElement('div');
    div.className = `ai-chat-bubble ${isUser ? 'user' : 'ai'}`;

    const formattedContent = isUser
      ? `<p style="margin:0;">${this.escapeHtml(content)}</p>`
      : this.renderMarkdown(content);

    if (isUser) {
      div.innerHTML = `
        <div class="bubble-content" data-raw="${this.escapeHtml(content)}">
          ${formattedContent}
        </div>
        <div class="bubble-avatar user"><i class="fa-solid fa-user"></i></div>
      `;
    } else {
      div.innerHTML = `
        <div class="ai-bubble-header">
          <div class="ai-bubble-identity">
            <div class="bubble-avatar"><i class="fa-solid fa-robot"></i></div>
            <span class="ai-bubble-sender">Acadix AI</span>
          </div>
          <div class="ai-bubble-header-actions">
            <button class="btn-bubble-action btn-speak-bubble" title="Bacakan Jawaban (Suara)">
              <i class="fa-solid fa-volume-high"></i> <span>Dengarkan</span>
            </button>
          </div>
        </div>
        <div class="bubble-content" data-raw="${this.escapeHtml(content)}">
          ${formattedContent}
          <div class="ai-bubble-toolbar">
            <button class="btn-bubble-action btn-copy-bubble" title="Salin Jawaban ke Clipboard">
              <i class="fa-solid fa-copy"></i> <span>Salin</span>
            </button>
            <button class="btn-bubble-action btn-regenerate-bubble" title="Buat Ulang Jawaban">
              <i class="fa-solid fa-rotate-right"></i> <span>Buat Ulang</span>
            </button>
          </div>
        </div>
      `;
    }

    // Cek posisi scroll: jika user sedang membaca di atas, jangan paksa scroll
    const isNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;
    container.appendChild(div);

    if (isNearBottom || isUser) {
      container.scrollTop = container.scrollHeight;
    }
  },

  copyBubbleText(btn) {
    if (!btn) return;
    const bubble = btn.closest('.ai-chat-bubble');
    const bubbleContent = btn.closest('.bubble-content') || (bubble ? bubble.querySelector('.bubble-content') : null);
    const rawText = bubbleContent ? (bubbleContent.getAttribute('data-raw') || bubbleContent.innerText) : '';
    if (!rawText) return;

    navigator.clipboard.writeText(rawText).then(() => {
      const span = btn.querySelector('span');
      const icon = btn.querySelector('i');
      if (span) span.textContent = 'Tersalin!';
      if (icon) icon.className = 'fa-solid fa-check text-success';
      window.showToast?.('Jawaban berhasil disalin ke clipboard!', 'success');
      setTimeout(() => {
        if (span) span.textContent = 'Salin';
        if (icon) icon.className = 'fa-solid fa-copy';
      }, 2000);
    }).catch(() => {
      window.showToast?.('Gagal menyalin jawaban.', 'warning');
    });
  },

  showLoadingBubble() {
    const container = document.getElementById('ai-chat-messages');
    if (!container) return null;
    const id = 'loading-' + Date.now();
    const div = document.createElement('div');
    div.id = id;
    div.className = 'ai-chat-bubble ai loading';
    div.innerHTML = `
      <div class="ai-bubble-header">
        <div class="ai-bubble-identity">
          <div class="bubble-avatar"><i class="fa-solid fa-robot"></i></div>
          <span class="ai-bubble-sender">Acadix AI sedang mengetik...</span>
        </div>
      </div>
      <div class="bubble-content">
        <span class="typing-dots"><span></span><span></span><span></span></span>
      </div>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
    return id;
  },

  removeLoadingBubble(id) {
    if (id) document.getElementById(id)?.remove();
  },

  renderMarkdown(content) {
    if (!content) return '';

    // Sanitasi defensif: cegah undefined% atau NaN%
    let clean = String(content)
      .replace(/\(Penguasaan:\s*(undefined|NaN)%\)/gi, '(Penguasaan: 0%)')
      .replace(/\s*(undefined|NaN)%\s*/g, ' 0% ');

    let html = '';
    try {
      if (typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined') {
        marked.setOptions({ gfm: true, breaks: true });
        html = DOMPurify.sanitize(marked.parse(clean));
      } else if (typeof marked !== 'undefined') {
        html = marked.parse(clean);
      } else {
        html = this.fallbackMarkdown(clean);
      }
    } catch (e) {
      console.warn('⚠️ Markdown parse error, using fallback:', e);
      html = this.fallbackMarkdown(clean);
    }

    // Ubah blok section khusus menjadi kartu bergaya visual modern (seimbang tanpa </div> yatim)
    let hasOpenCard = false;
    html = html.replace(/<h3>(.*?)<\/h3>/gi, (fullMatch, title) => {
      let cardClass = '';
      let color = '';
      if (/(Ringkasan Performa|Ringkasan)/i.test(title)) {
        cardClass = 'sec-perf'; color = 'var(--primary)';
      } else if (/(Sudah Dikuasai|Topik Kuat)/i.test(title)) {
        cardClass = 'sec-strong'; color = '#10b981';
      } else if (/(Perlu Diperdalam|Topik Lemah|Perlu Penguatan)/i.test(title)) {
        cardClass = 'sec-weak'; color = '#f59e0b';
      } else if (/(Rekomendasi|Urutan Belajar|Rencana Belajar)/i.test(title)) {
        cardClass = 'sec-roadmap'; color = '#8b5cf6';
      } else if (/(Tips Praktis|Tips)/i.test(title)) {
        cardClass = 'sec-tip'; color = '#06b6d4';
      }

      if (!cardClass) {
        return fullMatch;
      }

      const prefix = hasOpenCard ? '</div>' : '';
      hasOpenCard = true;
      return `${prefix}<div class="ai-sec-card ${cardClass}"><h4 style="margin:0 0 0.4rem 0; color:${color}; font-size:0.9rem;">${title}</h4>`;
    });

    if (hasOpenCard) {
      html += '</div>';
    }

    return html;
  },

  fallbackMarkdown(text) {
    if (!text) return '';
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>')
      .replace(/^###\s+(.+)$/gm, '<h3>$1</h3>')
      .replace(/^##\s+(.+)$/gm, '<h3>$1</h3>')
      .replace(/^#\s+(.+)$/gm, '<h3>$1</h3>')
      .replace(/^-\s+(.+)$/gm, '<li>$1</li>')
      .replace(/^\*\s+(.+)$/gm, '<li>$1</li>')
      .replace(/^\d+\.\s+(.+)$/gm, '<li>$1</li>')
      .replace(/\n\n/g, '</p><p>')
      .replace(/\n/g, '<br>')
      .replace(/^(.+)$/, '<p>$1</p>');
  },

  formatAIText(text) {
    return this.renderMarkdown(text);
  },

  // ==================================================================
  // BAGIAN 3: VOICE AI MANUAL (WHATSAPP-STYLE MIC/SEND & TTS SPEAKER)
  // ==================================================================
  updateChatActionButton() {
    const input = document.getElementById('ai-chat-input');
    const btn = document.getElementById('btn-ai-send-chat');
    if (!btn) return;

    if (this.isRecording) {
      btn.setAttribute('data-mode', 'recording');
      btn.classList.add('recording');
      btn.title = 'Hentikan Rekaman Suara';
      btn.innerHTML = '<i class="fa-solid fa-stop"></i>';
      return;
    }

    btn.classList.remove('recording');
    const hasText = input && input.value.trim().length > 0;
    if (hasText) {
      btn.setAttribute('data-mode', 'send');
      btn.title = 'Kirim Pesan';
      btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>';
    } else {
      btn.setAttribute('data-mode', 'mic');
      btn.title = 'Rekam Suara (Bahasa Indonesia)';
      btn.innerHTML = '<i class="fa-solid fa-microphone"></i>';
    }
  },

  handleChatActionButton() {
    const input = document.getElementById('ai-chat-input');
    if (this.isRecording) {
      this.stopVoiceRecording();
      return;
    }
    if (input && input.value.trim().length > 0) {
      this.sendChatMessage();
    } else {
      this.startVoiceRecording();
    }
  },

  startVoiceRecording() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      window.showToast?.('Browser Anda belum mendukung fitur rekam suara (Web Speech API).', 'warning');
      return;
    }

    const input = document.getElementById('ai-chat-input');
    if (!this.recognition) {
      const rec = new SpeechRecognition();
      rec.lang = 'id-ID';
      rec.interimResults = true;
      rec.continuous = false;

      rec.onstart = () => {
        this.isRecording = true;
        if (input) input.setAttribute('placeholder', 'Mendengarkan suara Anda (id-ID)...');
        this.updateChatActionButton();
      };

      rec.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        if (input && transcript) {
          input.value = transcript.trim();
          this.updateChatActionButton();
        }
      };

      rec.onerror = (event) => {
        console.warn('⚠️ [SpeechRecognition Error]:', event.error);
        this.isRecording = false;
        if (input) input.setAttribute('placeholder', 'Tanyakan materi, strategi belajar, atau tekan mikrofon...');
        this.updateChatActionButton();
        if (event.error === 'not-allowed') {
          window.showToast?.('Izin mikrofon ditolak oleh browser.', 'danger');
        }
      };

      rec.onend = () => {
        this.isRecording = false;
        if (input) input.setAttribute('placeholder', 'Tanyakan materi, strategi belajar, atau tekan mikrofon...');
        this.updateChatActionButton();
      };

      this.recognition = rec;
    }

    try {
      this.recognition.start();
    } catch (err) {
      console.warn('⚠️ Gagal memulai mikrofon:', err);
      this.isRecording = false;
      this.updateChatActionButton();
    }
  },

  stopVoiceRecording() {
    if (this.recognition && this.isRecording) {
      try {
        this.recognition.stop();
      } catch (_) {}
    }
    this.isRecording = false;
    const input = document.getElementById('ai-chat-input');
    if (input) input.setAttribute('placeholder', 'Tanyakan materi, strategi belajar, atau tekan mikrofon...');
    this.updateChatActionButton();
  },

  stripMarkdownForSpeech(text) {
    if (!text) return '';
    return String(text)
      .replace(/```[\s\S]*?```/g, ' ') // Hapus blok kode
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[#*_~>|]+/g, ' ')
      .replace(/^\s*[-+•]\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
  },

  resetSpeakButtons() {
    document.querySelectorAll('.btn-speak-bubble.speaking').forEach(b => {
      b.classList.remove('speaking');
      const icon = b.querySelector('i');
      const span = b.querySelector('span');
      if (icon) icon.className = 'fa-solid fa-volume-high';
      if (span) span.textContent = 'Dengarkan';
    });
    this.activeSpeakBtn = null;
  },

  toggleSpeakBubble(btn) {
    if (!('speechSynthesis' in window)) {
      window.showToast?.('Browser Anda tidak mendukung fitur pembacaan suara (TTS).', 'warning');
      return;
    }

    // Jika tombol yang sama diklik saat sedang berbicara -> hentikan
    if (btn.classList.contains('speaking')) {
      window.speechSynthesis.cancel();
      this.resetSpeakButtons();
      return;
    }

    // Hentikan suara sebelumnya jika ada
    window.speechSynthesis.cancel();
    this.resetSpeakButtons();

    const bubble = btn.closest('.ai-chat-bubble');
    const bubbleContent = btn.closest('.bubble-content') || (bubble ? bubble.querySelector('.bubble-content') : null);
    const rawText = bubbleContent ? (bubbleContent.getAttribute('data-raw') || bubbleContent.innerText) : '';
    const cleanText = this.stripMarkdownForSpeech(rawText);
    if (!cleanText) return;

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = 'id-ID';
    utterance.rate = 1.0;

    btn.classList.add('speaking');
    const icon = btn.querySelector('i');
    const span = btn.querySelector('span');
    if (icon) icon.className = 'fa-solid fa-stop';
    if (span) span.textContent = 'Berhenti';
    this.activeSpeakBtn = btn;

    utterance.onend = () => this.resetSpeakButtons();
    utterance.onerror = () => this.resetSpeakButtons();

    window.speechSynthesis.speak(utterance);
  },

  // ==================================================================
  // BAGIAN 4: MANAJEMEN RIWAYAT KUIS (MAX 35 + HAPUS SATUAN/MASSAL)
  // ==================================================================
  async fetchQuizHistory() {
    const section = document.getElementById('ai-quiz-history-section');
    const listEl = document.getElementById('ai-quiz-history-list');
    const badgeEl = document.getElementById('ai-quiz-history-count-badge');
    if (!section || !listEl) return;

    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const res = await fetch('/api/ai/quiz-history', { headers: authHeaders });
      const data = await res.json();
      if (!res.ok || !data.success) return;

      const items = Array.isArray(data.data) ? data.data : [];
      this.quizHistoryItems = items;
      if (items.length === 0) {
        section.style.display = 'none';
        return;
      }

      section.style.display = 'block';
      if (badgeEl) badgeEl.textContent = `${items.length}/35`;

      listEl.innerHTML = items.map(item => {
        const score = Number(item.score) || 0;
        const scoreCls = score >= 75 ? 'high' : score >= 50 ? 'mid' : 'low';
        const dateStr = item.timestamp
          ? new Date(item.timestamp).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
          : '-';
        const fileName = this.escapeHtml(item.fileName || 'Berkas Kuliah');
        const idEsc = this.escapeHtml(item.id);
        const chatCount = Array.isArray(item.chatHistory) ? item.chatHistory.length : 0;

        return `
          <div class="ai-quiz-history-item" data-id="${idEsc}" title="Klik untuk lihat pembahasan & lanjutkan chat AI">
            <div class="ai-quiz-history-info">
              <div class="ai-quiz-history-file">${fileName}</div>
              <div class="ai-quiz-history-meta">
                <span><i class="fa-regular fa-clock"></i> ${dateStr}</span>
                <span>• ${item.correctCount || 0}/${item.totalQuestions || 0} benar</span>
                ${chatCount > 0 ? `<span>• <i class="fa-regular fa-comments"></i> ${Math.ceil(chatCount / 2)} chat</span>` : ''}
              </div>
            </div>
            <div class="ai-quiz-history-actions">
              <span class="ai-quiz-history-score ${scoreCls}">${score}%</span>
              <button class="btn-delete-quiz-history" data-id="${idEsc}" title="Hapus Riwayat Ini">
                <i class="fa-solid fa-trash-can"></i>
              </button>
              <i class="fa-solid fa-chevron-right ai-quiz-history-chevron"></i>
            </div>
          </div>
        `;
      }).join('');
    } catch (err) {
      console.warn('⚠️ Gagal memuat riwayat kuis:', err);
    }
  },

  showConfirmDialog(title, message, onConfirm) {
    if (typeof window.showConfirmModal === 'function') {
      window.showConfirmModal({
        title,
        message,
        confirmText: 'Ya, Hapus',
        iconClass: 'fa-solid fa-trash-can',
        danger: true,
        onConfirm
      });
    }
  },

  // ==================================================================
  // BAGIAN 5: DETAIL RIWAYAT SESI LATIHAN & LANJUTKAN PERCAKAPAN AI
  // ==================================================================
  openHistoryDetailModal(historyId) {
    const item = (this.quizHistoryItems || []).find(h => h.id === historyId);
    if (!item) return;

    this.activeHistoryItem = item;
    const modal = document.getElementById('ai-history-detail-modal');
    const titleEl = document.getElementById('ai-history-detail-title');
    const metaEl = document.getElementById('ai-history-detail-meta');
    const scoreEl = document.getElementById('ai-history-detail-score');
    const answersCountEl = document.getElementById('ai-history-answers-count');
    const answersListEl = document.getElementById('ai-history-answers-list');
    const chevronEl = document.getElementById('ai-history-answers-chevron');
    if (!modal) return;

    const score = Number(item.score) || 0;
    const scoreCls = score >= 75 ? 'high' : score >= 50 ? 'mid' : 'low';
    const dateStr = item.timestamp
      ? new Date(item.timestamp).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '-';

    if (titleEl) titleEl.textContent = item.fileName || 'Sesi Latihan';
    if (metaEl) metaEl.textContent = `${item.course || 'Umum'} • ${dateStr} • ${item.correctCount || 0}/${item.totalQuestions || 0} benar`;
    if (scoreEl) {
      scoreEl.textContent = `${score}%`;
      scoreEl.className = `ai-quiz-history-score ${scoreCls}`;
    }

    // Render Pembahasan Soal Sesi Ini
    const answers = Array.isArray(item.answers) ? item.answers : [];
    if (answersCountEl) answersCountEl.textContent = answers.length;
    if (answersListEl) {
      answersListEl.style.display = 'none';
      if (chevronEl) chevronEl.className = 'fa-solid fa-chevron-down';
      if (answers.length === 0) {
        answersListEl.innerHTML = '<p style="margin:0; font-size:0.78rem; color:var(--text-muted);">Detail soal untuk sesi ini tidak tersedia.</p>';
      } else {
        answersListEl.innerHTML = answers.map((a, idx) => `
          <div class="ai-history-answer-card ${a.isCorrect ? 'correct' : 'wrong'}">
            <div style="font-weight:700; margin-bottom:0.25rem; color:var(--text-main);">
              ${idx + 1}. ${this.escapeHtml(a.question || '-')}
            </div>
            <div style="color:${a.isCorrect ? '#10b981' : '#ef4444'}; font-weight:600;">
              ${a.isCorrect ? '✅' : '❌'} Jawaban Anda: ${this.escapeHtml(a.userAnswer || '-')}
            </div>
            ${!a.isCorrect ? `<div style="color:#10b981; font-weight:600; margin-top:0.15rem;">🎯 Kunci: ${this.escapeHtml(a.correctAnswer || '-')}</div>` : ''}
            ${a.explanation ? `<div style="margin-top:0.3rem; color:var(--text-muted);">${this.escapeHtml(a.explanation)}</div>` : ''}
          </div>
        `).join('');
      }
    }

    this.renderHistoryChatMessages();
    this.updateHistoryChatActionButton();
    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  },

  closeHistoryDetailModal() {
    const modal = document.getElementById('ai-history-detail-modal');
    if (modal) modal.style.display = 'none';
    if (this.historyIsRecording) this.stopHistoryVoiceRecording();
    this.activeHistoryItem = null;
    document.body.style.overflow = '';
  },

  renderHistoryChatMessages() {
    const container = document.getElementById('ai-history-chat-messages');
    if (!container || !this.activeHistoryItem) return;

    const chatHistory = Array.isArray(this.activeHistoryItem.chatHistory) ? this.activeHistoryItem.chatHistory : [];
    container.innerHTML = '';

    if (chatHistory.length === 0) {
      const wrongCount = (this.activeHistoryItem.answers || []).filter(a => !a.isCorrect).length;
      const introText = `Halo! Ini adalah ruang diskusi untuk sesi latihan **${this.activeHistoryItem.fileName || 'berkas ini'}** dengan skor **${this.activeHistoryItem.score || 0}%** (${wrongCount} soal perlu diperdalam).\n\nSilakan tanyakan apa saja mengenai soal atau materi dari sesi ini, atau pilih pertanyaan cepat di bawah!`;
      this.appendHistoryBubble('ai', introText);
    } else {
      chatHistory.forEach(msg => {
        this.appendHistoryBubble(msg.role === 'user' ? 'user' : 'ai', msg.content);
      });
    }
  },

  appendHistoryBubble(role, content) {
    const container = document.getElementById('ai-history-chat-messages');
    const scrollBody = document.getElementById('ai-history-detail-body');
    if (!container) return;

    const isUser = role === 'user';
    const div = document.createElement('div');
    div.className = `ai-chat-bubble ${isUser ? 'user' : 'ai'}`;

    const formattedContent = isUser
      ? `<p style="margin:0;">${this.escapeHtml(content)}</p>`
      : this.renderMarkdown(content);

    if (isUser) {
      div.innerHTML = `
        <div class="bubble-content" data-raw="${this.escapeHtml(content)}">
          ${formattedContent}
        </div>
        <div class="bubble-avatar user"><i class="fa-solid fa-user"></i></div>
      `;
    } else {
      div.innerHTML = `
        <div class="ai-bubble-header">
          <div class="ai-bubble-identity">
            <div class="bubble-avatar"><i class="fa-solid fa-robot"></i></div>
            <span class="ai-bubble-sender">Acadix AI</span>
          </div>
          <div class="ai-bubble-header-actions">
            <button class="btn-bubble-action btn-speak-bubble" title="Bacakan Jawaban (Suara)">
              <i class="fa-solid fa-volume-high"></i> <span>Dengarkan</span>
            </button>
          </div>
        </div>
        <div class="bubble-content" data-raw="${this.escapeHtml(content)}">
          ${formattedContent}
          <div class="ai-bubble-toolbar">
            <button class="btn-bubble-action btn-copy-bubble" title="Salin Jawaban ke Clipboard">
              <i class="fa-solid fa-copy"></i> <span>Salin</span>
            </button>
          </div>
        </div>
      `;
    }

    container.appendChild(div);
    if (scrollBody) {
      scrollBody.scrollTop = scrollBody.scrollHeight;
    }
  },

  async sendHistoryChatMessage(customPrompt = null) {
    if (!this.activeHistoryItem || this.isHistoryChatLoading) return;
    const input = document.getElementById('ai-history-chat-input');
    const sendBtn = document.getElementById('btn-ai-history-send');
    const message = customPrompt || (input ? input.value.trim() : '');
    if (!message) return;

    if (!customPrompt && input) {
      input.value = '';
      this.updateHistoryChatActionButton();
    }

    this.isHistoryChatLoading = true;
    if (sendBtn) sendBtn.disabled = true;

    this.appendHistoryBubble('user', message);

    const container = document.getElementById('ai-history-chat-messages');
    const scrollBody = document.getElementById('ai-history-detail-body');
    const loadingId = 'history-loading-' + Date.now();
    if (container) {
      const loadDiv = document.createElement('div');
      loadDiv.id = loadingId;
      loadDiv.className = 'ai-chat-bubble ai loading';
      loadDiv.innerHTML = `
        <div class="bubble-avatar"><i class="fa-solid fa-robot"></i></div>
        <div class="bubble-content"><span class="typing-dots"><span></span><span></span><span></span></span></div>`;
      container.appendChild(loadDiv);
      if (scrollBody) scrollBody.scrollTop = scrollBody.scrollHeight;
    }

    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const existingHistory = Array.isArray(this.activeHistoryItem.chatHistory) ? this.activeHistoryItem.chatHistory : [];
      const res = await fetch('/api/ai/evaluate-chat', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          fileId: this.activeHistoryItem.fileId || this.selectedFileId,
          historyId: this.activeHistoryItem.id,
          message,
          history: existingHistory.slice(-8)
        })
      });
      const data = await res.json();
      document.getElementById(loadingId)?.remove();

      if (!res.ok || !data.success) {
        throw new Error(data.message || data.error || 'Gagal memproses balasan AI');
      }

      this.appendHistoryBubble('ai', data.reply);
      if (Array.isArray(data.sessionChatHistory)) {
        this.activeHistoryItem.chatHistory = data.sessionChatHistory;
      } else {
        if (!Array.isArray(this.activeHistoryItem.chatHistory)) this.activeHistoryItem.chatHistory = [];
        this.activeHistoryItem.chatHistory.push(
          { role: 'user', content: message },
          { role: 'ai', content: data.reply }
        );
      }
      // Refresh badge jumlah chat pada kartu daftar riwayat di belakang
      this.fetchQuizHistory();
    } catch (err) {
      document.getElementById(loadingId)?.remove();
      this.appendHistoryBubble('ai', `❌ Gagal menghubungi AI: ${err.message}`);
    } finally {
      this.isHistoryChatLoading = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  },

  updateHistoryChatActionButton() {
    const input = document.getElementById('ai-history-chat-input');
    const btn = document.getElementById('btn-ai-history-send');
    if (!btn) return;

    if (this.historyIsRecording) {
      btn.setAttribute('data-mode', 'recording');
      btn.classList.add('recording');
      btn.title = 'Hentikan Rekaman Suara';
      btn.innerHTML = '<i class="fa-solid fa-stop"></i>';
      return;
    }

    btn.classList.remove('recording');
    const hasText = input && input.value.trim().length > 0;
    if (hasText) {
      btn.setAttribute('data-mode', 'send');
      btn.title = 'Kirim Pesan';
      btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>';
    } else {
      btn.setAttribute('data-mode', 'mic');
      btn.title = 'Rekam Suara (Bahasa Indonesia)';
      btn.innerHTML = '<i class="fa-solid fa-microphone"></i>';
    }
  },

  handleHistoryChatActionButton() {
    const input = document.getElementById('ai-history-chat-input');
    if (this.historyIsRecording) {
      this.stopHistoryVoiceRecording();
      return;
    }
    if (input && input.value.trim().length > 0) {
      this.sendHistoryChatMessage();
    } else {
      this.startHistoryVoiceRecording();
    }
  },

  startHistoryVoiceRecording() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      window.showToast?.('Browser Anda belum mendukung fitur rekam suara (Web Speech API).', 'warning');
      return;
    }
    const input = document.getElementById('ai-history-chat-input');
    if (!this.historyRecognition) {
      const rec = new SpeechRecognition();
      rec.lang = 'id-ID';
      rec.interimResults = true;
      rec.continuous = false;

      rec.onstart = () => {
        this.historyIsRecording = true;
        if (input) input.setAttribute('placeholder', 'Mendengarkan suara Anda (id-ID)...');
        this.updateHistoryChatActionButton();
      };
      rec.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        if (input && transcript) {
          input.value = transcript.trim();
          this.updateHistoryChatActionButton();
        }
      };
      rec.onerror = () => {
        this.historyIsRecording = false;
        if (input) input.setAttribute('placeholder', 'Lanjutkan tanya jawab dengan AI tentang sesi ini...');
        this.updateHistoryChatActionButton();
      };
      rec.onend = () => {
        this.historyIsRecording = false;
        if (input) input.setAttribute('placeholder', 'Lanjutkan tanya jawab dengan AI tentang sesi ini...');
        this.updateHistoryChatActionButton();
      };
      this.historyRecognition = rec;
    }
    try {
      this.historyRecognition.start();
    } catch (_) {
      this.historyIsRecording = false;
      this.updateHistoryChatActionButton();
    }
  },

  stopHistoryVoiceRecording() {
    if (this.historyRecognition && this.historyIsRecording) {
      try { this.historyRecognition.stop(); } catch (_) {}
    }
    this.historyIsRecording = false;
    const input = document.getElementById('ai-history-chat-input');
    if (input) input.setAttribute('placeholder', 'Lanjutkan tanya jawab dengan AI tentang sesi ini...');
    this.updateHistoryChatActionButton();
  },

  async deleteQuizHistoryItem(historyId) {
    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const res = await fetch(`/api/ai/quiz-history/${encodeURIComponent(historyId)}`, {
        method: 'DELETE',
        headers: authHeaders
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Gagal menghapus riwayat');
      }
      window.showToast?.('Riwayat latihan berhasil dihapus.', 'success');
      await this.fetchQuizHistory();
      if (this.selectedFileId) {
        await this.fetchEvaluationAndRenderChart();
      }
    } catch (err) {
      window.showToast?.(`Gagal: ${err.message}`, 'danger');
    }
  },

  async deleteAllQuizHistory() {
    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const res = await fetch('/api/ai/quiz-history', {
        method: 'DELETE',
        headers: authHeaders
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Gagal menghapus semua riwayat');
      }
      window.showToast?.('Semua riwayat latihan berhasil dihapus.', 'success');
      await this.fetchQuizHistory();
      if (this.selectedFileId) {
        await this.fetchEvaluationAndRenderChart();
      }
    } catch (err) {
      window.showToast?.(`Gagal: ${err.message}`, 'danger');
    }
  },

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  window.aiFileAssistant.init();
});
