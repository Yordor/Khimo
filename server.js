// อย่าไปเชื่อนะไอ่นี่มันขี้โม้ — เซิร์ฟเวอร์เกม (ข้อมูลทั้งหมดอยู่ในหน่วยความจำ)
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 5e6, pingInterval: 20000, pingTimeout: 20000 });

const MAX_PLAYERS = 16;
const MIN_PLAYERS = 2;
const PICK_GRACE = 90e3;   // เปิดคลังรูปในมือถือแล้วเน็ตหลุดได้ เลยให้เวลานานหน่อย
const GUESS_GRACE = 15e3;
const HOST_GRACE = 20e3;
const ROOM_TTL = 10 * 60e3;

const rooms = new Map();
const images = new Map(); // id -> Buffer

app.get('/healthz', (_, res) => res.send('ok'));
app.get('/photo/:id', (req, res) => {
  const buf = images.get(req.params.id);
  if (!buf) return res.sendStatus(404);
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  res.send(buf);
});
app.use(express.static(path.join(__dirname, 'public')));

const rid = (n = 12) => crypto.randomBytes(n).toString('hex');
const clean = (s, max) => [...String(s ?? '').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
const shuffle = a => {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
function newCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  let c;
  do c = Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join(''); while (rooms.has(c));
  return c;
}

/* ---------- ห้อง ---------- */
function createRoom() {
  const room = {
    code: newCode(), players: new Map(), hostId: null, phase: 'lobby',
    settings: { rounds: 1, guessTime: 60, reveal: 'before' },
    round: 0, queue: [], presenterId: null, turn: 0, cards: [], endsAt: 0, timer: null, lastSeen: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}
function dropImages(room) { for (const c of room.cards) images.delete(c.img); room.cards = []; }
function destroy(room) {
  clearTimeout(room.timer); dropImages(room);
  for (const p of room.players.values()) clearTimeout(p.gone);
  rooms.delete(room.code);
}
const online = room => [...room.players.values()].filter(p => p.connected);
const guessers = room => [...room.players.values()].filter(p => p.id !== room.presenterId);

function viewFor(room, me) {
  const isP = me.id === room.presenterId;
  const result = room.phase === 'result';
  return {
    code: room.code, phase: room.phase, turn: room.turn, round: room.round, settings: room.settings,
    me: me.id, hostId: room.hostId, presenterId: room.presenterId,
    left: room.queue.filter(id => room.players.get(id)?.connected).length,
    remain: room.phase === 'guess' && room.endsAt ? Math.max(0, room.endsAt - Date.now()) : null,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, color: p.color, score: p.score, caught: p.caught, fooled: p.fooled,
      connected: p.connected, locked: room.phase === 'guess' && p.locked, gained: result ? p.gained : 0,
    })),
    myGuess: me.guess, myLocked: me.locked,
    cards: room.cards.map(c => ({
      name: c.name, open: c.open,
      // ห้ามส่งเฉลยหรือรูปที่ยังไม่เปิดให้คนทาย
      img: c.open || isP || result ? '/photo/' + c.img : null,
      truth: isP || result ? c.truth : null,
      real: isP || result ? c.real : null,
      votes: result ? c.votes : null,
    })),
  };
}
function push(room) {
  for (const p of room.players.values()) if (p.sid) io.to(p.sid).emit('state', viewFor(room, p));
}

/* ---------- ลำดับเกม ---------- */
function startGame(room) {
  for (const p of room.players.values()) Object.assign(p, { score: 0, caught: 0, fooled: 0, gained: 0 });
  room.round = 0; room.queue = []; room.presenterId = null;
  nextTurn(room);
}
function takeFromQueue(room) {
  const i = room.queue.findIndex(id => room.players.get(id)?.connected);
  return i < 0 ? null : room.queue.splice(i, 1)[0];
}
function nextTurn(room) {
  clearTimeout(room.timer); room.endsAt = 0;
  dropImages(room);
  let id = takeFromQueue(room);
  if (!id) {
    if (room.round >= room.settings.rounds || !online(room).length) return endGame(room);
    room.round++;
    room.queue = shuffle([...room.players.keys()]);
    // ไม่ให้คนเดิมโดนสองตาติด
    if (room.queue.length > 1 && room.queue[0] === room.presenterId) room.queue.push(room.queue.shift());
    id = takeFromQueue(room);
  }
  room.presenterId = id; room.turn++; room.phase = 'pick';
  for (const p of room.players.values()) Object.assign(p, { guess: [null, null], locked: false, gained: 0 });
  push(room);
}
function endGame(room) {
  clearTimeout(room.timer); room.endsAt = 0; dropImages(room);
  room.presenterId = null; room.phase = 'end';
  push(room);
}
function startGuess(room) {
  room.phase = 'guess';
  const t = room.settings.guessTime;
  if (t) {
    room.endsAt = Date.now() + t * 1000;
    clearTimeout(room.timer);
    room.timer = setTimeout(() => finishGuess(room), t * 1000 + 400);
  }
  push(room);
}
function checkLocked(room) {
  if (room.phase !== 'guess') return;
  const waiting = guessers(room).filter(p => !p.locked && (p.connected || Date.now() - p.leftAt < GUESS_GRACE));
  if (!waiting.length && guessers(room).some(p => p.locked)) finishGuess(room);
}
function finishGuess(room) {
  if (room.phase !== 'guess') return;
  clearTimeout(room.timer); room.endsAt = 0;
  const boss = room.players.get(room.presenterId);
  room.cards.forEach((c, i) => {
    c.open = true; c.votes = [];
    for (const p of guessers(room)) {
      const g = p.guess[i];
      if (g === null) continue;
      const ok = g === c.truth;
      c.votes.push({ id: p.id, guess: g });
      if (ok) { p.score++; p.gained++; p.caught++; }
      else if (boss) { boss.score++; boss.gained++; boss.fooled++; }
    }
  });
  room.phase = 'result';
  push(room);
}
function openCard(room, i) {
  const c = room.cards[i];
  if (room.phase !== 'show' || !c || c.open) return;
  c.open = true;
  push(room);
  if (room.cards.every(x => x.open)) {
    const turn = room.turn;
    setTimeout(() => { if (rooms.get(room.code) === room && room.turn === turn && room.phase === 'show') startGuess(room); }, 1300);
  }
}

