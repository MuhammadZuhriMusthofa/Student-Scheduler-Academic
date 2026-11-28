/**
 * ====================================================================
 * APLIKASI UTAMA (app.js)
 * ====================================================================
 * Orkestrasi Navigasi Tab (Desktop, Bottom Nav Mobile & Drawer),
 * Manajemen Tema (Dark/Light), Modal Global, dan Toast Notification.
 * ====================================================================
 */

// ====================================================================
// 1. SISTEM TOAST NOTIFICATION GLOBAL
// ====================================================================
window.showToast = function (message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  let icon = 'fa-circle-info text-primary';
  if (type === 'success') icon = 'fa-circle-check text-success';
  else if (type === 'danger') icon = 'fa-triangle-exclamation text-danger';
  else if (type === 'warning') icon = 'fa-bell text-warning';

  toast.innerHTML = `
    <i class="fa-solid ${icon}"></i>
    <span style="flex: 1;">${message}</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = 'all 0.4s ease';
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    setTimeout(() => toast.remove(), 400);
  }, 4000);
};

// ====================================================================
// 2. NAVIGASI TAB (DESKTOP, BOTTOM NAV MOBILE, & DRAWER)
// ====================================================================
function switchTab(tabId) {
  // Update Tab Content
  const tabPanes = document.querySelectorAll('.tab-pane');
  tabPanes.forEach((pane) => {
    pane.classList.remove('active');
  });

  const targetPane = document.getElementById(tabId);
  if (targetPane) {
    targetPane.classList.add('active');
  }

  // Update Active Link di Desktop Nav (header)
  document.querySelectorAll('.desktop-nav .nav-link').forEach((link) => {
    if (link.getAttribute('data-tab') === tabId) link.classList.add('active');
    else link.classList.remove('active');
  });

  // Update Active Link di Desktop Sidebar
  document.querySelectorAll('.desktop-sidebar .sidebar-link').forEach((link) => {
    if (link.getAttribute('data-tab') === tabId && !link.getAttribute('data-scroll')) {
      link.classList.add('active');
    } else {
      link.classList.remove('active');
    }
  });

  // Update Active Link di Mobile Bottom Nav
  document.querySelectorAll('.mobile-bottom-nav .bottom-nav-item').forEach((item) => {
    const isFab = item.classList.contains('bottom-nav-fab');
    if (!isFab && item.getAttribute('data-tab') === tabId) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  // Update Active Link di Mobile Drawer
  document.querySelectorAll('.drawer-nav .drawer-link').forEach((link) => {
    if (link.getAttribute('data-tab') === tabId) link.classList.add('active');
    else link.classList.remove('active');
  });

  // Tutup drawer mobile jika terbuka
  closeMobileDrawer();

  // Jika membuka tab kalender, resize FullCalendar agar pas dengan container
  if (tabId === 'tab-calendar' && window.calendarManager?.instance) {
    setTimeout(() => {
      window.calendarManager.instance.updateSize();
    }, 150);
  }
}

// ====================================================================
// 3. MOBILE DRAWER CONTROLS
// ====================================================================
function openMobileDrawer() {
  const drawer = document.getElementById('mobile-drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  if (drawer) drawer.classList.add('open');
  if (backdrop) backdrop.classList.add('show');
}

function closeMobileDrawer() {
  const drawer = document.getElementById('mobile-drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  if (drawer) drawer.classList.remove('open');
  if (backdrop) backdrop.classList.remove('show');
}

// ====================================================================
// 4. THEME TOGGLE (DARK / LIGHT)
// ====================================================================
function initTheme() {
  const btnToggle = document.getElementById('btn-theme-toggle');
  const savedTheme = localStorage.getItem('acadix-theme') || 'dark';

  if (savedTheme === 'light') {
    document.body.classList.remove('dark-theme');
    document.body.classList.add('light-theme');
    if (btnToggle) btnToggle.innerHTML = '<i class="fa-solid fa-sun text-warning"></i>';
  } else {
    document.body.classList.add('dark-theme');
    document.body.classList.remove('light-theme');
    if (btnToggle) btnToggle.innerHTML = '<i class="fa-solid fa-moon"></i>';
  }

  if (btnToggle) {
    btnToggle.addEventListener('click', () => {
      const isDark = document.body.classList.contains('dark-theme');
      if (isDark) {
        document.body.classList.remove('dark-theme');
        document.body.classList.add('light-theme');
        btnToggle.innerHTML = '<i class="fa-solid fa-sun text-warning"></i>';
        localStorage.setItem('acadix-theme', 'light');
        document.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme: 'light' } }));
        window.showToast?.('Mode Terang Diaktifkan', 'info');
      } else {
        document.body.classList.remove('light-theme');
        document.body.classList.add('dark-theme');
        btnToggle.innerHTML = '<i class="fa-solid fa-moon"></i>';
        localStorage.setItem('acadix-theme', 'dark');
        document.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme: 'dark' } }));
        window.showToast?.('Mode Gelap Diaktifkan', 'info');
      }
    });
  }
}

// ====================================================================
// 5. MODAL CLOSING LOGIC
// ====================================================================
function initModals() {
  // Tombol close dengan data-close
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modalId = btn.getAttribute('data-close');
      const modal = document.getElementById(modalId);
      if (modal) modal.classList.remove('show');
    });
  });

  // Tutup saat backdrop diklik
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        backdrop.classList.remove('show');
      }
    });
  });

  // Tutup dengan Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.show').forEach((m) => m.classList.remove('show'));
      closeMobileDrawer();
    }
  });
}

// ====================================================================
// DOM CONTENT LOADED - SETUP EVENT LISTENERS
// ====================================================================
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initModals();

  // Desktop Nav (header) Click
  document.querySelectorAll('.desktop-nav .nav-link').forEach((link) => {
    link.addEventListener('click', () => {
      const tabId = link.getAttribute('data-tab');
      switchTab(tabId);
    });
  });

  // Desktop SIDEBAR Click
  document.querySelectorAll('.desktop-sidebar .sidebar-link').forEach((link) => {
    link.addEventListener('click', () => {
      const tabId = link.getAttribute('data-tab');
      const scrollTo = link.getAttribute('data-scroll');
      switchTab(tabId);

      // Jika AI Input shortcut ditekan di sidebar, scroll ke AI card
      if (scrollTo === 'ai') {
        setTimeout(() => {
          const aiCard = document.querySelector('.ai-card');
          if (aiCard) {
            aiCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }, 150);
      }
    });
  });

  // Mobile Bottom Nav Click
  document.querySelectorAll('.mobile-bottom-nav .bottom-nav-item').forEach((item) => {
    item.addEventListener('click', () => {
      const tabId = item.getAttribute('data-tab');
      switchTab(tabId);

      // Jika tombol AI ditekan pada mobile, scroll ke area AI card
      if (item.getAttribute('data-scroll') === 'ai') {
        const aiCard = document.querySelector('.ai-card');
        if (aiCard) {
          aiCard.scrollIntoView({ behavior: 'smooth' });
          const textarea = document.getElementById('ai-raw-text');
          if (textarea) setTimeout(() => textarea.focus(), 300);
        }
      }
    });
  });

  // Mobile Drawer Links
  document.querySelectorAll('.drawer-nav .drawer-link').forEach((link) => {
    link.addEventListener('click', () => {
      const tabId = link.getAttribute('data-tab');
      switchTab(tabId);
    });
  });

  // Drawer Toggles
  const btnMenuToggle = document.getElementById('btn-mobile-menu');
  const btnCloseDrawer = document.getElementById('btn-close-drawer');
  const drawerBackdrop = document.getElementById('drawer-backdrop');

  if (btnMenuToggle) btnMenuToggle.addEventListener('click', openMobileDrawer);
  if (btnCloseDrawer) btnCloseDrawer.addEventListener('click', closeMobileDrawer);
  if (drawerBackdrop) drawerBackdrop.addEventListener('click', closeMobileDrawer);

  console.log('🚀 [Acadix App Initialized] Sistem Siap.');
});

