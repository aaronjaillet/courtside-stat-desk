// Courtside access PIN: when the Courtside computer has a PIN set (Setup › Access PIN), other devices unlock once here.
// Pages that control the game (stats screen, UNO page) ask right away; others ask the first time a change is refused.
(function () {
  const realFetch = window.fetch.bind(window);
  let box = null, waiting = false;
  const css = `#csLock{position:fixed;inset:0;z-index:99999;background:rgba(8,10,16,.94);display:flex;align-items:center;justify-content:center;font-family:Inter,system-ui,sans-serif;color:#fff}
#csLock form{width:min(360px,86vw);display:flex;flex-direction:column;gap:14px;text-align:center}
#csLock h2{margin:0;font-size:24px}#csLock p{margin:0;color:#c9cdd2;font-size:15px;line-height:1.4}
#csLock input{font-size:34px;letter-spacing:.4em;text-align:center;padding:12px;border-radius:12px;border:2px solid #3a3f4a;background:#151821;color:#fff}
#csLock button{font-size:18px;font-weight:700;padding:14px;border:0;border-radius:12px;background:#eceef0;color:#111214}
#csLock .err{color:#ff8a80;min-height:20px;font-size:15px}`;
  function show() {
    if (box) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    box = document.createElement('div'); box.id = 'csLock';
    box.innerHTML = `<form><h2>Enter the Courtside PIN</h2><p>This device needs the PIN once. Ask whoever runs Courtside, or find it in Setup on the Courtside computer.</p>
      <label for="csPin" style="position:absolute;left:-9999px">PIN</label><input id="csPin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" required>
      <button type="submit">Unlock</button><div class="err" role="alert"></div></form>`;
    document.body.appendChild(box);
    const f = box.querySelector('form'), inp = box.querySelector('input'), err = box.querySelector('.err');
    setTimeout(() => inp.focus(), 50);
    f.onsubmit = async e => {
      e.preventDefault(); err.textContent = '';
      try {
        const r = await realFetch('/api/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: inp.value }) });
        const j = await r.json();
        if (j.ok) { box.remove(); box = null; window.dispatchEvent(new Event('courtside-unlocked')); return; }
        err.textContent = j.error || 'Wrong PIN'; inp.value = ''; inp.focus();
      } catch { err.textContent = "Can't reach Courtside. Check the WiFi and try again."; }
    };
  }
  window.fetch = async function (input, init) {
    const r = await realFetch(input, init);
    if (r.status === 401) {
      const url = String(typeof input === 'string' ? input : input.url || '');
      if (!/\/api\/unlock/.test(url)) show();
    }
    return r;
  };
  window.courtsideLock = { show };
  if (document.documentElement.dataset.lock === 'early') {
    realFetch('/api/auth', { cache: 'no-store' }).then(r => r.json()).then(a => { if (a.required && !a.ok) (document.body ? show() : addEventListener('DOMContentLoaded', show)); }).catch(() => {});
  }
})();
