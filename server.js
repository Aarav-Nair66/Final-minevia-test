'use strict';
/* ============================================================
   MINEVIA - 1.8.9 tier testing platform (backend)
   Express + Socket.IO + JSON file database (zero native deps)
   ============================================================ */
const express = require('express'), http = require('http'), path = require('path'), fs = require('fs'), crypto = require('crypto');
const { Server } = require('socket.io'), bcrypt = require('bcryptjs');

const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(path.join(DATA, 'uploads'), { recursive: true });
const DBF = path.join(DATA, 'db.json');
const DAY = 864e5, CD = 20 * DAY, NEED_TESTS = 10;
const STRICT_FP = process.env.STRICT_FP !== '0';

/* ---------- constants ---------- */
const MODES = [
  { id: 'fireball', name: 'Fireball Fight', icon: '🔥' },
  { id: 'bedfight', name: 'Bedfight', icon: '🛏️' },
  { id: 'siderush', name: 'Side Rush', icon: '⚔️' },
  { id: 'crossmap', name: 'Cross Map', icon: '🗺️' },
  { id: 'blockfight', name: 'Block Fight', icon: '🧱' }
];
const REGIONS = ['AS', 'EU', 'NA'];
const TIERS = ['F', 'D-', 'D+', 'C-', 'C+', 'B-', 'B+', 'A-', 'A+', 'S-', 'S+'];
const PTS = [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const CAP = 6; // B+ : highest tier a tester may award
const CATS = ['Harassment', 'Hacking / Cheating', 'Higher tier request', 'Staff application', 'Bug / Other'];
const PERMS = {
  announce: 'Post announcements', ban: 'Ban / unban players', mute: 'Mute / unmute players',
  tickets: 'View & manage all support tickets', set_tier: 'Set player tiers (up to B+)',
  reset_cd: 'Reset test cooldowns', view_queue: 'See every queue', delete_msg: 'Delete chat messages'
};
MODES.forEach(m => PERMS['test:' + m.id] = 'Can test ' + m.name);

/* ---------- database ---------- */
let db = { users: {}, roles: {}, sessions: {}, queue: [], tests: {}, results: [], announcements: [], general: [], tickets: {}, notifs: {}, audit: [], meta: { month: '' } };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DBF, 'utf8'))); } catch (e) { /* first boot */ }
let dirty = false;
const save = () => { dirty = true; };
function flush() { if (!dirty) return; dirty = false; const t = DBF + '.tmp'; fs.writeFileSync(t, JSON.stringify(db)); fs.renameSync(t, DBF); }
setInterval(flush, 2000);
['SIGTERM', 'SIGINT'].forEach(s => process.on(s, () => { flush(); process.exit(0); }));

const now = () => Date.now(), rid = () => crypto.randomBytes(8).toString('hex'), low = s => String(s || '').toLowerCase();
const IGN_RE = /^[A-Za-z0-9_]{3,16}$/;
class E extends Error { constructor(s, m) { super(m); this.s = s; } }

/* ---------- seed roles + owner ---------- */
MODES.forEach(m => {
  const id = 'tester_' + m.id;
  if (!db.roles[id]) db.roles[id] = { id, name: m.name + ' Tester', tag: 'TESTER', color: '#ff8a5c', perms: ['test:' + m.id], system: true, mode: m.id };
});
const OWNER_IGN = process.env.OWNER_USERNAME || 'MineviaOwner';
const OWNER_PASS = process.env.OWNER_PASSWORD || 'Minevia@Owner2026!';
(function seedOwner() {
  let o = db.users[low(OWNER_IGN)];
  if (!o) {
    o = mkUser(OWNER_IGN, OWNER_PASS, 'NA'); o.isOwner = true; o.root = true; o.defPw = !process.env.OWNER_PASSWORD;
    db.users[o.id] = o;
  } else if (process.env.OWNER_PASSWORD) { o.pass = bcrypt.hashSync(OWNER_PASS, 10); o.defPw = false; }
  o.isOwner = true; o.root = true; save();
})();
function mkUser(ign, pass, region) {
  return { id: low(ign), ign, region, pass: bcrypt.hashSync(pass, 10), at: now(), roles: [], isOwner: false, devs: [], fps: [], modes: {}, ban: null, mute: null, testerSince: 0 };
}

/* ---------- helpers ---------- */
const isBanned = u => { if (u.ban && u.ban.until && u.ban.until < now()) { u.ban = null; save(); } return !!u.ban; };
const isMuted = u => { if (u.mute && u.mute.until && u.mute.until < now()) { u.mute = null; save(); } return !!u.mute; };
const permSet = u => { const s = new Set(); u.roles.forEach(r => db.roles[r] && db.roles[r].perms.forEach(p => s.add(p))); return s; };
const can = (u, p) => !!u && (u.isOwner || permSet(u).has(p));
const testModes = u => MODES.filter(m => can(u, 'test:' + m.id)).map(m => m.id);
const modPerm = u => u.isOwner || ['ban', 'mute', 'set_tier', 'reset_cd', 'tickets'].some(p => can(u, p));
const isStaff = u => u.isOwner || testModes(u).length > 0 || can(u, 'view_queue');
const badges = u => {
  const b = []; if (u.isOwner) b.push({ name: 'Owner', tag: 'OWNER', color: '#ff3b57' });
  u.roles.forEach(r => { const o = db.roles[r]; if (o) b.push({ name: o.name, tag: o.tag, color: o.color }); });
  return b;
};
const pub = u => u ? { ign: u.ign, region: u.region, badges: badges(u) } : { ign: 'deleted', badges: [] };
const modePts = (u, m) => u.modes[m] && u.modes[m].tier ? PTS[TIERS.indexOf(u.modes[m].tier)] : 0;
const total = u => MODES.reduce((a, m) => a + modePts(u, m.id), 0);
const cdLeft = (u, m) => Math.max(0, ((u.modes[m] && u.modes[m].cd) || 0) - now());
const fmtDur = ms => { const d = Math.floor(ms / DAY), h = Math.floor(ms % DAY / 36e5); return d ? `${d}d ${h}h` : `${h}h ${Math.ceil(ms % 36e5 / 6e4)}m`; };
const modeName = id => (MODES.find(m => m.id === id) || {}).name || id;
const audit = (u, a) => { db.audit.unshift({ at: now(), by: u.ign, a }); db.audit.length = Math.min(db.audit.length, 300); save(); };
const hits = new Map();
function limit(key, max, ms) { const n = now(), a = (hits.get(key) || []).filter(t => n - t < ms); if (a.length >= max) throw new E(429, 'Too many attempts - slow down a little.'); a.push(n); hits.set(key, a); }

