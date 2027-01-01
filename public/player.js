'use strict';
let session = JSON.parse(sessionStorage.getItem('openhoot') || 'null');
let notice = '';
let selected = new Set();
let picked = [];
let podiumTimer;
let shownPodium = null;
let lastIndex = -1;
let deviceId = localStorage.getItem('openhoot-device');
if (!deviceId) {
  deviceId = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  localStorage.setItem('openhoot-device', deviceId);
}

const send = connect(
  () => { if (session) send({ t: 'resume', ...session }); else join(); },
  (m) => {
    if (m.t === 'joined') { session = { pin: m.pin, token: m.token }; sessionStorage.setItem('openhoot', JSON.stringify(session)); }
    else if (m.t === 'error') { notice = m.error; join(); }
    else if (m.t === 'bye') { session = null; sessionStorage.removeItem('openhoot'); notice = m.reason; join(); }
    else if (m.t === 'state') render(m);
  },
);

function join() {
  clearInterval(ticker);
  const pin = h('input', { placeholder: 'Spiel-PIN', inputMode: 'numeric', maxLength: 6, value: new URLSearchParams(location.search).get('pin') || document.querySelector('[name=pin]')?.value || '', name: 'pin', 'aria-label': 'Spiel-PIN' });
  const name = h('input', { placeholder: 'Spitzname', maxLength: 15, name: 'nick', value: document.querySelector('[name=nick]')?.value || '', 'aria-label': 'Spitzname', autocomplete: 'off' });
  show(h('h1', { class: 'logo' }, theme.title),
    h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); notice = ''; send({ t: 'join', pin: pin.value.trim(), name: name.value, deviceId }); } },
      pin, name, h('button', { class: 'primary' }, 'Beitreten'), notice && h('p', { class: 'error' }, notice)));
}

const answer = (s, value) => send({ t: 'answer', q: s.index, value });

function answerPad(s) {
  const q = s.question;
  if (q.type === 'type') {
    const input = h('input', { placeholder: 'Deine Antwort', maxLength: 40, autocomplete: 'off', 'aria-label': 'Deine Antwort' });
    return h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); answer(s, input.value); } }, input, h('button', { class: 'primary' }, 'Senden'));
  }
  if (q.type === 'slider') return sliderPad(s);
  if (q.type === 'puzzle') return puzzlePad(s);
  const done = h('button', { class: 'primary', disabled: !selected.size, onclick: () => answer(s, [...selected]) }, 'Antwort abgeben');
  return [h('div', { class: 'answers pad' }, q.answers.map((text, i) => h('button', {
    class: `a${i}` + (selected.has(i) ? ' selected' : ''),
    onclick: (e) => {
      if (!q.multi) return answer(s, [i]);
      selected.has(i) ? selected.delete(i) : selected.add(i);
      e.currentTarget.classList.toggle('selected');
      done.disabled = !selected.size;
    },
  }, h('span', null, text)))), q.multi && done];
}

function sliderPad(s) {
  const q = s.question;
  const mid = q.min + Math.round((q.max - q.min) / 2 / q.step) * q.step;
  const out = h('output', { class: 'big-value' });
  const range = h('input', { type: 'range', min: q.min, max: q.max, step: q.step, 'aria-label': 'Wert', oninput: () => update() });
  range.value = mid;
  const update = () => { out.textContent = `${Number(range.value).toLocaleString('de')} ${q.unit || ''}`; };
  update();
  const nudge = (d) => { d > 0 ? range.stepUp() : range.stepDown(); update(); };
  return h('div', { class: 'card' }, out, range,
    h('div', { class: 'ends' }, h('span', null, q.min.toLocaleString('de')), h('span', null, q.max.toLocaleString('de'))),
    h('div', { class: 'tools' }, h('button', { onclick: () => nudge(-1), 'aria-label': 'weniger' }, icon('minus')), h('button', { onclick: () => nudge(1), 'aria-label': 'mehr' }, icon('plus'))),
    h('button', { class: 'primary', onclick: () => answer(s, Number(range.value)) }, 'Antwort abgeben'));
}

