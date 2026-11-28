/**
 * ====================================================================
 * ONESIGNAL CLIENT INTEGRATION (onesignal-client.js)
 * ====================================================================
 * Bertanggung jawab menginisialisasi OneSignal Web SDK v16 di browser,
 * mengelola izin notifikasi, modal pengaturan pengingat (H-1, 1 jam, 10 min),
 * serta pengetesan pengiriman push notification secara langsung.
 * ====================================================================
 */

window.OneSignalClient = {
  isSupported: false,
  isSubscribed: false,
  appId: null,

  async init() {
    this.bindModalEvents();
    this.loadSettings();

    try {
      // Ambil konfigurasi dari backend
      const res = await fetch('/api/config/client');
      const config = await res.json();
      this.appId = config.onesignalAppId;

      const notifDot = document.getElementById('notif-dot');

      if (!this.appId) {
        console.info('ℹ️ [OneSignal] ONESIGNAL_APP_ID belum diisi di server .env. Notifikasi berjalan dalam mode lokal.');
        if (notifDot) notifDot.classList.add('inactive');
        this.updatePermissionUI('default');
        return;
      }

      // Inisialisasi OneSignal SDK v16
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(async (OneSignal) => {
        await OneSignal.init({
          appId: this.appId,
          safari_web_id: undefined,
          notifyButton: {
            enable: false // Menggunakan modal UI kustom kita
          },
          allowLocalhostAsSecureOrigin: true
        });

        this.isSupported = true;

        // Cek status izin saat ini
        const permission = OneSignal.Notifications.permission;
        this.isSubscribed = Boolean(permission);
        this.updatePermissionUI(permission ? 'granted' : (Notification.permission || 'default'));

        if (notifDot) {
          if (permission) notifDot.classList.remove('inactive');
          else notifDot.classList.add('inactive');
        }

        // Listener perubahan izin
        OneSignal.Notifications.addEventListener('permissionChange', (granted) => {
          this.isSubscribed = granted;
          this.updatePermissionUI(granted ? 'granted' : 'denied');
          if (notifDot) {
            if (granted) notifDot.classList.remove('inactive');
            else notifDot.classList.add('inactive');
          }
          window.showToast?.(
            granted ? '🔔 Notifikasi Push Aktif! Pengingat jadwal siap dikirim ke perangkat Anda.' : 'Notifikasi dinonaktifkan.',
            granted ? 'success' : 'warning'
          );
        });
      });
    } catch (err) {
      console.warn('⚠️ [OneSignal Init Warning]:', err.message);
      this.updatePermissionUI(window.Notification?.permission || 'default');
    }
  },

  updatePermissionUI(permState) {
    const badge = document.getElementById('notif-permission-badge');
    const blockedAlert = document.getElementById('notif-blocked-alert');
    const reqBtn = document.getElementById('btn-request-notif-permission');

    if (permState === 'granted') {
      if (badge) {
        badge.textContent = '✅ Aktif (Diizinkan)';
        badge.style.background = 'rgba(16, 185, 129, 0.2)';
        badge.style.color = '#34d399';
      }
      if (blockedAlert) blockedAlert.style.display = 'none';
      if (reqBtn) {
        reqBtn.disabled = true;
        reqBtn.innerHTML = '<i class="fa-solid fa-check"></i> Izin Sudah Aktif';
      }
    } else if (permState === 'denied') {
      if (badge) {
        badge.textContent = '❌ Diblokir Browser';
        badge.style.background = 'rgba(239, 68, 68, 0.2)';
        badge.style.color = '#f87171';
      }
      if (blockedAlert) blockedAlert.style.display = 'block';
      if (reqBtn) {
        reqBtn.disabled = false;
        reqBtn.innerHTML = '<i class="fa-solid fa-bell"></i> Minta Ulang Izin';
      }
    } else {
      if (badge) {
        badge.textContent = '⚠️ Belum Diizinkan';
        badge.style.background = 'rgba(245, 158, 11, 0.2)';
        badge.style.color = '#fbbf24';
      }
      if (blockedAlert) blockedAlert.style.display = 'none';
      if (reqBtn) {
        reqBtn.disabled = false;
        reqBtn.innerHTML = '<i class="fa-solid fa-bell"></i> Aktifkan Izin Notifikasi';
      }
    }
  },

  bindModalEvents() {
    const notifBtn = document.getElementById('btn-toggle-notif');
    const modal = document.getElementById('modal-notif-settings');
    const reqBtn = document.getElementById('btn-request-notif-permission');
    const testBtn = document.getElementById('btn-send-test-notif');
    const saveBtn = document.getElementById('btn-save-notif-settings');

    // Buka Modal Pengaturan
    if (notifBtn && modal) {
      notifBtn.addEventListener('click', () => {
        this.updatePermissionUI(window.Notification?.permission || 'default');
        modal.classList.add('show');
      });
    }

    // Tutup Modal
    document.querySelectorAll('[data-close="modal-notif-settings"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        modal?.classList.remove('show');
      });
    });

    // Minta Izin Notifikasi
    if (reqBtn) {
      reqBtn.addEventListener('click', async () => {
        try {
          if (window.OneSignalDeferred) {
            window.OneSignalDeferred.push(async (OneSignal) => {
              window.showToast?.('Meminta izin push notifikasi browser...', 'info');
              await OneSignal.Notifications.requestPermission();
              this.updatePermissionUI(OneSignal.Notifications.permission ? 'granted' : 'denied');
            });
          } else if (window.Notification) {
            const p = await Notification.requestPermission();
            this.updatePermissionUI(p);
          }
        } catch (e) {
          console.error('Error requestPermission:', e);
        }
      });
    }

    // Kirim Notifikasi Tes
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        testBtn.disabled = true;
        testBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Mengirim...';
        try {
          const res = await fetch('/api/notifications/test-reminder', { method: 'POST' });
          const data = await res.json();
          if (data.success) {
            window.showToast?.('🔔 Notifikasi tes terkirim! Cek notifikasi browser/HP Anda.', 'success');
          } else {
            window.showToast?.(`Gagal: ${data.error || 'Server error'}`, 'warning');
          }
        } catch (err) {
          window.showToast?.('Gagal mengirim notifikasi tes jaringan.', 'danger');
        } finally {
          testBtn.disabled = false;
          testBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Kirim Notifikasi Tes';
        }
      });
    }

    // Simpan Pengaturan Jadwal Pengingat
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this.saveSettings());
    }
  },

  async loadSettings() {
    try {
      const res = await fetch('/api/notifications/settings');
      if (res.ok) {
        const json = await res.json();
        const s = json.data || {};
        const chk1Day = document.getElementById('notif-opt-1day');
        const chk1Hour = document.getElementById('notif-opt-1hour');
        const chk10Min = document.getElementById('notif-opt-10min');

        if (chk1Day) chk1Day.checked = s.remind1Day !== false;
        if (chk1Hour) chk1Hour.checked = s.remind1Hour !== false;
        if (chk10Min) chk10Min.checked = s.remind10Min !== false;
      }
    } catch {}
  },

  async saveSettings() {
    const chk1Day = document.getElementById('notif-opt-1day');
    const chk1Hour = document.getElementById('notif-opt-1hour');
    const chk10Min = document.getElementById('notif-opt-10min');
    const modal = document.getElementById('modal-notif-settings');

    const payload = {
      remind1Day: chk1Day ? chk1Day.checked : true,
      remind1Hour: chk1Hour ? chk1Hour.checked : true,
      remind10Min: chk10Min ? chk10Min.checked : true
    };

    try {
      const authHeaders = window.getAuthHeaders ? window.getAuthHeaders() : { 'Content-Type': 'application/json' };
      const res = await fetch('/api/notifications/settings', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        window.showToast?.('Pengaturan notifikasi berhasil disimpan!', 'success');
        if (modal) modal.classList.remove('show');
      }
    } catch (e) {
      window.showToast?.('Gagal menyimpan pengaturan notifikasi', 'danger');
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  window.OneSignalClient.init();
});