function board(mode, region) {
  return Object.values(db.users).filter(u => !isBanned(u) && (region === 'all' || u.region === region)).map(u => {
    const tiers = {}; MODES.forEach(m => { if (u.modes[m.id] && u.modes[m.id].tier) tiers[m.id] = u.modes[m.id].tier; });
    return { u, ign: u.ign, region: u.region, badges: badges(u), points: mode === 'all' ? total(u) : modePts(u, mode), tiers, tier: mode === 'all' ? null : tiers[mode] || null };
  }).filter(e => e.points > 0).sort((a, b) => b.points - a.points || a.u.at - b.u.at).map(({ u, ...e }) => e);
}
const rankOf = u => { const i = board('all', 'all').findIndex(x => x.ign === u.ign); return i < 0 ? null : i + 1; };

function applyTier(u, mode, tier, by, remarks, score, kind) {
  const t = u.modes[mode] || (u.modes[mode] = { tier: null, first: now(), at: 0, cd: 0, decays: 0, history: [] });
  t.tier = tier; t.at = now(); t.decays = 0; if (kind === 'test') t.cd = now() + CD;
  t.history.unshift({ tier, at: now(), by, remarks: remarks || '', score: score || '', kind });
  t.history = t.history.slice(0, 60);
}
function profile(u, viewer) {
  const modes = {};
  MODES.forEach(m => { const t = u.modes[m.id]; modes[m.id] = t && t.tier ? { tier: t.tier, points: PTS[TIERS.indexOf(t.tier)], first: t.first, at: t.at, cd: t.cd > now() ? t.cd : 0, history: t.history } : null; });
  const o = { ign: u.ign, region: u.region, at: u.at, badges: badges(u), roles: u.roles, isOwner: u.isOwner, root: !!u.root, total: total(u), rank: rankOf(u), modes, banned: isBanned(u) ? { reason: u.ban.reason, until: u.ban.until } : null };
  if (viewer && modPerm(viewer)) { o.muted = isMuted(u) ? { reason: u.mute.reason, until: u.mute.until } : null; }
  return o;
}
function me(u) {
  const perms = u.isOwner ? Object.keys(PERMS) : [...permSet(u)];
  const queue = db.queue.filter(e => e.uid === u.id).map(e => ({ mode: e.mode, region: e.region, at: e.at, pos: db.queue.filter(x => x.mode === e.mode).findIndex(x => x.id === e.id) + 1 }));
  const cd = {}; MODES.forEach(m => { const l = cdLeft(u, m.id); if (l) cd[m.id] = now() + l; });
  const tests = Object.values(db.tests).filter(t => t.status === 'active' && (t.uid === u.id || t.tid === u.id)).map(t => ({ id: t.id, mode: t.mode, role: t.uid === u.id ? 'player' : 'tester', other: (t.uid === u.id ? db.users[t.tid] : db.users[t.uid]).ign }));
  return { ign: u.ign, region: u.region, badges: badges(u), isOwner: u.isOwner, perms, testModes: testModes(u), mod: modPerm(u), queue, cd, tests, duty: [...(duty.get(u.id) || [])], defPw: !!u.defPw };
}
const mentions = (text, from, link, where) => {
  const seen = new Set();
  (String(text).match(/@([A-Za-z0-9_]{3,16})/g) || []).forEach(m => { const t = db.users[low(m.slice(1))]; if (t && t.id !== from.id && !seen.has(t.id)) { seen.add(t.id); notify(t.id, `${from.ign} pinged you in ${where}`, link); } });
};
function notify(uid, text, link) {
  const l = db.notifs[uid] || (db.notifs[uid] = []);
  const n = { id: rid(), text, link: link || '', at: now(), read: false };
  l.unshift(n); l.length = Math.min(l.length, 50); save();
  if (io) io.to('user:' + uid).emit('notify', n);
}
const decMsg = m => m.sys ? { id: m.id, sys: true, text: m.text, at: m.at } : { id: m.id, text: m.text, img: m.img, at: m.at, user: pub(db.users[m.u]) };
function saveImg(d) {
  if (!d) return null;
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(d);
  if (!m) throw new E(400, 'Unsupported image type');
  const buf = Buffer.from(m[2], 'base64'); if (buf.length > 3e6) throw new E(400, 'Image too large (3 MB max)');
  const f = rid() + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]); fs.writeFileSync(path.join(DATA, 'uploads', f), buf); return '/uploads/' + f;
}
function mkMsg(u, body) {
  if (isMuted(u)) throw new E(403, 'You are muted' + (u.mute.until ? ' for another ' + fmtDur(u.mute.until - now()) : '') + '.');
  limit('m' + u.id, 8, 6000);
  const text = String(body.text || '').trim().slice(0, 500), img = saveImg(body.img);
  if (!text && !img) throw new E(400, 'Empty message');
  return { id: rid(), u: u.id, text, img, at: now() };
}

