# 끝말잇기·산수 기차 랭킹전 서버 (kkeut-rank)

파노체크 사용 현황 워커(panocheck-usage)와 따로 된 Cloudflare Worker + D1 (2026-12-06).

- 주소: https://kkeut-rank.panocheck.workers.dev (kkeut/index.html 의 `KK`)
- D1: `kkeut-rank`. 표(kkuser·kkscore·kktok)는 처음 쓸 때 워커가 만듦.
- `POST /kk/join {nick,pin}` · `POST /kk/score {tok,game,grade,ok,n}` · `GET /kk/rank?game=math|word&grade=1-6`(위 50명) · `POST /kk/me {tok}`
- 제작자 `POST /api/kk/del {nick}`(나쁜 닉네임 지우기): `Authorization: Bearer <ADMIN_TOKEN>` 또는 제작자 폰 서명(Sig).
  ADMIN_TOKEN은 `npx.cmd wrangler secret put ADMIN_TOKEN` 으로 넣음(코드에 없음).
- 저장: 닉네임, 숫자 4자리의 PBKDF2 값(소금 침), 게임·학년별 점수. 이름·이메일은 받지 않음.
- 배포: 이 폴더(PC: Documents\motorcleaner\kk-worker)에서 `npx.cmd wrangler deploy`.
