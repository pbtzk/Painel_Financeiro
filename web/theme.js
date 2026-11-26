(() => {
  const root = document.documentElement;
  const toggle = document.getElementById('themeToggle');
  const icon = document.getElementById('themeIcon');
  const label = document.getElementById('themeLabel');
  const themeColor = document.querySelector('meta[name="theme-color"]');
  function apply(theme) {
    const dark = theme !== 'light';
    root.dataset.theme = dark ? 'dark' : 'light';
    toggle.setAttribute('aria-pressed', String(dark));
    toggle.setAttribute('aria-label', dark ? 'Ativar modo claro' : 'Ativar modo noturno');
    toggle.title = dark ? 'Ativar modo claro' : 'Ativar modo noturno';
    icon.textContent = dark ? '☀' : '☾';
    label.textContent = dark ? 'Modo claro' : 'Modo noturno';
    themeColor.setAttribute('content', dark ? '#121016' : '#f7f7fa');
  }
  apply(root.dataset.theme);
  toggle.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    apply(next);
    try { localStorage.setItem('meu-resumo-theme', next); } catch {}
  });
})();
