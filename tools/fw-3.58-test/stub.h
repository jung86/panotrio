// Computer test of the CoreS3 power-supply code (pano_remote.h + the button code of pano_c3ui.h): FreeRTOS, USB host, Wi-Fi, screen
// are small stand-ins, the DPS-150, the motor and the relay are simulated. Virtual time: tasks are coroutines, nothing waits really.
#pragma once
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <cstdint>
#include <cmath>
#include <atomic>
#include <map>
#include <string>
#include <vector>
#include <deque>
#include <functional>
#include <algorithm>
#include <ucontext.h>
#include <ctime>
#include <unistd.h>
// ---- time and tasks
static uint32_t T = 1000; static uint32_t millis() { return T; }
struct Co { ucontext_t c; std::vector<char> st; uint32_t wake; bool dead; void (*f)(void*); void* a; };
static std::vector<Co*> coros; static Co* curCo = nullptr; static ucontext_t schedC;
static void coMain() { curCo->f(curCo->a); curCo->dead = true; swapcontext(&curCo->c, &schedC); }
static void coNew(void (*f)(void*), void* a) { Co* k = new Co; k->st.resize(1 << 18); k->wake = T; k->dead = false; k->f = f; k->a = a; getcontext(&k->c); k->c.uc_stack.ss_sp = k->st.data(); k->c.uc_stack.ss_size = k->st.size(); k->c.uc_link = &schedC; makecontext(&k->c, coMain, 0); coros.push_back(k); }
static void coWait(uint32_t ms) { if (!curCo) return; curCo->wake = T + (ms ? ms : 1); swapcontext(&curCo->c, &schedC); }
static std::vector<std::function<void()>> everyMs; static bool supOn(); static void supLast();
static void run(uint32_t ms) { const uint32_t e = T + ms; while (T < e) { if (supOn()) supLast(); for (auto& f : everyMs) f(); for (size_t i = 0; i < coros.size(); ++i) { Co* k = coros[i]; if (!k->dead && (int32_t)(T - k->wake) >= 0) { curCo = k; swapcontext(&schedC, &k->c); curCo = nullptr; } } ++T; } }
#define pdMS_TO_TICKS(x) (x)
#define portMAX_DELAY 0xFFFFFFFFu
#define pdTRUE 1
#define IRAM_ATTR
typedef int portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED 0
#define portENTER_CRITICAL(x) (void)(x)
#define portEXIT_CRITICAL(x) (void)(x)
static void vTaskDelay(uint32_t ms) { coWait(ms); }
static void vTaskDelete(void*) { curCo->dead = true; swapcontext(&curCo->c, &schedC); }
static int xTaskCreatePinnedToCore(void (*f)(void*), const char*, int, void* a, int, void*, int) { coNew(f, a); return 1; }
struct Que { std::deque<std::vector<uint8_t>> d; size_t n, sz; }; typedef Que* QueueHandle_t; typedef int* SemaphoreHandle_t;
static QueueHandle_t xQueueCreate(int n, int sz) { return new Que{ {}, (size_t)n, (size_t)sz }; }
static int qPut(Que* q, const void* p, bool front) { if (q->d.size() >= q->n) return 0; std::vector<uint8_t> v((const uint8_t*)p, (const uint8_t*)p + q->sz); if (front) q->d.push_front(v); else q->d.push_back(v); return 1; }
static int xQueueSend(Que* q, const void* p, uint32_t) { return qPut(q, p, false); }
static int xQueueSendToFront(Que* q, const void* p, uint32_t) { return qPut(q, p, true); }
static int xQueueReceive(Que* q, void* p, uint32_t) { if (q->d.empty()) return 0; memcpy(p, q->d.front().data(), q->sz); q->d.pop_front(); return 1; }
static unsigned uxQueueMessagesWaiting(Que* q) { return q->d.size(); }
static SemaphoreHandle_t xSemaphoreCreateMutex() { return nullptr; } static void xSemaphoreTake(void*, uint32_t) {} static void xSemaphoreGive(void*) {}
struct esp_task_wdt_config_t { uint32_t a, b; bool c; }; static void esp_task_wdt_reconfigure(const esp_task_wdt_config_t*) {}
static void esp_fill_random(uint8_t* b, size_t n) { memset(b, 7, n); } static void mbedtls_sha256(const uint8_t*, size_t, uint8_t* o, int) { memset(o, 1, 32); }
struct String : std::string { using std::string::string; String() {} String(const std::string& s) : std::string(s) {} };
// ---- serial, prefs, board
static bool verbose = false; struct SerialT { operator bool() { return true; } template <class... A> void printf(const char* f, A... a) { if (verbose) { ::printf("   [%u] ", T); ::printf(f, a...); } } } Serial;
struct Prefs { std::map<std::string, std::string> s; std::map<std::string, uint32_t> u; std::vector<std::string> log;
  void getString(const char* k, char* o, size_t n) { auto i = s.find(k); if (i != s.end()) snprintf(o, n, "%s", i->second.c_str()); } void putString(const char* k, const char* v) { s[k] = v; }
  bool getBool(const char* k, bool d) { return u.count(k) ? u[k] : d; } void putBool(const char* k, bool v) { u[k] = v; } uint32_t getUInt(const char* k, uint32_t d) { return u.count(k) ? u[k] : d; } void putUInt(const char* k, uint32_t v) { u[k] = v; log.push_back(k); }
  int getInt(const char* k, int d) { return u.count(k) ? (int)u[k] : d; } void putInt(const char* k, int v) { u[k] = v; } int getUChar(const char* k, int d) { return u.count(k) ? u[k] : d; } void putUChar(const char* k, int v) { u[k] = v; } void putFloat(const char*, float) {} void remove(const char* k) { s.erase(k); u.erase(k); } } prefs;