/* ---------- app / io ---------- */
const app = express(); app.set('trust proxy', 1);
const server = http.createServer(app); const io = new Server(server, { maxHttpBufferSize: 1e6 });
const duty = new Map(), conns = new Map();
const D = (topic, room) => (room ? io.to(room) : io).emit('dirty', topic);
const dutyCount = () => { const o = {}; MODES.forEach(m => o[m.id] = 0); duty.forEach(s => s.forEach(m => { if (o[m] !== undefined) o[m]++; })); return o; };

app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
const cookies = h => { const o = {}; (h || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }); return o; };
const cookieOpts = req => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 5 * 365 * DAY });
app.use((req, res, next) => {
  const c = cookies(req.headers.cookie); let dev = c.mv_dev;
  if (!/^[a-f0-9]{32}$/.test(dev || '')) { dev = crypto.randomBytes(16).toString('hex'); res.cookie('mv_dev', dev, cookieOpts(req)); }
  req.dev = dev; const sid = c.mv_sess; const id = sid && db.sessions[sid]; let u = id && db.users[id];
  if (u && isBanned(u)) { delete db.sessions[sid]; u = null; }
  req.user = u || null; req.sid = sid; next();
});
const H = fn => async (req, res) => { try { const r = await fn(req, res); if (r !== undefined && !res.headersSent) res.json(r); } catch (e) { if (e instanceof E) res.status(e.s).json({ error: e.message }); else { console.error(e); res.status(500).json({ error: 'Server error' }); } } };
const need = req => { if (!req.user) throw new E(401, 'Please log in first'); return req.user; };
const needPerm = (req, p) => { const u = need(req); if (!can(u, p)) throw new E(403, "You don't have permission for that"); return u; };
const needOwner = req => { const u = need(req); if (!u.isOwner) throw new E(403, 'Owner only'); return u; };
const target = req => { const t = db.users[low(req.body.ign)]; if (!t) throw new E(404, 'Player not found'); return t; };
const guardTarget = (a, t) => { if (t.isOwner || t.id === a.id) throw new E(403, 'You cannot do that to this account'); if (!a.isOwner && t.roles.length) throw new E(403, 'Only owners can act on staff'); };
const startSession = (req, res, u) => { const t = crypto.randomBytes(24).toString('hex'); db.sessions[t] = u.id; save(); res.cookie('mv_sess', t, { ...cookieOpts(req), maxAge: 30 * DAY }); };
const addDev = (u, req, fp, ls) => {
  [req.dev, ls].forEach(d => { if (/^[a-f0-9]{32}$/.test(d || '') && !u.devs.includes(d)) u.devs.push(d); });
  if (/^[a-f0-9]{8,64}$/.test(fp || '') && !u.fps.includes(fp)) u.fps.push(fp);
  u.devs = u.devs.slice(-8); u.fps = u.fps.slice(-5);
};

/* ---------- public / meta ---------- */
app.get('/api/meta', H(() => ({ modes: MODES, tiers: TIERS, pts: PTS, cap: CAP, regions: REGIONS, cats: CATS, perms: PERMS, needTests: NEED_TESTS, stats: { players: Object.keys(db.users).length, tests: db.results.length, online: conns.size, testers: dutyCount() } })));
app.get('/api/me', H(req => ({ user: req.user ? me(req.user) : null })));
app.get('/api/leaderboard', H(req => board(MODES.some(m => m.id === req.query.mode) ? req.query.mode : 'all', REGIONS.includes(req.query.region) ? req.query.region : 'all').slice(0, 300)));
app.get('/api/results', H(req => {
  const m = req.query.mode; return db.results.filter(r => !MODES.some(x => x.id === m) || r.mode === m).slice(0, 150).map(r => ({ ...r, badges: badges(db.users[r.uid] || { roles: [] }) }));
}));
app.get('/api/profile/:ign', H(req => { const u = db.users[low(req.params.ign)]; if (!u) throw new E(404, 'Player not found'); return profile(u, req.user); }));
app.get('/api/users/search', H(req => { need(req); const q = low(req.query.q); return Object.values(db.users).filter(u => u.id.startsWith(q) && !isBanned(u)).slice(0, 6).map(u => u.ign); }));

