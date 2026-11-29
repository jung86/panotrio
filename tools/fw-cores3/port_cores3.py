# Adds M5Stack CoreS3 to the PanoCheck source (PanoTrio.ino + pano_ota.h). Same source still builds S3 and Plus2.
import sys, os
d = sys.argv[1]
ino = os.path.join(d, 'PanoTrio.ino'); ota = os.path.join(d, 'pano_ota.h')
s = open(ino, encoding='utf-8').read()
def rep(a, b, cnt=1):
    global s
    n = s.count(a)
    assert n == cnt, (a, n)
    s = s.replace(a, b)

# 1) model switch + virtual 240x135 screen on CoreS3
rep('''#if CONFIG_IDF_TARGET_ESP32
#define PANO_P2 1
#else
#define PANO_P2 0
#endif
''', '''#if CONFIG_IDF_TARGET_ESP32
#define PANO_P2 1
#else
#define PANO_P2 0
#endif
// M5Stack CoreS3 (ESP32-S3, BMI270, ES7210 microphone, AXP2101, 320x240 touch screen). Same chip as the
// M5StickS3, so the board build (FQBN m5stack_cores3) decides. INFO says HW=C3, the app uses fw/latest-cores3.json.
#if defined(ARDUINO_M5STACK_CORES3)
#define PANO_C3 1
#else
#define PANO_C3 0
#endif
// CoreS3: everything is drawn on a 240x135 picture (the stick's screen) that is shown 4/3 larger on the top
// 320x180 of the screen (scrFlush, only changed lines). The bottom 60 px are the touch buttons A / B.
#if PANO_C3
static M5Canvas gScr;
#define SCR gScr
__attribute__((used)) static const char kBoardTag[] = "PCBOARD=C3";   // firmware files for CoreS3 carry this (pano_ota.h checks it)
#else
#define SCR M5.Display
#endif
static void scrFlush(bool force);
''')
s = s.replace('M5.Display.', 'SCR.')
s = s.replace('SCR.setBrightness', 'M5.Display.setBrightness').replace('SCR.setRotation', 'M5.Display.setRotation')
rep('static M5Canvas bigCanvas(&M5.Display);', 'static M5Canvas bigCanvas(&SCR);')

rep('static const char* const APP_VER  = "3.3";', 'static const char* const APP_VER  = PANO_C3 ? "3.4" : "3.3";')

# 2) relay pins: CoreS3 Port A (red Grove) G2 / G1
rep('static const int RELAY_PIN_A = PANO_P2 ? 32 : 9, RELAY_PIN_B = PANO_P2 ? 33 : 10;   // Grove: S3 G9/G10, Plus2 G32/G33',
    'static const int RELAY_PIN_A = PANO_P2 ? 32 : PANO_C3 ? 2 : 9, RELAY_PIN_B = PANO_P2 ? 33 : PANO_C3 ? 1 : 10;   // Grove: S3 G9/G10, Plus2 G32/G33, CoreS3 Port A G2/G1')

# 3) INFO + Bluetooth name
rep('''#if PANO_P2
  snprintf(hw, sizeof(hw), ";HW=P2;RST=%d;BD=%d;BMV=%d", (int)esp_reset_reason(), (int)M5.getBoard(), gBattMv);
#endif''', '''#if PANO_P2
  snprintf(hw, sizeof(hw), ";HW=P2;RST=%d;BD=%d;BMV=%d", (int)esp_reset_reason(), (int)M5.getBoard(), gBattMv);
#elif PANO_C3
  snprintf(hw, sizeof(hw), ";HW=C3;RST=%d;BD=%d", (int)esp_reset_reason(), (int)M5.getBoard());
#endif''')
rep('PANO_P2 ? "파노체크P2-" : "파노체크-"', 'PANO_P2 ? "파노체크P2-" : PANO_C3 ? "파노체크C3-" : "파노체크-"')

# 4) touch anywhere wakes the screen; no 180-degree turn on CoreS3 (the touch buttons stay at the bottom)
rep('''static void handleButtons() {''', '''static bool touchAny() {
#if PANO_C3
  return M5.Touch.getCount() > 0;
#else
  return false;
#endif
}
static void handleButtons() {''')
rep('''  if (M5.BtnA.isPressed() || M5.BtnB.isPressed()) {      // any press wakes the screen; the first press only wakes''',
    '''  if (M5.BtnA.isPressed() || M5.BtnB.isPressed() || touchAny()) {      // any press wakes the screen; the first press only wakes''')
rep('''  if (M5.BtnB.wasHold()) {
    gRot = (gRot == 1) ? 3 : 1;''', '''  if (M5.BtnB.wasHold() && !PANO_C3) {
    gRot = (gRot == 1) ? 3 : 1;''')