/* ---------- เข้า/ออก ---------- */
const COLORS = ['#3f9aa4', '#e0574a', '#e39a2d', '#4d8f4b', '#c4528f', '#4a6fc4', '#8a5a3a', '#7a7a2c',
  '#2f6f62', '#a33b56', '#5b6b7c', '#b3702a', '#3c7fb0', '#9c4db0', '#5f8f2f', '#474747'];

function attach(socket, room, p) {
  if (p.sid && p.sid !== socket.id) {
    const old = io.sockets.sockets.get(p.sid);
    if (old) { old.data = {}; old.emit('kicked', 'เปิดเกมจากอีกแท็บแล้ว'); }
  }
  clearTimeout(p.gone);
  p.sid = socket.id; p.connected = true;
  socket.data = { code: room.code, pid: p.id };
  if (!room.hostId || !room.players.has(room.hostId)) room.hostId = p.id;
}
function leave(room, p, forGood) {
  p.connected = false; p.sid = null; p.leftAt = Date.now();
  clearTimeout(p.gone);
  const handHost = () => {
    if (room.hostId === p.id) { const n = online(room)[0]; if (n) room.hostId = n.id; }
  };
  if (room.phase === 'lobby' && forGood) { room.players.delete(p.id); handHost(); push(room); return; }
  if (forGood) { p.leftAt = 0; handHost(); }
  push(room);
  const turn = room.turn, t0 = Date.now();
  const later = (ms, fn) => setTimeout(() => {
    if (rooms.get(room.code) === room && !p.connected && p.leftAt <= t0) fn();
  }, forGood ? 50 : ms);
  p.gone = later(HOST_GRACE, () => {
    handHost();
    if (room.phase === 'lobby') room.players.delete(p.id);
    push(room);
  });
  later(GUESS_GRACE + 100, () => checkLocked(room));
  later(PICK_GRACE, () => {
    if (room.turn !== turn || room.presenterId !== p.id) return;
    if (room.phase === 'pick') nextTurn(room);
    else if (room.phase === 'show') room.cards.forEach((_, i) => openCard(room, i));
  });
}

