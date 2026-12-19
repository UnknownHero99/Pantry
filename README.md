# Pantry

Self-hosted home inventory for food: pantry, fridge, freezer.
Scan things **in** when you put them away and **out** when you use them, and always
know what you have.

- **Store-bought:** scan the product's own barcode (EAN/UPC). Name, brand and photo
  come from Open Food Facts, or for cleaners, toilet paper and toiletries from its
  sister databases Open Products Facts and Open Beauty Facts. Slovenian names come
  from [Veš, kaj ješ?](https://veskajjes.si) (ZPS), which is asked at the same time
  and also covers products Open Food Facts doesn't know. Packs of the same
  product are counted together.
- **Home-made** (harvest, bulk meat, meal prep): *Pack & label* prints one QR label per
  package on a Bluetooth cat printer. Each package keeps its own weight, packed date
  and use-by date, and scanning it OUT removes that exact package.
- **Wall scanner:** ESP32-P4 4.3" touchscreen (Guition) + GM67 barcode module, ESPHome firmware
  (`esphome/`). TAKE OUT / PUT AWAY modes, product photo, count before → after,
  −/+ for multiples, an on-screen keyboard (with č š ž) or a QR to name unknown barcodes,
  offline queue, ambient night clock. Its settings are on its screen, in the app and on its
  own page, and firmware updates install from the app.
- **Phone PWA:** camera scanning, inventory, shopping list, inbox for unknown barcodes,
  history with undo. Pages still open offline, and offline scans are queued and replayed.
- **Types:** every product is sorted into meat, dairy, drinks… by itself, so Stock and the
  shopping list can be grouped by type.
- **Shopping list:** what's below its minimum, plus anything typed in or put on from the
  wall when the last one goes; ticks are shared, so two people can shop at once.
- **Home Assistant:** shopping list mirrored to a to-do list, a daily use-soon reminder,
  events for automations, and `/api/summary` for sensors.
- **Backups:** a copy of the database every night and before every upgrade.

Stack: SvelteKit (adapter-node) + SQLite (`node:sqlite`, no native deps), one container.

## Screenshots

The wall scanner: waiting for a scan, a product taken out, a home-made package taken out,
and naming a new barcode on its keyboard.

<p>
  <img src="docs/screenshots/wall-home.png" width="49%" alt="Wall scanner waiting for a scan, with the last three scans, the shopping list and use-soon items">
  <img src="docs/screenshots/wall-out.png" width="49%" alt="Wall scanner after taking out a can of Coca-Cola: 4 → 3 left, from Pantry › Shelves">
  <img src="docs/screenshots/wall-pkg.png" width="49%" alt="Wall scanner after taking out a home-made package of beef mince, with its packed and use-by dates">
  <img src="docs/screenshots/wall-name.png" width="49%" alt="Wall scanner's keyboard, naming a new barcode Ajvar">
</p>

The phone app: stock grouped by type, the shopping list, packing and labelling home-made food.

<p>
  <img src="docs/screenshots/phone-stock.png" width="32%" alt="Pantry stock by type, with to-buy, use-soon and to-name tiles">
  <img src="docs/screenshots/phone-shopping.png" width="32%" alt="Shopping list grouped by type">
  <img src="docs/screenshots/phone-pack.png" width="32%" alt="Pack and label form with a label preview">
</p>

## Getting started

You need Docker on an always-on machine (a NAS, a Raspberry Pi, a home server) and, for
the phone's camera, an HTTPS address for it (see [Reverse proxy](#reverse-proxy)). The wall
scanner and the label printer are optional: a phone does everything on its own.

1. **Start it.**

   ```bash
   git clone <this repository> pantry && cd pantry
   cp .env.example .env     # set ORIGIN to the https:// address; the HA_* lines are optional
   docker compose pull && docker compose up -d
   docker logs pantry       # shows a one-time setup code
   ```

2. **Make your account.** Open the address, enter the setup code from the log and create
   the admin account. In **More → Users & devices**, add the rest of the household.
3. **Put the phone on its home screen.** Open it in Chrome (Android) or Safari (iPhone) and
   *Add to Home screen*. It opens like an app.
4. **Scan your first things in.** Tap **Scan**, switch to **PUT AWAY**, and point the
   camera at a few barcodes in the cupboard. Names and photos come from Open Food Facts;
   ones it doesn't know wait in the **inbox** to be named.
5. **Set minimums** on what you always want at home (a product → *Keep at least*), and the
   **Shop** tab fills itself as you take things out.

Then, when you want them:
- **Home-made food:** *Pack* prints a QR label per package ([Label printers](#label-printers)).
- **The wall scanner:** [Wall scanner](#wall-scanner-esphome) has the parts (about €80), wiring and
  firmware. Make it a device token in **More → Users & devices** first.
- **Home Assistant:** a to-do list, a daily reminder and sensors ([Home Assistant](#home-assistant)).

Every push to `master` builds `ghcr.io/unknownhero99/pantry:latest` (amd64 + arm64) in GitHub Actions,
and every [release](https://github.com/UnknownHero99/Pantry/releases) also as its version (`:0.1.0`, `:0.1`).
`latest` follows development; to update only when you choose, set
`PANTRY_IMAGE=ghcr.io/unknownhero99/pantry:0.1` in `.env`. To run your own checkout instead, use
`docker compose up -d --build`.

A new wall scanner firmware can need a newer server: update Pantry first, then the scanner.

Data (SQLite DB + cached product photos) lives in `./data` → `/data` in the container.

Dev: `npm install && npm run dev` (port 5190, data in `./data`). See [CONTRIBUTING.md](CONTRIBUTING.md).

### Environment

| Var | |
|---|---|
| `ORIGIN` | Public HTTPS URL behind your reverse proxy, e.g. `https://pantry.example.com`. SvelteKit form posts check it. |
| `DATA_DIR` | Defaults to `/data` in the image. |
| `TZ` | Time zone for History, e.g. `Europe/Ljubljana` (the default in `docker-compose.yml`). |
| `HA_URL`, `HA_TOKEN`, `HA_TODO_ENTITY` | Optional shopping-list sync, e.g. `http://homeassistant.local:8123`, a long-lived token, `todo.shopping_list`. |
| `HA_NOTIFY`, `HA_REMIND_AT` | Optional daily reminder of what to use soon: notify service(s), e.g. `notify.mobile_app_pixel` (comma-separated for more), and the hour, default `18`. See [Home Assistant](#home-assistant). |
| `TRUSTED_PROXIES` | Optional: comma-separated addresses of your reverse proxy. Only they may set `X-Forwarded-For` / `-Proto` / `-Host`. Unset, any private or loopback address is trusted (a proxy on the LAN or in Docker). |
| `OFF_USER`, `OFF_PASSWORD`, `OFF_LANG` | Optional: share barcodes nobody knew with Open Food Facts (see [Open Food Facts](#open-food-facts)). |
| `BODY_SIZE_LIMIT` | `10M` in the image, so a scanner firmware (~3 MB) can be uploaded. |

### Reverse proxy

The phone needs **HTTPS** for the camera, PWA install and Web Bluetooth. Proxy to port
5190. `/api/events` is a server-sent-events stream, so turn off response buffering for
it (nginx: `proxy_buffering off;`; the app also sends `X-Accel-Buffering: no`).

The wall scanner talks plain HTTP straight to `http://<nas>:5190`, not through the proxy.

The proxy must pass `X-Forwarded-For` and `X-Forwarded-Proto` (Caddy, Traefik and Nginx Proxy
Manager do by default; plain nginx needs `proxy_set_header X-Forwarded-For
$proxy_add_x_forwarded_for;` and `proxy_set_header X-Forwarded-Proto $scheme;`). Pantry uses them
to rate-limit sign-in per client and to mark the session cookie `Secure`. HSTS belongs on the proxy.

## Sign-in and security

Everything except the sign-in page needs an account; nothing is readable without one.

- **People** sign in with a username and password (6+ characters, scrypt-hashed). The browser
  gets a random session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS) that lasts 30
  days from the last visit, so phones stay signed in. The database stores only a hash of it.
  **More → Account** changes your password (which signs out your other devices), lists where
  you're signed in and signs any of them out.
- **Admins** also get **More → Users & devices**: add people, set a new password for someone,
  make them admin, remove them. There's always at least one admin.
- **Devices** (the wall scanner, Home Assistant) use a token from Users & devices, sent as
  `Authorization: Bearer pnt_…`. A token opens `/api/*` and `/img/*`, never the pages, is shown
  once, stored hashed, and can be revoked there at any time.
- **First run:** with no accounts, every page goes to `/setup`, which asks for a one-time code
  printed in the server log, so whoever reaches a fresh install first can't claim it.
- **Brute force:** after 10 failed sign-ins from one address, or 20 for one username, in 15
  minutes, sign-in is refused for the rest of that window. Failures are logged with the
  client's address.
- **Cross-site requests:** every POST from a browser must come from this site (its `Origin`
  is checked against the request's host, `ORIGIN`, or the proxy's `X-Forwarded-Host`). Pages
  send a Content-Security-Policy (scripts only from the app), `X-Frame-Options: DENY`,
  `nosniff` and `Referrer-Policy: same-origin`.

Locked out? Remove the users and Pantry asks for setup again (stock is untouched):

```bash
docker exec pantry node -e "new (require('node:sqlite').DatabaseSync)('/data/pantry.db').exec('DELETE FROM users')"
docker restart pantry && docker logs pantry
```

## Backups

Pantry backs itself up into `data/backups/`: each time it starts (before any upgrade
touches the database; the last 5 are kept) and every night after 03:00 (the last 14).
They're complete SQLite files, safe to copy while Pantry runs. Photos stay in `data/img/`,
so copy the whole `data/` folder to another machine if you want a copy elsewhere.

To restore one: stop Pantry, copy it over `data/pantry.db`, delete `data/pantry.db-wal`
and `data/pantry.db-shm`, start it again.

## Spaces: Pantry and Kitchen

Storage is a small tree: **spaces** › **places**.

| Space | Places (at first) | |
|---|---|---|
| **Pantry**, the home space | Shelves, Freezer | The wall scanner files here. |
| **Kitchen** | Fridge, Freezer | |

- The **Stock** tab opens on Pantry; tap the title (*Pantry ▾*) to switch space.
  Search always looks **everywhere** and answers with the path, e.g. *Kitchen › Freezer*.
- Add, rename and delete spaces and places in **Settings → Spaces and places**. Only an
  empty one can be deleted.
- Migrating from before spaces: the old Pantry becomes *Pantry › Shelves*, Freezer
  *Pantry › Freezer*, Fridge *Kitchen › Fridge*; nothing else changes.
- Upgrading from a version with the Garage: it's removed on the first start, with the
  products kept only there. Boxes elsewhere hand their contents to the place they were
  in, and lending goes. `HA_TODO_ENTITY_GARAGE` is no longer read, and anything the app
  had put on the garage to-do list in Home Assistant stays there. `HA_NOTIFY` is now the
  daily use-soon reminder (it used to remind about lent things).

## Using it

The phone app looks and talks like the wall: dark, TAKE OUT / PUT AWAY, the same result
card. Tabs: Stock · Shop · **Scan** (the big middle button) · Pack · More.

| Screen | |
|---|---|
| **Stock** | Tiles for *to buy*, *use soon*, *to name*; search; *By place* or *By type* (meat, dairy, drinks…), with chips to filter; tap a count for −/+ |
| **Shop** | Everything below its *min stock*, with photos, grouped by type. Ticks ("in the trolley") stay on your phone; *Put away* opens Scan in put-away mode |
| **Scan** | Camera (+ torch, + type a code), TAKE OUT / PUT AWAY (falls back after 2 min, like the wall), result card with −/+, undo, fix count, the trip list |
| **Pack** | Home-made goods: recent products as chips, packs × amount, where, use-by chips, live label preview → print |
| **Product** | Count per place, packages, details (including its *Type*), your own photo. An unknown barcode (the wall's QR code lands here) opens as a quick *name it* form; once named, it can be shared with Open Food Facts |
| **More → Inbox** | Barcodes neither Open Food Facts nor Veš kaj ješ knew |
| **More → History** | By day, filter wall / phones / count issues, undo any of them |
| **More → Stocktake** | Count what's really on a place: scan everything there, then go through what's different (*Set to 3* / *Keep 4*, *Move them here*, *All gone* / *Didn't look*, *Eaten*) and fix it in one go. Each fix is in History as *counted*, with undo. Things you never checked default to *Didn't look*. The wall scanner can join the count |
| **More → Wall scanner** | Whether it's online, its Wi-Fi, firmware and last scan, *Beep it* and *Restart*, firmware upload and install, and all its settings (see [Settings](#settings)) |
| **More → Settings** | Spaces and places, the wall scanner's settings, the label printer, Home Assistant and Open Food Facts status |

**Types.** Every product has a type (Meat & fish, Dairy & eggs, Fruit & veg, Bread & pastry,
Pasta, rice & flour, Cans & jars, Sauces & spices, Snacks & sweets, Drinks, Meals, Household,
Personal care, Pets, Other), which Pantry works out by itself: from Open Food Facts' categories
when it knows the barcode, else from words in the name, Slovenian or English
([src/lib/kinds.js](src/lib/kinds.js)). One you pick on the product's page is kept. Products from
before types existed are guessed from their names, then checked with Open Food Facts in the
background, one every 1.5 s.

Set **Min stock** on a product to have it appear on the shopping list.
**Keeps (days)** pre-fills use-by when packing. It's learned from the first pack if blank.

### Label printers

Printing happens **from the phone over Web Bluetooth**: Chrome on Android, over HTTPS.
On the first print, Chrome lists nearby Bluetooth devices; pick the printer. The app
recognises which kind it is and draws the label for it. Choose the kind in **Settings** so
previews match before you've connected. Close the printer's own app first: these printers
take one connection at a time.

| | **P15** label maker (Marklife / Pristar P15, P12, L13) | **C15** "cat" printer (Fun Print) |
|---|---|---|
| Labels | 12–15 mm die-cut labels, 30 / 40 / 50 mm long (set in Settings) | 57 mm thermal sticker roll |
| Layout | QR across the full 12 mm height, name / amount / dates beside it | QR left, larger text right |
| Driver | `src/lib/p15printer.js`: service `0xFF00`, ESC/POS raster (`GS v 0`) in a `10 FF …` job | `src/lib/catprinter.js`: the `51 78 …` protocol (MX/GB models) |
| Darkness | fixed | slider in Settings |

The P15 job format follows what the [LaBLEr](https://github.com/toolicious/labler) project
verified on a P15 (our bytes match its reference job exactly). If a printer isn't
recognised, the error lists the Bluetooth services it does offer. Stick labels on dry bags
*before* freezing.

A label's QR code is a link, `HTTPS://<your Pantry>/I/123` (`ORIGIN`, or the address the app
is open on): any phone camera opens that package in the app, and the wall scanner and the app's Scan read it as that package.
Labels printed before the links hold `PNTRY:I:000123`, and still scan.

## Wall scanner (`esphome/`)

### Parts

Everything is off the shelf; no custom board needed. Prices are delivered to Slovenia
with VAT and the EU's per-item import charges (about €6.10 an item from China, November
2026). [hardware/shopping-list.md](hardware/shopping-list.md) has the listings and says
which parts to buy locally instead, because the charge is several times their price.

| | |
|---|---|
| Guition **JC4880P443C** (ESP32-P4 + ESP32-C6 for Wi-Fi, 4.3" 480×800 IPS used in landscape, GT911 capacitive touch) | ~€38 |
| **GROW GM67** barcode module (1D + 2D, red aiming light, 5 V, TTL UART; comes with its cables). The [enclosure](hardware/enclosure) is made for it; a GM65 or the SparkFun breakout works with the same firmware. | ~€25 |
| **Speaker**, 8 Ω 1–2 W, round 28 mm × 5 mm, with a 1.25 mm 2-pin plug on a lead of 15 cm or more: it plugs into the board's own amplifier | ~€10 |
| **WS2812B LED module**, a single LED (DIN, VCC, GND) | ~€1 |
| Three female Dupont wires, a **right-angle** USB-C cable and a 5 V 2 A supply | ~€15 |
| [3D-printed case](hardware/enclosure) (or any wall box) | |

The speaker and LED are optional. Without the speaker, the GM67's own beep confirms each
read (leave its silent mode off), and the firmware can stay as it is: the sounds just play
to nothing. Without both, drop the `feedback` package and the speaker section from
`pantry-scanner.yaml`.

### Wiring

| Guition | Goes to |
|---|---|
| The 1.25 mm 4-pin socket marked **5V, IO26, IO27, GND**: `5V` | GM67 UART pin 1 `5V` |
| `IO26` (the board's RX) | GM67 pin 2 `TX` |
| `IO27` (the board's TX) | GM67 pin 3 `RX` |
| `GND` | GM67 pin 4 `GND` |
| **Speaker socket** (1.25 mm 2-pin, on the board's top edge) | speaker |
| **JP1** (2×13 header) pins **2, 4, 6**: 3.3 V, GND, GPIO33 | LED VCC, GND, DIN |

Pin for pin, so the GM67's own 4-pin UART cable plugs straight in. The GM67's UART socket
is the one marked UART, next to the USB one. Not **CN2 "UART0"**: on this board it's
GPIO21/GPIO38, and a GM67 on it never got through.

The LED takes three neighbouring header pins, so it's one 3-pin Dupont plug and no
splicing. It runs on 3.3 V so its data input sees a full-level signal; WS2812B LEDs are
rated from 3.5 V but work at 3.3 V. The speaker is driven by the board's ES8311 audio chip
and amplifier (enabled on GPIO11); the scan sounds are the same tunes a buzzer would play.

Flashing and logs go over the USB-C marked **full speed** (the ESP32-P4's USB
Serial/JTAG), so the scanner can stay plugged in.

**Other boards.** [esphome/pantry-sunton.yaml](esphome/pantry-sunton.yaml) is the same
thing on the Sunton **ESP32-8048S043C** (ESP32-S3, ~€52 delivered), with its wiring in the
file's header. Two optional custom boards, neither needed:
[hardware/scanner-carrier](hardware/scanner-carrier) sits behind the Sunton with sockets for
the scanner, a buzzer and a status LED; [hardware/mainboard](hardware/mainboard) replaces it
with one 4-layer board for the bare panel ([esphome/pantry-mainboard.yaml](esphome/pantry-mainboard.yaml)).

### Scanner module setup

Using the configuration barcodes in the scanner's manual (the
[GM67 manual](https://makerselectronics.com/wp-content/uploads/2026/07/GM67-Barcode-Reader-Module-User-Manual-V1.3.pdf)):
**serial (UART) output, 9600 baud, induction/continuous mode, add CR suffix**, and make
sure QR codes are enabled. The GM67 also beeps by itself on every read; its **silent mode**
leaves the beeping to the speaker, which sounds different for each result. With no
speaker, leave silent mode off.
(Or keep its baud rate and change `scanner_baud` in `pantry-scanner.yaml`.)

### Flash

```bash
cd esphome
cp secrets.example.yaml secrets.yaml   # Wi-Fi, API key: openssl rand -base64 32 (OTA uses it too)
# edit substitutions at the top of pantry-scanner.yaml: server URL, location name
docker run --rm -it -v "$PWD":/config --device /dev/ttyACM0 esphome/esphome run pantry-scanner.yaml
```

The first flash prints the chip's revision (`Chip is ESP32-P4 (revision v…)`). Below
v3.0 it's an early chip: set `engineering_sample: "true"` in `pantry-scanner.yaml` and
flash again. After that, update over Wi-Fi.

Or use the ESPHome dashboard in Home Assistant: copy `pantry-scanner.yaml`,
`pantry-ui.yaml` (the screens), `pantry-settings.yaml` (its settings screens),
`pantry-feedback.yaml` (LED and scan sounds), `pantry_ui.h`, `pantry_net.h` (its requests
to the app, off the screen's loop) and `scanner-page.js` (its own page) into its config
folder. The server address is the app's `http://` address and port on your network, not
the public `https://` one. The board shows up in HA with a backlight light, a "Last
scan" sensor and its settings. It takes its clock from HA, or from the internet (NTP) when
it isn't in HA.

**Wi-Fi co-processor.** The P4 has no radio; Wi-Fi is the ESP32-C6 beside it. These boards
ship with an older C6 firmware than ESPHome expects, which can drop Wi-Fi now and then.
Once the scanner is in HA, install the **Wi-Fi co-processor** update it offers (ESPHome's
build, downloaded by the scanner itself).

Make a device token in the app (**More → Users & devices → New token**, e.g. "Wall
scanner") and put it in `secrets.yaml` as `pantry_token`; the scanner sends it with every
request. Without it, or after it's revoked, the server answers 401 and the scanner can't
scan, so make the token before flashing.

Set `ORIGIN` on the server: the unknown-barcode screen shows a QR code of
`<ORIGIN>/product/<id>`, which opens the product on your phone to name it.

It runs on the JC4880P443C, built with ESPHome 2026.10 (RAM 18 %, flash 28 %). The display
and Wi-Fi settings are ESPHome's own for this board (`model: JC4880P443`, ESP-Hosted over
SDIO). If the picture is upside down, set `rotation: "270"`. Touch is polled, because the
sources disagree on its reset and interrupt pins.

### Settings

The scanner's settings are in three places, and a change in one shows up in the others
within 15 seconds: on its own screen (the gear top right), in the app (**More › Wall
scanner**, or **Settings**) and on its own page. Home Assistant shows them too.

| Setting | |
|---|---|
| Brightness | Of the screen while it's awake (dimmed, it's 20 %) |
| Dims after | 30 s, 1, 2 or 5 min without a touch or scan |
| Volume | Of the speaker |
| Scanner beeps on a read | The GM67's own beep; off leaves it to the speaker |
| Reads | *Auto* (all the time while the screen is on, *on sight* while it's dimmed; the default), *On sight* (lights off until something comes in front) or *Always* (a held code is read twice a second) |
| Sensitivity | How readily *on sight* reacts: High, Medium, Low |
| Hangs in | Where new products go; known ones go to their own place |
| Night | Hours when the screen shows a dim clock and the scanner sleeps |

They're kept on the server: the scanner checks in every 15 s (`POST /api/device`), sends
what it is (Wi-Fi, firmware, uptime) and what changed on it, and gets everything back
when something changed in the app.

**Wi-Fi** is changed on the scanner itself (settings › Wi-Fi & server, with an on-screen
keyboard) or on its page. If it can't connect to the new network within a minute, it
goes back to the one it had. The server address and the device token are set when the
firmware is built.

### Firmware updates from the app

No cable and no PC on the scanner's network needed: build the firmware where
`secrets.yaml` is (it has your Wi-Fi password and the device token, so it isn't built on
GitHub), upload it in the app, and the scanner downloads it from the server and installs it.

```bash
esphome/tools/build-firmware.sh
```

It prints the file to upload: **More › Wall scanner › Firmware › Upload** (admins), then
**Install on the scanner**. Within 15 s the scanner downloads it, checks it and restarts;
the app then says *The scanner runs this one*. If the install fails it keeps the firmware
it had, and the app says so. Behind a reverse proxy, let uploads of ~3 MB through (nginx:
`client_max_body_size 10m;`). The first firmware with this has to go on the old way, over
USB or `esphome run … --device <its address>`.

### Its own page

The scanner serves its own page at `http://<its address>/`, in the app's look. The user is
`admin`, and the password is `web_password` in `secrets.yaml`, which you make up. It shows
whether the server is reachable, the Wi-Fi signal, the scanner and its last scan, the
firmware and uptime; the settings; a live log (scans and problems, or everything); Wi-Fi;
installing a firmware file; and buttons to beep, test the speaker and restart. The page
is `esphome/scanner-page.js`, built into the firmware; it loads nothing from the internet.

### Try it without the hardware

`pantry-sim.yaml` runs the same screens in an 800×480 window on a Linux desktop (X11).
The mouse is the touchscreen, and a small script stands in for the barcode module.
It talks to the app on `http://127.0.0.1:5190`, so start that first (`npm run dev`).

Put a device token from the app in `token:` at the top of `pantry-sim.yaml` first.

```bash
esphome/sim/run.sh                   # builds a Docker image with SDL, compiles, opens the window
esphome/sim/scan 3017620422003       # "scan" a barcode (Nutella); PNTRY:I:000001 for a label
```

The first build takes a few minutes. Set `ORIGIN` in `.env` to see the QR code on
the unknown-barcode screen. The backlight does nothing in the window, so the night screen
shows at full brightness.

**Network:** if the scanner lives on a separate IoT network or VLAN, the router needs an
allow rule from it to the machine running Pantry on TCP 5190.

### On the wall

The screen has a status bar on top (clock, place and the settings gear, or an orange
"PUTTING AWAY" band), a card in the middle, and a fixed bottom bar: **TAKE OUT | PUT AWAY**
and **UNDO**. While nothing's scanned, the card shows the last three scans.

- **Take out** is the default. Scan anything you take: the card shows the photo,
  **3 → 2 left**, and goes back to the home screen (what to buy, what to use soon,
  items to name) after 8 seconds. Took two? Tap **+**: the number between **+** and **−**
  is how many this scan takes out (*TAKEN 2*), and **3 → 1 left** follows it.
- **Where it came from:** under the name, *From Pantry › Shelves ▾*. Tap it if it came from
  (or went to) another place, and the stock moves there.
- **Put away** before unpacking shopping. The top bar turns orange and counts down; after
  2 minutes without a scan it falls back to take out. Each scan shows **2 → 3** and lands
  in the *This trip* list. Bought six of the same? Scan one, tap **+** five times
  (*ADDED 6*). Taps show at once and go to the server together once you stop.
- **First time a barcode is seen:** "Looking it up…" while the server asks Open Food
  Facts in the background. If it isn't found, tap **Name it here** and type its name on
  the scanner's keyboard (Slovenian layout, with č š ž), or point your phone at the **QR
  code** to name it there. Or leave it for the inbox.
- **Took the last one:** an amber banner says so, and whether it's on the shopping list
  (set *Min stock* on the product for that).
- **Home-made package:** packed date, use-by, what's left, and a hint if an older pack
  should be used first.
- **Nothing in stock** (counts drifted): *It was there, fix count* records the one the
  app didn't know about.
- **UNDO** opens a list of this scanner's last 5 scans from the past day, newest on top.
  Tap the one to reverse (any −/+ on it is reversed too); **CLOSE** or 20 s without a
  tap closes the list.
- **Server unreachable:** keep scanning. Scans wait on the scanner and are sent when the
  server is back (kept in RAM, so a power cut loses them).
- **Stocktake:** when the wall joins a count (**More › Stocktake**), a band says so and
  each scan counts instead of moving stock: *3 of 4 expected*.
- After a minute without a touch or scan (*Dims after* in the settings) it shows a dim clock
  with what to buy and use soon; a touch or scan wakes it.

## Open Food Facts

Barcodes nobody knew (often Lidl and Hofer own brands) can be given back to Open Food
Facts, so the next scan finds them, yours and anyone's. Once you've named one, its page
offers **Share with Open Food Facts**: pick *Food*, *Cosmetics* or *Other* (they go to
Open Food Facts, Open Beauty Facts or Open Products Facts), and the name, brand and size
you typed go there, with your photo as the front image if you took one.

Only what you typed is shared, never names from Veš kaj ješ (its terms don't allow it).
It writes with your own Open Food Facts account; set in `.env`:

| Var | |
|---|---|
| `OFF_USER`, `OFF_PASSWORD` | Your account at openfoodfacts.org. Unset, sharing is off |
| `OFF_LANG` | The language you name things in, e.g. `sl` (default `en`) |

## Home Assistant

Shopping list: set the `HA_*` variables. The app adds and removes only the items it put
there, so items you add by hand are left alone.

Daily reminder: with `HA_NOTIFY` set, at `HA_REMIND_AT` (18:00 by default) you get a
notification when home-made packs are within 3 days of their date, e.g. *Use soon: Beef
mince ×2 tomorrow. Thaw tonight: Goulash (800 g), in the freezer 7 months.* Nothing comes
on days with nothing to use.

Events, for your own automations (need only `HA_URL` and `HA_TOKEN`):

| Event | When | Data |
|---|---|---|
| `pantry_last_one` | The last one of something was just taken out | `product_id, name, place, on_list` |
| `pantry_use_soon` | Daily at `HA_REMIND_AT`, when something is within 3 days | `message, items[{name, best_before, place}], thaw` |

```yaml
# e.g. a reminder when you get to the shop and milk is out
automation:
  - trigger: { platform: event, event_type: pantry_last_one }
    action:
      - action: notify.mobile_app_pixel
        data: { message: "Out of {{ trigger.event.data.name }}" }
```

Sensors from `/api/summary`, with a device token (Users & devices → New token, e.g. "Home
Assistant") in HA's `secrets.yaml` as `pantry_auth: "Bearer pnt_…"`:

```yaml
rest:
  - resource: http://192.168.1.10:5190/api/summary   # your Pantry
    headers:
      Authorization: !secret pantry_auth
    scan_interval: 300
    sensor:
      - name: Pantry low stock
        value_template: "{{ value_json.low_count }}"
        json_attributes: [low]
      - name: Pantry use soon
        value_template: "{{ value_json.expiring_count }}"
        json_attributes: [expiring]
      - name: Pantry inbox
        value_template: "{{ value_json.inbox_count }}"
```

## API

Every call needs either a signed-in browser session or `Authorization: Bearer <device token>`;
without one the answer is `401`.

| | |
|---|---|
| `POST /api/scan` `{code, mode: "in"\|"out", device?, location?, default_location?, async_lookup?, scan_id?, at?}` — `location` forces a place, `default_location` only applies to products without a usual place, `async_lookup` answers at once and looks a new barcode up in the background, `scan_id` books a scan sent twice only once, `at` (Unix seconds) is when a scan that waited offline happened | → `{status: ok\|lookup\|unknown\|empty\|error, title, detail, count, prev, units, meta, image, qr, last_one, pkg, use_by, older, product_id, event_id, …}` (see `scanReply` in `inventory.js`) |
| `GET /api/scan/:event` | The same reply for an earlier scan; the wall polls it while `status` is `lookup` |
| `POST /api/scan/:event/adjust` `{by: 1\|-1}` | One more or one fewer of that scan ("bought six") |
| `POST /api/scan/:event/fix` | For a nothing-in-stock OUT: record that there was one |
| `POST /api/scan/:event/list` | "That was the last one" tapped: put that product on the shopping list until it's put away again |
| `GET /api/scan/recent?device=wall` | That device's last 5 scans from the past day that can still be undone (the wall's UNDO list) |
| `POST /api/undo` `{event_id?}` | Undo that event, or the latest one |
| `GET /api/summary` | `{low_count, low[], expiring_count, expiring[], soon[{name, n, days}], inbox_count, recent[], count, thaw}`: `recent` is the last three scans (the wall's home screen), `count` a stocktake the wall has joined, `thaw` the oldest home-made pack in a freezer (`{item_id, name, amount, age, place}` or `null`) |
| `?summary=1` | On `POST /api/scan`, `GET /api/scan/:event`, `…/adjust`, `…/fix` and `POST /api/undo`: the reply also carries `summary` (as above, without `expiring`), so the wall needs one request per scan, not two |
| `GET /api/labels?ids=1,2` | Label data for reprinting |
| `GET /api/events` | SSE stream: `change` whenever stock moves |
| `POST /api/scan/:event/place` `{location}` | That scan came from (or went to) another place: moves what it moved |
| `POST /api/name` `{product_id, name, event_id?}` | Names a barcode nobody knew (only one still unnamed), from the wall's keyboard; with `event_id`, answers that scan's reply |
| `POST /api/device` `{version?, status?, settings?, changed?}` | A wall scanner checking in with its device token (see `checkIn` in `devices.js`) → `{version}`, or `{version, settings, places, commands}` when something changed |
| `POST /api/count/:id/scan` `{code}`, `…/set` `{product_id, by \| none}`, `…/uncount` `{item_id}`, `…/wall` `{on}` | A stocktake: count a scan, −/+ or *None here*, take back a package counted by mistake, the wall joining or leaving. While the wall has joined, its `POST /api/scan` counts instead of moving stock |
| `POST /api/scanners/:id` `{settings?}` or `{command: beep\|restart\|update}` | Change a scanner's settings, or send it a command; it picks either up at its next check-in. Signed-in people only |
| `GET /api/firmware`, `POST /api/firmware` | What firmware is uploaded; upload a `firmware.ota.bin` (admins) |
| `GET /api/firmware/latest.bin` | The uploaded firmware, for the scanner to install: only a scanner that was sent *update* in the last 15 minutes (its device token, also as Basic auth), or an admin. The file holds the scanner's Wi-Fi password and keys |

## License

MIT, see [LICENSE](LICENSE).
