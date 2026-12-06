// 끝말잇기·산수 기차 랭킹전 서버 (Cloudflare Worker + D1 kkeut-rank) — 파노체크 사용 현황 워커(panocheck-usage)와 따로 (2026-12-06)
//   주소: https://kkeut-rank.panocheck.workers.dev  ·  배포: 이 폴더에서 `npx.cmd wrangler deploy`
//   표(kkuser·kkscore·kktok)는 처음 쓸 때 워커가 만듦.
//   제작자 POST /api/kk/del {nick}: Authorization: Bearer <ADMIN_TOKEN>(`npx wrangler secret put ADMIN_TOKEN`) 또는 제작자 폰 서명(Sig, 사용 현황 워커와 같은 공개 키).

const ORIGINS = ['https://jung86.github.io', 'http://localhost', 'http://127.0.0.1'];
function cors(req) {
  const o = req.headers.get('Origin') || '';
  return ORIGINS.some(a => o === a || o.startsWith(a + ':')) ? { 'Access-Control-Allow-Origin': o, 'Vary': 'Origin' } : {};
}
function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}
const OWNER_PUB = { kty: 'EC', crv: 'P-256', x: 'B-MuKw43LQL2NyuufJfEKH_V0w-LkACSFlJPqlxgp9Y', y: '-pZN7IeNwOK9mTi3DDk4lTnkjqO-Zt0AaEK5YeL95rE' };
let ownerKey = null;
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function sigOk(v) {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{80,90})$/.exec(v); if (!m) return false;
  const exp = +m[1], now = Date.now();
  if (exp < now || exp > now + 13 * 3600e3) return false;
  try {
    ownerKey = ownerKey || await crypto.subtle.importKey('jwk', OWNER_PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, ownerKey, b64u(m[2]), new TextEncoder().encode('PanoCheck|usage|v1|' + exp));
  } catch (e) { return false; }
}
async function authed(req, env) {
  const h = req.headers.get('Authorization') || '';
  if (/^Sig\s+/i.test(h)) return sigOk(h.replace(/^Sig\s+/i, ''));
  const want = env.ADMIN_TOKEN || '';
  const got = h.replace(/^Bearer\s+/i, '');
  if (want.length < 8 || got.length !== want.length) return false;
  let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}