/* ---------- auth + anti-alt ---------- */
app.post('/api/register', H(async (req, res) => {
  limit('r' + req.ip, 6, 600000);
  const { ign, password, region, mode, fp, ls } = req.body || {};
  if (!IGN_RE.test(ign || '')) throw new E(400, 'IGN must be 3-16 letters, numbers or underscores');
  if (typeof password !== 'string' || password.length < 6 || password.length > 72) throw new E(400, 'Password must be 6-72 characters');
  if (!REGIONS.includes(region)) throw new E(400, 'Choose a region');
  if (db.users[low(ign)]) throw new E(409, 'That IGN is already registered');
  const ids = [req.dev, ls].filter(x => /^[a-f0-9]{32}$/.test(x || ''));
  const f = STRICT_FP && /^[a-f0-9]{8,64}$/.test(fp || '') ? fp : null;
  const clash = Object.values(db.users).find(o => !o.isOwner && (o.devs.some(d => ids.includes(d)) || (f && o.fps.includes(f))));
  if (clash) throw new E(403, 'This device already has a Minevia account. Alt accounts are not allowed.');
  const u = mkUser(ign, password, region); addDev(u, req, fp, ls); db.users[u.id] = u; startSession(req, res, u);
  if (mode) { try { joinQueue(u, mode, region); } catch (e) { /* ignore */ } }
  save(); D('meta'); D('lb');
  return { ok: true };
}));
app.post('/api/login', H(async (req, res) => {
  limit('l' + req.ip, 12, 600000);
  const { ign, password, fp, ls } = req.body || {}; const u = db.users[low(ign)];
  if (!u || !bcrypt.compareSync(String(password || ''), u.pass)) throw new E(401, 'Wrong IGN or password');
  if (isBanned(u)) throw new E(403, 'Banned' + (u.ban.reason ? ': ' + u.ban.reason : '') + (u.ban.until ? ' (' + fmtDur(u.ban.until - now()) + ' left)' : ' (permanent)'));
  if (!u.isOwner) {
    const ids = [req.dev, ls].filter(x => /^[a-f0-9]{32}$/.test(x || ''));
    const other = Object.values(db.users).find(o => o.id !== u.id && !o.isOwner && o.devs.some(d => ids.includes(d)));
    if (other) throw new E(403, 'This device is linked to another Minevia account. One account per device.');
  }
  addDev(u, req, fp, ls); startSession(req, res, u); save(); return { ok: true };
}));
app.post('/api/logout', H((req, res) => { if (req.sid) delete db.sessions[req.sid]; res.clearCookie('mv_sess'); save(); return { ok: true }; }));
app.post('/api/password', H(req => {
  const u = need(req), { old, pw } = req.body; limit('p' + u.id, 5, 600000);
  if (!bcrypt.compareSync(String(old || ''), u.pass)) throw new E(400, 'Current password is wrong');
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 72) throw new E(400, 'New password must be 8-72 characters');
  u.pass = bcrypt.hashSync(pw, 10); u.defPw = false; save(); return { ok: true };
}));

/* ---------- queues ---------- */
function joinQueue(u, mode, region) {
  if (!MODES.some(m => m.id === mode)) throw new E(400, 'Pick a game mode');
  if (!REGIONS.includes(region)) throw new E(400, 'Pick a region');
  const left = cdLeft(u, mode);
  if (left && !u.isOwner) throw new E(400, `Cooldown: you can retest ${modeName(mode)} in ${fmtDur(left)}`);
  if (db.queue.some(e => e.uid === u.id && e.mode === mode)) throw new E(400, `You are already queued for ${modeName(mode)}`);
  if (Object.values(db.tests).some(t => t.status === 'active' && t.uid === u.id && t.mode === mode)) throw new E(400, 'You already have an active test in that mode');
  db.queue.push({ id: rid(), uid: u.id, mode, region, at: now() }); save(); D('queue', 'staff'); D('me', 'user:' + u.id);
}
app.post('/api/queue/join', H(req => { joinQueue(need(req), req.body.mode, req.body.region); return { ok: true }; }));
app.post('/api/queue/leave', H(req => { const u = need(req); db.queue = db.queue.filter(e => !(e.uid === u.id && e.mode === req.body.mode)); save(); D('queue', 'staff'); D('me', 'user:' + u.id); return { ok: true }; }));
app.get('/api/queue', H(req => {
  const u = need(req); if (!isStaff(u)) throw new E(403, 'Staff only');
  const all = u.isOwner || can(u, 'view_queue'), tm = testModes(u);
  return db.queue.filter(e => all || tm.includes(e.mode)).map(e => { const p = db.users[e.uid]; return { id: e.id, ign: p.ign, badges: badges(p), region: e.region, mode: e.mode, at: e.at, tier: p.modes[e.mode] ? p.modes[e.mode].tier : null, canTest: can(u, 'test:' + e.mode) && e.uid !== u.id }; });
}));
app.post('/api/queue/accept', H(req => {
  const u = need(req), e = db.queue.find(x => x.id === req.body.id);
  if (!e) throw new E(404, 'That player already left the queue');
  if (!can(u, 'test:' + e.mode)) throw new E(403, 'You are not a tester for this mode');
  if (e.uid === u.id) throw new E(400, "You can't test yourself");
  const t = { id: rid(), uid: e.uid, tid: u.id, mode: e.mode, region: e.region, at: now(), status: 'active', msgs: [] };
  t.msgs.push({ id: rid(), sys: true, text: `Test started: ${modeName(e.mode)}. Tester ${u.ign} will guide the match. Be respectful - good luck!`, at: now() });
  db.tests[t.id] = t; db.queue = db.queue.filter(x => x.id !== e.id); save();
  notify(e.uid, `${u.ign} accepted your ${modeName(e.mode)} test. Open the chat!`, '#/t/' + t.id);
  D('queue', 'staff'); D('me', 'user:' + e.uid); D('me', 'user:' + u.id); D('tests', 'staff');
  return { id: t.id };
}));
app.post('/api/duty', H(req => {
  const u = need(req), { mode, on } = req.body; if (!can(u, 'test:' + mode)) throw new E(403, 'Not a tester for this mode');
  const s = duty.get(u.id) || new Set(); on ? s.add(mode) : s.delete(mode); s.size ? duty.set(u.id, s) : duty.delete(u.id);
  D('presence'); D('me', 'user:' + u.id); return { ok: true };
}));
const monthStart = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
app.get('/api/tester/stats', H(req => { const u = need(req); if (!isStaff(u)) throw new E(403, 'Staff only'); const ms = monthStart(); return { month: db.results.filter(r => r.tid === u.id && r.at >= ms).length, need: NEED_TESTS, exempt: u.isOwner }; }));

