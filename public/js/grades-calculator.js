/**
 * ====================================================================
 * PEMANTAU NILAI & KELULUSAN (grades-calculator.js)
 * ====================================================================
 * Fitur:
 * 1. Kalkulator Simulasi IPS (Semester Ini) & IPK Kumulatif Proyeksi
 * 2. Visualisasi Target Kelulusan SKS (Progress bar linear & Circular Gauge)
 * ====================================================================
 */

window.gradesManager = {
  gradeScale: {
    'A': 4.0,
    'B+': 3.5,
    'B': 3.0,
    'C+': 2.5,
    'C': 2.0,
    'D': 1.0,
    'E': 0.0
  },

  data: {
    targetSks: 144,
    completedSksPrior: 96,
    targetIpk: 3.85,
    ipkPrior: 3.78,
    courses: []
  },

  async init() {
    await this.loadData();
    this.setupEventListeners();
    this.render();
  },

  async loadData() {
    try {
      const res = await fetch('/api/grades', {
        headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
      });
      if (res.status === 401) { window.logout?.(); return; }
      const json = await res.json();
      if (json.success && json.data) {
        this.data = json.data;
      }
    } catch (err) {
      console.warn('Menggunakan default grade data:', err);
    }
  },

  setupEventListeners() {
    const btnAdd = document.getElementById('btn-add-course-grade');
    const btnSave = document.getElementById('btn-save-grades');
    const btnReset = document.getElementById('btn-reset-grades');
    const inputIpkPrior = document.getElementById('input-ipk-prior');
    const inputSksPrior = document.getElementById('input-sks-prior');

    if (btnAdd) {
      btnAdd.addEventListener('click', () => {
        this.addCourseRow();
      });
    }

    if (btnSave) {
      btnSave.addEventListener('click', async () => {
        await this.saveData();
      });
    }

    if (btnReset) {
      btnReset.addEventListener('click', () => {
        window.showConfirmModal({
          title: 'Reset Data Nilai',
          message: 'Kembalikan data nilai & target kelulusan ke template standar?',
          confirmText: 'Ya, Kembalikan',
          iconClass: 'fa-solid fa-rotate-left',
          danger: false,
          onConfirm: () => this.resetToDefaults()
        });
      });
    }

    if (inputIpkPrior) {
      inputIpkPrior.value = this.data.ipkPrior;
      inputIpkPrior.addEventListener('input', (e) => {
        this.data.ipkPrior = parseFloat(e.target.value) || 0;
        this.calculateAndRefresh();
      });
    }

    if (inputSksPrior) {
      inputSksPrior.value = this.data.completedSksPrior;
      inputSksPrior.addEventListener('input', (e) => {
        this.data.completedSksPrior = parseInt(e.target.value, 10) || 0;
        this.calculateAndRefresh();
      });
    }
  },

  render() {
    const tbody = document.getElementById('grades-table-body');
    if (!tbody) return;

    tbody.innerHTML = '';
    (this.data.courses || []).forEach((c, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <input type="text" class="form-control-compact course-name-input" value="${c.name || ''}" placeholder="Nama Mata Kuliah" data-idx="${idx}">
        </td>
        <td>
          <input type="number" min="1" max="6" class="form-control-compact course-sks-input" value="${c.sks || 3}" data-idx="${idx}">
        </td>
        <td>
          <select class="form-control-compact course-grade-select" data-idx="${idx}">
            ${Object.keys(this.gradeScale).map((g) => `<option value="${g}" ${g === (c.grade || 'A') ? 'selected' : ''}>${g} (${this.gradeScale[g].toFixed(1)})</option>`).join('')}
          </select>
        </td>
        <td class="course-score-display text-bold text-primary">${(c.score || 4.0).toFixed(1)}</td>
        <td class="course-mutu-display text-bold">${((c.sks || 3) * (c.score || 4.0)).toFixed(1)}</td>
        <td>
          <button type="button" class="btn btn-icon btn-sm btn-danger btn-delete-course" data-idx="${idx}" title="Hapus Matkul">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Attach row events
    tbody.querySelectorAll('.course-name-input').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = e.target.getAttribute('data-idx');
        this.data.courses[idx].name = e.target.value;
      });
    });

    tbody.querySelectorAll('.course-sks-input').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = e.target.getAttribute('data-idx');
        const val = parseInt(e.target.value, 10) || 0;
        this.data.courses[idx].sks = val;
        this.calculateAndRefresh();
      });
    });

    tbody.querySelectorAll('.course-grade-select').forEach((el) => {
      el.addEventListener('change', (e) => {
        const idx = e.target.getAttribute('data-idx');
        const gradeLetter = e.target.value;
        const score = this.gradeScale[gradeLetter] || 0;
        this.data.courses[idx].grade = gradeLetter;
        this.data.courses[idx].score = score;
        this.calculateAndRefresh();
      });
    });

    tbody.querySelectorAll('.btn-delete-course').forEach((el) => {
      el.addEventListener('click', (e) => {
        const idx = e.currentTarget.getAttribute('data-idx');
        this.data.courses.splice(idx, 1);
        this.render();
        this.calculateAndRefresh();
      });
    });

    this.calculateAndRefresh();
  },

  addCourseRow() {
    const newCourse = {
      id: 'c-' + Date.now(),
      code: 'IF' + Math.floor(1000 + Math.random() * 9000),
      name: 'Mata Kuliah Baru',
      sks: 3,
      grade: 'A',
      score: 4.0
    };
    this.data.courses.push(newCourse);
    this.render();
  },

  calculateAndRefresh() {
    let semesterSks = 0;
    let semesterMutu = 0;

    // Update row mutu displays
    const tbody = document.getElementById('grades-table-body');
    if (tbody) {
      const rows = tbody.querySelectorAll('tr');
      this.data.courses.forEach((c, idx) => {
        const sks = Number(c.sks) || 0;
        const score = Number(c.score) || 0;
        const mutu = sks * score;

        semesterSks += sks;
        semesterMutu += mutu;

        if (rows[idx]) {
          const scoreDisplay = rows[idx].querySelector('.course-score-display');
          const mutuDisplay = rows[idx].querySelector('.course-mutu-display');
          if (scoreDisplay) scoreDisplay.textContent = score.toFixed(1);
          if (mutuDisplay) mutuDisplay.textContent = mutu.toFixed(1);
        }
      });
    }

    // Hitung IPS (Semester Ini)
    const ips = semesterSks > 0 ? (semesterMutu / semesterSks) : 0.00;

    // Hitung Proyeksi IPK Kumulatif Akhir
    const priorSks = Number(this.data.completedSksPrior) || 0;
    const priorIpk = Number(this.data.ipkPrior) || 0;
    const priorMutu = priorSks * priorIpk;

    const totalCumulativeSks = priorSks + semesterSks;
    const totalCumulativeMutu = priorMutu + semesterMutu;
    const projectedIpk = totalCumulativeSks > 0 ? (totalCumulativeMutu / totalCumulativeSks) : 0.00;

    // Update UI Displays
    const ipsDisplay = document.getElementById('display-ips-sim');
    const ipsStatus = document.getElementById('display-ips-status');
    const ipkDisplay = document.getElementById('display-ipk-proj');
    const ipkPredicate = document.getElementById('display-ipk-predicate');
    const totalSksFooter = document.getElementById('calc-total-sks');
    const totalMutuFooter = document.getElementById('calc-total-mutu');

    if (ipsDisplay) ipsDisplay.textContent = ips.toFixed(2);
    if (ipkDisplay) ipkDisplay.textContent = projectedIpk.toFixed(2);
    if (totalSksFooter) totalSksFooter.textContent = semesterSks;
    if (totalMutuFooter) totalMutuFooter.textContent = semesterMutu.toFixed(1);

    if (ipsStatus) {
      if (ips >= 3.8) ipsStatus.textContent = 'Istimewa / Target Tercapai ✨';
      else if (ips >= 3.5) ipsStatus.textContent = 'Sangat Memuaskan';
      else if (ips >= 3.0) ipsStatus.textContent = 'Memuaskan';
      else ipsStatus.textContent = 'Perlu Ditingkatkan';
    }

    if (ipkPredicate) {
      if (projectedIpk >= 3.8) {
        ipkPredicate.textContent = 'Cum Laude 🎓';
        ipkPredicate.className = 'gpa-badge-status predicate-cumlaude';
      } else if (projectedIpk >= 3.5) {
        ipkPredicate.textContent = 'Sangat Memuaskan 🌟';
        ipkPredicate.className = 'gpa-badge-status text-primary';
      } else {
        ipkPredicate.textContent = 'Memuaskan 👍';
        ipkPredicate.className = 'gpa-badge-status text-muted';
      }
    }

    // ====================================================================
    // UPDATE TARGET KELULUSAN SKS
    // ====================================================================
    const targetSks = this.data.targetSks || 144;
    const remainingSks = Math.max(0, targetSks - totalCumulativeSks);
    const percentage = Math.min(100, (totalCumulativeSks / targetSks) * 100);
    const remainingSemesters = Math.ceil(remainingSks / 20);

    const valSksCompleted = document.getElementById('val-sks-completed');
    const valSksTarget = document.getElementById('val-sks-target');
    const valSksRemaining = document.getElementById('val-sks-remaining');
    const valSemesterRemaining = document.getElementById('val-semester-remaining');
    const ratioText = document.getElementById('progress-sks-ratio');
    const fillBar = document.getElementById('progress-sks-fill');
    const gaugeText = document.getElementById('sks-percentage-text');
    const gaugeCircle = document.getElementById('sks-circular-gauge');

    if (valSksCompleted) valSksCompleted.textContent = totalCumulativeSks;
    if (valSksTarget) valSksTarget.textContent = targetSks;
    if (valSksRemaining) valSksRemaining.textContent = remainingSks;
    if (valSemesterRemaining) valSemesterRemaining.textContent = remainingSemesters;
    if (ratioText) ratioText.textContent = `${totalCumulativeSks} / ${targetSks} SKS (${percentage.toFixed(1)}%)`;
    if (fillBar) fillBar.style.width = `${percentage}%`;
    if (gaugeText) gaugeText.textContent = `${percentage.toFixed(0)}%`;

    if (gaugeCircle) {
      const deg = (percentage / 100) * 360;
      gaugeCircle.style.background = `conic-gradient(var(--primary) ${deg}deg, rgba(255, 255, 255, 0.08) ${deg}deg)`;
    }
  },

  async saveData() {
    try {
      const res = await fetch('/api/grades', {
        method: 'POST',
        headers: window.getAuthHeaders ? window.getAuthHeaders() : { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.data)
      });
      const json = await res.json();
      if (json.success) {
        window.showToast?.('Konfigurasi simulasi IPK & Target SKS berhasil disimpan!', 'success');
      }
    } catch (err) {
      console.error('Error saving grades:', err);
      window.showToast?.('Gagal menyimpan konfigurasi nilai.', 'danger');
    }
  },

  resetToDefaults() {
    this.data.courses = [
      { id: 'c-1', code: 'IF3201', name: 'Pemrograman Web Lanjut', sks: 3, grade: 'A', score: 4.0 },
      { id: 'c-2', code: 'IF3202', name: 'Basis Data Lanjut', sks: 3, grade: 'A', score: 4.0 },
      { id: 'c-3', code: 'IF3203', name: 'Kecerdasan Buatan', sks: 3, grade: 'B+', score: 3.5 },
      { id: 'c-4', code: 'IF3204', name: 'Sistem Terdistribusi', sks: 3, grade: 'A', score: 4.0 }
    ];
    this.render();
  }
};

document.addEventListener('DOMContentLoaded', () => {
  window.gradesManager.init();
});

