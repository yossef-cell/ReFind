document.addEventListener('DOMContentLoaded', () => {
  // 1. Dark Mode Toggle
  const themeToggleBtn = document.getElementById('themeToggleBtn');
  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      document.documentElement.setAttribute('data-bs-theme', next);
      try {
        localStorage.setItem('rf-theme', next);
      } catch {}
    });
  }

  // 2. Dynamic Physical vs Digital Asset Form Sections
  const assetTypeSelect = document.getElementById('assetTypeSelect');
  const reportTypeSelect = document.getElementById('reportTypeSelect');
  const physicalSection = document.getElementById('physicalDetailsSection');
  const digitalSection = document.getElementById('digitalDetailsSection');
  const digitalLostNotice = document.getElementById('digitalLostNotice');

  function syncReportFormSections() {
    if (!assetTypeSelect || !physicalSection || !digitalSection) return;
    const isDigital = assetTypeSelect.value === 'Digital';
    physicalSection.classList.toggle('d-none', isDigital);
    digitalSection.classList.toggle('d-none', !isDigital);

    if (digitalLostNotice && reportTypeSelect) {
      const isDigitalLost = isDigital && reportTypeSelect.value === 'Lost';
      digitalLostNotice.classList.toggle('d-none', !isDigitalLost);
    }
  }

  if (assetTypeSelect) {
    assetTypeSelect.addEventListener('change', syncReportFormSections);
  }
  if (reportTypeSelect) {
    reportTypeSelect.addEventListener('change', syncReportFormSections);
  }
  syncReportFormSections();

  // 3. Demo Quick-Fill Buttons on Login Page
  document.querySelectorAll('[data-demo-email]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const emailInput = document.getElementById('loginEmail');
      const passwordInput = document.getElementById('loginPassword');
      if (emailInput && passwordInput) {
        emailInput.value = btn.getAttribute('data-demo-email') || '';
        passwordInput.value = 'Password123!';
      }
    });
  });

  // 4. Multi-Photo / File Upload Dropzone with Instant Preview
  document.querySelectorAll('[data-rf-upload]').forEach((container) => {
    const input = container.querySelector('input[type="file"]');
    const dropzone = container.querySelector('.rf-upload-zone');
    const previewGrid = container.querySelector('.rf-preview-grid');
    if (!input || !dropzone || !previewGrid) return;

    let selectedFiles = [];

    function syncInputFiles() {
      if (typeof DataTransfer === 'undefined') return;
      const dt = new DataTransfer();
      selectedFiles.forEach((f) => dt.items.add(f));
      input.files = dt.files;
    }

    function renderPreviews() {
      previewGrid.innerHTML = '';
      if (selectedFiles.length === 0) {
        previewGrid.classList.add('d-none');
        return;
      }
      previewGrid.classList.remove('d-none');

      selectedFiles.forEach((file, idx) => {
        const card = document.createElement('div');
        card.className = 'rf-preview-item';

        if (file.type && file.type.startsWith('image/')) {
          const img = document.createElement('img');
          img.className = 'rf-preview-thumb';
          img.alt = file.name;
          const url = URL.createObjectURL(file);
          img.src = url;
          img.onload = () => URL.revokeObjectURL(url);
          card.appendChild(img);
        } else {
          const badge = document.createElement('div');
          badge.className = 'rf-preview-thumb';
          const ext = file.name.includes('.') ? file.name.split('.').pop().toUpperCase() : 'FILE';
          badge.textContent = ext;
          card.appendChild(badge);
        }

        const meta = document.createElement('div');
        meta.className = 'rf-preview-meta';
        const nameEl = document.createElement('div');
        nameEl.className = 'rf-preview-name';
        nameEl.textContent = file.name;
        const sizeEl = document.createElement('div');
        sizeEl.className = 'text-muted rf-tabular';
        sizeEl.textContent = `${Math.max(1, Math.round(file.size / 1024))} KB`;
        meta.appendChild(nameEl);
        meta.appendChild(sizeEl);
        card.appendChild(meta);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'rf-preview-remove';
        removeBtn.setAttribute('aria-label', `Remove ${file.name}`);
        removeBtn.innerHTML = '&times;';
        removeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          selectedFiles.splice(idx, 1);
          syncInputFiles();
          renderPreviews();
        });
        card.appendChild(removeBtn);

        previewGrid.appendChild(card);
      });
    }

    function addFiles(fileList) {
      const incoming = Array.from(fileList || []);
      for (const f of incoming) {
        if (selectedFiles.length >= 5) break;
        selectedFiles.push(f);
      }
      syncInputFiles();
      renderPreviews();
    }

    input.addEventListener('change', () => {
      if (input.files && input.files.length > 0) {
        selectedFiles = Array.from(input.files).slice(0, 5);
        syncInputFiles();
        renderPreviews();
      }
    });

    ['dragenter', 'dragover'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.add('is-dragover');
      });
    });

    ['dragleave', 'drop'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-dragover');
      });
    });

    dropzone.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files) {
        addFiles(e.dataTransfer.files);
      }
    });
  });

  // 5. Image Lightbox Modal on Report / Claim Details
  const lightboxModalEl = document.getElementById('rfImageLightbox');
  const lightboxImg = document.getElementById('rfLightboxImg');
  const lightboxCaption = document.getElementById('rfLightboxCaption');
  const lightboxDownload = document.getElementById('rfLightboxDownload');
  if (lightboxModalEl && lightboxImg && typeof bootstrap !== 'undefined') {
    const modal = new bootstrap.Modal(lightboxModalEl);
    document.querySelectorAll('[data-rf-lightbox-src]').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        const src = trigger.getAttribute('data-rf-lightbox-src') || '';
        const name = trigger.getAttribute('data-rf-lightbox-name') || 'Attachment';
        const dl = trigger.getAttribute('data-rf-lightbox-download') || src;
        lightboxImg.src = src;
        lightboxImg.alt = name;
        if (lightboxCaption) lightboxCaption.textContent = name;
        if (lightboxDownload) lightboxDownload.href = dl;
        modal.show();
      });
    });
  }
});
