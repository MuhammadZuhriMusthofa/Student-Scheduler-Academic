/**
 * ====================================================================
 * PRODUKTIVITAS: TO-DO LIST & CATATAN DIGITAL (tasks-notes.js)
 * ====================================================================
 * Fitur:
 * 1. To-Do List Tugas Kuliah (Diurutkan otomatis dari deadline terdekat)
 * 2. Catatan Digital Kuliah (Mencatat poin-poin penting dosen & pencarian)
 * ====================================================================
 */

window.productivityManager = {
  tasks: [],
  notes: [],
  taskFilter: 'all',

  async init() {
    await Promise.all([this.fetchTasks(), this.fetchNotes()]);
    this.setupTaskModals();
    this.setupNoteModals();
    this.setupSearch();
  },

  // ==================================================================
  // BAGIAN 1: TO-DO LIST TUGAS (URUT REAKTIF & ANIMASI FLIP)
  // ==================================================================
  sortTasks(tasks) {
    if (!Array.isArray(tasks)) return [];
    const priorityWeight = { high: 3, medium: 2, low: 1 };

    const parseWIB = (dateStr) => {
      if (!dateStr) return Infinity;
      if (typeof dateStr === 'number') return dateStr;
      const str = String(dateStr).trim();
      if (str.includes('Z') || /[+-]\d{2}:\d{2}$/.test(str)) return new Date(str).getTime();
      const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
      if (!match) return new Date(str).getTime();
      const [, y, m, d, h = '00', min = '00', s = '00'] = match;
      return Date.UTC(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10), parseInt(h, 10) - 7, parseInt(min, 10), parseInt(s, 10));
    };

    return [...tasks].sort((a, b) => {
      const aDone = Boolean(a.completed);
      const bDone = Boolean(b.completed);

      // 1. Tugas belum selesai selalu di atas, tugas selesai selalu di bawah
      if (!aDone && bDone) return -1;
      if (aDone && !bDone) return 1;

      // 2. Jika sama-sama BELUM SELESAI:
      if (!aDone && !bDone) {
        const timeA = parseWIB(a.deadline);
        const timeB = parseWIB(b.deadline);
        // Urutkan deadline terdekat (yang lewat deadline / hari ini paling atas)
        if (timeA !== timeB) return timeA - timeB;

        // Jika deadline sama, urutkan prioritas: Tinggi > Sedang > Santai
        const pA = priorityWeight[a.priority] || 2;
        const pB = priorityWeight[b.priority] || 2;
        if (pA !== pB) return pB - pA;

        return (a.title || '').localeCompare(b.title || '');
      }

      // 3. Jika sama-sama SUDAH SELESAI:
      // Urutkan berdasarkan waktu selesai terbaru (completedAt descending)
      const compA = a.completedAt ? new Date(a.completedAt).getTime() : 0;
      const compB = b.completedAt ? new Date(b.completedAt).getTime() : 0;
      if (compA !== compB) return compB - compA;

      return parseWIB(a.deadline) - parseWIB(b.deadline);
    });
  },

  updateTaskCounters() {
    const total = this.tasks.length;
    const active = this.tasks.filter((t) => !t.completed).length;
    const completed = this.tasks.filter((t) => t.completed).length;

    const btnAll = document.querySelector('.task-filter-btn[data-task-filter="all"]');
    const btnActive = document.querySelector('.task-filter-btn[data-task-filter="active"]');
    const btnCompleted = document.querySelector('.task-filter-btn[data-task-filter="completed"]');

    if (btnAll) btnAll.innerHTML = `Semua <span class="task-count-pill">${total}</span>`;
    if (btnActive) btnActive.innerHTML = `Belum Selesai <span class="task-count-pill">${active}</span>`;
    if (btnCompleted) btnCompleted.innerHTML = `Selesai <span class="task-count-pill">${completed}</span>`;
  },

  async fetchTasks() {
    try {
      const res = await fetch('/api/tasks', {
        headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
      });
      if (res.status === 401) { window.logout?.(); return; }
      const json = await res.json();
      this.tasks = this.sortTasks(json.data || []);
      this.renderTasks();
      this.updateTaskCounters();
    } catch (err) {
      console.error('Error fetching tasks:', err);
    }
  },

  setupTaskModals() {
    const btnOpen = document.getElementById('btn-open-task-modal');
    const modal = document.getElementById('modal-add-task');
    const form = document.getElementById('form-add-task');

    if (btnOpen && modal) {
      btnOpen.addEventListener('click', () => {
        // Set default deadline 2 hari ke depan jam 23:59
        const target = new Date();
        target.setDate(target.getDate() + 2);
        target.setHours(23, 59, 0, 0);
        const isoStr = target.toISOString().slice(0, 16);
        const deadlineInput = document.getElementById('task-deadline');
        if (deadlineInput) deadlineInput.value = isoStr;

        modal.classList.add('show');
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = document.getElementById('task-title').value.trim();
        const course = document.getElementById('task-course').value.trim();
        const deadline = document.getElementById('task-deadline').value;
        const priority = document.getElementById('task-priority').value;
        const notes = document.getElementById('task-notes').value.trim();

        try {
          const res = await fetch('/api/tasks', {
            method: 'POST',
            headers: window.getAuthHeaders ? window.getAuthHeaders() : { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, course, deadline, priority, notes })
          });
          const data = await res.json();
          if (data.success) {
            form.reset();
            modal.classList.remove('show');
            window.showToast?.('Tugas kuliah berhasil dicatat!', 'success');
            await this.fetchTasks();
          }
        } catch (err) {
          console.error('Gagal mencatat tugas:', err);
          window.showToast?.('Gagal menyimpan tugas', 'danger');
        }
      });
    }

    // Task Filter Tabs
    const filterBtns = document.querySelectorAll('.task-filter-btn');
    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        filterBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.taskFilter = btn.getAttribute('data-task-filter');
        this.renderTasks();
      });
    });
  },

  renderTasks() {
    const container = document.getElementById('tasks-list-mount');
    if (!container) return;

    let list = this.tasks;
    if (this.taskFilter === 'active') list = list.filter((t) => !t.completed);
    else if (this.taskFilter === 'completed') list = list.filter((t) => t.completed);

    if (list.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 2.5rem 1rem; color: var(--text-muted);">
          <i class="fa-solid fa-clipboard-check" style="font-size: 2.5rem; margin-bottom: 0.6rem; opacity: 0.3;"></i>
          <p>Tidak ada tugas kuliah yang perlu dikerjakan.</p>
        </div>
      `;
      return;
    }

    const now = Date.now();

    // Helper konversi WIB
    const parseWIB = (dateStr) => {
      if (!dateStr) return NaN;
      if (typeof dateStr === 'number') return dateStr;
      const str = String(dateStr).trim();
      if (str.includes('Z') || /[+-]\d{2}:\d{2}$/.test(str)) return new Date(str).getTime();
      const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
      if (!match) return new Date(str).getTime();
      const [, y, m, d, h = '00', min = '00', s = '00'] = match;
      return Date.UTC(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10), parseInt(h, 10) - 7, parseInt(min, 10), parseInt(s, 10));
    };

    container.innerHTML = list.map((task) => {
      const deadlineTime = parseWIB(task.deadline);
      const diffMs = deadlineTime - now;
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

      let deadlineBadge = '';
      if (task.completed) {
        deadlineBadge = `<span class="task-deadline-badge" style="background-color: rgba(16, 185, 129, 0.15); color: var(--success);"><i class="fa-solid fa-check"></i> Selesai</span>`;
      } else if (diffMs < 0) {
        deadlineBadge = `<span class="task-deadline-badge task-overdue" style="background-color: rgba(239, 68, 68, 0.25); color: #f87171; font-weight: 700; border: 1px solid rgba(239,68,68,0.4);"><i class="fa-solid fa-triangle-exclamation"></i> Lewat Deadline!</span>`;
      } else if (diffDays <= 0) {
        deadlineBadge = `<span class="task-deadline-badge task-today" style="background-color: rgba(245, 158, 11, 0.25); color: #fbbf24; font-weight: 700;"><i class="fa-solid fa-fire"></i> Hari Ini!</span>`;
      } else if (diffDays === 1) {
        deadlineBadge = `<span class="task-deadline-badge" style="background-color: rgba(245, 158, 11, 0.2); color: #fbbf24;"><i class="fa-solid fa-clock"></i> Besok (H-1)</span>`;
      } else {
        deadlineBadge = `<span class="task-deadline-badge"><i class="fa-solid fa-calendar"></i> H-${diffDays} Hari</span>`;
      }

      const priorityIcon = task.priority === 'high' ? '🔥 Tinggi' : task.priority === 'medium' ? '⚡ Sedang' : '🌱 Santai';
      const fromCalendarBadge = (task.isFromCalendar || task.calendarEventId)
        ? `<span class="badge-from-calendar" style="background: rgba(59, 130, 246, 0.15); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.3); font-size: 0.65rem; padding: 0.15rem 0.5rem; border-radius: 999px; font-weight: 600;"><i class="fa-solid fa-calendar-day"></i> Dari Kalender</span>`
        : '';

      return `
        <div class="task-item ${task.completed ? 'completed' : ''}" data-task-id="${task.id}">
          <input type="checkbox" class="task-checkbox" ${task.completed ? 'checked' : ''} onchange="window.productivityManager.toggleTask('${task.id}')">
          <div class="task-item-content">
            <h4 class="task-text-title">${task.title}</h4>
            <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; margin-top: 0.2rem;">
              <span class="task-course-badge"><i class="fa-solid fa-book"></i> ${task.course}</span>
              <span style="font-size: 0.65rem; color: var(--text-subtle);">• Prioritas: ${priorityIcon}</span>
              ${fromCalendarBadge}
            </div>
            ${task.notes ? `<p style="font-size: var(--fs-xs); color: var(--text-muted); margin-top: 0.25rem;">${task.notes}</p>` : ''}
            <div>${deadlineBadge}</div>
          </div>
          <button class="btn btn-icon btn-sm btn-danger" onclick="window.productivityManager.deleteTask('${task.id}')" title="Hapus Tugas">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </div>
      `;
    }).join('');
  },

  async toggleTask(id) {
    const task = this.tasks.find((t) => String(t.id) === String(id));
    if (!task) return;

    // Catat status lama untuk rollback jika request gagal
    const prevCompleted = task.completed;
    const prevCompletedAt = task.completedAt;

    // 1. UPDATE STATE SECARA REAKTIF SEKETIKA
    task.completed = !task.completed;
    task.completedAt = task.completed ? new Date().toISOString() : null;

    // 2. FLIP ANIMATION - STEP 1: FIRST (Rekam posisi elemen sebelum di-sort)
    const container = document.getElementById('tasks-list-mount');
    const firstRects = new Map();
    if (container) {
      container.querySelectorAll('.task-item').forEach((el) => {
        const tid = el.getAttribute('data-task-id');
        if (tid) firstRects.set(tid, el.getBoundingClientRect());
      });
    }

    // 3. RE-SORT DAFTAR TUGAS
    this.tasks = this.sortTasks(this.tasks);

    // 4. RE-RENDER DOM & COUNTER SEKETIKA
    this.renderTasks();
    this.updateTaskCounters();

    // 5. FLIP ANIMATION - STEP 2: LAST, INVERT, & PLAY (Transisi perpindahan mulus)
    if (container && firstRects.size > 0) {
      requestAnimationFrame(() => {
        container.querySelectorAll('.task-item').forEach((el) => {
          const tid = el.getAttribute('data-task-id');
          const first = firstRects.get(tid);
          if (first) {
            const last = el.getBoundingClientRect();
            const deltaY = first.top - last.top;
            if (Math.abs(deltaY) > 1) {
              el.style.transform = `translateY(${deltaY}px)`;
              el.style.transition = 'none';
              requestAnimationFrame(() => {
                el.style.transition = 'transform 0.42s cubic-bezier(0.2, 0, 0, 1), opacity 0.3s ease';
                el.style.transform = '';
              });
            }
          }
        });
      });
    }

    // 6. PERSISTENSI KE BACKEND DI BACKGROUND (Tanpa reload halaman)
    try {
      const res = await fetch(`/api/tasks/${id}/toggle`, {
        method: 'PATCH',
        headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
      });
      if (!res.ok) throw new Error('Gagal menyimpan status tugas ke server');

      // Sinkronisasi kalender di background jika event kalender terhubung
      window.academicCalendar?.reload?.();
    } catch (err) {
      console.error('Error toggling task:', err);
      window.showToast?.('Gagal menyimpan perubahan tugas', 'danger');
      // Rollback state jika gagal
      task.completed = prevCompleted;
      task.completedAt = prevCompletedAt;
      this.tasks = this.sortTasks(this.tasks);
      this.renderTasks();
      this.updateTaskCounters();
    }
  },

  deleteTask(id) {
    window.showConfirmModal({
      title: 'Hapus Tugas Kuliah',
      message: 'Apakah Anda yakin ingin menghapus tugas ini secara permanen?',
      confirmText: 'Ya, Hapus',
      iconClass: 'fa-solid fa-trash-can',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/tasks/${id}`, {
            method: 'DELETE',
            headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
          });
          if (res.ok) {
            window.showToast?.('Tugas berhasil dihapus.', 'success');
            this.tasks = this.tasks.filter(t => String(t.id) !== String(id));
            this.renderTasks();
            this.updateTaskCounters();
            // Sinkronisasi kalender jika tugas terhubung
            window.academicCalendar?.reload?.();
          }
        } catch (err) {
          console.error('Error deleting task:', err);
        }
      }
    });
  },

  // ==================================================================
  // BAGIAN 2: CATATAN DIGITAL KULIAH (LECTURE NOTES)
  // ==================================================================
  async fetchNotes() {
    try {
      const res = await fetch('/api/notes', {
        headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
      });
      if (res.status === 401) { window.logout?.(); return; }
      const json = await res.json();
      this.notes = json.data || [];
      this.renderNotes();
    } catch (err) {
      console.error('Error fetching notes:', err);
    }
  },

  setupNoteModals() {
    const btnOpen = document.getElementById('btn-open-note-modal');
    const modal = document.getElementById('modal-add-note');
    const form = document.getElementById('form-add-note');

    if (btnOpen && modal) {
      btnOpen.addEventListener('click', () => {
        modal.classList.add('show');
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = document.getElementById('note-title').value.trim();
        const course = document.getElementById('note-course').value.trim();
        const content = document.getElementById('note-content').value.trim();
        const tags = document.getElementById('note-tags').value.trim();

        try {
          const res = await fetch('/api/notes', {
            method: 'POST',
            headers: window.getAuthHeaders ? window.getAuthHeaders() : { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, course, content, tags })
          });
          const data = await res.json();
          if (data.success) {
            form.reset();
            modal.classList.remove('show');
            window.showToast?.('Catatan kuliah berhasil disimpan!', 'success');
            await this.fetchNotes();
          }
        } catch (err) {
          console.error('Gagal mencatat:', err);
          window.showToast?.('Gagal menyimpan catatan.', 'danger');
        }
      });
    }
  },

  setupSearch() {
    const searchInput = document.getElementById('search-notes-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.renderNotes(e.target.value.toLowerCase().trim());
      });
    }
  },

  renderNotes(searchTerm = '') {
    const container = document.getElementById('notes-list-mount');
    if (!container) return;

    let list = this.notes;
    if (searchTerm) {
      list = list.filter((n) =>
        (n.title && n.title.toLowerCase().includes(searchTerm)) ||
        (n.course && n.course.toLowerCase().includes(searchTerm)) ||
        (n.content && n.content.toLowerCase().includes(searchTerm))
      );
    }

    if (list.length === 0) {
      container.innerHTML = `
        <div style="grid-column: 1/-1; text-align: center; padding: 2.5rem 1rem; color: var(--text-muted);">
          <i class="fa-solid fa-book" style="font-size: 2.5rem; margin-bottom: 0.6rem; opacity: 0.3;"></i>
          <p>Belum ada catatan kuliah yang sesuai pencarian.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = list.map((note) => {
      const tagsHtml = (note.tags || []).map((t) => `<span class="note-tag">#${t}</span>`).join('');
      return `
        <div class="note-card-item">
          <div class="flex-between">
            <h4 class="note-card-title">${note.title}</h4>
            <span style="font-size: 0.7rem; color: var(--text-subtle);">${note.date}</span>
          </div>
          <div class="note-card-course"><i class="fa-solid fa-chalkboard-user"></i> ${note.course}</div>
          <p class="note-card-content">${note.content}</p>
          <div class="flex-between" style="align-items: flex-end; margin-top: 0.5rem;">
            <div class="note-tags-wrap">${tagsHtml}</div>
            <div style="display: flex; gap: 0.4rem;">
              <button class="btn btn-icon btn-sm" onclick="window.productivityManager.copyNote('${note.id}')" title="Salin Catatan">
                <i class="fa-regular fa-copy"></i>
              </button>
              <button class="btn btn-icon btn-sm btn-danger" onclick="window.productivityManager.deleteNote('${note.id}')" title="Hapus Catatan">
                <i class="fa-solid fa-trash-can"></i>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  },

  copyNote(id) {
    const note = this.notes.find((n) => n.id === id);
    if (!note) return;
    const textToCopy = `[${note.course}] ${note.title}\n\n${note.content}`;
    navigator.clipboard.writeText(textToCopy)
      .then(() => window.showToast?.('📋 Catatan disalin ke clipboard!', 'info'))
      .catch(() => window.showToast?.('Gagal menyalin catatan', 'danger'));
  },

  deleteNote(id) {
    window.showConfirmModal({
      title: 'Hapus Catatan Kuliah',
      message: 'Catatan yang dihapus tidak dapat dikembalikan. Lanjutkan?',
      confirmText: 'Ya, Hapus',
      iconClass: 'fa-solid fa-trash-can',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/notes/${id}`, {
            method: 'DELETE',
            headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
          });
          if (res.ok) {
            window.showToast?.('Catatan berhasil dihapus.', 'success');
            await this.fetchNotes();
          }
        } catch (err) {
          console.error('Error deleting note:', err);
        }
      }
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  window.productivityManager.init();
});

