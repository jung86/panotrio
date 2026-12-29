// P0 step 1 (fw 3.58): the output must not stay on. Run: ./run.sh <PanoTrio source dir>
#include "stub.h"
#include "has.h"
#include "pano_vc.h"
#include "pano_remote.h"
#ifndef HAS_PHONE                                          // firmware before 3.58
namespace rmt { static void phone(int) {} static void dirReq(int d) { applyDir(d); } }
#define OLD 1
#endif
namespace c3ui { using rmt::dps::st;
enum Scr { HOME, MEAS, PSU, BREAK, EASY, SETS, EDIT }; static Scr scr = HOME; enum { M_NONE }; static int mod = 0; enum { H_POUT = 1 };
static int dirTo = -1; static uint32_t dirAt = 0; static bool dirWasOn = false; static std::string lastToast;
static void toast(const char* t) { lastToast = t; } static void toastB(const char* t) { lastToast = t; } static void go(Scr s) { scr = s; }
#include "ui_part.h"
}
static int bad = 0, tests = 0;
#define CHECK(c, ...) do { ++tests; if (!(c)) { ++bad; ::printf("  FAIL: " __VA_ARGS__); ::printf("\n"); } } while (0)
static void phoneFrame(uint8_t reg, std::vector<uint8_t> d) { std::vector<uint8_t> f{ 0xF1, 0xB1, reg, (uint8_t)d.size() }; unsigned s = reg + d.size(); for (auto x : d) { f.push_back(x); s += x; } f.push_back(s & 255); rmt::dpsIn(f.data(), f.size()); }
static void phoneOut(bool on) { phoneFrame(219, { (uint8_t)on }); }
static void connect() { bleConn = true; gUnlocked = true; rmt::phone(1); } static void drop() { bleConn = false; gPhoneJob = false; rmt::phone(0); }   // as PanoServerCb
static bool loopOn = true; static uint32_t offIn(uint32_t max) { const uint32_t t0 = T; while (S.on && T - t0 < max) run(10); return S.on ? 0 : T - t0; }
static void say(const char* n) { ::printf("%s\n", n); }
static std::string msg() { return rmt::msg; }
int main(int c, char** v) {
  verbose = c > 1 && !strcmp(v[1], "-v");
  prefs.s["rssid"] = "w"; prefs.s["rpass"] = "p"; prefs.s["rkey"] = std::string(32, 'a');
  rmt::setup();
  everyMs.push_back([] { if (loopOn && T % 5 == 0) { rmt::loop(T); rmt::dps::vcStep(T, false); c3ui::dirStep(T); c3ui::dirStep2(T); c3ui::ezStep(T); } });
  say("1. output already on when the CoreS3 starts / finds the supply");
  S.plugged = true; S.on = true; run(8000); CHECK(!S.on, "still on 7 s after the start");
  S.plugged = false; run(3000); S.on = true; S.plugged = true; run(3000); CHECK(!S.on, "still on after plugging in");
  S.on = false; run(1500);
  say("2. phone gone while it runs the motor");
  connect(); phoneOut(true); run(3000); CHECK(S.on, "phone could not switch on"); drop(); { const uint32_t t = offIn(10000); CHECK(t && t < 2600, "phone gone: output on for %s", t ? "too long" : "10 s and more"); ::printf("  off after %u ms\n", t); }
  S.on = false; run(1500); connect(); gPhoneJob = true; phoneOut(true); run(500); S.eatOff = 2; drop(); { const uint32_t t = offIn(12000); CHECK(t && t < 6000, "phone gone, first OFFs lost: not off"); ::printf("  two OFFs lost: off after %u ms\n", t); }
  S.on = false; S.eatOff = 0; run(1500); connect(); phoneOut(true); run(300); drop(); run(1200); connect(); { uint8_t f[] = { 0xF1, 0xA1, 255, 1, 0, 0 }; rmt::dpsIn(f, 6); } run(6000); CHECK(S.on, "back within 2 s: must go on"); 
  say("3. the phone app stands still (Bluetooth still connected)");
#ifndef OLD
  rmt::phone(2); for (int k = 0; k < 8; ++k) { run(1000); rmt::phone(2); } CHECK(S.on, "app alive: must stay on");
#endif
  { const uint32_t t = offIn(15000); CHECK(t && t < 5600, "app quiet: output stays on"); }
  S.on = false; run(1500); connect(); phoneOut(true); run(20000); CHECK(S.on, "older app without a sign of life: must stay on while connected"); phoneOut(false); run(1500);
  say("4. main loop stands still while the phone is gone");
  phoneOut(true); run(1000); loopOn = false; drop(); { const uint32_t t = offIn(10000); CHECK(t && t < 2600, "not off without the main loop"); } loopOn = true; S.on = false; run(1500);
  say("5. switched on at the CoreS3: a phone that leaves changes nothing");
  connect(); c3ui::stationBtn(1); run(1000); CHECK(S.on, "button on"); drop(); run(8000); CHECK(S.on, "must stay on"); c3ui::stationBtn(1); run(1000); CHECK(!S.on, "button off");
  say("6. power button with Bluetooth locked");
  c3ui::stationBtn(1); run(1000); connect(); gUnlocked = false; c3ui::stationBtn(1); run(800); CHECK(!S.on, "locked: the button did not switch off");
  c3ui::stationBtn(1); run(800); CHECK(!S.on, "locked: the button switched ON"); gUnlocked = true; drop(); S.on = false; run(1500);
  say("7. OFF not confirmed");
  c3ui::tapPower(); run(1000); CHECK(S.on, "screen on"); S.eatOff = 1000; c3ui::tapPower(); run(500);
#ifndef OLD
  CHECK(rmt::dps::outState() == rmt::dps::OS_ENDING, "0.5 s: state %d", rmt::dps::outState()); run(4000); CHECK(rmt::dps::outState() == rmt::dps::OS_UNKNOWN, "4.5 s: state %d", rmt::dps::outState());
  c3ui::tapPower(); run(300); CHECK(S.ons == S.ons && rmt::dps::offPending, "a press while not confirmed must mean off");
  S.eatOff = 0; run(3000); CHECK(!S.on && rmt::dps::outState() == rmt::dps::OS_OFF, "off at last");
#endif
  S.eatOff = 0; S.on = false; run(3000);
  say("8. relay only with the output off");
  auto relayTest = [&](const char* n, std::function<void()> f, int want, bool onAfter, uint32_t ms = 5000) { S.badRelay = S.quickRelay = 0; f(); run(ms); CHECK(!S.badRelay, "%s: relay moved with the output on", n); CHECK(!S.quickRelay, "%s: motor still turning", n); CHECK(gDir == want, "%s: direction %d", n, gDir); CHECK(S.on == onAfter, "%s: output %d afterwards", n, S.on); };
  c3ui::stationBtn(1); run(1000);
  relayTest("button", [] { c3ui::stationBtn(2); }, 1, true);
  relayTest("button, OFF lost once", [] { S.eatOff = 1; c3ui::stationBtn(2); }, 0, true, 8000);
  relayTest("button, OFF never works", [] { S.eatOff = 1000; c3ui::stationBtn(2); }, 0, true, 12000); S.eatOff = 0; run(4000);
  S.on = false; run(1500); connect(); phoneOut(true); run(1000);
  relayTest("app 'D' with the output on", [] { rmt::dirReq(1); }, 1, false);
  phoneOut(true); run(1000); relayTest("app: off, 1 s, D, 150 ms, on", [] { phoneOut(false); run(1000); rmt::dirReq(0); run(150); phoneOut(true); }, 0, true);
  relayTest("app: OFF lost, 1 s, D, 150 ms, on", [] { S.eatOff = 1; phoneOut(false); run(1000); rmt::dirReq(1); run(150); phoneOut(true); }, 1, true, 8000);
  relayTest("app: ... and stop while the relay waits", [] { S.eatOff = 1; phoneOut(false); run(400); rmt::dirReq(0); run(100); phoneOut(true); run(100); phoneOut(false); }, 0, false, 8000);
  drop(); run(3000);
  say("9. stop during a direction change");
  c3ui::stationBtn(1); run(1000); CHECK(S.on, "on"); c3ui::stationBtn(2); run(300); c3ui::stationBtn(1); run(5000); CHECK(!S.on, "came back on after the stop"); S.on = false; run(1500);
  c3ui::stationBtn(1); run(1000); c3ui::stationBtn(2); run(300); c3ui::tapPower(); run(5000); CHECK(!S.on, "came back on after the stop on the screen"); S.on = false; run(1500);
  say("10. remote commands");
  int n = 0; std::string pend; server = [&](const std::string&) { std::string r = pend; pend = ""; return r + "F 3\n"; };
  auto cmd = [&](const std::string& s) { ++n; pend = "N " + std::to_string(n) + "\nC " + s + "\n"; };
  cmd("P 1 3.00 3.0"); run(25000); CHECK(S.on, "remote on"); S.badRelay = S.quickRelay = 0; { const int d = gDir ? 0 : 1; cmd("D " + std::to_string(d)); run(12000); CHECK(S.on && gDir == d && !S.badRelay && !S.quickRelay, "remote direction"); S.eatOff = 1; cmd("D " + std::to_string(!d)); run(15000); CHECK(S.on && gDir == !d && !S.badRelay && !S.quickRelay, "remote direction, OFF lost once: bad relay %d", S.badRelay); }
  { const uint32_t t0 = T; while (S.on && T - t0 < 900000) run(100); CHECK(!S.on, "remote output still on after 15 min"); ::printf("  off by itself after %u s, %s\n", (T - t0) / 1000, msg().c_str()); }
  S.on = false; run(4000); cmd("P 1 3.00 3.0"); run(8000); S.eatOff = 2; cmd("P 0"); run(12000); CHECK(!S.on, "remote off, two OFFs lost"); ::printf("  %s\n", msg().c_str()); S.eatOff = 0; S.on = false; run(3000);
  cmd("P 1 3.00 3.0"); run(8000); cmd("X"); run(8000); CHECK(!S.on, "remote X must also switch a plain output off"); S.on = false; run(3000);
  { prefs.u["rack"] = 0; const int on0 = S.ons; bool stored = false; ++n; pend = "N " + std::to_string(n) + "\nC P 1 3.00 3.0\n"; for (int k = 0; k < 800 && S.ons == on0; ++k) run(10); stored = prefs.u["rack"] == (uint32_t)n; CHECK(S.ons > on0 && stored, "power cut in the middle: the command would run a second time"); pend = "N " + std::to_string(n) + "\nC P 1 3.00 3.0\n"; const int on1 = S.ons; run(10000); CHECK(S.ons == on1, "same number run twice"); cmd("P 0"); run(8000); S.on = false; run(3000); }
  say("11. break-in on the CoreS3 (2 stages, forward + reverse, 2 cycles)");
  gDir = 0; S.badRelay = S.quickRelay = 0; S.relays = 0; rmt::startRun("a=3;c=3;t=360;o=0;r=2;e=2;s=2,5,0,0|2.5,5,1,2"); run(70000); CHECK(!rmt::running && !S.on && gDir == 0, "run did not end cleanly"); CHECK(!S.badRelay && !S.quickRelay && S.relays >= 4, "relay in the break-in: bad %d quick %d n %d", S.badRelay, S.quickRelay, S.relays); CHECK(rmt::histN == 2 && msg().find("2회를 마쳤") != std::string::npos, "break-in result: %s", msg().c_str()); CHECK(fabsf(S.ovp - 13) < 0.1f && fabsf(S.ocp - 5.2f) < 0.1f, "limits not put back: %.1f %.1f", S.ovp, S.ocp);
  S.badRelay = 0; rmt::startRun("a=3;c=3;t=360;o=0;r=1;e=0;s=2,5,0,0|2.5,5,1,2"); run(3000); S.eatOff = 1; run(40000); CHECK(!S.badRelay, "OFF lost in the break-in: relay with the output on"); CHECK(!rmt::running && !S.on, "ended");
  S.eatOff = 0; S.on = false; run(3000); connect(); rmt::startRun("a=3;c=3;t=360;o=0;r=1;e=0;s=2,30,0,0"); run(5000); drop(); run(8000); CHECK(S.on && rmt::running, "break-in on the CoreS3 itself must go on without the phone"); { uint8_t k = 0; (void)k; } S.plugged = false; run(800); S.plugged = true; run(5000); CHECK(!rmt::running || S.on, "short unplug"); rmt::stopRun("t"); run(4000); CHECK(!S.on, "stopped"); S.on = false; run(2000);
  say("12. supply stops answering for a while (USB stall), the output was wanted");
  c3ui::stationBtn(1); run(1000); S.silent = true; run(7000); S.silent = false; run(9000); CHECK(S.on, "a stalled link that comes back must not switch a wanted output off"); c3ui::stationBtn(1); run(1000); CHECK(!S.on, "off");
  say("13. OFF overtakes waiting frames, an older ON behind it is dropped");
  run(1000); { for (int k = 0; k < 12; ++k) rmt::dps::setV(2 + k * 0.1f); rmt::dps::out(true); rmt::dps::offSure(0, 0); const int on0 = S.ons; run(3000); CHECK(!S.on, "on at the end"); CHECK(S.ons == on0, "the old ON was still sent"); }
#ifndef OLD
  say("14. CoreS3 switched off / restarted by an update");
  c3ui::stationBtn(1); run(1000); rmt::phone(3); run(700); CHECK(!S.on, "still on when the power goes");
#endif
  say("15. two quick taps on the screen button to stop must not switch it on again");
  S.on = false; run(3000); c3ui::tapPower(); run(1500); CHECK(S.on, "screen on"); c3ui::tapPower(); run(250); c3ui::tapPower(); run(3000); CHECK(!S.on, "the second tap switched it on again");
  say("16. USB link lost by itself (errors 143, 146)");
  auto back = [&](const char* n, uint32_t max) { const uint32_t t0 = T; while (!rmt::dps::ready() && T - t0 < max) run(50); CHECK(rmt::dps::ready(), "%s: no supply after %u s", n, max / 1000); ::printf("  %s: %s %.1f s, %d port resets\n", n, rmt::dps::ready() ? "back after" : "NOT back in", (T - t0) / 1000.0, U.cycles); U.cycles = 0; };
  auto lose = [&](int dead, bool drop) { U.cycles = 0; U.deadFor = dead; if (drop) { S.plugged = false; run(30); S.plugged = true; } run(4500); };
  S.on = false; run(3000);
  c3ui::stationBtn(1); run(1500); CHECK(S.on, "on"); lose(1, false); back("silent until the port is reset", 12000); run(1500); CHECK(S.on, "short stall: must go on");
  lose(3, true); CHECK(!rmt::dps::ready(), "sim: should be away"); back("left the bus, comes up at the 3rd reset", 120000); run(3000); CHECK(!S.on, "found again after a long loss: output off first");
  U.deadFor = 0; run(3000); c3ui::stationBtn(1); run(1500); lose(1, true); c3ui::stationBtn(1); back("left the bus, 1st reset, OFF pressed meanwhile", 60000); run(3000); CHECK(!S.on, "OFF pressed while the link was away must arrive");
  run(2000); U.libCrash = 0; U.ctlHang = true; lose(2, false); back("supply hangs completely (control transfers too)", 120000); CHECK(!U.libCrash, "closed a device with a running control transfer: the CoreS3 would crash (%d)", U.libCrash); U.ctlHang = false;
  S.on = false; run(3000); restarts = 0; lose(1000, true); run(120000); CHECK(restarts == 1, "dead port with the supply on it: %d restarts, want 1", restarts); U.deadFor = 1; back("dead port, back later", 60000);
  S.on = false; run(3000); restarts = 0; U.cycles = 0; S.plugged = false; run(180000); CHECK(!restarts, "cable pulled: must not restart"); S.plugged = true; back("cable pulled for 3 minutes and put back", 12000);
  say("17. the relay stays still while the link to a supply that was on is lost");
  U.deadFor = 0; S.on = false; run(4000); c3ui::stationBtn(1); run(1500); CHECK(S.on, "on"); S.badRelay = 0;
  { const int r0 = S.relays; U.deadFor = 1000; S.plugged = false; run(30); S.plugged = true; run(3000); CHECK(!rmt::dps::live(), "sim: link should be lost");
    const int d0 = gDir; rmt::reqDir = d0 ? 0 : 1; run(7000); CHECK(gDir == d0 && !S.badRelay, "app: relay moved with the output on"); c3ui::stationBtn(2); run(7000); CHECK(gDir == d0 && !S.badRelay, "button: relay moved with the output on");
    U.deadFor = 1; for (int k = 0; k < 1500 && !rmt::dps::ready(); ++k) run(50); run(3000); CHECK(rmt::dps::ready() && !S.on, "back and off first"); rmt::reqDir = d0 ? 0 : 1; run(4000); CHECK(gDir != d0 && !S.badRelay, "moves again once the supply says off"); (void)r0; }
  U.deadFor = 0; run(3000); S.plugged = false; run(3000); { const int d0 = gDir; rmt::reqDir = d0 ? 0 : 1; run(500); CHECK(gDir != d0, "supply unplugged while off: the relay must still work"); }
  S.plugged = true; run(5000);
  ::printf("%d checks, %d failed\n", tests, bad); return bad ? 1 : 0;
}
