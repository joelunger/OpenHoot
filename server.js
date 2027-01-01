'use strict';
// OpenHoot – selbstgehostetes Echtzeit-Quiz. Ein Prozess, Spielstände im RAM, Quizze als JSON-Dateien.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT || 3000);
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS || 0) || Infinity // Standard: keine Begrenzung;
const PASSWORD = process.env.HOST_PASSWORD || crypto.randomBytes(6).toString('base64url');
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const QUIZ_DIR = process.env.QUIZ_DIR || path.join(__dirname, 'data', 'quizzes');
const INTRO_MS = Number(process.env.INTRO_MS || 4000);
fs.mkdirSync(QUIZ_DIR, { recursive: true });

const games = new Map(); // PIN -> Spiel
const id = (n = 9) => crypto.randomBytes(n).toString('base64url');
const send = (ws, msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const passwordOk = (p) => {
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(p), h(PASSWORD));
};
// Bremse gegen Durchprobieren von Passwort und PIN (pro Verbindungsadresse, nur Fehlversuche zählen)
const fails = new Map();
// Hinter Tunnel/Proxy auf demselben Rechner steht die echte Adresse im Header
const clientIp = (req) => {
  const ip = req.socket.remoteAddress;
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
  return (local && req.headers['cf-connecting-ip']) || ip;
};
const blocked = (ip) => (fails.get(ip) || 0) >= 300;
const fail = (ip) => fails.set(ip, (fails.get(ip) || 0) + 1);
setInterval(() => fails.clear(), 60_000).unref();

/* ---------- Quizze ---------- */
const validId = (s) => /^[A-Za-z0-9_-]{1,40}$/.test(s);
const quizFile = (qid) => path.join(QUIZ_DIR, qid + '.json');
const str = (v, max) => String(v ?? '').trim().slice(0, max);

function cleanQuiz(raw) {
  const title = str(raw?.title, 100);
  if (!title) throw new Error('Titel fehlt');
  if (!Array.isArray(raw.questions) || !raw.questions.length) throw new Error('Mindestens eine Frage nötig');
  if (raw.questions.length > 100) throw new Error('Höchstens 100 Fragen');
  const questions = raw.questions.map((q, i) => {
    const where = `Frage ${i + 1}: `;
    const type = ['quiz', 'truefalse', 'type', 'poll', 'puzzle', 'slider'].includes(q?.type) ? q.type : 'quiz';
    const text = str(q?.text, 200);
    if (!text) throw new Error(where + 'Text fehlt');
    const out = {
      type, text,
      time: Math.min(240, Math.max(5, Number(q.time) || 20)),
      points: type === 'poll' ? 0 : ([0, 1, 2].includes(q.points) ? q.points : 1),
    };
    const image = str(q.image, 500);
    if (/^https?:\/\//i.test(image)) out.image = image;
    if (type === 'type') {
      out.accepted = (Array.isArray(q.accepted) ? q.accepted : []).map((a) => str(a, 40)).filter(Boolean).slice(0, 8);
      if (!out.accepted.length) throw new Error(where + 'akzeptierte Antwort fehlt');
      return out;
    }
    if (type === 'puzzle') { // Antworten werden in der richtigen Reihenfolge gespeichert
      out.answers = (Array.isArray(q.answers) ? q.answers : []).map((a) => str(a, 90)).filter(Boolean).slice(0, 4);
      if (out.answers.length < 3) throw new Error(where + 'mindestens drei Puzzle-Teile nötig');
      return out;
    }
    if (type === 'slider') {
      const [min, max, value, step, margin] = [q.min, q.max, q.value, q.step ?? 1, q.margin ?? 0].map((v) => (v === '' || v === null ? NaN : Number(v)));
      if (![min, max, value, step, margin].every(Number.isFinite)) throw new Error(where + 'bitte alle Zahlen ausfüllen');
      if (!(max > min) || !(step > 0) || (max - min) / step > 100000) throw new Error(where + 'Bereich oder Schrittweite ungültig');
      if (value < min || value > max || margin < 0) throw new Error(where + 'richtiger Wert muss im Bereich liegen');
      return Object.assign(out, { min, max, value, step, margin, unit: str(q.unit, 12) });
    }
    let answers = type === 'truefalse' ? ['Wahr', 'Falsch'] : (Array.isArray(q.answers) ? q.answers : []).map((a) => str(a, 90));
    const correct = Array.isArray(q.correct) ? q.correct : [];
    const keep = answers.map((a, idx) => ({ a, ok: correct.includes(idx) })).filter((x) => x.a).slice(0, 4);
    if (keep.length < 2) throw new Error(where + 'mindestens zwei Antworten nötig');
    out.answers = keep.map((x) => x.a);
    out.correct = type === 'poll' ? [] : keep.flatMap((x, idx) => (x.ok ? [idx] : []));
    if (type !== 'poll' && !out.correct.length) throw new Error(where + 'richtige Antwort markieren');
    if (type === 'quiz') out.multi = Boolean(q.multi);
    return out;
  });
  return { title, questions };
}

function loadQuiz(qid) {
  if (!validId(qid)) return null;
  try { return cleanQuiz(JSON.parse(fs.readFileSync(quizFile(qid), 'utf8'))); } catch { return null; }
}
function listQuizzes() {
  return fs.readdirSync(QUIZ_DIR).filter((f) => f.endsWith('.json')).map((f) => {
    const qid = f.slice(0, -5);
    const q = loadQuiz(qid);
    return q && { id: qid, title: q.title, count: q.questions.length };
  }).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title, 'de'));
}

