'use strict';
let password = sessionStorage.getItem('openhoot-pw') || '';
let game = JSON.parse(sessionStorage.getItem('openhoot-host') || 'null');
let notice = '';
let last = null;
let lobby = null;

const send = connect(
  () => { if (game) send({ t: 'host-resume', ...game }); else if (!document.querySelector('.editor')) library(); },
  (m) => {
    if (m.t === 'hosting') { game = { pin: m.pin, key: m.key }; sessionStorage.setItem('openhoot-host', JSON.stringify(game)); }
    else if (m.t === 'error') { notice = m.error; library(); }
    else if (m.t === 'bye') { leave(m.reason); }
    else if (m.t === 'report') download('ergebnisse.csv', m.csv, 'text/csv');
    else if (m.t === 'player-error') alert(m.error);
    else if (m.t === 'state') render(m);
  },
);
function leave(reason) {
  game = last = null; notice = reason || '';
  sessionStorage.removeItem('openhoot-host');
  library();
}
function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function api(path = '', method = 'GET', body) {
  const res = await fetch('/api/quizzes' + path, { method, headers: { 'x-password': encodeURIComponent(password) }, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

function login() {
  const input = h('input', { type: 'password', placeholder: 'Moderator-Passwort', 'aria-label': 'Moderator-Passwort' });
  show(h('h1', { class: 'logo' }, theme.title), h('form', { class: 'card', onsubmit: (e) => {
    e.preventDefault(); password = input.value; sessionStorage.setItem('openhoot-pw', password); notice = ''; library();
  } }, input, h('button', { class: 'primary' }, 'Anmelden'), notice && h('p', { class: 'error' }, notice)));
}

async function library() {
  clearInterval(ticker);
  if (!password) return login();
  let quizzes;
  try { quizzes = await api(); } catch (e) { notice = e.message; password = ''; return login(); }
  const shuffle = h('input', { type: 'checkbox' });
  const file = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
    try { await api('', 'POST', JSON.parse(await file.files[0].text())); notice = ''; } catch (e) { notice = 'Import fehlgeschlagen: ' + e.message; }
    library();
  } });
  show(h('h1', { class: 'logo' }, theme.title), notice && h('p', { class: 'error' }, notice),
    h('div', { class: 'tools' }, h('button', { class: 'primary', onclick: () => editor() }, '+ Neues Quiz'),
      h('button', { onclick: () => file.click() }, 'Importieren'), h('button', { onclick: designer }, icon('palette'), ' Gestaltung'), h('label', null, shuffle, ' Fragen mischen'), file),
    quizzes.map((q) => h('div', { class: 'card quiz' },
      h('div', null, h('b', null, q.title), h('small', null, `${q.count} Fragen`)),
      h('div', { class: 'tools' },
        h('button', { class: 'primary', onclick: () => { notice = ''; send({ t: 'create', quizId: q.id, password, shuffle: shuffle.checked }); } }, 'Spielen'),
        h('button', { onclick: async () => editor(q.id, await api('/' + q.id)) }, 'Bearbeiten'),
        h('button', { onclick: async () => download(q.title.replace(/[^\p{L}\p{N} _-]/gu, '') + '.json', JSON.stringify(await api('/' + q.id), null, 2), 'application/json') }, 'Export'),
        h('button', { onclick: async () => { if (confirm(`„${q.title}“ löschen?`)) { await api('/' + q.id, 'DELETE'); library(); } } }, 'Löschen')))),
    !quizzes.length && h('p', { class: 'center' }, 'Noch keine Quizze.'));
}

/* ---------- Editor ---------- */
const emptyQuestion = () => ({ type: 'quiz', text: '', time: 20, points: 1, answers: ['', '', '', ''], correct: [0] });

