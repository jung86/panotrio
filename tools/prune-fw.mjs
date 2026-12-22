// 예전 펌웨어 파일 정리. 새 펌웨어를 올릴 때마다 실행: node tools/prune-fw.mjs   (--dry: 지우지 않고 목록만)
// - 저장소 맨 위 PanoCheck-X.Y-<기종>.bin (병합 보관 파일): 모두 지움 (아무 데서도 안 씀, 2026-12-22부터 올리지 않음)
// - fw/ 업데이트용 파일: 기종마다 최신 2개 버전만 남김
// - install/ 조각: FROM 버전부터만 정리, 기종마다 최신 2개 버전만 남김 (그 전 파일은 작아서 그대로 둠)
// - fw/latest*.json, manifest*.json 에 적힌 파일은 몇 번째 버전이든 절대 지우지 않음
// 지운 파일은 git 기록에 남아 있음: git log --diff-filter=D --name-only 로 찾아 git checkout <커밋>^ -- <파일>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KEEP = 2, FROM = '3.47';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dry = process.argv.includes('--dry');
const num = v => { const [a, b] = v.split('.').map(Number); return a * 1000 + b; };
const ls = d => fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d)).map(f => path.posix.join(d, f)) : [];

const used = new Set();
for (const f of [...ls('.').filter(f => /^manifest.*\.json$/.test(f)), ...ls('fw').filter(f => /\/latest.*\.json$/.test(f))]) {
  const j = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
  if (j.bin) used.add(j.bin);
  for (const b of j.builds || []) for (const p of b.parts) used.add(p.path);
}
if (!used.size) throw new Error('manifest / latest 파일에서 쓰는 파일을 찾지 못해 멈춤');

const groups = new Map();                            // 기종 + 종류 → [{file, ver}]
const add = (key, file, ver) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push({ file, ver: num(ver) }); };
for (const f of ls('.')) { const m = /^PanoCheck-(\d+\.\d+)-(\w+)\.bin$/.exec(f); if (m) add('merged ' + m[2], f, m[1]); }
for (const f of ls('fw')) { const m = /^fw\/PanoCheck-(?:(P2|C3)-)?(\d+\.\d+)\.app\.bin$/.exec(f); if (m) add('app ' + (m[1] || 'S3'), f, m[2]); }
for (const d of ['install', 'install/p2', 'install/c3']) for (const f of ls(d)) {
  const m = /\/(bootloader|partitions|otadata)-(\d+\.\d+)\.bin$/.exec(f); if (m && num(m[2]) >= num(FROM)) add(d + ' ' + m[1], f, m[2]);
}

let n = 0, bytes = 0;
for (const [key, list] of groups) {
  list.sort((a, b) => b.ver - a.ver);
  const gone = list.slice(key.startsWith('merged ') ? 0 : KEEP).filter(x => !used.has(x.file));
  for (const x of gone) { bytes += fs.statSync(path.join(root, x.file)).size; n++; if (!dry) fs.unlinkSync(path.join(root, x.file)); }
  console.log(`${key}: 남김 ${list.filter(x => !gone.includes(x)).map(x => path.basename(x.file)).join(', ') || '없음'}${gone.length ? ` · 지움 ${gone.length}개` : ''}`);
}
const missing = [...used].filter(f => !fs.existsSync(path.join(root, f)));
if (missing.length) { console.error('쓰는 파일이 없음: ' + missing.join(', ')); process.exitCode = 1; }
console.log(`${dry ? '지울 파일' : '지운 파일'} ${n}개 · ${(bytes / 1048576).toFixed(0)} MB`);
