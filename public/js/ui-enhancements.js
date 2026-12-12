/**
 * ====================================================================
 * ACADIX UI ENHANCEMENTS (ui-enhancements.js)
 * 1. Global Custom Confirm Modal (menggantikan window.confirm bawaan)
 * 2. Universal Custom Responsive Select / Mobile Bottom-Sheet
 * ====================================================================
 */

(function () {
  // ==================================================================
  // 1. GLOBAL CUSTOM CONFIRMATION MODAL
  // ==================================================================
  window.showConfirmModal = function ({
    title = 'Konfirmasi',
    message = 'Apakah Anda yakin ingin melanjutkan tindakan ini?',
    confirmText = 'Ya, Hapus',
    cancelText = 'Batal',
    iconClass = 'fa-solid fa-trash-can',
    danger = true,
    onConfirm = null
  } = {}) {
    const modal = document.getElementById('ai-confirm-modal');
    const titleEl = document.getElementById('ai-confirm-title');
    const msgEl = document.getElementById('ai-confirm-message');
    const cancelBtn = document.getElementById('btn-ai-confirm-cancel');
    const okBtn = document.getElementById('btn-ai-confirm-ok');
    const iconWrap = modal ? modal.querySelector('.ai-confirm-icon') : null;
    const backdrop = modal ? modal.querySelector('.ai-confirm-backdrop') : null;

    if (!modal || !okBtn || !cancelBtn) {
      if (window.confirm(`${title}\n\n${message}`)) {
        onConfirm?.();
      }
      return;
    }

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    cancelBtn.textContent = cancelText;
    okBtn.textContent = confirmText;
    okBtn.className = danger ? 'btn btn-sm btn-danger' : 'btn btn-sm btn-primary';

    if (iconWrap) {
      iconWrap.innerHTML = `<i class="${iconClass}"></i>`;
      iconWrap.style.color = danger ? '#ef4444' : 'var(--primary-color, #3b82f6)';
    }

    modal.style.display = 'flex';
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const closeModal = () => {
      modal.style.display = 'none';
      const detailModal = document.getElementById('ai-history-detail-modal');
      const detailOpen = detailModal && detailModal.style.display !== 'none';
      document.body.style.overflow = detailOpen ? 'hidden' : (prevOverflow === 'hidden' ? '' : prevOverflow);
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      if (backdrop) backdrop.onclick = null;
    };

    cancelBtn.onclick = closeModal;
    if (backdrop) backdrop.onclick = closeModal;
    okBtn.onclick = async () => {
      closeModal();
      if (typeof onConfirm === 'function') {
        await onConfirm();
      }
    };
  };

  // ==================================================================
  // 2. UNIVERSAL CUSTOM RESPONSIVE SELECT (DESKTOP POPOVER + MOBILE SHEET)
  // ==================================================================
  const AcadixSelect = {
    activeSelect: null,
    activeWrap: null,
    popoverEl: null,
    sheetOverlayEl: null,

    init() {
      this.createFloatingContainers();
      this.enhanceAll(document);
      this.observeDOM();

      document.addEventListener('click', (e) => {
        if (!e.target.closest('.acadix-select-wrap') && !e.target.closest('.acadix-select-popover')) {
          this.closePopover();
        }
      });

      window.addEventListener('resize', () => this.closeAll());
      window.addEventListener('scroll', (e) => {
        if (this.popoverEl && this.popoverEl.style.display === 'block') {
          if (!e.target.closest?.('.acadix-select-popover')) {
            this.closePopover();
          }
        }
      }, true);
    },

    createFloatingContainers() {
      if (!document.getElementById('acadix-select-popover')) {
        const pop = document.createElement('div');
        pop.id = 'acadix-select-popover';
        pop.className = 'acadix-select-popover';
        pop.style.display = 'none';
        document.body.appendChild(pop);
        this.popoverEl = pop;
      } else {
        this.popoverEl = document.getElementById('acadix-select-popover');
      }

      if (!document.getElementById('acadix-select-sheet-overlay')) {
        const overlay = document.createElement('div');
        overlay.id = 'acadix-select-sheet-overlay';
        overlay.className = 'acadix-select-sheet-overlay';
        overlay.style.display = 'none';
        overlay.innerHTML = `
          <div class="acadix-select-sheet-backdrop"></div>
          <div class="acadix-select-sheet" role="dialog" aria-modal="true">
            <div class="acadix-select-sheet-handle"></div>
            <div class="acadix-select-sheet-header">
              <span class="acadix-select-sheet-title">Pilih Opsi</span>
              <button type="button" class="btn btn-icon btn-sm btn-ghost acadix-select-sheet-close" aria-label="Tutup">
                <i class="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div class="acadix-select-sheet-list"></div>
          </div>
        `;
        document.body.appendChild(overlay);
        this.sheetOverlayEl = overlay;

        overlay.querySelector('.acadix-select-sheet-backdrop').addEventListener('click', () => this.closeSheet());
        overlay.querySelector('.acadix-select-sheet-close').addEventListener('click', () => this.closeSheet());
      } else {
        this.sheetOverlayEl = document.getElementById('acadix-select-sheet-overlay');
      }
    },

    enhanceAll(root = document) {
      const selects = root.querySelectorAll ? root.querySelectorAll('select') : [];
      selects.forEach((sel) => this.enhance(sel));
    },

    enhance(selectEl) {
      if (!selectEl || selectEl.tagName !== 'SELECT') return;
      if (selectEl.dataset.acadixEnhanced === '1') {
        this.syncTriggerText(selectEl);
        return;
      }

      selectEl.dataset.acadixEnhanced = '1';
      selectEl.classList.add('acadix-native-select-hidden');
      selectEl.tabIndex = -1;

      const wrap = document.createElement('div');
      wrap.className = 'acadix-select-wrap';
      if (selectEl.classList.contains('form-control-compact')) {
        wrap.classList.add('compact');
      }

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'acadix-select-trigger';
      trigger.setAttribute('aria-haspopup', 'listbox');
      trigger.innerHTML = `
        <span class="acadix-select-label"></span>
        <i class="fa-solid fa-chevron-down acadix-select-arrow"></i>
      `;

      wrap.appendChild(trigger);
      selectEl.parentNode.insertBefore(wrap, selectEl.nextSibling);
      selectEl._acadixWrap = wrap;

      this.syncTriggerText(selectEl);

      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (selectEl.disabled) return;
        this.openFor(selectEl, wrap);
      });

      selectEl.addEventListener('change', () => {
        this.syncTriggerText(selectEl);
      });

      // Observe option changes (e.g., #ai-file-selector populated via JS)
      const optObserver = new MutationObserver(() => {
        this.syncTriggerText(selectEl);
      });
      optObserver.observe(selectEl, { childList: true, subtree: true, characterData: true });
    },

    syncTriggerText(selectEl) {
      const wrap = selectEl._acadixWrap;
      if (!wrap) return;
      const labelEl = wrap.querySelector('.acadix-select-label');
      if (!labelEl) return;
      const selectedOpt = selectEl.options[selectEl.selectedIndex] || selectEl.options[0];
      const text = selectedOpt ? selectedOpt.textContent.trim() : '-- Pilih --';
      labelEl.textContent = text;
      labelEl.title = text;
      wrap.classList.toggle('disabled', Boolean(selectEl.disabled));
    },

    getSheetTitle(selectEl) {
      if (selectEl.id === 'ai-file-selector') return 'Pilih Berkas Kuliah';
      if (selectEl.id === 'filter-course-files') return 'Filter Mata Kuliah';
      if (selectEl.id === 'input-file-type') return 'Jenis Berkas';
      if (selectEl.id === 'ai-quiz-count') return 'Jumlah Soal Latihan';
      if (selectEl.id === 'ai-quiz-difficulty') return 'Tingkat Kesulitan';
      if (selectEl.id === 'event-type') return 'Kategori Jadwal';
      if (selectEl.id === 'task-priority') return 'Prioritas Tugas';
      if (selectEl.classList.contains('course-grade-select')) return 'Pilih Target Nilai';
      return 'Pilih Opsi';
    },

    openFor(selectEl, wrap) {
      if (window.innerWidth < 640) {
        this.openSheet(selectEl);
      } else {
        if (this.activeSelect === selectEl && this.popoverEl.style.display === 'block') {
          this.closePopover();
        } else {
          this.openPopover(selectEl, wrap);
        }
      }
    },

    buildOptionsHtml(selectEl) {
      return Array.from(selectEl.options).map((opt, idx) => {
        const isSelected = idx === selectEl.selectedIndex;
        const isDisabled = opt.disabled;
        const safeText = opt.textContent.trim()
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `
          <button type="button" class="acadix-select-option ${isSelected ? 'selected' : ''}" data-index="${idx}" ${isDisabled ? 'disabled' : ''}>
            <span class="acadix-select-option-text">${safeText}</span>
            ${isSelected ? '<i class="fa-solid fa-check acadix-select-check"></i>' : ''}
          </button>
        `;
      }).join('');
    },

    selectOption(selectEl, idx) {
      if (!selectEl || idx < 0 || idx >= selectEl.options.length) return;
      selectEl.selectedIndex = idx;
      this.syncTriggerText(selectEl);
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      this.closeAll();
    },

    openPopover(selectEl, wrap) {
      this.closeSheet();
      this.activeSelect = selectEl;
      this.activeWrap = wrap;

      const pop = this.popoverEl;
      pop.innerHTML = this.buildOptionsHtml(selectEl);
      pop.style.display = 'block';

      const rect = wrap.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const desiredWidth = Math.min(Math.max(rect.width, 130), vw - 24);

      pop.style.width = `${desiredWidth}px`;
      pop.style.maxWidth = `${vw - 24}px`;

      let left = rect.left;
      if (left + desiredWidth > vw - 12) {
        left = Math.max(12, vw - desiredWidth - 12);
      }

      const popHeight = Math.min(pop.scrollHeight, 260);
      const spaceBelow = vh - rect.bottom - 12;
      const top = spaceBelow >= Math.min(popHeight, 160)
        ? rect.bottom + 4
        : Math.max(12, rect.top - popHeight - 4);

      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;

      wrap.classList.add('open');

      pop.querySelectorAll('.acadix-select-option').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = parseInt(btn.getAttribute('data-index'), 10);
          this.selectOption(selectEl, idx);
        });
      });
    },

    openSheet(selectEl) {
      this.closePopover();
      this.activeSelect = selectEl;
      const overlay = this.sheetOverlayEl;
      if (!overlay) return;

      overlay.querySelector('.acadix-select-sheet-title').textContent = this.getSheetTitle(selectEl);
      const list = overlay.querySelector('.acadix-select-sheet-list');
      list.innerHTML = this.buildOptionsHtml(selectEl);

      list.querySelectorAll('.acadix-select-option').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.getAttribute('data-index'), 10);
          this.selectOption(selectEl, idx);
        });
      });

      overlay.style.display = 'flex';
      document.body.style.overflow = 'hidden';
    },

    closePopover() {
      if (this.popoverEl) this.popoverEl.style.display = 'none';
      if (this.activeWrap) this.activeWrap.classList.remove('open');
      this.activeWrap = null;
    },

    closeSheet() {
      if (this.sheetOverlayEl && this.sheetOverlayEl.style.display !== 'none') {
        this.sheetOverlayEl.style.display = 'none';
        const detailModal = document.getElementById('ai-history-detail-modal');
        const detailOpen = detailModal && detailModal.style.display !== 'none';
        document.body.style.overflow = detailOpen ? 'hidden' : '';
      }
    },

    closeAll() {
      this.closePopover();
      this.closeSheet();
      this.activeSelect = null;
    },

    observeDOM() {
      let scanTimer = null;
      const observer = new MutationObserver((mutations) => {
        let shouldScan = false;
        for (const m of mutations) {
          if (m.target && m.target.closest && m.target.closest('.acadix-select-wrap, .acadix-select-popover, .acadix-select-sheet-overlay')) {
            continue;
          }
          if (m.addedNodes && m.addedNodes.length > 0) {
            shouldScan = true;
            break;
          }
        }
        if (shouldScan) {
          clearTimeout(scanTimer);
          scanTimer = setTimeout(() => this.enhanceAll(document), 40);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  };

  window.AcadixSelect = AcadixSelect;

  document.addEventListener('DOMContentLoaded', () => {
    AcadixSelect.init();
  });
})();