/* ---------- Gestaltung ---------- */
const SETTINGS_FILE = path.join(QUIZ_DIR, 'gestaltung.cfg');
const LEGACY_DEFAULT_COLORS = ['#6d5efc', '#0e9fbd', '#ee7326', '#e5488b'];
const DEFAULTS = { title: 'OpenHoot', preset: 'nacht', accent: '#8b7cff', colors: ['#4433b8', '#00677f', '#a84300', '#a9285b'], image: '', motion: true, sound: true };
function cleanSettings(raw, old) {
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);
  let image = String(raw?.image ?? '');
  if (image.startsWith('/background')) image = old.image; // unverändert
  const ok = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || /^https?:\/\/[^\s"'\\]{1,500}$/.test(image);
  return {
    title: str(raw?.title, 30) || DEFAULTS.title,
    preset: ['nacht', 'aurora', 'sunset', 'wald', 'hell', 'quizshow'].includes(raw?.preset) ? raw.preset : DEFAULTS.preset,
    accent: hex(raw?.accent, DEFAULTS.accent),
    colors: DEFAULTS.colors.map((d, i) => {
      const color = hex(raw?.colors?.[i], d);
      return color.toLowerCase() === LEGACY_DEFAULT_COLORS[i] ? d : color;
    }),
    image: ok ? image : '',
    motion: raw?.motion !== false,
    sound: raw?.sound !== false,
  };
}
let settings = DEFAULTS;
try { settings = cleanSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')), DEFAULTS); } catch { /* Standard */ }
// Hochgeladene Bilder einzeln ausliefern, damit sie im Browser zwischengespeichert werden
const publicSettings = () => (settings.image.startsWith('data:')
  ? { ...settings, image: '/background?v=' + crypto.createHash('sha1').update(settings.image).digest('hex').slice(0, 10) }
  : settings);

/* ---------- Spiel ---------- */
const active = (g) => [...g.players.values()];
const ranking = (g) => active(g).sort((a, b) => b.score - a.score || a.time - b.time);
const current = (g) => g.quiz.questions[g.index];
const norm = (s) => String(s).normalize('NFKC').toLocaleLowerCase('de').replace(/\s+/g, ' ').trim();

function publicQuestion(g) {
  const q = current(g);
  const answers = q.type === 'puzzle' ? g.order.map((i) => q.answers[i]) : q.answers; // Puzzle: nur gemischt senden
  const range = q.type === 'slider' ? { min: q.min, max: q.max, step: q.step, unit: q.unit } : {};
  return { ...range, type: q.type, text: q.text, image: q.image, answers, multi: q.multi, time: q.time, double: q.points === 2 };
}
const base = (g) => ({
  t: 'state', phase: g.phase, pin: g.pin, title: g.quiz.title, index: g.index, total: g.quiz.questions.length,
  left: Math.max(0, g.deadline - Date.now()),
});

function hostState(g) {
  const s = base(g);
  s.locked = g.locked;
  s.players = active(g).map((p) => ({ id: p.id, name: p.name, online: Boolean(p.ws) }));
  if (g.index >= 0) s.question = publicQuestion(g);
  if (g.phase === 'question') s.answered = active(g).filter((p) => p.answer).length;
  if (g.phase === 'reveal') Object.assign(s, g.result);
  if (g.phase === 'scoreboard' || g.phase === 'podium') {
    const list = ranking(g).map((p, i) => ({ id: p.id, name: p.name, score: p.score, gain: p.gain, streak: p.streak, rank: i + 1, prev: p.prevRank }));
    s.top = list.slice(0, 5);
    // Wer vorher vorne war, bleibt sichtbar, auch wenn er zurückfällt
    s.board = list.filter((p) => p.rank <= 5 || (p.prev && p.prev <= 5));
    s.streakKing = streakKing(g, g.phase === 'podium' ? 'best' : 'streak');
  }
  return s;
}
function standings(g) {
  const list = ranking(g);
  return { list, pos: new Map(list.map((p, i) => [p, i])) };
}
function playerState(g, p, rank) {
  const s = base(g);
  s.me = { name: p.name, score: p.score, streak: p.streak };
  if (g.phase === 'intro' || g.phase === 'question') {
    s.question = publicQuestion(g);
    s.answered = Boolean(p.answer);
  }
  if (['reveal', 'scoreboard', 'podium'].includes(g.phase)) {
    const order = rank || standings(g);
    const pos = order.pos.get(p);
    s.me.rank = pos + 1;
    s.me.moved = p.prevRank ? p.prevRank - (pos + 1) : 0;
    s.me.gain = p.gain;
    s.me.correct = p.correct;
    s.me.answered = Boolean(p.answer);
    s.me.poll = current(g).type === 'poll';
    if (pos > 0) s.me.behind = { name: order.list[pos - 1].name, points: order.list[pos - 1].score - p.score };
  }
  return s;
}
function streakKing(g, field) {
  const n = Math.max(0, ...active(g).map((p) => p[field]));
  const names = active(g).filter((p) => p[field] === n).map((p) => p.name);
  return n >= 2 ? { n, names: names.slice(0, 3), more: Math.max(0, names.length - 3) } : null;
}
const toHost = (g) => send(g.host, hostState(g));
function broadcast(g) {
  const order = ['reveal', 'scoreboard', 'podium'].includes(g.phase) ? standings(g) : null;
  toHost(g);
  for (const p of g.players.values()) send(p.ws, playerState(g, p, order));
}
// Beim Beitreten/Antworten höchstens alle 100 ms an den Moderator senden
function toHostSoon(g) {
  if (g.pending) return;
  g.pending = setTimeout(() => { g.pending = null; toHost(g); }, 100);
}

function setPhase(g, phase, ms, then) {
  clearTimeout(g.timer);
  g.phase = phase;
  g.deadline = ms ? Date.now() + ms : 0;
  g.timer = ms ? setTimeout(then, ms) : null;
  broadcast(g);
}
function nextQuestion(g) {
  if (g.index + 1 >= g.quiz.questions.length) return setPhase(g, 'podium');
  g.index++;
  for (const p of g.players.values()) Object.assign(p, { answer: null, gain: 0, correct: false });
  if (current(g).type === 'puzzle') {
    const order = current(g).answers.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    if (order.every((v, i) => v === i)) order.push(order.shift()); // nie schon gelöst
    g.order = order;
  }
  setPhase(g, 'intro', INTRO_MS, () => {
    g.started = Date.now();
    setPhase(g, 'question', current(g).time * 1000, () => reveal(g));
  });
}
function reveal(g) {
  if (g.phase !== 'question') return;
  const q = current(g);
  const counts = ['quiz', 'truefalse', 'poll'].includes(q.type) ? q.answers.map(() => 0) : null;
  const guesses = new Map();
  const texts = new Map();
  let right = 0;
  const scoredBefore = g.history.some((x) => x.type !== 'poll');
  const before = standings(g).pos;
  for (const p of g.players.values()) p.prevRank = scoredBefore ? before.get(p) + 1 : null;
  for (const p of g.players.values()) {
    const a = p.answer;
    let ok = false;
    let accuracy = 1;
    if (a) {
      if (q.type === 'puzzle') {
        ok = a.value.every((shown, i) => q.answers[g.order[shown]] === q.answers[i]);
      } else if (q.type === 'slider') {
        const off = Math.abs(a.value - q.value);
        ok = off <= q.margin + 1e-9;
        if (ok && q.margin) accuracy = 1 - (off / q.margin) / 2;
        guesses.set(a.value, (guesses.get(a.value) || 0) + 1);
      } else if (q.type === 'type') {
        ok = q.accepted.some((x) => norm(x) === norm(a.value));
        texts.set(norm(a.value), { text: a.value, n: (texts.get(norm(a.value))?.n || 0) + 1, ok });
      } else {
        a.value.forEach((i) => counts[i]++);
        ok = q.multi
          ? a.value.length === q.correct.length && a.value.every((i) => q.correct.includes(i))
          : q.correct.includes(a.value[0]);
      }
    }
    if (q.type === 'poll') continue;
    p.correct = ok;
    p.gain = 0;
    if (ok) {
      right++;
      p.streak++;
      p.best = Math.max(p.best, p.streak);
      p.hits++;
      p.time += a.ms;
      if (q.points) {
        const speed = 1 - Math.min(1, a.ms / (q.time * 1000)) / 2; // 1000 (sofort) bis 500 (letzte Sekunde)
        p.gain = Math.round(1000 * speed * accuracy) * q.points + Math.min(500, (p.streak - 1) * 100);
        p.score += p.gain;
      }
    } else p.streak = 0;
  }
  g.result = {
    counts, correct: q.correct, accepted: q.accepted, right,
    solution: q.type === 'puzzle' ? q.answers : undefined,
    slider: q.type === 'slider' ? { value: q.value, margin: q.margin, guesses: [...guesses].slice(0, 200) } : undefined,
    texts: [...texts.values()].sort((a, b) => b.n - a.n).slice(0, 8),
  };
  g.history.push({ text: q.text, type: q.type, right, players: g.players.size });
  setPhase(g, 'reveal');
}
function checkAllAnswered(g) {
  if (g.phase !== 'question') return;
  const online = active(g).filter((p) => p.ws);
  if (online.length && online.every((p) => p.answer)) reveal(g);
}
function destroy(g, reason) {
  clearTimeout(g.timer);
  clearTimeout(g.pending);
  clearTimeout(g.hostGone);
  for (const p of g.players.values()) {
    clearTimeout(p.gone);
    send(p.ws, { t: 'bye', reason });
    if (p.ws) p.ws.ctx = null;
  }
  games.delete(g.pin);
}

function csv(g) {
  const cell = (v) => {
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keine Formeln in Excel/LibreOffice
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [['Platz', 'Name', 'Punkte', 'Richtige'], ...ranking(g).map((p, i) => [i + 1, p.name, p.score, p.hits]),
    [], ['Frage', 'Richtig', 'Spieler'], ...g.history.filter((h) => h.type !== 'poll').map((h) => [h.text, h.right, h.players])];
  return '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}

/* ---------- WebSocket-Nachrichten ---------- */
const handlers = {
  create(ws, m) {
    if (blocked(ws.ip)) return send(ws, { t: 'error', error: 'Zu viele Versuche, bitte warten' });
    if (!passwordOk(m.password)) { fail(ws.ip); return send(ws, { t: 'error', error: 'Falsches Passwort' }); }
    const quiz = loadQuiz(String(m.quizId));
    if (!quiz) return send(ws, { t: 'error', error: 'Quiz nicht gefunden' });
    if (m.shuffle) {
      for (let i = quiz.questions.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [quiz.questions[i], quiz.questions[j]] = [quiz.questions[j], quiz.questions[i]];
      }
    }
    let pin;
    do pin = String(crypto.randomInt(100000, 1000000)); while (games.has(pin));
    const g = { pin, quiz, host: ws, key: id(), players: new Map(), bannedNames: new Set(), bannedDeviceIds: new Set(), phase: 'lobby', index: -1, deadline: 0, locked: false, history: [] };
    games.set(pin, g);
    ws.ctx = { g, host: true };
    send(ws, { t: 'hosting', pin, key: g.key });
    toHost(g);
  },
  'host-resume'(ws, m) {
    const g = games.get(String(m.pin));
    if (!g || g.key !== m.key) return send(ws, { t: 'bye', reason: 'Spiel nicht mehr vorhanden' });
    clearTimeout(g.hostGone);
    if (g.host && g.host !== ws) g.host.ctx = null;
    g.host = ws;
    ws.ctx = { g, host: true };
    send(ws, { t: 'hosting', pin: g.pin, key: g.key });
    toHost(g);
  },
  join(ws, m) {
    if (ws.ctx) return;
    const error = (e) => send(ws, { t: 'error', error: e });
    if (blocked(ws.ip)) return error('Zu viele Versuche, bitte warten');
    const g = games.get(String(m.pin));
    if (!g) { fail(ws.ip); return error('Diese Spiel-PIN gibt es nicht'); }
    const name = str(m.name, 15).replace(/[\p{Cc}\p{Cf}]/gu, '');
    const deviceId = str(m.deviceId, 100);
    if (!name) return error('Bitte einen Namen eingeben');
    if (g.locked) return error('Das Spiel ist gesperrt');
    if (g.phase === 'podium') return error('Das Spiel ist vorbei');
    if (g.players.size >= MAX_PLAYERS) return error('Das Spiel ist voll');
    if (g.bannedNames.has(norm(name)) || (deviceId && g.bannedDeviceIds.has(deviceId))) return error('Du bist für dieses Spiel gesperrt');
    if (active(g).some((p) => norm(p.name) === norm(name))) return error('Name ist schon vergeben');
    const p = { id: id(6), token: id(), deviceId, name, ws, score: 0, streak: 0, best: 0, prevRank: null, hits: 0, time: 0, gain: 0, correct: false, answer: null };
    g.players.set(p.id, p);
    ws.ctx = { g, p };
    send(ws, { t: 'joined', pin: g.pin, token: p.token });
    send(ws, playerState(g, p));
    toHostSoon(g);
  },
  resume(ws, m) {
    const g = games.get(String(m.pin));
    const p = g && active(g).find((x) => x.token === m.token);
    if (!p) return send(ws, { t: 'bye', reason: '' });
    clearTimeout(p.gone);
    if (p.ws && p.ws !== ws) p.ws.ctx = null;
    p.ws = ws;
    ws.ctx = { g, p };
    send(ws, playerState(g, p));
    toHostSoon(g);
  },
  answer(ws, m) {
    const { g, p } = ws.ctx || {};
    if (!p || g.phase !== 'question' || p.answer || m.q !== g.index) return;
    const q = current(g);
    let value;
    if (q.type === 'type') {
      value = str(m.value, 40);
      if (!value) return;
    } else if (q.type === 'slider') {
      value = m.value;
      if (typeof value !== 'number' || !(value >= q.min && value <= q.max)) return;
    } else if (q.type === 'puzzle') {
      value = m.value;
      if (!Array.isArray(value) || value.length !== q.answers.length || new Set(value).size !== value.length
        || !value.every((i) => Number.isInteger(i) && i >= 0 && i < q.answers.length)) return;
    } else {
      if (!Array.isArray(m.value)) return;
      value = [...new Set(m.value)].filter((i) => Number.isInteger(i) && i >= 0 && i < q.answers.length);
      if (!value.length || (!q.multi && value.length > 1)) return;
    }
    p.answer = { value, ms: Date.now() - g.started };
    send(ws, playerState(g, p));
    toHostSoon(g);
    checkAllAnswered(g);
  },
  next(ws) {
    const { g, host } = ws.ctx || {};
    if (!host) return;
    if (g.phase === 'lobby') { if (g.players.size) nextQuestion(g); }
    else if (g.phase === 'question') reveal(g);
    else if (g.phase === 'reveal') {
      if (g.index + 1 >= g.quiz.questions.length) setPhase(g, 'podium');
      else setPhase(g, 'scoreboard');
    } else if (g.phase === 'scoreboard') nextQuestion(g);
  },
  kick(ws, m) {
    const { g, host } = ws.ctx || {};
    const p = host && g.players.get(m.id);
    if (!p) return;
    clearTimeout(p.gone);
    send(p.ws, { t: 'bye', reason: 'Du wurdest aus dem Spiel entfernt' });
    if (p.ws) p.ws.ctx = null;
    g.players.delete(p.id);
    toHost(g);
    checkAllAnswered(g);
  },
  ban(ws, m) {
    const { g, host } = ws.ctx || {};
    const p = host && g.players.get(m.id);
    if (!p) return;
    g.bannedNames.add(norm(p.name));
    if (p.deviceId) g.bannedDeviceIds.add(p.deviceId);
    clearTimeout(p.gone);
    send(p.ws, { t: 'bye', reason: 'Du wurdest für dieses Spiel gesperrt' });
    if (p.ws) p.ws.ctx = null;
    g.players.delete(p.id);
    toHost(g);
    checkAllAnswered(g);
  },
  rename(ws, m) {
    const { g, host } = ws.ctx || {};
    if (!host) return;
    const p = g.players.get(m.id);
    if (!p) return;
    const name = str(m.name, 15).replace(/[\p{Cc}\p{Cf}]/gu, '');
    if (!name) return send(ws, { t: 'player-error', error: 'Bitte einen Namen eingeben' });
    if (g.bannedNames.has(norm(name))) return send(ws, { t: 'player-error', error: 'Dieser Name ist für dieses Spiel gesperrt' });
    if (active(g).some((other) => other !== p && norm(other.name) === norm(name))) {
      return send(ws, { t: 'player-error', error: 'Name ist schon vergeben' });
    }
    p.name = name;
    broadcast(g);
  },
  lock(ws, m) {
    const { g, host } = ws.ctx || {};
    if (host) { g.locked = Boolean(m.value); toHost(g); }
  },
  report(ws) {
    const { g, host } = ws.ctx || {};
    if (host) send(ws, { t: 'report', csv: csv(g) });
  },
  end(ws) {
    const { g, host } = ws.ctx || {};
    if (!host) return;
    ws.ctx = null;
    destroy(g, 'Das Spiel wurde beendet');
  },
};

function disconnected(ws) {
  const { g, p, host } = ws.ctx || {};
  if (!g || games.get(g.pin) !== g) return;
  if (host) {
    g.host = null;
    g.hostGone = setTimeout(() => destroy(g, 'Der Moderator ist nicht mehr da'), 10 * 60_000);
  } else {
    p.ws = null;
    if (g.phase === 'lobby') p.gone = setTimeout(() => { g.players.delete(p.id); toHost(g); }, 20_000);
    toHostSoon(g);
    checkAllAnswered(g);
  }
}

/* ---------- HTTP ---------- */
const STATIC = {
  '/': ['index.html', 'text/html'], '/host': ['host.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  '/common.js': ['common.js', 'text/javascript'], '/player.js': ['player.js', 'text/javascript'], '/host.js': ['host.js', 'text/javascript'],
};
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https: http:; connect-src 'self' ws: wss:",
};
function reply(res, code, body, type = 'application/json') {
  res.writeHead(code, { ...HEADERS, 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function readBody(req, limit = 500_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Zu groß')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return reply(res, 200, fs.readFileSync(path.join(__dirname, 'public', file)), type);
    }
    if (req.method === 'GET' && url.pathname === '/qr') {
      const pin = url.searchParams.get('pin') || '';
      if (!games.has(pin)) return reply(res, 404, { error: 'unbekannt' });
      const requestedOrigin = url.searchParams.get('origin');
      let browserOrigin;
      if (requestedOrigin) {
        try {
          const parsed = new URL(requestedOrigin);
          if (!['http:', 'https:'].includes(parsed.protocol)) return reply(res, 400, { error: 'Ungültige Adresse' });
          browserOrigin = parsed.origin;
        } catch { return reply(res, 400, { error: 'Ungültige Adresse' }); }
      }
      const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const scheme = url.searchParams.get('scheme') === 'https:' || (url.searchParams.get('scheme') !== 'http:' && forwardedProto === 'https')
        ? 'https' : 'http';
      const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
      const origin = browserOrigin || PUBLIC_URL || `${scheme}://${forwardedHost || req.headers.host}`;
      return reply(res, 200, await QRCode.toString(`${origin}/?pin=${pin}`, { type: 'svg', margin: 1 }), 'image/svg+xml');
    }
    if (req.method === 'GET' && url.pathname === '/settings') return reply(res, 200, publicSettings());
    if (req.method === 'GET' && url.pathname === '/background') {
      const m = /^data:(image\/\w+);base64,(.+)$/.exec(settings.image);
      if (!m) return reply(res, 404, { error: 'kein Bild' });
      res.writeHead(200, { ...HEADERS, 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' });
      return res.end(Buffer.from(m[2], 'base64'));
    }
    if (url.pathname === '/api/settings' && req.method === 'PUT') {
      const ip = clientIp(req);
      if (blocked(ip)) return reply(res, 429, { error: 'Zu viele Versuche' });
      if (!passwordOk(decodeURIComponent(req.headers['x-password'] || ''))) { fail(ip); return reply(res, 401, { error: 'Falsches Passwort' }); }
      settings = cleanSettings(JSON.parse(await readBody(req, 3_000_000)), settings);
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings));
      for (const client of wss.clients) send(client, { t: 'theme' });
      return reply(res, 200, publicSettings());
    }
    if (url.pathname.startsWith('/api/quizzes')) {
      const ip = clientIp(req);
      if (blocked(ip)) return reply(res, 429, { error: 'Zu viele Versuche' });
      if (!passwordOk(decodeURIComponent(req.headers['x-password'] || ''))) { fail(ip); return reply(res, 401, { error: 'Falsches Passwort' }); }
      const qid = url.pathname.split('/')[3];
      if (qid && !validId(qid)) return reply(res, 400, { error: 'Ungültige ID' });
      if (req.method === 'GET' && !qid) return reply(res, 200, listQuizzes());
      if (req.method === 'GET') { const q = loadQuiz(qid); return q ? reply(res, 200, q) : reply(res, 404, { error: 'Nicht gefunden' }); }
      if (req.method === 'PUT' || (req.method === 'POST' && !qid)) {
        const quiz = cleanQuiz(JSON.parse(await readBody(req)));
        const target = qid || id(8);
        fs.writeFileSync(quizFile(target) + '.tmp', JSON.stringify(quiz, null, 2));
        fs.renameSync(quizFile(target) + '.tmp', quizFile(target));
        return reply(res, 200, { id: target });
      }
      if (req.method === 'DELETE' && qid) { fs.rmSync(quizFile(qid), { force: true }); return reply(res, 200, {}); }
    }
    reply(res, 404, { error: 'Nicht gefunden' });
  } catch (e) {
    if (!res.headersSent) reply(res, 400, { error: e.message });
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', (ws, req) => {
  ws.ip = clientIp(req);
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (data) => {
    try {
      const m = JSON.parse(data);
      if (Object.hasOwn(handlers, m.t)) handlers[m.t](ws, m);
    } catch (e) { console.error('Nachricht verworfen:', e.message); }
  });
  ws.on('close', () => disconnected(ws));
  ws.on('error', () => {});
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 25_000).unref();

server.listen(PORT, () => {
  console.log(`OpenHoot läuft: http://localhost:${PORT}  (Moderator: /host, Spielerlimit: ${MAX_PLAYERS === Infinity ? 'keins' : MAX_PLAYERS})`);
  if (!process.env.HOST_PASSWORD) console.log(`Moderator-Passwort (neu bei jedem Start): ${PASSWORD}`);
});
