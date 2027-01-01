'use strict';
const app = document.getElementById('app');
const socket = io();
let S = null;        // state ล่าสุดจากเซิร์ฟเวอร์
let view = null;     // { key, update }
let deadline = 0;
let sess = load();

/* ---------- ตัวช่วย ---------- */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k === 'cls' ? 'class' : k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter(x => x != null && x !== false));
function mark(yes) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'mark'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', yes ? 'M3 13l6 6L21 5' : 'M4 4l16 16M20 4L4 20');
  s.append(p); return s;
}
function load() { try { return JSON.parse(sessionStorage.getItem('khimo')); } catch { return null; } }
function save(v) { sess = v; try { v ? sessionStorage.setItem('khimo', JSON.stringify(v)) : sessionStorage.removeItem('khimo'); } catch {} }
const myName = v => { try { return v === undefined ? localStorage.getItem('khimo-name') || '' : localStorage.setItem('khimo-name', v); } catch { return ''; } };
let toastT;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2800);
}
const send = (ev, data = {}) => new Promise(ok => {
  socket.timeout(20000).emit(ev, data, (err, r) => {
    const res = err ? { error: 'เน็ตช้า ลองอีกที' } : r || {};
    if (res.error) toast(res.error);
    ok(res);
  });
});
const tell = (ev, data = {}) => socket.emit(ev, data, r => r?.error && toast(r.error));
const P = id => S.players.find(p => p.id === id) || { name: '?', color: '#555' };
const av = p => h('span', { cls: 'av', style: `--c:${p.color}`, 'aria-hidden': 'true' }, (p.name.match(/[ก-ฮA-Za-z0-9]/) || [[...p.name][0]])[0].toUpperCase());
const isHost = () => S.hostId === S.me;
const isBoss = () => S.presenterId === S.me;
const title = () => h('h1', { cls: 'title' }, h('span', {}, 'อย่าไปเชื่อนะ'), h('span', { cls: 'taped' }, 'ไอ่นี่มันขี้โม้'));
const zoom = document.getElementById('zoom');
zoom.addEventListener('click', () => zoom.close());
function openZoom(src) { zoom.firstElementChild.src = src; zoom.showModal(); }

/* ---------- เชื่อมต่อ ---------- */
socket.on('connect', async () => {
  if (!sess) return S ? goHome() : null;
  socket.emit('rejoin', sess, r => { if (r?.error) { toast('ห้องนี้ปิดไปแล้ว'); goHome(); } });
});
socket.on('disconnect', () => S && toast('เน็ตหลุด กำลังต่อใหม่…'));
socket.on('kicked', msg => { toast(msg); goHome(); });
socket.on('state', s => {
  S = s;
  deadline = s.remain == null ? 0 : Date.now() + s.remain;
  render();
});
function goHome() { save(null); S = null; view = null; home(); }
async function leaveRoom() {
  if (S.phase !== 'lobby' && S.phase !== 'end' && !confirm('ออกจากห้องเลยไหม?')) return;
  await send('leave'); history.replaceState(null, '', '/'); goHome();
}

/* ---------- หน้าแรก ---------- */
function home() {
  const invited = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 4);
  const name = h('input', { cls: 'field', placeholder: 'ชื่อของคุณ', 'aria-label': 'ชื่อของคุณ', maxlength: 16, autocomplete: 'nickname', value: myName() });
  const code = h('input', { cls: 'field code-in', placeholder: 'รหัสห้อง', 'aria-label': 'รหัสห้อง', maxlength: 4, autocomplete: 'off', autocapitalize: 'characters', value: invited });
  let busy = false;
  async function join(create) {
    if (!name.value.trim()) { name.focus(); return toast('ใส่ชื่อก่อน'); }
    if (!create && code.value.trim().length < 4) { code.focus(); return toast('ใส่รหัสห้อง 4 ตัว'); }
    if (busy) return; busy = true;
    const r = await send('join', { name: name.value, code: code.value, create });
    busy = false;
    if (r.error) return;
    myName(name.value.trim()); save({ code: r.code, token: r.token });
    history.replaceState(null, '', '/?room=' + r.code);
  }
  const create = h('button', { cls: invited ? 'btn' : 'btn main', type: 'button', onclick: () => join(true) }, 'สร้างห้องใหม่');
  const form = h('form', { cls: 'row', onsubmit: e => { e.preventDefault(); join(false); } }, code, h('button', { cls: invited ? 'btn main' : 'btn' }, 'เข้าห้อง'));
  const or = h('div', { cls: 'or' }, 'หรือ');
  fill(app, h('main', { cls: 'home' },
    h('img', { cls: 'deco l', src: 'img/cloth-a.webp', alt: '' }), h('img', { cls: 'deco r', src: 'img/cloth-b.webp', alt: '' }),
    title(),
    h('div', { cls: 'panel' }, name, invited ? [form, or, create] : [create, or, form])));
}

