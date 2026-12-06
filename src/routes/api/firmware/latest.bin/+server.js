import { error } from '@sveltejs/kit';
import { readFileSync } from 'node:fs';
import { FIRMWARE_PATH, firmware } from '$lib/server/firmware.js';
import { mayDownloadFirmware } from '$lib/server/devices.js';

/**
 * The scanner downloading its new firmware (ota.http_request), with its device token.
 * The file holds the scanner's secrets, so only an admin, or a scanner that was just
 * told to install it, gets it; any other device token (Home Assistant's) doesn't.
 */
export function GET({ locals }) {
	const allowed = locals.user?.admin || (locals.device && mayDownloadFirmware(locals.device.id));
	if (!allowed) error(403, 'Only a scanner that was sent this update');
	if (!firmware()) error(404, 'No firmware uploaded');
	const buf = readFileSync(FIRMWARE_PATH);
	return new Response(buf, {
		headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.length), 'Cache-Control': 'no-store' }
	});
}
