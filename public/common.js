'use strict';
const app = document.getElementById('app');

// Elemente ohne innerHTML bauen (schützt vor eingeschleustem HTML in Namen und Fragen)
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}
// Eigene SVG-Symbole (Linienstil, nehmen Textfarbe und -größe an)
const ICONS = {
  flame: 'M12 22c4 0 7-2.8 7-6.8 0-3-1.8-5.2-3.600-7.2-.4 1.5-1.2 2.500-2.3 3C13.500 7.500 12 4.200 9.500 2c.2 3.800-4.500 7-4.500 13.200C5 19.200 8 22 12 22Zm0 0c-1.800 0-3-1.200-3-3 0-2 1.700-3 3-4.800 1.300 1.800 3 2.800 3 4.800 0 1.800-1.200 3-3 3Z',
  crown: 'M3 7l4.500 4L12 4l4.500 7L21 7l-2 11H5L3 7Zm2 14h14',
  medal: 'M8 2l4 7 4-7M12 9a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13Zm0 3.500v6',
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 3v4m-5 3h10m-8 0 1-3h4l1 3',
  star: 'M12 3l2.800 5.700 6.200.9-4.500 4.400 1.100 6.200-5.600-2.900-5.600 2.900 1.100-6.200L3 9.600l6.200-.9L12 3Z',
  rocket: 'M5 15l-2 6 6-2m-1-9H5l-2 4 5 1m6 6v3l-4 2-1-5m-1-5c2-6 7-9 13-9 0 6-3 11-9 13l-4-4Zm7-3h.01',
  drum: 'M4 10c0-1.700 3.600-3 8-3s8 1.300 8 3-3.600 3-8 3-8-1.300-8-3Zm0 0v7c0 1.700 3.600 3 8 3s8-1.300 8-3v-7M3 2l7 6m11-6-7 6',
  palette: 'M12 3a9 9 0 1 0 0 18c1.500 0 2-1 2-2s-1-1.500-1-2.500 1-1.500 2-1.500h2a4 4 0 0 0 4-4c0-4.500-4-8-9-8ZM7.500 11h.01M10 7h.01M15 7h.01',
  lock: 'M5 11h14v10H5V11Zm3 0V7a4 4 0 0 1 8 0v4',
  unlock: 'M5 11h14v10H5V11Zm3 0V7a4 4 0 0 1 7.700-1.500',
  keyboard: 'M2 6h20v12H2V6Zm4 4h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10',
  check: 'M4 12.500l5 5L20 6.500',
  cross: 'M6 6l12 12M18 6 6 18',
  up: 'M12 19V5m-6 6 6-6 6 6',
  down: 'M12 5v14m-6-6 6 6 6-6',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
};
function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon i-${name} ${cls}`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
const show = (...nodes) => app.replaceChildren(...nodes.flat().filter(Boolean));

// Verbindung mit automatischem Wiederaufbau
function connect(onOpen, onMessage) {
  let ws;
  const banner = h('div', { class: 'offline', hidden: true }, 'Verbindung wird wiederhergestellt …');
  document.body.append(banner);
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => { banner.hidden = true; loadTheme(); onOpen(); };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'theme') loadTheme(); else onMessage(m);
    };
    ws.onclose = () => { banner.hidden = false; setTimeout(open, 1000); };
  };
  open();
  return (msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
}

// Countdown läuft lokal ab der vom Server gemeldeten Restzeit (Uhrzeit der Geräte ist egal)
let ticker;
function countdown(ms, total, onSecond) {
  clearInterval(ticker);
  const num = h('span');
  const el = h('div', { class: 'timer', role: 'timer' }, num);
  const end = performance.now() + ms;
  let shown;
  const tick = () => {
    const left = Math.max(0, end - performance.now());
    const sec = Math.ceil(left / 1000);
    el.style.setProperty('--p', Math.min(1, left / total));
    if (sec === shown) return;
    if (shown !== undefined && sec > 0 && onSecond) onSecond(sec);
    shown = sec;
    num.textContent = sec;
    num.className = 'beat';
    void num.offsetWidth; // Animation neu starten
    el.classList.toggle('urgent', sec <= 5);
  };
  tick();
  ticker = setInterval(tick, 50);
  return el;
}
function timebar(ms, total) {
  const fill = h('div');
  fill.style.setProperty('--from', Math.min(1, ms / total));
  fill.style.animationDuration = `${ms}ms`;
  return h('div', { class: 'timebar' }, fill);
}
// Zahl hochzählen
function countUp(el, from, to, ms = 900) {
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms);
    el.textContent = Math.round(from + (to - from) * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  };
  el.textContent = from;
  requestAnimationFrame(step);
  return el;
}
function confetti(n = 80) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#ffd166', '#7b3fb5', '#19a3bd', '#e8590c', '#e0409a', '#fff'];
  const box = h('div', { class: 'confetti', 'aria-hidden': 'true' });
  for (let i = 0; i < n; i++) {
    const bit = h('i');
    bit.style.left = `${Math.random() * 100}%`;
    bit.style.background = colors[i % colors.length];
    bit.style.animationDelay = `${Math.random() * 1.2}s`;
    bit.style.animationDuration = `${2.2 + Math.random() * 2}s`;
    box.append(bit);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 6000);
}
// Gestaltung (vom Moderator eingestellt, gilt für alle)
let theme = { title: 'OpenHoot', sound: true };
const PRESETS = { nacht: 'Nacht', aurora: 'Aurora', sunset: 'Abendrot', wald: 'Wald', hell: 'Hell', quizshow: 'Quizshow' };
function applyTheme(t) {
  theme = t;
  const root = document.documentElement;
  root.dataset.preset = t.preset;
  root.style.setProperty('--accent', t.accent);
  t.colors.forEach((c, i) => root.style.setProperty(`--a${i}`, c));
  document.body.classList.toggle('nomotion', !t.motion);
  document.body.classList.toggle('has-image', Boolean(t.image));
  document.querySelector('.wallpaper').style.backgroundImage = t.image ? `url("${t.image}")` : '';
  for (const logo of document.querySelectorAll('.logo')) logo.textContent = t.title;
}
async function loadTheme() {
  try { applyTheme(await (await fetch('/settings')).json()); } catch { /* Standard bleibt */ }
}
document.body.prepend(
  h('div', { class: 'wallpaper', 'aria-hidden': 'true' }),
  h('div', { class: 'floaters', 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
);
