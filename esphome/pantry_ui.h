#pragma once
// State and text helpers for pantry-scanner.yaml's display.
// The YAML owns the LVGL widgets; this file keeps the data they show
// (last scan, put-away trip, offline queue, summary) and formats it,
// so the YAML lambdas stay short.

#include <algorithm>
#include <cstring>
#include <ctime>
#include <map>
#include <string>
#include <vector>
#include "lvgl.h"
#include "esphome/components/json/json_util.h"
#include "esphome/core/helpers.h"
#include "esphome/core/preferences.h"
#ifdef USE_ESP32
#include "esp_app_desc.h"
#endif
#ifdef USE_WIFI
#include <span>
#include "esphome/components/wifi/wifi_component.h"
#endif

namespace pantry {

// ── colours: the app's, with greys on the 16-bit screen's neutral steps ──

namespace col {
// Put away looks like take out; only the band title, its line and the arrows show the accent.
constexpr uint32_t BG = 0x202020, BG_IN = 0x202020;
constexpr uint32_t CARD = 0x282828, CARD_IN = 0x282828, SIDE_IN = 0x282828;
constexpr uint32_t TEXT = 0xF2F1EE, MUTED = 0xB0B0B0, DIM = 0xA0A0A0, FAINT = 0x686868;
constexpr uint32_t GREEN = 0x5CC46E, AMBER = 0xF2AC44, RED = 0xEA4F7F, RED_TEXT = 0xFF8FB0;
constexpr uint32_t BLUE = 0xCC4329, BLUE_TEXT = 0xFF8A72;  // the tomato accent now; the names stay
}  // namespace col

// ── tiny LVGL helpers ────────────────────────────────────────────────────

inline void show(lv_obj_t *o, bool on) {
  if (on)
    lv_obj_remove_flag(o, LV_OBJ_FLAG_HIDDEN);
  else
    lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN);
}
// Nothing on the wall screen scrolls. LVGL makes any widget scrollable once its content
// is a pixel bigger than it (the buttons' icon + label is), so a drag would move it.
inline void no_scroll(lv_obj_t *o) {
  lv_obj_remove_flag(o, LV_OBJ_FLAG_SCROLLABLE);
  for (uint32_t i = 0; i < lv_obj_get_child_count(o); i++) no_scroll(lv_obj_get_child(o, i));
}
inline void set_text(lv_obj_t *o, const std::string &s) { lv_label_set_text(o, s.c_str()); }
inline void fg(lv_obj_t *o, uint32_t c) { lv_obj_set_style_text_color(o, lv_color_hex(c), LV_PART_MAIN); }
inline void bg(lv_obj_t *o, uint32_t c) { lv_obj_set_style_bg_color(o, lv_color_hex(c), LV_PART_MAIN); }
inline void border(lv_obj_t *o, uint32_t c) { lv_obj_set_style_border_color(o, lv_color_hex(c), LV_PART_MAIN); }
inline void border_width(lv_obj_t *o, int w) { lv_obj_set_style_border_width(o, w, LV_PART_MAIN); }

// ── summary for the home tiles and the night screen ─────────────────────────

struct Soon {
  std::string name;
  int n, days;
};
struct RecentScan {
  std::string title, ago;
  int units;
};
struct CountTodo {
  std::string name;
  int expected;
};
// A stocktake the wall has joined (summary.count): the wall shows it instead of home.
struct CountBrief {
  bool active = false;
  int id = 0, checked = 0, total = 0, more = 0;
  std::string place;
  std::vector<CountTodo> todo;
};
struct Summary {
  int low_count = 0, expiring_count = 0, inbox_count = 0;
  std::vector<std::string> low;
  std::vector<Soon> soon;
  std::vector<RecentScan> recent;   // the home screen's RECENTLY: last three scans
  CountBrief count;
  // THAW TONIGHT: the oldest home-made pack in a freezer ("Goulash", "800 g · 7 months").
  std::string thaw_name, thaw_what;
};
inline Summary summary;
// A scan reply brought the tiles along (?summary=1): render_reply repaints them.
inline bool summary_fresh = false;
// The last GET /api/summary as it came: the next one is only painted if it differs.
// Cleared when a scan reply brings tiles, as the screen no longer shows that one.
inline std::string summary_body;
// The check-in's answer for checkin_done (pantry-settings.yaml), and the changes it sent.
inline int checkin_status = 0;
inline std::string checkin_reply;
inline std::map<std::string, std::string> checkin_sent;