function puzzlePad(s) {
  const q = s.question;
  const box = h('div', { class: 'puzzle' });
  const draw = () => {
    const piece = (i, label, onclick) => h('button', { class: `piece a${i}`, onclick }, label && h('b', null, label), h('span', null, q.answers[i]));
    box.replaceChildren(
      h('div', { class: 'card' }, h('small', null, 'Tippe die Teile in der richtigen Reihenfolge an'),
        q.answers.map((_, n) => (n < picked.length
          ? piece(picked[n], `${n + 1}.`, () => { picked.splice(n, 1); draw(); })
          : h('div', { class: 'slot' }, `${n + 1}.`)))),
      h('div', { class: 'pool' }, q.answers.map((_, i) => !picked.includes(i) && piece(i, '', () => { picked.push(i); draw(); }))),
      h('button', { class: 'primary wide', disabled: picked.length < q.answers.length, onclick: () => answer(s, picked) }, 'Antwort abgeben'));
  };
  draw();
  return box;
}

function render(s) {
  const me = s.me;
  const top = h('header', { class: 'bar' }, h('b', null, me.name), h('span', null, s.index >= 0 ? `${s.index + 1}/${s.total}` : ''), h('b', { class: 'score' }, s.phase === 'reveal' ? countUp(h('span'), me.score - me.gain, me.score) : me.score));
  const big = (title, sub, cls) => show(top, h('section', { class: `message panel ${cls || ''}` }, h('h2', null, title), sub && h('p', null, sub)));
  if (s.index !== lastIndex) { selected = new Set(); picked = []; lastIndex = s.index; }
  clearInterval(ticker);
  clearTimeout(podiumTimer);
  if (s.phase === 'intro' || s.phase === 'question') document.querySelector('.confetti')?.remove();

  if (s.phase === 'lobby') return big('Du bist dabei!', 'Siehst du deinen Namen auf dem großen Bildschirm?');
  if (s.phase === 'intro') return show(top, h('section', { class: 'message panel' }, h('p', { class: 'chip' }, s.question.double ? 'Doppelte Punkte!' : 'Mach dich bereit'), h('h2', null, s.question.text), countdown(s.left, 4000)));
  if (s.phase === 'question') {
    if (s.answered) return big('Antwort ist drin', 'Warte auf die anderen …');
    return show(top, h('div', { class: 'row panel' }, countdown(s.left, s.question.time * 1000), h('h2', null, s.question.text)), timebar(s.left, s.question.time * 1000), s.question.multi && h('p', { class: 'center' }, 'Mehrere Antworten möglich'), answerPad(s));
  }
  const move = me.moved ? [' ', icon(me.moved > 0 ? 'up' : 'down'), ` ${Math.abs(me.moved)}`] : [];
  const placeText = `Platz ${me.rank}` + (me.behind ? ` · ${me.behind.points} Punkte hinter ${me.behind.name}` : '');
  const place = () => [placeText.split(' · ')[0], move.map((x) => (x.cloneNode ? x.cloneNode(true) : x)), placeText.slice(`Platz ${me.rank}`.length)];
  if (s.phase === 'podium') {
    // Erst nach der Show am Beamer verraten, damit nichts vorweggenommen wird
    const reveal = () => {
      big(me.rank <= 3 ? [icon(me.rank === 1 ? 'crown' : 'medal', `hero m${me.rank}`), `Platz ${me.rank}`] : `Platz ${me.rank}`, `${me.score} Punkte`, 'winner');
      if (me.rank <= 3) { confetti(120); navigator.vibrate?.([100, 60, 100, 60, 300]); }
    };
    if (s.index === shownPodium) return reveal();
    big([icon('drum', 'hero'), 'Siegerehrung'], 'Schau nach vorne …');
    podiumTimer = setTimeout(() => { shownPodium = s.index; reveal(); }, 8000);
    return;
  }
  if (s.phase === 'scoreboard') return big([`Platz ${me.rank}`, move], me.moved > 0 ? ['Du hast aufgeholt! ', icon('rocket')] : me.moved < 0 ? 'Da geht noch was!' : place());
  if (me.poll) return big('Danke für deine Stimme', place());
  if (me.correct) { confetti(30); navigator.vibrate?.(80); return big('Richtig!', `+${me.gain} Punkte` + (me.streak > 1 ? ` · ${me.streak} in Folge` : '') + ` · ${placeText}`, 'good'); }
  return big(me.answered ? 'Leider falsch' : 'Zeit abgelaufen', place(), 'bad');
}
