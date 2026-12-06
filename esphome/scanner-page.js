// The wall scanner's own page (http://<its address>/), in the Pantry app's look.
// Served by ESPHome's web server as /0.js (web_server: js_include in pantry-scanner.yaml)
// on a page that loads nothing else, so it needs no internet. It reads the entities'
// states and the log from /events and changes them through the web server's REST calls
// (POST /number/Brightness/set?value=80 and so on). The same settings are on the
// scanner's screen and in the Pantry app; a change anywhere reaches the others.

const css = `
:root{color-scheme:dark;--bg:#1d1e21;--s:#26282c;--s2:#2f3135;--s3:#3a3d42;--line:#34363b;--ink:#f2f1ee;--ink2:#cfcfcc;--mut:#9c9ea3;--acc:#cc4329;--acct:#ff8a72;--good:#5cc46e;--warn:#f2ac44;--bad:#ea4f7f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 Roboto,system-ui,-apple-system,'Segoe UI',sans-serif}
esp-app{display:none}a{color:var(--acct)}
.wrap{max-width:1200px;margin:0 auto;padding:24px 20px 40px;display:flex;flex-direction:column;gap:18px}
header{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px}
.logo{width:40px;height:40px;border-radius:10px;background:var(--s);display:grid;place-items:center}
.brand{flex:1 1 260px}.brand b{font-size:24px;letter-spacing:-.3px}.brand b span{font-weight:500;font-size:20px;color:var(--ink2)}
.mut{color:var(--mut);font-size:14px}
.btn,button{min-height:44px;padding:0 16px;border:0;border-radius:12px;background:var(--s2);color:var(--ink);font:500 15px inherit;font-family:inherit;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
button.acc{background:var(--acc);color:#fff;font-weight:700}button.bad{background:#3a1f2a;color:#f5bfd0}button:disabled{opacity:.5}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.tile,.card{background:var(--s);border-radius:16px;padding:14px 16px}
.k{font-size:12px;font-weight:700;letter-spacing:1px;color:var(--mut);text-transform:uppercase}
.v{font-size:20px;font-weight:700;margin-top:4px;display:flex;align-items:center;gap:8px}
.dot{width:10px;height:10px;border-radius:5px;background:var(--mut)}.dot.on{background:var(--good)}.dot.off{background:var(--bad)}
.row2{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start}
.set{flex:1 1 380px;min-width:0}.log{flex:1.4 1 460px;min-width:0;background:#17181a;border:1px solid var(--line);border-radius:16px;overflow:hidden}
h2{font-size:18px;margin:4px 0}h3{font-size:17px;margin:0}
.f{display:flex;align-items:center;gap:12px;min-height:54px;border-bottom:1px solid var(--line)}.f:last-of-type{border-bottom:0}
.f>label,.f>.l{flex:0 0 150px}.f input[type=range]{flex:1;accent-color:var(--acc)}.f output{width:56px;text-align:right;font-weight:700}
select,input[type=text],input[type=password],input[type=url]{flex:1;min-height:42px;border:0;border-radius:10px;background:var(--s2);color:var(--ink);font:15px inherit;font-family:inherit;padding:0 12px;min-width:0}
input[type=checkbox][role=switch]{appearance:none;position:relative;width:50px;height:30px;border-radius:15px;background:var(--s3);cursor:pointer;margin:0 0 0 auto}
input[role=switch]::after{content:'';position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:12px;background:var(--ink2);transition:transform .2s}
input[role=switch]:checked{background:var(--acc)}input[role=switch]:checked::after{transform:translateX(20px);background:#fff}
.acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.lh{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line)}.lh h2{flex:1;margin:0}
pre{margin:0;padding:12px 16px;font:13px/1.7 'Roboto Mono',ui-monospace,monospace;color:var(--ink2);height:420px;overflow:auto;white-space:pre-wrap;word-break:break-word}
pre .w{color:var(--warn)}pre .e{color:var(--bad)}pre .t{color:var(--mut)}
.grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(330px,1fr));gap:18px;align-items:start}
.card{display:flex;flex-direction:column;gap:10px}.card label{font-size:14px;color:var(--mut)}.card p{margin:0;font-size:13px;color:var(--mut)}
.note{font-size:14px;padding:8px 12px;border-radius:10px;background:var(--s2)}
@media(max-width:600px){.f>label,.f>.l{flex-basis:110px}}`;

