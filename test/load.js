'use strict';
// Lasttest: startet ein Spiel und simuliert Spieler. Aufruf: HOST_PASSWORD=... node test/load.js [Anzahl]
const WebSocket = require('ws');
const URL_ = process.env.URL || 'ws://localhost:3000/ws';
const N = Number(process.argv[2] || 130);
const password = process.env.HOST_PASSWORD;
const open = (onMsg) => new Promise((res, rej) => {
  const ws = new WebSocket(URL_);
  ws.on('message', (d) => onMsg(JSON.parse(d), ws));
  ws.on('open', () => res(ws));
  ws.on('error', rej);
});
const say = (ws, m) => ws.send(JSON.stringify(m));
const lat = [];
let joined = 0;
const players = [];
const results = [];

(async () => {
  let pin, started = false, phaseSeen = '';
  const host = await open(async (m, ws) => {
    if (m.t === 'error') throw new Error(m.error);
    if (m.t === 'hosting' && !pin) {
      pin = m.pin;
      for (let i = 0; i < N; i++) {
        let sent = 0, answeredIndex = -1;
        const p = await open((s, w) => {
          if (s.t === 'joined') joined++;
          if (s.t === 'error') results.push(s.error);
          if (s.t !== 'state') return;
          if (s.phase === 'question' && !s.answered && answeredIndex !== s.index) {
            answeredIndex = s.index;
            const q = s.question;
            const value = q.type === 'type' ? 'stuttgart' : q.type === 'slider' ? q.min + Math.floor(Math.random() * (q.max - q.min + 1))
              : q.type === 'puzzle' ? q.answers.map((_, i) => i).sort(() => Math.random() - 0.5) : [Math.floor(Math.random() * q.answers.length)];
            setTimeout(() => { sent = performance.now(); say(w, { t: 'answer', q: s.index, value }); }, Math.random() * 1000);
          } else if (s.phase === 'question' && s.answered && sent) { lat.push(performance.now() - sent); sent = 0; }
        });
        players.push(p);
        say(p, { t: 'join', pin, name: 'Bot' + i });
      }
    }
    if (m.t !== 'state') return;
    if (m.phase === 'lobby' && m.players.length === N && !started) { started = true; say(ws, { t: 'next' }); }
    const key = m.phase + m.index;
    if (key === phaseSeen) return;
    phaseSeen = key;
    if (m.phase === 'reveal' || m.phase === 'scoreboard') say(ws, { t: 'next' });
    if (m.phase === 'podium') {
      lat.sort((a, b) => a - b);
      console.log(`${joined}/${N} beigetreten, ${lat.length} Antworten bestätigt, Fehler: ${results.length}`);
      console.log(`Antwort-Latenz Median ${lat[lat.length >> 1].toFixed(1)} ms, p99 ${lat[Math.floor(lat.length * 0.99)].toFixed(1)} ms`);
      console.log('Top 3:', m.top.slice(0, 3).map((p) => `${p.name} ${p.score}`).join(', '));
      say(ws, { t: 'end' });
      setTimeout(() => process.exit(joined === N ? 0 : 1), 200);
    }
  });
  say(host, { t: 'create', quizId: 'demo', password });
  setTimeout(() => { console.error('Zeitüberschreitung'); process.exit(1); }, 90_000).unref();
})();