/* ---------- เลือกหน้าจอ ---------- */
function render() {
  if (!S) return;
  // สร้างหน้าใหม่เฉพาะตอนเปลี่ยนช่วง ไม่งั้นข้อความที่พิมพ์ค้างอยู่จะหาย
  const stage = S.phase === 'show' || S.phase === 'guess' ? 'table' : S.phase;
  const key = [stage, S.turn, S.me].join();
  if (view?.key !== key) {
    if (zoom.open) zoom.close();
    const make = { lobby, pick, table, result, end }[stage];
    view = { key, update: null };
    view.update = make();
    window.scrollTo(0, 0);
  }
  view.update?.();
}

/* ---------- ล็อบบี้ ---------- */
function lobby() {
  const link = location.origin + '/?room=' + S.code;
  const people = h('ul', { cls: 'people' }), count = h('h2'), settings = h('div'), go = h('div', { cls: 'go' });
  async function share() {
    if (navigator.share && matchMedia('(pointer:coarse)').matches) return navigator.share({ title: document.title, url: link }).catch(() => {});
    try { await navigator.clipboard.writeText(link); toast('คัดลอกลิงก์แล้ว'); } catch { prompt('คัดลอกลิงก์นี้', link); }
  }
  fill(app, h('main', { cls: 'lobby' }, h('div', { cls: 'center' }, title()),
    h('div', { cls: 'cols' },
      h('section', { cls: 'panel' }, h('h2', {}, 'รหัสห้อง'), h('div', { cls: 'code' }, S.code),
        h('button', { cls: 'btn', style: 'margin:10px 0 20px', onclick: share }, 'ส่งลิงก์ชวนเพื่อน'), count, people),
      h('section', { cls: 'panel' }, settings)),
    go, h('div', { cls: 'center' }, h('button', { cls: 'link', onclick: leaveRoom }, 'ออกจากห้อง'))));
  const seg = (label, key, opts) => h('fieldset', { cls: 'set' }, h('legend', {}, label),
    h('div', { cls: 'seg' }, opts.map(([v, t]) => h('button', { type: 'button', disabled: !isHost(), 'aria-pressed': String(S.settings[key] === v), onclick: () => tell('settings', { [key]: v }) }, t))));
  return () => {
    count.textContent = `ผู้เล่น ${S.players.length} คน`;
    fill(people, S.players.map(p => h('li', { cls: 'chip' + (p.connected ? '' : ' off') }, av(p), h('span', { cls: 'nm' }, p.name + (p.id === S.hostId ? ' (หัวห้อง)' : '')))));
    fill(settings,
      seg('วนให้ครบทุกคนกี่รอบ', 'rounds', [[1, '1'], [2, '2'], [3, '3'], [5, '5']]),
      seg('เวลาทาย', 'guessTime', [[30, '30 วิ'], [60, '60 วิ'], [120, '2 นาที'], [0, 'ไม่จับเวลา']]),
      seg('เปิดผ้าคลุมรูปเมื่อไหร่', 'reveal', [['before', 'ก่อนทาย'], ['after', 'ตอนเฉลย']]),
      h('p', { cls: 'hint' }, S.settings.reveal === 'before' ? 'เห็นรูปก่อน แล้วค่อยทายว่าชื่อที่ตั้งเป็นชื่อจริงไหม' : 'เห็นแค่ชื่อกับผ้าคลุม ต้องซักคนส่งเอาเองล้วนๆ'));
    const n = S.players.filter(p => p.connected).length;
    fill(go, isHost()
      ? [h('button', { cls: 'btn main', disabled: n < 2, onclick: () => tell('start') }, 'เริ่มเกม'), n < 2 && h('p', { cls: 'hint' }, 'รอเพื่อนอีกอย่างน้อย 1 คน')]
      : h('p', { cls: 'wtg' }, h('b', {}, `รอ ${P(S.hostId).name} กดเริ่ม`)));
  };
}