/* ---------- tests ---------- */
const canSee = (t, u) => u.id === t.uid || u.id === t.tid || u.isOwner;
app.get('/api/tests/active', H(req => { needOwner(req); return Object.values(db.tests).filter(t => t.status === 'active').map(t => ({ id: t.id, mode: t.mode, player: db.users[t.uid].ign, tester: db.users[t.tid].ign, at: t.at })); }));
app.get('/api/tests/:id', H(req => {
  const u = need(req), t = db.tests[req.params.id]; if (!t || !canSee(t, u)) throw new E(404, 'Test not found');
  const p = db.users[t.uid], cur = p.modes[t.mode] && p.modes[t.mode].tier;
  return { id: t.id, mode: t.mode, status: t.status, at: t.at, player: { ...pub(p), tier: cur || null }, tester: pub(db.users[t.tid]), msgs: t.msgs.slice(-200).map(decMsg), result: t.result || null, canFinish: t.status === 'active' && (u.id === t.tid || u.isOwner), maxTier: u.isOwner ? TIERS.length - 1 : Math.max(CAP, cur ? TIERS.indexOf(cur) : -1) };
}));
app.post('/api/tests/:id/msg', H(req => {
  const u = need(req), t = db.tests[req.params.id]; if (!t || !canSee(t, u)) throw new E(404, 'Test not found');
  if (t.status !== 'active') throw new E(400, 'This test chat is closed');
  const m = mkMsg(u, req.body); t.msgs.push(m); save();
  io.to('test:' + t.id).emit('msg', { room: 'test:' + t.id, m: decMsg(m) });
  const other = u.id === t.uid ? t.tid : t.uid; mentions(m.text, u, '#/t/' + t.id, 'a test chat'); return { ok: true };
}));
app.post('/api/tests/:id/finish', H(req => {
  const u = need(req), t = db.tests[req.params.id]; if (!t || t.status !== 'active') throw new E(404, 'Test not found');
  if (u.id !== t.tid && !u.isOwner) throw new E(403, 'Only the tester can finish this test');
  const { tier, remarks, score } = req.body, ti = TIERS.indexOf(tier); if (ti < 0) throw new E(400, 'Choose a tier');
  const p = db.users[t.uid], cur = p.modes[t.mode] && p.modes[t.mode].tier, curI = cur ? TIERS.indexOf(cur) : -1;
  if (!u.isOwner && ti > Math.max(CAP, curI)) throw new E(400, 'Testers can award up to B+. Higher tiers need a vouch ticket handled by an owner.');
  const rem = String(remarks || '').trim().slice(0, 300), sc = String(score || '').trim().slice(0, 20);
  if (rem.length < 3) throw new E(400, 'Add a short remark about the player'); if (!sc) throw new E(400, 'Enter the match score');
  applyTier(p, t.mode, tier, u.ign, rem, sc, 'test');
  const r = { id: rid(), uid: p.id, ign: p.ign, region: t.region, mode: t.mode, tier, points: PTS[ti], score: sc, remarks: rem, tester: u.ign, tid: u.id, at: now() };
  db.results.unshift(r); if (db.results.length > 20000) db.results.length = 20000;
  t.status = 'done'; t.result = r; t.msgs.push({ id: rid(), sys: true, text: `Test finished - ${p.ign} earned ${tier} (${PTS[ti]} pts). Score ${sc}. This chat is now closed.`, at: now() }); save();
  io.to('test:' + t.id).emit('tstatus', t.id);
  notify(p.id, `Your ${modeName(t.mode)} test is complete: ${tier}!`, '#/results');
  D('lb'); D('results'); D('queue', 'staff'); D('tests'); D('me', 'user:' + p.id); D('me', 'user:' + u.id); return { ok: true };
}));
app.post('/api/tests/:id/cancel', H(req => {
  const u = need(req), t = db.tests[req.params.id]; if (!t || t.status !== 'active') throw new E(404, 'Test not found'); if (!canSee(t, u)) throw new E(403, 'Not allowed');
  t.status = 'cancelled'; t.msgs.push({ id: rid(), sys: true, text: `Test cancelled by ${u.ign}. No cooldown was applied.`, at: now() }); save();
  io.to('test:' + t.id).emit('tstatus', t.id); [t.uid, t.tid].forEach(x => { D('me', 'user:' + x); }); D('tests'); return { ok: true };
}));
app.get('/api/tests/mine/list', H(req => { const u = need(req); return me(u).tests; }));