const LOGO = `<svg width="30" height="30" viewBox="0 0 64 64" aria-hidden="true"><path d="M8 18v-6a4 4 0 0 1 4-4h6M46 8h6a4 4 0 0 1 4 4v6M56 46v6a4 4 0 0 1-4 4h-6M18 56h-6a4 4 0 0 1-4-4v-6" fill="none" stroke="#f1ede6" stroke-width="4" stroke-linecap="round"/><rect x="15" y="27" width="10" height="18" rx="2" fill="#e5533c"/><rect x="27" y="25.5" width="12" height="19.5" rx="4" fill="#f2c12e"/><path d="M44 19.5h3.5v5l2 3.5V45H42V28l2-3.5z" fill="#3fa65f"/></svg>`;

const page = `
<div class="wrap">
  <header>
    <div class="logo">${LOGO}</div>
    <div class="brand"><b>pantry <span>scanner</span></b><div class="mut" id="sub">Connecting…</div></div>
    <a class="btn" id="app" href="#" target="_blank" rel="noopener">Open the Pantry app</a>
  </header>

  <div class="tiles">
    <div class="tile"><div class="k">Server</div><div class="v"><span class="dot" id="srvdot"></span><span id="srv">—</span></div><div class="mut" id="srvsub"></div></div>
    <div class="tile"><div class="k">Wi-Fi</div><div class="v" id="wifi">—</div><div class="mut" id="wifisub"></div></div>
    <div class="tile"><div class="k">Scanner</div><div class="v" id="scn">—</div><div class="mut" id="scnsub"></div></div>
    <div class="tile"><div class="k">Firmware</div><div class="v" id="fw">—</div><div class="mut" id="up"></div></div>
  </div>

  <div class="row2">
    <section class="tile set">
      <h2>Settings</h2>
      <div class="mut" style="margin-bottom:6px">The same ones as on the screen and in the app.</div>
      <div class="f"><label for="bright">Brightness</label><input id="bright" type="range" min="10" max="100" step="5"><output id="brightv"></output></div>
      <div class="f"><label for="sleep">Dims after</label><select id="sleep"><option value="30">30 s</option><option value="60">1 min</option><option value="120">2 min</option><option value="300">5 min</option></select></div>
      <div class="f"><label for="vol">Volume</label><input id="vol" type="range" min="0" max="100" step="5"><output id="volv"></output></div>
      <div class="f"><span class="l">Scanner beeps on a read</span><input id="beeps" type="checkbox" role="switch" aria-label="Scanner beeps on a read"></div>
      <div class="f"><label for="mode">Reads</label><select id="mode"><option value="Auto">Auto</option><option value="Sensing">On sight</option><option value="Continuous">Always</option></select></div>
      <div class="f"><label for="sens">Sensitivity</label><select id="sens"><option>Low</option><option>Medium</option><option>High</option></select></div>
      <div class="f"><span class="l">Night</span><select id="nfrom" aria-label="Night from"></select><span class="mut">to</span><select id="nuntil" aria-label="Night until"></select></div>
      <div class="f"><label for="loc">Hangs in</label><input id="loc" type="text" maxlength="40"></div>
      <div class="acts">
        <button data-press="Scanner beep">Beep it</button>
        <button data-press="Speaker test">Test the speaker</button>
      </div>
    </section>

    <section class="log">
      <div class="lh"><h2>Live log</h2><label class="mut" for="lv">Show</label>
        <select id="lv" style="flex:0 0 auto"><option value="some">Scans and problems</option><option value="all">Everything</option></select></div>
      <pre id="log" aria-live="polite"></pre>
    </section>
  </div>

  <h2 style="margin-top:6px">Connection &amp; device</h2>
  <div class="grid3">
    <section class="card">
      <h3>Wi-Fi</h3>
      <div id="wnow" class="mut"></div>
      <label for="jssid">Network</label><input id="jssid" type="text" maxlength="32" placeholder="Its name">
      <label for="jpw">Password</label><input id="jpw" type="password" maxlength="63" placeholder="Its password">
      <button class="acc" id="join">Connect</button>
      <p>If it can't connect within a minute, it goes back to the network it has.</p>
      <div class="note" id="jmsg" hidden></div>
    </section>
    <section class="card">
      <h3>Pantry server</h3>
      <div class="mut" id="srvurl"></div>
      <p>The address and the device token are set when the firmware is built (pantry-scanner.yaml, secrets.yaml). A new token comes from the app: More › Users &amp; devices.</p>
    </section>
    <section class="card">
      <h3>Device</h3>
      <label for="fwf">Install firmware (.bin)</label>
      <input id="fwf" type="file" accept=".bin">
      <button id="fwgo" disabled>Install</button>
      <div class="note" id="fwmsg" hidden></div>
      <div class="acts" style="margin-top:4px"><button class="bad" id="restart">Restart</button></div>
    </section>
  </div>
</div>`;