inline Summary read_summary(JsonObject o) {
  Summary s;
  s.low_count = o["low_count"] | 0;
  s.expiring_count = o["expiring_count"] | 0;
  s.inbox_count = o["inbox_count"] | 0;
  JsonArray low = o["low"], soon = o["soon"];
  for (JsonVariant v : low) s.low.push_back(v | "");
  for (JsonVariant v : soon)
    s.soon.push_back(Soon{v["name"] | "", v["n"] | 1, v["days"] | 0});
  for (JsonVariant v : o["recent"].as<JsonArray>())
    s.recent.push_back(RecentScan{v["title"] | "", v["ago"] | "", v["units"] | 0});
  JsonObject th = o["thaw"];
  if (!th.isNull()) {
    s.thaw_name = th["name"] | "";
    std::string amt = th["amount"] | "", age = th["age"] | "";
    s.thaw_what = amt.empty() ? age : age.empty() ? amt : amt + " · " + age;
  }
  JsonObject c = o["count"];
  if (!c.isNull()) {
    s.count.active = true;
    s.count.id = c["id"] | 0;
    s.count.place = c["place"] | "";
    s.count.checked = c["checked"] | 0;
    s.count.total = c["total"] | 0;
    s.count.more = c["more"] | 0;
    for (JsonVariant t : c["todo"].as<JsonArray>()) s.count.todo.push_back(CountTodo{t["name"] | "", t["expected"] | 0});
  }
  return s;
}

// GET /api/summary on its own: at boot, every minute, and as the "is the server back?" probe.
inline bool parse_summary(const std::string &body) {
  return esphome::json::parse_json(body, [](JsonObject o) -> bool {
    summary = read_summary(o);
    return true;
  });
}

// ── one scan reply (see scanReply in src/lib/server/inventory.js) ──────────

struct Reply {
  std::string status, mode, title, detail, meta, image, qr, code, location;
  std::string pkg, packed, use_by, left_text, older;
  int count = 0, prev = 0, units = 0, event_id = 0, list_count = 0, use_by_days = 0;
  bool has_use_by = false, last_one = false, on_list = false;
  // A scan into a stocktake (status "count"): how many counted here, how many expected.
  int counted = 0, expected = 0, count_id = 0, product_id = 0, item_id = 0;
  bool is_new = false;
};

inline Reply last;

inline bool parse_reply(const std::string &body, Reply &r) {
  r = Reply{};
  return esphome::json::parse_json(body, [&r](JsonObject o) -> bool {
    r.status = o["status"] | "error";
    r.mode = o["mode"] | "";
    r.title = o["title"] | "";
    r.detail = o["detail"] | "";
    r.meta = o["meta"] | "";
    r.image = o["image"] | "";
    r.qr = o["qr"] | "";
    r.code = o["code"] | "";
    r.location = o["location"] | "";
    r.pkg = o["pkg"] | "";
    r.packed = o["packed"] | "";
    r.use_by = o["use_by"] | "";
    r.left_text = o["left_text"] | "";
    r.older = o["older"] | "";
    r.count = o["count"] | 0;
    r.prev = o["prev"] | r.count;
    r.units = o["units"] | 0;
    r.event_id = o["event_id"] | 0;
    r.list_count = o["list_count"] | 0;
    r.has_use_by = o["use_by_days"].is<int>();
    r.use_by_days = o["use_by_days"] | 0;
    r.last_one = o["last_one"] | false;
    r.on_list = o["on_list"] | false;
    r.counted = o["counted"] | 0;
    r.expected = o["expected"] | 0;
    r.count_id = o["count_id"] | 0;
    r.product_id = o["product_id"] | 0;
    r.item_id = o["item_id"] | 0;
    r.is_new = o["is_new"] | false;
    if (o["summary"].is<JsonObject>()) {
      summary = read_summary(o["summary"]);
      summary_fresh = true;
      summary_body.clear();
    }
    return true;
  });
}

inline void error_reply(const std::string &title, const std::string &meta) {
  last = Reply{};
  last.status = "error";
  last.title = title;
  last.meta = meta;
}

// ── put-away trip: what this unpacking session added, newest first ─────────

