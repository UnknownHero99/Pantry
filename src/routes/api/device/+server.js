import { error, json } from '@sveltejs/kit';
import { checkIn } from '$lib/server/devices.js';

/**
 * A wall scanner checking in every 15 s with its device token:
 * { version?, status?, settings?, changed? } → { version } or everything that changed.
 * See checkIn in $lib/server/devices.js.
 */
export async function POST({ request, locals }) {
	if (!locals.device) error(400, 'Only a device (with its token) checks in here');
	const body = await request.json().catch(() => ({}));
	return json(checkIn(locals.device.id, body));
}