struct Axp { uint8_t readRegister8(int) { return 0; } }; struct Pw { Axp Axp2101; void setExtOutput(bool) {} void setBatteryCharge(bool) {} void setUsbOutput(bool) {} int getVBUSVoltage() { return 5000; } }; static struct { Pw Power; } M5;
struct HWCDC { static bool isPlugged() { return false; } };
#define TFT_BLUE 1
#define OUTPUT 1
#define HIGH 1
#define LOW 0
#define RELAY_PIN_A 2
static void digitalWrite(int, int) {} static void pinMode(int, int) {}
static const char* APP_VER = "test"; static bool gActivated = true; static volatile bool gUnlocked = true, bleConn = false, gPhoneJob = false; static bool usbLink = false; static uint16_t gVcMohm = 0; static uint32_t gActiveMs = 0;
static uint8_t gDir = 0, gMode = 2, gRange = 0; static bool gRelayHigh = false, gRelayKeepPower = false, gRelayInit = false; static int gBatt = 80; static char gHang[8] = "", gDevId[12] = "AB12CD34"; static char sBig[8] = "400.0", sStatus[8] = "MATCH";
static uint16_t gBtnSeq = 0; static uint8_t gBtnKind = 0; static bool gTimeOk = false; static uint32_t gTimeLocal = 0, gTimeAtMs = 0, gTimeIn = 0; static std::atomic<bool> gTimePending{ false };
enum PanoMode { MODE_VIB, MODE_MIC, MODE_BOTH }; enum PanoRange { RANGE_AUTO, RANGE_LOW, RANGE_WIDE };
static void applyMode(PanoMode m) { gMode = m; } static void applyRange(PanoRange r) { gRange = r; } static bool winOn() { return false; } static void clearWindow(const char*) {}
static std::string lastBanner; static void showBanner(const char* t, uint16_t, uint32_t) { lastBanner = t; } static void bleUpdateInfo(bool) {} static void markActive() {} static uint16_t bleMtu() { return 180; } static void dpsNotify(const uint8_t*, size_t) {}
static void configTime(int, int, const char*, const char*, const char*) {}
static int restarts = 0; static struct { void restart() { ++restarts; } } ESP;
#define RTC_NOINIT_ATTR
namespace ota { static bool busy() { return false; } }
// ---- the simulated DPS-150, motor and relay
struct Sup { bool plugged = false, on = false; float v = 3, i = 3, ovp = 13, ocp = 5.2; int eatOff = 0; bool silent = false; uint32_t onMs = 0, lastOn = 0; int offs = 0, ons = 0, badRelay = 0, quickRelay = 0, relays = 0; std::vector<std::string> log; } S;
static bool supOn() { return S.on; } static void supLast() { S.lastOn = T; }
static void slog(const std::string& s) { char b[100]; snprintf(b, sizeof(b), "%u %s", T, s.c_str()); S.log.push_back(b); if (verbose) ::printf("      %s\n", b); }
static void applyDir(int d) { if (d != gDir) { ++S.relays; if (S.on) { ++S.badRelay; slog("RELAY WITH OUTPUT ON"); } else if (S.lastOn && T - S.lastOn < 900) { ++S.quickRelay; slog("relay, motor still turning"); } else slog(d ? "relay reverse" : "relay forward"); } gDir = d; gRelayInit = true; }
// ---- USB host
typedef int esp_err_t;
#define ESP_OK 0
typedef int* usb_host_client_handle_t; typedef int* usb_device_handle_t;
enum { USB_TRANSFER_STATUS_COMPLETED, USB_TRANSFER_STATUS_NO_DEVICE, USB_TRANSFER_STATUS_CANCELED, USB_TRANSFER_STATUS_ERROR };
struct usb_transfer_t { int status; int actual_num_bytes; uint8_t data_buffer[512]; int num_bytes; usb_device_handle_t device_handle; uint8_t bEndpointAddress; void (*callback)(usb_transfer_t*); int timeout_ms; };
struct usb_setup_packet_t { uint8_t bmRequestType, bRequest; uint16_t wValue, wIndex, wLength; };
struct usb_device_desc_t { uint16_t idVendor, idProduct; }; struct usb_config_desc_t { uint8_t bLength, bDescriptorType; uint16_t wTotalLength; uint8_t rest[60]; };
struct usb_host_client_event_msg_t { int event; struct { uint8_t address; } new_dev; }; enum { USB_HOST_CLIENT_EVENT_NEW_DEV, USB_HOST_CLIENT_EVENT_DEV_GONE };
struct usb_host_client_config_t { bool is_synchronous; int max_num_event_msg; struct { void (*client_event_callback)(const usb_host_client_event_msg_t*, void*); void* callback_arg; } async; };
struct usb_host_config_t { bool skip_phy_setup; int intr_flags; };
#define ESP_INTR_FLAG_LEVEL1 1
#define USB_HOST_LIB_EVENT_FLAGS_NO_CLIENTS 1
static void (*evCb)(const usb_host_client_event_msg_t*, void*) = nullptr; static bool regd = false, told = false; static usb_transfer_t* inT = nullptr; static int dummy;
struct Ev { uint32_t at; std::function<void()> f; }; static std::vector<Ev> evs;
static std::deque<std::vector<uint8_t>> rxq;
// 3.60: a USB port that behaves badly. deadFor = port power cycles until the device comes up again (or answers again); ctlHang = control
// transfers never end; libCrash = calls that stop the CoreS3 in the ESP-IDF 5.5 USB library (assert / abort)
struct Usb { int deadFor = 0; bool ctlHang = false, power = true, open = false, claimed = false; int cycles = 0, libCrash = 0; usb_transfer_t* ctlT = nullptr; } U;
static bool present() { return S.plugged && U.power; }
struct usb_host_lib_info_t { int num_devices, num_clients; }; static esp_err_t usb_host_lib_info(usb_host_lib_info_t* i) { i->num_devices = present(); i->num_clients = 1; return 0; }
static void frm(uint8_t reg, std::vector<uint8_t> d) { std::vector<uint8_t> f{ 0xF0, 0xA1, reg, (uint8_t)d.size() }; unsigned s = reg + d.size(); for (auto x : d) { f.push_back(x); s += x; } f.push_back(s & 255); for (size_t o = 0; o < f.size(); o += 64) rxq.emplace_back(f.begin() + o, f.begin() + std::min(f.size(), o + 64)); }
static void supGet(const uint8_t* f) { if (!S.plugged || U.deadFor > 0) return; const uint8_t cmd = f[1], reg = f[2]; const uint8_t* d = f + 4; float fv; memcpy(&fv, d, 4);
  if (cmd == 0xB1) { if (reg == 193) S.v = fv; else if (reg == 194) S.i = fv; else if (reg == 209) S.ovp = fv; else if (reg == 210) S.ocp = fv;
    else if (reg == 219) { if (d[0] == 1) { ++S.ons; S.on = true; slog("output ON"); } else { ++S.offs; if (S.eatOff > 0) { --S.eatOff; slog("OFF lost"); return; } if (S.on) slog("output OFF"); S.on = false; } if (!S.silent) frm(219, { (uint8_t)S.on }); } }
  else if (cmd == 0xA1 && !S.silent) { if (reg == 255) { std::vector<uint8_t> b(139, 0); auto p = [&](int o, float x) { memcpy(&b[o], &x, 4); }; p(0, 20); p(4, S.v); p(8, S.i); p(12, S.on ? S.v : 0); p(16, S.on ? 1.0f : 0); p(76, S.ovp); p(80, S.ocp); b[107] = S.on; b[109] = 1; frm(255, b); } else if (reg == 222) frm(222, { 'D', 'P', 'S' }); } }