rep('''    if (M5.BtnA.isPressed() || M5.BtnB.isPressed()) {      // a press wakes the screen''',
    '''    if (M5.BtnA.isPressed() || M5.BtnB.isPressed() || touchAny()) {      // a press wakes the screen''')
rep('''    if (M5.BtnB.wasHold()) { gRot = (gRot == 1) ? 3 : 1;''', '''    if (M5.BtnB.wasHold() && !PANO_C3) { gRot = (gRot == 1) ? 3 : 1;''')

# 5) show the picture before waiting / switching off
rep('''  SCR.drawString("POWER OFF", 120, 67);
  delay(700);
  stickPowerOff();
  gRedrawAll = true;
}''', '''  SCR.drawString("POWER OFF", 120, 67);
  scrFlush(true);
  delay(700);
  stickPowerOff();
  gRedrawAll = true;
}''')
rep('''    SCR.drawString("POWER OFF", 120, 67);
    delay(700);''', '''    SCR.drawString("POWER OFF", 120, 67);
    scrFlush(true);
    delay(700);''')
rep('''    bootLine(0, "NOT ENOUGH MEMORY", TFT_RED);
    for (;;) delay(1000);''', '''    bootLine(0, "NOT ENOUGH MEMORY", TFT_RED);
    scrFlush(true);
    for (;;) delay(1000);''')
rep('''    bootLine(2, psramFound() ? "RAM  PSRAM" : "RAM  internal", TFT_WHITE);
    delay(2500);''', '''    bootLine(2, psramFound() ? "RAM  PSRAM" : "RAM  internal", TFT_WHITE);
    scrFlush(true);
    delay(2500);''')
rep('''  while (millis() - splashT0 < 2000) delay(20);           // picture stays about 2 s''',
    '''  scrFlush(true);
  while (millis() - splashT0 < 2000) delay(20);           // picture stays about 2 s''')

# 6) setup: create the picture before the splash is drawn
rep('''  gRot = (prefs.getUChar("rot", 1) == 3) ? 3 : 1;
  M5.Display.setRotation(gRot);''', '''  gRot = (prefs.getUChar("rot", 1) == 3) ? 3 : 1;
#if PANO_C3
  gRot = 1;
  M5.Display.setRotation(gRot);
  scrSetup();
#else
  M5.Display.setRotation(gRot);
#endif''')

# 7) loop wrapper (the loop body returns early in several places) + the screen code
rep('''void loop() {
  M5.update();''', '''static void loopBody();
void loop() {
  loopBody();
  scrFlush(false);
}
static void loopBody() {
  M5.update();''')

