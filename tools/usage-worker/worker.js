// 파노체크 사용 현황 기록 서버 (Cloudflare Worker + D1)
//   POST /p          앱이 보내는 작은 기록 {id, hw, app, fw, plat, k:'open'|'meas', n}
//   POST /e          오류 보고 {k:'auto'|'user', id, hw, app, fw, plat, msg, detail, memo}  (자동은 같은 오류를 하루 한 줄로 묶고 횟수만 셈)
//   GET  /api/errors 오류 목록 · POST /api/errors/done {id, done} · POST /api/errors/delete {id}
//   POST /api/errors/reply {id, text} 제작자 답변(빈 값=지움) → 보낸 폰에 폰 알림(알림 켠 폰), 앱은 열 때 GET /r?rid=<그 폰 번호>&s=<스틱 ID들>로 받고 POST /r/seen {rid, n:[..]}
//     rid는 앱이 처음 보고할 때 만든 무작위 번호(localStorage). rid 없이 온 예전 보고는 같은 스틱 ID를 기억하는 폰이 받음.
//   GET  /admin      관리자 화면 (비밀번호 입력)
//   GET  /api/sticks 스틱별 현황 (Authorization: Bearer <ADMIN_TOKEN>)
//   POST /api/note   스틱 메모 {id, note}  (같은 인증)
//   (/api/는 앱 주소 jung86.github.io에서도 비밀번호와 함께 읽을 수 있음: 앱 「허락한 사람」 목록에 버전 표시)
//   GET  /rvk 서버에 올린 허락 취소 줄(revoked.txt와 같은 형식) · POST /api/rvk {id, lv, code, del} 제작자 폰이 서명한 취소 줄 저장(del이면 사용 기록도 지움)
//   POST /api/people 앱의 「허락한 사람」 목록 통째로 바꾸기 {people:[[id, 이름, 상태, 만든 시각], ...]}  (같은 인증)
//     상태 nm = 이름만(허락 목록에 없는 스틱에 제작자가 붙인 이름, 앱 30h): 오류·텔레그램에 이름으로 보이고 사람 수에는 안 셈
// 개인 정보는 받지 않음: 스틱 ID, 앱·펌웨어 버전, 스틱 종류, 폰 종류(안드로이드/아이폰/PC)만.
// 보기 전용 관리자: 그 사람 폰의 앱이 자기 열쇠를 만들고 신청 코드 `PCV1.<이름>.<x>.<y>`(공개 키)를 줌 → 제작자 폰이 POST /api/admins/add {code}.
//   그 폰은 `Authorization: Sig2 <kid>.<만료>.<서명>`(`PanoCheck|view|v1|<kid>|<만료>` 서명, kid = sha256(x.y) 앞 12자리)으로
//   GET /api/sticks·/api/errors·/api/tg, POST /api/tg/link·/api/tg/test·/api/me/tg만 씀(나머지는 제작자만). GET /api/admins, POST /api/admins/add {code, name(제작자가 정한 이름)}, /api/admins/name {kid, name}, /api/admins/del {kid}, /api/admins/tg {kid, on}.
// ADMIN_TOKEN은 코드에 없음: `npx wrangler secret put ADMIN_TOKEN`으로 넣음.
// 폰 알림(업데이트 소식): GET /push/key · POST /push/sub {sub, hw, id, plat} (off:true면 지움) · GET /push/last?e=<id>, 10분마다 cron이 새 버전을 보고 보냄.
// 모터 랭킹(앱 30e·30g): POST /rk/join {rid,nick}(닉네임은 폰마다 처음 한 번만 등록, 겹치면 409) · GET /rk/me?rid= · POST /rk · GET /rk?m=&v=&rid= · POST /rk/off · 닉네임 변경은 제작자만 POST /api/rk/nick {n,nick} · POST /api/rk/del {n} (제작자). 제작자만 GET /api/rk/all: 모든 기록 + 스틱 ID·허락 목록 이름(관리 화면 「모터 랭킹 기록」, 복사·CSV). 공개 동의한 폰만 올림, 스틱 ID는 공개 안 함.
//   GET /api/push 구독 수·보낸 소식 · POST /api/push/check 지금 확인 (제작자만). 키는 처음 쓸 때 워커가 만들어 kv 표에 둠.
// 기록 백업(앱 2026-12-02a): POST /bk {id, sid, data, n, base} · GET /bk?id= · POST /bk/del {id}, 앱이 암호화해서 보냄(서버는 못 읽음). GET /api/bk 수·크기(제작자만).
// 텔레그램 알림(선택): `npx wrangler secret put TG_TOKEN`(BotFather가 준 봇 토큰). 봇에게 아무 말이나 보낸 뒤 관리 화면 [텔레그램 연결]을 누르면
//   대화 번호를 찾아 kv 표에 저장(POST /api/tg/link), 새 오류 줄이 생길 때마다 그 대화로 알림. GET /api/tg 상태, POST /api/tg/test 시험.

const ORIGINS = ['https://jung86.github.io', 'http://localhost', 'http://127.0.0.1'];
const clip = (v, n) => String(v == null ? '' : v).replace(/[^\w.\-+ ]/g, '').slice(0, n);
const kstDay = t => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);