const $ = (id) => document.getElementById(id);
const S = {}; // "number/Brightness" → its last state event

function post(domain, name, action, params = {}) {
  // %20, not +: ESPHome decodes percent escapes, not a + for a space.
  const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return fetch(`/${domain}/${encodeURIComponent(name)}/${action}${q ? '?' + q : ''}`, { method: 'POST' });
}
const val = (id) => S[id]?.value;
const text = (id) => S[id]?.state ?? '';

// A control the person is using isn't overwritten by the scanner's echo.
let busy = null;
setInterval(() => (busy = document.activeElement?.matches?.('input,select') ? document.activeElement : null), 300);
function put(el, v) {
  if (el === busy || v === undefined) return;
  if (el.type === 'checkbox') el.checked = !!v;
  else el.value = v;
}

function paint() {
  const online = val('binary_sensor/Server reachable');
  $('srvdot').className = 'dot ' + (online === undefined ? '' : online ? 'on' : 'off');
  $('srv').textContent = online === undefined ? '—' : online ? 'Reachable' : 'Not reachable';
  $('srvsub').textContent = online === false ? 'Scans wait on the scanner' : '';
  const srv = text('text_sensor/Pantry server');
  if (srv) { $('srvurl').textContent = srv; $('app').href = srv; }

  const rssi = val('sensor/Wi-Fi signal');
  const ssid = text('text_sensor/Wi-Fi network');
  const ip = text('text_sensor/IP address');
  if (rssi !== undefined && !Number.isNaN(rssi)) {
    const r = Math.round(rssi);
    $('wifi').textContent = `${r} dBm`;
    $('wifi').style.color = r >= -67 ? 'var(--good)' : r >= -75 ? '' : 'var(--warn)';
    $('wifisub').textContent = [r >= -67 ? 'good' : r >= -75 ? 'fair' : 'weak', ssid].filter(Boolean).join(' · ');
  }
  $('wnow').textContent = ssid ? `Connected to ${ssid}${ip ? ' · ' + ip : ''}` : '';
  $('sub').textContent = [ip, text('text/Location') && `hangs in ${text('text/Location')}`].filter(Boolean).join(' · ') || 'Connected';

  $('scn').textContent = text('text_sensor/Scanner') || '—';
  $('scnsub').textContent = text('text_sensor/Last scan') ? `last: ${text('text_sensor/Last scan')}` : '';
  // "2026.10.0 Dec 5 2026, 10:00:00": the build date first, like the app shows it.
  const fw = /^(\S+)\s+(\w{3})\s+(\d+)\s+(\d{4})/.exec(text('text_sensor/Firmware'));
  $('fw').textContent = fw ? `${fw[3]} ${fw[2]} ${fw[4]}` : text('text_sensor/Firmware') || '—';
  const up = val('sensor/Uptime');
  const upText = up === undefined ? '' : (() => {
    const m = Math.floor(up / 60);
    return 'up for ' + (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`);
  })();
  $('up').textContent = [fw && `ESPHome ${fw[1]}`, upText].filter(Boolean).join(' · ');

  put($('bright'), val('number/Brightness'));
  $('brightv').textContent = ($('bright').value || '—') + ' %';
  put($('vol'), val('number/Volume'));
  $('volv').textContent = ($('vol').value || '—') + ' %';
  const sl = val('number/Sleep after');
  if (sl !== undefined) {
    if (![...$('sleep').options].some((o) => +o.value === sl)) $('sleep').add(new Option(`${sl} s`, sl));
    put($('sleep'), String(sl));
  }
  put($('beeps'), val('switch/Scanner beeps on a read'));
  put($('mode'), val('select/Scanner mode'));
  put($('sens'), val('select/Scanner sensitivity'));
  put($('nfrom'), val('number/Night from') !== undefined ? String(val('number/Night from')) : undefined);
  put($('nuntil'), val('number/Night until') !== undefined ? String(val('number/Night until')) : undefined);
  put($('loc'), val('text/Location'));
}

// ── the log: ESPHome's colour codes out, one line per entry ───────────────
const lines = [];
const ANSI = /\x1b\[[0-9;]*m/g;
function addLog(raw) {
  const t = raw.replace(ANSI, '');
  lines.push(t);
  if (lines.length > 400) lines.shift();
  drawLog();
}
function drawLog() {
  const all = $('lv').value === 'all';
  const keep = (t) => all || /\[[WE]\]|scan|gm67|feedback|pantry|wifi|http_request.*(fail|error)/i.test(t);
  const pre = $('log');
  const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 20;
  pre.replaceChildren(...lines.filter(keep).slice(-200).map((t) => {
    const s = document.createElement('div');
    const m = /^\[(\d\d:\d\d:\d\d)[^\]]*\]/.exec(t);
    if (m) {
      const ts = document.createElement('span');
      ts.className = 't';
      ts.textContent = m[1] + '  ';
      s.append(ts);
    }
    const rest = document.createElement('span');
    rest.textContent = m ? t.slice(m[0].length) : t;
    if (/\[E\]/.test(t)) rest.className = 'e';
    else if (/\[W\]/.test(t)) rest.className = 'w';
    s.append(rest);
    return s;
  }));
  if (atEnd) pre.scrollTop = pre.scrollHeight;
}

function wire() {
  for (let h = 0; h < 24; h++) {
    const lbl = `${String(h).padStart(2, '0')}:00`;
    $('nfrom').add(new Option(lbl, h));
    $('nuntil').add(new Option(lbl, h));
  }
  $('bright').oninput = () => ($('brightv').textContent = $('bright').value + ' %');
  $('bright').onchange = () => post('number', 'Brightness', 'set', { value: $('bright').value });
  $('vol').oninput = () => ($('volv').textContent = $('vol').value + ' %');
  $('vol').onchange = () => post('number', 'Volume', 'set', { value: $('vol').value });
  $('sleep').onchange = () => post('number', 'Sleep after', 'set', { value: $('sleep').value });
  $('beeps').onchange = () => post('switch', 'Scanner beeps on a read', $('beeps').checked ? 'turn_on' : 'turn_off');
  $('mode').onchange = () => post('select', 'Scanner mode', 'set', { option: $('mode').value });
  $('sens').onchange = () => post('select', 'Scanner sensitivity', 'set', { option: $('sens').value });
  $('nfrom').onchange = () => post('number', 'Night from', 'set', { value: $('nfrom').value });
  $('nuntil').onchange = () => post('number', 'Night until', 'set', { value: $('nuntil').value });
  $('loc').onchange = () => post('text', 'Location', 'set', { value: $('loc').value.trim() });
  for (const b of document.querySelectorAll('[data-press]')) b.onclick = () => post('button', b.dataset.press, 'press');
  $('lv').onchange = drawLog;

  $('restart').onclick = () => confirm('Restart the wall scanner?') && post('button', 'Restart', 'press');

  $('join').onclick = async () => {
    const ssid = $('jssid').value.trim();
    const msg = $('jmsg');
    msg.hidden = false;
    if (!ssid) return void (msg.textContent = "Type the network's name first.");
    await post('text', 'Join Wi-Fi network', 'set', { value: ssid });
    await post('text', 'Join Wi-Fi password', 'set', { value: $('jpw').value });
    await post('button', 'Join Wi-Fi', 'press');
    $('jpw').value = '';
    msg.textContent = `Connecting to ${ssid}… This page loses the scanner for a moment; if it comes back on the new network, reload it at its new address.`;
  };

  $('fwf').onchange = () => ($('fwgo').disabled = !$('fwf').files.length);
  $('fwgo').onclick = () => {
    const f = $('fwf').files[0];
    if (!f) return;
    const msg = $('fwmsg');
    msg.hidden = false;
    const body = new FormData();
    body.append('update', f, f.name);
    const x = new XMLHttpRequest();
    x.open('POST', '/update');
    x.upload.onprogress = (e) => (msg.textContent = `Sending… ${Math.round((e.loaded / e.total) * 100)} %`);
    x.onload = () => (msg.textContent = x.status === 200 ? 'Installed. The scanner restarts; reload this page in a minute.' : `Didn't take it: HTTP ${x.status}`);
    x.onerror = () => (msg.textContent = 'The upload broke off. Try again, or flash it over USB.');
    $('fwgo').disabled = true;
    x.send(body);
  };
}

function listen() {
  const es = new EventSource('/events');
  es.addEventListener('state', (e) => {
    try {
      const d = JSON.parse(e.data);
      S[d.id] = d;
      paint();
    } catch {}
  });
  es.addEventListener('log', (e) => addLog(e.data));
  es.onerror = () => ($('sub').textContent = 'Lost the scanner: trying again…');
}

const style = document.createElement('style');
style.textContent = css;
document.head.append(style);
document.title = 'Pantry scanner';
const root = document.createElement('div');
root.innerHTML = page;
document.body.prepend(root);
wire();
listen();