io.on('connection', socket => {
  const ctx = () => {
    const room = rooms.get(socket.data.code), p = room?.players.get(socket.data.pid);
    return room && p ? { room, p, host: room.hostId === p.id, boss: room.presenterId === p.id } : null;
  };
  // ครอบทุก event: กัน payload แปลกๆ ทำเซิร์ฟเวอร์ล่ม
  const on = (ev, fn) => socket.on(ev, (data, ack) => {
    if (typeof data === 'function') { ack = data; data = {}; }
    const reply = typeof ack === 'function' ? ack : () => {};
    try { fn(data && typeof data === 'object' ? data : {}, reply); }
    catch (e) { console.error(ev, e); reply({ error: 'มีอะไรพังนิดหน่อย ลองใหม่อีกที' }); }
  });
  const inRoom = (ev, fn) => on(ev, (d, reply) => {
    const c = ctx();
    if (!c) return reply({ error: 'หลุดจากห้องแล้ว' });
    fn(c, d, reply);
  });

  on('join', (d, reply) => {
    const name = clean(d.name, 16);
    if (!name) return reply({ error: 'ใส่ชื่อก่อน' });
    let room;
    if (d.create) room = createRoom();
    else {
      room = rooms.get(clean(d.code, 4).toUpperCase());
      if (!room) return reply({ error: 'ไม่เจอห้องนี้ เช็กรหัสอีกที' });
    }
    const same = [...room.players.values()].find(p => p.name === name);
    if (same?.connected) return reply({ error: 'มีคนใช้ชื่อนี้ในห้องแล้ว' });
    let p = same; // ชื่อเดิมที่หลุดไป = กลับมานั่งที่เดิม
    if (!p) {
      if (room.players.size >= MAX_PLAYERS) return reply({ error: 'ห้องเต็มแล้ว' });
      const used = new Set([...room.players.values()].map(x => x.color));
      p = { id: rid(6), name, color: COLORS.find(c => !used.has(c)) || COLORS[0], score: 0, caught: 0, fooled: 0, gained: 0, guess: [null, null], locked: false };
      room.players.set(p.id, p);
      if (!['lobby', 'end'].includes(room.phase)) room.queue.push(p.id);
    }
    p.token = rid();
    attach(socket, room, p);
    reply({ code: room.code, token: p.token });
    push(room);
  });
  on('rejoin', (d, reply) => {
    const room = rooms.get(String(d.code));
    const p = room && [...room.players.values()].find(x => x.token === d.token);
    if (!p) return reply({ error: 'gone' });
    attach(socket, room, p);
    reply({ ok: true });
    push(room);
  });
  inRoom('leave', ({ room, p }, d, reply) => { socket.data = {}; leave(room, p, true); reply({ ok: true }); });

  inRoom('settings', ({ room, host }, d) => {
    if (!host || room.phase !== 'lobby') return;
    const s = room.settings;
    if ([1, 2, 3, 5].includes(d.rounds)) s.rounds = d.rounds;
    if ([0, 30, 60, 120].includes(d.guessTime)) s.guessTime = d.guessTime;
    if (['before', 'after'].includes(d.reveal)) s.reveal = d.reveal;
    push(room);
  });
  inRoom('start', ({ room, host }, d, reply) => {
    if (!host || room.phase !== 'lobby') return;
    if (online(room).length < MIN_PLAYERS) return reply({ error: `ต้องมีอย่างน้อย ${MIN_PLAYERS} คน` });
    startGame(room);
  });
  inRoom('lobby', ({ room, host }) => {
    if (!host || room.phase !== 'end') return;
    for (const p of [...room.players.values()]) if (!p.connected) room.players.delete(p.id);
    room.phase = 'lobby'; push(room);
  });

  inRoom('submit', ({ room, boss }, d, reply) => {
    if (!boss || room.phase !== 'pick') return reply({ error: 'ไม่ใช่ตาของคุณแล้ว' });
    const list = Array.isArray(d.cards) ? d.cards : [];
    if (list.length < 1 || list.length > 2) return reply({ error: 'ใส่ 1-2 รูป' });
    const cards = [];
    for (const c of list) {
      const name = clean(c?.name, 40), img = c?.img;
      if (!Buffer.isBuffer(img) || img.length < 4 || img.length > 2e6 || img[0] !== 0xff || img[1] !== 0xd8) return reply({ error: 'รูปใช้ไม่ได้ ลองรูปอื่น' });
      if (!name) return reply({ error: 'ตั้งชื่อให้ครบก่อน' });
      if (typeof c.truth !== 'boolean') return reply({ error: 'ติ๊กก่อนว่าชื่อจริงหรือโม้' });
      cards.push({ name, truth: c.truth, real: c.truth ? '' : clean(c.real, 40), data: img });
    }
    room.cards = cards.map(({ data, ...c }) => {
      const id = rid(); images.set(id, data);
      return { ...c, img: id, open: false, votes: null };
    });
    reply({ ok: true });
    if (room.settings.reveal === 'before') { room.phase = 'show'; push(room); } else startGuess(room);
  });
  inRoom('open', ({ room, boss, host }, d) => {
    if (boss) openCard(room, d.i);
    else if (host && !room.players.get(room.presenterId)?.connected) room.cards.forEach((_, i) => openCard(room, i));
  });
  inRoom('guess', ({ room, p, boss }, d) => {
    if (boss || room.phase !== 'guess' || p.locked) return;
    if (!room.cards[d.i] || typeof d.v !== 'boolean') return;
    p.guess[d.i] = d.v;
  });
  inRoom('lock', ({ room, p, boss }) => {
    if (boss || room.phase !== 'guess' || p.locked) return;
    if (room.cards.some((_, i) => p.guess[i] === null)) return;
    p.locked = true; push(room); checkLocked(room);
  });
  inRoom('skip', ({ room, host }, d) => {
    if (!host || d.turn !== room.turn) return;
    if (room.phase === 'pick') nextTurn(room);
    else if (room.phase === 'guess') finishGuess(room);
  });
  inRoom('next', ({ room, host, boss }, d) => {
    if ((host || boss) && room.phase === 'result' && d.turn === room.turn) nextTurn(room);
  });

  socket.on('disconnect', () => { const c = ctx(); if (c && c.p.sid === socket.id) leave(c.room, c.p, false); });
});

setInterval(() => {
  for (const r of [...rooms.values()]) {
    if (online(r).length) r.lastSeen = Date.now();
    else if (Date.now() - r.lastSeen > ROOM_TTL) destroy(r);
  }
}, 60e3).unref();

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`เปิดเกมที่ http://localhost:${PORT}`));