struct TripRow {
  int event_id;
  std::string name;
  int units;
  std::string status;  // ok | unknown | lookup
};
inline std::vector<TripRow> trip;

inline void trip_put(const Reply &r) {
  if (r.event_id <= 0 || r.mode != "in") return;
  std::string name = r.status == "unknown" ? "New item" : r.status == "lookup" ? "Looking up…" : r.title;
  for (auto &t : trip) {
    if (t.event_id == r.event_id) {
      t.name = name;
      t.units = r.units;
      t.status = r.status;
      return;
    }
  }
  trip.insert(trip.begin(), TripRow{r.event_id, name, r.units, r.status});
}

inline void trip_drop(int event_id) {
  trip.erase(std::remove_if(trip.begin(), trip.end(), [=](const TripRow &t) { return t.event_id == event_id; }),
             trip.end());
}

inline int trip_items() {
  int n = 0;
  for (auto &t : trip) n += t.units;
  return n;
}

// ── offline queue: scans kept on the device until the server is back ────────

// Every scan gets an id made here and the time it was read. The server books an id
// once (src/lib/server/inventory.js), so a scan whose reply got lost on the weak
// Wi-Fi can be sent again without counting twice, and a scan sent later keeps the
// time it really happened. The queue is kept in flash as well, so a restart (power
// cut, update, crash) doesn't lose what's waiting.

struct Queued {
  std::string code;
  bool in;
  uint32_t id;     // never 0
  uint32_t at;     // Unix time it was scanned; 0 while the clock isn't set yet
  uint8_t tries;   // server errors so far; it gives up on one after a few
};
constexpr size_t QUEUE_MAX = 40;
inline std::vector<Queued> queue;

inline Queued new_scan(const std::string &code, bool in) {
  uint32_t id = esphome::random_uint32();
  if (!id) id = 1;
  time_t now = ::time(nullptr);
  return Queued{code, in, id, now > 1700000000 ? (uint32_t) now : 0u, 0};
}

// The flash copy: fixed size, as preferences are plain bytes.
struct StoredScan {
  char code[64];
  uint8_t in;
  uint32_t id, at;
};
struct StoredQueue {
  uint8_t n;
  StoredScan scans[QUEUE_MAX];
};
inline esphome::ESPPreferenceObject queue_pref;
inline bool queue_pref_ready = false;

inline void queue_save() {
  if (!queue_pref_ready) return;
  StoredQueue s{};
  for (auto &q : queue) {
    if (q.code.size() >= sizeof(s.scans[0].code)) continue;   // too long to keep; RAM still has it
    auto &d = s.scans[s.n++];
    strncpy(d.code, q.code.c_str(), sizeof(d.code) - 1);
    d.in = q.in;
    d.id = q.id;
    d.at = q.at;
  }
  queue_pref.save(&s);
  esphome::global_preferences->sync();   // now, not at the next flash write interval
}

/** On boot: what was still waiting when it went down. */
inline void queue_load() {
  queue_pref = esphome::global_preferences->make_preference<StoredQueue>(0x50514E31 /* "PQN1" */, true);
  queue_pref_ready = true;
  StoredQueue s{};
  if (!queue_pref.load(&s)) return;
  queue.clear();
  for (uint8_t i = 0; i < s.n && i < QUEUE_MAX; i++) {
    auto &d = s.scans[i];
    d.code[sizeof(d.code) - 1] = 0;
    if (d.code[0] && d.id) queue.push_back(Queued{d.code, d.in != 0, d.id, d.at, 0});
  }
}

inline void enqueue(const Queued &q) {
  // The same scan again (a send that failed twice): it's already waiting.
  for (auto &w : queue)
    if (w.id == q.id) return;
  if (queue.size() >= QUEUE_MAX) queue.erase(queue.begin());
  queue.push_back(q);
  queue_save();
}

inline void dequeue() {
  if (queue.empty()) return;
  queue.erase(queue.begin());
  queue_save();
}

/**
 * What flush_queue does with the oldest waiting scan after the server answered:
 * booked (2xx), or a request it will never take (400, 404…): done with it.
 * A server error or a refused token: try again later, giving up on a scan only
 * after 5 server errors so one bad scan can't hold up the rest for ever.
 * Returns whether to keep sending.
 */
