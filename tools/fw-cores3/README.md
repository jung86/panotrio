# 파노체크 M5Stack CoreS3 펌웨어 만들기 (PC에서)

한 소스로 S3·Plus2·CoreS3를 빌드합니다. 보드가 `m5stack_cores3`이면(ARDUINO_M5STACK_CORES3) CoreS3.

## port_cores3.py가 바꾸는 것
- 화면: 그리는 건 모두 240×135 그림(gScr, 스틱 화면 그대로)에 하고, 위쪽 320×180에 4/3배로 보여 줌(scrFlush, 바뀐 줄만, 40 ms마다). 아래 60 px는 터치 버튼(왼쪽 = A 「MODE」, 가운데 = B 「RANGE」, M5Unified의 setTouchButtonHeight).
- 화면 어디든 만지면 꺼진 화면이 켜짐. CoreS3는 B 길게(화면 돌리기) 없음.
- 센서: BMI270(같은 칩, 0x68/0x69 찾음), 마이크 ES7210(M5.Mic), 전원 AXP2101(M5.Power) 그대로.
- 릴레이: Port A(빨간 Grove) G2·G1, 5 V는 M5.Power.setExtOutput.
- INFO 끝 `;HW=C3;RST=…;BD=…`, 블루투스 이름 「파노체크C3-이름」.
- 블루투스 업데이트: CoreS3는 "PCBOARD=C3"가 든 파일만 받음, 다른 기종은 그 파일을 거부(pano_ota.h, E_SIGN).

## 결과
- `fw/PanoCheck-C3-X.Y.app.bin`, `install/c3/{bootloader,partitions,otadata}-X.Y.bin`, `manifest-cores3.json`, `fw/latest-cores3.json`, 보관용 `PanoCheck-X.Y-M5StackCoreS3.bin`
- NVS(0x9000~0xE000)는 쓰지 않음. 서명은 PC 비공개 폴더 키로 `PanoCheck|fw|v1|VER|SHA256HEX`.
