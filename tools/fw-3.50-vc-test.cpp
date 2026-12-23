// Computer test of pano_vc.h (firmware 3.50): g++ -std=c++17 -I<PanoTrio folder> fw-3.50-vc-test.cpp && ./a.out
// Fake DPS-150 (10 mV steps, 60 ms late, meter every 250 ms, full read every 1 s) + line 88 mOhm + motor (0.27 Ohm).
#include <stdio.h>
#include <random>
#include <vector>
#include "pano_vc.h"
struct Sim {
  Vc vc; uint32_t now = 1000; bool on = false, phone = false, hold = false; float set = 3.0f, limit = 3.0f, Rl = 0.088f, load = 1.0f;
  float w = 0, i = 0, vterm = 0; Vc::In in{ true, false, false, 0, 0, 3.0f, 0, 0 }; std::vector<std::pair<uint32_t, float>> q; int sends = 0; float maxSet = 0, maxMot = 0; std::mt19937 g{ 1 };
  void send(float v) { q.push_back({ now + 60, roundf(v * 100) / 100 }); in.vset = v; ++sends; }
  void local(float v) { send(vc.setLocal(v, in.on, now)); }
  void out(bool o) { if (o) vc.userOn(in.vset, now); on = in.on = o; }
  void appWrite(float v) { vc.phoneWrite(v, in.on); send(v); }
  float mot() const { return vterm - Rl * i; }
  void run(int ms) {
    for (int k = 0; k < ms; k += 10, now += 10) {
      while (!q.empty() && q.front().first <= now) { set = q.front().second; q.erase(q.begin()); }
      const float Rm = 0.27f, Ke = 0.85f; float s = on ? set : 0;           // w scaled so that w = 1 at 1 V back-EMF / Ke
      i = on ? fmaxf(0, (s - Ke * w) / (Rl + Rm)) : 0; bool cc = i > limit; if (cc) i = limit;
      vterm = on ? (cc ? Ke * w + i * (Rl + Rm) : s) : 0; w += (i - load * (0.35f + 0.18f * w)) * 0.05f; if (w < 0) w = 0;
      if (on) { maxSet = fmaxf(maxSet, set); if (k > 1500) maxMot = fmaxf(maxMot, mot()); }
      if (now % 250 == 0) { std::normal_distribution<float> n(0, 0.02f); in.v = vterm; in.i = on ? fmaxf(0, i + n(g)) : 0; in.cc = cc; in.t = now; }
      if (now % 1000 == 0) { in.vset = set; in.on = on; in.allAt = in.t = now; }
      if (vc.step(now, in, phone, hold)) send(vc.sent);
    }
  }
};
static int bad = 0;
static void ck(const char* n, bool ok, const Sim& s) { printf("%s %-46s set %.2f motor %.3f i %.2f own %d vT %.2f sends %d\n", ok ? "ok  " : "FAIL", n, s.set, s.mot(), s.i, s.vc.own, s.vc.vT, s.sends); bad += !ok; }
static bool near(float a, float b, float t = 0.015f) { return fabsf(a - b) <= t; }
int main() {
  { Sim s; s.vc.mohm = 0; s.local(3); s.out(true); s.run(6000); ck("no value: supply untouched", s.set == 3.0f && s.sends == 1, s); }
  { Sim s; s.vc.mohm = 88; s.local(3); s.out(true); s.run(6000); ck("3.0 V alone", near(s.mot(), 3) && s.maxMot < 3.03f, s);
    const int n = s.sends; s.run(60000); ck("steady 60 s: few writes", near(s.mot(), 3) && s.sends - n < 30, s);
    s.load = 2; s.run(8000); ck("load doubled", near(s.mot(), 3), s); s.load = 1; s.run(8000); ck("load back", near(s.mot(), 3), s);
    s.local(2); s.run(6000); ck("2.0 V while running", near(s.mot(), 2), s);
    s.out(false); s.run(4000); ck("off: supply back to plain 2.00", s.set == 2.0f && s.vc.own == Vc::SELF, s);
    for (int k = 0; k < 5; ++k) { s.out(true); s.run(5000); s.out(false); s.run(3000); } s.out(true); s.run(5000); ck("on/off 5 times: no creep", near(s.mot(), 2), s);
    s.set = 2.6f; s.run(6000); ck("knob on the supply 2.6: left alone", s.set == 2.6f && s.vc.own == Vc::NONE, s); }
  { Sim s; s.vc.mohm = 88; s.set = s.in.vset = 3; s.out(true); s.run(6000); ck("switched on, voltage from the supply", near(s.mot(), 3), s); }
  { Sim s; s.vc.mohm = 88; s.phone = true; s.appWrite(3.0f); s.vc.phoneTarget(3000); s.out(true); s.run(3000); s.appWrite(3.08f); s.run(8000);
    ck("app compensates: CoreS3 adds nothing", s.set == 3.08f && s.vc.own == Vc::PHONE && s.vc.known(s.in.vset), s);
    s.phone = false; s.run(8000); ck("phone gone: CoreS3 goes on at 3.0", near(s.mot(), 3) && s.vc.own == Vc::SELF, s);
    s.phone = true; s.appWrite(2.5f); s.run(3000); ck("app sets again: taken over", s.set == 2.5f && s.vc.own == Vc::PHONE && !s.vc.known(s.in.vset), s);
    s.vc.phoneTarget(2500); s.local(3); s.run(5000); s.vc.phoneTarget(2500); s.run(2000); ck("CoreS3 sets 3.0 with the app connected", near(s.mot(), 3) && s.vc.own == Vc::SELF, s); }
  { Sim s; s.vc.mohm = 88; s.phone = true; s.appWrite(3.09f); s.out(true); s.run(3000); s.phone = false; s.run(6000); ck("phone gone, target unknown: left alone", s.set == 3.09f && s.vc.own == Vc::NONE, s); }
  { Sim s; s.vc.mohm = 300; s.set = 1; s.local(1.0f); s.load = 6; s.out(true); s.run(8000); ck("wrong 300 mOhm, 1.0 V: at most +25 %", s.maxSet <= 1.2501f, s); }
  { Sim s; s.vc.mohm = 300; s.local(3.0f); s.load = 3; s.out(true); s.run(8000); ck("wrong 300 mOhm, 3.0 V: at most +0.4", s.maxSet <= 3.4001f, s); }
  { Sim s; s.vc.mohm = 88; s.limit = 0.6f; s.local(3); s.out(true); s.run(8000); ck("current limit: does not push up", s.maxSet <= 3.0501f, s); }
  { Sim s; s.vc.mohm = 88; s.local(3); s.out(true); s.run(6000); s.hold = true; const float a = s.set; s.load = 2; s.run(5000); ck("measuring: supply stands still", s.set == a, s); s.hold = false; s.run(5000); ck("then goes on", near(s.mot(), 3), s);
    s.vc.mohm = 0; s.run(4000); ck("switched off: back to 3.00", s.set == 3.0f, s); }
  { Sim s; s.vc.mohm = 88; s.local(1.5f); s.out(true); s.run(3000); for (float v = 1.5f; v <= 3.0f; v += 0.15f) { s.local(v); s.run(100); } s.local(3); s.run(5000); ck("glide 1.5 -> 3.0 (break-in)", near(s.mot(), 3) && s.maxMot < 3.04f, s); }
  { Sim s; s.vc.mohm = 88; s.local(12); s.out(true); s.load = .3f; s.run(8000); ck("12 V: at most 12.4", s.maxSet <= 12.401f, s); }
  printf(bad ? "%d FAILED\n" : "all ok\n", bad); return bad;
}