function cors(req) {
  const o = req.headers.get('Origin') || '';
  return ORIGINS.some(a => o === a || o.startsWith(a + ':')) ? { 'Access-Control-Allow-Origin': o, 'Vary': 'Origin' } : {};
}
function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}
// The maker's phone signs in without a password: the app there holds the activation signing key (never leaves the phone)
// and signs "PanoCheck|usage|v1|<expiry ms>". Only the public half is here. Expiry at most 13 h ahead.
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
// Permission taken back from the maker's phone (same signed line as revoked.txt): "ID LEVEL CODE", CODE = signature of
// "PanoCheck|rvk|v1|ID|LEVEL" by the owner key. Apps read GET /rvk next to revoked.txt and pass it to the stick.
let rvkReady = false;
async function rvkTable(env) { if (!rvkReady) { await env.DB.prepare('CREATE TABLE IF NOT EXISTS rvk (id TEXT PRIMARY KEY, lv INTEGER, code TEXT, t INTEGER)').run(); rvkReady = true; } }
async function rvkAdd(env, b) {
  const id = String(b.id || '').toUpperCase(), lv = +b.lv, code = String(b.code || '');
  if (!/^[0-9A-F]{8}$/.test(id) || !(Number.isInteger(lv) && lv >= 0 && lv <= 250) || !/^[A-Za-z0-9_-]{80,90}$/.test(code)) return json({ error: 'bad' }, 400);
  ownerKey = ownerKey || await crypto.subtle.importKey('jwk', OWNER_PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, ownerKey, b64u(code), new TextEncoder().encode('PanoCheck|rvk|v1|' + id + '|' + lv)))) return json({ error: 'sig' }, 400);
  await rvkTable(env);
  await env.DB.prepare('INSERT INTO rvk (id, lv, code, t) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET lv = ?2, code = ?3, t = ?4 WHERE ?2 > rvk.lv').bind(id, lv, code, Date.now()).run();
  if (b.del) await env.DB.batch([env.DB.prepare('DELETE FROM sticks WHERE id = ?1').bind(id), env.DB.prepare('DELETE FROM daily WHERE id = ?1').bind(id)]);
  return json({ ok: true });
}
async function rvkText(env) {
  await rvkTable(env);
  const r = await env.DB.prepare('SELECT id, lv, code FROM rvk ORDER BY t').all();
  return new Response((r.results || []).map(x => x.id + ' ' + x.lv + ' ' + x.code).join('\n') + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' } });
}
let adminsReady = false;
async function adminsTable(env) {
  if (adminsReady) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS admins (kid TEXT PRIMARY KEY, name TEXT, x TEXT, y TEXT, made INTEGER, last INTEGER DEFAULT 0, tg_chat TEXT DEFAULT '', tg INTEGER DEFAULT 1)").run();
  try { await env.DB.prepare('ALTER TABLE admins ADD COLUMN asked TEXT').run(); } catch (e) {}   // the name the person typed when asking
  adminsReady = true;
}
const hex = b => [...new Uint8Array(b)].map(v => v.toString(16).padStart(2, '0')).join('');
const kidOf = async (x, y) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(x + '.' + y))).slice(0, 12);
async function viewerOk(v, env) {                    // a view-only admin's phone: its own key, added by the maker
  const m = /^([0-9a-f]{12})\.(\d{13})\.([A-Za-z0-9_-]{80,90})$/.exec(v); if (!m) return null;
  const exp = +m[2], now = Date.now();
  if (exp < now || exp > now + 13 * 3600e3) return null;
  await adminsTable(env);
  const row = await env.DB.prepare('SELECT * FROM admins WHERE kid = ?1').bind(m[1]).first(); if (!row) return null;
  try {
    const k = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: row.x, y: row.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, b64u(m[3]), new TextEncoder().encode('PanoCheck|view|v1|' + m[1] + '|' + exp)))) return null;
  } catch (e) { return null; }
  if (now - (row.last || 0) > 600e3) await env.DB.prepare('UPDATE admins SET last = ?2 WHERE kid = ?1').bind(row.kid, now).run();
  return row;
}
async function who(req, env) {                       // { role: 'owner' } or { role: 'view', a: <admins row> } or null
  const h = req.headers.get('Authorization') || '';
  if (/^Sig2\s+/i.test(h)) { const a = await viewerOk(h.replace(/^Sig2\s+/i, ''), env); return a ? { role: 'view', a } : null; }
  return (await authed(req, env)) ? { role: 'owner' } : null;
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

let devReady = false;                              // phone model / OS / browser column, added to older databases on first use
async function devCols(env) {
  if (devReady) return;
  await errorsTable(env);
  for (const t of ['sticks', 'errors']) { try { await env.DB.prepare('ALTER TABLE ' + t + ' ADD COLUMN dev TEXT').run(); } catch (e) {} }
  try { await env.DB.prepare('ALTER TABLE sticks ADD COLUMN act INTEGER').run(); } catch (e) {}   // 1 activated, 0 not (from the stick INFO), NULL unknown
  devReady = true;
}
const devOf = v => String(v == null ? '' : v).replace(/[^\w.\-+ ·/()가-힣]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
async function ping(req, env) {
  const h = cors(req);
  if (!h['Access-Control-Allow-Origin'] && req.headers.get('Origin')) return new Response('', { status: 403 });
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return new Response('', { status: 400, headers: h }); }
  let id = clip(b.id, 16).toUpperCase();
  if (!/^[0-9A-F]{8,16}$/.test(id)) id = 'NOSTICK';
  const k = b.k === 'meas' ? 'meas' : 'open';
  const n = Math.max(1, Math.min(50, +b.n || 1));
  const now = Date.now(), day = kstDay(now);
  const hw = clip(b.hw, 8), app = clip(b.app, 24), fw = clip(b.fw, 12), plat = clip(b.plat, 8);
  const o = k === 'open' ? n : 0, m = k === 'meas' ? n : 0, dev = devOf(b.dev), act = b.act === 1 || b.act === 0 ? b.act : null;
  await devCols(env);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO sticks (id, hw, app, fw, plat, first_seen, last_seen, opens, meas, dev, act) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, NULLIF(?9, ''), ?10)
      ON CONFLICT(id) DO UPDATE SET hw = COALESCE(NULLIF(?2, ''), hw), app = COALESCE(NULLIF(?3, ''), app), fw = COALESCE(NULLIF(?4, ''), fw),
        plat = COALESCE(NULLIF(?5, ''), plat), last_seen = ?6, opens = opens + ?7, meas = meas + ?8, dev = COALESCE(NULLIF(?9, ''), dev), act = COALESCE(?10, act)`).bind(id, hw, app, fw, plat, now, o, m, dev, act),
    env.DB.prepare(`INSERT INTO daily (id, day, opens, meas) VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(id, day) DO UPDATE SET opens = opens + ?3, meas = meas + ?4`).bind(id, day, o, m),
  ]);
  return new Response(null, { status: 204, headers: h });
}

let errorsReady = false;
async function errorsTable(env) {
  if (errorsReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS errors (n INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER, first INTEGER, stick TEXT, hw TEXT, app TEXT, fw TEXT, plat TEXT,
    k TEXT, msg TEXT, detail TEXT, memo TEXT, cnt INTEGER DEFAULT 1, done INTEGER DEFAULT 0)`).run();
  for (const c of ['rid TEXT', 'reply TEXT', 'reply_t INTEGER DEFAULT 0', 'reply_seen INTEGER DEFAULT 0']) { try { await env.DB.prepare('ALTER TABLE errors ADD COLUMN ' + c).run(); } catch (e) {} }   // replies: added to older databases on first use
  errorsReady = true;
}
let kvReady = false;
async function kvGet(env, k) {
  if (!kvReady) { await env.DB.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)').run(); kvReady = true; }
  const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?1').bind(k).first(); return r ? r.v : '';
}
async function kvSet(env, k, v) { await kvGet(env, k); await env.DB.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?1, ?2)').bind(k, String(v)).run(); }
async function tg(env, method, body) {
  const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return r.json().catch(() => ({ ok: false }));
}
async function tgSend(env, text, to) {
  if (!env.TG_TOKEN) return false;
  const chat = to || env.TG_CHAT || await kvGet(env, 'tg_chat'); if (!chat) return false;
  const r = await tg(env, 'sendMessage', { chat_id: chat, text: text.slice(0, 3500), disable_web_page_preview: true });
  return !!r.ok;
}
async function tgError(env, req, e) {               // one message per new error line; at most 20 an hour so a broken release cannot flood the phone
  try {
    if (!env.TG_TOKEN) return;
    const hr = await env.DB.prepare('SELECT COUNT(*) AS c FROM errors WHERE first > ?1').bind(Date.now() - 3600e3).first();
    if (hr && hr.c > 21) return;
    await peopleTable(env);
    const p = e.stick === 'NOSTICK' ? null : await env.DB.prepare('SELECT name FROM people WHERE id = ?1').bind(e.stick).first();
    const who = (p && p.name ? p.name + ' ' : '') + (e.stick === 'NOSTICK' ? '(스틱 없음)' : '(' + e.stick.slice(0, 4) + '-' + e.stick.slice(4) + ')');
    const t = new Date(Date.now() + 9 * 3600e3).toISOString().slice(5, 16).replace('T', ' ').replace('-', '/');
    let m = '[파노체크 오류] ' + (e.k === 'user' ? '사용자가 보냄' : '자동 보고') + '\n' + who + ' · ' + t + '\n' + e.msg +
      (e.memo && e.memo !== e.msg ? '\n메모: ' + e.memo : '') + '\n앱 ' + (e.app || '-') + ' · 펌웨어 ' + (e.fw || '-') + ' · ' + (e.dev || e.plat || '-') +
      '\n' + new URL(req.url).origin + '/admin';
    if (hr && hr.c === 21) m = '[파노체크] 1시간에 오류가 20개 넘게 들어와서 알림을 잠시 멈춥니다. 관리 화면에서 확인해 주세요.\n' + new URL(req.url).origin + '/admin';
    await tgSend(env, m);
    await adminsTable(env);                          // view-only admins who turned alerts on
    const vs = await env.DB.prepare("SELECT tg_chat FROM admins WHERE tg = 1 AND tg_chat != ''").all();
    for (const v of vs.results || []) await tgSend(env, m, v.tg_chat);
  } catch (x) {}
}
async function tgLink(env) {                         // find the chat of whoever last wrote to the bot, keep it, say hello there
  if (!env.TG_TOKEN) return json({ error: 'token' });
  const u = await tg(env, 'getUpdates', { limit: 50 });
  if (!u.ok) return json({ error: 'badtoken' });
  const ms = (u.result || []).map(x => x.message || x.edited_message || x.channel_post).filter(Boolean)
    .filter(x => !/^\/start [0-9a-f]{12}/.test(x.text || ''));          // those are view-only admins linking themselves
  const m = ms[ms.length - 1]; if (!m) return json({ error: 'nomsg' });
  await kvSet(env, 'tg_chat', m.chat.id);
  const ok = await tgSend(env, '파노체크 오류 알림이 연결됐어요. 앞으로 새 오류가 들어오면 여기로 알려 드릴게요.');
  return json({ ok, name: m.chat.first_name || m.chat.title || '' });
}
async function tgLinkView(env, a) {                 // view-only admin: the app opens t.me/<bot>?start=<kid>, they press Start, then this finds it
  if (!env.TG_TOKEN) return json({ error: 'token' });
  const me = await tg(env, 'getMe', {}); if (!me.ok) return json({ error: 'badtoken' });
  const link = 'https://t.me/' + me.result.username + '?start=' + a.kid;
  const u = await tg(env, 'getUpdates', { limit: 100 });
  const m = (u.result || []).map(x => x.message).filter(x => x && (x.text || '').trim() === '/start ' + a.kid).pop();
  if (!m) return json({ error: 'nomsg', link });
  await env.DB.prepare('UPDATE admins SET tg_chat = ?2, tg = 1 WHERE kid = ?1').bind(a.kid, String(m.chat.id)).run();
  const ok = await tgSend(env, '파노체크 오류 알림이 연결됐어요(' + (a.name || '관리자') + '). 새 오류가 들어오면 여기로 알려 드릴게요.', String(m.chat.id));
  return json({ ok });
}
async function addAdmin(env, code, mine) {
  const m = /^PCV1\.([A-Za-z0-9_-]{0,120})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(String(code || '').trim()); if (!m) return json({ error: 'code' });
  let name = ''; try { name = new TextDecoder().decode(b64u(m[1])).replace(/[<>]/g, '').slice(0, 30); } catch (e) {}
  try { await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: m[2], y: m[3] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); } catch (e) { return json({ error: 'code' }); }
  await adminsTable(env);
  const n = await env.DB.prepare('SELECT COUNT(*) AS c FROM admins').first(); if (n && n.c >= 20) return json({ error: 'full' });
  const kid = await kidOf(m[2], m[3]), own = String(mine || '').replace(/[<>]/g, '').trim().slice(0, 30) || name;   // the maker's name for them wins
  await env.DB.prepare('INSERT INTO admins (kid, name, x, y, made, asked) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(kid) DO UPDATE SET name = ?2, asked = ?6').bind(kid, own, m[2], m[3], Date.now(), name).run();
  return json({ ok: true, kid, name: own, asked: name });
}
async function tgState(env, me) {
  if (me && me.role === 'view') return { token: !!env.TG_TOKEN, chat: !!me.a.tg_chat, on: !!me.a.tg, role: 'view' }; return { token: !!env.TG_TOKEN, chat: !!(env.TG_CHAT || (env.TG_TOKEN && await kvGet(env, 'tg_chat'))) }; }
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);
async function errReport(req, env, ctx) {
  const h = cors(req);
  if (!h['Access-Control-Allow-Origin'] && req.headers.get('Origin')) return new Response('', { status: 403 });
  const raw = await req.text(); if (raw.length > 40000) return new Response('', { status: 413, headers: h });
  let b; try { b = JSON.parse(raw); } catch (e) { return new Response('', { status: 400, headers: h }); }
  await errorsTable(env);
  let id = clip(b.id, 16).toUpperCase(); if (!/^[0-9A-F]{8,16}$/.test(id)) id = 'NOSTICK';
  const k = b.k === 'user' ? 'user' : 'auto', now = Date.now(), msg = txt(b.msg, 300) || '(내용 없음)';
  const day = await env.DB.prepare('SELECT COUNT(*) AS c FROM errors WHERE stick = ?1 AND t > ?2').bind(id, now - 864e5).first();
  if (day && day.c >= (k === 'user' ? 40 : 60)) return new Response('', { status: 429, headers: h });   // one phone cannot flood it
  const app = clip(b.app, 24), vals = [now, id, clip(b.hw, 8), app, clip(b.fw, 12), clip(b.plat, 8), k, msg, txt(b.detail, 12000), txt(b.memo, 500)], rid = ridOf(b.rid);
  if (k === 'auto') {                                // same error again within a day: count it on the same line
    const same = await env.DB.prepare('SELECT n FROM errors WHERE k = \'auto\' AND stick = ?1 AND msg = ?2 AND app = ?3 AND t > ?4 ORDER BY n DESC LIMIT 1').bind(id, msg, app, now - 864e5).first();
    if (same) { await env.DB.prepare('UPDATE errors SET cnt = cnt + 1, t = ?2, done = 0, rid = COALESCE(NULLIF(?3, \'\'), rid) WHERE n = ?1').bind(same.n, now, rid).run(); return new Response(null, { status: 204, headers: h }); }
  }
  await devCols(env);
  await env.DB.prepare('INSERT INTO errors (t, first, stick, hw, app, fw, plat, k, msg, detail, memo, dev, rid) VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULLIF(?12, \'\'))').bind(...vals, devOf(b.dev), rid).run();
  const note = tgError(env, req, { stick: id, k, msg, memo: vals[9], app, fw: vals[4], plat: vals[5], dev: devOf(b.dev) });
  if (ctx && ctx.waitUntil) ctx.waitUntil(note); else await note;
  return new Response(null, { status: 204, headers: h });
}
async function errList(env, me) {
  await errorsTable(env); await peopleTable(env);
  const r = await env.DB.prepare('SELECT e.*, p.name AS name FROM errors e LEFT JOIN people p ON p.id = e.stick ORDER BY e.t DESC LIMIT 200').all();
  const list = (r.results || []).map(e => { const o = { ...e, can: !!e.rid || e.stick !== 'NOSTICK' }; delete o.rid; return o; });   // can: there is a phone that can get a reply
  return json({ now: Date.now(), errors: list, tg: await tgState(env, me), role: me.role });
}
// ---------------------------------------------------------------- the maker's reply to a report, read by the phone that sent it
const ridOf = v => /^[0-9a-f]{16,32}$/.test(String(v || '')) ? String(v) : '';
async function errReply(env, ctx, b) {
  await errorsTable(env);
  const n = +b.id || 0, text = txt(b.text, 1000).trim(), now = Date.now();
  const e = await env.DB.prepare('SELECT n, stick, rid, msg, memo FROM errors WHERE n = ?1').bind(n).first();
  if (!e) return json({ error: 'id' }, 404);
  await env.DB.prepare('UPDATE errors SET reply = ?2, reply_t = ?3, reply_seen = 0, done = CASE WHEN ?2 = \'\' THEN done ELSE 1 END WHERE n = ?1').bind(n, text, text ? now : 0).run();
  let push = 0;
  if (text) { const job = replyPush(env, e, text, now).catch(() => 0); if (ctx && ctx.waitUntil) { ctx.waitUntil(job); push = -1; } else push = await job; }
  return json({ ok: true, push });
}
async function replyPush(env, e, text, now) {        // wake the phone(s) that sent it; sw.js then reads /push/last and finds rmsg
  await pushTable(env);
  const stick = e.stick && e.stick !== 'NOSTICK' ? e.stick : '';
  const rows = (await env.DB.prepare("SELECT id, ep, rid FROM push WHERE (?1 != '' AND rid = ?1) OR (?2 != '' AND stick = ?2) ORDER BY last DESC LIMIT 5").bind(e.rid || '', stick).all()).results || [];
  let sent = 0;
  for (const r of rows) {
    const mine = e.rid && r.rid === e.rid;          // the same phone: the answer itself; a phone that only knows the stick: just "open the app"
    const m = { t: now, tag: 'pc-reply-' + e.n, title: '파노체크 · 보낸 문의에 답이 왔어요', body: mine ? text.slice(0, 160) : '앱을 열어 확인해 주세요.' };
    await env.DB.prepare('UPDATE push SET rmsg = ?2 WHERE id = ?1').bind(r.id, JSON.stringify(m)).run();
    try {
      const res = await fetch(r.ep, { method: 'POST', headers: { Authorization: await vapidAuth(env, r.ep), TTL: '172800', Urgency: 'high', 'Content-Length': '0' } });
      if (res.ok) sent++; else if (res.status === 404 || res.status === 410 || res.status === 403) await env.DB.prepare('DELETE FROM push WHERE id = ?1').bind(r.id).run();
    } catch (x) {}
  }
  return sent;
}
async function replyList(req, url, env) {           // GET /r?rid=&s=ID,ID : replies for this phone (its own reports, or old ones of its sticks)
  const h = cors(req);
  await errorsTable(env);
  const rid = ridOf(url.searchParams.get('rid'));
  const ss = String(url.searchParams.get('s') || '').toUpperCase().split(',').filter(x => /^[0-9A-F]{8,16}$/.test(x)).slice(0, 8);
  if (!rid && !ss.length) return json({ replies: [] }, 200, h);
  const q = ss.map((_, i) => '?' + (i + 2)).join(',');
  const r = await env.DB.prepare('SELECT n, first, msg, memo, reply, reply_t, reply_seen FROM errors WHERE reply_t > 0 AND ((?1 != \'\' AND rid = ?1)' +
    (ss.length ? ' OR ((rid IS NULL OR rid = \'\') AND stick IN (' + q + '))' : '') + ') ORDER BY reply_t DESC LIMIT 20').bind(rid, ...ss).all();
  return json({ replies: r.results || [] }, 200, h);
}
async function replySeen(req, env) {
  const h = cors(req);
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return new Response('', { status: 400, headers: h }); }
  const rid = ridOf(b.rid), ns = (Array.isArray(b.n) ? b.n : []).map(x => +x || 0).filter(Boolean).slice(0, 20);
  await errorsTable(env);
  const ss = (Array.isArray(b.s) ? b.s : []).map(x => String(x).toUpperCase()).filter(x => /^[0-9A-F]{8,16}$/.test(x)).slice(0, 8);
  for (const n of ns) await env.DB.prepare('UPDATE errors SET reply_seen = ?2 WHERE n = ?1 AND reply_t > 0 AND reply_seen = 0 AND ((?3 != \'\' AND rid = ?3) OR ((rid IS NULL OR rid = \'\') AND instr(?4, stick) > 0))').bind(n, Date.now(), rid, ss.join(',')).run();
  return new Response(null, { status: 204, headers: h });
}
let peopleReady = false;
async function peopleTable(env) {                    // made on first use, so no separate migration step
  if (peopleReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT, st TEXT, made INTEGER, synced INTEGER)').run();
  peopleReady = true;
}
async function setPeople(req, env) {
  const b = await req.json(), list = Array.isArray(b.people) ? b.people.slice(0, 500) : null;
  if (!list) return json({ error: 'people' }, 400);
  await peopleTable(env);
  const now = Date.now(), rows = [];
  for (const e of list) {
    if (!Array.isArray(e)) continue;
    const id = clip(e[0], 16).toUpperCase(); if (!/^[0-9A-F]{8,16}$/.test(id)) continue;
    rows.push(env.DB.prepare('INSERT OR REPLACE INTO people (id, name, st, made, synced) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(id, String(e[1] || '').replace(/[<>]/g, '').slice(0, 30), clip(e[2], 4), +e[3] || 0, now));
  }
  await env.DB.batch([env.DB.prepare('DELETE FROM people'), ...rows]);   // the app's list is the truth: removed people go away
  return json({ ok: true, n: rows.length });
}
async function sticks(env, me) {
  const now = Date.now();
  const d7 = kstDay(now - 6 * 864e5), d30 = kstDay(now - 29 * 864e5);
  const r = await env.DB.prepare(`SELECT s.*,
      (SELECT COALESCE(SUM(meas), 0) FROM daily d WHERE d.id = s.id AND d.day >= ?1) AS meas7,
      (SELECT COUNT(*) FROM daily d WHERE d.id = s.id AND d.day >= ?2) AS days30
    FROM sticks s ORDER BY last_seen DESC`).bind(d7, d30).all();
  await peopleTable(env);
  const pp = await env.DB.prepare('SELECT * FROM people').all();
  return json({ now, sticks: r.results || [], people: pp.results || [], role: me.role });
}

// ---------------------------------------------------------------- phone notifications (Web Push) for new versions
// The app (Android Chrome / PC) subscribes with [알림 받기]: POST /push/sub {sub, hw, id}. Every 10 minutes the cron
// below reads fw/latest.json, fw/latest-plus2.json and app.html's APP_NOTE from GitHub Pages. When a firmware version
// goes up (or APP_NOTE gets new text) it keeps one message and wakes each matching phone with an empty push; the
// phone's sw.js then reads GET /push/last?e=<its id> and shows it. Empty pushes need no payload encryption.
// The VAPID key pair is made by the worker on first use and kept in the kv table (no secret to set up, never in the repo).
// At most 40 phones per run (the free plan allows 50 outgoing requests); the rest follow 10 minutes later.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|[\w.-]+\.push\.services\.mozilla\.com|[\w.-]+\.notify\.windows\.com|web\.push\.apple\.com|[\w.-]+\.push\.apple\.com)$/;
const SITE = 'https://jung86.github.io/panotrio/';
const b64e = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let pushReady = false, vapid = null;
async function pushTable(env) {
  if (pushReady) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS push (id TEXT PRIMARY KEY, ep TEXT, hw TEXT DEFAULT '', stick TEXT DEFAULT '', plat TEXT DEFAULT '', made INTEGER, last INTEGER, seen INTEGER DEFAULT 0, fails INTEGER DEFAULT 0)").run();
  for (const c of ["rid TEXT DEFAULT ''", "rmsg TEXT DEFAULT ''"]) { try { await env.DB.prepare('ALTER TABLE push ADD COLUMN ' + c).run(); } catch (e) {} }   // reply alerts
  pushReady = true;
}
const epId = async ep => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ep))).slice(0, 24);
async function vapidKey(env) {                       // { priv: CryptoKey, pub: b64url of the 65-byte public point }
  if (vapid) return vapid;
  let jwk = await kvGet(env, 'vapid');
  if (!jwk) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const j = await crypto.subtle.exportKey('jwk', kp.privateKey);
    await env.DB.prepare('INSERT OR IGNORE INTO kv (k, v) VALUES (?1, ?2)').bind('vapid', JSON.stringify({ kty: 'EC', crv: 'P-256', d: j.d, x: j.x, y: j.y })).run();
    jwk = await kvGet(env, 'vapid');                 // whoever wrote first wins
  }
  const j = JSON.parse(jwk);
  const priv = await crypto.subtle.importKey('jwk', j, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const pub = b64e(new Uint8Array([4, ...b64u(j.x), ...b64u(j.y)]));
  return (vapid = { priv, pub, jwt: {} });
}
async function vapidAuth(env, ep) {                  // "vapid t=<JWT>, k=<public key>", one JWT per push service, renewed after 11 h
  const v = await vapidKey(env), aud = new URL(ep).origin, now = Math.floor(Date.now() / 1000);
  const c = v.jwt[aud];
  if (c && c.exp - now > 3600) return c.h;
  const exp = now + 12 * 3600, enc = o => b64e(new TextEncoder().encode(JSON.stringify(o)));
  const data = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp, sub: SITE });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.priv, new TextEncoder().encode(data));
  const h = 'vapid t=' + data + '.' + b64e(sig) + ', k=' + v.pub;
  v.jwt[aud] = { exp, h };
  return h;
}
async function pushSub(req, env) {
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'json' }, 400); }
  const ep = String((b.sub && b.sub.endpoint) || b.endpoint || '');
  let u; try { u = new URL(ep); } catch (e) { return json({ error: 'ep' }, 400); }
  if (u.protocol !== 'https:' || !PUSH_HOSTS.test(u.hostname) || ep.length > 800) return json({ error: 'ep' }, 400);
  await pushTable(env);
  const id = await epId(ep), now = Date.now();
  if (b.off) { await env.DB.prepare('DELETE FROM push WHERE id = ?1').bind(id).run(); return json({ ok: true }); }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM push').first();
  if (n && n.n > 5000) return json({ error: 'full' }, 429);
  await env.DB.prepare(`INSERT INTO push (id, ep, hw, stick, plat, made, last, seen, rid) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6, ?7)
    ON CONFLICT(id) DO UPDATE SET hw = CASE WHEN ?3 = '' THEN hw ELSE ?3 END, stick = CASE WHEN ?4 = '' THEN stick ELSE ?4 END, plat = ?5, last = ?6, fails = 0, rid = CASE WHEN ?7 = '' THEN rid ELSE ?7 END`)
    .bind(id, ep, b.hw === 'P2' ? 'P2' : b.hw === 'C3' ? 'C3' : b.hw ? 'S3' : '', /^[0-9A-Fa-f]{4,16}$/.test(b.id || '') ? b.id.toUpperCase() : '', clip(b.plat, 10), now, ridOf(b.rid)).run();
  return json({ ok: true, id });
}
async function pushMsgs(env) {                       // the kept messages: { app, s3, p2 } each { t, title, body } or null
  const o = {};
  for (const k of ['app', 's3', 'p2', 'c3']) { try { o[k] = JSON.parse(await kvGet(env, 'push_m_' + k) || 'null'); } catch (e) { o[k] = null; } }
  return o;
}
async function pushLast(url, env) {                  // what this phone should show now
  await pushTable(env);
  const id = String(url.searchParams.get('e') || '').replace(/[^0-9a-f]/g, '').slice(0, 24);
  const row = id ? await env.DB.prepare('SELECT hw, rmsg FROM push WHERE id = ?1').bind(id).first() : null;
  if (row && row.rmsg) {                             // a reply to this phone's report comes first, once
    await env.DB.prepare("UPDATE push SET rmsg = '' WHERE id = ?1").bind(id).run();
    try { const x = JSON.parse(row.rmsg); if (x && x.t > Date.now() - 4 * 864e5) return json({ title: x.title, body: x.body, tag: x.tag, url: SITE + 'app.html' }); } catch (e) {}
  }
  const m = await pushMsgs(env), hw = row ? row.hw : '', old = Date.now() - 4 * 864e5;
  const fit = [m.app, hw === 'P2' ? m.p2 : hw === 'C3' ? m.c3 : m.s3, hw === '' ? m.p2 : null, hw === '' ? m.c3 : null].filter(x => x && x.t > old).sort((a, b) => b.t - a.t);
  const x = fit[0] || { title: '파노체크', body: '새 소식이 있어요. 앱을 열어 확인해 주세요.', tag: 'pc-news' };
  return json({ title: x.title, body: x.body, tag: x.tag || 'pc-update', url: SITE + 'app.html' });
}
async function pushCheck(env) {                      // cron: look for new versions, then wake the phones that have not heard yet
  await pushTable(env);
  const now = Date.now(), get = async u => { try { const r = await fetch(SITE + u + '?t=' + now, { cf: { cacheTtl: 0 } }); return r.ok ? await r.text() : ''; } catch (e) { return ''; } };
  const [s3, p2, c3, app] = await Promise.all([get('fw/latest.json'), get('fw/latest-plus2.json'), get('fw/latest-cores3.json'), get('app.html')]);
  const fw = async (k, txt, model) => {
    let j; try { j = JSON.parse(txt); } catch (e) { return; }
    if (!j || !j.ver) return;
    const was = await kvGet(env, 'push_v_' + k);
    if (was === j.ver) return;
    await kvSet(env, 'push_v_' + k, j.ver);
    const num = v => { const m = /^(\d+)\.(\d+)/.exec(v || ''); return m ? +m[1] * 1000 + +m[2] : 0; };
    if (!was || num(j.ver) <= num(was)) return;      // first look, or a step back: remember only
    const must = j.min && num(j.min) >= num(j.ver);
    await kvSet(env, 'push_m_' + k, JSON.stringify({ t: now, tag: 'pc-fw-' + k, title: '파노체크 스틱 펌웨어 ' + j.ver + (must ? ' (필수 업데이트)' : ''),
      body: (model ? model + ' · ' : '') + '앱을 열고 스틱을 연결하면 블루투스로 업데이트할 수 있어요.' + (j.note ? '\n' + String(j.note).slice(0, 120) : '') }));
  };
  await fw('s3', s3, '');
  await fw('p2', p2, 'M5StickC Plus2');
  await fw('c3', c3, 'M5Stack CoreS3');
  const nm = /const APP_NOTE = '([^']*)'/.exec(app), bm = /const APP_BUILD = '([^']+)'/.exec(app);
  if (nm && bm) {
    const note = nm[1].trim(), was = await kvGet(env, 'push_note');
    if (note !== was) {                              // APP_NOTE got new text: tell everyone (not on the very first look)
      const known = await kvGet(env, 'push_v_app');
      await kvSet(env, 'push_note', note);
      if (note && known) await kvSet(env, 'push_m_app', JSON.stringify({ t: now, tag: 'pc-app', title: '파노체크 앱 새 버전', body: note.slice(0, 160) }));
    }
    await kvSet(env, 'push_v_app', bm[1]);
  }
  const m = await pushMsgs(env), old = now - 4 * 864e5, t = x => (x && x.t > old ? x.t : 0);
  const ta = t(m.app), ts = t(m.s3), tp = t(m.p2), tc = t(m.c3);
  if (!ta && !ts && !tp && !tc) return 0;
  const rows = (await env.DB.prepare("SELECT id, ep FROM push WHERE seen < ?1 OR (hw NOT IN ('P2', 'C3') AND seen < ?2) OR (hw IN ('P2', '') AND seen < ?3) OR (hw IN ('C3', '') AND seen < ?4) ORDER BY last DESC LIMIT 40")
    .bind(ta, ts, tp, tc).all()).results || [];
  let sent = 0;
  await Promise.all(rows.map(async r => {
    let st = 0;
    try {
      const res = await fetch(r.ep, { method: 'POST', headers: { Authorization: await vapidAuth(env, r.ep), TTL: '172800', Urgency: 'normal', 'Content-Length': '0' } });
      st = res.status;
    } catch (e) { st = 0; }
    if (st >= 200 && st < 300) { sent++; await env.DB.prepare('UPDATE push SET seen = ?2, fails = 0 WHERE id = ?1').bind(r.id, now).run(); }
    else if (st === 404 || st === 410 || st === 403) await env.DB.prepare('DELETE FROM push WHERE id = ?1').bind(r.id).run();   // gone, or made with another key
    else await env.DB.prepare('UPDATE push SET fails = fails + 1, seen = CASE WHEN fails >= 5 THEN ?2 ELSE seen END WHERE id = ?1').bind(r.id, now).run();
  }));
  return sent;
}
async function pushState(env) {
  await pushTable(env);
  const n = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(hw = 'P2') AS p2, SUM(plat = 'Android') AS android FROM push").first();
  return { n: (n && n.n) || 0, p2: (n && n.p2) || 0, android: (n && n.android) || 0, msgs: await pushMsgs(env) };
}

// ---- 모터 랭킹 (앱 30e): people who agreed in the app post their best pano per motor; anyone can read the list.
//   POST /rk {rid, sid, nick, mname, mtype, hz, v, sc, t}  (one row per phone · motor name · type · 0.5 V step, best pano kept)
//   GET  /rk?m=<type>&v=<'' = 3 V 환산 | '3.0'>&rid=<this phone, marks its own rows>   top 100
//   POST /rk/join {rid, nick} (nickname registered once per phone; only the maker changes it: POST /api/rk/nick {n, nick}) · POST /rk/off {rid} (deletes all rows of that phone) · POST /api/rk/del {n} (maker: removes that motor)
// Public: nickname, motor name, type, pano, voltage, score, date. Never the stick ID or rid (rid is only compared).
// Only sticks this server has seen in use (and not blocked) can post; pano must be near the type's normal range.
const RK_TYPES = { kit: [340, 380], rev: [400, 420], torque: [400, 420], atomic: [380, 400], light: [410, 440],   // normal pano Hz at 3 V (user 2026-11-30)
  hyper: [470, 490], mach: [550, 600], sprint: [600, 650], power: [520, 570], ultra: [650, 700] };
const rkTxt = (v, n) => String(v == null ? '' : v).replace(/[<>&"'`\\\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
let rkReady = false;
async function rkTable(env) {
  if (rkReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS rk (n INTEGER PRIMARY KEY AUTOINCREMENT, rid TEXT, sid TEXT, nick TEXT, mname TEXT, mtype TEXT,
    vb TEXT, hz REAL, v REAL, hz3 REAL, sc INTEGER, t INTEGER, UNIQUE (rid, mname, mtype, vb))`).run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS rknick (rid TEXT PRIMARY KEY, nick TEXT, lk TEXT UNIQUE, t INTEGER)').run();   // 닉네임: registered once per phone, only the maker changes it
  rkReady = true;
}
const rkKey = n => n.toLowerCase().replace(/\s+/g, '');
async function rkNickOf(env, rid, want) {             // the phone's registered nickname; registers `want` the first time ('' = taken)
  const x = await env.DB.prepare('SELECT nick FROM rknick WHERE rid = ?1').bind(rid).first();
  if (x) return x.nick;
  if (!want) return '';
  try { await env.DB.prepare('INSERT INTO rknick (rid, nick, lk, t) VALUES (?1, ?2, ?3, ?4)').bind(rid, want, rkKey(want), Date.now()).run(); } catch (e) { return ''; }
  return want;
}
async function rkJoin(req, env) {                      // POST /rk/join {rid, nick} -> {nick} (the registered one; a later different nick is ignored)
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad' }, 400); }
  const rid = String(b.rid || ''), want = rkTxt(b.nick, 12); if (!/^[0-9a-f]{32}$/.test(rid)) return json({ error: 'bad' }, 400);
  await rkTable(env);
  const nick = await rkNickOf(env, rid, want);
  if (!nick) return json({ error: want ? 'taken' : 'bad' }, want ? 409 : 400);
  return json({ nick });
}
async function rkMe(url, env) {                        // GET /rk/me?rid= -> {nick} or {nick:''}
  const rid = url.searchParams.get('rid') || ''; if (!/^[0-9a-f]{32}$/.test(rid)) return json({ error: 'bad' }, 400);
  await rkTable(env);
  const x = await env.DB.prepare('SELECT nick FROM rknick WHERE rid = ?1').bind(rid).first();
  return json({ nick: x ? x.nick : '' });
}
async function rkSetNick(env, b) {                     // maker: POST /api/rk/nick {n, nick} renames the phone that posted row n
  await rkTable(env);
  const x = await env.DB.prepare('SELECT rid FROM rk WHERE n = ?1').bind(+b.n || 0).first(), nick = rkTxt(b.nick, 12);
  if (!x || !nick) return json({ error: 'bad' }, 400);
  const o = await env.DB.prepare('SELECT rid FROM rknick WHERE lk = ?1').bind(rkKey(nick)).first();
  if (o && o.rid !== x.rid) return json({ error: 'taken' }, 409);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO rknick (rid, nick, lk, t) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(rid) DO UPDATE SET nick = ?2, lk = ?3, t = ?4').bind(x.rid, nick, rkKey(nick), Date.now()),
    env.DB.prepare('UPDATE rk SET nick = ?2 WHERE rid = ?1').bind(x.rid, nick),
  ]);
  return json({ ok: true, nick });
}
const RK_VMAX = 3.05;                                   // ranking: records up to 3 V (DPS reading may show 3.02)
async function rkPost(req, env) {
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad' }, 400); }
  const rid = String(b.rid || ''), sid = String(b.sid || '').toUpperCase(), mtype = String(b.mtype || ''), hz = +b.hz, v = +b.v;
  const nick = rkTxt(b.nick, 12), mname = rkTxt(b.mname, 20), sc = Number.isFinite(+b.sc) && +b.sc >= 0 && +b.sc <= 100 ? Math.round(+b.sc) : null;
  const ty = RK_TYPES[mtype];
  if (!/^[0-9a-f]{32}$/.test(rid) || !/^[0-9A-F]{8,16}$/.test(sid) || !ty || !nick || !(v >= 0.5) || !(hz > 20 && hz < 1200)) return json({ error: 'bad' }, 400);
  if (v > RK_VMAX) return json({ error: 'volt' }, 400);   // ranking: up to 3 V only (user 2026-12-05)
  const hz3 = hz * 3 / v, lo = ty[0] * 0.5, hi = ty[1] * 1.6;
  if (hz3 < lo || hz3 > hi) return json({ error: 'range' }, 400);
  await devCols(env); await rvkTable(env); await rkTable(env);
  const st = await env.DB.prepare('SELECT act, (SELECT COUNT(*) FROM rvk WHERE rvk.id = sticks.id) AS rv FROM sticks WHERE id = ?1').bind(sid).first();
  if (!st || st.act === 0 || st.rv) return json({ error: 'stick' }, 403);
  const nk = await rkNickOf(env, rid, nick); if (!nk) return json({ error: 'taken' }, 409);
  const vb = (Math.round(v * 2) / 2).toFixed(1), now = Date.now(), t = +b.t > now - 400 * 864e5 && +b.t <= now ? +b.t : now;
  const many = await env.DB.prepare('SELECT COUNT(*) AS c FROM rk WHERE rid = ?1').bind(rid).first();
  if (many && many.c >= 60) {
    const has = await env.DB.prepare('SELECT 1 FROM rk WHERE rid = ?1 AND mname = ?2 AND mtype = ?3 AND vb = ?4').bind(rid, mname, mtype, vb).first();
    if (!has) return json({ error: 'many' }, 429);
  }
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO rk (rid, sid, nick, mname, mtype, vb, hz, v, hz3, sc, t) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
      ON CONFLICT(rid, mname, mtype, vb) DO UPDATE SET sid = ?2, nick = ?3, hz = ?7, v = ?8, hz3 = ?9, sc = ?10, t = ?11 WHERE ?7 > rk.hz`)
      .bind(rid, sid, nk, mname, mtype, vb, +hz.toFixed(2), +v.toFixed(2), +hz3.toFixed(2), sc, t),
    env.DB.prepare('UPDATE rk SET nick = ?2 WHERE rid = ?1').bind(rid, nk),
  ]);
  return json({ ok: true });
}
async function rkList(url, env) {
  const m = url.searchParams.get('m') || '', vq = url.searchParams.get('v') || '', rid = url.searchParams.get('rid') || '';
  if (!RK_TYPES[m] || (vq && !/^\d\.\d$/.test(vq))) return json({ error: 'bad' }, 400);
  await rkTable(env);
  const r = vq
    ? await env.DB.prepare('SELECT n, rid, nick, mname, hz, v, hz3, sc, t FROM rk WHERE mtype = ?1 AND vb = ?2 AND v <= ?3 ORDER BY hz DESC LIMIT 100').bind(m, vq, RK_VMAX).all()
    : await env.DB.prepare('SELECT n, rid, nick, mname, hz, v, MAX(hz3) AS hz3, sc, t FROM rk WHERE mtype = ?1 AND v <= ?2 GROUP BY rid, mname ORDER BY hz3 DESC LIMIT 100').bind(m, RK_VMAX).all();
  const vs = await env.DB.prepare('SELECT vb, COUNT(*) AS c FROM rk WHERE mtype = ?1 AND v <= ?2 GROUP BY vb ORDER BY vb').bind(m, RK_VMAX).all();
  const rows = (r.results || []).map(x => ({ n: x.n, nick: x.nick, mname: x.mname, hz: x.hz, v: x.v, hz3: x.hz3, sc: x.sc, t: x.t, me: !!rid && x.rid === rid ? 1 : 0 }));
  return json({ rows, vs: (vs.results || []).map(x => [x.vb, x.c]) }, 200, { 'Cache-Control': 'no-store' });
}
async function rkMine(req, env, off) {
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad' }, 400); }
  const rid = String(b.rid || ''); if (!/^[0-9a-f]{32}$/.test(rid)) return json({ error: 'bad' }, 400);
  await rkTable(env);
  if (!off) return json({ error: 'owner' }, 403);       // nickname: only the maker changes it (/api/rk/nick)
  await env.DB.prepare('DELETE FROM rk WHERE rid = ?1').bind(rid).run();   // the registered nickname stays
  return json({ ok: true });
}
async function rkAll(env) {                              // maker only: every ranking row with stick ID and the app's name for it (연구용 복사·CSV)
  await rkTable(env); await peopleTable(env);
  const r = await env.DB.prepare(`SELECT rk.n, rk.sid, rk.nick, rk.mname, rk.mtype, rk.vb, rk.hz, rk.v, rk.hz3, rk.sc, rk.t, people.name AS pname,
    (SELECT COUNT(DISTINCT r2.rid) FROM rk r2 WHERE r2.sid = rk.sid) AS phones
    FROM rk LEFT JOIN people ON people.id = rk.sid ORDER BY rk.mtype, rk.hz3 DESC LIMIT 5000`).all();
  return json({ rows: r.results || [], now: Date.now() }, 200, { 'Cache-Control': 'no-store' });
}
async function rkDel(env, b) {                            // maker: take one motor (all its voltage rows) off the list
  await rkTable(env);
  const x = await env.DB.prepare('SELECT rid, mname, mtype FROM rk WHERE n = ?1').bind(+b.n || 0).first();
  if (x) await env.DB.prepare('DELETE FROM rk WHERE rid = ?1 AND mname = ?2 AND mtype = ?3').bind(x.rid, x.mname, x.mtype).run();
  return json({ ok: !!x });
}

// ---- 측정 기록 클라우드 백업 (앱 2026-12-02a). 폰을 바꿔도 기록이 남게.
// 앱이 「백업 코드」(무작위 16자)를 만들고, 그 코드에서 id(sha256)와 암호 키를 만듦. 서버엔 id와 암호화된 덩어리만 옴(내용은 못 읽음).
//   POST /bk {id, sid, data, n, base} : 저장. base = 앱이 마지막으로 안 저장 시각. 서버 것이 더 새로우면 409 {t} → 앱이 받아 합친 뒤 다시 보냄.
//   GET  /bk?id= : {data, n, t}   POST /bk/del {id} : 지움
//   sid는 사용 기록이 있고 차단·미활성이 아닌 스틱만(아무나 저장소를 채우지 못하게). 한 줄 최대 1.5 MB, 스틱 하나에 백업 5개까지.
let bkReady = false;
async function bkTable(env) {
  if (bkReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS bk (id TEXT PRIMARY KEY, sid TEXT, data TEXT, n INTEGER, sz INTEGER, made INTEGER, t INTEGER, got INTEGER DEFAULT 0)').run();
  bkReady = true;
}
const BK_MAX = 1500000;
async function bkPost(req, env) {
  const txt = await req.text(); if (txt.length > BK_MAX + 2000) return json({ error: 'big' }, 413);
  let b; try { b = JSON.parse(txt); } catch (e) { return json({ error: 'bad' }, 400); }
  const id = String(b.id || ''), sid = String(b.sid || '').toUpperCase(), data = String(b.data || ''), n = Math.max(0, Math.min(99999, +b.n || 0)), base = +b.base || 0;
  if (!/^[0-9a-f]{64}$/.test(id) || !/^[0-9A-F]{8,16}$/.test(sid) || !/^[A-Za-z0-9+/=]{20,}$/.test(data)) return json({ error: 'bad' }, 400);
  if (data.length > BK_MAX) return json({ error: 'big' }, 413);
  await devCols(env); await rvkTable(env); await bkTable(env);
  const st = await env.DB.prepare('SELECT act, (SELECT COUNT(*) FROM rvk WHERE rvk.id = sticks.id) AS rv FROM sticks WHERE id = ?1').bind(sid).first();
  if (!st || st.act === 0 || st.rv) return json({ error: 'stick' }, 403);
  const old = await env.DB.prepare('SELECT t FROM bk WHERE id = ?1').bind(id).first(), now = Date.now();
  if (old && old.t !== base) return json({ error: 'newer', t: old.t }, 409);
  if (!old) {
    const c = await env.DB.prepare('SELECT COUNT(*) AS c FROM bk WHERE sid = ?1').bind(sid).first();
    if (c && c.c >= 5) return json({ error: 'many' }, 429);
  }
  await env.DB.prepare(`INSERT INTO bk (id, sid, data, n, sz, made, t) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
    ON CONFLICT(id) DO UPDATE SET sid = ?2, data = ?3, n = ?4, sz = ?5, t = ?6`).bind(id, sid, data, n, data.length, now).run();
  return json({ ok: true, t: now });
}
async function bkGet(url, env) {
  const id = url.searchParams.get('id') || ''; if (!/^[0-9a-f]{64}$/.test(id)) return json({ error: 'bad' }, 400);
  await bkTable(env);
  const x = await env.DB.prepare('SELECT data, n, t FROM bk WHERE id = ?1').bind(id).first();
  if (!x) return json({ error: 'none' }, 404);
  await env.DB.prepare('UPDATE bk SET got = ?2 WHERE id = ?1').bind(id, Date.now()).run();
  return json({ data: x.data, n: x.n, t: x.t });
}
async function bkDel(req, env) {
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad' }, 400); }
  const id = String(b.id || ''); if (!/^[0-9a-f]{64}$/.test(id)) return json({ error: 'bad' }, 400);
  await bkTable(env); await env.DB.prepare('DELETE FROM bk WHERE id = ?1').bind(id).run();
  return json({ ok: true });
}
async function bkState(env) {                         // 관리 화면: 백업 수·크기만 (내용은 암호화돼 있어 못 읽음)
  await bkTable(env);
  return await env.DB.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(sz), 0) AS sz, COALESCE(SUM(n), 0) AS n FROM bk').first();
}

// ---- 원격 길들이기 (CoreS3 3.18): the CoreS3 posts its status and picks up commands; the phone reads / sends with its key.
// The CoreS3 proves itself with its own secret ds (first one seen for the ID is kept, as a hash: dh). The phone key k is
// made by the app and given to the CoreS3 over Bluetooth; the CoreS3 sends only kh = sha256('PanoCheck|rc|' + k).
let rcReady = false;
async function rcTable(env) {
  if (rcReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS rc (id TEXT PRIMARY KEY, dh TEXT, kh TEXT, st TEXT, st_t INTEGER DEFAULT 0, cmd TEXT, cmd_n INTEGER DEFAULT 0, ack_n INTEGER DEFAULT 0, cmd_t INTEGER DEFAULT 0, watch_t INTEGER DEFAULT 0, made INTEGER)').run();
  rcReady = true;
}
const sha256hex = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
const rcTxt = (t, status = 200) => new Response(t, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
async function rcDev(req, env) {                       // from the CoreS3
  const raw = await req.text(); if (raw.length > 6000) return rcTxt('E big', 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return rcTxt('E bad', 400); }
  const id = String(b.id || '').toUpperCase(), ds = String(b.ds || ''), kh = b.kh === undefined ? null : String(b.kh), ack = Math.max(0, Math.min(1e9, +b.ack || 0));
  if (!/^[0-9A-F]{8}$/.test(id) || !/^[0-9a-f]{32}$/.test(ds) || (kh !== null && !/^[0-9a-f]{64}$/.test(kh))) return rcTxt('E bad', 400);
  const st = JSON.stringify(b.st || {}); if (st.length > 4000) return rcTxt('E big', 413);
  await rcTable(env);
  const dh = await sha256hex('PanoCheck|rcd|' + ds), now = Date.now();
  let r = await env.DB.prepare('SELECT * FROM rc WHERE id = ?1').bind(id).first();
  if (!r) {
    await devCols(env); await rvkTable(env);
    const sk = await env.DB.prepare('SELECT act, (SELECT COUNT(*) FROM rvk WHERE rvk.id = sticks.id) AS rv FROM sticks WHERE id = ?1').bind(id).first();
    if (!sk || sk.act === 0 || sk.rv) return rcTxt('E stick', 403);
    await env.DB.prepare('INSERT INTO rc (id, dh, kh, made) VALUES (?1, ?2, ?3, ?4)').bind(id, dh, kh || '', now).run();
    r = { id, dh, kh: kh || '', cmd_n: 0, watch_t: 0, cmd: '' };
  } else if (r.dh !== dh) return rcTxt('E taken', 403);
  if (kh !== null && kh !== r.kh) { await env.DB.prepare('UPDATE rc SET kh = ?2, cmd = NULL WHERE id = ?1').bind(id, kh).run(); r.cmd = ''; }
  await env.DB.prepare('UPDATE rc SET st = ?2, st_t = ?3, ack_n = MAX(ack_n, ?4) WHERE id = ?1').bind(id, st, now, ack).run();
  const lines = [];
  if (kh !== null) lines.push('K 1');
  if (r.cmd && r.cmd_n > ack && now - (r.cmd_t || 0) < 10 * 60e3) lines.push('N ' + r.cmd_n, 'C ' + r.cmd);
  else if (r.cmd_n > ack) lines.push('N ' + r.cmd_n);   // too old: skip it (only the number)
  lines.push('F ' + (now - (r.watch_t || 0) < 45e3 ? 3 : 20));
  return rcTxt(lines.join('\n') + '\n');
}
async function rcAuth(env, b) {
  const id = String(b.id || '').toUpperCase(), k = String(b.k || '');
  if (!/^[0-9A-F]{8}$/.test(id) || !/^[0-9a-f]{32}$/.test(k)) return null;
  await rcTable(env);
  const r = await env.DB.prepare('SELECT * FROM rc WHERE id = ?1').bind(id).first();
  if (!r || !r.kh || r.kh !== await sha256hex('PanoCheck|rc|' + k)) return null;
  return r;
}
async function rcGet(req, env) {                       // from the phone: status
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad' }, 400); }
  const r = await rcAuth(env, b); if (!r) return json({ error: 'key' }, 403);
  const now = Date.now();
  await env.DB.prepare('UPDATE rc SET watch_t = ?2 WHERE id = ?1').bind(r.id, now).run();
  let st = null; try { st = JSON.parse(r.st || 'null'); } catch (e) {}
  return json({ st, t: r.st_t || 0, now, n: r.cmd_n || 0, ack: r.ack_n || 0, cmd: r.cmd || '' });
}
async function rcCmd(req, env) {                       // from the phone: "S <program>" start, "X" stop, P / D / M (3.25)
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: 'bad' }, 400); }
  const r = await rcAuth(env, b); if (!r) return json({ error: 'key' }, 403);
  const c = String(b.c || '');
  // 3.25: also P 0 / P 1 <V> <A> (output), D 0|1 (direction), M 0|1|2 (measuring mode)
  if (!(c === 'X' || /^S [0-9a-z=.,;|]{1,400}$/.test(c) || /^P (0|1 \d{1,2}(\.\d{1,3})? \d(\.\d{1,3})?)$/.test(c) || /^D [01]$/.test(c) || /^M [0-2]$/.test(c))) return json({ error: 'bad' }, 400);
  const now = Date.now();
  await env.DB.prepare('UPDATE rc SET cmd = ?2, cmd_n = cmd_n + 1, cmd_t = ?3, watch_t = ?3 WHERE id = ?1').bind(r.id, c, now).run();
  return json({ ok: true, n: (r.cmd_n || 0) + 1 });
}
async function rcList(env) {                           // 관리 화면: registered CoreS3s (no keys)
  await rcTable(env);
  const r = await env.DB.prepare('SELECT id, st_t, made, watch_t, cmd_n, ack_n, kh != \'\' AS paired FROM rc ORDER BY st_t DESC').all();
  return json({ rc: r.results || [] });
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

async function route(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname;
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors(req), 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400' } });
      if (p === '/p' && req.method === 'POST') return await ping(req, env);
      if (p === '/e' && req.method === 'POST') return await errReport(req, env, ctx);
      if (p === '/rvk' && req.method === 'GET') return await rvkText(env);
      if (p === '/push/key' && req.method === 'GET') return json({ key: (await vapidKey(env)).pub }, 200, { 'Cache-Control': 'max-age=3600' });
      if (p === '/push/sub' && req.method === 'POST') return await pushSub(req, env);
      if (p === '/push/last' && req.method === 'GET') return await pushLast(url, env);
      if (p === '/r' && req.method === 'GET') return await replyList(req, url, env);
      if (p === '/r/seen' && req.method === 'POST') return await replySeen(req, env);
      if (p === '/rk' && req.method === 'GET') return await rkList(url, env);
      if (p === '/rk' && req.method === 'POST') return await rkPost(req, env);
      if (p === '/rk/nick' && req.method === 'POST') return await rkMine(req, env, false);
      if (p === '/rk/join' && req.method === 'POST') return await rkJoin(req, env);
      if (p === '/rk/me' && req.method === 'GET') return await rkMe(url, env);
      if (p === '/rk/off' && req.method === 'POST') return await rkMine(req, env, true);
      if (p === '/bk' && req.method === 'GET') return await bkGet(url, env);
      if (p === '/bk' && req.method === 'POST') return await bkPost(req, env);
      if (p === '/bk/del' && req.method === 'POST') return await bkDel(req, env);
      if (p === '/rc/dev' && req.method === 'POST') return await rcDev(req, env);
      if (p === '/rc/get' && req.method === 'POST') return await rcGet(req, env);
      if (p === '/rc/cmd' && req.method === 'POST') return await rcCmd(req, env);
      if (p === '/kk/join' && req.method === 'POST') return await kkJoin(req, env);
      if (p === '/kk/score' && req.method === 'POST') return await kkScore(req, env);
      if (p === '/kk/rank' && req.method === 'GET') return await kkRank(url, env);
      if (p === '/kk/me' && req.method === 'POST') return await kkMe(req, env);
      if (p === '/admin' || p === '/') return new Response(ADMIN_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' } });
      if (p.startsWith('/api/')) {
        const me = await who(req, env);
        if (!me) return json({ error: 'auth' }, 401);
        if (p === '/api/sticks' && req.method === 'GET') return await sticks(env, me);
        if (p === '/api/errors' && req.method === 'GET') return await errList(env, me);
        if (p === '/api/tg' && req.method === 'GET') return json(await tgState(env, me));
        if (me.role === 'view') {                    // view-only admin: reading, plus its own Telegram alerts
          if (p === '/api/tg/link' && req.method === 'POST') return await tgLinkView(env, me.a);
          if (p === '/api/tg/test' && req.method === 'POST') return json({ ok: !!me.a.tg_chat && await tgSend(env, '[파노체크] 시험 알림이에요. 잘 왔으면 준비 끝!', me.a.tg_chat) });
          if (p === '/api/me/tg' && req.method === 'POST') { const b = await req.json(); await env.DB.prepare('UPDATE admins SET tg = ?2 WHERE kid = ?1').bind(me.a.kid, b.on ? 1 : 0).run(); return json({ ok: true }); }
          return json({ error: 'owner' }, 403);
        }
        if (p === '/api/admins' && req.method === 'GET') { await adminsTable(env); const r = await env.DB.prepare("SELECT kid, name, asked, made, last, tg, tg_chat != '' AS chat FROM admins ORDER BY made").all(); return json({ admins: r.results || [] }); }
        if (p === '/api/admins/add' && req.method === 'POST') { const b = await req.json(); return await addAdmin(env, b.code, b.name); }
        if (p === '/api/admins/name' && req.method === 'POST') { const b = await req.json(); await adminsTable(env); await env.DB.prepare('UPDATE admins SET name = ?2 WHERE kid = ?1').bind(String(b.kid || ''), String(b.name || '').replace(/[<>]/g, '').trim().slice(0, 30)).run(); return json({ ok: true }); }
        if (p === '/api/admins/del' && req.method === 'POST') { await adminsTable(env); await env.DB.prepare('DELETE FROM admins WHERE kid = ?1').bind(String((await req.json()).kid || '')).run(); return json({ ok: true }); }
        if (p === '/api/admins/tg' && req.method === 'POST') { const b = await req.json(); await adminsTable(env); await env.DB.prepare('UPDATE admins SET tg = ?2 WHERE kid = ?1').bind(String(b.kid || ''), b.on ? 1 : 0).run(); return json({ ok: true }); }
        if (p === '/api/people' && req.method === 'POST') return await setPeople(req, env);
        if (p === '/api/rk/nick' && req.method === 'POST') return await rkSetNick(env, await req.json());
        if (p === '/api/rk/all' && req.method === 'GET') return await rkAll(env);
        if (p === '/api/rk/del' && req.method === 'POST') return await rkDel(env, await req.json());
        if (p === '/api/kk/del' && req.method === 'POST') return await kkDel(env, await req.json());
        if (p === '/api/rvk' && req.method === 'POST') return await rvkAdd(env, await req.json());
        if (p === '/api/push' && req.method === 'GET') return json(await pushState(env));
        if (p === '/api/bk' && req.method === 'GET') return json(await bkState(env));
        if (p === '/api/rc' && req.method === 'GET') return await rcList(env);
        if (p === '/api/rc/del' && req.method === 'POST') { const b = await req.json(); await rcTable(env); await env.DB.prepare('DELETE FROM rc WHERE id = ?1').bind(String(b.id || '').toUpperCase()).run(); return json({ ok: true }); }
        if (p === '/api/push/check' && req.method === 'POST') return json({ sent: await pushCheck(env) });
        if (p === '/api/tg/link' && req.method === 'POST') return await tgLink(env);
        if (p === '/api/tg/test' && req.method === 'POST') return json({ ok: await tgSend(env, '[파노체크] 시험 알림이에요. 잘 왔으면 준비 끝!') });
        if (p === '/api/errors/done' && req.method === 'POST') { const b = await req.json(); await errorsTable(env); await env.DB.prepare('UPDATE errors SET done = ?2 WHERE n = ?1').bind(+b.id || 0, b.done ? 1 : 0).run(); return json({ ok: true }); }
        if (p === '/api/errors/reply' && req.method === 'POST') return await errReply(env, ctx, await req.json());
        if (p === '/api/errors/delete' && req.method === 'POST') { const b = await req.json(); await errorsTable(env); await env.DB.prepare('DELETE FROM errors WHERE n = ?1').bind(+b.id || 0).run(); return json({ ok: true }); }
        if (p === '/api/note' && req.method === 'POST') {
          const b = await req.json();
          const note = String(b.note || '').replace(/[<>]/g, '').slice(0, 60);
          await env.DB.prepare('UPDATE sticks SET note = ?2 WHERE id = ?1').bind(clip(b.id, 16), note).run();
          return json({ ok: true });
        }
        if (p === '/api/delete' && req.method === 'POST') {
          const b = await req.json(), id = clip(b.id, 16);
          await env.DB.batch([env.DB.prepare('DELETE FROM sticks WHERE id = ?1').bind(id), env.DB.prepare('DELETE FROM daily WHERE id = ?1').bind(id)]);
          return json({ ok: true });
        }
      }
      return new Response('Not found', { status: 404 });
    } catch (e) {
      return new Response('', { status: 500, headers: cors(req) });
    }
}
export default {
  async fetch(req, env, ctx) {                            // the app's admin screen (jung86.github.io) may read /api/ too, with the password
    const res = await route(req, env, ctx), h = cors(req);
    const pp = new URL(req.url).pathname;
    if (!h['Access-Control-Allow-Origin'] || !(pp.startsWith('/api/') || pp.startsWith('/push/') || pp === '/rvk' || pp === '/r' || pp === '/r/seen' || pp.startsWith('/rk') || pp.startsWith('/bk') || pp.startsWith('/rc/') || pp.startsWith('/kk/'))) return res;
    const r = new Response(res.body, res);
    for (const k in h) r.headers.set(k, h[k]);
    return r;
  },
  async scheduled(ev, env, ctx) { ctx.waitUntil(pushCheck(env).catch(() => {})); },   // every 10 minutes (wrangler.toml [triggers])
};

const ADMIN_HTML = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>파노체크 사용 현황</title>
<style>
:root{--bg:#0b0b0c;--card:#141415;--line:#2a2a2e;--fg:#f1f1f1;--mute:#8d8d93;--acc:#f76707;--bad:#ff6b6b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,-apple-system,"Malgun Gothic",sans-serif;word-break:keep-all}
main{max-width:1100px;margin:0 auto;padding:16px}h1{font-size:20px;margin:4px 0 12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:14px;margin-bottom:12px}
input,button{font:inherit;border-radius:4px;border:1px solid var(--line);background:#1b1b1d;color:var(--fg);padding:9px 11px}
button{cursor:pointer}button.pri{background:var(--acc);border-color:var(--acc);color:#fff;font-weight:700}
.sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}.sum b{display:block;font-size:24px}
.mute{color:var(--mute);font-size:13px}
.grp{border-bottom:1px solid var(--line);padding-top:10px}.ghd{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline}.grp .row{border-bottom:none;padding:8px 0 8px 14px;border-left:2px solid var(--line);margin-left:2px}.id.dev{font-family:inherit;font-size:12px;letter-spacing:0;color:var(--mute)}
.row{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr);gap:4px 10px;padding:11px 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}.nm{font-weight:700;font-size:16px}.id{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:var(--mute)}
.tag{display:inline-block;font-size:11px;border:1px solid var(--line);border-radius:3px;padding:0 5px;margin-left:6px;color:var(--mute);font-weight:400;vertical-align:2px}
.tag.no{border-color:var(--bad);color:var(--bad)}
.old{color:var(--acc)}.on{color:#69db7c}.none{color:var(--mute)}
.note{border:0;background:transparent;padding:2px 0;width:100%;color:var(--fg);border-bottom:1px dashed var(--line);border-radius:0;font-weight:700}
.del{padding:2px 8px;font-size:12px;margin-top:4px}
.err{padding:10px 0;border-bottom:1px solid var(--line)}.err:last-child{border-bottom:0}.err.done{opacity:.5}
.err .em{font-weight:700;margin:3px 0;word-break:break-all}.err pre{white-space:pre-wrap;word-break:break-all;font:12px/1.4 ui-monospace,Consolas,monospace;background:#0e0e10;border:1px solid var(--line);border-radius:4px;padding:8px;max-height:320px;overflow:auto;display:none}
.err .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.err .acts button{padding:4px 10px;font-size:13px}
#msg{margin-bottom:10px}
.err .rep{margin-top:6px;padding:8px 10px;border-left:3px solid var(--acc);background:#1b1b1d;border-radius:0 4px 4px 0;white-space:pre-wrap;word-break:break-all}
.err .rbox{display:none;margin-top:6px}.err .rbox textarea{width:100%;min-height:76px;font:inherit;border-radius:4px;border:1px solid var(--line);background:#0e0e10;color:var(--fg);padding:8px}
.rkt{width:100%;border-collapse:collapse;font-size:13px}.rkt th,.rkt td{padding:6px 6px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}.rkt th{color:var(--mute);font-weight:400;position:sticky;top:0;background:var(--card)}.rkt td.r{text-align:right;font-variant-numeric:tabular-nums}
#rkWrap{max-height:520px;overflow:auto;margin-top:8px}select{font:inherit;border-radius:4px;border:1px solid var(--line);background:#1b1b1d;color:var(--fg);padding:8px}
.view [data-ereply],.view .rbox,.view [data-edone],.view [data-edel],.view [data-del],.view .del,.view #tgBox,.view #rkCard{display:none!important}.view .note{pointer-events:none;border-color:transparent}
</style></head><body><main>
<h1>파노체크 사용 현황</h1>
<div class="card" id="login"><div style="margin-bottom:8px">관리자 비밀번호</div>
<form id="f" style="display:flex;gap:8px"><input id="tk" type="password" autocomplete="current-password" style="flex:1;min-width:0"><button class="pri">보기</button></form>
<div id="err" class="mute" style="margin-top:8px"></div></div>
<div id="view" style="display:none">
<div class="mute" id="msg"></div>
<div class="card sum" id="sum"></div>
<div class="card"><div style="display:flex;gap:8px;align-items:center;margin-bottom:4px;flex-wrap:wrap"><div style="flex:1;min-width:160px" class="mute" id="latest"></div><button id="re">새로 고침</button><button id="out">잠그기</button></div>
<div id="list"></div>
<div class="mute" style="margin-top:10px">이름은 앱의 「허락한 사람」 목록에서 옵니다(앱 관리자 화면의 [사용 현황 보기]로 열면 맞춰짐). 주황 글씨는 최신이 아닌 버전입니다. 목록에 없는 스틱은 이름 칸에 직접 메모할 수 있습니다. 목록에 없는 스틱의 사용을 막으려면 앱 「허락한 사람」 아래 「목록에 없는 스틱」에서 [삭제·차단]을 누르세요.</div></div>
<div class="card" id="errCard"><div style="display:flex;align-items:center;gap:8px;margin-bottom:4px"><b style="flex:1">오류 <span class="mute" id="errCount"></span></b><label class="mute"><input type="checkbox" id="errAll" style="vertical-align:-2px"> 해결한 것도 보기</label></div>
<div id="errList"></div>
<div class="mute" style="margin-top:8px">[복사]를 누르면 오류 내용이 통째로 복사됩니다. Claude에게 붙여 넣으면 고칠 수 있습니다. [답변]으로 답을 보내면 보낸 사람 앱에 뜨고(알림 켠 폰은 폰 알림도), 답을 보낸 보고는 해결로 표시됩니다.</div>
<div id="tgBox" style="margin-top:10px;padding-top:10px;border-top:1px solid #2a2a2e"><b>텔레그램 알림</b> <span class="mute" id="tgSt"></span><div class="acts" style="margin-top:6px"><button id="tgLink">텔레그램 연결</button><button id="tgTest">시험 알림</button></div><div class="mute" id="tgMsg"></div></div></div>
<div class="card" id="rkCard" style="display:none"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="flex:1;min-width:160px">모터 랭킹 기록 <span class="mute" id="rkCount"></span></b><select id="rkSel"><option value="">모든 종류</option></select><button id="rkCopy" class="pri">전체 복사</button><button id="rkCsv">CSV 받기</button></div>
<div id="rkWrap"></div><textarea id="rkTa" readonly style="display:none;width:100%;min-height:120px;margin-top:8px;font:12px ui-monospace,Consolas,monospace;background:#0e0e10;color:var(--fg);border:1px solid var(--line);border-radius:4px"></textarea>
<div class="mute" style="margin-top:8px">제작자만 볼 수 있습니다(보기 전용 관리자·일반 사용자는 못 봄). 랭킹에 참여한 폰이 올린 모터별 최고 기록(0.5 V마다 한 줄)입니다. 「사람」은 앱 「허락한 사람」 이름, 3 V 환산은 파노×3÷전압. [전체 복사]는 표 그대로 복사돼 엑셀·구글 시트에 붙여 넣을 수 있고, [CSV 받기]는 파일로 저장합니다. 종류를 고르면 그 종류만 복사·저장됩니다.</div></div>
</div></main>
<script>
const $=id=>document.getElementById(id);let tk='';try{tk=localStorage.getItem('pc-admin')||''}catch(e){}
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function ago(t,now){const m=Math.floor((now-t)/60000);if(m<1)return'방금';if(m<60)return m+'분 전';const h=Math.floor(m/60);if(h<24)return h+'시간 전';return Math.floor(h/24)+'일 전'}
function dt(t){const d=new Date(t);return (d.getMonth()+1)+'/'+d.getDate()+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')}
const fid=id=>id.slice(0,4)+'-'+id.slice(4);
async function api(p,body){const r=await fetch(p,{method:body?'POST':'GET',headers:Object.assign({Authorization:/^Sig2? /.test(tk)?tk:'Bearer '+tk},body?{'Content-Type':'application/json'}:{}),body:body?JSON.stringify(body):undefined});if(r.status===401)throw new Error('auth');if(!r.ok)throw new Error('서버 오류 '+r.status);return r.json()}
let pending=null;
function readHash(){try{const q=new URLSearchParams(location.hash.slice(1)),sg=q.get('s');if(sg&&/^\\d{13}\\.[A-Za-z0-9_-]+$/.test(sg))tk='Sig '+sg;const s2=q.get('v');if(s2&&/^[0-9a-f]{12}\\.\\d{13}\\.[A-Za-z0-9_-]+$/.test(s2))tk='Sig2 '+s2;const pv=q.get('p');const m=pv&&/^[A-Za-z0-9_-]+$/.test(pv)?[0,pv]:null;if(m){let b=m[1].replace(/-/g,'+').replace(/_/g,'/');while(b.length%4)b+='=';pending=JSON.parse(decodeURIComponent(escape(atob(b))))}}catch(e){pending=null}}
readHash();if(/^Sig2? /.test(tk))history.replaceState(null,'',location.pathname);addEventListener('hashchange',()=>{readHash();if(/^Sig2? /.test(tk))history.replaceState(null,'',location.pathname);if(tk)load()});
let latest={};
async function loadLatest(){for(const [k,u] of [['app','https://jung86.github.io/panotrio/app.html'],['s3','https://jung86.github.io/panotrio/fw/latest.json'],['p2','https://jung86.github.io/panotrio/fw/latest-plus2.json'],['c3','https://jung86.github.io/panotrio/fw/latest-cores3.json']]){try{const r=await fetch(u,{cache:'no-store'});if(!r.ok)continue;const t=await r.text();if(k==='app'){const m=/const APP_BUILD = '([^']+)'/.exec(t);if(m)latest.app=m[1]}else latest[k]=JSON.parse(t).ver}catch(e){}}}
async function load(){
  let d;
  try{
    if(pending){const r=await api('/api/people',{people:pending});pending=null;history.replaceState(null,'',location.pathname);$('msg').textContent='앱의 허락 목록 '+r.n+'명을 맞췄습니다';}
    d=await api('/api/sticks');
  }catch(e){if(e.message==='auth'){$('err').textContent=/^Sig2? /.test(tk)?'열쇠 확인 시간이 지났습니다. 앱에서 다시 열거나 비밀번호를 넣어 주세요':'비밀번호가 맞지 않습니다';tk='';show(false);try{localStorage.removeItem('pc-admin')}catch(_){};return}$('err').textContent=e.message;show(false);return}
  show(true);document.body.classList.toggle('view',d.role==='view');const now=d.now,S=d.sticks,P={};(d.people||[]).forEach(p=>P[p.id]=p);
  const byId={};S.forEach(s=>byId[s.id]=s);
  const rows=S.filter(s=>s.id!=='NOSTICK').map(s=>({s,p:P[s.id]}));
  Object.keys(P).forEach(id=>{if(!byId[id])rows.push({s:null,p:P[id]})});
  // one person, several sticks: same name in the app's list (spaces and case ignored), like the app's 「허락한 사람」
  const gkey=r=>r.p&&(r.p.name||'').trim()?'n:'+r.p.name.trim().toLowerCase():'i:'+(r.s?r.s.id:r.p.id);
  const G={};rows.forEach(r=>{const k=gkey(r);(G[k]=G[k]||[]).push(r)});
  const lastOf=g=>Math.max(0,...g.map(r=>r.s?r.s.last_seen:0));
  const groups=Object.values(G).map(g=>{g.sort((a,b)=>(b.s?b.s.last_seen:0)-(a.s?a.s.last_seen:0));return g});
  groups.sort((a,b)=>lastOf(b)-lastOf(a)||(((b[0].p&&b[0].p.made)||0)-((a[0].p&&a[0].p.made)||0)));
  if(byId.NOSTICK)groups.push([{s:byId.NOSTICK,p:null}]);
  const people=groups.filter(g=>g[0].p&&g.some(r=>r.p&&r.p.st!=='no'&&r.p.st!=='nm')),used7=people.filter(g=>g.some(r=>r.s&&now-r.s.last_seen<7*864e5)).length;
  const never=people.filter(g=>!g.some(r=>r.s)).length,act1=S.filter(s=>s.id!=='NOSTICK'&&now-s.last_seen<864e5).length,nSt=Object.keys(P).filter(id=>P[id].st!=='no'&&P[id].st!=='nm').length;
  $('sum').innerHTML=(people.length?'<div><span class="mute">허락한 사람</span><b>'+people.length+'</b><span class="mute">스틱 '+nSt+'개</span></div><div><span class="mute">7일 안에 쓴 사람</span><b>'+used7+'</b></div><div><span class="mute">한 번도 안 쓴 사람</span><b>'+never+'</b></div>':'<div><span class="mute">기록된 스틱</span><b>'+S.filter(s=>s.id!=='NOSTICK').length+'</b></div>')+'<div><span class="mute">오늘(24시간) 쓴 스틱</span><b>'+act1+'</b></div><div><span class="mute">7일 측정 합계</span><b>'+S.reduce((a,s)=>a+(s.meas7||0),0)+'</b></div>';
  $('latest').textContent='최신: 앱 '+(latest.app||'-')+' · 펌웨어 S3 '+(latest.s3||'-')+(latest.p2?' · Plus2 '+latest.p2:'');
  const devTxt=s=>s?esc(s.dev||s.plat||''):'';
  const stickRow=({s,p},sub)=>{
    const id=s?s.id:p.id;
    let name;
    const idl='<div class="id">'+fid(id)+(s?' · '+(s.hw==='P2'?'Plus2':s.hw==='C3'?'CoreS3':'S3'):'')+'</div>'+(s&&(s.dev||s.plat)?'<div class="id dev">'+devTxt(s)+'</div>':'');
    if(id==='NOSTICK')name='<div class="nm">스틱 없음</div><div class="id">스틱 연결 없이 앱만 연 경우</div>';
    const unact=s&&s.act===0?'<span class="tag no">인증 안 됨</span>':'';
    if(id==='NOSTICK');
    else if(sub)name=idl+(p&&p.st==='no'?'<span class="tag no">취소됨</span>':'')+unact;
    else if(p)name='<div class="nm">'+esc(p.name||'(이름 없음)')+(p.st==='no'?'<span class="tag no">취소됨</span>':'')+unact+'</div>'+idl;
    else name='<input class="note" data-id="'+esc(id)+'" value="'+esc(s.note)+'" placeholder="메모 (목록에 없음)">'+unact+idl;
    const cls='row'+(sub?' sub':'');
    if(!s)return '<div class="'+cls+'"><div>'+name+'</div><div class="none">사용 기록 없음</div><div></div></div>';
    const fwNew=s.hw==='P2'?latest.p2:s.hw==='C3'?latest.c3:latest.s3,appOld=latest.app&&s.app&&s.app<latest.app,fwOld=fwNew&&s.fw&&s.fw!==fwNew;
    return '<div class="'+cls+'"><div>'+name+'</div>'+
      '<div><span class="'+(now-s.last_seen<864e5?'on':'')+'">'+ago(s.last_seen,now)+'</span><div class="mute">'+dt(s.last_seen)+'</div><div class="mute">측정 7일 '+(s.meas7||0)+' · 전체 '+s.meas+'</div></div>'+
      '<div><div class="'+(appOld?'old':'')+'">앱 '+esc(s.app||'-')+'</div><div class="'+(fwOld?'old':'')+'">펌웨어 '+esc(s.fw||'-')+'</div><div class="mute">30일 중 '+(s.days30||0)+'일 사용</div>'+(p&&s.act!==0?'':'<button class="del" data-del="'+esc(id)+'">'+(s.act===0?'삭제':'기록 삭제')+'</button>')+'</div></div>'};
  $('list').innerHTML=groups.map(g=>{
    if(g.length<2)return stickRow(g[0],false);
    const p=g[0].p,L=lastOf(g),m7=g.reduce((a,r)=>a+(r.s?r.s.meas7||0:0),0);
    return '<div class="grp"><div class="ghd"><span class="nm">'+esc(p.name)+'</span><span class="tag">스틱 '+g.length+'개</span><span class="mute">'+(L?'<span class="'+(now-L<864e5?'on':'')+'">'+ago(L,now)+'</span> · 측정 7일 '+m7:'사용 기록 없음')+'</span></div>'+g.map(r=>stickRow(r,true)).join('')+'</div>'}).join('')||'<div class="mute">아직 기록이 없습니다</div>';
  document.querySelectorAll('.note').forEach(i=>i.onchange=async()=>{try{await api('/api/note',{id:i.dataset.id,note:i.value});i.style.borderBottomColor='#69db7c'}catch(e){i.style.borderBottomColor='#ff6b6b'}});
  document.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{if(!confirm(b.dataset.del+' 기록을 지울까요?\\n(다시 앱을 열면 새로 기록돼요)'))return;await api('/api/delete',{id:b.dataset.del});load()});
  loadErrors();if(d.role!=='view')loadRk();else $('rkCard').style.display='none';
}
let errs=[];
function errText(e){return '[파노체크 오류 #'+e.n+']\\n사람: '+(e.name||'-')+' ('+(e.stick==='NOSTICK'?'스틱 없음':fid(e.stick))+')\\n시각: '+new Date(e.first).toLocaleString('ko-KR')+(e.cnt>1?' ~ '+new Date(e.t).toLocaleString('ko-KR')+' ('+e.cnt+'회)':'')+'\\n앱 '+(e.app||'-')+' · 펌웨어 '+(e.fw||'-')+' · '+(e.hw==='P2'?'Plus2':'S3')+' · '+(e.dev||e.plat||'-')+'\\n종류: '+(e.k==='user'?'사용자가 보냄':'자동 보고')+(e.memo?'\\n사용자 메모: '+e.memo:'')+'\\n내용: '+e.msg+(e.reply?'\\n보낸 답: '+e.reply:'')+(e.detail?'\\n\\n자세히:\\n'+e.detail:'')}
async function loadErrors(){
  let d;try{d=await api('/api/errors')}catch(e){$('errList').innerHTML='<div class="mute">오류 목록을 읽지 못했습니다</div>';return}
  tgShow(d.tg);errs=d.errors||[];const all=$('errAll').checked,open=errs.filter(e=>!e.done).length,shown=errs.filter(e=>all||!e.done);
  $('errCount').textContent=open?'· 안 본 것 '+open+'개':'· 새 오류 없음';
  $('errList').innerHTML=shown.map(e=>'<div class="err'+(e.done?' done':'')+'"><div class="mute">'+esc(e.name||(e.stick==='NOSTICK'?'스틱 없음':fid(e.stick)))+' · '+ago(e.t,d.now)+' · 앱 '+esc((e.app||'-').replace(/^\\d{4}-/,''))+' · 펌웨어 '+esc(e.fw||'-')+'<span class="tag'+(e.k==='user'?' no':'')+'">'+(e.k==='user'?'사용자':'자동')+'</span>'+(e.cnt>1?'<span class="tag">'+e.cnt+'회</span>':'')+'</div>'+
    '<div class="em">'+esc(e.msg)+'</div>'+(e.memo?'<div>메모: '+esc(e.memo)+'</div>':'')+(e.reply?'<div class="rep"><span class="mute">보낸 답 · '+ago(e.reply_t,d.now)+' · '+(e.reply_seen?'<span class="on">읽음</span>':'아직 안 읽음')+'</span>\\n'+esc(e.reply)+'</div>':'')+'<pre id="ed'+e.n+'">'+esc(errText(e))+'</pre>'+
    '<div class="rbox" id="rb'+e.n+'"><textarea id="rt'+e.n+'" maxlength="1000" placeholder="보낸 사람 앱에 「보낸 문의에 답이 왔어요」로 보여요. 링크도 넣을 수 있어요.">'+esc(e.reply||'')+'</textarea><div class="acts"><button class="pri" data-esend="'+e.n+'">답 보내기</button>'+(e.reply?'<button data-eunsend="'+e.n+'">답 지우기</button>':'')+'<span class="mute" id="rm'+e.n+'"></span></div></div>'+
    '<div class="acts"><button data-ecopy="'+e.n+'" class="pri">복사</button><button data-ereply="'+e.n+'"'+(e.can?'':' disabled title="스틱 ID도 답 받을 번호도 없는 보고라 답을 받을 폰이 없어요"')+'>'+(e.reply?'답 고치기':'답변')+'</button><button data-emore="'+e.n+'">자세히</button><button data-edone="'+e.n+'">'+(e.done?'다시 열기':'해결')+'</button><button data-edel="'+e.n+'">삭제</button></div></div>').join('')||'<div class="mute">'+(errs.length?'해결 안 된 오류가 없습니다':'아직 오류 보고가 없습니다')+'</div>';
  const byN=n=>errs.find(e=>e.n==n);
  document.querySelectorAll('[data-ecopy]').forEach(b=>b.onclick=async()=>{const t=errText(byN(b.dataset.ecopy));try{await navigator.clipboard.writeText(t);b.textContent='복사됨'}catch(e){const p=$('ed'+b.dataset.ecopy);p.style.display='block';const r=document.createRange();r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);b.textContent='길게 눌러 복사'}});
  document.querySelectorAll('[data-emore]').forEach(b=>b.onclick=()=>{const p=$('ed'+b.dataset.emore);p.style.display=p.style.display==='block'?'none':'block'});
  document.querySelectorAll('[data-ereply]').forEach(b=>b.onclick=()=>{const x=$('rb'+b.dataset.ereply);x.style.display=x.style.display==='block'?'none':'block';if(x.style.display==='block')$('rt'+b.dataset.ereply).focus()});
  const sendReply=async(n,text)=>{$('rm'+n).textContent='보내는 중…';try{const r=await api('/api/errors/reply',{id:+n,text});$('rm'+n).textContent=r.ok?'보냈어요':'보내지 못했어요';if(r.ok)setTimeout(loadErrors,700)}catch(e){$('rm'+n).textContent='보내지 못했어요 ('+e.message+')'}};
  document.querySelectorAll('[data-esend]').forEach(b=>b.onclick=()=>{const t=$('rt'+b.dataset.esend).value.trim();if(!t){$('rm'+b.dataset.esend).textContent='답을 적어 주세요';return}sendReply(b.dataset.esend,t)});
  document.querySelectorAll('[data-eunsend]').forEach(b=>b.onclick=()=>{if(confirm('보낸 답을 지울까요? (이미 읽었으면 그 폰엔 남아 있어요)'))sendReply(b.dataset.eunsend,'')});
  document.querySelectorAll('[data-edone]').forEach(b=>b.onclick=async()=>{const e=byN(b.dataset.edone);await api('/api/errors/done',{id:e.n,done:!e.done});loadErrors()});
  document.querySelectorAll('[data-edel]').forEach(b=>b.onclick=async()=>{if(!confirm('이 오류를 지울까요?'))return;await api('/api/errors/delete',{id:+b.dataset.edel});loadErrors()});
}
const RKN={kit:'똥모터',rev:'렙튠',torque:'토크튠',atomic:'아토믹',light:'라이트대시',hyper:'하이퍼',mach:'마하',sprint:'스프린터',power:'파워대시',ultra:'울트라'};
let rkRows=[];
const rkDay=t=>{const d=new Date(t);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
const RKH=['날짜','닉네임','사람(허락 목록)','스틱 ID','모터 이름','모터 종류','전압 V','파노 Hz','3V 환산 Hz','점수'];
const rkCells=x=>[rkDay(x.t),x.nick||'',x.pname||'',x.sid||'',x.mname||'',RKN[x.mtype]||x.mtype||'',x.v==null?'':(+x.v).toFixed(2),x.hz==null?'':(+x.hz).toFixed(1),x.hz3==null?'':(+x.hz3).toFixed(1),x.sc==null?'':x.sc];
const rkShown=()=>{const k=$('rkSel').value;return rkRows.filter(x=>!k||x.mtype===k)};
async function loadRk(){
  let d;try{d=await api('/api/rk/all')}catch(e){$('rkCard').style.display='';$('rkWrap').innerHTML='<div class="mute">랭킹 기록을 읽지 못했습니다 ('+esc(e.message)+')</div>';return}
  $('rkCard').style.display='';rkRows=d.rows||[];
  const sel=$('rkSel'),cur=sel.value,cnt={};rkRows.forEach(x=>cnt[x.mtype]=(cnt[x.mtype]||0)+1);
  sel.innerHTML='<option value="">모든 종류 ('+rkRows.length+')</option>'+Object.keys(RKN).filter(k=>cnt[k]).map(k=>'<option value="'+k+'"'+(k===cur?' selected':'')+'>'+RKN[k]+' ('+cnt[k]+')</option>').join('');
  drawRk();
}
function drawRk(){
  const L=rkShown(),ph=new Set(L.map(x=>x.sid)).size;
  $('rkCount').textContent='· '+L.length+'줄 · 스틱 '+ph+'개';$('rkTa').style.display='none';
  $('rkWrap').innerHTML=L.length?'<table class="rkt"><thead><tr>'+RKH.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+L.map(x=>{const c=rkCells(x);c[3]=c[3]?fid(c[3]):'';return '<tr>'+c.map((v,i)=>'<td'+(i>=6?' class="r"':'')+'>'+esc(v)+'</td>').join('')+'</tr>'}).join('')+'</tbody></table>':'<div class="mute">아직 랭킹에 올라온 기록이 없습니다</div>';
}
const rkTsv=()=>[RKH].concat(rkShown().map(rkCells)).map(r=>r.map(v=>String(v).replace(/[\\t\\r\\n]+/g,' ')).join('\\t')).join('\\n');
const rkCsvTxt=()=>[RKH].concat(rkShown().map(rkCells)).map(r=>r.map(v=>{v=String(v);const f=/^[=+@-]/.test(v);return f||/[",\\r\\n]/.test(v)?'"'+(f?"'":'')+v.replace(/"/g,'""')+'"':v}).join(',')).join('\\r\\n');
$('rkSel').onchange=drawRk;
$('rkCopy').onclick=async()=>{const t=rkTsv(),b=$('rkCopy');try{await navigator.clipboard.writeText(t);b.textContent='복사됨 ('+rkShown().length+'줄)';setTimeout(()=>b.textContent='전체 복사',2500)}catch(e){const a=$('rkTa');a.value=t;a.style.display='block';a.focus();a.select();b.textContent='아래 글을 길게 눌러 복사'}};
$('rkCsv').onclick=()=>{const k=$('rkSel').value,n='panocheck-ranking-'+(k||'all')+'-'+rkDay(Date.now()).slice(0,10)+'.csv';const u=URL.createObjectURL(new Blob(['\ufeff'+rkCsvTxt()],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=u;a.download=n;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)};
function tgShow(t){t=t||{};$('tgSt').textContent=!t.token?'· 꺼짐 (서버에 봇 토큰 없음)':t.chat?'· 켜짐':'· 봇에게 아무 말이나 보낸 뒤 [텔레그램 연결]';$('tgLink').style.display=t.token?'':'none';$('tgTest').style.display=t.chat?'':'none'}
$('tgLink').onclick=async()=>{$('tgMsg').textContent='연결 중…';try{const r=await api('/api/tg/link',{});$('tgMsg').textContent=r.ok?'연결됐어요. 텔레그램에 인사 메시지가 왔는지 보세요.':r.error==='nomsg'?'봇에게 먼저 아무 말이나 보내고 다시 눌러 주세요':r.error==='badtoken'?'봇 토큰이 맞지 않아요':'연결하지 못했어요';loadErrors()}catch(e){$('tgMsg').textContent='연결하지 못했어요'}};
$('tgTest').onclick=async()=>{try{const r=await api('/api/tg/test',{});$('tgMsg').textContent=r.ok?'보냈어요':'보내지 못했어요'}catch(e){$('tgMsg').textContent='보내지 못했어요'}};
function show(on){$('login').style.display=on?'none':'';$('view').style.display=on?'':'none'}
$('f').onsubmit=e=>{e.preventDefault();tk=$('tk').value.trim();try{localStorage.setItem('pc-admin',tk)}catch(_){};$('err').textContent='';load()};
$('re').onclick=load;$('errAll').onchange=loadErrors;$('out').onclick=()=>{tk='';try{localStorage.removeItem('pc-admin')}catch(_){};show(false)};
if(pending&&!tk)$('err').textContent='비밀번호를 넣으면 앱의 허락 목록('+pending.length+'명)을 맞춥니다';
loadLatest().then(()=>{if(tk)load()});
</script></body></html>`;
