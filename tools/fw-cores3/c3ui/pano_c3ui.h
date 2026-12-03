// pano_c3ui.h - CoreS3 touch screen in the style of the phone app (3.18). Only built for CoreS3 (PANO_C3).
// Home (pick what to do) -> 파노 측정 / 길들이기 (+ editor, presets) / 전원공급기 / 설정. Works without a phone.
// Drawn on one 320x240 picture (PSRAM) with Pretendard fonts (pano_c3fonts.h, SIL OFL), pushed ~6 times a second.
// Back: the "‹" at the top left or a swipe to the right. Lists scroll with a vertical drag.
#pragma once
#include "pano_c3fonts.h"

namespace c3ui {

// ------------------------------------------------------------------ look (same tones as the app)
static constexpr uint16_t RGB(uint8_t r, uint8_t g, uint8_t b) { return (uint16_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)); }
static const uint16_t BG = RGB(0x0b, 0x0b, 0x0c), CARD = RGB(0x16, 0x16, 0x18), CARD2 = RGB(0x1f, 0x1f, 0x22), LINE = RGB(0x2a, 0x2a, 0x2e),
                      INK = RGB(0xf1, 0xf1, 0xf1), MUTE = RGB(0x8d, 0x8d, 0x93), ACC = RGB(0xf7, 0x67, 0x07), GOOD = RGB(0x51, 0xcf, 0x66),
                      WARN = RGB(0xfc, 0xc4, 0x19), BAD = RGB(0xe0, 0x31, 0x31), OKBG = RGB(0x2b, 0x8a, 0x3e), DIS = RGB(0x4a, 0x4a, 0x50);

static lgfx::PointerWrapper wL, wM, wT, wN18, wN30, wN40, wN56;
static lgfx::VLWfont fL, fM, fT, fN18, fN30, fN40, fN56;
static bool fontsOk = false;
static void loadFonts() {
  struct { lgfx::PointerWrapper* w; lgfx::VLWfont* f; const uint8_t* d; size_t n; } t[] = {
    { &wL, &fL, FONT_L, sizeof(FONT_L) }, { &wM, &fM, FONT_M, sizeof(FONT_M) }, { &wT, &fT, FONT_T, sizeof(FONT_T) },
    { &wN18, &fN18, FONT_N18, sizeof(FONT_N18) }, { &wN30, &fN30, FONT_N30, sizeof(FONT_N30) },
    { &wN40, &fN40, FONT_N40, sizeof(FONT_N40) }, { &wN56, &fN56, FONT_N56, sizeof(FONT_N56) } };
  fontsOk = true;
  for (auto& e : t) { e.w->set(e.d, e.n); if (!e.f->loadFont(e.w)) fontsOk = false; }
}

static M5Canvas* cv = nullptr;
#define C (*cv)
static const int W = 320, H = 240;

