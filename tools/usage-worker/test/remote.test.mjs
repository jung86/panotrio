// 원격 명령 시험 (P0 1단계). 실행: node tools/usage-worker/test/remote.test.mjs [다른 worker.js 경로]
// The worker runs here on Node's own SQLite instead of D1. Nothing goes to the real server.
import { DatabaseSync } from 'node:sqlite'; import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs'; import { fileURLToPath } from 'node:url'; import { dirname, join, resolve } from 'node:path';
const file = process.argv[2] ? resolve(process.argv[2]) : join(dirname(fileURLToPath(import.meta.url)), '..', 'worker.js');
const w = (await import('data:text/javascript;base64,' + readFileSync(file).toString('base64'))).default;
let t = 1800000000000; Date.now = () => t;
const id = 'AABBCCDD', ds = 'b'.repeat(32), k = 'a'.repeat(32), kh = createHash('sha256').update('PanoCheck|rc|' + k).digest('hex');
function make(db) {
  const st = (q, a = []) => ({ bind: (...x) => st(q, x), go(m) { const s = db.prepare(q), o = {}; a.forEach((v, i) => { if (q.includes('?' + (i + 1))) o['?' + (i + 1)] = v; }); return /\?\d/.test(q) ? s[m](o) : s[m](); },
    async run() { return this.go('run'); }, async first() { return this.go('get') || null; }, async all() { return { results: this.go('all') }; } });
  return { DB: { prepare: q => st(q), async batch(l) { for (const s of l) await s.run(); } } };
}
const db = new DatabaseSync(':memory:'); db.exec("CREATE TABLE sticks (id TEXT PRIMARY KEY, act INTEGER); INSERT INTO sticks VALUES ('AABBCCDD', 1)");
// the table as it is on the server today (without the new columns)
db.exec("CREATE TABLE rc (id TEXT PRIMARY KEY, dh TEXT, kh TEXT, st TEXT, st_t INTEGER DEFAULT 0, cmd TEXT, cmd_n INTEGER DEFAULT 0, ack_n INTEGER DEFAULT 0, cmd_t INTEGER DEFAULT 0, watch_t INTEGER DEFAULT 0, made INTEGER)");
const env = make(db);
const post = async (p, b) => { const r = await w.fetch(new Request('https://x' + p, { method: 'POST', body: JSON.stringify(b) }), env, { waitUntil() {} }); if (r.status !== 200) throw new Error(p + ' ' + r.status + ' ' + await r.text()); return r.text(); };
let ack = 0;                                          // what this CoreS3 has done last (like firmware: a number up to it is skipped)
const poll = async (keep = true) => { const done = []; let n = 0; for (const l of (await post('/rc/dev', { id, ds, kh, ack, st: {} })).split('\n')) { if (l.startsWith('N ')) n = +l.slice(2); else if (l.startsWith('C ') && n > ack) { done.push(l.slice(2)); if (keep) ack = n; } } return done; };
const cmd = async c => JSON.parse(await post('/rc/cmd', { id, k, c })).n, get = async () => JSON.parse(await post('/rc/get', { id, k }));
let bad = 0, n = 0; const is = (what, got, want) => { ++n; const g = JSON.stringify(got), e = JSON.stringify(want); if (g !== e) { ++bad; console.log('FAIL ' + what + ': ' + g + ' (should be ' + e + ')'); } else console.log('ok   ' + what); };
await poll();
await cmd('P 1 3.00 3.0'); t += 20e3; is('picked up after 20 s', await poll(), ['P 1 3.00 3.0']); is('not twice', await poll(), []);
await cmd('P 1 3.00 3.0'); t += 31e3; is('31 s old: thrown away', await poll(), []); is('the phone is told', (await get()).lost, true); t += 5 * 60e3; is('still gone after 5 min', await poll(), []);
await cmd('S a=3;c=3;t=360;o=1;r=20;e=15;s=2,120,0,0'); t += 31e3; is('old break-in start: thrown away', await poll(), []);
await cmd('X'); await cmd('M 1'); is('stop, then another command: both, stop first', await poll(), ['X', 'M 1']);
await cmd('P 0'); await cmd('D 1'); await cmd('M 0'); is('output off is not pushed out', await poll(), ['P 0', 'M 0']);
await cmd('P 1 3.00 3.0'); await cmd('X'); is('a stop throws the waiting start away', await poll(), ['X']);
await cmd('P 1 3.00 3.0'); await cmd('P 0'); await cmd('X'); is('two kinds of stop', await poll(), ['P 0', 'X']);
await cmd('X'); t += 5 * 60e3; is('a stop may be late (5 min)', await poll(), ['X']); is('lost is over', (await get()).lost, false);
await cmd('X'); t += 11 * 60e3; is('but not 11 min', await poll(), []);
await cmd('X'); is('answer lost on the way: comes again', [await poll(false), await poll()], [['X'], ['X']]);
{ db.exec('DELETE FROM rc'); const was = ack; await poll(); await cmd('X'); is('entry deleted and made again: numbers go on (was ' + was + ')', await poll(), ['X']); }
console.log(`${n} checks, ${bad} failed`); process.exit(bad ? 1 : 0);
