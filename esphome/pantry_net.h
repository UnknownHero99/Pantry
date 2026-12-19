#pragma once
// Requests to the Pantry app, off the main loop.
//
// ESPHome's http_request waits on the loop that also draws the screen and reads the
// touch panel, so every slow moment on the Wi-Fi froze the wall: a scan, a check-in,
// the summary. Here two background threads do the requests instead:
//   - FG: what someone at the wall is waiting for (scans, −/+, lookups, the offline queue)
//   - BG: chores (the 15 s check-in, the summary), so a slow one never holds up a scan.
// Each keeps its connection to the server open between requests (the app keeps an idle
// one for 5 s), which saves the connection's round trip on the next scan. Answers go
// back to the loop, which picks them up with take() (pantry-ui.yaml, every 16 ms).
//
// Plain HTTP on the LAN, to the app's own port, as secrets.yaml has it. The same code
// runs on the board (lwIP sockets) and in the simulator (Linux sockets).

#include <atomic>
#include <cerrno>
#include <cstring>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <string>
#include <thread>

#include <fcntl.h>
#include <unistd.h>
#include <sys/time.h>
#ifdef USE_ESP_IDF
#include <sys/select.h>
#include "lwip/sockets.h"
#include "lwip/netdb.h"
#include "esp_pthread.h"
#else
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/select.h>
#include <sys/socket.h>
#endif

#include "esphome/core/hal.h"
#include "esphome/core/log.h"