function editor(qid, quiz = { title: '', questions: [emptyQuestion()] }) {
  const error = h('p', { class: 'error' });
  const list = h('div');
  const select = (value, options, onchange) => h('select', { onchange: (e) => onchange(e.target.value) },
    options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
  const field = (obj, key, placeholder, maxLength) => h('input', { value: obj[key] || '', placeholder, maxLength, 'aria-label': placeholder, oninput: (e) => { obj[key] = e.target.value; } });

  function draw() {
    list.replaceChildren(...quiz.questions.map((q, i) => {
      const move = (d) => { const [x] = quiz.questions.splice(i, 1); quiz.questions.splice(i + d, 0, x); draw(); };
      let body;
      if (q.type === 'puzzle') {
        while (q.answers.length < 4) q.answers.push('');
        body = h('div', null, h('small', null, 'In der richtigen Reihenfolge eintragen (3–4 Teile). Im Spiel werden sie gemischt.'),
          q.answers.map((_, a) => h('div', { class: `piece a${a}` }, h('b', null, `${a + 1}.`),
            h('input', { value: q.answers[a], maxLength: 90, placeholder: `Teil ${a + 1}`, oninput: (e) => { q.answers[a] = e.target.value; } }))));
      } else if (q.type === 'slider') {
        const num = (key, label) => h('label', null, label, h('input', { type: 'number', step: 'any', value: q[key] ?? '', 'aria-label': label, oninput: (e) => { q[key] = e.target.value; } }));
        body = h('div', { class: 'numbers' }, num('min', 'Minimum'), num('max', 'Maximum'), num('value', 'Richtiger Wert'), num('step', 'Schrittweite'), num('margin', 'Toleranz ±'),
          h('label', null, 'Einheit', field(q, 'unit', 'z. B. km', 12)));
      } else if (q.type === 'type') {
        body = h('input', { value: (q.accepted || []).join('; '), placeholder: 'Richtige Antworten, mit ; getrennt', oninput: (e) => { q.accepted = e.target.value.split(';'); } });
      } else {
        const tf = q.type === 'truefalse';
        if (tf) q.answers = ['Wahr', 'Falsch'];
        else while (q.answers.length < 4) q.answers.push('');
        body = h('div', { class: 'answers edit' }, q.answers.map((_, a) => h('div', { class: `a${a}` },
          h('input', { value: q.answers[a], maxLength: 90, disabled: tf, placeholder: `Antwort ${a + 1}`, oninput: (e) => { q.answers[a] = e.target.value; } }),
          q.type !== 'poll' && h('input', {
            type: q.multi || (q.type === 'quiz' && q.correct.length > 1) ? 'checkbox' : 'radio', name: 'correct' + i, checked: q.correct.includes(a), title: 'richtig', 'aria-label': 'richtig',
            onchange: (e) => { q.correct = q.multi ? (e.target.checked ? [...q.correct, a] : q.correct.filter((x) => x !== a)) : [a]; },
          }))));
      }
      return h('div', { class: 'card' },
        h('div', { class: 'tools' }, h('b', null, `Frage ${i + 1}`),
          select(q.type, [['quiz', 'Quiz'], ['truefalse', 'Wahr/Falsch'], ['type', 'Antwort eintippen'], ['poll', 'Umfrage'], ['puzzle', 'Puzzle'], ['slider', 'Schieberegler']], (v) => { Object.assign(q, { type: v, multi: false, correct: [0], answers: ['', '', '', ''] }, v === 'slider' ? { min: 0, max: 100, value: 50, step: 1, margin: 5, unit: '' } : {}); draw(); }),
          select(q.time, [5, 10, 20, 30, 60, 90, 120, 240].map((t) => [t, `${t} s`]), (v) => { q.time = Number(v); }),
          q.type !== 'poll' && select(q.points, [[1, 'Normale Punkte'], [2, 'Doppelte Punkte'], [0, 'Keine Punkte']], (v) => { q.points = Number(v); }),
          q.type === 'quiz' && h('label', null, h('input', { type: 'checkbox', checked: q.multi, onchange: (e) => { q.multi = e.target.checked; q.correct = q.correct.slice(0, 1); draw(); } }), ' Mehrfachauswahl'),
          h('button', { disabled: i === 0, onclick: () => move(-1), title: 'nach oben', 'aria-label': 'nach oben' }, icon('up')),
          h('button', { disabled: i === quiz.questions.length - 1, onclick: () => move(1), title: 'nach unten', 'aria-label': 'nach unten' }, icon('down')),
          h('button', { onclick: () => { quiz.questions.splice(i, 1); draw(); }, title: 'Frage löschen', 'aria-label': 'Frage löschen' }, icon('cross'))),
        field(q, 'text', 'Fragetext', 200), field(q, 'image', 'Bild-URL (optional)', 500), body);
    }));
  }
  draw();
  show(h('div', { class: 'editor' }, field(quiz, 'title', 'Titel des Quiz', 100), list,
    h('div', { class: 'tools' },
      h('button', { onclick: () => { quiz.questions.push(emptyQuestion()); draw(); } }, '+ Frage'),
      h('button', { class: 'primary', onclick: async () => {
        try { await api(qid ? '/' + qid : '', qid ? 'PUT' : 'POST', quiz); notice = ''; library(); } catch (e) { error.textContent = e.message; }
      } }, 'Speichern'),
      h('button', { onclick: library }, 'Abbrechen')), error));
}

/* ---------- Gestaltung ---------- */
// Bild im Browser verkleinern, damit es schnell lädt
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.78);
}
function designer() {
  if (document.querySelector('.overlay')) return;
  const before = theme;
  const draft = structuredClone(theme);
  const error = h('p', { class: 'error' });
  const change = () => { applyTheme(structuredClone(draft)); mark(); };
  const presets = Object.entries(PRESETS).map(([key, label]) => h('button', { class: `swatch ${key}`, onclick: () => {
    draft.preset = key;
    draft.image = '';
    url.value = '';
    if (key === 'quizshow') {
      draft.accent = '#7252e8';
      draft.colors = ['#b71c36', '#145db5', '#765000', '#1d6908'];
    }
    change();
  } }, label));
  const mark = () => presets.forEach((b) => b.classList.toggle('active', b.classList.contains(draft.preset) && !draft.image));
  const color = (value, set, label) => h('input', { type: 'color', value, 'aria-label': label, oninput: (e) => { set(e.target.value); change(); } });
  const url = h('input', { placeholder: 'https://… (Bild-Adresse)', 'aria-label': 'Bild-Adresse', value: draft.image?.startsWith('http') ? draft.image : '', onchange: () => { draft.image = url.value.trim(); change(); } });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: async () => {
    try { draft.image = await shrink(file.files[0]); url.value = ''; change(); } catch { error.textContent = 'Bild konnte nicht gelesen werden'; }
  } });
  const toggle = (key, label) => h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: draft[key], onchange: (e) => { draft[key] = e.target.checked; change(); } }), label);
  const close = () => box.remove();
  const box = h('div', { class: 'overlay', role: 'dialog', 'aria-label': 'Gestaltung' }, h('div', { class: 'sheet' },
    h('h2', null, 'Gestaltung'),
    h('label', null, 'Name der Seite', h('input', { value: draft.title, maxLength: 30, oninput: (e) => { draft.title = e.target.value || 'OpenHoot'; change(); } })),
    h('h3', null, 'Hintergrund'), h('div', { class: 'swatches' }, presets),
    h('div', { class: 'tools' }, h('button', { onclick: () => file.click() }, 'Eigenes Bild hochladen'), h('button', { onclick: () => { draft.image = ''; url.value = ''; change(); } }, 'Bild entfernen'), file), url,
    h('h3', null, 'Farben'),
    h('div', { class: 'colors' }, h('label', null, 'Akzent', color(draft.accent, (v) => { draft.accent = v; }, 'Akzentfarbe')),
      draft.colors.map((c, i) => h('label', null, `Antwort ${i + 1}`, color(c, (v) => { draft.colors[i] = v; }, `Farbe Antwort ${i + 1}`)))),
    h('h3', null, 'Effekte'), h('div', { class: 'tools' }, toggle('motion', 'Bewegter Hintergrund'), toggle('sound', 'Töne')),
    error,
    h('div', { class: 'tools' },
      h('button', { class: 'primary', onclick: async () => {
        const res = await fetch('/api/settings', { method: 'PUT', headers: { 'x-password': encodeURIComponent(password) }, body: JSON.stringify(draft) });
        const data = await res.json();
        if (!res.ok) { error.textContent = data.error; return; }
        applyTheme(data); close();
      } }, 'Speichern'),
      h('button', { onclick: () => { applyTheme(before); close(); } }, 'Abbrechen'))));
  document.body.append(box);
  mark();
}