screen = r"""
// ============================================================================ CoreS3 screen (3.4)
// 320 x 240: the stick picture 1:1 at the top left (240 x 135), the score on the right (80 x 135),
// the last 60 s of pano as a graph (320 x 58) and the touch buttons A / B at the bottom (45 px).
#if PANO_C3
static uint16_t* gScrShadow = nullptr;                   // what is on the real screen now (240 x 135)
static bool gScrAll = true;
static const int C3_GY = 137, C3_GH = 56, C3_BY = 195;   // graph top / height, touch buttons top
static void drawTouchButtons() {
  static const char* const lab[2] = { "A  MODE", "B  RANGE" };
  M5.Display.startWrite();
  M5.Display.fillRect(0, C3_BY, 320, 240 - C3_BY, TFT_BLACK);
  M5.Display.setFont(&fonts::Font2); M5.Display.setTextDatum(middle_center); M5.Display.setTextPadding(0);
  for (int i = 0; i < 2; ++i) {
    const int x = i * 107;
    M5.Display.drawRoundRect(x + 4, C3_BY + 4, 99, 240 - C3_BY - 8, 6, TFT_DARKGREY);
    M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
    M5.Display.drawString(lab[i], x + 53, (C3_BY + 240) / 2);
  }
  M5.Display.endWrite();
}
// ---- score panel: live score from the app ('g'), else the last condition result, else the last score
static void c3Score(bool force) {
  uint8_t g = 255, s = 0; const char* tag = "SCORE";
  const uint32_t now = millis();
  if (liveScoreOn()) { g = gLiveG; s = gLiveS; tag = "LIVE"; }
  else if (gCndG <= 2 && gCndAt && now - gCndAt < 600000u) { g = gCndG; s = gCndS; tag = "CHECK"; }
  else if (gLastG <= 2 && gLastGAt && now - gLastGAt < 600000u) { g = gLastG; s = gLastS; tag = "LAST"; }
  static uint16_t pKey = 0xFFFF; static const char* pTag = nullptr;
  const uint16_t key = (uint16_t)((g << 8) | s);
  if (!force && key == pKey && tag == pTag) return;
  pKey = key; pTag = tag;
  const uint16_t col = g == 0 ? TFT_GREEN : g == 1 ? TFT_YELLOW : g == 2 ? TFT_RED : TFT_DARKGREY;
  M5.Display.startWrite();
  M5.Display.fillRect(240, 0, 80, 135, TFT_BLACK);
  M5.Display.drawFastVLine(241, 4, 127, 0x2945);
  M5.Display.setTextPadding(0); M5.Display.setTextDatum(top_center);
  M5.Display.setFont(&fonts::Font2); M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
  M5.Display.drawString(tag, 281, 8);
  char t[8];
  if (g <= 2) snprintf(t, sizeof(t), "%u", (unsigned)s); else strcpy(t, g == 4 ? "..." : "--");
  M5.Display.setFont(&fonts::Font4); M5.Display.setTextSize(s >= 100 && g <= 2 ? 1.0f : 1.4f);
  M5.Display.setTextColor(col, TFT_BLACK); M5.Display.setTextDatum(middle_center);
  M5.Display.drawString(t, 281, 62);
  M5.Display.setTextSize(1);
  M5.Display.setFont(&fonts::Font2);
  M5.Display.drawString(g == 0 ? "GOOD" : g == 1 ? "FAIR" : g == 2 ? "CHECK" : g == 4 ? "MEASURING" : "", 281, 104);
  M5.Display.endWrite();
}
// ---- pano graph: one point every 0.5 s, 120 points = 60 s, scale follows the values
static float gHist[120]; static uint8_t gHistN = 0, gHistAt = 0;
static void c3Graph(bool force) {
  static uint32_t last = 0;
  const uint32_t now = millis();
  bool add = now - last >= 500;
  if (add) {
    last = now;
    const float hz = (sBig[0] >= '0' && sBig[0] <= '9') ? (float)atof(sBig) : 0.0f;
    gHist[gHistAt] = hz; gHistAt = (uint8_t)((gHistAt + 1) % 120); if (gHistN < 120) ++gHistN;
  }
  if (!add && !force) return;
  float lo = 1e9f, hi = 0;
  for (int i = 0; i < gHistN; ++i) { const float v = gHist[i]; if (v > 0) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  M5.Display.startWrite();
  M5.Display.fillRect(0, C3_GY, 320, C3_GH, TFT_BLACK);
  M5.Display.drawRect(0, C3_GY, 320, C3_GH, 0x2945);
  M5.Display.setFont(&fonts::Font0); M5.Display.setTextPadding(0); M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setTextDatum(top_left); M5.Display.drawString("60 s", 4, C3_GY + 3);
  if (hi > 0) {
    float mid = (lo + hi) / 2, half = (hi - lo) / 2;
    if (half < mid * 0.02f) half = mid * 0.02f;          // at least +-2 %: a steady motor stays a flat line
    if (half < 2) half = 2;
    lo = mid - half * 1.15f; hi = mid + half * 1.15f;
    char t[16];
    M5.Display.setTextDatum(top_right); snprintf(t, sizeof(t), "%.0f", hi); M5.Display.drawString(t, 316, C3_GY + 3);
    M5.Display.setTextDatum(bottom_right); snprintf(t, sizeof(t), "%.0f", lo); M5.Display.drawString(t, 316, C3_GY + C3_GH - 3);
    int px = -1, py = 0;
    for (int k = 0; k < gHistN; ++k) {
      const int idx = (gHistAt + 120 - gHistN + k) % 120;
      const float v = gHist[idx];
      const int x = 2 + (120 - gHistN + k) * 316 / 119;
      if (v <= 0) { px = -1; continue; }
      int y = C3_GY + C3_GH - 3 - (int)((v - lo) / (hi - lo) * (C3_GH - 6));
      if (y < C3_GY + 2) y = C3_GY + 2; if (y > C3_GY + C3_GH - 3) y = C3_GY + C3_GH - 3;
      if (px >= 0) { M5.Display.drawLine(px, py, x, y, TFT_ORANGE); M5.Display.drawLine(px, py + 1, x, y + 1, TFT_ORANGE); }
      else M5.Display.drawPixel(x, y, TFT_ORANGE);
      px = x; py = y;
    }
  }
  M5.Display.endWrite();
}
static void scrSetup() {
  gScr.setColorDepth(16);
  gScr.setPsram(true);
  gScr.createSprite(240, 135);
  gScr.fillSprite(TFT_BLACK);
  asm volatile("" :: "r"(kBoardTag));                   // keeps "PCBOARD=C3" in the file (the linker drops unused data)
  gScrShadow = (uint16_t*)heap_caps_malloc(240 * 135 * 2, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!gScrShadow) gScrShadow = (uint16_t*)heap_caps_malloc(240 * 135 * 2, MALLOC_CAP_8BIT);
  M5.Display.fillScreen(TFT_BLACK);
  M5.setTouchButtonHeight(240 - C3_BY);                  // bottom band: left third = A, middle = B (M5Unified)
  drawTouchButtons();
  gScrAll = true;
}
// Copies changed lines of the 240x135 picture to the screen (1:1, top left) and keeps the side panels. At most every 40 ms.
static void scrFlush(bool force) {
  static uint32_t last = 0;
  const uint32_t now = millis();
  if (!force && now - last < 40) return;
  last = now;
  const uint16_t* src = (const uint16_t*)gScr.getBuffer();
  if (!src) return;
  bool started = false;
  for (int r = 0; r < 135; ++r) {
    const uint16_t* p = src + r * 240;
    if (!gScrAll && gScrShadow && memcmp(p, gScrShadow + r * 240, 480) == 0) continue;
    if (gScrShadow) memcpy(gScrShadow + r * 240, p, 480);
    if (!started) { M5.Display.startWrite(); started = true; }
    M5.Display.pushImage(0, r, 240, 1, (const lgfx::swap565_t*)p);
  }
  if (started) M5.Display.endWrite();
  // side panels only on the measuring screen (not while locked or updating)
  static bool panels = false;
  const bool want = gActivated && !ota::busy();
  if (want != panels) {
    panels = want;
    if (!want) { M5.Display.fillRect(240, 0, 80, 135, TFT_BLACK); M5.Display.fillRect(0, C3_GY, 320, C3_GH, TFT_BLACK); }
    else { c3Score(true); c3Graph(true); }
  } else if (panels) { c3Score(gScrAll); c3Graph(gScrAll); }
  gScrAll = false;
}
#else
static void scrFlush(bool) {}
#endif
"""
rep('''// ============================================================================ setup / loop''', screen + '''
// ============================================================================ setup / loop''')
open(ino, 'w', encoding='utf-8').write(s)

