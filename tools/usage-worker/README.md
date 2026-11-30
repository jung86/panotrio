# 파노체크 사용 현황 (관리자용)

앱(app.html)이 열릴 때·스틱이 연결될 때·측정을 저장할 때 아주 작은 기록을 이 서버로 보냅니다.
관리자 화면(`https://<워커 주소>/admin`)에서 스틱별로 마지막 사용, 사용 횟수, 앱·펌웨어 버전을 봅니다.

- 보내는 것: 스틱 ID, 앱 버전, 펌웨어 버전, 스틱 종류(S3/Plus2), 폰 종류(Android/iOS/PC), 열기/측정 구분과 횟수.
- 보내지 않는 것: 이름, 전화번호, 위치, 측정값, 메모, 모터 이름.
- 앱의 `USAGE_URL`이 비어 있으면 아무것도 보내지 않습니다. 보내기가 실패해도 앱은 그대로 동작합니다.
- 사용자에게 "사용 기록(스틱 ID·버전)이 제작자에게 전송된다"고 알려 주세요.

## 처음 설치 (한 번만, PC)

1. https://dash.cloudflare.com/sign-up 에서 무료 가입 (이메일 확인까지).
2. 이 폴더에서:
   ```
   npx wrangler login                      # 브라우저에서 [Allow]
   npx wrangler d1 create panocheck-usage  # 나온 database_id를 wrangler.toml에 넣기
   npx wrangler d1 execute panocheck-usage --remote --file schema.sql
   npx wrangler secret put ADMIN_TOKEN     # 관리자 비밀번호 (8자 이상, 저장소에 쓰지 않음)
   npx wrangler deploy                     # 주소 https://panocheck-usage.<이름>.workers.dev
   ```
3. app.html의 `var USAGE_URL = '';` 에 2번의 주소를 넣고(끝에 / 없이) APP_BUILD를 올려 push.

## 무료 한도
Cloudflare 무료: 요청 하루 10만 번, D1 쓰기 하루 10만 줄. 기록 한 번에 2줄 씀 → 하루 수만 번까지 충분.

## 텔레그램 오류 알림 (선택)
새 오류가 들어오면 관리자 텔레그램으로 바로 알림(1시간에 20개까지).
1. 텔레그램에서 @BotFather → `/newbot` → 이름 두 번 입력 → 받은 봇 토큰 복사.
2. PC PowerShell: `npx.cmd wrangler secret put TG_TOKEN` → 토큰 붙여 넣기 (저장소에 쓰지 않음).
3. 텔레그램에서 방금 만든 봇을 열고 아무 말이나 보내기.
4. 관리 화면 「오류」 카드 또는 앱 「허락한 사람」 아래 [텔레그램 연결] → 봇이 인사 메시지를 보내면 끝.

## 보기 전용 관리자
사용 현황과 오류만 보는 관리자(최대 20명). 활성화·서명은 못 함.
1. 추가할 사람: 앱 홈 로고 5번 → 「보기 전용 관리자 신청」에 이름 → [신청 코드 만들기] → 코드를 제작자에게 보냄(열쇠는 그 폰에만, 코드는 공개 키).
2. 제작자 폰: 관리자 화면 「보기 전용 관리자」 [＋ 관리자 추가] → 코드 붙여 넣기.
3. 그 사람이 [확인] → 사용 현황·오류·홈 빨간 표시. 텔레그램은 [텔레그램 연결] → 텔레그램에서 [시작] → 다시 [텔레그램 연결].
4. 빼기: 제작자 폰 목록에서 [빼기]. 알림만 끄기: [알림 끄기].

## 비밀번호 바꾸기
`npx wrangler secret put ADMIN_TOKEN` 다시 실행.

## 업데이트 폰 알림 (앱 2026-11-27k)

- 앱 홈 「새 펌웨어가 나오면 폰 알림으로 알려 드릴까요?」 [알림 받기] 또는 설정 → 알림 → 업데이트 폰 알림. 안드로이드·PC 크롬만(아이폰 Bluefy는 안 됨).
- 워커가 10분마다(wrangler.toml `[triggers]`) `fw/latest.json`·`fw/latest-plus2.json`의 ver와 app.html의 `APP_NOTE`를 보고, 버전이 오르면(또는 APP_NOTE에 새 글이 들어가면) 구독한 폰에 알림. S3·Plus2는 각자 자기 펌웨어만.
- 알림 키(VAPID)는 워커가 처음 쓸 때 직접 만들어 D1 kv 표(`vapid`)에 둠. 따로 넣을 비밀번호·secret 없음. 지우면 모든 폰이 다시 [알림 받기]를 눌러야 함.
- 배포는 예전처럼 `npx.cmd wrangler deploy` 한 번(크론도 같이 등록됨). 확인: `GET /api/push`(구독 수·보낸 소식), 지금 바로 확인 `POST /api/push/check`.

## 모터 랭킹 (앱 2026-11-30e)

- 앱 홈 「모터 랭킹」 → 「전체 사용자」에서 닉네임을 넣고 [동의·참여]한 폰만 올림. 공개: 닉네임·모터 이름·모터 종류·파노·전압·점수·날짜. 스틱 ID는 확인용으로만 저장하고 공개 안 함.
- `POST /rk`(전원공급기 전압이 있는 기록만, 폰·모터 이름·종류·0.5 V마다 최고 파노 한 줄), `GET /rk?m=<종류>&v=<''=3 V 환산|3.0>`(위 100개), `POST /rk/nick`, `POST /rk/off`(그 폰 기록 모두 지움), 제작자 `POST /api/rk/del {n}`.
- 이 서버에서 사용 기록이 있고 차단·미활성화가 아닌 스틱만, 파노는 종류 정상 범위의 0.5~1.6배(3 V 환산) 안만 받음. 폰 하나에 60줄까지.
- rk 표는 처음 쓸 때 워커가 만듦. 배포: `npx.cmd wrangler deploy`.
