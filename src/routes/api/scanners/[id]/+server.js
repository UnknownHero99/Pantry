import { error, json } from '@sveltejs/kit';
import { updateSettings, queueCommand } from '$lib/server/devices.js';

/**
 * The app's Wall scanner page: POST { settings: {...} } or { command: 'beep' | 'restart' }.
 * People only; a scanner changes its own settings through /api/device.
 */
export async function POST({ params, request, locals }) {
	if (!locals.user) error(403, 'Sign in to change a scanner');
	const body = await request.json().catch(() => ({}));
	const id = Number(params.id);
	if (body.command) {
		if (!queueCommand(id, body.command)) error(400, 'Unknown scanner or command');
		return json({ ok: true });
	}
	const settings = updateSettings(id, body.settings);
	if (!settings) error(404, 'No such scanner');
	return json({ ok: true, settings });
}