inline bool queue_answered(int status) {
  if (queue.empty()) return false;
  if (status == 401 || status == 403) return false;   // its token: wait for it to be fixed, drop nothing
  bool retry = status == 408 || status == 429 || status >= 500;
  if (!retry || ++queue.front().tries >= 5) {
    dequeue();
    return true;
  }
  return false;
}

// ── UNDO list: this scanner's recent scans (GET /api/scan/recent) ──────────

struct Recent {
  int event_id;
  std::string title, ago;
  bool in, unknown;
  int units;
};
inline std::vector<Recent> recent;

inline bool parse_recent(const std::string &body) {
  JsonDocument doc = esphome::json::parse_json(body);
  if (!doc.is<JsonArray>()) return false;
  recent.clear();
  for (JsonVariant v : doc.as<JsonArray>()) {
    std::string mode = v["mode"] | "out";
    recent.push_back(Recent{v["event_id"] | 0, v["title"] | "", v["ago"] | "", mode == "in", v["unknown"] | false,
                            v["units"] | 1});
  }
  return true;
}

// ── settings: kept on the server, changed here, in the app, on the page or in HA ──
// POST /api/device every 15 s (see checkIn in src/lib/server/devices.js).

struct Settings {
  int brightness = 80, sleep_after = 60, volume = 70, night_from = 23, night_until = 6;
  bool scanner_beeps = true;
  std::string scan_mode = "Auto", sensitivity = "Medium", location = "Pantry";
};
inline Settings settings;
inline std::string dev_version;               // the server's, from the last check-in
inline std::vector<std::string> places;       // "Pantry › Shelves", for the place buttons
inline std::vector<std::string> commands;     // "beep", "restart", waiting to run
inline std::map<std::string, std::string> changed;   // changed here, not sent yet: key → JSON value
inline bool applying = false;                 // settings coming from the server: not changes of ours
inline bool synced_once = false;              // the first check-in sends all our settings
// "Install on the scanner" in the app: where to download the firmware, its MD5,
// and how the last try went ("" or "failed", reported at check-in).
inline std::string fw_path, fw_md5, fw_state;

/** The running program's fingerprint (its SHA-256, 16 hex digits): the app compares it
 *  with the uploaded firmware's. Empty in the simulator. */
inline std::string build_id() {
#ifdef USE_ESP32
  char b[17] = {0};
  esp_app_get_elf_sha256(b, sizeof b);
  return b;
#else
  return "";
#endif
}

inline std::string jstr(const std::string &s) {
  std::string out = "\"";
  for (char c : s) {
    if (c == '"' || c == '\\') out += '\\';
    out += c;
  }
  return out + "\"";
}

/** A setting changed on this scanner (its screen, its page, HA): remember it for the server. */
inline void note_change(const std::string &key, const std::string &json_value) {
  // Before the first check-in these are just restored values: the server's win.
  if (!applying && synced_once) changed[key] = json_value;
}
inline void set_int(const std::string &key, int v) {
  if (key == "brightness") settings.brightness = v;
  else if (key == "sleep_after") settings.sleep_after = v;
  else if (key == "volume") settings.volume = v;
  else if (key == "night_from") settings.night_from = v;
  else if (key == "night_until") settings.night_until = v;
  note_change(key, std::to_string(v));
}
inline void set_str(const std::string &key, const std::string &v) {
  if (key == "scan_mode") settings.scan_mode = v;
  else if (key == "sensitivity") settings.sensitivity = v;
  else if (key == "location") settings.location = v;
  note_change(key, jstr(v));
}
inline void set_bool(const std::string &key, bool v) {
  if (key == "scanner_beeps") settings.scanner_beeps = v;
  note_change(key, v ? "true" : "false");
}

/** "Dec  5 2026" → "5 Dec 2026": when this firmware was built. */
inline std::string build_date() {
  std::string d = __DATE__;
  std::string day = d.substr(4, 2);
  if (day[0] == ' ') day = day.substr(1);
  return day + " " + d.substr(0, 3) + " " + d.substr(7, 4);
}