namespace pantry {
namespace net {

enum Kind : uint8_t { SCAN, LOOKUP, ADJUST, QUEUE, SUMMARY, CHECKIN, KINDS };

struct Job {
  uint32_t seq;
  Kind kind;
  std::string method, path, body;
  int tag;  // the caller's own: an event id, a queued scan's id
};

struct Result {
  uint32_t seq = 0;
  Kind kind = SCAN;
  int tag = 0;
  int status = 0;  // the HTTP status, or 0 when no answer came (no Wi-Fi, no server, timeout)
  std::string body;
  uint32_t ms = 0;  // how long it took, from sending to the last byte
  bool reused = false;  // went over a connection kept open from before
};

constexpr int CONNECT_MS = 3000;   // to open a connection
constexpr int IO_MS = 4000;        // for each send and read after that
constexpr int KEEP_MS = 4000;      // reuse a connection idle this long at most (the app drops it at 5 s)
constexpr size_t MAX_BODY = 16384;

inline std::string host, port = "80", prefix, auth_header, host_header;
inline bool url_ok = false;
inline std::atomic<uint32_t> next_seq{1};

inline std::mutex mu;  // guards everything below, and each worker's queue
inline std::deque<Result> results;
inline int busy[KINDS] = {0};  // queued or in flight, per kind

struct Worker {
  std::deque<Job> jobs;
  std::condition_variable cv;
  int sock = -1;
  uint32_t used_at = 0;
  bool started = false;
};
inline Worker fg, bg;

inline Worker &worker_for(Kind k) { return k == SUMMARY || k == CHECKIN ? bg : fg; }

inline const char *kind_name(Kind k) {
  static const char *names[] = {"scan", "lookup", "adjust", "queued scan", "summary", "check-in"};
  return k < KINDS ? names[k] : "?";
}

// ── one connection ─────────────────────────────────────────────────────────

inline void drop(Worker &w) {
  if (w.sock >= 0) ::close(w.sock);
  w.sock = -1;
}

inline void set_timeouts(int s, int ms) {
  struct timeval tv;
  tv.tv_sec = ms / 1000;
  tv.tv_usec = (ms % 1000) * 1000;
  ::setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
  ::setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
}

/** A new connection to the server, or -1. Connecting waits CONNECT_MS at most. */
inline int open_conn() {
  struct addrinfo hints;
  memset(&hints, 0, sizeof hints);
  hints.ai_family = AF_INET;
  hints.ai_socktype = SOCK_STREAM;
  struct addrinfo *res = nullptr;
  if (::getaddrinfo(host.c_str(), port.c_str(), &hints, &res) != 0 || !res) return -1;
  int s = ::socket(res->ai_family, res->ai_socktype, res->ai_protocol);
  if (s < 0) {
    ::freeaddrinfo(res);
    return -1;
  }
  int fl = ::fcntl(s, F_GETFL, 0);
  ::fcntl(s, F_SETFL, fl | O_NONBLOCK);
  int r = ::connect(s, res->ai_addr, res->ai_addrlen);
  ::freeaddrinfo(res);
  if (r < 0 && errno != EINPROGRESS) {
    ::close(s);
    return -1;
  }
  if (r < 0) {
    fd_set wr;
    FD_ZERO(&wr);
    FD_SET(s, &wr);
    struct timeval tv = {CONNECT_MS / 1000, (CONNECT_MS % 1000) * 1000};
    int err = 0;
    socklen_t len = sizeof err;
    if (::select(s + 1, nullptr, &wr, nullptr, &tv) <= 0 || ::getsockopt(s, SOL_SOCKET, SO_ERROR, &err, &len) < 0 || err) {
      ::close(s);
      return -1;
    }
  }
  ::fcntl(s, F_SETFL, fl & ~O_NONBLOCK);
  set_timeouts(s, IO_MS);
  int one = 1;
  ::setsockopt(s, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);  // small requests: send now
  return s;
}

/** A kept connection the server hasn't closed meanwhile. */
inline bool still_open(int s) {
  char c;
  int n = ::recv(s, &c, 1, MSG_PEEK | MSG_DONTWAIT);
  if (n == 0) return false;  // closed by the server
  if (n > 0) return false;   // something unasked for: start clean
  return errno == EAGAIN || errno == EWOULDBLOCK;
}

inline bool send_all(int s, const std::string &data) {
  size_t off = 0;
  while (off < data.size()) {
    int n = ::send(s, data.data() + off, data.size() - off, 0);
    if (n <= 0) return false;
    off += n;
  }
  return true;
}

inline std::string lower(std::string s) {
  for (auto &c : s) c = (char) tolower((unsigned char) c);
  return s;
}

/**
 * Read one HTTP response. Returns the status, or 0 if it didn't come; `got_any` says
 * whether any of it arrived (none: a kept connection the server had just closed, which
 * is safe to try again on a new one). `keep` is false when the connection can't be reused.
 */
inline int read_response(int s, std::string &body, bool &keep, bool &got_any) {
  std::string buf;
  char tmp[1024];
  size_t hdr_end;
  got_any = false;
  keep = false;
  while ((hdr_end = buf.find("\r\n\r\n")) == std::string::npos) {
    if (buf.size() > 8192) return 0;
    int n = ::recv(s, tmp, sizeof tmp, 0);
    if (n <= 0) return 0;
    got_any = true;
    buf.append(tmp, n);
  }
  std::string head = buf.substr(0, hdr_end);
  std::string rest = buf.substr(hdr_end + 4);
  if (head.compare(0, 5, "HTTP/") != 0) return 0;
  size_t sp = head.find(' ');
  int status = sp == std::string::npos ? 0 : atoi(head.c_str() + sp + 1);
  if (status < 100) return 0;

  long length = -1;
  bool chunked = false;
  keep = head.compare(0, 8, "HTTP/1.1") == 0;
  size_t pos = head.find("\r\n");
  while (pos != std::string::npos && pos < head.size()) {
    size_t next = head.find("\r\n", pos + 2);
    std::string line = head.substr(pos + 2, (next == std::string::npos ? head.size() : next) - pos - 2);
    size_t colon = line.find(':');
    if (colon != std::string::npos) {
      std::string name = lower(line.substr(0, colon));
      std::string value = line.substr(colon + 1);
      while (!value.empty() && value[0] == ' ') value.erase(0, 1);
      if (name == "content-length") length = atol(value.c_str());
      else if (name == "transfer-encoding" && lower(value).find("chunked") != std::string::npos) chunked = true;
      else if (name == "connection") keep = lower(value).find("close") == std::string::npos;
    }
    pos = next;
  }

  auto fill = [&](size_t want) -> bool {  // read until `rest` holds `want` bytes
    while (rest.size() < want) {
      int n = ::recv(s, tmp, sizeof tmp, 0);
      if (n <= 0) return false;
      rest.append(tmp, n);
    }
    return true;
  };

  body.clear();
  if (chunked) {
    for (;;) {
      size_t eol;
      while ((eol = rest.find("\r\n")) == std::string::npos) {
        int n = ::recv(s, tmp, sizeof tmp, 0);
        if (n <= 0) return 0;
        rest.append(tmp, n);
      }
      size_t size = strtoul(rest.c_str(), nullptr, 16);
      rest.erase(0, eol + 2);
      if (!fill(size + 2)) return 0;
      if (size == 0) break;
      if (body.size() + size > MAX_BODY) return 0;
      body.append(rest, 0, size);
      rest.erase(0, size + 2);
    }
  } else if (length >= 0) {
    if ((size_t) length > MAX_BODY || !fill(length)) return 0;
    body = rest.substr(0, length);
  } else {
    // Neither: the body runs until the server closes.
    keep = false;
    for (;;) {
      if (rest.size() > MAX_BODY) return 0;
      int n = ::recv(s, tmp, sizeof tmp, 0);
      if (n <= 0) break;
      rest.append(tmp, n);
    }
    body = rest;
  }
  return status;
}

/** One request on this worker's connection (opened, or reused while fresh). */
inline int exchange(Worker &w, const Job &j, std::string &body, bool &reused) {
  std::string req = j.method + " " + prefix + j.path + " HTTP/1.1\r\n" + host_header + auth_header +
                    "User-Agent: pantry-wall\r\nConnection: keep-alive\r\n";
  if (j.method != "GET") req += "Content-Type: application/json\r\nContent-Length: " + std::to_string(j.body.size()) + "\r\n";
  req += "\r\n";
  req += j.body;

  for (int attempt = 0; attempt < 2; attempt++) {
    reused = w.sock >= 0;
    if (reused && (esphome::millis() - w.used_at > KEEP_MS || !still_open(w.sock))) {
      drop(w);
      reused = false;
    }
    if (w.sock < 0 && (w.sock = open_conn()) < 0) return 0;
    bool keep = false, got_any = false;
    int status = send_all(w.sock, req) ? read_response(w.sock, body, keep, got_any) : 0;
    w.used_at = esphome::millis();
    if (status && keep) return status;
    drop(w);
    if (status) return status;
    // A kept connection that died just now, with nothing back: once more on a new one.
    // (A scan carries its own id, so the server books it once even if it did arrive.)
    if (!(reused && !got_any)) return 0;
  }
  return 0;
}

inline void run(Worker *w) {
  for (;;) {
    Job j;
    {
      std::unique_lock<std::mutex> lock(mu);
      w->cv.wait(lock, [w] { return !w->jobs.empty(); });
      j = w->jobs.front();
      w->jobs.pop_front();
    }
    Result r;
    r.seq = j.seq;
    r.kind = j.kind;
    r.tag = j.tag;
    uint32_t t0 = esphome::millis();
    r.status = url_ok ? exchange(*w, j, r.body, r.reused) : 0;
    r.ms = esphome::millis() - t0;
    std::lock_guard<std::mutex> lock(mu);
    results.push_back(std::move(r));
  }
}

// ── the loop's side ────────────────────────────────────────────────────────

/** "http://192.168.1.10:5190" and the device token. Once, at boot. */
inline void start(const std::string &server, const std::string &token) {
  std::string u = server;
  url_ok = u.compare(0, 7, "http://") == 0;
  if (!url_ok) {
    ESP_LOGE("net", "The server address must be http://, the app's own port on your network: %s", server.c_str());
    return;
  }
  u = u.substr(7);
  size_t slash = u.find('/');
  std::string hostport = u.substr(0, slash);
  prefix = slash == std::string::npos ? "" : u.substr(slash);
  while (!prefix.empty() && prefix.back() == '/') prefix.pop_back();
  size_t colon = hostport.rfind(':');
  host = colon == std::string::npos ? hostport : hostport.substr(0, colon);
  port = colon == std::string::npos ? "80" : hostport.substr(colon + 1);
  host_header = "Host: " + hostport + "\r\n";
  auth_header = "Authorization: Bearer " + token + "\r\n";

  for (Worker *w : {&fg, &bg}) {
#ifdef USE_ESP_IDF
    // Room for the request, a reply and the parsing; ESP-IDF's default is 3 KB.
    esp_pthread_cfg_t cfg = esp_pthread_get_default_config();
    cfg.stack_size = 8192;
    cfg.prio = 5;
    cfg.thread_name = w == &fg ? "pantry_fg" : "pantry_bg";
    esp_pthread_set_cfg(&cfg);
#endif
    std::thread(run, w).detach();
    w->started = true;
  }
}

/** Queue a request; its answer comes back from take() with this number. */
inline uint32_t send(Kind kind, const std::string &method, const std::string &path, const std::string &body = "", int tag = 0) {
  uint32_t seq = next_seq++;
  Worker &w = worker_for(kind);
  {
    std::lock_guard<std::mutex> lock(mu);
    w.jobs.push_back(Job{seq, kind, method, path, body, tag});
    busy[kind]++;
  }
  w.cv.notify_one();
  return seq;
}

/** The next answer, if one has come. */
inline bool take(Result &r) {
  std::lock_guard<std::mutex> lock(mu);
  if (results.empty()) return false;
  r = std::move(results.front());
  results.pop_front();
  if (busy[r.kind] > 0) busy[r.kind]--;
  return true;
}

/** A request of this kind is queued or on its way: for "one at a time" requests. */
inline bool pending(Kind kind) {
  std::lock_guard<std::mutex> lock(mu);
  return busy[kind] > 0;
}

}  // namespace net
}  // namespace pantry
