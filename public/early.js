'use strict';
// Loaded in the head, before a form can be seen. Without it, a press on Join while the
// other scripts are still loading would be lost. The page's own script sets `appReady`
// and picks the press up from here. (The sign-in forms are hidden until theirs loads.)
window.earlyJoin = { appReady: false, tapped: false };

// "Connecting…" on a form's button, until the server has answered.
window.showConnecting = (buttonId, on) => {
  const button = document.getElementById(buttonId);
  if (on === !!button.dataset.label) return;
  if (on) {
    button.dataset.label = button.textContent;
    button.textContent = 'Connecting…';
    button.setAttribute('aria-disabled', 'true');
  } else {
    button.textContent = button.dataset.label;
    button.removeAttribute('aria-disabled');
    delete button.dataset.label;
  }
};

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'joinForm') return;
  e.preventDefault();
  if (window.earlyJoin.appReady) return;
  window.earlyJoin.tapped = true;
  window.showConnecting('joinBtn', true);
  document.getElementById('live').textContent = 'Connecting…';
});
