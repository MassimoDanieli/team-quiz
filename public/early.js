'use strict';
// Loaded in the head, before the form can be seen. Without it, a tap on Join while
// the other scripts are still loading makes the browser reload the page and lose the
// code and the name. app.js sets `appReady` and picks the tap up from here.
window.earlyJoin = { appReady: false, tapped: false };
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'joinForm') return;
  e.preventDefault();
  if (window.earlyJoin.appReady) return;
  window.earlyJoin.tapped = true;
  document.getElementById('joinBtn').textContent = 'Connecting…';
  document.getElementById('joinBtn').setAttribute('aria-disabled', 'true');
  document.getElementById('live').textContent = 'Connecting…';
});
