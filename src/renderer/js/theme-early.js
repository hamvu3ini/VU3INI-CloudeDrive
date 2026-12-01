// Apply the saved theme before first paint (no flash).
try { const t = localStorage.getItem('cloudedrive.theme'); if (t) document.documentElement.dataset.theme = t } catch { /* ignore */ }