/* ---------- announcements / general ---------- */
app.get('/api/announcements', H(() => db.announcements.slice(0, 50).map(a => ({ id: a.id, text: a.text, at: a.at, user: pub(db.users[a.u]) }))));
app.post('/api/announcements', H(req => {
  const u = needPerm(req, 'announce'), text = String(req.body.text || '').trim().slice(0, 1500); if (text.length < 2) throw new E(400, 'Write something first');
  const a = { id: rid(), u: u.id, text, at: now() }; db.announcements.unshift(a); save(); audit(u, 'Posted an announcement');
  Object.keys(db.users).forEach(id => { if (id !== u.id) notify(id, `New announcement from ${u.ign}`, '#/announcements'); }); D('ann'); return { ok: true };
}));
app.delete('/api/announcements/:id', H(req => { const u = needPerm(req, 'announce'); db.announcements = db.announcements.filter(a => a.id !== req.params.id); save(); audit(u, 'Deleted an announcement'); D('ann'); return { ok: true }; }));
app.get('/api/general', H(req => { need(req); return db.general.slice(-100).map(decMsg); }));
app.post('/api/general', H(req => {
  const u = need(req), m = mkMsg(u, req.body); db.general.push(m); if (db.general.length > 500) db.general.shift(); save();
  io.to('general').emit('msg', { room: 'general', m: decMsg(m) }); mentions(m.text, u, '#/chat', 'General chat'); return { ok: true };
}));
app.delete('/api/general/:id', H(req => { const u = needPerm(req, 'delete_msg'); db.general = db.general.filter(m => m.id !== req.params.id); save(); io.to('general').emit('msg', { room: 'general', del: req.params.id }); audit(u, 'Deleted a general chat message'); return { ok: true }; }));

/* ---------- support tickets ---------- */
const tVis = (t, u) => u.id === t.uid || u.isOwner || (can(u, 'tickets') && t.cat !== 'Staff application');
const tSum = t => ({ id: t.id, cat: t.cat, subject: t.subject, status: t.status, at: t.at, last: t.msgs[t.msgs.length - 1].at, user: pub(db.users[t.uid]), mode: t.mode || null });
app.get('/api/tickets', H(req => { const u = need(req); return Object.values(db.tickets).filter(t => tVis(t, u)).sort((a, b) => b.msgs[b.msgs.length - 1].at - a.msgs[a.msgs.length - 1].at).map(tSum); }));
app.post('/api/tickets', H(req => {
  const u = need(req), { cat, subject, message, voucher, mode } = req.body;
  if (!CATS.includes(cat)) throw new E(400, 'Choose what you need help with');
  const s = String(subject || '').trim().slice(0, 80), msg = String(message || '').trim().slice(0, 1500);
  if (s.length < 3) throw new E(400, 'Add a short subject'); if (msg.length < 5) throw new E(400, 'Describe your issue');
  if (Object.values(db.tickets).filter(t => t.uid === u.id && t.status === 'open').length >= 5) throw new E(400, 'You already have 5 open tickets - close one first');
  let vInfo = null;
  if (cat === 'Higher tier request') {
    if (!MODES.some(m => m.id === mode)) throw new E(400, 'Choose the game mode');
    const v = db.users[low(voucher)]; if (!v || v.id === u.id) throw new E(400, 'Enter the IGN of an A-tier player who vouches for you');
    const best = v.modes[mode] && v.modes[mode].tier; if (!best || TIERS.indexOf(best) < 7) throw new E(400, `${v.ign} is not A- or higher in ${modeName(mode)}`);
    vInfo = { ign: v.ign, tier: best };
  }
  if (cat === 'Staff application' && !MODES.some(m => m.id === mode)) throw new E(400, 'Choose which mode you want to test');
  const t = { id: rid(), uid: u.id, cat, subject: s, status: 'open', at: now(), mode: ['Higher tier request', 'Staff application'].includes(cat) ? mode : null, vouch: vInfo, msgs: [] };
  t.msgs.push({ id: rid(), u: u.id, text: msg, at: now() }); db.tickets[t.id] = t; save();
  Object.values(db.users).forEach(o => { if (o.id !== u.id && tVis(t, o) && (o.isOwner || can(o, 'tickets'))) notify(o.id, `New ticket (${cat}) from ${u.ign}`, '#/s/' + t.id); });
  D('tickets'); return { id: t.id };
}));
app.get('/api/tickets/:id', H(req => {
  const u = need(req), t = db.tickets[req.params.id]; if (!t || !tVis(t, u)) throw new E(404, 'Ticket not found');
  return { ...tSum(t), vouch: t.vouch, msgs: t.msgs.map(decMsg), canClose: t.status === 'open' && (t.uid === u.id || can(u, 'tickets') || u.isOwner) };
}));
app.post('/api/tickets/:id/msg', H(req => {
  const u = need(req), t = db.tickets[req.params.id]; if (!t || !tVis(t, u)) throw new E(404, 'Ticket not found'); if (t.status !== 'open') throw new E(400, 'Ticket is closed');
  const m = mkMsg(u, req.body); t.msgs.push(m); save(); io.to('ticket:' + t.id).emit('msg', { room: 'ticket:' + t.id, m: decMsg(m) });
  if (u.id !== t.uid) notify(t.uid, `${u.ign} replied to your ticket`, '#/s/' + t.id);
  mentions(m.text, u, '#/s/' + t.id, 'a ticket'); D('tickets'); return { ok: true };
}));
app.post('/api/tickets/:id/close', H(req => {
  const u = need(req), t = db.tickets[req.params.id]; if (!t || !tVis(t, u)) throw new E(404, 'Ticket not found');
  if (t.uid !== u.id && !can(u, 'tickets') && !u.isOwner) throw new E(403, 'Not allowed');
  t.status = 'closed'; t.msgs.push({ id: rid(), sys: true, text: `Ticket closed by ${u.ign}.`, at: now() }); save();
  if (t.uid !== u.id) { notify(t.uid, `${u.ign} closed your ticket`, '#/s/' + t.id); audit(u, `Closed ticket "${t.subject}"`); }
  io.to('ticket:' + t.id).emit('tstatus', t.id); D('tickets'); return { ok: true };
}));

/* ---------- notifications ---------- */
app.get('/api/notifs', H(req => (db.notifs[need(req).id] || []).slice(0, 30)));
app.post('/api/notifs/read', H(req => { (db.notifs[need(req).id] || []).forEach(n => n.read = true); save(); return { ok: true }; }));