// 끝말잇기·산수 기차 랭킹전 (kkeut/, 2026-12-06): 닉네임 + 숫자 4자리.
//   POST /kk/join {nick, pin} → {tok, nick, made}  (처음이면 새로 만들고, 있으면 숫자 확인. 5번 틀리면 15분 잠금)
//   POST /kk/score {tok, game:'math'|'word', grade:1-6, ok, n} → {ok}  (산수: 한 판에 맞힌 수, 끝말잇기: 이은 낱말 수)
//   GET  /kk/rank?game=&grade= → {rows:[{nick, total, best, plays}]} 모은 점수 순 위 50명
//   POST /kk/me {tok} → {nick, scores:[...]} · 제작자 POST /api/kk/del {nick} (닉네임 지우기)
// 받는 것은 닉네임·숫자 4자리(소금 친 PBKDF2로만 저장)·점수뿐. 이름·이메일은 받지 않음.
let kkReady = false;
async function kkTable(env) {
  if (kkReady) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kkuser (id INTEGER PRIMARY KEY AUTOINCREMENT, nick TEXT, lk TEXT UNIQUE, salt TEXT, ph TEXT, tok TEXT, made INTEGER, last INTEGER, fails INTEGER DEFAULT 0, lock INTEGER DEFAULT 0, post INTEGER DEFAULT 0)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kkscore (uid INTEGER, game TEXT, grade INTEGER, total INTEGER, best INTEGER, plays INTEGER, t INTEGER, PRIMARY KEY (uid, game, grade))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS kkscore_rank ON kkscore (game, grade, total DESC)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kktok (th TEXT PRIMARY KEY, uid INTEGER, t INTEGER)'),
  ]);
  kkReady = true;
}
const kkHex = a => [...new Uint8Array(a)].map(x => x.toString(16).padStart(2, '0')).join('');
async function kkHash(pin, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return kkHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('kk|' + salt), iterations: 50000 }, k, 256));
}
const kkSha = async s => kkHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const kkNick = s => String(s || '').normalize('NFC').replace(/[<>&"'`\\\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
async function kkBody(req) { const o = req.headers.get('Origin'); if (o && !cors(req)['Access-Control-Allow-Origin']) return null; try { return JSON.parse(await req.text()); } catch (e) { return null; } }
async function kkUser(env, tok) { if (!/^[0-9a-f]{40}$/.test(String(tok || ''))) return null; return await env.DB.prepare('SELECT u.* FROM kktok k JOIN kkuser u ON u.id = k.uid WHERE k.th = ?1').bind(await kkSha(tok)).first(); }
async function kkTok(env, uid, th, now) {      // 기기마다 하나, 한 사람에 최근 5개까지
  await env.DB.prepare('INSERT INTO kktok (th, uid, t) VALUES (?1, ?2, ?3)').bind(th, uid, now).run();
  await env.DB.prepare('DELETE FROM kktok WHERE uid = ?1 AND th NOT IN (SELECT th FROM kktok WHERE uid = ?1 ORDER BY t DESC LIMIT 5)').bind(uid).run();
}
async function kkJoin(req, env) {
  const b = await kkBody(req); if (!b) return json({ error: 'bad' }, 400);
  const nick = kkNick(b.nick), pin = String(b.pin || '');
  if ([...nick].length < 2 || [...nick].length > 10) return json({ error: 'nick' }, 400);
  if (!/^\d{4}$/.test(pin)) return json({ error: 'pin' }, 400);
  await kkTable(env);
  const lk = nick.toLowerCase().replace(/\s/g, ''), now = Date.now();
  const tok = kkHex(crypto.getRandomValues(new Uint8Array(20))), th = await kkSha(tok);
  let u = await env.DB.prepare('SELECT * FROM kkuser WHERE lk = ?1').bind(lk).first();
  if (!u) {
    const salt = kkHex(crypto.getRandomValues(new Uint8Array(12)));
    try { await env.DB.prepare('INSERT INTO kkuser (nick, lk, salt, ph, tok, made, last) VALUES (?1, ?2, ?3, ?4, \'\', ?5, ?5)').bind(nick, lk, salt, await kkHash(pin, salt), now).run(); }
    catch (e) { return json({ error: 'busy' }, 409); }
    u = await env.DB.prepare('SELECT id FROM kkuser WHERE lk = ?1').bind(lk).first();
    await kkTok(env, u.id, th, now);
    return json({ tok, nick, made: true });
  }
  if (u.lock > now) return json({ error: 'locked', wait: Math.ceil((u.lock - now) / 60000) }, 429);
  if (await kkHash(pin, u.salt) !== u.ph) {
    const f = (u.fails || 0) + 1;
    await env.DB.prepare('UPDATE kkuser SET fails = ?2, lock = ?3 WHERE id = ?1').bind(u.id, f >= 5 ? 0 : f, f >= 5 ? now + 15 * 60e3 : 0).run();
    return json({ error: 'wrong', left: f >= 5 ? 0 : 5 - f }, 401);
  }
  await env.DB.prepare('UPDATE kkuser SET last = ?2, fails = 0, lock = 0 WHERE id = ?1').bind(u.id, now).run();
  await kkTok(env, u.id, th, now);
  return json({ tok, nick: u.nick, made: false });
}
async function kkScore(req, env) {
  const b = await kkBody(req); if (!b) return json({ error: 'bad' }, 400);
  await kkTable(env);
  const u = await kkUser(env, b.tok); if (!u) return json({ error: 'auth' }, 401);
  const game = b.game === 'word' ? 'word' : b.game === 'math' ? 'math' : '', grade = +b.grade, ok = +b.ok, n = +b.n, now = Date.now();
  if (!game || !(grade >= 1 && grade <= 6) || !Number.isInteger(ok) || !Number.isInteger(n) || ok < 0 || ok > n) return json({ error: 'bad' }, 400);
  if (game === 'math' ? !(n >= 5 && n <= 20) : !(n >= 1 && n <= 40)) return json({ error: 'bad' }, 400);
  if (now - (u.post || 0) < (game === 'math' ? n * 1500 : 5000)) return json({ error: 'fast' }, 429);   // 한 문제에 1.5초도 안 걸린 판은 안 받음
  if (ok === 0) return json({ ok: true });
  await env.DB.batch([
    env.DB.prepare('UPDATE kkuser SET post = ?2, last = ?2 WHERE id = ?1').bind(u.id, now),
    env.DB.prepare('INSERT INTO kkscore (uid, game, grade, total, best, plays, t) VALUES (?1, ?2, ?3, ?4, ?4, 1, ?5) ON CONFLICT(uid, game, grade) DO UPDATE SET total = total + ?4, best = MAX(best, ?4), plays = plays + 1, t = ?5').bind(u.id, game, grade, ok, now),
  ]);
  return json({ ok: true });
}
async function kkRank(url, env) {
  const game = url.searchParams.get('game') === 'word' ? 'word' : 'math', grade = +url.searchParams.get('grade') || 1;
  await kkTable(env);
  const r = await env.DB.prepare('SELECT u.nick, s.total, s.best, s.plays FROM kkscore s JOIN kkuser u ON u.id = s.uid WHERE s.game = ?1 AND s.grade = ?2 ORDER BY s.total DESC, s.t ASC LIMIT 50').bind(game, grade).all();
  return json({ rows: r.results || [] }, 200, { 'Cache-Control': 'max-age=10' });
}
async function kkMe(req, env) {
  const b = await kkBody(req); if (!b) return json({ error: 'bad' }, 400);
  await kkTable(env);
  const u = await kkUser(env, b.tok); if (!u) return json({ error: 'auth' }, 401);
  const r = await env.DB.prepare('SELECT game, grade, total, best, plays FROM kkscore WHERE uid = ?1').bind(u.id).all();
  return json({ nick: u.nick, scores: r.results || [] });
}
async function kkDel(env, b) {
  await kkTable(env);
  const u = await env.DB.prepare('SELECT id FROM kkuser WHERE lk = ?1').bind(kkNick(b.nick).toLowerCase().replace(/\s/g, '')).first();
  if (!u) return json({ error: 'none' }, 404);
  await env.DB.batch([env.DB.prepare('DELETE FROM kkscore WHERE uid = ?1').bind(u.id), env.DB.prepare('DELETE FROM kktok WHERE uid = ?1').bind(u.id), env.DB.prepare('DELETE FROM kkuser WHERE id = ?1').bind(u.id)]);
  return json({ ok: true });
}

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname;
  try {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors(req), 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400' } });
    if (p === '/kk/join' && req.method === 'POST') return await kkJoin(req, env);
    if (p === '/kk/score' && req.method === 'POST') return await kkScore(req, env);
    if (p === '/kk/rank' && req.method === 'GET') return await kkRank(url, env);
    if (p === '/kk/me' && req.method === 'POST') return await kkMe(req, env);
    if (p === '/api/kk/del' && req.method === 'POST') {
      if (!(await authed(req, env))) return json({ error: 'auth' }, 401);
      return await kkDel(env, await req.json());
    }
    return new Response('Not found', { status: 404 });
  } catch (e) {
    return new Response('', { status: 500 });
  }
}
export default {
  async fetch(req, env) {
    const res = await route(req, env), h = cors(req);
    if (!h['Access-Control-Allow-Origin']) return res;
    const r = new Response(res.body, res);
    for (const k in h) r.headers.set(k, h[k]);
    return r;
  },
};