/* ---------- โครงในเกม ---------- */
function frame(...stage) {
  const info = h('span'), clock = h('span', { cls: 'clock', role: 'timer', hidden: true }), list = h('ul'), host = h('span');
  fill(app, h('header', { cls: 'bar' }, h('b', {}, S.code), info, h('span', { cls: 'sp' }), host, clock, h('button', { cls: 'link', onclick: leaveRoom }, 'ออก')),
    h('main', { cls: 'stage' }, ...stage), h('footer', { cls: 'foot' }, list));
  return ({ scores = true } = {}) => {
    info.textContent = `รอบ ${S.round}/${S.settings.rounds}` + (S.left ? ` เหลืออีก ${S.left} คน` : ' คนสุดท้ายของรอบ');
    const turn = S.turn;
    fill(host, isHost() && S.phase === 'pick' && !isBoss() && h('button', { cls: 'link', onclick: () => tell('skip', { turn }) }, 'ข้ามคนนี้'),
      isHost() && S.phase === 'guess' && h('button', { cls: 'link', onclick: () => tell('skip', { turn }) }, 'เฉลยเลย'));
    clock.hidden = !deadline;
    fill(list, S.players.map(p => h('li', { cls: (p.id === S.presenterId ? 'boss' : '') + (p.connected ? '' : ' off') }, av(p),
      h('span', { style: 'min-width:0' }, h('span', { cls: 'nm' }, p.name),
        h('small', {}, `${p.score - (scores ? 0 : p.gained)} แต้ม `,
          scores && p.gained ? h('span', { cls: 'up' }, '+' + p.gained)
            : !p.connected ? 'หลุด' : p.id === S.presenterId ? 'คนส่งรูป' : S.phase === 'guess' ? (p.locked ? 'ทายแล้ว' : 'กำลังคิด') : '')))));
  };
}
setInterval(() => {
  const c = document.querySelector('.clock');
  if (!c || !deadline) return;
  const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (c.textContent !== t) c.textContent = t;
  c.classList.toggle('hot', s <= 10);
}, 200);
const say = (head, sub) => h('div', { cls: 'say' }, h('h2', {}, head), sub && h('p', {}, sub));

