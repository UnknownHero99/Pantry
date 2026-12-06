import { db, tx } from './db.js';
import './auth.js'; // creates device_tokens, which devices points at
import { bus } from './bus.js';
import { places } from './inventory.js';
import { openCount } from './stocktake.js';
import { firmware } from './firmware.js';

/*
 * Wall scanners: their settings, what they last reported, and commands waiting
 * for them. A scanner is a device token; the row appears the first time it
 * reports. Settings live here so the app can change them: the scanner can only
 * reach this server (its VLAN lets it out, nothing in), so it asks every few
 * seconds whether anything changed (`version`) and gets everything when it did.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS devices (
	token_id INTEGER PRIMARY KEY REFERENCES device_tokens(id) ON DELETE CASCADE,
	settings TEXT NOT NULL DEFAULT '{}',
	rev INTEGER NOT NULL DEFAULT 1,
	status TEXT,
	seen_at TEXT,
	commands TEXT NOT NULL DEFAULT '[]'
);
`);

/** Every setting a scanner has, as its own entities name them (pantry-scanner.yaml). */
export const SETTINGS = {
	brightness: { type: 'int', min: 10, max: 100, def: 80 },
	sleep_after: { type: 'int', min: 15, max: 900, def: 60 },
	volume: { type: 'int', min: 0, max: 100, def: 70 },
	scanner_beeps: { type: 'bool', def: true },
	scan_mode: { type: 'enum', options: ['Auto', 'Sensing', 'Continuous'], def: 'Auto' },
	sensitivity: { type: 'enum', options: ['High', 'Medium', 'Low'], def: 'Medium' },
	night_from: { type: 'int', min: 0, max: 23, def: 23 },
	night_until: { type: 'int', min: 0, max: 23, def: 6 },
	location: { type: 'text', def: 'Pantry' }
};
const COMMANDS = ['beep', 'restart', 'update'];

/** Only known settings, each within its range; anything else is dropped. */
export function cleanSettings(input) {
	const out = {};
	for (const [k, v] of Object.entries(input ?? {})) {
		const s = SETTINGS[k];
		if (!s || v == null || v === '') continue;
		if (s.type === 'int') {
			const n = Math.round(Number(v));
			if (Number.isFinite(n)) out[k] = Math.min(s.max, Math.max(s.min, n));
		} else if (s.type === 'bool') out[k] = v === true || v === 'true' || v === 1 || v === '1' || v === 'on';
		else if (s.type === 'enum') {
			const hit = s.options.find((o) => o.toLowerCase() === String(v).toLowerCase());
			if (hit) out[k] = hit;
		} else out[k] = String(v).trim().slice(0, 40);
	}
	return out;
}

const defaults = () => Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, s.def]));
const row = (id) => db.prepare('SELECT * FROM devices WHERE token_id = ?').get(id);
const parse = (s, fallback) => {
	try {
		return JSON.parse(s) ?? fallback;
	} catch {
		return fallback;
	}
};

/** The places a scanner offers (where it hangs, where a scan came from), by path. */
const placePaths = () => places().map((p) => p.path);

/**
 * What the scanner compares to know whether to fetch: its settings' revision, the
 * places (so a renamed shelf reaches it too) and a stocktake it has joined (so it
 * switches to counting within one check-in). Short, as it's sent every 15 s.
 */
function version(r, paths = placePaths()) {
	let h = 0;
	for (const c of paths.join('|')) h = (h * 31 + c.charCodeAt(0)) | 0;
	const c = openCount();
	return `${r.rev}.${(h >>> 0).toString(36)}.${c?.wall ? c.id : 0}`;
}

/**
 * A scanner checking in: POST /api/device { version?, status?, settings?, changed? }.
 *  - status: what it reports about itself (Wi-Fi, firmware, uptime, scanner state).
 *  - settings: its own values, taken only the first time (the server knows nothing yet).
 *  - changed: settings changed on the scanner itself (its screen, its page, HA).
 * Answers { version } when nothing changed since `version`, else everything:
 * { version, settings, places, commands }. Commands are handed over once.
 */
