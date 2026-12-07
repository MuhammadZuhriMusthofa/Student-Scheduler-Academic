/**
 * ====================================================================
 * KALENDER AKADEMIK & JADWAL INTERAKTIF (calendar.js)
 * ====================================================================
 * Menggunakan FullCalendar.js v6 dengan tema responsif modern,
 * popup detail ruangan/dosen, filter kategori, dan pengingat kelas terdekat.
 * ====================================================================
 */

window.calendarManager = {
  instance: null,
  allEvents: [],
  activeFilter: 'all',

  async init() {
    const calendarEl = document.getElementById('fullcalendar-view');
    if (!calendarEl) return;

    const isMobile = window.innerWidth < 768;

    this.instance = new FullCalendar.Calendar(calendarEl, {
      initialView: isMobile ? 'listWeek' : 'dayGridMonth',
      headerToolbar: {
        left: 'prev,next today',
        center: 'title',
        right: isMobile ? 'dayGridMonth,listWeek' : 'dayGridMonth,timeGridWeek,listWeek'
      },
      locale: 'id',
      buttonText: {
        today: 'Hari Ini',
        month: 'Bulan',
        week: 'Minggu',
        list: 'Agenda'
      },
      editable: false,
      selectable: true,
      dayMaxEvents: isMobile ? 2 : 4,
      eventTimeFormat: {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      },
      events: (info, successCallback, failureCallback) => {
        this.fetchEvents()
          .then((events) => {
            const filtered = this.filterEventsData(events, this.activeFilter);
            successCallback(filtered);
            this.updateStats(events);
            this.updateUpcomingAlert(events);
            
            // Render agenda untuk tanggal hari ini atau tanggal aktif
            const todayStr = this.selectedDate || new Date().toISOString().split('T')[0];
            this.renderSelectedDateAgenda(todayStr);
          })
          .catch((err) => {
            console.error('Error fetching calendar events:', err);
            failureCallback(err);
          });
      },
      eventClick: (info) => {
        this.showEventDetail(info.event);
      },
      dateClick: (info) => {
        // Tampilkan agenda lengkap tanggal terpilih di bawah kalender
        this.handleDateClick(info.dateStr);
      }
    });

    this.instance.render();

    // Setup Filter Event Listeners
    this.setupFilters();

    // Setup Manual Event Modal & Form
    this.setupManualForm();

    // Tombol Refresh Kalender
    const btnRefresh = document.getElementById('btn-refresh-calendar');
    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => {
        this.reload();
        window.showToast?.('Jadwal kalender diperbarui.', 'success');
      });
    }

    // Resize listener untuk adaptasi tampilan kalender
    window.addEventListener('resize', () => {
      if (this.instance) {
        const currentlyMobile = window.innerWidth < 768;
        if (currentlyMobile && this.instance.view.type === 'timeGridWeek') {
          this.instance.changeView('listWeek');
        }
      }
    });
  },

  async fetchEvents() {
    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
      const res = await fetch('/api/events', { headers: authHeaders });
      if (res.status === 401) {
        console.warn('⚠️ Sesi login diperlukan untuk memuat event kalender.');
        return [];
      }
      const json = await res.json();
      this.allEvents = Array.isArray(json.data) ? json.data : [];
      return this.allEvents;
    } catch (err) {
      console.error('Error fetching calendar events:', err);
      return [];
    }
  },

  filterEventsData(events, filterKey) {
    if (!filterKey || filterKey === 'all') return events;
    return events.filter((e) => e.category === filterKey);
  },

  setupFilters() {
    const chips = document.querySelectorAll('.filter-chip');
    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        chips.forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');

        this.activeFilter = chip.getAttribute('data-filter');
        if (this.instance) {
          this.instance.refetchEvents();
        }
      });
    });
  },

  updateStats(events) {
    const totalEl = document.getElementById('count-total-events');
    const classesEl = document.getElementById('count-classes');
    const examsEl = document.getElementById('count-exams');

    if (totalEl) totalEl.textContent = events.length;
    if (classesEl) classesEl.textContent = events.filter((e) => e.category === 'class' || e.type === 'Kuliah').length;
    if (examsEl) examsEl.textContent = events.filter((e) => e.category === 'exam' || e.type === 'Ujian').length;
  },

  loadedEvents: [],
  countdownInterval: null,
  hasVisibilityListener: false,

  // Helper konversi waktu ke timestamp absolut WIB (UTC+7)
  parseWIB(dateStr) {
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
  },

  updateUpcomingAlert(events) {
    this.loadedEvents = Array.isArray(events) ? events : [];
    this.startRealtimeCountdown();
  },

  startRealtimeCountdown() {
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }

    if (!this.hasVisibilityListener) {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) this.tickUpcomingCountdown();
      });
      this.hasVisibilityListener = true;
    }

    // Jalankan detik pertama langsung lalu set interval per 1 detik
    this.tickUpcomingCountdown();
    this.countdownInterval = setInterval(() => this.tickUpcomingCountdown(), 1000);
  },

  tickUpcomingCountdown() {
    const banner = document.getElementById('upcoming-alert-banner');
    if (!banner) return;

    if (!this.loadedEvents || this.loadedEvents.length === 0) {
      banner.style.display = 'none';
      return;
    }

    const now = Date.now();

    // Cari event terdekat yang belum selesai (maksimal 2 jam setelah mulai)
    const upcomingEvents = this.loadedEvents
      .map((e) => {
        const timestamp = this.parseWIB(e.start);
        return { ...e, timestamp, startDate: new Date(timestamp) };
      })
      .filter((e) => !isNaN(e.timestamp) && e.timestamp + (2 * 60 * 60 * 1000) >= now)
      .sort((a, b) => a.timestamp - b.timestamp);

    if (upcomingEvents.length === 0) {
      banner.style.display = 'none';
      return;
    }

    const nextEvt = upcomingEvents[0];
    banner.style.display = 'flex';

    const titleEl = document.getElementById('upcoming-class-title');
    const roomEl = document.getElementById('upcoming-room');
    const timeEl = document.getElementById('upcoming-time');
    const countdownEl = document.getElementById('upcoming-countdown');

    if (titleEl) titleEl.textContent = `${nextEvt.type || 'Jadwal'}: ${nextEvt.title}`;
    if (roomEl) roomEl.innerHTML = `<i class="fa-solid fa-location-dot"></i> ${nextEvt.room || 'Ruangan belum diumumkan'}`;

    // Format tanggal & jam WIB
    const timeFormatted = nextEvt.startDate.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
    const dateFormatted = nextEvt.startDate.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
    if (timeEl) timeEl.innerHTML = `<i class="fa-solid fa-clock"></i> ${dateFormatted}, ${timeFormatted} WIB`;

    // Hitung Countdown Realtime Detik per Detik
    const diffMs = nextEvt.timestamp - now;

    if (countdownEl) {
      let countdownText = '';
      let badgeClass = 'countdown-badge-mini badge-normal';

      if (diffMs <= 0) {
        countdownText = 'Sedang Berlangsung';
        badgeClass = 'countdown-badge-mini badge-urgent pulse';
      } else if (diffMs <= 60 * 1000) {
        const secs = Math.max(1, Math.floor(diffMs / 1000));
        countdownText = `Mulai ${secs} detik lagi`;
        badgeClass = 'countdown-badge-mini badge-urgent pulse';
      } else if (diffMs <= 10 * 60 * 1000) {
        const mins = Math.floor(diffMs / (60 * 1000));
        const secs = Math.floor((diffMs % (60 * 1000)) / 1000);
        countdownText = `Mulai ${mins} m ${secs} d lagi`;
        badgeClass = 'countdown-badge-mini badge-urgent';
      } else if (diffMs <= 60 * 60 * 1000) {
        const mins = Math.floor(diffMs / (60 * 1000));
        countdownText = `Mulai ${mins} menit lagi`;
        badgeClass = 'countdown-badge-mini badge-warning';
      } else if (diffMs <= 24 * 60 * 60 * 1000) {
        const hours = Math.floor(diffMs / (60 * 60 * 1000));
        const mins = Math.floor((diffMs % (60 * 60 * 1000)) / (60 * 1000));
        countdownText = `Mulai ${hours} jam ${mins} menit lagi`;
        badgeClass = 'countdown-badge-mini badge-normal';
      } else {
        const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
        countdownText = `${days} hari lagi`;
        badgeClass = 'countdown-badge-mini badge-normal';
      }

      countdownEl.textContent = countdownText;
      countdownEl.className = badgeClass;
    }
  },

  showEventDetail(event) {
    const modal = document.getElementById('modal-event-detail');
    if (!modal) return;

    const props = event.extendedProps || {};
    const titleEl = document.getElementById('modal-event-title');
    const typeBadge = document.getElementById('modal-event-type-badge');
    const dateEl = document.getElementById('modal-event-date');
    const timeEl = document.getElementById('modal-event-time');
    const roomEl = document.getElementById('modal-event-room');
    const lecturerEl = document.getElementById('modal-event-lecturer');
    const notesEl = document.getElementById('modal-event-notes');

    if (titleEl) titleEl.textContent = event.title;
    if (typeBadge) {
      typeBadge.textContent = props.type || 'Jadwal';
      typeBadge.style.backgroundColor = event.backgroundColor || 'var(--primary)';
    }

    if (dateEl && event.start) {
      dateEl.textContent = event.start.toLocaleDateString('id-ID', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
    }

    if (timeEl) {
      if (event.allDay) {
        timeEl.textContent = 'Sepanjang Hari';
      } else {
        const startStr = event.start ? event.start.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '';
        const endStr = event.end ? event.end.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '';
        timeEl.textContent = endStr ? `${startStr} - ${endStr} WIB` : `${startStr} WIB`;
      }
    }

    if (roomEl) roomEl.textContent = props.room || '-';
    if (lecturerEl) lecturerEl.textContent = props.lecturer || '-';
    if (notesEl) notesEl.textContent = props.notes || 'Tidak ada catatan tambahan.';

    // Setup tombol Hapus
    const btnDelete = document.getElementById('btn-delete-event');
    if (btnDelete) {
      btnDelete.onclick = () => {
        window.showConfirmModal({
          title: 'Hapus Jadwal',
          message: `Apakah Anda yakin ingin menghapus jadwal "${event.title}"?`,
          confirmText: 'Ya, Hapus',
          iconClass: 'fa-solid fa-trash-can',
          onConfirm: async () => {
            try {
              const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : {};
              const res = await fetch(`/api/events/${event.id}`, {
                method: 'DELETE',
                headers: authHeaders
              });
              const data = await res.json().catch(() => ({}));
              if (res.status === 401) {
                window.showToast?.('Sesi login telah berakhir. Silakan login kembali.', 'warning');
                setTimeout(() => window.logout?.(), 1500);
                return;
              }
              if (res.ok && data.success) {
                modal.classList.remove('show');
                this.reload();
                window.productivityManager?.fetchTasks?.();
                window.showToast?.('Jadwal berhasil dihapus.', 'success');
              } else {
                const errorMsg = data.message || `Gagal menghapus jadwal (Error ${res.status})`;
                window.showToast?.(errorMsg, 'danger');
                console.error('Gagal menghapus event:', data);
              }
            } catch (err) {
              console.error('Gagal menghapus event:', err);
              window.showToast?.('Terjadi kesalahan jaringan saat menghapus jadwal.', 'danger');
            }
          }
        });
      };
    }

    modal.classList.add('show');
  },

  setupManualForm() {
    const btnOpenManual = document.getElementById('btn-add-event-manual');
    const modalAdd = document.getElementById('modal-add-event');
    const formAdd = document.getElementById('form-add-event-manual');

    if (btnOpenManual && modalAdd) {
      btnOpenManual.addEventListener('click', () => {
        // Default tanggal hari ini
        const todayStr = new Date().toISOString().split('T')[0];
        const dateInput = document.getElementById('event-date');
        if (dateInput) dateInput.value = todayStr;
        modalAdd.classList.add('show');
      });
    }

    if (formAdd) {
      formAdd.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = document.getElementById('event-title').value.trim();
        const type = document.getElementById('event-type').value;
        const room = document.getElementById('event-room').value.trim();
        const date = document.getElementById('event-date').value;
        const startTime = document.getElementById('event-time-start').value;
        const endTime = document.getElementById('event-time-end').value;
        const lecturer = document.getElementById('event-lecturer').value.trim();
        const notes = document.getElementById('event-notes').value.trim();

        let category = 'class';
        let color = '#3b82f6';
        if (type === 'Ujian') { category = 'exam'; color = '#8b5cf6'; }
        else if (type === 'Akademik') { category = 'academic'; color = '#10b981'; }
        else if (type === 'Tugas') { category = 'task'; color = '#ef4444'; }

        const payload = {
          title,
          type,
          category,
          start: `${date}T${startTime}:00`,
          end: `${date}T${endTime || startTime}:00`,
          room,
          lecturer,
          notes,
          color
        };

        try {
          const res = await fetch('/api/events', {
            method: 'POST',
            headers: window.getAuthHeaders ? window.getAuthHeaders() : { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (data.success) {
            formAdd.reset();
            modalAdd.classList.remove('show');
            this.reload();
            window.showToast?.('Jadwal baru berhasil ditambahkan!', 'success');
          }
        } catch (err) {
          console.error('Gagal menambah event manual:', err);
          window.showToast?.('Gagal menyimpan jadwal.', 'danger');
        }
      });
    }
  },

  reload() {
    if (this.instance) {
      this.instance.refetchEvents();
    }
  },

  navigateToDate(dateStr) {
    if (this.instance && dateStr) {
      this.instance.gotoDate(dateStr);
    }
  },

  handleDateClick(dateStr) {
    this.selectedDate = dateStr;
    this.renderSelectedDateAgenda(dateStr);

    // Scroll halus ke agenda detail jika di mobile
    if (window.innerWidth < 768) {
      const agendaEl = document.getElementById('calendar-selected-agenda');
      if (agendaEl) {
        agendaEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  },

  renderSelectedDateAgenda(dateStr) {
    const headingEl = document.getElementById('agenda-date-heading');
    const metaEl = document.getElementById('agenda-date-meta');
    const countBadge = document.getElementById('agenda-count-badge');
    const mountEl = document.getElementById('agenda-cards-mount');

    if (!mountEl) return;

    // Format tanggal
    const parsedDate = new Date(dateStr + 'T00:00:00');
    const dateFormatted = !isNaN(parsedDate) 
      ? parsedDate.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : dateStr;

    if (headingEl) headingEl.textContent = `Agenda: ${dateFormatted}`;
    if (metaEl) metaEl.textContent = `Daftar kegiatan & kelas perkuliahan`;

    // Filter events on this date
    const dayEvents = (this.allEvents || []).filter((e) => {
      const eventDate = (e.start || '').split('T')[0];
      return eventDate === dateStr;
    });

    if (countBadge) countBadge.textContent = `${dayEvents.length} Agenda`;

    if (dayEvents.length === 0) {
      mountEl.innerHTML = `
        <div class="agenda-empty-state">
          <i class="fa-regular fa-calendar-xmark"></i>
          <p>Tidak ada jadwal kelas atau ujian pada tanggal ini.</p>
          <button type="button" class="btn btn-secondary btn-sm" style="margin-top: 0.6rem;" onclick="window.calendarManager.openAddModalForDate('${dateStr}')">
            <i class="fa-solid fa-plus"></i> Tambah Jadwal Tanggal Ini
          </button>
        </div>
      `;
      return;
    }

    mountEl.innerHTML = dayEvents.map((evt) => {
      const startTime = evt.start && evt.start.includes('T') ? evt.start.split('T')[1].slice(0, 5) : '08:00';
      const endTime = evt.end && evt.end.includes('T') ? evt.end.split('T')[1].slice(0, 5) : '';
      const timeStr = evt.allDay ? 'Sepanjang Hari' : (endTime ? `${startTime} - ${endTime} WIB` : `${startTime} WIB`);

      let typeColor = '#3b82f6';
      if (evt.type === 'Ujian') typeColor = '#8b5cf6';
      else if (evt.type === 'Akademik') typeColor = '#10b981';
      else if (evt.type === 'Tugas') typeColor = '#ef4444';

      return `
        <div class="agenda-item-card" style="border-left-color: ${evt.color || typeColor};" onclick="window.calendarManager.showEventDetailById('${evt.id}')">
          <div class="agenda-item-main">
            <div class="agenda-item-meta">
              <span class="agenda-type-pill" style="background-color: ${evt.color || typeColor};">${evt.type || 'Kuliah'}</span>
              <span class="agenda-time-text"><i class="fa-solid fa-clock"></i> ${timeStr}</span>
            </div>
            <h4 class="agenda-item-title">${evt.title}</h4>
            <div class="agenda-item-submeta">
              <span><i class="fa-solid fa-location-dot text-danger"></i> ${evt.room || 'Ruangan belum diumumkan'}</span>
              ${evt.lecturer && evt.lecturer !== '-' ? `<span><i class="fa-solid fa-user-tie text-primary"></i> ${evt.lecturer}</span>` : ''}
            </div>
          </div>
          <button class="btn btn-icon btn-sm" title="Lihat Detail">
            <i class="fa-solid fa-chevron-right"></i>
          </button>
        </div>
      `;
    }).join('');
  },

  openAddModalForDate(dateStr) {
    const modalAdd = document.getElementById('modal-add-event');
    const dateInput = document.getElementById('event-date');
    if (dateInput) dateInput.value = dateStr;
    if (modalAdd) modalAdd.classList.add('show');
  },

  showEventDetailById(id) {
    const found = (this.allEvents || []).find((e) => e.id === id);
    if (!found) return;
    
    // Create dummy FC event structure
    const fcLikeEvent = {
      id: found.id,
      title: found.title,
      start: new Date(found.start),
      end: found.end ? new Date(found.end) : null,
      allDay: found.allDay,
      backgroundColor: found.color,
      extendedProps: {
        type: found.type,
        room: found.room,
        lecturer: found.lecturer,
        notes: found.notes
      }
    };
    this.showEventDetail(fcLikeEvent);
  }
};

window.academicCalendar = window.calendarManager;

document.addEventListener('DOMContentLoaded', () => {
  window.calendarManager.init();
});