/* ---------- คนส่งรูป ---------- */
async function shrink(file) {
  let src, w, ht, url;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); w = src.width; ht = src.height; }
  catch {
    url = URL.createObjectURL(file); src = new Image(); src.src = url;
    try { await src.decode(); } catch { URL.revokeObjectURL(url); throw new Error('bad'); }
    w = src.naturalWidth; ht = src.naturalHeight;
  }
  const k = Math.min(1, 1280 / Math.max(w, ht));
  const c = h('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(ht * k));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
  if (url) URL.revokeObjectURL(url);
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .84));
  if (!blob) throw new Error('bad');
  return blob;
}
const tf = (labels, get, set) => {
  const bs = [true, false].map(v => h('button', { type: 'button', cls: v ? 'y' : 'n', onclick: () => { set(v); paint(); } }, mark(v), h('span', {}, labels[v ? 0 : 1])));
  const paint = off => bs.forEach((b, i) => { b.setAttribute('aria-pressed', String(get() === !i)); if (off !== undefined) b.disabled = off; });
  paint();
  return { el: h('div', { cls: 'tf' }, bs), paint };
};
function pick() {
  if (!isBoss()) {
    const up = frame(say(`ตานี้ของ ${P(S.presenterId).name}`, 'กำลังเลือกรูปกับคิดชื่ออยู่ เตรียมจับโกหกได้เลย'),
      h('div', { cls: 'cards' }, [0, 1].map(() => h('div', { cls: 'slot' }, h('div', { cls: 'card' }, h('div', { cls: 'cloth' }))))));
    return () => up();
  }
  const slots = [0, 1].map(i => {
    const d = { blob: null, url: '', truth: null };
    const file = h('input', { type: 'file', accept: 'image/*', cls: 'vis', tabindex: -1, 'aria-hidden': 'true', onchange: () => { if (file.files[0]) d.put(file.files[0]); file.value = ''; } });
    const box = h('button', { type: 'button', cls: 'photo drop', 'aria-label': `เลือกรูปที่ ${i + 1}`, onclick: () => file.click() });
    const x = h('button', { type: 'button', cls: 'x', 'aria-label': `เอารูปที่ ${i + 1} ออก`, hidden: true, onclick: () => { URL.revokeObjectURL(d.url); Object.assign(d, { blob: null, url: '', truth: null }); name.value = real.value = ''; draw(); } }, '✕');
    const name = h('input', { cls: 'field', maxlength: 40, placeholder: 'ตั้งชื่อรูปนี้', 'aria-label': `ชื่อรูปที่ ${i + 1}`, oninput: ready });
    const real = h('input', { cls: 'field', maxlength: 40, placeholder: 'ชื่อจริงคือ… (ไม่ใส่ก็ได้)', 'aria-label': `ชื่อจริงของรูปที่ ${i + 1}` });
    const t = tf(['จริง', 'โม้'], () => d.truth, v => { d.truth = v; real.hidden = v; ready(); });
    const extra = h('div', { style: 'display:grid;gap:10px;width:100%' }, name, t.el, real);
    function draw() {
      box.classList.toggle('has', !!d.blob);
      fill(box, d.blob ? h('img', { src: d.url, alt: 'รูปที่เลือก แตะเพื่อเปลี่ยน' }) : [h('span', { cls: 'plus' }, '+'), h('span', {}, i ? 'รูปที่ 2' : 'เลือกรูป'), i ? h('small', {}, 'ไม่ใส่ก็ได้') : null]);
      x.hidden = extra.hidden = !d.blob; real.hidden = d.truth !== false; t.paint(); ready();
    }
    d.put = async f => {
      const turn = S?.turn;
      try { const b = await shrink(f); if (S?.turn !== turn) return; URL.revokeObjectURL(d.url); d.blob = b; d.url = URL.createObjectURL(b); draw(); }
      catch { toast('เปิดรูปนี้ไม่ได้ ลองรูปอื่น'); }
    };
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('over'); });
    box.addEventListener('dragleave', () => box.classList.remove('over'));
    box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('over'); if (e.dataTransfer.files[0]) d.put(e.dataTransfer.files[0]); });
    return Object.assign(d, { name, real, draw, el: h('div', { cls: 'slot' }, h('div', { cls: 'card' }, box, x), file, extra) });
  });
  let sending = false;
  const btn = h('button', { cls: 'btn main', onclick: async () => {
    sending = true; ready(); btn.textContent = 'กำลังส่ง…';
    const r = await send('submit', { cards: slots.filter(s => s.blob).map(s => ({ name: s.name.value, truth: s.truth, real: s.real.value, img: s.blob })) });
    if (r.error) { sending = false; btn.textContent = 'ส่งให้เพื่อนทาย'; ready(); }
  } }, 'ส่งให้เพื่อนทาย');
  const why = h('p', { cls: 'hint', role: 'status' });
  function ready() {
    if (!btn) return;
    const used = slots.filter(s => s.blob);
    const miss = !used.length ? 'เลือกอย่างน้อย 1 รูป' : used.some(s => !s.name.value.trim()) ? 'ยังตั้งชื่อไม่ครบ' : used.some(s => s.truth === null) ? 'ติ๊กก่อนว่าชื่อไหนจริง ชื่อไหนโม้' : '';
    btn.disabled = !!miss || sending; why.textContent = miss || 'เพื่อนจะไม่เห็นที่ติ๊กไว้จนกว่าจะเฉลย';
  }
  const up = frame(say('ตาคุณโม้แล้ว', 'ใส่ 1-2 รูป ตั้งชื่อ แล้วติ๊กว่าชื่อนั้นจริงหรือโม้'), h('div', { cls: 'cards pick' }, slots.map(s => s.el)), h('div', { cls: 'go' }, btn, why));
  slots.forEach(s => s.draw());
  // วางรูปจากคลิปบอร์ดลงช่องว่างแรก
  document.onpaste = e => {
    const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (f && view?.key.startsWith('pick')) { e.preventDefault(); (slots.find(s => !s.blob) || slots[1]).put(f); }
  };
  return () => up();
}