/* ---------- Spielansicht (Beamer) ---------- */
let audio;
function beep(freq, ms = 120) {
  if (!audio || !theme.sound) return;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.frequency.value = freq; g.gain.value = 0.08;
  o.connect(g).connect(audio.destination);
  o.start(); o.stop(audio.currentTime + ms / 1000);
}
const next = () => { audio ||= new AudioContext(); send({ t: 'next' }); };
document.addEventListener('keydown', (e) => {
  if (last && !document.querySelector('.overlay') && (e.key === 'ArrowRight' || (e.key === ' ' && e.target === document.body))) { e.preventDefault(); if (!e.repeat) next(); }
});

function controlsFor(s, label, disabled) {
  return h('footer', { class: 'bar' },
    h('span', null, `PIN ${s.pin}`),
    h('div', { class: 'tools' },
      h('button', { onclick: () => managePlayers(s) }, `Spieler (${s.players.length})`),
      h('button', { onclick: () => send({ t: 'lock', value: !s.locked }) }, icon(s.locked ? 'lock' : 'unlock'), s.locked ? ' Gesperrt' : ' Offen'),
      h('button', { onclick: designer, title: 'Gestaltung', 'aria-label': 'Gestaltung' }, icon('palette')),
      h('button', { onclick: () => document.documentElement.requestFullscreen() }, 'Vollbild'),
      h('button', { onclick: () => { if (confirm('Spiel beenden?')) { send({ t: 'end' }); leave(); } } }, 'Beenden'),
      label && h('button', { class: 'primary', disabled, onclick: next }, label)));
}
function managePlayers(s) {
  const dialog = h('dialog', { class: 'player-dialog', onclick: (e) => { if (e.target === dialog) dialog.close(); } },
    h('div', { class: 'player-dialog-head' }, h('h2', null, 'Spieler verwalten'), h('button', { onclick: () => dialog.close(), 'aria-label': 'Schließen' }, '×')),
    s.players.length
      ? s.players.map((p) => h('div', { class: 'player-row' },
        h('div', null, h('b', null, p.name), h('small', null, p.online ? 'Online' : 'Offline')),
        h('div', { class: 'tools' },
          h('button', { onclick: () => {
            const name = prompt(`Neuer Name für ${p.name}:`, p.name);
            if (name !== null) { send({ t: 'rename', id: p.id, name }); dialog.close(); }
          } }, 'Umbenennen'),
          h('button', { onclick: () => { send({ t: 'kick', id: p.id }); dialog.close(); } }, 'Entfernen'),
          h('button', { class: 'danger', onclick: () => { send({ t: 'ban', id: p.id }); dialog.close(); } }, 'Für dieses Spiel sperren'))))
      : h('p', { class: 'center' }, 'Noch keine Spieler.'),
  );
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
function showQr(pin) {
  const src = `/qr?pin=${pin}&origin=${encodeURIComponent(location.origin)}&scheme=${encodeURIComponent(location.protocol)}`;
  const dialog = h('dialog', { class: 'qr-dialog', onclick: (e) => { if (e.target === dialog) dialog.close(); } },
    h('button', { class: 'qr-close', onclick: () => dialog.close(), 'aria-label': 'Schließen' }, '×'),
    h('img', { class: 'qr-large', src, alt: 'Vergrößerter QR-Code zum Beitreten' }));
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
// Lobby nur ergänzen: neue Namen springen herein, der Rest bleibt stehen
function updateLobby(s) {
  const { count, names, chips } = lobby;
  count.textContent = `${s.players.length} Spieler`;
  const ids = new Set(s.players.map((p) => p.id));
  for (const [key, chip] of chips) if (!ids.has(key)) { chip.remove(); chips.delete(key); }
  for (const p of s.players) {
    let chip = chips.get(p.id);
    if (!chip) {
      chip = h('button', { class: 'pop', title: 'entfernen', onclick: () => send({ t: 'kick', id: p.id }) }, p.name);
      chips.set(p.id, chip);
      names.append(chip);
      beep(520 + (chips.size % 8) * 60, 70);
    }
    chip.textContent = p.name;
    chip.classList.toggle('dim', !p.online);
  }
  const footer = controlsFor(s, 'Start', !s.players.length);
  lobby.footer.replaceWith(footer);
  lobby.footer = footer;
}

function render(s) {
  const changed = !last || last.phase !== s.phase || last.index !== s.index;
  // Die Siegershow läuft ungestört durch
  if (!changed && (s.phase === 'podium' || s.phase === 'scoreboard')) {
    app.querySelector('footer')?.replaceWith(controlsFor(s, s.phase === 'scoreboard' ? 'Nächste Frage' : null));
    return;
  }
  // Während einer Frage nur den Zähler ändern, damit nichts flackert
  if (!changed && s.phase === 'question') {
    last = s;
    document.getElementById('answered').textContent = s.answered;
    app.querySelector('footer')?.replaceWith(controlsFor(s, 'Auflösen'));
    return;
  }
  if (changed && last) beep(s.phase === 'reveal' ? 880 : s.phase === 'podium' ? 660 : 440, 200);
  last = s;
  app.classList.toggle('still', !changed); // Animationen nur beim Phasenwechsel abspielen
  if (s.phase === 'lobby' && !changed && lobby?.root.isConnected) return updateLobby(s);
  clearInterval(ticker);
  const q = s.question;
  const controls = (label, disabled) => controlsFor(s, label, disabled);
  const picture = () => q.image && h('img', { class: 'picture', src: q.image, alt: '' });
  const head = () => h('h2', { class: 'question panel' }, q.text);
  const fmt = (n) => `${n.toLocaleString('de')} ${q.unit || ''}`.trim();
  const tiles = (mark) => ['quiz', 'truefalse', 'poll', 'puzzle'].includes(q.type) && h('div', { class: 'answers' }, q.answers.map((text, i) => h('div', {
    class: `a${i}` + (mark && s.correct.length && !s.correct.includes(i) ? ' dim' : ''),
  }, h('span', null, text), mark && s.correct.includes(i) && icon('check'))));

  if (s.phase === 'lobby') {
    app.classList.remove('still');
    const count = h('h2', { class: 'chip' });
    const names = h('div', { class: 'names panel' });
    const root = h('section', { class: 'join' },
      h('div', { class: 'panel' }, h('p', null, 'Öffne im Browser'), h('div', { class: 'address' }, location.origin)),
      h('div', { class: 'panel' }, h('p', null, 'Spiel-PIN'), h('div', { class: 'pin' }, s.pin)),
      h('div', { class: 'panel' }, h('img', {
        class: 'qr', src: `/qr?pin=${s.pin}&origin=${encodeURIComponent(location.origin)}&scheme=${encodeURIComponent(location.protocol)}`,
        alt: 'QR-Code zum Beitreten', title: 'Klicken zum Vergrößern', onclick: () => showQr(s.pin),
      })));
    const footer = controls('Start', !s.players.length);
    lobby = { root, count, names, footer, chips: new Map() };
    show(root, h('div', { class: 'center' }, count), names, footer);
    return updateLobby(s);
  }
  if (s.phase === 'intro') return show(h('section', { class: 'message panel' }, h('p', { class: 'chip' }, `Frage ${s.index + 1} von ${s.total}` + (q.double ? ' · doppelte Punkte' : '')), h('h2', null, q.text), countdown(s.left, 4000, () => beep(500, 90))), controls());
  if (s.phase === 'question') {
    const middle = tiles()
      || (q.type === 'slider'
        ? h('div', { class: 'panel scale' }, h('div', { class: 'track' }), h('div', { class: 'ends' }, h('b', null, fmt(q.min)), h('b', null, fmt(q.max))), h('p', null, 'Schiebt den Regler auf dem Handy'))
        : h('div', { class: 'panel center' }, h('h2', null, icon('keyboard'), ' Tippt eure Antwort auf dem Handy ein')));
    return show(head(),
      h('div', { class: 'stage' }, h('div', { class: 'panel' }, countdown(s.left, q.time * 1000, (sec) => sec <= 5 && beep(980, 80))),
        picture(), h('div', { class: 'panel count' }, h('b', { id: 'answered' }, s.answered), 'Antworten')),
      middle, timebar(s.left, q.time * 1000), controls('Auflösen'));
  }
  if (s.phase === 'reveal') {
    let result;
    if (s.counts) {
      const max = Math.max(1, ...s.counts);
      result = [h('div', { class: 'chart panel' }, s.counts.map((n, i) => {
        const bar = h('div', { class: `a${i}` });
        bar.style.height = `${(n / max) * 240 + 8}px`;
        return h('div', null, h('b', null, n), bar, h('span', null, s.correct.includes(i) ? icon('check') : '\u00a0'));
      })), tiles(true)];
    } else if (s.solution) {
      result = h('div', { class: 'panel solution' }, s.solution.map((text, i) => {
        const row = h('div', { class: `piece a${i}` }, h('b', null, `${i + 1}.`), h('span', null, text));
        row.style.animationDelay = `${i * 0.35}s`;
        return row;
      }), h('p', { class: 'center' }, `${s.right} richtig`));
    } else if (s.slider) {
      const at = (v) => `${((v - q.min) / (q.max - q.min)) * 100}%`;
      const track = h('div', { class: 'track' });
      const zone = h('i', { class: 'zone' });
      const lo = Math.max(q.min, s.slider.value - s.slider.margin);
      zone.style.left = at(lo);
      zone.style.width = `${((Math.min(q.max, s.slider.value + s.slider.margin) - lo) / (q.max - q.min)) * 100}%`;
      track.append(zone);
      for (const [v, n] of s.slider.guesses) {
        const dot = h('i', { class: 'dot', title: `${fmt(v)} (${n}×)` });
        dot.style.left = at(v);
        track.append(dot);
      }
      const mark = h('i', { class: 'mark' });
      mark.style.left = at(s.slider.value);
      track.append(mark);
      result = h('div', { class: 'panel scale' }, h('div', { class: 'big-value' }, fmt(s.slider.value)), track,
        h('div', { class: 'ends' }, h('b', null, fmt(q.min)), h('b', null, fmt(q.max))), h('p', null, `${s.right} richtig (Toleranz ± ${fmt(s.slider.margin)})`));
    } else {
      result = h('div', { class: 'card center type-results' },
        h('h2', null, icon('check'), ' ' + s.accepted.join(' / ')),
        s.texts.map((t) => h('p', { class: `type-result ${t.ok ? 'correct' : 'incorrect'}` },
          icon(t.ok ? 'check' : 'cross'), h('span', null, t.text), h('b', null, `${t.n}×`))));
    }
    return show(head(), result, controls('Weiter'));
  }
  const rows = s.top.map((p, i) => {
    const points = changed ? countUp(h('b'), p.score - p.gain, p.score, 1400) : h('b', null, p.score);
    const li = h('li', null, h('span', null, `${i + 1}. ${p.name} `, p.streak > 2 && icon('flame', 'fire')), h('span', null, p.gain ? h('small', null, `+${p.gain} `) : null, points));
    li.style.animationDelay = `${i * 0.12}s`;
    return li;
  });
  if (s.phase === 'scoreboard') return show(h('h2', { class: 'question panel' }, 'Rangliste'), leaderboard(s.board), streakNote(s.streakKing, 'Längste Serie gerade'), controls('Nächste Frage'));
  return ceremony(s, rows, controls());
}

/* ---------- Rangliste mit Überholmanövern ---------- */
function streakNote(k, label) {
  return h('div', { class: 'streak' }, h('span', { class: 'flame' }, icon('flame', 'fire')),
    k ? h('span', null, `${label}: `, h('b', null, k.names.join(', ') + (k.more ? ` +${k.more}` : '')), ` mit ${k.n} richtigen in Folge`) : h('span', null, 'Noch keine Serie'));
}
function leaderboard(list) {
  const STEP = 90;
  // Start: alte Reihenfolge, danach gleiten alle auf den neuen Platz
  const old = [...list].sort((a, b) => (a.prev ?? a.rank) - (b.prev ?? b.rank));
  const box = h('ol', { class: 'ladder' });
  box.style.height = `${list.length * STEP}px`;
  const moves = list.map((p, i) => {
    const delta = p.prev ? p.prev - p.rank : 0;
    const rank = h('b', { class: 'rank' }, p.prev ?? p.rank);
    const badge = h('span', { class: `delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}` }, delta ? [icon(delta > 0 ? 'up' : 'down'), ` ${Math.abs(delta)}`] : icon('minus'));
    const points = h('b', { class: 'points' }, p.score - p.gain);
    const li = h('li', null, rank, h('span', { class: 'name' }, p.name, p.streak > 1 && h('small', null, ' ', icon('flame', 'fire'), ` ${p.streak}`)),
      badge, h('span', { class: 'gain' }, p.gain ? `+${p.gain}` : ''), points);
    li.style.transform = `translateY(${old.indexOf(p) * STEP}px)`;
    box.append(li);
    return () => {
      li.style.transform = `translateY(${i * STEP}px)`;
      li.classList.add(delta > 0 ? 'rising' : delta < 0 ? 'falling' : 'steady');
      rank.textContent = p.rank;
      badge.classList.add('show');
    };
  });
  // Erst Punkte hochzählen, dann überholen
  list.forEach((p, i) => setTimeout(() => countUp(box.children[i].querySelector('.points'), p.score - p.gain, p.score), 300));
  setTimeout(() => { if (box.isConnected) { moves.forEach((m) => m()); beep(700, 150); } }, 1600);
  return box;
}

/* ---------- Siegerehrung ---------- */
function ceremony(s, rows, footer) {
  const places = [1, 0, 2].map((i) => s.top[i] && h('div', { class: `place p${i}` },
    h('div', { class: 'winner-card' }, h('span', { class: 'medal' }, icon(i ? 'medal' : 'crown', `m${i + 1}`)), h('b', null, s.top[i].name), h('small', null, `${s.top[i].score} Punkte`)),
    h('div', { class: 'block' }, i + 1)));
  const banner = h('div', { class: 'banner', role: 'status' }, 'Die Siegerehrung beginnt …');
  const extras = h('div', { class: 'after' },
    streakNote(s.streakKing, 'Längste Serie des Spiels'),
    rows.length > 3 && h('div', { class: 'panel' }, h('ol', { class: 'board', start: 4 }, rows.slice(3))),
    h('div', { class: 'tools' }, h('button', { onclick: () => send({ t: 'report' }) }, 'Ergebnisse als CSV')));
  const hall = h('section', { class: 'ceremony' }, h('div', { class: 'spot left' }), h('div', { class: 'spot right' }), h('div', { class: 'rays' }),
    h('h2', { class: 'question panel' }, icon('trophy', 'm1'), ` ${s.title}`), banner, h('div', { class: 'podium' }, places), extras);
  show(hall, footer);
  // Zeitplan: nur ausführen, solange diese Ansicht noch steht
  const at = (ms, fn) => setTimeout(() => hall.isConnected && fn(), ms);
  const say = (...content) => { banner.replaceChildren(...content); banner.classList.remove('flash'); void banner.offsetWidth; banner.classList.add('flash'); };
  const unveil = (i) => hall.querySelector(`.place.p${i}`)?.classList.add('on');
  const fanfare = (notes, gap = 160) => notes.forEach((f, i) => at(i * gap, () => beep(f, 260)));
  at(1500, () => { say('Platz 3'); unveil(2); fanfare([392, 523]); });
  at(3500, () => { say('Platz 2'); unveil(1); fanfare([440, 587, 698]); });
  at(5500, () => say('Und gewonnen hat …'));
  for (let t = 5500; t < 7800; t += 90) at(t, () => beep(110 + (t - 5500) / 30, 60)); // Trommelwirbel
  at(8000, () => {
    say(icon('star'), ` ${s.top[0]?.name ?? ''} `, icon('star')); unveil(0); hall.classList.add('champion');
    fanfare([523, 659, 784, 1047, 784, 1047]);
    confetti(220); at(900, () => confetti(150)); at(2000, () => confetti(150));
  });
  at(9500, () => extras.classList.add('on'));
}