/* ---------- moderation ---------- */
app.get('/api/roles', H(req => { need(req); return Object.values(db.roles); }));
app.get('/api/mod/users', H(req => {
  const u = need(req); if (!modPerm(u)) throw new E(403, 'Staff only'); const q = low(req.query.q);
  return Object.values(db.users).filter(x => !q || x.id.includes(q)).sort((a, b) => b.at - a.at).slice(0, 40).map(x => ({ ...pub(x), at: x.at, banned: isBanned(x), muted: isMuted(x), owner: x.isOwner, points: total(x) }));
}));
app.post('/api/mod/ban', H(req => {
  const a = needPerm(req, 'ban'), t = target(req); guardTarget(a, t);
  const hrs = Math.max(0, Math.min(24 * 365, Number(req.body.hours) || 0)), reason = String(req.body.reason || 'No reason given').slice(0, 200);
  t.ban = { reason, by: a.ign, at: now(), until: hrs ? now() + hrs * 36e5 : null };
  Object.keys(db.sessions).forEach(k => { if (db.sessions[k] === t.id) delete db.sessions[k]; });
  db.queue = db.queue.filter(e => e.uid !== t.id); duty.delete(t.id); io.in('user:' + t.id).disconnectSockets(true);
  audit(a, `Banned ${t.ign} (${hrs ? hrs + 'h' : 'permanent'}): ${reason}`); D('lb'); D('queue', 'staff'); return { ok: true };
}));
app.post('/api/mod/unban', H(req => { const a = needPerm(req, 'ban'), t = target(req); t.ban = null; audit(a, `Unbanned ${t.ign}`); D('lb'); return { ok: true }; }));
app.post('/api/mod/mute', H(req => {
  const a = needPerm(req, 'mute'), t = target(req); guardTarget(a, t);
  const min = Math.max(1, Math.min(60 * 24 * 365, Number(req.body.minutes) || 60)), reason = String(req.body.reason || 'No reason given').slice(0, 200);
  t.mute = { reason, by: a.ign, until: now() + min * 6e4 }; audit(a, `Muted ${t.ign} for ${min} min: ${reason}`); notify(t.id, `You were muted for ${min} minutes`, ''); return { ok: true };
}));
app.post('/api/mod/unmute', H(req => { const a = needPerm(req, 'mute'), t = target(req); t.mute = null; audit(a, `Unmuted ${t.ign}`); return { ok: true }; }));
app.post('/api/mod/tier', H(req => {
  const a = needPerm(req, 'set_tier'), t = target(req), { mode, tier } = req.body, ti = TIERS.indexOf(tier);
  if (!MODES.some(m => m.id === mode) || ti < 0) throw new E(400, 'Pick a mode and tier'); if (ti > CAP && !a.isOwner) throw new E(403, 'Only owners can award above B+');
  applyTier(t, mode, tier, a.ign, 'Set manually by staff', '', 'manual'); audit(a, `Set ${t.ign} to ${tier} in ${modeName(mode)}`);
  notify(t.id, `Your ${modeName(mode)} tier was set to ${tier}`, '#/leaderboard'); D('lb'); D('me', 'user:' + t.id); return { ok: true };
}));
app.post('/api/mod/resetcd', H(req => {
  const a = needPerm(req, 'reset_cd'), t = target(req), m = t.modes[req.body.mode]; if (m) m.cd = 0;
  audit(a, `Reset ${modeName(req.body.mode)} cooldown for ${t.ign}`); D('me', 'user:' + t.id); return { ok: true };
}));
app.post('/api/mod/devreset', H(req => { const a = needOwner(req), t = target(req); t.devs = []; t.fps = []; audit(a, `Cleared device lock for ${t.ign}`); return { ok: true }; }));
const cleanRole = b => {
  const name = String(b.name || '').trim().slice(0, 24), tag = String(b.tag || '').trim().slice(0, 10);
  if (name.length < 2 || tag.length < 2) throw new E(400, 'Name and tag need at least 2 characters');
  if (!/^#[0-9a-fA-F]{6}$/.test(b.color || '')) throw new E(400, 'Invalid colour');
  return { name, tag, color: b.color, perms: (Array.isArray(b.perms) ? b.perms : []).filter(p => PERMS[p]) };
};
app.post('/api/roles', H(req => { const a = needOwner(req), r = { id: 'r_' + rid(), ...cleanRole(req.body), system: false }; db.roles[r.id] = r; audit(a, `Created role ${r.name}`); return r; }));
app.put('/api/roles/:id', H(req => {
  const a = needOwner(req), r = db.roles[req.params.id]; if (!r) throw new E(404, 'Role not found'); const c = cleanRole(req.body);
  r.name = r.system ? r.name : c.name; r.tag = c.tag; r.color = c.color; if (!r.system) r.perms = c.perms; audit(a, `Edited role ${r.name}`); return r;
}));
app.delete('/api/roles/:id', H(req => {
  const a = needOwner(req), r = db.roles[req.params.id]; if (!r || r.system) throw new E(400, 'That role cannot be deleted');
  delete db.roles[r.id]; Object.values(db.users).forEach(u => u.roles = u.roles.filter(x => x !== r.id)); audit(a, `Deleted role ${r.name}`); return { ok: true };
}));
app.post('/api/mod/assign', H(req => {
  const a = needOwner(req), t = target(req), r = db.roles[req.body.roleId]; if (!r) throw new E(404, 'Role not found');
  if (req.body.add) { if (!t.roles.includes(r.id)) t.roles.push(r.id); if (r.mode && !t.testerSince) t.testerSince = now(); notify(t.id, `You were given the ${r.name} role`, '#/'); }
  else { t.roles = t.roles.filter(x => x !== r.id); if (!t.roles.some(x => db.roles[x] && db.roles[x].mode)) { t.testerSince = 0; duty.delete(t.id); } }
  audit(a, `${req.body.add ? 'Gave' : 'Removed'} role ${r.name} ${req.body.add ? 'to' : 'from'} ${t.ign}`); D('me', 'user:' + t.id); D('presence'); return { ok: true };
}));
app.post('/api/mod/owner', H(req => {
  const a = needOwner(req), t = target(req), on = !!req.body.on;
  if (t.id === a.id) throw new E(400, "You can't change your own owner status");
  if (!on && t.root) throw new E(403, 'The root owner cannot be removed');
  if (!on && !a.root) throw new E(403, 'Only the root owner can remove other owners');
  t.isOwner = on; if (on) { t.roles = []; t.testerSince = 0; } audit(a, `${on ? 'Promoted' : 'Demoted'} ${t.ign} ${on ? 'to' : 'from'} owner`);
  notify(t.id, on ? 'You are now a Minevia owner' : 'Your owner status was removed', ''); D('me', 'user:' + t.id); return { ok: true };
}));
app.get('/api/mod/staff', H(req => {
  needOwner(req); const ms = monthStart();
  return Object.values(db.users).filter(u => u.isOwner || u.roles.length).map(u => ({ ...pub(u), owner: u.isOwner, root: !!u.root, month: db.results.filter(r => r.tid === u.id && r.at >= ms).length, tester: !!u.testerSince }));
}));
app.get('/api/mod/audit', H(req => { needOwner(req); return db.audit.slice(0, 150); }));

/* ---------- sockets ---------- */
io.use((s, next) => { const c = cookies(s.handshake.headers.cookie), id = db.sessions[c.mv_sess], u = id && db.users[id]; s.u = u && !isBanned(u) ? u : null; next(); });
io.on('connection', s => {
  const u = s.u;
  if (u) { s.join('user:' + u.id); s.join('general'); if (isStaff(u)) s.join('staff'); conns.set(u.id, (conns.get(u.id) || 0) + 1); D('meta'); }
  s.on('join', room => {
    if (!u || typeof room !== 'string') return; const [k, id] = room.split(':');
    if (room === 'general') return s.join(room);
    if (k === 'test' && db.tests[id] && canSee(db.tests[id], u)) s.join(room);
    if (k === 'ticket' && db.tickets[id] && tVis(db.tickets[id], u)) s.join(room);
  });
  s.on('leave', room => s.leave(room));
  s.on('disconnect', () => {
    if (!u) return; const n = (conns.get(u.id) || 1) - 1;
    if (n <= 0) { conns.delete(u.id); if (duty.delete(u.id)) D('presence'); } else conns.set(u.id, n); D('meta');
  });
});

/* ---------- scheduled jobs ---------- */
function decayJob() {
  let ch = false;
  for (const u of Object.values(db.users)) for (const [m, t] of Object.entries(u.modes)) {
    if (!t.tier) continue;
    while (now() > t.at + (t.decays + 1) * CD && TIERS.indexOf(t.tier) > 0) {
      t.tier = TIERS[TIERS.indexOf(t.tier) - 1]; t.decays++; ch = true;
      t.history.unshift({ tier: t.tier, at: now(), by: 'System', remarks: 'Inactivity decay: no retest within 20 days', score: '', kind: 'decay' });
      notify(u.id, `Your ${modeName(m)} tier decayed to ${t.tier} (inactive 20+ days)`, '#/leaderboard');
    }
    if (TIERS.indexOf(t.tier) === 0 && now() > t.at + (t.decays + 1) * CD) t.decays++;
  }
  if (ch) { save(); D('lb'); }
}
function monthlyJob() {
  const d = new Date(), ym = d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1);
  if (db.meta.month === ym) return;
  if (db.meta.month) {
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1), end = monthStart();
    Object.values(db.users).forEach(u => {
      if (u.isOwner || !u.testerSince || u.testerSince > start) return;
      const n = db.results.filter(r => r.tid === u.id && r.at >= start && r.at < end).length;
      if (n < NEED_TESTS) {
        u.roles = u.roles.filter(r => !(db.roles[r] && db.roles[r].mode)); u.testerSince = 0; duty.delete(u.id);
        notify(u.id, `You completed ${n}/${NEED_TESTS} tests last month, so the tester role was removed.`, ''); db.audit.unshift({ at: now(), by: 'System', a: `Removed tester role from ${u.ign} (${n}/${NEED_TESTS} tests)` }); D('me', 'user:' + u.id);
      }
    });
  }
  db.meta.month = ym; save();
}
function cleanupJob() {
  Object.values(db.tests).forEach(t => { if (t.status !== 'active' && t.at < now() - 30 * DAY) delete db.tests[t.id]; });
  Object.keys(db.sessions).forEach(k => { if (!db.users[db.sessions[k]]) delete db.sessions[k]; }); save();
}
decayJob(); monthlyJob(); cleanupJob();
setInterval(() => { decayJob(); monthlyJob(); }, 10 * 60 * 1000); setInterval(cleanupJob, 6 * 3600 * 1000);

/* ---------- static ---------- */
app.use('/uploads', express.static(path.join(DATA, 'uploads'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
server.listen(PORT, () => console.log(`Minevia running on port ${PORT}`));