/** The check-in body. Wi-Fi details come from the board when it has Wi-Fi. */
inline std::string checkin_body(const std::string &ssid, int rssi, const std::string &ip, const std::string &last_scan) {
  std::string b = "{\"version\":" + jstr(dev_version) + ",\"status\":{\"firmware\":" + jstr(build_date()) +
                  ",\"uptime\":" + std::to_string(esphome::millis() / 1000) + ",\"last_scan\":" + jstr(last_scan) +
                  ",\"build\":" + jstr(build_id());
  if (!fw_state.empty()) b += ",\"update\":" + jstr(fw_state);
  if (!ssid.empty()) b += ",\"ssid\":" + jstr(ssid) + ",\"rssi\":" + std::to_string(rssi) + ",\"ip\":" + jstr(ip);
  b += "}";
  if (!synced_once) {
    auto &s = settings;
    b += ",\"settings\":{\"brightness\":" + std::to_string(s.brightness) + ",\"sleep_after\":" + std::to_string(s.sleep_after) +
         ",\"volume\":" + std::to_string(s.volume) + ",\"night_from\":" + std::to_string(s.night_from) +
         ",\"night_until\":" + std::to_string(s.night_until) + ",\"scanner_beeps\":" + (s.scanner_beeps ? "true" : "false") +
         ",\"scan_mode\":" + jstr(s.scan_mode) + ",\"sensitivity\":" + jstr(s.sensitivity) + ",\"location\":" + jstr(s.location) + "}";
  }
  if (!changed.empty()) {
    b += ",\"changed\":{";
    bool first = true;
    for (auto &kv : changed) {
      if (!first) b += ",";
      first = false;
      b += jstr(kv.first) + ":" + kv.second;
    }
    b += "}";
  }
  return b + "}";
}

/** The server's answer. True when it brought settings (then they're in `settings`). */
inline bool parse_checkin(const std::string &body) {
  bool got = false;
  esphome::json::parse_json(body, [&got](JsonObject o) -> bool {
    dev_version = o["version"] | dev_version.c_str();
    JsonObject s = o["settings"];
    if (!s.isNull()) {
      got = true;
      settings.brightness = s["brightness"] | settings.brightness;
      settings.sleep_after = s["sleep_after"] | settings.sleep_after;
      settings.volume = s["volume"] | settings.volume;
      settings.night_from = s["night_from"] | settings.night_from;
      settings.night_until = s["night_until"] | settings.night_until;
      settings.scanner_beeps = s["scanner_beeps"] | settings.scanner_beeps;
      settings.scan_mode = s["scan_mode"] | settings.scan_mode.c_str();
      settings.sensitivity = s["sensitivity"] | settings.sensitivity.c_str();
      settings.location = s["location"] | settings.location.c_str();
    }
    if (o["places"].is<JsonArray>()) {
      places.clear();
      for (JsonVariant v : o["places"].as<JsonArray>()) places.push_back(v | "");
    }
    for (JsonVariant v : o["commands"].as<JsonArray>()) commands.push_back(v | "");
    JsonObject fw = o["firmware"];
    if (!fw.isNull()) {
      fw_path = fw["path"] | "";
      fw_md5 = fw["md5"] | "";
    }
    return true;
  });
  return got;
}

// ── Wi-Fi, when the board has it (the simulator doesn't) ──────────────────

struct WifiNow {
  bool has = false;
  std::string ssid, ip;
  int rssi = 0;
};
inline WifiNow wifi_now() {
  WifiNow n;
#ifdef USE_WIFI
  auto *w = esphome::wifi::global_wifi_component;
  if (w != nullptr && w->is_connected()) {
    char b[esphome::wifi::SSID_BUFFER_SIZE] = {0};
    n.ssid = w->wifi_ssid_to(std::span<char, esphome::wifi::SSID_BUFFER_SIZE>(b, sizeof b));
    n.rssi = w->wifi_rssi();
    char ib[esphome::network::IP_ADDRESS_BUFFER_SIZE] = {0};
    n.ip = w->wifi_sta_ip_addresses()[0].str_to(ib);
    n.has = true;
  }
#endif
  return n;
}

