(() => {
'use strict';
/* ============ helpers ============ */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { me: null, meta: null, notifs: [], chats: {}, dirty: null };
const sock = io();

async function api(p, m = 'GET', b) {
  const r = await fetch('/api' + p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.status = r.status; throw e; }
  return j;
}
function toast(msg, type = 'ok') {
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg; $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), 3800); setTimeout(() => t.remove(), 4300);
}
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, 'err'); } };
const ago = t => { const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; };
const dt = t => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const dur = ms => { const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5); return d ? `${d}d ${h}h` : `${h}h ${Math.ceil(ms % 36e5 / 6e4)}m`; };
const MODE = id => S.meta.modes.find(m => m.id === id) || { id, name: id, icon: '?' };
const can = p => S.me && (S.me.isOwner || S.me.perms.includes(p));
const tier = t => t ? `<span class="tier t-${t[0]}${t.endsWith('+') ? ' plus' : ''}">${esc(t)}</span>` : '<span class="tier t-N">-</span>';
const badges = b => { const seen = new Set(); return (b || []).filter(x => { const k = x.tag + x.color; if (seen.has(k)) return false; seen.add(k); return true; }).map(x => `<span class="tag" style="--c:${esc(x.color)}" title="${esc(x.name)}">${esc(x.tag)}</span>`).join(''); };
const av = (ign, s = 36) => `<img class="av" width="${s}" height="${s}" src="https://minotar.net/helm/${encodeURIComponent(ign)}/${s * 2}" alt="" onerror="this.onerror=null;this.src='/logo.png'">`;
const nm = u => `<a class="u" data-ign="${esc(u.ign)}">${esc(u.ign)}</a>${badges(u.badges)}`;
const mico = m => `<span class="mico"><img src="/img/modes/${m.id}.png" alt="" onerror="this.remove()"><i>${m.icon}</i></span>`;
const empty = (t, d) => `<div class="empty"><b>${esc(t)}</b>${esc(d)}</div>`;
const go = h => { location.hash = h; };
const ping = () => { try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain(); o.connect(g); g.connect(c.destination); o.type = 'sine'; o.frequency.setValueAtTime(880, c.currentTime); o.frequency.exponentialRampToValueAtTime(1320, c.currentTime + .12); g.gain.setValueAtTime(.12, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + .35); o.start(); o.stop(c.currentTime + .36); } catch (e) { /* no audio */ } };

/* device fingerprint (anti-alt) */
const LS = (() => { let v = localStorage.getItem('mv_ls'); if (!/^[a-f0-9]{32}$/.test(v || '')) { v = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join(''); localStorage.setItem('mv_ls', v); } return v; })();
async function fingerprint() {
  try {
    const c = document.createElement('canvas'), x = c.getContext('2d'); x.textBaseline = 'top'; x.font = '14px Arial'; x.fillText('Minevia\u{1F525}fp', 2, 2);
    const raw = [navigator.userAgent, navigator.language, screen.width + 'x' + screen.height + 'x' + screen.colorDepth, new Date().getTimezoneOffset(), navigator.hardwareConcurrency, c.toDataURL()].join('|');
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
  } catch (e) { return ''; }
}

/* ============ modal ============ */
function modal(html, cls = '') {
  const r = $('#modal-root'); r.innerHTML = `<div class="ov"><div class="modal ${cls}"><button class="x" data-close aria-label="Close">✕</button>${html}</div></div>`;
  r.onclick = e => { if (e.target.classList.contains('ov') || e.target.hasAttribute('data-close')) closeModal(); };
  return $('.modal', r);
}
const closeModal = () => { $('#modal-root').innerHTML = ''; };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
function formModal({ title, fields, submit = 'Confirm', onSubmit, note }) {
  const m = modal(`<h3>${esc(title)}</h3>${note ? `<p class="sub">${esc(note)}</p>` : ''}<form>${fields.map(f => `<label class="fl">${esc(f.label)}${f.type === 'select' ? `<select name="${f.k}">${f.options.map(o => `<option value="${esc(o.v ?? o)}">${esc(o.t ?? o)}</option>`).join('')}</select>` : f.type === 'textarea' ? `<textarea name="${f.k}" rows="3" maxlength="300">${esc(f.value || '')}</textarea>` : `<input name="${f.k}" type="${f.type || 'text'}" value="${esc(f.value || '')}" placeholder="${esc(f.ph || '')}">`}</label>`).join('')}<button class="btn pri wide">${esc(submit)}</button></form>`);
  $('form', m).onsubmit = guard(async e => { e.preventDefault(); await onSubmit(Object.fromEntries(new FormData(e.target))); closeModal(); });
}