# pano_ota.h: CoreS3 takes only files with the CoreS3 tag; other builds refuse CoreS3 files
o = open(ota, encoding='utf-8').read()
a = '''static void hashStart() { mbedtls_sha256_init(&shaCtx); mbedtls_sha256_starts(&shaCtx, 0); }
static void hashAdd(const uint8_t* p, size_t n) { mbedtls_sha256_update(&shaCtx, p, n); }'''
b = '''// Board tag: CoreS3 firmware files contain "PCBOARD=C3". The needle is kept XOR-ed so that only a
// CoreS3 build has the plain text (a stick build must not look like a CoreS3 file).
static const uint8_t kTagX[10] = { 'P' ^ 0x5A, 'C' ^ 0x5A, 'B' ^ 0x5A, 'O' ^ 0x5A, 'A' ^ 0x5A, 'R' ^ 0x5A, 'D' ^ 0x5A, '=' ^ 0x5A, 'C' ^ 0x5A, '3' ^ 0x5A };
static uint8_t tagPos = 0; static bool tagSeen = false;
static void tagScan(const uint8_t* p, size_t n) {
  for (size_t i = 0; i < n && !tagSeen; ++i) {
    if (p[i] == (uint8_t)(kTagX[tagPos] ^ 0x5A)) { if (++tagPos == 10) tagSeen = true; }
    else tagPos = (p[i] == (uint8_t)(kTagX[0] ^ 0x5A)) ? 1 : 0;
  }
}
#if defined(ARDUINO_M5STACK_CORES3)
static bool boardOk() { return tagSeen; }
#else
static bool boardOk() { return !tagSeen; }
#endif
static void hashStart() { mbedtls_sha256_init(&shaCtx); mbedtls_sha256_starts(&shaCtx, 0); tagPos = 0; tagSeen = false; }
static void hashAdd(const uint8_t* p, size_t n) { mbedtls_sha256_update(&shaCtx, p, n); tagScan(p, n); }'''
assert o.count(a) == 1; o = o.replace(a, b)
a = '''static void hashAdd(const uint8_t* p, size_t n) { SHA256_Update(&shaCtx, p, n); }'''
assert o.count(a) == 1; o = o.replace(a, a + '\nstatic bool boardOk() { return true; }')
a = '''      else if (!sigVerify(msg, sig)) fail(E_SIGN);'''
assert o.count(a) == 1; o = o.replace(a, a + '\n      else if (!boardOk()) fail(E_SIGN);                  // a file for the other kind of device')
open(ota, 'w', encoding='utf-8').write(o)
print('ok')
