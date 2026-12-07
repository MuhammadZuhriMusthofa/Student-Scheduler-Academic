/**
 * ====================================================================
 * PENYIMPANAN BERKAS / TUGAS KULIAH (file-manager.js)
 * ====================================================================
 * Mengelola upload dan pengelompokan materi kuliah, modul, scan KTM,
 * dan berkas tugas berdasarkan mata kuliah.
 * ====================================================================
 */

window.fileManager = {
  files: [],

  async init() {
    await this.fetchFiles();
    this.setupUploadForm();
    this.setupFilter();
  },

  async fetchFiles() {
    try {
      const res = await fetch('/api/files', {
        headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
      });
      const json = await res.json();
      if (res.status === 401) { window.logout?.(); return; }
      this.files = json.data || [];
      this.render();
      this.updateCourseFilterOptions();
      // Update AI file selector setelah files dimuat
      window.aiFileAssistant?.updateFileSelector();
    } catch (err) {
      console.error('Error fetching files:', err);
    }
  },

  setupUploadForm() {
    const form = document.getElementById('form-upload-file');
    const fileInput = document.getElementById('input-course-file');
    const fileLabel = document.getElementById('picked-file-label');

    if (fileInput && fileLabel) {
      fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
          fileLabel.textContent = e.target.files[0].name;
        } else {
          fileLabel.textContent = 'Pilih Dokumen...';
        }
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const courseName = document.getElementById('input-file-course').value.trim();
        const fileType = document.getElementById('input-file-type').value;
        const fileObj = fileInput.files[0];

        if (!fileObj) {
          window.showToast?.('Silakan pilih berkas yang ingin diunggah!', 'warning');
          return;
        }

        const formData = new FormData();
        formData.append('courseFile', fileObj);
        formData.append('courseName', courseName);
        formData.append('fileType', fileType);

        const btnSubmit = document.getElementById('btn-submit-upload');
        if (btnSubmit) btnSubmit.disabled = true;

        try {
          const authToken = window.getAuthHeaders ? window.getAuthHeaders().Authorization : null;
          const headers = authToken ? { Authorization: authToken } : {};
          const res = await fetch('/api/files/upload', {
            method: 'POST',
            headers,
            body: formData
          });

          const data = await res.json();
          if (data.success) {
            form.reset();
            if (fileLabel) fileLabel.textContent = 'Pilih Dokumen...';
            window.showToast?.('Berkas kuliah berhasil diunggah & dikelompokkan!', 'success');
            await this.fetchFiles();
          } else {
            throw new Error(data.message || 'Gagal mengunggah berkas');
          }
        } catch (err) {
          console.error('Upload failed:', err);
          window.showToast?.(`Gagal unggah: ${err.message}`, 'danger');
        } finally {
          if (btnSubmit) btnSubmit.disabled = false;
        }
      });
    }
  },

  setupFilter() {
    const filterSelect = document.getElementById('filter-course-files');
    if (filterSelect) {
      filterSelect.addEventListener('change', (e) => {
        this.render(e.target.value);
      });
    }
  },

  updateCourseFilterOptions() {
    const filterSelect = document.getElementById('filter-course-files');
    if (!filterSelect) return;

    const uniqueCourses = Array.from(new Set(this.files.map((f) => f.course).filter(Boolean)));
    const currentValue = filterSelect.value;

    filterSelect.innerHTML = `<option value="all">Semua Mata Kuliah & Dokumen (${this.files.length})</option>`;
    uniqueCourses.forEach((c) => {
      const count = this.files.filter((f) => f.course === c).length;
      filterSelect.innerHTML += `<option value="${c}" ${c === currentValue ? 'selected' : ''}>${c} (${count})</option>`;
    });
  },

  render(filterCourse = 'all') {
    const container = document.getElementById('files-grid-list');
    if (!container) return;

    let displayList = this.files;
    if (filterCourse && filterCourse !== 'all') {
      displayList = this.files.filter((f) => f.course === filterCourse);
    }

    if (displayList.length === 0) {
      container.innerHTML = `
        <div style="grid-column: 1/-1; text-align: center; padding: 3rem 1rem; color: var(--text-muted);">
          <i class="fa-solid fa-folder-open" style="font-size: 3rem; margin-bottom: 0.8rem; opacity: 0.4;"></i>
          <p>Belum ada berkas untuk mata kuliah ini.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = displayList.map((file) => {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      let iconClass = 'fa-file-lines';
      let iconColor = 'text-primary';

      if (ext === 'pdf') { iconClass = 'fa-file-pdf'; iconColor = 'text-danger'; }
      else if (['doc', 'docx'].includes(ext)) { iconClass = 'fa-file-word'; iconColor = 'text-primary'; }
      else if (['zip', 'rar', '7z'].includes(ext)) { iconClass = 'fa-file-zipper'; iconColor = 'text-warning'; }
      else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) { iconClass = 'fa-file-image'; iconColor = 'text-success'; }

      return `
        <div class="file-card-item">
          <div class="file-item-header">
            <div class="file-type-icon">
              <i class="fa-solid ${iconClass} ${iconColor}"></i>
            </div>
            <div class="file-meta-content">
              <h4 class="file-item-title" title="${file.name}">${file.name}</h4>
              <span class="file-item-course"><i class="fa-solid fa-graduation-cap"></i> ${file.course}</span>
              <div class="file-item-submeta">
                <span>${file.type || 'Dokumen'}</span> • <span>${file.size || 'N/A'}</span> • <span>${file.date}</span>
              </div>
            </div>
          </div>
          <div class="file-item-footer">
            <a href="${file.url}" target="_blank" class="btn btn-secondary btn-sm" download="${file.name}">
              <i class="fa-solid fa-download"></i> Unduh
            </a>
            <button class="btn btn-icon btn-sm btn-danger" onclick="window.fileManager.deleteFile('${file.id}')" title="Hapus Berkas">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');
  },

  deleteFile(id) {
    window.showConfirmModal({
      title: 'Hapus Berkas Kuliah',
      message: 'Yakin ingin menghapus berkas ini dari penyimpanan?',
      confirmText: 'Ya, Hapus',
      iconClass: 'fa-solid fa-trash-can',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/files/${id}`, {
            method: 'DELETE',
            headers: window.getAuthHeaders ? { Authorization: window.getAuthHeaders().Authorization } : {}
          });
          if (res.ok) {
            window.showToast?.('Berkas berhasil dihapus.', 'success');
            await this.fetchFiles();
          }
        } catch (err) {
          console.error('Error deleting file:', err);
        }
      }
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  window.fileManager.init();
});

