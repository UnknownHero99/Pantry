import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, getMeta, setMeta } from './db.js';

/*
 * Firmware for the wall scanner, installed from the app. It's built where its
 * secrets are (secrets.yaml: Wi-Fi, device token, API key: never on GitHub) and
 * uploaded here; the scanner downloads it from this server, which its VLAN lets
 * it reach, and installs it (ota.http_request in pantry-scanner.yaml).
 *
 * One file is kept: the latest upload. Which program it is comes from the file
 * itself: the ESP-IDF app description holds a SHA-256 of the program, which the
 * running scanner reports too (`build` when it checks in), so the app can tell
 * whether the scanner runs it. (ESPHome leaves the build date there empty.)
 */
const DIR = join(DATA_DIR, 'firmware');
export const FIRMWARE_PATH = join(DIR, 'latest.bin');
const MAX = 8 * 1024 * 1024;

const cstr = (buf, from, len) => {
	const s = buf.subarray(from, from + len);
	const end = s.indexOf(0);
	return s.subarray(0, end < 0 ? len : end).toString('latin1').trim();
};

/**
 * The app description of an ESP32 app image (firmware.ota.bin): the image header
 * (24 bytes) and the first segment's (8) come first, then esp_app_desc_t.
 */
export function describe(buf) {
	if (buf.length < 256 || buf[0] !== 0xe9 || buf.readUInt32LE(32) !== 0xabcd5432) return null;
	return {
		version: cstr(buf, 48, 32),
		project: cstr(buf, 80, 32),
		idf: cstr(buf, 144, 32),
		// The first 8 bytes of the program's SHA-256, as the scanner reports it.
		build: buf.subarray(176, 184).toString('hex')
	};
}

/** Keep an uploaded file. Throws with a message for the person when it isn't one. */
export function saveFirmware(buf) {
	if (!buf?.length) throw new Error('Pick the firmware file first');
	if (buf.length > MAX) throw new Error('That file is too big for the scanner');
	const desc = describe(buf);
	if (!desc) throw new Error('That isn’t a firmware the scanner can install: use firmware.ota.bin (not firmware.factory.bin)');
	mkdirSync(DIR, { recursive: true });
	writeFileSync(FIRMWARE_PATH + '.new', buf);
	renameSync(FIRMWARE_PATH + '.new', FIRMWARE_PATH);
	const info = {
		...desc,
		md5: createHash('md5').update(buf).digest('hex'),
		size: buf.length,
		uploaded_at: new Date().toISOString()
	};
	setMeta('firmware', JSON.stringify(info));
	return info;
}

/** The uploaded firmware's description, or null. */
export function firmware() {
	if (!existsSync(FIRMWARE_PATH)) return null;
	try {
		return JSON.parse(getMeta('firmware') || 'null');
	} catch {
		return null;
	}
}