/* ---------- การ์ดบนโต๊ะ ---------- */
function photoCard(c, i, { onpull, instant } = {}) {
  const img = h('img', { alt: `รูปของ “${c.name}”` });
  const photo = h('button', { type: 'button', cls: 'photo', 'aria-label': `ขยายรูป ${c.name}`, onclick: () => img.src && openZoom(img.src) }, img);
  const cloth = onpull ? h('button', { type: 'button', cls: 'cloth', 'aria-label': `เปิดผ้าคลุม ${c.name}`, onclick: onpull }, h('span', { cls: 'pull' }, 'แตะเพื่อเปิด')) : h('div', { cls: 'cloth' });
  const box = h('div', { cls: 'card' }, photo, cloth);
  photo.disabled = true;
  let opened = false;
  function open(src, now) {
    if (opened) return; opened = true;
    const go = () => { photo.disabled = false; now ? cloth.remove() : cloth.classList.add('off'); };
    img.onload = img.onerror = go; img.src = src;
  }
  if (instant && c.img) open(c.img, true);
  return { box, open };
}
function table() {
  const first = S.phase === 'guess';
  const head = h('div'), foot = h('div', { cls: 'go' });
  const mine = [...S.myGuess];
  const cards = S.cards.map((c, i) => {
    const pc = photoCard(c, i, { onpull: isBoss() && S.phase === 'show' && !c.open ? () => tell('open', { i }) : null, instant: c.open });
    const t = tf(['จริง', 'โม้'], () => mine[i], v => { mine[i] = v; tell('guess', { i, v }); ready(); });
    const el = h('div', { cls: 'slot' }, h('h3', {}, c.name), pc.box, !isBoss() && t.el);
    return { ...pc, t, el };
  });
  const lock = h('button', { cls: 'btn main', onclick: () => tell('lock') }, 'ล็อกคำตอบ');
  function ready() { lock.disabled = S.cards.some((_, i) => mine[i] === null); }
  const up = frame(head, h('div', { cls: 'cards' + (cards.length === 1 ? ' one' : '') }, cards.map(c => c.el)), foot);
  return () => {
    const boss = P(S.presenterId), show = S.phase === 'show', hidden = S.settings.reveal === 'after';
    up();
    S.cards.forEach((c, i) => {
      if (c.open) cards[i].open(c.img, first);
      cards[i].t.paint(show || S.myLocked);
      cards[i].t.el.style.visibility = show ? 'hidden' : '';
    });
    ready();
    const done = S.players.filter(p => p.locked).length, all = S.players.filter(p => p.id !== S.presenterId && p.connected).length;
    if (show) {
      fill(head, isBoss() ? say('เปิดผ้าให้เพื่อนดู', 'แตะทีละใบ จะโม้อะไรก็โม้ได้เลย') : say(`${boss.name} กำลังจะเปิดผ้า`, 'จริงหรือโม้ เดี๋ยวได้ทาย'));
      fill(foot, !isBoss() && isHost() && !boss.connected && h('button', { cls: 'btn', onclick: () => tell('open') }, 'เปิดผ้าแทน'));
    } else if (isBoss()) {
      fill(head, say('เพื่อนกำลังทาย ทำหน้าให้เนียน', hidden ? 'เพื่อนยังไม่เห็นรูป เล่าให้ฟังได้เลยว่ามันคืออะไร' : null));
      fill(foot, h('p', {}, h('b', {}, `ทายแล้ว ${done}/${all} คน`)),
        h('p', { cls: 'hint' }, 'คุณติ๊กไว้ว่า ' + S.cards.map(c => `“${c.name}” ${c.truth ? 'จริง' : 'โม้'}`).join(' และ ')));
    } else {
      fill(head, say(S.cards.length > 1 ? 'ชื่อไหนจริง ชื่อไหนโม้' : 'ชื่อนี้จริงหรือโม้', S.cards.length > 1 ? 'อาจจะจริงหมด หรือโม้หมดเลยก็ได้' : null));
      fill(foot, S.myLocked ? h('p', {}, h('b', {}, `ล็อกแล้ว รอเพื่อน ${done}/${all} คน`)) : lock);
    }
  };
}