static esp_err_t usb_host_transfer_submit(usb_transfer_t* t) { if (!S.plugged) return 1; if (t->bEndpointAddress & 0x80) { inT = t; return 0; } std::vector<uint8_t> v(t->data_buffer, t->data_buffer + t->num_bytes); evs.push_back({ T + 3, [=] { supGet(v.data()); t->status = 0; t->callback(t); } }); return 0; }
static esp_err_t usb_host_transfer_submit_control(usb_host_client_handle_t, usb_transfer_t* t) { if (U.ctlHang) { U.ctlT = t; return 0; } evs.push_back({ T + 2, [=] { t->status = 0; t->callback(t); } }); return 0; }
static void usbPump() { if (!regd) return; if (present() && !told && U.deadFor <= 0) { told = true; usb_host_client_event_msg_t m{}; m.event = USB_HOST_CLIENT_EVENT_NEW_DEV; m.new_dev.address = 1; evCb(&m, nullptr); } if (!present() && told) { told = false; if (U.ctlT) { usb_transfer_t* c = U.ctlT; U.ctlT = nullptr; c->status = 1; c->callback(c); } inT = nullptr; rxq.clear(); usb_host_client_event_msg_t m{}; m.event = USB_HOST_CLIENT_EVENT_DEV_GONE; evCb(&m, nullptr); }
  for (size_t i = 0; i < evs.size();) if ((int32_t)(T - evs[i].at) >= 0) { auto f = evs[i].f; evs.erase(evs.begin() + i); f(); } else ++i;
  if (inT && !rxq.empty()) { usb_transfer_t* t = inT; inT = nullptr; auto v = rxq.front(); rxq.pop_front(); memcpy(t->data_buffer, v.data(), v.size()); t->actual_num_bytes = v.size(); t->status = 0; t->callback(t); } }
