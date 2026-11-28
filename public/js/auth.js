/**
 * ====================================================================
 * AUTH.JS - Sistem Autentikasi Acadix
 * ====================================================================
 * Menyediakan:
 * - Verifikasi token JWT (redirect ke login jika tidak ada)
 * - window.getAuthHeaders() untuk semua fetch request
 * - window.logout() untuk keluar dari akun
 * - window.currentUser untuk data user saat ini
 * ====================================================================
 */

(function () {
  'use strict';

  const TOKEN_KEY = 'acadix-token';
  const USER_KEY  = 'acadix-user';

  // ── Helper: dapatkan token dari localStorage
  function getToken() {
    return localStorage.getItem(TOKEN_KEY);
  }

  // ── Ekspos getAuthHeaders agar bisa dipakai semua JS
  window.getAuthHeaders = function () {
    const token = getToken();
    return token
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
      : { 'Content-Type': 'application/json' };
  };

  // ── Ekspos currentUser
  try {
    window.currentUser = JSON.parse(localStorage.getItem(USER_KEY)) || null;
  } catch {
    window.currentUser = null;
  }

  // ── Logout: bersihkan storage dan redirect ke login
  window.logout = function () {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    window.currentUser = null;
    window.location.href = '/login.html';
  };

  // ── Refresh user dari server (opsional, panggil bila perlu)
  window.refreshCurrentUser = async function () {
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${getToken()}` }
      });
      if (res.ok) {
        const data = await res.json();
        window.currentUser = data.user;
        localStorage.setItem(USER_KEY, JSON.stringify(data.user));
        return data.user;
      }
    } catch {}
    return null;
  };

  // ── Guard: jika halaman ini bukan login/register/forgot, cek token
  const publicPages = ['/login.html', '/register.html', '/forgot-password.html'];
  const currentPath = window.location.pathname;
  const isPublicPage = publicPages.some(p => currentPath.endsWith(p));

  if (!isPublicPage) {
    const token = getToken();
    if (!token) {
      // Belum login → redirect ke halaman login
      window.location.replace('/login.html');
      return; // Hentikan eksekusi selanjutnya
    }

    // Token ada: validasi ringan (cek expired lewat decode manual)
    try {
      const payload = JSON.parse(atob(token.split('.')[1]));
      if (payload.exp && Date.now() / 1000 > payload.exp) {
        // Token expired
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        window.location.replace('/login.html');
        return;
      }
      // Update currentUser dari token
      window.currentUser = {
        id:    payload.id,
        email: payload.email,
        name:  payload.name,
        role:  payload.role
      };
      localStorage.setItem(USER_KEY, JSON.stringify(window.currentUser));
    } catch {
      // Token corrupt
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      window.location.replace('/login.html');
      return;
    }
  }

  // ── Render info user di header setelah DOM siap
  document.addEventListener('DOMContentLoaded', () => {
    if (!window.currentUser) return;

    // Tampilkan nama user
    const userNameEl = document.getElementById('header-user-name');
    if (userNameEl) userNameEl.textContent = window.currentUser.name || window.currentUser.email;

    // Tampilkan badge role admin jika ada
    const userRoleEl = document.getElementById('header-user-role');
    if (userRoleEl) {
      userRoleEl.textContent = window.currentUser.role === 'admin' ? '👑 Admin' : '🎓 Mahasiswa';
    }

    // Tampilkan / sembunyikan elemen khusus admin
    document.querySelectorAll('[data-admin-only]').forEach(el => {
      el.style.display = window.currentUser.role === 'admin' ? '' : 'none';
    });
  });
})();