struct Network {
  std::string ssid;
  int rssi;
  bool locked;
};
/** Networks from the last Wi-Fi scan, strongest first, without the one we're on. */
inline std::vector<Network> wifi_networks(size_t max) {
  std::vector<Network> out;
#ifdef USE_WIFI
  auto *w = esphome::wifi::global_wifi_component;
  if (w == nullptr) return out;
  std::string current = wifi_now().ssid;
  for (auto &r : w->get_scan_result()) {
    std::string ssid(r.get_ssid().c_str(), r.get_ssid().size());
    if (ssid.empty() || ssid == current) continue;
    bool dup = false;
    for (auto &o : out) dup |= o.ssid == ssid;
    if (!dup) out.push_back(Network{ssid, r.get_rssi(), r.get_with_auth()});
  }
  std::sort(out.begin(), out.end(), [](const Network &a, const Network &b) { return a.rssi > b.rssi; });
  if (out.size() > max) out.resize(max);
#endif
  return out;
}
/** −81 → "weak": how a signal reads. */
inline const char *signal_word(int rssi) { return rssi >= -67 ? "good" : rssi >= -75 ? "fair" : "weak"; }

/** "Pantry › Shelves" → "Shelves"; the whole path when it's short. */
inline std::string place_short(const std::string &path) {
  if (path.size() <= 22) return path;
  size_t i = path.rfind(" › ");
  return i == std::string::npos ? path : path.substr(i + 5);
}

// ── formatting ─────────────────────────────────────────────────────────

// Package labels: PNTRY:I:000017, or since the labels became links, HTTPS://PANTRY.EXAMPLE.COM/I/17.
inline bool is_package(const std::string &code) {
  if (code.rfind("PNTRY:I:", 0) == 0 || code.rfind("pntry:i:", 0) == 0) return true;
  size_t i = code.rfind("/I/");
  return i != std::string::npos && code.find("://") != std::string::npos && i + 3 < code.size();
}
/** "000017" or "17": the number after the prefix. */
inline std::string package_no(const std::string &code) {
  size_t i = code.rfind('/');
  return code.substr(i != std::string::npos && code.find("://") != std::string::npos ? i + 1 : 8);
}

/** "8 076809 513753" for an EAN-13, groups of four for anything else. */
inline std::string pretty_code(const std::string &code) {
  if (is_package(code)) return "Package #" + package_no(code);
  if (code.size() == 13) return code.substr(0, 1) + " " + code.substr(1, 6) + " " + code.substr(7);
  std::string out;
  for (size_t i = 0; i < code.size(); i++) {
    if (i && i % 4 == 0) out += ' ';
    out += code[i];
  }
  return out;
}

/** Short enough for one row of the offline queue. */
inline std::string short_code(const std::string &code) {
  if (is_package(code)) return "Package #" + package_no(code);
  if (code.size() > 8) return code.substr(0, 1) + " " + code.substr(1, 6) + " …";
  return code;
}

// Names for the offline queue: what each code scanned here turned out to be, so
// WAITING TO SEND reads "Nutella" rather than "8 000500 …". The most recent
// NAMES_MAX are kept, in RAM: a Wi-Fi drop is the usual offline, not a restart.
struct KnownName {
  std::string code, name;
};
constexpr size_t NAMES_MAX = 80;
inline std::vector<KnownName> known_names;

inline void remember_name(const std::string &code, const Reply &r) {
  if (code.empty() || r.title.empty() || r.is_new || r.mode == "undo") return;
  if (r.status != "ok" && r.status != "empty" && r.status != "count") return;   // not unknown, lookup, error
  for (auto it = known_names.begin(); it != known_names.end(); ++it) {
    if (it->code == code) {
      known_names.erase(it);
      break;
    }
  }
  if (known_names.size() >= NAMES_MAX) known_names.erase(known_names.begin());
  known_names.push_back(KnownName{code, r.title});
}

/** The name this unit knows for a code, or "". */
inline std::string name_for(const std::string &code) {
  for (auto it = known_names.rbegin(); it != known_names.rend(); ++it)
    if (it->code == code) return is_package(code) ? it->name + " #" + package_no(code) : it->name;
  return "";
}

/** One row of the offline queue: the name if this unit has seen the code, else the code. */
inline std::string queue_name(const std::string &code) {
  std::string n = name_for(code);
  return n.empty() ? short_code(code) : n;
}

// Scans sent and not answered yet, by request number (pantry_net.h), oldest first; and
// the code of the scan whose answer is on screen ("Putting it back" sends it again).
inline std::map<uint32_t, Queued> inflight;
inline std::string last_code;

inline std::string join(const std::vector<std::string> &v, const char *sep, size_t max) {
  std::string out;
  for (size_t i = 0; i < v.size() && i < max; i++) {
    if (i) out += sep;
    out += v[i];
  }
  return out;
}