static esp_err_t usb_host_client_handle_events(usb_host_client_handle_t, uint32_t ms) { for (uint32_t k = 0; k < ms; ++k) { usbPump(); coWait(1); } return 0; }
static esp_err_t usb_host_client_register(const usb_host_client_config_t* c, usb_host_client_handle_t*) { evCb = c->async.client_event_callback; regd = true; return 0; }
static esp_err_t usb_host_transfer_alloc(int, int, usb_transfer_t** t) { *t = new usb_transfer_t{}; return 0; }
static esp_err_t usb_host_install(const usb_host_config_t*) { return 0; } static esp_err_t usb_host_lib_handle_events(uint32_t, uint32_t*) { coWait(1000000); return 0; } static void usb_host_device_free_all() {}
static esp_err_t usb_host_lib_set_root_port_power(bool on) { if (on && !U.power) { ++U.cycles; if (U.deadFor > 0) --U.deadFor; if (!U.deadFor) U.ctlHang = false; } U.power = on; return 0; }
static esp_err_t usb_host_device_open(usb_host_client_handle_t, uint8_t, usb_device_handle_t* d) { if (!present()) return 1; *d = &dummy; rxq.clear(); return 0; }
static void usb_host_get_device_descriptor(usb_device_handle_t, const usb_device_desc_t** d) { static usb_device_desc_t x{ 0x2e3c, 0x5740 }; *d = &x; }
static esp_err_t usb_host_get_active_config_descriptor(usb_device_handle_t, const usb_config_desc_t** d) { static uint8_t b[] = { 9, 2, 32, 0, 1, 1, 0, 0x80, 50, 9, 4, 1, 0, 2, 0x0A, 0, 0, 0, 7, 5, 0x81, 2, 64, 0, 0, 7, 5, 0x01, 2, 64, 0, 0 }; *d = (const usb_config_desc_t*)b; return 0; }
static esp_err_t usb_host_interface_claim(usb_host_client_handle_t, usb_device_handle_t, int, int) { return 0; } static esp_err_t usb_host_interface_release(usb_host_client_handle_t, usb_device_handle_t, int) { return 0; } static esp_err_t usb_host_device_close(usb_host_client_handle_t, usb_device_handle_t) { if (U.ctlT) { ++U.libCrash; U.ctlT = nullptr; } inT = nullptr; return 0; }
static void usb_host_endpoint_halt(usb_device_handle_t, int) {} static void usb_host_endpoint_flush(usb_device_handle_t, int) {} static void usb_host_endpoint_clear(usb_device_handle_t, int) {}
// ---- Wi-Fi and server
enum { WL_CONNECTED = 3, WIFI_STA = 1, WIFI_OFF = 0, WIFI_AUTH_OPEN = 0 }; static struct { int status() { return 3; } int RSSI() { return -50; } int RSSI(int) { return -50; } String SSID(int) { return ""; } int encryptionType(int) { return 0; } void mode(int) {} void disconnect(bool = false) {} void setAutoReconnect(bool) {} void begin(const char*, const char*) {} int scanNetworks(bool, bool) { return 0; } void scanDelete() {} } WiFi;
struct NetworkClientSecure { void setCACertBundle(const uint8_t*, size_t) {} void stop() {} };
static std::function<std::string(const std::string&)> server; static std::string lastPost;
struct HTTPClient { std::string r; void setReuse(bool) {} void setTimeout(int) {} void end() {} bool begin(NetworkClientSecure&, const char*) { return true; } void addHeader(const char*, const char*) {} int POST(uint8_t* b, size_t n) { lastPost.assign((char*)b, n); coWait(150); r = server ? server(lastPost) : "F 3\n"; return 200; } String getString() { return String(r); } };
asm(".globl _binary_x509_crt_bundle_start\n_binary_x509_crt_bundle_start:\n.globl _binary_x509_crt_bundle_end\n_binary_x509_crt_bundle_end:\n.byte 0\n");