/* ============ chat component ============ */
function msgHTML(m, del) {
  if (m.sys) return `<div class="sys" id="m${m.id}">${esc(m.text)}</div>`;
  const me = S.me && S.me.ign.toLowerCase();
  const txt = esc(m.text).replace(/@([A-Za-z0-9_]{3,16})/g, (a, n) => `<span class="ment${n.toLowerCase() === me ? ' me' : ''}">@${n}</span>`);
  const pinged = me && m.text && new RegExp('@' + me + '(?![A-Za-z0-9_])', 'i').test(m.text);
  return `<div class="msg${pinged ? ' pinged' : ''}" id="m${m.id}">${av(m.user.ign, 38)}<div class="mb"><div class="mh">${nm(m.user)}<time>${ago(m.at)}</time>${del ? `<span class="del" data-del="${m.id}" title="Delete">✕</span>` : ''}</div>${txt ? `<div class="mt">${txt}</div>` : ''}${m.img ? `<img class="mimg" src="${esc(m.img)}" loading="lazy" data-zoom>` : ''}</div></div>`;
}
function mentionable(inp) {
  const box = document.createElement('div'); box.className = 'mbox'; inp.parentElement.append(box); let t;
  inp.addEventListener('input', () => {
    const m = /@([A-Za-z0-9_]{1,16})$/.exec(inp.value.slice(0, inp.selectionStart)); if (!m) { box.innerHTML = ''; return; }
    clearTimeout(t); t = setTimeout(async () => { const r = await api('/users/search?q=' + m[1]).catch(() => []); box.innerHTML = r.map(n => `<div data-n="${esc(n)}">@${esc(n)}</div>`).join(''); }, 120);
  });
  box.onmousedown = e => { const n = e.target.dataset.n; if (!n) return; e.preventDefault(); const pos = inp.selectionStart; inp.value = inp.value.slice(0, pos).replace(/@([A-Za-z0-9_]{1,16})$/, '@' + n + ' ') + inp.value.slice(pos); box.innerHTML = ''; inp.focus(); };
  inp.addEventListener('blur', () => setTimeout(() => box.innerHTML = '', 150));
}
function shrink(file) {
  return new Promise((res, rej) => {
    if (!/^image\//.test(file.type)) return rej(new Error('That file is not an image'));
    const rd = new FileReader(); rd.onerror = () => rej(new Error('Could not read file'));
    rd.onload = () => {
      if (file.type === 'image/gif') return file.size > 2.8e6 ? rej(new Error('GIF too large (3 MB max)')) : res(rd.result);
      const im = new Image(); im.onload = () => { const k = Math.min(1, 1400 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', .85)); };
      im.onerror = () => rej(new Error('Could not load image')); im.src = rd.result;
    }; rd.readAsDataURL(file);
  });
}
function mountChat(el, { room, msgs, send, canPost = true, del }) {
  el.innerHTML = `<div class="msgs"></div>${canPost ? `<form class="cin"><button type="button" class="ib" title="Upload a picture">🖼️</button><input type="file" accept="image/*" hidden><div class="inwrap"><input class="ci" maxlength="500" placeholder="Message... type @ to ping someone" autocomplete="off"></div><button class="btn pri">Send</button></form>` : '<div class="ro">This chat is closed.</div>'}`;
  const box = $('.msgs', el);
  const add = m => { const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140; box.insertAdjacentHTML('beforeend', msgHTML(m, del)); if (near || m.user && S.me && m.user.ign === S.me.ign) box.scrollTop = box.scrollHeight; };
  msgs.forEach(m => box.insertAdjacentHTML('beforeend', msgHTML(m, del))); box.scrollTop = box.scrollHeight;
  S.chats[room] = { add, del: id => { const n = $('#m' + id); n && n.remove(); } }; sock.emit('join', room);
  box.onclick = guard(async e => { const d = e.target.closest('[data-del]'); if (d) { await del(d.dataset.del); } const z = e.target.closest('[data-zoom]'); if (z) modal(`<img src="${esc(z.src)}" style="max-width:100%;border-radius:12px">`, 'wide'); });
  if (!canPost) return;
  const f = $('form', el), inp = $('.ci', el), file = $('input[type=file]', el); let pending = null; mentionable(inp);
  const setPending = async fl => { try { pending = await shrink(fl); const old = $('.pend', el); old && old.remove(); f.insertAdjacentHTML('beforeend', `<div class="pend"><img src="${pending}"><span>✕</span></div>`); $('.pend span', f).onclick = () => { pending = null; $('.pend', f).remove(); }; } catch (e) { toast(e.message, 'err'); } };
  $('.ib', el).onclick = () => file.click(); file.onchange = () => file.files[0] && setPending(file.files[0]);
  inp.addEventListener('paste', e => { const fl = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/')); if (fl) { e.preventDefault(); setPending(fl); } });
  f.onsubmit = guard(async e => { e.preventDefault(); const text = inp.value.trim(); if (!text && !pending) return; const body = { text, img: pending }; inp.value = ''; pending = null; const p = $('.pend', f); p && p.remove(); file.value = ''; try { await send(body); } catch (er) { inp.value = text; throw er; } });
}
sock.on('msg', ({ room, m, del }) => { const c = S.chats[room]; if (!c) return; if (del) c.del(del); else { c.add(m); if (m.user && S.me && m.user.ign !== S.me.ign && m.text && new RegExp('@' + S.me.ign + '(?![A-Za-z0-9_])', 'i').test(m.text)) ping(); } });
sock.on('connect', () => Object.keys(S.chats).forEach(r => sock.emit('join', r)));
sock.on('tstatus', () => { S.dirty && S.dirty('tstatus'); });
sock.on('notify', n => { S.notifs.unshift(n); renderBell(); toast(n.text); ping(); });
let t1, t2;
sock.on('dirty', t => {
  if (t === 'me') { clearTimeout(t1); t1 = setTimeout(refreshMe, 150); }
  if (t === 'presence' || t === 'meta') { clearTimeout(t2); t2 = setTimeout(refreshMeta, 400); }
  S.dirty && S.dirty(t);
});
async function refreshMe() { S.me = (await api('/me')).user; renderShell(); }
async function refreshMeta() { S.meta = await api('/meta'); const h = $('#livestats'); if (h) fillStats(); S.dirty && S.dirty('presence'); }

/* ============ shell ============ */
function renderShell() {
  const m = S.me, cur = (location.hash.slice(2).split(/[/?]/)[0]) || 'home';
  const items = [['', '🏠', 'Home'], ['leaderboard', '🏆', 'Leaderboard'], ['results', '📜', 'Results'], ['announcements', '📢', 'Announcements'], ['chat', '💬', 'General chat'], ['test', '🎯', 'Get tested'], ['support', '🎫', 'Support']];
  const staff = [];
  if (m && (m.testModes.length)) staff.push(['tester', '🛡️', 'Tester panel']);
  if (m && m.mod) staff.push(['mod', '⚙️', 'Mod panel']);
  const link = ([h, i, l]) => `<a href="#/${h}" class="${(h || 'home') === cur ? 'on' : ''}"><i>${i}</i>${l}${h === 'test' && m && m.queue.length + m.tests.length ? `<span class="cnt">${m.queue.length + m.tests.length}</span>` : ''}</a>`;
  const unread = S.notifs.filter(n => !n.read).length;
  $('#app').innerHTML = `<header class="nav"><a href="#/" class="brand"><img src="/logo.png" alt="">MINEVIA</a><nav class="nav-links"><a href="#/leaderboard">Leaderboard</a><a href="#/results">Results</a><a href="#/support">Support</a></nav><div class="nav-r">${m ? `<button class="bell" id="bell" aria-label="Notifications">🔔${unread ? `<b>${unread}</b>` : ''}</button><div class="me-chip" data-ign="${esc(m.ign)}">${av(m.ign, 30)}<span>${esc(m.ign)}</span>${badges(m.badges)}</div><button class="btn sm ghost" id="logout">Log out</button>` : `<a class="btn sm" href="#/login">Log in</a><a class="btn sm pri" href="#/login?reg=1">Create account</a>`}</div></header>
  <div class="shell"><aside class="side">${items.map(link).join('')}${staff.length ? '<hr>' + staff.map(link).join('') : ''}</aside><main id="main"></main></div>`;
  const b = $('#bell'); if (b) b.onclick = toggleBell; const lo = $('#logout'); if (lo) lo.onclick = guard(async () => { await api('/logout', 'POST'); S.me = null; S.notifs = []; renderShell(); go('#/'); route(); });
}
function renderBell() { const b = $('#bell'); if (!b) return; const u = S.notifs.filter(n => !n.read).length; b.innerHTML = '🔔' + (u ? `<b>${u}</b>` : ''); }
async function toggleBell() {
  const ex = $('.dd'); if (ex) { ex.remove(); return; }
  S.notifs = await api('/notifs').catch(() => S.notifs);
  const d = document.createElement('div'); d.className = 'dd';
  d.innerHTML = S.notifs.length ? S.notifs.map(n => `<a class="ni ${n.read ? '' : 'un'}" href="${esc(n.link || '#/')}">${esc(n.text)}<small>${ago(n.at)}</small></a>`).join('') : '<div class="empty" style="border:0;padding:30px">No notifications yet</div>';
  document.body.append(d); d.onclick = () => d.remove();
  await api('/notifs/read', 'POST').catch(() => {}); S.notifs.forEach(n => n.read = true); renderBell();
  setTimeout(() => document.addEventListener('click', function f(e) { if (!e.target.closest('.dd,#bell')) { d.remove(); document.removeEventListener('click', f); } }), 0);
}
document.addEventListener('click', e => { const t = e.target.closest('[data-ign]'); if (t && !e.target.closest('button,select,input')) openProfile(t.dataset.ign); });

/* ============ router ============ */
const views = {};
async function route() {
  Object.keys(S.chats).forEach(r => sock.emit('leave', r)); S.chats = {}; S.dirty = null;
  const [path, q] = location.hash.slice(2).split('?'), [name, arg] = path.split('/'); const key = name || 'home';
  renderShell(); const main = $('#main'); window.scrollTo(0, 0);
  const v = views[key] || views.home;
  try { await v(main, arg, new URLSearchParams(q || '')); } catch (e) { main.innerHTML = empty('Something went wrong', e.message); }
  if (key === 'login') $('.side').style.display = 'none';
  if (S.me && S.me.defPw && key !== 'login') main.insertAdjacentHTML('afterbegin', '<div class="banner">You are using the default owner password. <a id="cpw">Change it now</a></div>');
  const cp = $('#cpw'); if (cp) cp.onclick = () => formModal({ title: 'Change password', submit: 'Save password', fields: [{ k: 'old', label: 'Current password', type: 'password' }, { k: 'pw', label: 'New password (8+ characters)', type: 'password' }], onSubmit: async d => { await api('/password', 'POST', d); await refreshMe(); toast('Password changed'); route(); } });
}
window.addEventListener('hashchange', route);
const authOnly = main => { main.innerHTML = empty('Log in to continue', 'You need a Minevia account to use this page.') + `<p style="text-align:center;margin-top:16px"><a class="btn pri" href="#/login">Log in</a></p>`; };

/* ============ views ============ */
function fillStats() {
  const s = S.meta.stats; const el = $('#livestats'); if (!el) return;
  const tot = Object.values(s.testers).reduce((a, b) => a + b, 0);
  el.innerHTML = `<div><b data-n="${s.players}">0</b><span>players</span></div><div><b data-n="${s.tests}">0</b><span>tests completed</span></div><div><b data-n="${tot}">0</b><span>testers online</span></div><div><b data-n="${s.online}">0</b><span>on the site now</span></div>`;
  $$('[data-n]', el).forEach(b => { const to = +b.dataset.n; let n = 0; const step = () => { n += Math.max(1, Math.ceil((to - n) / 8)); if (n >= to) b.textContent = to; else { b.textContent = n; requestAnimationFrame(step); } }; to ? step() : b.textContent = 0; });
}
views.home = async main => {
  const M = S.meta;
  main.innerHTML = `<section class="hero"><div><div class="pill">Live 1.8.9 tier testing</div><h1 data-t="MINEVIA">MINEVIA</h1><p class="lead">Get tested by verified players in the fights that matter. Earn a tier from <b>F</b> to <b>S+</b>, stack points across every mode and climb the global leaderboard.</p><div class="cta">${S.me ? '<a class="btn pri" href="#/test">Get tested</a>' : '<a class="btn pri" href="#/login?reg=1">Create account</a><a class="btn" href="#/login">Log in</a>'}<a class="btn ghost" href="#/leaderboard">View leaderboard</a></div><div class="stats" id="livestats"></div></div><div class="hero-r"><img class="logo-big" src="/logo.png" alt="Minevia"></div></section>
  <h2 class="sec">Pick your fight</h2><div class="mode-grid">${M.modes.map(m => `<a class="card hov mode-card" href="#/leaderboard?mode=${m.id}">${mico(m)}<h3>${esc(m.name)}</h3><small>${M.stats.testers[m.id] ? `<span class="dot on"></span>${M.stats.testers[m.id]} tester${M.stats.testers[m.id] > 1 ? 's' : ''} online` : '<span class="dot"></span>No testers online'}</small></a>`).join('')}</div>
  <h2 class="sec">How testing works</h2><div class="steps"><div class="card"><h3>Sign up</h3><p>Choose your IGN, region and the mode you want to be tested in.</p></div><div class="card"><h3>Join the queue</h3><p>Join one queue or several. Testers for that mode see you the moment you enter.</p></div><div class="card"><h3>Fight your tester</h3><p>A tester accepts you and opens a private chat with pictures. No voice chat needed.</p></div><div class="card"><h3>Get your tier</h3><p>Your tier, score and the tester's remarks appear in Results and on your profile.</p></div></div>
  <h2 class="sec">Tiers and points</h2><div class="ladder">${M.tiers.map((t, i) => `<div class="lad">${tier(t)}<small>${M.pts[i]} pt${M.pts[i] > 1 ? 's' : ''}</small></div>`).join('')}</div>
  <h2 class="sec">House rules</h2><div class="steps rules"><div class="card"><h3>20 day cooldown</h3><p>After a test you can retest that mode in 20 days. Owners are exempt.</p></div><div class="card"><h3>Tiers decay</h3><p>No retest in 20 days and your tier drops one step, which affects the leaderboard.</p></div><div class="card"><h3>B+ is the first ceiling</h3><p>To reach A or S, open a support ticket and get an A-tier player to vouch for you.</p></div><div class="card"><h3>One account per device</h3><p>Alt accounts are blocked. Keep it clean and keep it fair.</p></div></div>
  <div class="foot">Minevia · 1.8.9 tier testing network</div>`;
  fillStats(); S.dirty = t => { if (['meta', 'presence', 'lb'].includes(t)) fillStats(); };
};

views.login = async (main, _, q) => {
  if (S.me) return go('#/');
  let reg = q.get('reg') === '1'; const M = S.meta;
  const draw = () => {
    main.innerHTML = `<div class="card auth"><a class="brand" href="#/"><img src="/logo.png" alt="">MINEVIA</a><h3 style="text-align:center">${reg ? 'Create your account' : 'Welcome back'}</h3><p class="sub" style="text-align:center">${reg ? 'Pick your region and mode and we will put you in the queue.' : 'Log in with your in-game name.'}</p>
    <form id="af"><label class="fl">In-game name (IGN)<input name="ign" required maxlength="16" autocomplete="username" placeholder="Your Minecraft name"></label>
    <label class="fl">Password<input name="password" type="password" required minlength="6" autocomplete="${reg ? 'new-password' : 'current-password'}"></label>
    ${reg ? `<div class="two"><label class="fl">Region<select name="region">${M.regions.map(r => `<option>${r}</option>`).join('')}</select></label><label class="fl">Game mode<div class="modesel"><span id="mp"></span><select name="mode">${M.modes.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div></label></div>` : ''}
    <button class="btn pri wide">${reg ? 'Create account and join queue' : 'Log in'}</button></form>
    <p class="hint">${reg ? 'Already registered? <a id="sw">Log in</a>' : 'New to Minevia? <a id="sw">Create an account</a>'}</p></div>`;
    $('#sw').onclick = () => { reg = !reg; draw(); };
    if (reg) { const sel = $('select[name=mode]'), up = () => $('#mp').innerHTML = mico(MODE(sel.value)); sel.onchange = up; up(); }
    $('#af').onsubmit = guard(async e => {
      e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); d.fp = await fingerprint(); d.ls = LS;
      await api(reg ? '/register' : '/login', 'POST', d); await refreshMe(); toast(reg ? 'Welcome to Minevia!' : 'Logged in'); go(reg ? '#/test' : '#/');
    });
  }; draw();
};

views.leaderboard = async (main, _, q) => {
  const M = S.meta; let mode = q.get('mode') || 'all', region = 'all', filter = '';
  main.innerHTML = `<h2 class="ph">Leaderboard</h2><p class="sub">Points come from your best tier in each mode. Click anyone to open their profile.</p><div class="tabs" id="mt"></div><div class="filters"><div class="tabs" id="rt" style="margin:0"></div><input id="fq" placeholder="Search player..."></div><div id="lb"></div>`;
  let data = [];
  const tabs = () => { $('#mt').innerHTML = `<div class="tab ${mode === 'all' ? 'on' : ''}" data-m="all">Overall</div>` + M.modes.map(m => `<div class="tab ${mode === m.id ? 'on' : ''}" data-m="${m.id}">${mico(m)}${esc(m.name)}</div>`).join(''); $('#rt').innerHTML = ['all', ...M.regions].map(r => `<div class="tab ${region === r ? 'on' : ''}" data-r="${r}">${r === 'all' ? 'All regions' : r}</div>`).join(''); };
  const show = () => {
    const rows = data.filter(e => e.ign.toLowerCase().includes(filter));
    $('#lb').innerHTML = rows.length ? `<div class="rows"><div class="row head"><span class="rk">#</span><span>Player</span><span class="rg">Region</span><span>${mode === 'all' ? 'Tiers' : 'Tier'}</span><span class="pts">Points</span></div>${rows.map((e, i) => `<div class="row" data-ign="${esc(e.ign)}" style="--i:${Math.min(i, 20)}"><span class="rk">${data.indexOf(e) + 1}</span><span class="pl">${av(e.ign, 36)}<span><a class="u">${esc(e.ign)}</a>${badges(e.badges)}</span></span><span class="rg chip">${e.region}</span><span class="tiers">${mode === 'all' ? Object.entries(e.tiers).map(([k, t]) => `<span class="mini"><i>${MODE(k).icon}</i>${tier(t)}</span>`).join('') : tier(e.tier)}</span><span class="pts">${e.points}<small>pts</small></span></div>`).join('')}</div>` : empty('No ranked players yet', 'Be the first to get tested.');
  };
  const load = async () => { data = await api(`/leaderboard?mode=${mode}&region=${region}`); show(); };
  main.onclick = e => { const m = e.target.closest('[data-m]'), r = e.target.closest('[data-r]'); if (m) { mode = m.dataset.m; tabs(); load(); } if (r) { region = r.dataset.r; tabs(); load(); } };
  $('#fq').oninput = e => { filter = e.target.value.toLowerCase(); show(); };
  S.dirty = t => { if (t === 'lb') load(); }; tabs(); await load();
};

views.results = async main => {
  const M = S.meta; let mode = 'all';
  main.innerHTML = `<h2 class="ph">Results</h2><p class="sub">Every completed test, newest first.</p><div class="tabs" id="mt"></div><div id="rl"></div>`;
  const tabs = () => $('#mt').innerHTML = `<div class="tab ${mode === 'all' ? 'on' : ''}" data-m="all">All modes</div>` + M.modes.map(m => `<div class="tab ${mode === m.id ? 'on' : ''}" data-m="${m.id}">${mico(m)}${esc(m.name)}</div>`).join('');
  const load = async () => { const r = await api('/results?mode=' + mode); $('#rl').innerHTML = r.length ? r.map((x, i) => `<div class="card hov res" style="--i:${Math.min(i, 15)}">${mico(MODE(x.mode))}<div><a class="u" data-ign="${esc(x.ign)}">${esc(x.ign)}</a>${badges(x.badges)} <span class="chip">${x.region}</span> <span class="chip">${esc(MODE(x.mode).name)}</span><p>"${esc(x.remarks)}"</p><time>Tested by <a class="u" data-ign="${esc(x.tester)}">${esc(x.tester)}</a> · score ${esc(x.score)} · ${ago(x.at)}</time></div><div style="text-align:right">${tier(x.tier)}<div class="pts"><small>${x.points} pts</small></div></div></div>`).join('') : empty('No results yet', 'Completed tests will show up here live.'); };
  main.onclick = e => { const m = e.target.closest('[data-m]'); if (m) { mode = m.dataset.m; tabs(); load(); } };
  S.dirty = t => { if (t === 'results') load(); }; tabs(); await load();
};

views.announcements = async main => {
  const draw = async () => {
    const a = await api('/announcements');
    main.innerHTML = `<h2 class="ph">Announcements</h2><p class="sub">News from the Minevia owners.</p>${can('announce') ? `<form class="card" id="af" style="margin-bottom:18px"><label class="fl">New announcement<textarea name="text" rows="3" maxlength="1500" placeholder="Write an announcement. Use @name to ping a player."></textarea></label><button class="btn pri">Post announcement</button></form>` : ''}${a.length ? a.map(x => `<div class="card ann"><div class="ann-h">${av(x.user.ign, 32)}${nm(x.user)}<time>${ago(x.at)}</time>${can('announce') ? `<span class="chip red" style="cursor:pointer" data-del="${x.id}">Delete</span>` : ''}</div><div class="mt">${esc(x.text).replace(/@([A-Za-z0-9_]{3,16})/g, '<span class="ment">@$1</span>')}</div></div>`).join('') : empty('No announcements yet', 'Check back soon.')}`;
    const f = $('#af'); if (f) { mentionable($('textarea', f)); f.onsubmit = guard(async e => { e.preventDefault(); await api('/announcements', 'POST', { text: new FormData(f).get('text') }); toast('Announcement posted'); draw(); }); }
    main.onclick = guard(async e => { const d = e.target.closest('[data-del]'); if (d) { await api('/announcements/' + d.dataset.del, 'DELETE'); draw(); } });
  };
  S.dirty = t => { if (t === 'ann') draw(); }; await draw();
};

views.chat = async main => {
  if (!S.me) return authOnly(main);
  const msgs = await api('/general');
  main.innerHTML = `<h2 class="ph">General chat</h2><p class="sub">Talk with everyone on Minevia. Be respectful, staff are watching.</p><div class="chat" id="ch"></div>`;
  mountChat($('#ch'), { room: 'general', msgs, send: b => api('/general', 'POST', b), del: can('delete_msg') ? id => api('/general/' + id, 'DELETE') : null });
};

/* ----- get tested ----- */
views.test = async main => {
  if (!S.me) return authOnly(main);
  const draw = () => {
    const M = S.meta, m = S.me, on = id => M.stats.testers[id];
    main.innerHTML = `<h2 class="ph">Get tested</h2><p class="sub">Join one queue or several. A tester will accept you and open a private test chat.</p>
    <div class="split"><div class="card"><h3>Request a test</h3><form id="qf"><div class="two"><label class="fl">Game mode<div class="modesel"><span id="mp"></span><select name="mode">${M.modes.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div></label><label class="fl">Region<select name="region">${M.regions.map(r => `<option ${r === m.region ? 'selected' : ''}>${r}</option>`).join('')}</select></label></div><p id="av" class="sub" style="margin:-4px 0 14px"></p><button class="btn pri wide">Join queue</button></form></div>
    <div class="card"><h3>Testers online</h3>${M.modes.map(x => `<div style="display:flex;align-items:center;gap:10px;padding:7px 0">${mico(x)}<span style="flex:1">${esc(x.name)}</span>${on(x.id) ? `<span class="chip on">● ${on(x.id)} online</span>` : '<span class="chip">offline</span>'}</div>`).join('')}</div></div>
    <h2 class="sec" style="margin-top:30px">Your status</h2>
    ${m.tests.length + m.queue.length + Object.keys(m.cd).length === 0 ? empty('Nothing yet', 'Join a queue above to get started.') : ''}
    ${m.tests.map(t => `<div class="qstat">${mico(MODE(t.mode))}<div class="grow"><b>${esc(MODE(t.mode).name)}</b><br><small class="sub">${t.role === 'player' ? 'Test with' : 'Testing'} ${esc(t.other)}</small></div><a class="btn pri sm" href="#/t/${t.id}">Open test chat</a></div>`).join('')}
    ${m.queue.map(q => `<div class="qstat">${mico(MODE(q.mode))}<div class="grow"><b>${esc(MODE(q.mode).name)}</b> <span class="chip">${q.region}</span><br><small class="sub">In queue · position ${q.pos} · waiting ${ago(q.at).replace(' ago', '')}</small></div><button class="btn sm danger" data-leave="${q.mode}">Leave queue</button></div>`).join('')}
    ${Object.entries(m.cd).map(([k, t]) => `<div class="qstat">${mico(MODE(k))}<div class="grow"><b>${esc(MODE(k).name)}</b><br><small class="sub">Cooldown: retest available in ${dur(t - Date.now())}</small></div><span class="chip red">Cooldown</span></div>`).join('')}`;
    const sel = $('select[name=mode]'), up = () => { $('#mp').innerHTML = mico(MODE(sel.value)); const n = on(sel.value); $('#av').innerHTML = n ? `<span class="dot on"></span>${n} tester${n > 1 ? 's' : ''} online for this mode` : '<span class="dot"></span>No testers online right now. You will be seen as soon as one logs in.'; };
    sel.onchange = up; up();
    $('#qf').onsubmit = guard(async e => { e.preventDefault(); await api('/queue/join', 'POST', Object.fromEntries(new FormData(e.target))); toast('You joined the queue'); await refreshMe(); draw(); });
    main.onclick = guard(async e => { const l = e.target.closest('[data-leave]'); if (l) { await api('/queue/leave', 'POST', { mode: l.dataset.leave }); await refreshMe(); draw(); } });
  };
  S.dirty = t => { if (['me', 'presence', 'tests'].includes(t)) setTimeout(draw, 250); }; draw();
};

/* ----- test room ----- */
views.t = async (main, id) => {
  if (!S.me) return authOnly(main);
  const T = await api('/tests/' + id), M = S.meta;
  const tierOpts = M.tiers.slice(0, T.maxTier + 1).map((t, i) => ({ v: t, t: `${t} (${M.pts[i]} pts)` })).reverse();
  main.innerHTML = `<h2 class="ph">${mico(MODE(T.mode))} ${esc(MODE(T.mode).name)} test</h2><p class="sub">${esc(T.player.ign)} vs tester ${esc(T.tester.ign)} · ${T.status === 'active' ? 'live' : esc(T.status)}</p>
  <div class="split"><div class="chat" id="ch"></div><aside class="card"><h3>Match info</h3><p style="display:flex;gap:10px;align-items:center;margin-bottom:8px">${av(T.player.ign, 40)}<span>Player<br>${nm(T.player)}</span></p><p style="display:flex;gap:10px;align-items:center;margin-bottom:10px">${av(T.tester.ign, 40)}<span>Tester<br>${nm(T.tester)}</span></p><p class="sub">Current tier in this mode: ${tier(T.player.tier)}</p>
  ${T.result ? `<div class="banner" style="border-color:var(--ok);color:var(--ok)">Finished: ${tier(T.result.tier)} · score ${esc(T.result.score)}</div><p class="sub">"${esc(T.result.remarks)}"</p>` : ''}
  ${T.canFinish ? `<h4>Finish test</h4><form id="ff"><label class="fl">Tier<select name="tier">${tierOpts.map(o => `<option value="${o.v}">${o.t}</option>`).join('')}</select></label><label class="fl">Match score<input name="score" maxlength="20" placeholder="e.g. 5 - 3" required></label><label class="fl">Remarks<textarea name="remarks" rows="3" maxlength="300" placeholder="How did they play?" required></textarea></label><button class="btn pri wide">Submit result and close chat</button></form>` : ''}
  ${T.status === 'active' ? `<button class="btn sm danger wide" id="cx" style="margin-top:10px">Cancel test</button>` : ''}<p class="sub" style="margin-top:12px;font-size:12.5px">Testers can award up to B+. Higher tiers need a vouch ticket.</p></aside></div>`;
  mountChat($('#ch'), { room: 'test:' + id, msgs: T.msgs, canPost: T.status === 'active', send: b => api(`/tests/${id}/msg`, 'POST', b) });
  const ff = $('#ff'); if (ff) ff.onsubmit = guard(async e => { e.preventDefault(); await api(`/tests/${id}/finish`, 'POST', Object.fromEntries(new FormData(ff))); toast('Result submitted'); route(); });
  const cx = $('#cx'); if (cx) cx.onclick = guard(async () => { if (confirm('Cancel this test? No cooldown will be applied.')) { await api(`/tests/${id}/cancel`, 'POST'); route(); } });
  S.dirty = t => { if (t === 'tstatus') route(); };
};

/* ----- support ----- */
views.support = async main => {
  if (!S.me) return authOnly(main);
  const M = S.meta;
  const draw = async () => {
    const list = await api('/tickets');
    main.innerHTML = `<h2 class="ph">Support</h2><p class="sub">Report problems, request a higher tier or apply for staff.</p><div class="split"><div><h3>${can('tickets') || S.me.isOwner ? 'All tickets' : 'Your tickets'}</h3>${list.length ? list.map((t, i) => `<a class="card hov res" style="--i:${i};grid-template-columns:1fr auto;display:grid" href="#/s/${t.id}"><div><b>${esc(t.subject)}</b><br><small class="sub">${esc(t.cat)}${t.mode ? ' · ' + esc(MODE(t.mode).name) : ''} · by ${esc(t.user.ign)} · ${ago(t.last)}</small></div><span class="chip ${t.status === 'open' ? 'on' : ''}">${t.status}</span></a>`).join('') : empty('No tickets', 'Open one if you need help.')}</div>
    <form class="card" id="tf"><h3>New ticket</h3><label class="fl">What do you need help with?<select name="cat">${M.cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></label><div id="ex"></div><label class="fl">Subject<input name="subject" maxlength="80" required></label><label class="fl">Details<textarea name="message" rows="4" maxlength="1500" required></textarea></label><button class="btn pri wide">Open ticket</button></form></div>`;
    const cat = $('select[name=cat]'), ex = $('#ex'), upd = () => {
      const modes = `<label class="fl">Game mode<select name="mode">${M.modes.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label>`;
      ex.innerHTML = cat.value === 'Higher tier request' ? modes + `<label class="fl">A-tier player who vouches for you (IGN)<input name="voucher" maxlength="16" placeholder="You must duel them and win"></label>` : cat.value === 'Staff application' ? modes.replace('Game mode', 'Mode you want to test') : '';
    }; cat.onchange = upd; upd();
    $('#tf').onsubmit = guard(async e => { e.preventDefault(); const r = await api('/tickets', 'POST', Object.fromEntries(new FormData(e.target))); toast('Ticket opened'); go('#/s/' + r.id); });
  };
  S.dirty = t => { if (t === 'tickets') draw(); }; await draw();
};
views.s = async (main, id) => {
  if (!S.me) return authOnly(main);
  const T = await api('/tickets/' + id);
  main.innerHTML = `<p><a class="u" href="#/support">← Back to tickets</a></p><h2 class="ph" style="margin-top:10px">${esc(T.subject)}</h2><p class="sub">${esc(T.cat)}${T.mode ? ' · ' + esc(MODE(T.mode).name) : ''} · opened by ${nm(T.user)} · <span class="chip ${T.status === 'open' ? 'on' : ''}">${T.status}</span> ${T.canClose ? '<button class="btn sm danger" id="cl" style="margin-left:8px">Close ticket</button>' : ''}</p>${T.vouch ? `<div class="banner">Vouched by ${nm({ ign: T.vouch.ign, badges: [] })} ${tier(T.vouch.tier)} · owners can grant the tier from the player's profile.</div>` : ''}<div class="chat" id="ch"></div>`;
  mountChat($('#ch'), { room: 'ticket:' + id, msgs: T.msgs, canPost: T.status === 'open', send: b => api(`/tickets/${id}/msg`, 'POST', b) });
  const cl = $('#cl'); if (cl) cl.onclick = guard(async () => { await api(`/tickets/${id}/close`, 'POST'); route(); });
  S.dirty = t => { if (t === 'tstatus') route(); };
};

/* ----- tester panel ----- */
views.tester = async main => {
  if (!S.me || !S.me.testModes.length) return main.innerHTML = empty('Tester panel', 'You are not a tester yet. Open a Staff application ticket in Support.');
  const draw = async () => {
    const [q, st, active] = await Promise.all([api('/queue'), api('/tester/stats'), api('/tests/mine/list')]);
    const M = S.meta, pct = st.exempt ? 100 : Math.min(100, st.month / st.need * 100);
    main.innerHTML = `<h2 class="ph">Tester panel</h2><p class="sub">Go on duty for a mode so players see you are online. Hover a player to accept their test.</p>
    <div class="card" style="margin-bottom:16px"><b>Monthly tests: ${st.month}${st.exempt ? '' : ' / ' + st.need}</b> ${st.exempt ? '<span class="chip on">Owner - exempt</span>' : '<small class="sub"> Testers who finish fewer than 10 tests in a month lose the role automatically.</small>'}<div class="bar"><i style="width:${pct}%"></i></div></div>
    ${active.length ? `<h3>Your active tests</h3>${active.map(t => `<div class="qstat">${mico(MODE(t.mode))}<div class="grow"><b>${esc(MODE(t.mode).name)}</b><br><small class="sub">${t.role === 'player' ? 'Being tested by' : 'Testing'} ${esc(t.other)}</small></div><a class="btn pri sm" href="#/t/${t.id}">Open chat</a></div>`).join('')}<br>` : ''}
    <div class="cols">${S.me.testModes.map(id => { const on = S.me.duty.includes(id), rows = q.filter(e => e.mode === id); return `<section class="card"><div style="display:flex;align-items:center;gap:12px">${mico(MODE(id))}<div><h3 style="margin:0">${esc(MODE(id).name)}</h3><small class="sub">${rows.length} waiting</small></div></div><div class="duty"><span><span class="dot ${on ? 'on' : ''}"></span>${on ? 'On duty' : 'Off duty'}</span><button class="btn sm ${on ? 'danger' : 'good'}" data-duty="${id}" data-on="${on ? 0 : 1}">${on ? 'Leave queue duty' : 'Join queue duty'}</button></div>${rows.length ? rows.map(e => `<div class="qrow">${av(e.ign, 34)}<div><a class="u" data-ign="${esc(e.ign)}">${esc(e.ign)}</a>${badges(e.badges)}<br><small class="sub">${e.region} · ${tier(e.tier)} · waiting ${ago(e.at).replace(' ago', '')}</small></div>${e.canTest ? `<button class="btn sm pri acc" data-acc="${e.id}">Accept test</button>` : ''}</div>`).join('') : '<p class="sub">Queue is empty.</p>'}</section>`; }).join('')}</div>`;
  };
  main.onclick = guard(async e => {
    const d = e.target.closest('[data-duty]'), a = e.target.closest('[data-acc]');
    if (d) { await api('/duty', 'POST', { mode: d.dataset.duty, on: d.dataset.on === '1' }); await refreshMe(); draw(); }
    if (a) { const r = await api('/queue/accept', 'POST', { id: a.dataset.acc }); go('#/t/' + r.id); }
  });
  S.dirty = t => { if (['queue', 'tests', 'me'].includes(t)) draw(); }; await draw();
};

/* ----- mod panel ----- */
views.mod = async main => {
  if (!S.me || !S.me.mod) return main.innerHTML = empty('Staff only', 'You do not have access to this page.');
  let tab = 'players', q = '';
  const tabs = [['players', 'Players'], ...(S.me.isOwner ? [['roles', 'Roles'], ['staff', 'Staff and owners'], ['audit', 'Audit log']] : [])];
  const draw = async () => {
    main.innerHTML = `<h2 class="ph">Moderation panel</h2><p class="sub">Click any player to open their profile and manage them.</p><div class="tabs">${tabs.map(([k, l]) => `<div class="tab ${tab === k ? 'on' : ''}" data-tab="${k}">${l}</div>`).join('')}${can('tickets') ? '<a class="tab" href="#/support">All tickets</a>' : ''}</div><div id="pane"></div>`;
    const p = $('#pane');
    if (tab === 'players') {
      p.innerHTML = `<div class="filters"><input id="pq" placeholder="Search by IGN..." value="${esc(q)}"></div><div id="pl"></div>`;
      const load = async () => { const u = await api('/mod/users?q=' + encodeURIComponent(q)); $('#pl').innerHTML = `<div class="rows">${u.map((x, i) => `<div class="row" data-ign="${esc(x.ign)}" style="--i:${Math.min(i, 15)};grid-template-columns:minmax(160px,1.4fr) 70px 1fr 90px"><span class="pl">${av(x.ign, 34)}<span><a class="u">${esc(x.ign)}</a>${badges(x.badges)}</span></span><span class="chip">${x.region}</span><span>${x.banned ? '<span class="chip red">BANNED</span> ' : ''}${x.muted ? '<span class="chip red">MUTED</span> ' : ''}<small class="sub">joined ${dt(x.at)}</small></span><span class="pts">${x.points}<small>pts</small></span></div>`).join('')}</div>`; };
      let tm; $('#pq').oninput = e => { q = e.target.value; clearTimeout(tm); tm = setTimeout(load, 200); }; await load();
    }
    if (tab === 'roles') {
      const roles = await api('/roles'); S.roles = roles;
      p.innerHTML = `<button class="btn pri" id="nr" style="margin-bottom:16px">+ Create role</button><div class="cols">${roles.map(r => `<div class="card hov rolecard"><div><span class="tag" style="--c:${esc(r.color)};margin:0">${esc(r.tag)}</span> <b>${esc(r.name)}</b> ${r.system ? '<span class="chip">built in</span>' : ''}</div><small class="sub">${r.perms.map(x => esc(S.meta.perms[x] || x)).join(' · ') || 'No permissions'}</small><div class="acts"><button class="btn sm" data-er="${r.id}">Edit</button>${r.system ? '' : `<button class="btn sm danger" data-dr="${r.id}">Delete</button>`}</div></div>`).join('')}</div>`;
      $('#nr').onclick = () => roleEditor(null, draw);
      p.onclick = guard(async e => { const ed = e.target.closest('[data-er]'), dl = e.target.closest('[data-dr]'); if (ed) roleEditor(roles.find(r => r.id === ed.dataset.er), draw); if (dl && confirm('Delete this role from everyone?')) { await api('/roles/' + dl.dataset.dr, 'DELETE'); draw(); } });
    }
    if (tab === 'staff') {
      const s = await api('/mod/staff');
      p.innerHTML = `<form class="card" id="of" style="margin-bottom:16px;display:flex;gap:10px;align-items:end"><label class="fl" style="flex:1;margin:0">Make a player an owner (IGN)<input name="ign" placeholder="Player IGN" required></label><button class="btn pri">Promote to owner</button></form><div class="rows">${s.map((x, i) => `<div class="row" data-ign="${esc(x.ign)}" style="--i:${i};grid-template-columns:minmax(160px,1.4fr) 1fr 110px"><span class="pl">${av(x.ign, 34)}<span><a class="u">${esc(x.ign)}</a>${badges(x.badges)}</span></span><span>${x.owner ? (x.root ? 'Root owner' : 'Owner') : 'Tester'}</span><span class="pts">${x.owner ? '-' : x.month + '/' + S.meta.needTests}<small>${x.owner ? '' : 'tests this month'}</small></span></div>`).join('')}</div>`;
      $('#of').onsubmit = guard(async e => { e.preventDefault(); await api('/mod/owner', 'POST', { ign: new FormData(e.target).get('ign'), on: true }); toast('Owner added'); draw(); });
    }
    if (tab === 'audit') { const a = await api('/mod/audit'); p.innerHTML = `<table class="tbl"><tr><th>When</th><th>Staff</th><th>Action</th></tr>${a.map(x => `<tr><td>${ago(x.at)}</td><td>${esc(x.by)}</td><td>${esc(x.a)}</td></tr>`).join('')}</table>`; }
    main.onclick = e => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; draw(); } };
  }; await draw();
};
function roleEditor(r, done) {
  const isNew = !r; r = r || { name: '', tag: '', color: '#ff3b57', perms: [], system: false };
  const m = modal(`<h3>${isNew ? 'Create role' : 'Edit role'}</h3><form><div class="two"><label class="fl">Role name<input name="name" value="${esc(r.name)}" maxlength="24" required ${r.system ? 'disabled' : ''}></label><label class="fl">Tag shown next to names<input name="tag" value="${esc(r.tag)}" maxlength="10" required></label></div><label class="fl">Colour<input type="color" name="color" value="${esc(r.color)}"></label><div class="prev">Preview: <span class="tag" id="pv" style="margin:0"></span></div><h4>Permissions ${r.system ? '(fixed for built-in roles)' : ''}</h4><div class="perms">${Object.entries(S.meta.perms).map(([k, l]) => `<label class="pm"><input type="checkbox" name="p" value="${k}" ${r.perms.includes(k) ? 'checked' : ''} ${r.system ? 'disabled' : ''}><span>${esc(l)}</span></label>`).join('')}</div><button class="btn pri wide" style="margin-top:16px">Save role</button></form>`, 'wide');
  const f = $('form', m), pv = $('#pv', m), up = () => { pv.textContent = f.tag.value || 'TAG'; pv.style.setProperty('--c', f.color.value); }; f.oninput = up; up();
  f.onsubmit = guard(async e => {
    e.preventDefault(); const body = { name: f.name.value || r.name, tag: f.tag.value, color: f.color.value, perms: $$('input[name=p]:checked', f).map(x => x.value) };
    await api(isNew ? '/roles' : '/roles/' + r.id, isNew ? 'POST' : 'PUT', body); closeModal(); toast('Role saved'); done && done();
  });
}

/* ============ profile modal ============ */
async function openProfile(ign) {
  let p; try { p = await api('/profile/' + encodeURIComponent(ign)); } catch (e) { return toast(e.message, 'err'); }
  const M = S.meta, me = S.me, own = me && me.isOwner;
  const hist = M.modes.flatMap(m => (p.modes[m.id]?.history || []).map(h => ({ ...h, mode: m.id }))).sort((a, b) => b.at - a.at).slice(0, 14);
  const first = Math.min(...M.modes.map(m => p.modes[m.id]?.first || Infinity));
  const staffActs = me && me.mod && !p.isOwner && me.ign !== p.ign;
  const m = modal(`<div class="pf-head">${av(p.ign, 84)}<div><h3>${esc(p.ign)}</h3><div class="pf-meta"><span class="chip">${p.region}</span>${badges(p.badges)}${p.banned ? '<span class="chip red">BANNED</span>' : ''}${p.muted ? '<span class="chip red">MUTED</span>' : ''}</div></div></div>
  <div class="pf-meta" style="margin-bottom:16px"><span class="chip">Rank ${p.rank ? '#' + p.rank : 'unranked'}</span><span class="chip">${p.total} total pts</span><span class="chip">Joined ${dt(p.at)}</span><span class="chip">First tested ${first === Infinity ? 'never' : dt(first)}</span></div>
  <div class="pf-modes">${M.modes.map(x => { const t = p.modes[x.id]; return `<div class="pf-m"><div class="top">${mico(x)}${esc(x.name)}</div>${t ? `${tier(t.tier)} <b>${t.points} pts</b><small>Last tested ${dt(t.at)}</small><small>${t.cd ? 'Cooldown ' + dur(t.cd - Date.now()) : 'Can retest'}</small>` : '<small>Not tested</small>'}</div>`; }).join('')}</div>
  <h4>Tier history</h4><div class="hist">${hist.length ? hist.map(h => `<div class="hi">${tier(h.tier)} <b>${esc(MODE(h.mode).name)}</b> · ${dt(h.at)}<small>${h.kind === 'test' ? `Tested by ${esc(h.by)} · score ${esc(h.score)} · "${esc(h.remarks)}"` : h.kind === 'decay' ? 'Inactivity decay' : 'Set by ' + esc(h.by)}</small></div>`).join('') : '<small class="sub">No history yet.</small>'}</div>
  ${staffActs ? `<h4>Moderation</h4><div class="acts" id="pa">${can('set_tier') ? '<button class="btn sm" data-a="tier">Set tier</button>' : ''}${can('reset_cd') ? '<button class="btn sm" data-a="cd">Reset cooldown</button>' : ''}${can('mute') ? (p.muted ? '<button class="btn sm good" data-a="unmute">Unmute</button>' : '<button class="btn sm" data-a="mute">Mute</button>') : ''}${can('ban') ? (p.banned ? '<button class="btn sm good" data-a="unban">Unban</button>' : '<button class="btn sm danger" data-a="ban">Ban</button>') : ''}${own ? '<button class="btn sm" data-a="dev">Clear device lock</button><button class="btn sm" data-a="owner">Make owner</button>' : ''}</div>${own ? '<h4>Roles</h4><div class="perms" id="rl"></div>' : ''}` : ''}
  ${own && p.isOwner && !p.root && me.root ? '<h4>Owner</h4><div class="acts"><button class="btn sm danger" data-a="unowner">Remove owner</button></div>' : ''}`, 'wide');
  const act = (path, body) => api(path, 'POST', { ign: p.ign, ...body }).then(() => { toast('Done'); closeModal(); openProfile(p.ign); if (S.dirty) S.dirty('lb'); });
  if (staffActs && own) {
    const roles = S.roles.length ? S.roles : (S.roles = await api('/roles')); $('#rl', m).innerHTML = roles.map(r => `<label class="pm"><input type="checkbox" data-role="${r.id}" ${p.roles.includes(r.id) ? 'checked' : ''}><span class="tag" style="--c:${esc(r.color)};margin:0">${esc(r.tag)}</span><span>${esc(r.name)}</span></label>`).join('');
  }
  m.onchange = guard(async e => { const c = e.target.dataset.role; if (c) { await api('/mod/assign', 'POST', { ign: p.ign, roleId: c, add: e.target.checked }); toast(e.target.checked ? 'Role given' : 'Role removed'); } });
  m.onclick = guard(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return; const k = a.dataset.a;
    if (k === 'tier') formModal({ title: 'Set tier for ' + p.ign, submit: 'Set tier', fields: [{ k: 'mode', label: 'Mode', type: 'select', options: M.modes.map(x => ({ v: x.id, t: x.name })) }, { k: 'tier', label: 'Tier', type: 'select', options: M.tiers.map((t, i) => ({ v: t, t: `${t} (${M.pts[i]} pts)` })).filter((o, i) => own || i <= M.cap).reverse() }], onSubmit: d => api('/mod/tier', 'POST', { ign: p.ign, ...d }).then(() => toast('Tier updated')) });
    if (k === 'cd') formModal({ title: 'Reset cooldown', submit: 'Reset cooldown', fields: [{ k: 'mode', label: 'Mode', type: 'select', options: M.modes.map(x => ({ v: x.id, t: x.name })) }], onSubmit: d => api('/mod/resetcd', 'POST', { ign: p.ign, ...d }).then(() => toast('Cooldown reset')) });
    if (k === 'mute') formModal({ title: 'Mute ' + p.ign, submit: 'Mute', fields: [{ k: 'minutes', label: 'Minutes', type: 'number', value: 60 }, { k: 'reason', label: 'Reason', type: 'textarea' }], onSubmit: d => api('/mod/mute', 'POST', { ign: p.ign, ...d }).then(() => toast('Muted')) });
    if (k === 'ban') formModal({ title: 'Ban ' + p.ign, submit: 'Ban player', fields: [{ k: 'hours', label: 'Hours (0 = permanent)', type: 'number', value: 0 }, { k: 'reason', label: 'Reason', type: 'textarea' }], onSubmit: d => api('/mod/ban', 'POST', { ign: p.ign, ...d }).then(() => toast('Banned')) });
    if (k === 'unmute') await act('/mod/unmute'); if (k === 'unban') await act('/mod/unban');
    if (k === 'owner' && confirm(`Make ${p.ign} an owner? They will get full control.`)) await act('/mod/owner', { on: true });
    if (k === 'unowner' && confirm(`Remove owner from ${p.ign}?`)) await act('/mod/owner', { on: false });
    if (k === 'dev' && confirm('Clear the device lock for this player?')) await act('/mod/devreset');
  });
}

/* ============ background embers ============ */
(() => {
  const c = $('#fx'), x = c.getContext('2d'); let w, h; const P = [];
  const size = () => { w = c.width = innerWidth; h = c.height = innerHeight; }; size(); addEventListener('resize', size);
  for (let i = 0; i < 46; i++) P.push({ x: Math.random() * 2000, y: Math.random() * 1200, r: Math.random() * 1.8 + .4, v: Math.random() * .35 + .1, a: Math.random() * .6 + .2 });
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  (function f() { x.clearRect(0, 0, w, h); P.forEach(p => { p.y -= p.v; p.x += Math.sin(p.y / 60) * .25; if (p.y < -5) { p.y = h + 5; p.x = Math.random() * w; } x.beginPath(); x.arc(p.x % w, p.y, p.r, 0, 7); x.fillStyle = `rgba(255,${90 + p.r * 40 | 0},90,${p.a})`; x.shadowBlur = 8; x.shadowColor = '#ff3b57'; x.fill(); }); requestAnimationFrame(f); })();
})();

/* ============ boot ============ */
(async () => {
  try { S.meta = await api('/meta'); S.me = (await api('/me')).user; if (S.me) S.notifs = await api('/notifs').catch(() => []); } catch (e) { $('#app').innerHTML = empty('Cannot reach Minevia', 'Refresh the page in a moment.'); return; }
  route();
})();
})();