export function checkIn(tokenId, body = {}) {
	return tx(() => {
		let r = row(tokenId);
		if (!r) {
			const first = { ...defaults(), ...cleanSettings(body.settings) };
			db.prepare('INSERT INTO devices (token_id, settings) VALUES (?, ?)').run(tokenId, JSON.stringify(first));
			r = row(tokenId);
		}
		const changed = cleanSettings(body.changed);
		if (Object.keys(changed).length) {
			const merged = { ...parse(r.settings, {}), ...changed };
			db.prepare('UPDATE devices SET settings = ?, rev = rev + 1 WHERE token_id = ?').run(JSON.stringify(merged), tokenId);
		}
		if (body.status && typeof body.status === 'object') {
			db.prepare("UPDATE devices SET status = ?, seen_at = datetime('now') WHERE token_id = ?")
				.run(JSON.stringify(body.status).slice(0, 2000), tokenId);
		} else {
			db.prepare("UPDATE devices SET seen_at = datetime('now') WHERE token_id = ?").run(tokenId);
		}
		r = row(tokenId);
		const paths = placePaths();
		const v = version(r, paths);
		const commands = parse(r.commands, []);
		if (Object.keys(changed).length || body.status) bus.emit('change');
		if (body.version === v && !commands.length) return { version: v };
		if (commands.length) db.prepare("UPDATE devices SET commands = '[]' WHERE token_id = ?").run(tokenId);
		const out = { version: v, settings: { ...defaults(), ...parse(r.settings, {}) }, places: paths, commands };
		// "Install on the scanner": where to download it, and its MD5 to check it with.
		const fw = commands.includes('update') ? firmware() : null;
		if (fw) {
			out.firmware = { path: '/api/firmware/latest.bin', md5: fw.md5 };
			downloads.set(tokenId, Date.now() + DOWNLOAD_WINDOW);
		}
		return out;
	});
}

/*
 * The firmware is built with secrets.yaml inside it (Wi-Fi password, API key, the
 * scanner's own token), so only a scanner that was just told to install it may
 * download it: for 15 minutes after the update reached it. Kept in memory; after a
 * server restart in between, press Install again.
 */
const DOWNLOAD_WINDOW = 15 * 60000;
const downloads = (globalThis.__pantryFwDownloads ??= new Map());

export function mayDownloadFirmware(tokenId) {
	const until = downloads.get(tokenId);
	if (until && until > Date.now()) return true;
	downloads.delete(tokenId);
	return false;
}

/** Settings changed in the app; the scanner fetches them at its next check-in. */
export function updateSettings(tokenId, partial) {
	const r = row(tokenId);
	if (!r) return null;
	const merged = { ...parse(r.settings, {}), ...cleanSettings(partial) };
	db.prepare('UPDATE devices SET settings = ?, rev = rev + 1 WHERE token_id = ?').run(JSON.stringify(merged), tokenId);
	bus.emit('change');
	return merged;
}

export function queueCommand(tokenId, command) {
	if (!COMMANDS.includes(command) || !row(tokenId)) return false;
	if (command === 'update' && !firmware()) return false;
	const r = row(tokenId);
	const list = [...new Set([...parse(r.commands, []), command])];
	db.prepare('UPDATE devices SET commands = ?, rev = rev + 1 WHERE token_id = ?').run(JSON.stringify(list), tokenId);
	return true;
}

/** Every scanner that has checked in, newest first, for the app's Wall scanner page. */
export function scanners() {
	return db.prepare(
		`SELECT d.*, t.name FROM devices d JOIN device_tokens t ON t.id = d.token_id ORDER BY d.seen_at DESC`
	).all().map((r) => {
		const seen = r.seen_at ? Date.parse(r.seen_at.replace(' ', 'T') + 'Z') : 0;
		const status = parse(r.status, {});
		const fw = firmware();
		return {
			// Whether it runs the uploaded firmware: the same program fingerprint.
			current: !!fw && status.build === fw.build,
			id: r.token_id,
			name: r.name,
			settings: { ...defaults(), ...parse(r.settings, {}) },
			status,
			seen_at: r.seen_at,
			// Checks in every 15 s; a minute without one is offline.
			online: Date.now() - seen < 60000,
			pending: parse(r.commands, [])
		};
	});
}
