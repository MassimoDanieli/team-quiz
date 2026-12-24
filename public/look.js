'use strict';
// How the game looks, on the player page and the big screen. The host chooses; the join
// form is always Maths primer, because it doesn't know the game yet. The looks
// themselves are in play.css: here only their name is put on the page, once their
// lettering is there, so that everything changes in one go.
// Loaded in the head: after a refresh the page starts in the look it had.
window.gameLook = (() => {
  // Names of our own: with a font's real name, a copy installed on the computer would
  // count as loaded, and the page would be measured before ours is there.
  const FONTS = { primer: 'Quiz Andika', 'road-sign': 'Quiz Overpass', plain: 'Quiz Inter' };
  const WAIT = 3000; // on a slow network: the look then comes first, its font later
  const root = document.documentElement;
  const theme = document.querySelector('meta[name="theme-color"]');
  let shown = 'primer';
  let wanted = 'primer';
  let whenShown = null;
  let turn = 0; // a newer change makes an older one stop
  let asked = ''; // the look whose lettering was asked for last

  function draw(name) {
    shown = name;
    if (name === 'primer') delete root.dataset.look;
    else root.dataset.look = name;
    theme.content = getComputedStyle(root).getPropertyValue('--bar').trim();
  }

  // The first name is enough: the others are what stands in for it.
  const faces = (name) => [400, 700].map((weight) => `${weight} 1em '${FONTS[name]}'`);

  // Calls `then` as soon as the page looks like that: at once if it already does.
  function change(name, then = () => {}) {
    if (!Object.hasOwn(FONTS, name)) name = wanted;
    whenShown = then;
    if (name === wanted && shown !== wanted) return; // on its way
    wanted = name;
    const mine = ++turn;
    const show = () => {
      if (mine !== turn) return;
      const isNew = shown !== name;
      if (isNew) draw(name);
      const now = whenShown;
      whenShown = null;
      if (isNew) api.onChange();
      if (now) now();
    };
    const ready = faces(name).every((face) => document.fonts.check(face));
    if (shown === name || ready) show();
    if (ready || (shown === name && asked === name)) return;
    asked = name;
    const late = setTimeout(show, WAIT);
    Promise.allSettled(faces(name).map((face) => document.fonts.load(face))).then(() => {
      clearTimeout(late);
      if (shown !== name) show();
    });
  }

  // The stand-in was of another size: fit again whenever a font of this look comes in.
  document.fonts.addEventListener('loadingdone', (e) => {
    if (e.fontfaces.some((face) => face.family.includes(FONTS[shown]))) api.onChange();
  });

  // Gets the lettering of a look that is about to be used.
  function prepare(name) {
    if (Object.hasOwn(FONTS, name)) faces(name).forEach((face) => document.fonts.load(face));
  }

  // Back to the join form.
  function reset() {
    turn++;
    whenShown = null;
    wanted = 'primer';
    if (shown !== 'primer') draw('primer');
    sessionStorage.removeItem('quizLook');
  }

  // For a refresh. With a password the form comes back first, so nothing is kept.
  function remember(code, name, hasPassword) {
    if (hasPassword || !Object.hasOwn(FONTS, name)) return;
    sessionStorage.setItem('quizLook', JSON.stringify([code, name]));
  }

  const [code, name] = JSON.parse(sessionStorage.getItem('quizLook') || '[]');
  // The game this page goes back to by itself: see app.js and spectateapp.js.
  const back = document.querySelector('link[href="/spectate.css"]')
    ? new URLSearchParams(location.search).get('room')
    : sessionStorage.getItem('quizRoomCode');
  if (code && code === back && Object.hasOwn(FONTS, name)) {
    wanted = name;
    draw(name);
  }

  const api = { change, prepare, reset, remember, onChange() {} };
  return api;
})();