inline std::string days_text(int d) {
  if (d < 0) return "expired";
  if (d == 0) return "today";
  return std::to_string(d) + " d";
}

/** USE SOON tile body: "Beef mince ×2 · 6 d", soonest first, the urgent ones in amber. */
inline std::string soon_text(size_t max) {
  std::string out;
  for (size_t i = 0; i < summary.soon.size() && i < max; i++) {
    auto &s = summary.soon[i];
    if (i) out += "\n";
    out += s.name;
    if (s.n > 1) out += " ×" + std::to_string(s.n);
    out += s.days <= 7 ? " · #F2AC44 " + days_text(s.days) + "#" : " · " + days_text(s.days);
  }
  return out;
}

inline std::string mmss(int s) {
  char buf[16];
  snprintf(buf, sizeof buf, "%d:%02d", s / 60, s % 60);
  return buf;
}


// ── the naming keyboard: Slovenian QWERTZ, with č š ž ──────────────────────
// LVGL's own maps have none of them. Starts with capitals for the first letter,
// then goes to small ones (like a phone). "ABC" / "abc" switch by hand.

#define PANTRY_KB_CTRL (LV_BUTTONMATRIX_CTRL_NO_REPEAT | LV_BUTTONMATRIX_CTRL_CLICK_TRIG | LV_BUTTONMATRIX_CTRL_CHECKED)
inline const char *const KB_LOWER[] = {
    "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", LV_SYMBOL_BACKSPACE, "\n",
    "q", "w", "e", "r", "t", "z", "u", "i", "o", "p", "š", "\n",
    "a", "s", "d", "f", "g", "h", "j", "k", "l", "č", "ž", "\n",
    "ABC", "y", "x", "c", "v", "b", "n", "m", ",", ".", "-", "\n",
    " ", LV_SYMBOL_OK, ""};
inline const char *const KB_UPPER[] = {
    "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", LV_SYMBOL_BACKSPACE, "\n",
    "Q", "W", "E", "R", "T", "Z", "U", "I", "O", "P", "Š", "\n",
    "A", "S", "D", "F", "G", "H", "J", "K", "L", "Č", "Ž", "\n",
    "abc", "Y", "X", "C", "V", "B", "N", "M", "&", "'", "%", "\n",
    " ", LV_SYMBOL_OK, ""};
#define KC(x) ((lv_buttonmatrix_ctrl_t) (x))
inline const lv_buttonmatrix_ctrl_t KB_CTRL[] = {
    KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(2 | LV_BUTTONMATRIX_CTRL_CHECKED),
    KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1),
    KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1),
    KC(2 | PANTRY_KB_CTRL), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1), KC(1),
    KC(8), KC(3 | LV_BUTTONMATRIX_CTRL_CHECKED | LV_BUTTONMATRIX_CTRL_NO_REPEAT)};
#undef KC

inline bool kb_first_capital = false;

inline void name_keyboard(lv_obj_t *kb) {
  static bool once = false;
  lv_keyboard_set_map(kb, LV_KEYBOARD_MODE_TEXT_LOWER, KB_LOWER, KB_CTRL);
  lv_keyboard_set_map(kb, LV_KEYBOARD_MODE_TEXT_UPPER, KB_UPPER, KB_CTRL);
  lv_keyboard_set_mode(kb, LV_KEYBOARD_MODE_TEXT_UPPER);
  kb_first_capital = true;
  if (once) return;
  once = true;
  // After the first letter, small letters (unless "ABC" was pressed since).
  lv_obj_add_event_cb(lv_keyboard_get_textarea(kb), [](lv_event_t *e) {
    lv_obj_t *kb = (lv_obj_t *) lv_event_get_user_data(e);
    if (!kb_first_capital) return;
    const char *t = lv_textarea_get_text((lv_obj_t *) lv_event_get_target(e));
    if (t && *t) {
      kb_first_capital = false;
      if (lv_keyboard_get_mode(kb) == LV_KEYBOARD_MODE_TEXT_UPPER) lv_keyboard_set_mode(kb, LV_KEYBOARD_MODE_TEXT_LOWER);
    }
  }, LV_EVENT_VALUE_CHANGED, kb);
}

}  // namespace pantry