/* ---------- เฉลย ---------- */
function result() {
  const turn = S.turn, hidden = S.settings.reveal === 'after';
  let shown = false;
  const head = h('div', {}, say('เฉลย…'));
  const cards = S.cards.map((c, i) => {
    const pc = photoCard(c, i, { instant: !hidden });
    const group = v => {
      const who = c.votes.filter(x => x.guess === v).map(x => P(x.id));
      return h('div', { cls: c.truth === v ? 'win' : '' }, h('span', { style: `color:var(--${v ? 'yes' : 'no'})`, role: 'img', 'aria-label': v ? 'ทายว่าจริง' : 'ทายว่าโม้' }, mark(v)),
        who.length ? who.map(p => h('span', { cls: 'tag', style: `--c:${p.color}` }, p.name)) : h('span', {}, 'ไม่มีใครทาย'));
    };
    const votes = h('div', { cls: 'votes wait' }, group(true), group(false));
    const real = c.real ? h('p', { cls: 'real wait' }, 'จริงๆ คือ ', h('b', {}, c.real)) : null;
    return { ...pc, c, votes, real, el: h('div', { cls: 'slot' }, h('h3', {}, c.name), pc.box, real, votes) };
  });
  const foot = h('div', { cls: 'go pin' });
  const up = frame(head, h('div', { cls: 'cards' + (cards.length === 1 ? ' one' : ''), style: 'align-items:flex-start' }, cards.map(c => c.el)), foot);
  const alive = () => view?.key.startsWith('result,' + turn + ',');
  // ให้การ์ดสองใบเริ่มตรงกันแม้ชื่อยาวไม่เท่ากัน
  requestAnimationFrame(() => { const hs = cards.map(c => c.el.firstChild); const m = Math.max(...hs.map(x => x.offsetHeight)); hs.forEach(x => { x.style.minHeight = m + 'px'; x.style.alignContent = 'end'; }); });
  cards.forEach((k, i) => {
    const t0 = 900 + i * (hidden ? 2400 : 1600);
    if (hidden) setTimeout(() => alive() && k.open(k.c.img), t0 - 300);
    setTimeout(() => {
      if (!alive()) return;
      k.box.append(h('div', { cls: 'stamp' }, h('i', { style: `--b:var(--${k.c.truth ? 'yes' : 'no'})` }, k.c.truth ? 'ชื่อจริง' : 'โม้!')));
      k.votes.classList.remove('wait'); k.real?.classList.remove('wait');
    }, t0 + (hidden ? 1100 : 0));
  });
  setTimeout(() => { if (alive()) { shown = true; view.update(); } }, 900 + (cards.length - 1) * (hidden ? 2400 : 1600) + (hidden ? 1900 : 800));
  return () => {
    up({ scores: shown });
    if (!shown) return;
    const boss = P(S.presenterId), me = P(S.me), n = boss.gained;
    fill(head, isBoss() ? say(n ? `หลอกได้ ${n} ครั้ง` : 'หลอกใครไม่ได้เลย', n ? `ได้ ${n} แต้ม` : 'รอบหน้าโม้ใหม่ให้เนียนกว่านี้')
      : say(!S.cards.some(c => c.votes.some(v => v.id === S.me)) ? 'ตานี้คุณไม่ได้ทาย' : me.gained === S.cards.length ? 'ทายถูกหมด' : me.gained ? 'ถูกครึ่งนึง' : `โดน ${boss.name} หลอกเต็มๆ`, `คุณได้ ${me.gained || 0} แต้ม`));
    const last = !S.left && S.round >= S.settings.rounds;
    fill(foot, isHost() || isBoss() ? h('button', { cls: 'btn main', onclick: () => tell('next', { turn }) }, last ? 'ดูผลรวม' : 'คนต่อไป') : h('p', { cls: 'hint' }, 'รอหัวห้องหรือคนส่งรูปกดไปต่อ'));
  };
}

/* ---------- จบเกม ---------- */
function end() {
  const ps = [...S.players].sort((a, b) => b.score - a.score);
  const rank = p => 1 + ps.filter(x => x.score > p.score).length;
  const best = k => { const m = Math.max(...ps.map(p => p[k])); return m > 0 ? [ps.filter(p => p[k] === m).map(p => p.name).join(', '), m] : null; };
  const liar = best('fooled'), cop = best('caught');
  const winners = ps.filter(p => rank(p) === 1).map(p => p.name).join(' กับ ');
  const foot = h('div', { cls: 'go' });
  fill(app, h('main', { cls: 'stage', style: 'padding-block:28px' },
    say(`${winners} ชนะ`),
    h('ol', { cls: 'rank' }, ps.map(p => h('li', { cls: rank(p) === 1 ? 'top' : '' }, h('span', { cls: 'no' }, rank(p)), av(p),
      h('span', { cls: 'who' }, h('span', { cls: 'nm', style: 'display:block' }, p.name), h('small', {}, `จับถูก ${p.caught} หลอกได้ ${p.fooled}`)), h('span', { cls: 'pt' }, p.score)))),
    h('div', { cls: 'aw' }, liar && h('p', {}, 'ขี้โม้ที่สุด', h('b', {}, liar[0]), `หลอกได้ ${liar[1]} ครั้ง`), cop && h('p', {}, 'จับโกหกเก่งสุด', h('b', {}, cop[0]), `ทายถูก ${cop[1]} ครั้ง`)),
    foot, h('button', { cls: 'link', onclick: leaveRoom }, 'ออกจากห้อง')));
  return () => fill(foot, isHost() ? h('button', { cls: 'btn main', onclick: () => tell('lobby') }, 'เล่นอีกเกม') : h('p', {}, `รอ ${P(S.hostId).name} เริ่มเกมใหม่`));
}

home();
