document.addEventListener('DOMContentLoaded', () => {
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

  // Demo quick-fill buttons on Login page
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
});