// ------------------------------------------------------------------ touch targets (filled while drawing)
struct Hit { int16_t x, y, w, h; uint8_t id; int16_t arg; };
static Hit hits[48]; static int nHits = 0;
static void hit(int x, int y, int w, int h, uint8_t id, int arg = 0) { if (nHits < 48) hits[nHits++] = { (int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h, id, (int16_t)arg }; }

// ------------------------------------------------------------------ drawing helpers
static void font(lgfx::VLWfont& f) { C.setFont(&f); C.setTextSize(1); }
static void text(const char* s, int x, int y, lgfx::VLWfont& f, uint16_t col, textdatum_t d = top_left) {
  font(f); C.setTextColor(col); C.setTextDatum(d); C.drawString(s, x, y);
}
static int tw(const char* s, lgfx::VLWfont& f) { font(f); return C.textWidth(s); }
static void card(int x, int y, int w, int h, uint16_t bg = CARD) { C.fillRoundRect(x, y, w, h, 6, bg); C.drawRoundRect(x, y, w, h, 6, LINE); }
static void chip(int x, int y, const char* s, bool on, uint16_t bg = 0) {   // returns nothing; right-aligned callers pass x already moved
  const int w = tw(s, fL) + 14;
  if (bg) C.fillRoundRect(x, y, w, 18, 3, bg);
  else if (on) C.fillRoundRect(x, y, w, 18, 3, INK);
  else C.drawRoundRect(x, y, w, 18, 3, LINE);
  text(s, x + 7, y + 9, fL, on && !bg ? BG : bg ? INK : RGB(0xc9, 0xc9, 0xcd), middle_left);
}
static int chipW(const char* s) { return tw(s, fL) + 14; }
static void button(int x, int y, int w, int h, const char* s, uint16_t bg, uint16_t fg, uint8_t id, int arg = 0, bool on = true, lgfx::VLWfont* f = nullptr) {
  C.fillRoundRect(x, y, w, h, 5, on ? bg : CARD2);
  if (!on || bg == CARD2 || bg == CARD) C.drawRoundRect(x, y, w, h, 5, LINE);
  text(s, x + w / 2, y + h / 2 + 1, f ? *f : fT, on ? fg : DIS, middle_center);
  if (on) hit(x, y, w, h, id, arg);
}
// Korean text in lines (cut at spaces, or at a whole letter when a word is too long)
static int wrap(const char* s, int x, int y, int maxW, int lineH, int maxLines, lgfx::VLWfont& f, uint16_t col) {
  font(f); C.setTextColor(col); C.setTextDatum(top_left);
  char line[160]; int ln = 0;
  for (; ln < maxLines && *s; ++ln) {
    size_t n = 0, ok = 0;
    while (s[n]) {
      size_t k = n + 1; while (s[k] && ((uint8_t)s[k] & 0xC0) == 0x80) ++k;
      if (k >= sizeof(line)) break;
      memcpy(line, s, k); line[k] = 0;
      if (C.textWidth(line) > maxW) break;
      n = k; if (s[n] == ' ' || s[n] == 0) ok = n;
    }
    if (!s[n]) ok = n; else if (!ok || ln == maxLines - 1) ok = n;
    if (!ok) break;
    memcpy(line, s, ok); line[ok] = 0; C.drawString(line, x, y + ln * lineH);
    s += ok; while (*s == ' ') ++s;
  }
  return ln;
}

// ------------------------------------------------------------------ state
enum Scr : uint8_t { HOME, MEAS, BREAK, EDIT, PSU, SETS };
static Scr scr = HOME;
static int scroll = 0, scrollMax = 0;                       // list screens
enum Mod : uint8_t { M_NONE, M_PICK, M_STEP, M_ASK };
static Mod mod = M_NONE;
static uint8_t modFor = 0; static int modArg = 0;
static char mTitle[48], mSub[96]; static char mOpt[6][40], mOptR[6][40]; static int mN = 0, mSel = 0;
static float mVal = 0, mMin = 0, mMax = 0, mStep = 0; static uint8_t mDec = 1; static char mUnit[12];
static char mOk[16];
static char toastTxt[64] = ""; static uint32_t toastAt = 0;
static void toast(const char* t) { strncpy(toastTxt, t, sizeof(toastTxt) - 1); toastTxt[sizeof(toastTxt) - 1] = 0; toastAt = millis(); }

// touch ids
enum : uint8_t { H_NONE, H_BACK, H_TILE, H_MODE, H_RANGE, H_MAX, H_BSTART, H_BPRE, H_BEDIT, H_BDIR, H_ROW, H_ESAVE, H_EADD, H_EDEL,
                 H_PV, H_PI, H_POUT, H_PDIR, H_MOPT, H_MMINUS, H_MPLUS, H_MOK, H_MCANCEL, H_MOUT, H_MSHIELD };

// pano history for the graph (every 0.5 s, 60 s)
static float hist[120]; static uint8_t histN = 0, histAt = 0; static uint32_t histT = 0;
static float liveNow() { return (sBig[0] >= '0' && sBig[0] <= '9') ? (float)atof(sBig) : 0.0f; }

// ------------------------------------------------------------------ break-in editor (a program like the app's)
static rmt::Prog ed; static int edSlot = 0; static bool edDirty = false;
static void edDefault() { ed = {}; ed.amp = 3; ed.chk = 3; ed.target = 360; ed.tgtOn = true; ed.rep = 20; ed.rest = 15; ed.ns = 1; ed.st[0] = { 2.0f, 120, 0, 30 }; }
static void edFrom(const char* p) { if (!p || !p[0] || !rmt::parseInto(p, ed)) edDefault(); }
static void edTo(char* o, size_t n) {                     // "a=3;c=3;t=360;o=1;r=20;e=15;s=2,120,0,30|..."
  int k = snprintf(o, n, "a=%.2g;c=%.2g;t=%.0f;o=%d;r=%u;e=%u;s=", ed.amp, ed.chk, ed.target, ed.tgtOn ? 1 : 0, (unsigned)ed.rep, (unsigned)ed.rest);
  for (int i = 0; i < ed.ns && k < (int)n - 24; ++i) k += snprintf(o + k, n - k, "%s%.2g,%u,%u,%u", i ? "|" : "", ed.st[i].v, (unsigned)ed.st[i].sec, (unsigned)ed.st[i].dir, (unsigned)ed.st[i].cool);
}
static void presetPut(int slot, const char* p) {
  if (slot < 0 || slot > 2) return;
  while (rmt::nPre <= slot) { rmt::presets[rmt::nPre][0] = 0; ++rmt::nPre; }
  strncpy(rmt::presets[slot], p, sizeof(rmt::presets[0]) - 1); rmt::presets[slot][sizeof(rmt::presets[0]) - 1] = 0;
  char k[4] = { 'r', 'p', (char)('0' + slot), 0 }; prefs.putString(k, rmt::presets[slot]);
  rmt::selPre = slot;
}
static const char* dirName(int d) { return d == 1 ? "역" : d == 2 ? "번갈아" : "정"; }
static void fmtTime(char* o, size_t n, unsigned s) { if (s >= 60) { if (s % 60) snprintf(o, n, "%u분 %u초", s / 60, s % 60); else snprintf(o, n, "%u분", s / 60); } else snprintf(o, n, "%u초", s); }

// ------------------------------------------------------------------ PSU (manual) state
static float psV = 3.0f, psI = 3.0f; static uint32_t dirAt = 0; static int dirTo = -1; static bool dirWasOn = false;

// ------------------------------------------------------------------ modals
static void openPick(uint8_t forId, int arg, const char* title, const char* sub, int n, int sel) {
  mod = M_PICK; modFor = forId; modArg = arg; mN = n; mSel = sel;
  strncpy(mTitle, title, sizeof(mTitle) - 1); mTitle[sizeof(mTitle) - 1] = 0; strncpy(mSub, sub ? sub : "", sizeof(mSub) - 1); mSub[sizeof(mSub) - 1] = 0;
}
static void openStep(uint8_t forId, int arg, const char* title, float v, float mn, float mx, float st, uint8_t dec, const char* unit) {
  mod = M_STEP; modFor = forId; modArg = arg; mVal = v; mMin = mn; mMax = mx; mStep = st; mDec = dec;
  strncpy(mTitle, title, sizeof(mTitle) - 1); mTitle[sizeof(mTitle) - 1] = 0; strncpy(mUnit, unit, sizeof(mUnit) - 1); mUnit[sizeof(mUnit) - 1] = 0;
}
static void openAsk(uint8_t forId, int arg, const char* title, const char* sub, const char* ok) {
  mod = M_ASK; modFor = forId; modArg = arg;
  strncpy(mTitle, title, sizeof(mTitle) - 1); mTitle[sizeof(mTitle) - 1] = 0; strncpy(mSub, sub, sizeof(mSub) - 1); mSub[sizeof(mSub) - 1] = 0;
  strncpy(mOk, ok, sizeof(mOk) - 1); mOk[sizeof(mOk) - 1] = 0;
}
static void setOpt(int i, const char* l, const char* r) { strncpy(mOpt[i], l, sizeof(mOpt[0]) - 1); mOpt[i][sizeof(mOpt[0]) - 1] = 0; strncpy(mOptR[i], r ? r : "", sizeof(mOptR[0]) - 1); mOptR[i][sizeof(mOptR[0]) - 1] = 0; }

// row ids for settings / editor (what a tap on a row edits)
// ------------------------------------------------------------------ screen direction (auto from the accelerometer)
// rotMode 0 auto, 1 power switch at the top (rotation 2), 2 power switch at the bottom (rotation 0); prefs "c3rot".
// Auto: the screen's up-down axis (BMI270 Y, ROT_Y_SIGN) must lean more than 0.6 g the same way for 2.5 s; flat on a
// table or in a run (break-in, DPS output on) it keeps the direction it has. Unsure = rotation 2 (stand, power on top).
static const float ROT_Y_SIGN = 1.0f;                  // +g on Y when standing with the power switch at the bottom (rotation 0)
static uint8_t rotMode = 0;
static float gravX = 0, gravY = 0, gravZ = 0;
static void applyRot(uint8_t r) {
  if (gRot == r) return;
  gRot = r; M5.Display.setRotation(r);
  if (Serial) Serial.printf("ROT %u (grav %.2f %.2f %.2f)\n", r, gravX, gravY, gravZ);
}
static void rotStep(uint32_t now) {
  static uint32_t at = 0, since = 0; static uint8_t want = 255;
  if (now - at < 250) return; at = now;
  if (rotMode) { applyRot(rotMode == 1 ? 2 : 0); return; }
  const uint32_t head = accHead.load(std::memory_order_acquire);
  if (!imuAddr || !accRing || head < 300) return;
  const uint32_t mask = accCap - 1; int32_t sx = 0, sy = 0, sz = 0;
  for (uint32_t k = head - 256; k != head; ++k) { const int16_t* d = accRing + (size_t)(k & mask) * 3; sx += d[0]; sy += d[1]; sz += d[2]; }
  gravX = sx / 256.0f / IMU_LSB_PER_G; gravY = sy / 256.0f / IMU_LSB_PER_G; gravZ = sz / 256.0f / IMU_LSB_PER_G;
  if (rmt::running || (rmt::dps::ready() && rmt::dps::get().on)) { want = 255; return; }
  const float y = gravY * ROT_Y_SIGN;
  const uint8_t w = (fabsf(y) > 0.6f && fabsf(y) > fabsf(gravX)) ? (y > 0 ? 0 : 2) : 255;
  if (w == 255 || w == gRot) { want = 255; return; }
  if (w != want) { want = w; since = now; return; }
  if (now - since >= 2500) { applyRot(w); want = 255; }
}
static const char* rotName() { return rotMode == 1 ? "전원 스위치 위" : rotMode == 2 ? "전원 스위치 아래" : "자동"; }

enum : uint8_t { R_MODE = 1, R_RANGE, R_BRIGHT, R_DIM, R_OFF, R_WIFI, R_REMOTE, R_INFO, R_POWER, R_ROT,
                 E_SLOT = 20, E_STAGE, E_AMP, E_CHK, E_TGTON, E_TGT, E_REP, E_REST, E_V, E_SEC, E_DIR, E_COOL, E_DEL, P_V, P_I };

static const char* modeName(int m) { return m == MODE_VIB ? "진동" : m == MODE_MIC ? "소리" : "진동+소리"; }
static void pickMode() { openPick(R_MODE, 0, "측정 모드", "보통은 진동+소리가 가장 정확해요", 3, gMode == MODE_BOTH ? 0 : gMode == MODE_VIB ? 1 : 2);
  setOpt(0, "진동+소리", "추천"); setOpt(1, "진동", "소리가 시끄러운 곳"); setOpt(2, "소리", "스틱을 못 댈 때"); }
static void pickRange() { openPick(R_RANGE, 0, "측정 범위", "빠른 모터는 AUTO나 WIDE를 쓰세요", 3, gRange == RANGE_AUTO ? 0 : gRange == RANGE_WIDE ? 1 : 2);
  setOpt(0, "AUTO", "200–800 Hz"); setOpt(1, "WIDE", "40–800 Hz"); setOpt(2, "LOW", "40–260 Hz · 느린 모터만"); }

// stage editor: modArg = stage index; a pick of what to change
static int stageSel = 0;
static void openStage(int i) {
  stageSel = i; char a[40], b[40], c2[40], d[40], t[24];
  snprintf(a, sizeof(a), "%.1f V", ed.st[i].v); fmtTime(t, sizeof(t), ed.st[i].sec); snprintf(b, sizeof(b), "%s", t);
  snprintf(c2, sizeof(c2), "%s", dirName(ed.st[i].dir)); fmtTime(t, sizeof(t), ed.st[i].cool); snprintf(d, sizeof(d), "%s", ed.st[i].cool ? t : "없음");
  char ttl[24]; snprintf(ttl, sizeof(ttl), "%d구간", i + 1);
  openPick(E_STAGE, i, ttl, "고칠 것을 누르세요", ed.ns > 1 ? 5 : 4, -1);
  setOpt(0, "전압", a); setOpt(1, "시간", b); setOpt(2, "방향", c2); setOpt(3, "쿨링", d); if (ed.ns > 1) setOpt(4, "이 구간 지우기", "");
}

// ------------------------------------------------------------------ actions
static void applyBright(int pct) { const int v = 10 + (pct * 245) / 100; applySetting(1, v); }
static int brightPct() { return (int)((gBright - 10) * 100 / 245 + 0.5f); }

static void psuDir(int d) {                               // direction with the motor stopped first (like the app)
  if (rmt::running) { toast("길들이기 중엔 못 바꿔요"); return; }
  if (gDir == d) return;
  const auto s = rmt::dps::get();
  dirWasOn = s.on && rmt::dps::ready();
  if (dirWasOn) { rmt::dps::out(false); dirAt = millis(); dirTo = d; toast("모터를 멈추고 방향을 바꿔요"); }
  else rmt::reqDir = d;
}
static void dirStep(uint32_t now) {
  if (dirTo < 0 || now - dirAt < 1000) return;
  rmt::reqDir = dirTo; dirTo = -1;
  if (dirWasOn) { dirWasOn = false; dirAt = now; dirTo = -2; }   // turn back on a bit later
}
static void dirStep2(uint32_t now) { if (dirTo == -2 && now - dirAt > 300) { dirTo = -1; rmt::dps::out(true); } }

static void startEdited() {
  char p[420]; edTo(p, sizeof(p));
  rmt::Prog chk; if (!rmt::parseInto(p, chk)) { toast("설정 값이 잘못됐어요"); return; }
  if (!rmt::dps::ready()) { toast(rmt::dps::pcSeen ? "PC 선을 빼고 전원공급기를 꽂아 주세요" : "전원공급기가 연결돼 있지 않아요"); return; }
  if (rmt::dps::get().on && dirTo == -1) rmt::dps::out(false);
  presetPut(edSlot, p);
  rmt::startRun(p);
}

static void onModal(int i) {                              // a choice in a pick / ok in a step or ask
  const uint8_t f = modFor; mod = M_NONE;
  switch (f) {
    case R_ROT: rotMode = (uint8_t)i; prefs.putUChar("c3rot", rotMode); toast(rotName()); break;
    case R_MODE: { const PanoMode m = i == 0 ? MODE_BOTH : i == 1 ? MODE_VIB : MODE_MIC; if (m != gMode) applyMode(m); toast(i == 0 ? "진동+소리로 재요" : i == 1 ? "진동으로 재요" : "소리로 재요"); } break;
    case R_RANGE: { const PanoRange r = i == 0 ? RANGE_AUTO : i == 1 ? RANGE_WIDE : RANGE_LOW; if (r != gRange) applyRange(r); toast(r == RANGE_LOW ? "LOW: 260 Hz보다 빠르면 절반 값이 나와요" : "범위를 바꿨어요"); } break;
    case R_BRIGHT: applyBright(i == 0 ? 20 : i == 1 ? 40 : i == 2 ? 60 : i == 3 ? 80 : 100); break;
    case R_DIM: applySetting(6, i == 0 ? 30 : i == 1 ? 60 : i == 2 ? 300 : 0); break;
    case R_OFF: applySetting(7, i == 0 ? 10 : i == 1 ? 30 : i == 2 ? 60 : 0); break;
    case R_POWER: powerOffNow(); break;
    case E_SLOT: if (i >= 0 && i < 3) { edSlot = i; edFrom(i < rmt::nPre ? rmt::presets[i] : ""); edDirty = false; scroll = 0; } break;
    case E_STAGE: {
      const int s = modArg;
      if (i == 0) openStep(E_V, s, "구간 전압", ed.st[s].v, 0.3f, 12.0f, 0.1f, 1, "V");
      else if (i == 1) openStep(E_SEC, s, "구간 시간", ed.st[s].sec, 5, 3600, 5, 0, "초");
      else if (i == 2) { openPick(E_DIR, s, "방향", "번갈아: 사이클마다 정·역을 바꿔요", 3, ed.st[s].dir); setOpt(0, "정방향", ""); setOpt(1, "역방향", "릴레이 필요"); setOpt(2, "번갈아", "릴레이 필요"); }
      else if (i == 3) openStep(E_COOL, s, "쿨링 (출력 끄고 쉬기)", ed.st[s].cool, 0, 3600, 5, 0, "초");
      else if (i == 4) openAsk(E_DEL, s, "구간 지우기", "이 구간을 지울까요?", "지우기");
    } break;
    case E_DIR: ed.st[modArg].dir = (uint8_t)i; edDirty = true; break;
    case E_DEL: { const int s = modArg; for (int k = s; k < ed.ns - 1; ++k) ed.st[k] = ed.st[k + 1]; ed.ns--; edDirty = true; } break;
    case E_TGTON: ed.tgtOn = i == 0; edDirty = true; break;
    default: break;
  }
}
static void onStepOk() {
  const uint8_t f = modFor; const int a = modArg; const float v = mVal; mod = M_NONE;
  switch (f) {
    case E_V: ed.st[a].v = v; break;
    case E_SEC: ed.st[a].sec = (uint16_t)v; break;
    case E_COOL: ed.st[a].cool = (uint16_t)v; break;
    case E_AMP: ed.amp = v; break;
    case E_CHK: ed.chk = v; break;
    case E_TGT: ed.target = v; break;
    case E_REP: ed.rep = (uint16_t)v; break;
    case E_REST: ed.rest = (uint16_t)v; break;
    case P_V: psV = v; if (rmt::dps::ready()) rmt::dps::setV(psV); return;
    case P_I: psI = v; if (rmt::dps::ready()) rmt::dps::setI(psI); return;
  }
  edDirty = true;
}

// ------------------------------------------------------------------ screens
static void statusBar(const char* title, bool back) {
  int x = 8;
  if (back) { C.fillRoundRect(2, 1, 40, 20, 4, BG); text("‹", 10, 11, fT, INK, middle_left); text(title, 24, 11, fM, INK, middle_left); hit(0, 0, 130, 24, H_BACK); }
  else { char t[32]; snprintf(t, sizeof(t), "파노체크 · %.4s", gDevId); text(t, x, 11, fL, MUTE, middle_left); }
  // right side: app, remote, Wi-Fi, battery
  int r = W - 8; char b[12];
  if (gBatt >= 0) snprintf(b, sizeof(b), "%d%%", gBatt); else strcpy(b, "--%");
  text(b, r, 11, fL, MUTE, middle_right); r -= tw(b, fL) + 8;
  if (rmt::enabled()) {
    const uint8_t ns = rmt::netState; const int rs = ns >= 2 ? WiFi.RSSI() : -127;
    const int bars = ns < 2 ? 0 : rs >= -55 ? 4 : rs >= -67 ? 3 : rs >= -78 ? 2 : 1;
    for (int k = 0; k < 4; ++k) { const int h = 3 + k * 2; C.fillRect(r - 22 + k * 5, 15 - h, 3, h, k < bars ? INK : LINE); }
    r -= 30;
    if (ns >= 3) { const char* s = ns == 3 ? "원격" : "원격 거절"; text(s, r, 11, fL, ns == 3 ? GOOD : BAD, middle_right); const int w2 = tw(s, fL); C.fillCircle(r - w2 - 6, 11, 3, ns == 3 ? GOOD : BAD); r -= w2 + 16; }
  }
  if (bleConn || usbLink) { const char* s = bleConn ? "앱 연결" : "USB 앱"; text(s, r, 11, fL, ACC, middle_right); C.fillCircle(r - tw(s, fL) - 6, 11, 3, ACC); }
}

static void drawHome() {
  statusBar("", false);
  const char* T[4] = { "파노 측정", "길들이기", "전원공급기", "설정" };
  char sub[4][48];
  const float hz = liveNow();
  if (hz > 0) snprintf(sub[0], 48, "%.1f Hz", hz); else snprintf(sub[0], 48, "%s · %s", modeName(gMode), kRanges[gRange].name);
  if (rmt::running) snprintf(sub[1], 48, "실행 중 · 사이클 %d/%d", (int)rmt::kCyc + 1 > rmt::prog.rep ? rmt::prog.rep : (int)rmt::kCyc + 1, rmt::prog.rep);
  else snprintf(sub[1], 48, "프리셋 %d개", rmt::nPre);
  const auto s = rmt::dps::get();
  if (rmt::dps::ready()) snprintf(sub[2], 48, "%s · %.2f V", s.on ? "출력 켜짐" : "출력 꺼짐", s.v);
  else snprintf(sub[2], 48, "%s", rmt::dps::pcSeen ? "PC에 연결됨" : "연결 안 됨");
  snprintf(sub[3], 48, "범위 · 밝기 · 와이파이");
  for (int i = 0; i < 4; ++i) {
    const int x = 8 + (i % 2) * 156, y = 26 + (i / 2) * 106, w = 148, h = 98;
    const bool hot = (i == 1 && rmt::running) || (i == 2 && rmt::dps::ready() && s.on);
    card(x, y, w, h, CARD);
    if (hot) C.fillRoundRect(x + 1, y + 1, 4, h - 2, 2, ACC);
    text(T[i], x + 14, y + 16, fT, INK);
    if (i == 0 && hz > 0) { font(fN30); C.setTextColor(INK); C.setTextDatum(bottom_left); char n[16]; snprintf(n, sizeof(n), "%.1f", hz); C.drawString(n, x + 14, y + h - 10); text("Hz", x + 18 + tw(n, fN30), y + h - 14, fM, MUTE, bottom_left); }
    else wrap(sub[i], x + 14, y + h - 40, w - 24, 17, 2, fM, i == 1 && rmt::running ? ACC : MUTE);
    hit(x, y, w, h, H_TILE, i);
  }
}

static void drawMeas() {
  statusBar("파노 측정", true);
  const float hz = liveNow(); const uint32_t now = millis();
  card(8, 24, 304, 112);
  text("파노", 18, 32, fL, MUTE);
  // chips (tap = change)
  int cx = 302; const char* rn = rangeName(); cx -= chipW(rn); chip(cx, 29, rn, false, gRange == RANGE_LOW && !winOn() ? BAD : 0); hit(cx - 4, 24, chipW(rn) + 8, 28, H_RANGE);
  cx -= chipW(modeName(gMode)) + 5; chip(cx, 29, modeName(gMode), false); hit(cx - 4, 24, chipW(modeName(gMode)) + 8, 28, H_MODE);
  char t[48];
  font(fN56); C.setTextDatum(baseline_left); C.setTextColor(hz > 0 ? INK : DIS);
  if (hz > 0) snprintf(t, sizeof(t), "%.1f", hz); else strcpy(t, "---.-");
  C.drawString(t, 16, 104);
  text("Hz", 22 + tw(t, fN56), 103, fT, MUTE, baseline_left);
  // bottom line: rpm, max (tap = clear) ... status
  if (hz > 0) snprintf(t, sizeof(t), "%ld rpm", (long)lroundf(hz * 60)); else strcpy(t, "- rpm");
  { char m[24]; if (gMaxHz > 0) snprintf(m, sizeof(m), " · 최고 %.1f", gMaxHz); else m[0] = 0; strncat(t, m, sizeof(t) - strlen(t) - 1); }
  text(t, 18, 125, fL, MUTE, middle_left); if (gMaxHz > 0) hit(8, 112, 170, 24, H_MAX);
  // status in Korean
  const char* st = sStatus; const char* ko = "";
  if (!st[0]) ko = hz > 0 ? "측정 중" : "모터를 기다려요";
  else if (!strncmp(st, "WAIT", 4) || !strncmp(st, "HOLD ON", 7)) ko = "모터를 기다려요";
  else if (!strncmp(st, "HOLD", 4)) ko = "멈춤 · 마지막 값";
  else if (!strncmp(st, "READING", 7) || !strncmp(st, "MEASURING", 9)) ko = "재는 중";
  else if (!strncmp(st, "NO MOTOR SOUND", 14)) ko = "소리가 안 들려요";
  else if (!strncmp(st, "VIB ONLY", 8)) ko = "진동으로만 쟀어요";
  else if (!strncmp(st, "NO IMU", 6) || !strncmp(st, "IMU", 3)) ko = "진동 센서 오류";
  else if (!strncmp(st, "NO MIC", 6) || !strncmp(st, "MIC:", 4)) ko = "마이크 오류";
  else if (!strncmp(st, "MATCH?", 6) || !strncmp(st, "MIC WEAK", 8) || !strncmp(st, "CLOSE", 5)) ko = "소리가 약해요";
  else ko = "측정 중";
  text(ko, 302, 125, fL, MUTE, middle_right);
  // score
  uint8_t g = 255, sc = 0;
  if (liveScoreOn()) { g = gLiveG; sc = gLiveS; } else if (gCndG <= 2 && gCndAt && now - gCndAt < 600000u) { g = gCndG; sc = gCndS; } else if (gLastG <= 2 && gLastGAt && now - gLastGAt < 600000u) { g = gLastG; sc = gLastS; }
  const bool psu = rmt::dps::ready();
  const int y2 = 142, h2 = 66;
  card(8, y2, 96, h2);
  text("점수", 17, y2 + 9, fL, MUTE);
  if (g <= 2) { text(g == 0 ? "좋음" : g == 1 ? "보통" : "점검", 96, y2 + 9, fL, g == 0 ? GOOD : g == 1 ? WARN : BAD, top_right); snprintf(t, sizeof(t), "%u", sc); text(t, 16, y2 + h2 - 8, fN30, INK, bottom_left); }
  else text(g == 4 ? "재는 중" : "앱 연결 때", 17, y2 + h2 - 14, fL, DIS, bottom_left);
  // graph
  card(110, y2, 202, h2);
  text("최근 60초", 119, y2 + 9, fL, MUTE);
  float lo = 1e9f, hi = 0; for (int i = 0; i < histN; ++i) { const float v = hist[i]; if (v > 0) { lo = fminf(lo, v); hi = fmaxf(hi, v); } }
  if (hi > 0) {
    snprintf(t, sizeof(t), "%.0f–%.0f", lo, hi); text(t, 304, y2 + 9, fL, MUTE, top_right);
    float mid = (lo + hi) / 2, half = fmaxf((hi - lo) / 2, fmaxf(mid * 0.02f, 2.0f)) * 1.15f;
    const int gx = 116, gy = y2 + 28, gw = 190, gh = 32; int px = -1, py = 0;
    for (int k = 0; k < histN; ++k) {
      const float v = hist[(histAt + 120 - histN + k) % 120]; const int x = gx + (120 - histN + k) * gw / 119;
      if (v <= 0) { px = -1; continue; }
      int y = gy + gh - (int)((v - (mid - half)) / (2 * half) * gh); y = y < gy ? gy : y > gy + gh ? gy + gh : y;
      if (px >= 0) { C.drawLine(px, py, x, y, ACC); C.drawLine(px, py + 1, x, y + 1, ACC); }
      px = x; py = y;
    }
  } else text("모터를 대면 그려져요", 119, y2 + 40, fL, DIS);
  if (psu) {                                              // supply line under the cards
    const auto s = rmt::dps::get(); snprintf(t, sizeof(t), "전원공급기 %.2f V · %.2f A%s", s.v, s.i, s.on ? "" : " · 출력 꺼짐");
    text(t, 160, 224, fL, MUTE, middle_center);
  } else text("칩을 누르면 모드·범위를 바꿔요", 160, 224, fL, DIS, middle_center);
}

static uint32_t armAt = 0;
static void drawBreak() {
  statusBar("길들이기", true);
  const auto s = rmt::dps::get(); const bool dr = rmt::dps::ready(); const uint32_t now = millis();
  char t[96];
  const bool run = rmt::running; const int ph = run ? (int)rmt::phase : 0;
  const rmt::Prog& P = run ? rmt::prog : ed;
  card(8, 24, 304, 92);
  static const char* const PH[] = { "대기", "길들이기", "쿨링", "파노 측정", "쉬는 중", "준비" };
  const uint16_t pc = !run ? CARD2 : ph == 1 ? ACC : ph == 2 ? RGB(0x22, 0x8b, 0xe6) : ph == 3 ? RGB(0x15, 0xaa, 0xbf) : DIS;
  chip(16, 31, PH[ph < 6 ? ph : 0], false, pc);
  if (run && ph == 1 && rmt::si >= 0) { const auto& x = rmt::steps[rmt::si]; snprintf(t, sizeof(t), "%d구간 · %s방향", x.g + 1, x.d == 2 ? (rmt::kCyc % 2 ? "역" : "정") : x.d ? "역" : "정"); }
  else if (run) t[0] = 0;
  else snprintf(t, sizeof(t), "P%d · %d구간", edSlot + 1, ed.ns);
  text(t, 22 + chipW(PH[ph < 6 ? ph : 0]), 40, fM, INK, middle_left);
  if (run) { const int kk = rmt::kCyc + (ph == 3 ? 0 : 1) > P.rep ? P.rep : rmt::kCyc + (ph == 3 ? 0 : 1); snprintf(t, sizeof(t), "사이클 %d / %d", kk, P.rep); text(t, 302, 40, fM, MUTE, middle_right); }
  else { snprintf(t, sizeof(t), "방향 %s", gDir ? "역" : "정"); const int w = chipW(t); chip(302 - w, 31, t, false); hit(302 - w - 4, 26, w + 8, 28, H_BDIR); }
  // pano + target
  const float hz = liveNow(); const bool fresh = hz > 0;
  font(fN40); C.setTextDatum(baseline_left); C.setTextColor(fresh ? INK : DIS);
  if (fresh) snprintf(t, sizeof(t), "%.1f", hz); else strcpy(t, "---.-");
  C.drawString(t, 16, 96); text("Hz", 21 + tw(t, fN40), 95, fM, MUTE, baseline_left);
  float best = 0; for (int j = 0; j < rmt::histN; ++j) best = fmaxf(best, rmt::histHz[j]);
  if (P.tgtOn) {
    snprintf(t, sizeof(t), "목표 %.0f Hz", P.target); text(t, 302, 64, fL, ACC, middle_right);
    const float base = best > 0 ? best : hz;
    if (base > 0) { if (base < P.target) snprintf(t, sizeof(t), "앞으로 %.1f Hz", P.target - base); else strcpy(t, "목표 도달"); text(t, 302, 82, fL, INK, middle_right); }
  } else { snprintf(t, sizeof(t), "%d회 반복", P.rep); text(t, 302, 64, fL, MUTE, middle_right); }
  float prog = 0;
  if (run) prog = P.tgtOn && best > 0 ? fminf(1.0f, best / P.target) : (float)rmt::kCyc / (P.rep ? P.rep : 1);
  C.fillRoundRect(16, 106, 288, 4, 2, LINE); if (prog > 0) C.fillRoundRect(16, 106, (int)(288 * prog), 4, 2, ACC);
  // three cells
  const long left = run && rmt::phaseEnd > now ? (long)((rmt::phaseEnd - now + 999) / 1000) : -1;
  for (int k = 0; k < 3; ++k) {
    const int x = 8 + k * 103; card(x, 121, 98, 44);
    text(k == 0 ? "전압" : k == 1 ? "전류" : "이번 구간", x + 9, 127, fL, MUTE);
    if (k == 0) { if (dr) snprintf(t, sizeof(t), "%.2f", s.v); else strcpy(t, "-"); }
    else if (k == 1) { if (dr) snprintf(t, sizeof(t), "%.2f", s.i); else strcpy(t, "-"); }
    else { if (left >= 0) snprintf(t, sizeof(t), "%ld:%02ld", left / 60, left % 60); else strcpy(t, "-"); }
    text(t, x + 9, 160, fN18, k == 1 && dr && s.cc ? ACC : INK, baseline_left);
    if (k < 2 && t[0] != '-') text(k == 0 ? "V" : "A", x + 13 + tw(t, fN18), 159, fL, MUTE, baseline_left);
  }
  // message / buttons
  if (rmt::msg[0] && (run || now - rmt::msgAt < 120000)) wrap(rmt::msg, 10, 170, 300, 16, 1, fL, rmt::msgGood ? GOOD : BAD);
  else if (!dr) text(rmt::dps::pcSeen ? "PC 선을 빼고 전원공급기를 USB-C에 꽂아 주세요" : "전원공급기를 USB-C에 꽂아 주세요", 10, 170, fL, WARN);
  else { char sm[80]; char p[420]; edTo(p, sizeof(p)); rmt::preSummary(p, sm, sizeof(sm)); text(sm, 10, 170, fL, MUTE); }
  if (run) button(8, 190, 150, 44, "정지", BAD, INK, H_BSTART, 0);
  else { const bool armed = armAt && now - armAt < 3000; button(8, 190, 150, 44, armed ? "한 번 더 누르면 시작" : "시작", armed ? ACC : OKBG, INK, H_BSTART, armed ? 1 : 0, dr, armed ? &fM : nullptr); if (!armed) armAt = 0; }
  button(164, 190, 72, 44, "편집", CARD2, INK, H_BEDIT, 0, !run, &fM);
  snprintf(t, sizeof(t), "P%d", edSlot + 1); button(242, 190, 70, 44, t, CARD2, INK, H_BPRE, 0, !run, &fM);
}

static int rowY(int i) { return 24 + i * 34 - scroll; }
static void row(int i, const char* l, const char* r, uint8_t id, int arg, uint16_t rc = 0, bool arrow = true) {
  const int y = rowY(i); if (y < 10 || y > H) return;
  text(l, 12, y + 15, fM, INK, middle_left);
  char b[64]; snprintf(b, sizeof(b), "%s%s", r, arrow && id ? " ›" : "");
  text(b, W - 12, y + 15, fL, rc ? rc : MUTE, middle_right);
  C.drawFastHLine(10, y + 32, W - 20, RGB(0x1d, 0x1d, 0x20));
  if (id && y + 30 > 24) hit(0, y, W, 33, H_ROW, (id << 8) | (arg & 0xFF));
}
static void listEnd(int n) { scrollMax = n * 34 + 24 - H + 8; if (scrollMax < 0) scrollMax = 0; if (scroll > scrollMax) scroll = scrollMax; }

static void drawEdit() {
  char t[64], r[64]; int i = 0;
  snprintf(t, sizeof(t), "P%d", edSlot + 1); row(i++, "프리셋", t, E_SLOT, 0);
  for (int s = 0; s < ed.ns; ++s) {
    char tm[24], cl[24]; fmtTime(tm, sizeof(tm), ed.st[s].sec); fmtTime(cl, sizeof(cl), ed.st[s].cool);
    snprintf(t, sizeof(t), "%d구간", s + 1); snprintf(r, sizeof(r), "%.1fV · %s · %s%s%s", ed.st[s].v, tm, dirName(ed.st[s].dir), ed.st[s].cool ? " · 쿨링 " : "", ed.st[s].cool ? cl : "");
    row(i++, t, r, E_STAGE, s);
  }
  if (ed.ns < 10) row(i++, "+ 구간 추가", "", E_STAGE, 99, 0, false);
  snprintf(r, sizeof(r), "%.1f A", ed.amp); row(i++, "전류 제한", r, E_AMP, 0);
  snprintf(r, sizeof(r), "%.1f V", ed.chk); row(i++, "파노 잴 때 전압", r, E_CHK, 0);
  row(i++, "목표 파노", ed.tgtOn ? "켜기" : "끄기", E_TGTON, 0);
  if (ed.tgtOn) { snprintf(r, sizeof(r), "%.0f Hz", ed.target); row(i++, "목표 Hz", r, E_TGT, 0); }
  snprintf(r, sizeof(r), ed.tgtOn ? "최대 %u회" : "%u회", (unsigned)ed.rep); row(i++, "반복", r, E_REP, 0);
  fmtTime(t, sizeof(t), ed.rest); row(i++, "사이클 뒤 쉬기", ed.rest ? t : "없음", E_REST, 0);
  listEnd(i);
  // header over the list, save button
  C.fillRect(0, 0, W, 23, BG);
  statusBar("길들이기 편집", true);
  if (edDirty) { C.fillRoundRect(W - 70, 1, 64, 21, 4, ACC); text("저장", W - 38, 12, fM, INK, middle_center); hit(W - 80, 0, 80, 24, H_ESAVE); }
}

static void drawPsu() {
  statusBar("전원공급기", true);
  const bool dr = rmt::dps::ready(); const auto s = rmt::dps::get(); char t[64];
  card(8, 24, 304, 84);
  if (dr) snprintf(t, sizeof(t), "%s%s", s.model[0] ? s.model : "DPS-150", s.cc ? " · 전류 제한 중" : "");
  else strcpy(t, rmt::dps::pcSeen ? "PC에 꽂혀 있어요 · 전원공급기를 USB-C에" : "USB-C에 전원공급기를 꽂아 주세요");
  text(t, 18, 32, fL, dr ? MUTE : WARN);
  if (!dr) {                                              // why it is not there yet (USB state)
    const uint8_t sg = rmt::dps::stage; const float vb = M5.Power.getVBUSVoltage() / 1000.0f;
    if (rmt::dps::pcSeen) snprintf(t, sizeof(t), "USB: PC 모드 (PC 선을 빼면 3초 뒤 바뀜)");
    else if (!rmt::dps::host) snprintf(t, sizeof(t), "USB: 아직 안 켜짐 · 입력 %.1f V", vb);
    else if (sg == 0) snprintf(t, sizeof(t), "USB: 켜짐 · 장치 없음 · 선 확인");
    else if (sg == 1) snprintf(t, sizeof(t), "USB: 장치 보임 · 여는 중");
    else if (sg == 2) snprintf(t, sizeof(t), "USB: %04X:%04X 직렬 장치 아님", rmt::dps::vid, rmt::dps::pid);
    else if (sg == 3) snprintf(t, sizeof(t), "USB: %04X:%04X 열기 실패", rmt::dps::vid, rmt::dps::pid);
    else snprintf(t, sizeof(t), "USB: %04X:%04X 열림 · 응답 기다리는 중", rmt::dps::vid, rmt::dps::pid);
    text(t, 18, 98, fL, MUTE, middle_left);
  }
  for (int k = 0; k < 3; ++k) {
    const int x = 18 + k * 100;
    if (k == 0) snprintf(t, sizeof(t), dr ? "%.2f" : "-", s.v); else if (k == 1) snprintf(t, sizeof(t), dr ? "%.2f" : "-", s.i); else snprintf(t, sizeof(t), dr ? "%.1f" : "-", s.v * s.i);
    text(t, x, 82, fN30, dr && s.on ? INK : DIS, baseline_left);
    text(k == 0 ? "V" : k == 1 ? "A" : "W", x + 4 + tw(t, fN30), 81, fM, MUTE, baseline_left);
  }
  if (dr) { snprintf(t, sizeof(t), "입력 %.1f V · 온도 %.0f°", s.vin, s.temp); text(t, 18, 98, fL, DIS, middle_left); }
  const bool can = dr && !rmt::running;
  // set values
  snprintf(t, sizeof(t), "설정 %.2f V", dr ? s.vset : psV); button(8, 114, 150, 40, t, CARD2, INK, H_PV, 0, can, &fM);
  snprintf(t, sizeof(t), "제한 %.2f A", dr ? s.iset : psI); button(164, 114, 148, 40, t, CARD2, INK, H_PI, 0, can, &fM);
  // direction
  button(8, 160, 150, 32, "정방향", gDir == 0 ? INK : CARD2, gDir == 0 ? BG : INK, H_PDIR, 0, !rmt::running, &fM);
  button(164, 160, 148, 32, "역방향", gDir == 1 ? INK : CARD2, gDir == 1 ? BG : INK, H_PDIR, 1, !rmt::running, &fM);
  // output
  button(8, 198, 304, 38, s.on ? "출력 끄기" : "출력 켜기", s.on ? ACC : OKBG, INK, H_POUT, 0, can);
  if (rmt::running) text("길들이기 중이라 바꿀 수 없어요", 160, 177, fL, WARN, middle_center);
}

static void drawSets() {
  char r[64]; int i = 0;
  row(i++, "측정 모드", modeName(gMode), R_MODE, 0);
  snprintf(r, sizeof(r), "%s %.0f–%.0f Hz", kRanges[gRange].name, kRanges[gRange].fmin, kRanges[gRange].fmax); row(i++, "측정 범위", r, R_RANGE, 0, gRange == RANGE_LOW ? BAD : 0);
  snprintf(r, sizeof(r), "%d%%", brightPct()); row(i++, "화면 밝기", r, R_BRIGHT, 0);
  if (gDimS) snprintf(r, sizeof(r), gDimS >= 60 ? "%u분 뒤" : "%u초 뒤", gDimS >= 60 ? gDimS / 60 : gDimS); else strcpy(r, "안 꺼짐"); row(i++, "화면 어둡게", r, R_DIM, 0);
  if (gOffMin) snprintf(r, sizeof(r), "%u분 뒤", gOffMin); else strcpy(r, "안 꺼짐"); row(i++, "자동 꺼짐", r, R_OFF, 0);
  { const uint8_t ns = rmt::netState; if (!rmt::enabled()) strcpy(r, "폰 앱에서 설정"); else snprintf(r, sizeof(r), "%.18s · %s", rmt::ssid, ns >= 2 ? "연결됨" : "연결 중"); row(i++, "와이파이", r, 0, 0, rmt::enabled() && ns >= 2 ? GOOD : 0, false); }
  { const uint8_t ns = rmt::netState; row(i++, "원격 길들이기", !rmt::enabled() ? "꺼짐" : ns == 3 ? "서버 연결됨" : ns == 4 ? "서버가 거절함" : "연결 중", 0, 0, ns == 3 ? GOOD : ns == 4 ? BAD : 0, false); }
  row(i++, "폰 앱", bleConn ? "연결됨" : usbLink ? "USB로 연결됨" : "연결 안 됨", 0, 0, bleConn || usbLink ? ACC : 0, false);
  snprintf(r, sizeof(r), "%s · %s", APP_VER, gDevId); row(i++, "기기 정보", r, 0, 0, 0, false);
  row(i++, "화면 방향", rotName(), R_ROT, 0);
  row(i++, "전원 끄기", "", R_POWER, 0, 0, true);
  listEnd(i);
  C.fillRect(0, 0, W, 23, BG);
  statusBar("설정", true);
}

static void drawModal() {
  if (mod == M_NONE) return;
  // dim the screen behind
  for (int y = 0; y < H; y += 2) C.drawFastHLine(0, y, W, BG);
  hit(0, 0, W, H, H_MOUT);
  if (mod == M_PICK) {
    const int oh = 30, h = 50 + (mSub[0] ? 16 : 0) + mN * (oh + 4) + 6, y0 = (H - h) / 2;
    card(16, y0, 288, h, CARD2); hit(16, y0, 288, h, H_MSHIELD);
    text(mTitle, 28, y0 + 12, fT, INK);
    int y = y0 + 38; if (mSub[0]) { text(mSub, 28, y - 2, fL, MUTE); y += 16; }
    for (int i = 0; i < mN; ++i, y += oh + 4) {
      const bool on = i == mSel;
      C.fillRoundRect(28, y, 264, oh, 4, on ? INK : CARD); if (!on) C.drawRoundRect(28, y, 264, oh, 4, LINE);
      text(mOpt[i], 38, y + oh / 2, fM, on ? BG : (modFor == E_STAGE && i == 4 ? BAD : INK), middle_left);
      text(mOptR[i], 282, y + oh / 2, fL, on ? BG : MUTE, middle_right);
      hit(28, y, 264, oh, H_MOPT, i);
    }
  } else if (mod == M_STEP) {
    const int y0 = 32, h = 176; card(16, y0, 288, h, CARD2); hit(16, y0, 288, h, H_MSHIELD);
    text(mTitle, 28, y0 + 12, fT, INK);
    char t[24];
    if (!strcmp(mUnit, "초") && mVal >= 60) { const unsigned v = (unsigned)mVal; if (v % 60) snprintf(t, sizeof(t), "%u:%02u", v / 60, v % 60); else snprintf(t, sizeof(t), "%u", v / 60); }
    else snprintf(t, sizeof(t), "%.*f", mDec, mVal);
    const char* u = (!strcmp(mUnit, "초") && mVal >= 60) ? ((unsigned)mVal % 60 ? "분:초" : "분") : mUnit;
    const int w = tw(t, fN40) + 6 + tw(u, fM);
    text(t, 160 - w / 2, y0 + 92, fN40, INK, baseline_left); text(u, 160 - w / 2 + tw(t, fN40) + 6, y0 + 91, fM, MUTE, baseline_left);
    button(28, y0 + 54, 56, 48, "−", CARD, INK, H_MMINUS, 0, mVal > mMin + 1e-4f);
    button(236, y0 + 54, 56, 48, "+", CARD, INK, H_MPLUS, 0, mVal < mMax - 1e-4f);
    snprintf(t, sizeof(t), "%.*f–%.*f", mDec, mMin, mDec, mMax); text(t, 160, y0 + 112, fL, DIS, middle_center);
    button(28, y0 + 126, 128, 40, "취소", CARD, INK, H_MCANCEL, 0, true, &fM);
    button(164, y0 + 126, 128, 40, "확인", INK, BG, H_MOK, 0, true, &fM);
  } else if (mod == M_ASK) {
    const int y0 = 60, h = 120; card(16, y0, 288, h, CARD2); hit(16, y0, 288, h, H_MSHIELD);
    text(mTitle, 28, y0 + 12, fT, INK);
    wrap(mSub, 28, y0 + 38, 264, 17, 2, fM, MUTE);
    button(28, y0 + 72, 128, 38, "취소", CARD, INK, H_MCANCEL, 0, true, &fM);
    button(164, y0 + 72, 128, 38, mOk, modFor == E_DEL || modFor == R_POWER ? BAD : INK, modFor == E_DEL || modFor == R_POWER ? INK : BG, H_MOK, 0, true, &fM);
  }
}
static void drawToast() {
  if (!toastTxt[0] || millis() - toastAt > 2600) return;
  const int w = tw(toastTxt, fM) + 28, x = (W - w) / 2;
  C.fillRoundRect(x, 4, w, 26, 13, INK); text(toastTxt, W / 2, 17, fM, BG, middle_center);
}

// ------------------------------------------------------------------ banners from the stick code -> toasts (Korean)
static void bannerToToast() {
  static uint32_t seen = 0;
  if (gBannerUntil == seen) return;
  seen = gBannerUntil;
  const char* b = gBanner; const char* k = nullptr;
  if (!strncmp(b, "BT CONNECTED", 12)) k = "앱이 연결됐어요";
  else if (!strncmp(b, "BT DISCONNECTED", 15)) k = "앱 연결이 끊겼어요";
  else if (!strncmp(b, "USB CONNECTED", 13)) k = "USB로 앱이 연결됐어요";
  else if (!strncmp(b, "USB DISCONNECTED", 16)) k = "USB 앱 연결이 끊겼어요";
  else if (!strncmp(b, "DPS CONNECTED", 13)) k = "전원공급기 연결됨";
  else if (!strncmp(b, "DPS DISCONNECTED", 16)) k = "전원공급기 연결 끊김";
  else if (!strncmp(b, "REMOTE ONLINE", 13)) k = "원격 서버에 연결됐어요";
  else if (!strncmp(b, "REMOTE: ID TAKEN", 16)) k = "원격: 서버가 거절했어요";
  else if (!strncmp(b, "REMOTE BREAK-IN", 15)) k = "길들이기를 시작해요";
  else if (!strncmp(b, "REMOTE STOP", 11)) k = "길들이기를 멈췄어요";
  else if (!strncmp(b, "REMOTE SET", 10)) k = "와이파이·원격 키를 받았어요";
  else if (!strncmp(b, "REMOTE OFF", 10)) k = "원격을 껐어요";
  else if (!strncmp(b, "MAX CLEARED", 11)) k = "최고값을 지웠어요";
  else if (!strncmp(b, "RANGE", 5)) k = gRange == RANGE_LOW ? "범위 LOW: 빠른 모터는 절반 값" : gRange == RANGE_WIDE ? "범위 WIDE 40–800 Hz" : "범위 AUTO 200–800 Hz";
  else if (!strncmp(b, "WINDOW OFF", 10)) k = "정한 범위에서 못 찾아 WIDE로 재요";
  else if (!strncmp(b, "USB PC", 6)) k = "PC에 연결됨: 전원공급기 안 씀";
  else if (!strncmp(b, "NO 5V IN", 8)) k = "5V 전원 없음: 배터리로 동작";
  else if (!strncmp(b, "UPDATE FAILED", 13)) k = "업데이트 실패";
  else if (!strncmp(b, "CONNECT APP", 11)) k = "폰 앱을 연결해 주세요";
  else if (!strncmp(b, "BT LOCK REMOVED", 15)) k = "블루투스 잠금을 풀었어요";
  if (k) toast(k);
}

// ------------------------------------------------------------------ touch
static int tx0 = 0, ty0 = 0, tyLast = 0; static uint32_t tt0 = 0; static bool tDown = false, tDrag = false, tIgnore = false;
static int hold = H_NONE; static uint32_t holdNext = 0;
static int findHit(int x, int y) { for (int i = nHits - 1; i >= 0; --i) { const Hit& h = hits[i]; if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return i; } return -1; }
static void stepBy(int dir) { mVal += dir * mStep; if (mVal < mMin) mVal = mMin; if (mVal > mMax) mVal = mMax; mVal = roundf(mVal / mStep) * mStep; }
static void go(Scr s) { scr = s; scroll = 0; mod = M_NONE; if (s == PSU || s == BREAK) rmt::wantHost = true; }
static void back() {
  if (mod != M_NONE) { mod = M_NONE; return; }
  if (scr == EDIT) { if (edDirty) toast("저장하지 않은 변경은 버렸어요"); edFrom(edSlot < rmt::nPre ? rmt::presets[edSlot] : ""); edDirty = false; go(BREAK); return; }
  if (scr != HOME) go(HOME);
}
static void tap(int x, int y) {
  const int i = findHit(x, y); if (i < 0) return;
  const Hit h = hits[i]; const uint32_t now = millis();
  switch (h.id) {
    case H_BACK: back(); break;
    case H_TILE: go(h.arg == 0 ? MEAS : h.arg == 1 ? BREAK : h.arg == 2 ? PSU : SETS); break;
    case H_MODE: pickMode(); break;
    case H_RANGE: pickRange(); break;
    case H_MAX: clearMax("screen"); toast("최고값을 지웠어요"); break;
    case H_BSTART:
      if (rmt::running) { rmt::stopRun("CoreS3 화면에서 멈췄어요"); break; }
      if (h.arg == 1) { armAt = 0; startEdited(); }
      else { armAt = millis(); toast("한 번 더 누르면 시작해요"); }
      break;
    case H_BEDIT: go(EDIT); break;
    case H_BPRE: openPick(E_SLOT, 0, "프리셋 고르기", "폰에서 시작한 설정도 여기 저장돼요", 3, edSlot);
      for (int k = 0; k < 3; ++k) { char sm[80] = "비어 있음"; if (k < rmt::nPre && rmt::presets[k][0]) rmt::preSummary(rmt::presets[k], sm, sizeof(sm)); char l[8]; snprintf(l, sizeof(l), "P%d", k + 1); setOpt(k, l, sm); }
      break;
    case H_BDIR: psuDir(gDir ? 0 : 1); break;
    case H_ESAVE: { char p[420]; edTo(p, sizeof(p)); rmt::Prog c2; if (!rmt::parseInto(p, c2)) { toast("값을 확인해 주세요"); break; } presetPut(edSlot, p); edDirty = false; char t[32]; snprintf(t, sizeof(t), "P%d에 저장했어요", edSlot + 1); toast(t); } break;
    case H_ROW: {
      const uint8_t id = (uint8_t)(h.arg >> 8); const int a = h.arg & 0xFF;
      switch (id) {
        case R_MODE: pickMode(); break;
        case R_RANGE: pickRange(); break;
        case R_BRIGHT: { const int p = brightPct(); openPick(R_BRIGHT, 0, "화면 밝기", nullptr, 5, p < 30 ? 0 : p < 50 ? 1 : p < 70 ? 2 : p < 90 ? 3 : 4); setOpt(0, "20%", ""); setOpt(1, "40%", ""); setOpt(2, "60%", ""); setOpt(3, "80%", ""); setOpt(4, "100%", ""); } break;
        case R_DIM: openPick(R_DIM, 0, "화면 어둡게", "안 쓰면 화면을 어둡게 해요", 4, gDimS == 30 ? 0 : gDimS == 60 ? 1 : gDimS == 300 ? 2 : gDimS == 0 ? 3 : -1); setOpt(0, "30초 뒤", ""); setOpt(1, "1분 뒤", ""); setOpt(2, "5분 뒤", ""); setOpt(3, "안 어둡게", ""); break;
        case R_OFF: openPick(R_OFF, 0, "자동 꺼짐", "모터를 안 재면 꺼져요 (길들이기 중엔 안 꺼짐)", 4, gOffMin == 10 ? 0 : gOffMin == 30 ? 1 : gOffMin == 60 ? 2 : gOffMin == 0 ? 3 : -1); setOpt(0, "10분 뒤", ""); setOpt(1, "30분 뒤", ""); setOpt(2, "1시간 뒤", ""); setOpt(3, "안 꺼짐", ""); break;
        case R_ROT: openPick(R_ROT, 0, "화면 방향", "자동은 세운 방향을 보고 돌려요 (길들이기 중엔 그대로)", 3, rotMode); setOpt(0, "자동", ""); setOpt(1, "전원 스위치 위", ""); setOpt(2, "전원 스위치 아래", ""); break;
        case R_POWER: openAsk(R_POWER, 0, "전원 끄기", "CoreS3를 끌까요? 켤 땐 옆 전원 버튼을 눌러요.", "끄기"); break;
        case E_SLOT: if (edDirty) { toast("먼저 저장하거나 ‹ 로 버리세요"); break; } openPick(E_SLOT, 0, "편집할 프리셋", nullptr, 3, edSlot); for (int k = 0; k < 3; ++k) { char sm[80] = "비어 있음"; if (k < rmt::nPre && rmt::presets[k][0]) rmt::preSummary(rmt::presets[k], sm, sizeof(sm)); char l[8]; snprintf(l, sizeof(l), "P%d", k + 1); setOpt(k, l, sm); } break;
        case E_STAGE: if (a == 99) { if (ed.ns < 10) { ed.st[ed.ns] = ed.ns ? ed.st[ed.ns - 1] : rmt::Stage{ 2.0f, 120, 0, 30 }; ed.ns++; edDirty = true; } } else openStage(a); break;
        case E_AMP: openStep(E_AMP, 0, "전류 제한", ed.amp, 0.5f, 5.0f, 0.1f, 1, "A"); break;
        case E_CHK: openStep(E_CHK, 0, "파노 잴 때 전압", ed.chk, 0.5f, 12.0f, 0.1f, 1, "V"); break;
        case E_TGTON: openPick(E_TGTON, 0, "목표 파노", "켜면 목표에 닿을 때 멈춰요", 2, ed.tgtOn ? 0 : 1); setOpt(0, "켜기", "목표에서 멈춤"); setOpt(1, "끄기", "정한 횟수만큼"); break;
        case E_TGT: openStep(E_TGT, 0, "목표 파노", ed.target, 50, 1500, 5, 0, "Hz"); break;
        case E_REP: openStep(E_REP, 0, ed.tgtOn ? "최대 사이클" : "반복 횟수", ed.rep, 1, 999, 1, 0, "회"); break;
        case E_REST: openStep(E_REST, 0, "사이클 뒤 쉬기", ed.rest, 0, 3600, 5, 0, "초"); break;
      }
    } break;
    case H_PV: { const auto s = rmt::dps::get(); openStep(P_V, 0, "출력 전압", rmt::dps::ready() ? s.vset : psV, 0.0f, 12.0f, 0.05f, 2, "V"); } break;
    case H_PI: { const auto s = rmt::dps::get(); openStep(P_I, 0, "전류 제한", rmt::dps::ready() ? s.iset : psI, 0.1f, 5.0f, 0.1f, 1, "A"); } break;
    case H_POUT: { const auto s = rmt::dps::get(); rmt::dps::out(!s.on); toast(s.on ? "출력을 껐어요" : "출력을 켰어요"); } break;
    case H_PDIR: psuDir(h.arg); break;
    case H_MOPT: onModal(h.arg); break;
    case H_MMINUS: stepBy(-1); break;
    case H_MPLUS: stepBy(1); break;
    case H_MOK: if (mod == M_STEP) onStepOk(); else onModal(0); break;
    case H_MCANCEL: mod = M_NONE; break;
    case H_MOUT: mod = M_NONE; break;
    default: break;
  }
  (void)now;
}
static void touch() {
  auto d = M5.Touch.getDetail(); const uint32_t now = millis();
  if (d.wasPressed()) {
    tDown = true; tDrag = false; tx0 = d.x; ty0 = tyLast = d.y; tt0 = now;
    tIgnore = gDimmed;                                      // the first touch only wakes the screen
    const int i = tIgnore ? -1 : findHit(d.x, d.y);
    hold = (i >= 0 && (hits[i].id == H_MMINUS || hits[i].id == H_MPLUS)) ? hits[i].id : H_NONE; holdNext = now + 450;
    if (hold != H_NONE) stepBy(hold == H_MPLUS ? 1 : -1);
  }
  if (tDown && d.isPressed()) {
    if (hold != H_NONE && now >= holdNext) { stepBy(hold == H_MPLUS ? 1 : -1); holdNext = now + (now - tt0 > 2000 ? 40 : 110); }
    const int dy = d.y - tyLast;
    if ((scr == SETS || scr == EDIT) && mod == M_NONE && (tDrag || abs(d.y - ty0) > 10)) { tDrag = true; scroll -= dy; if (scroll < 0) scroll = 0; if (scroll > scrollMax) scroll = scrollMax; }
    tyLast = d.y;
  }
  if (tDown && d.wasReleased()) {
    tDown = false;
    const int dx = d.x - tx0, dy = d.y - ty0;
    if (tIgnore) return;
    if (hold != H_NONE) { hold = H_NONE; return; }
    if (dx > 70 && abs(dy) < 50 && now - tt0 < 700) { back(); return; }   // swipe right = back
    if (!tDrag && abs(dx) < 14 && abs(dy) < 14) tap(tx0, ty0);
  }
}

// ------------------------------------------------------------------ frame (called from scrFlush every loop)
static bool ready = false;
static void begin() {
  ready = true;
  rotMode = prefs.getUChar("c3rot", 0); if (rotMode > 2) rotMode = 0;
  edSlot = 0; edFrom(rmt::nPre ? rmt::presets[0] : "");
}
static bool frame(bool force) {
  if (!ready || !gActivated || ota::busy()) return false;
  static bool was = false;
  if (!cv) {
    loadFonts();
    cv = new M5Canvas(&M5.Display); cv->setColorDepth(16); cv->setPsram(true);
    if (!cv->createSprite(W, H)) { delete cv; cv = nullptr; ready = false; return false; }
  }
  if (!fontsOk) return false;
  const uint32_t now = millis();
  if (!was) { was = true; force = true; M5.setTouchButtonHeight(0); }
  if (now - histT >= 500) { histT = now; hist[histAt] = liveNow(); histAt = (uint8_t)((histAt + 1) % 120); if (histN < 120) ++histN; }
  if (rmt::running) markActive();
  dirStep(now); dirStep2(now); rotStep(now);
  bannerToToast();
  { static bool ranWas = false; if (rmt::running && !ranWas && scr != BREAK && mod == M_NONE) go(BREAK); ranWas = rmt::running; }
  touch();
  static uint32_t last = 0;
  const bool busyTouch = tDown;
  if (!force && now - last < (busyTouch ? 40u : 160u)) return true;
  last = now;
  nHits = 0;
  C.fillSprite(BG);
  switch (scr) { case HOME: drawHome(); break; case MEAS: drawMeas(); break; case BREAK: drawBreak(); break; case EDIT: drawEdit(); break; case PSU: drawPsu(); break; case SETS: drawSets(); break; }
  drawModal(); drawToast();
  cv->pushSprite(0, 0);
  return true;
}
#undef C
}  // namespace c3ui
