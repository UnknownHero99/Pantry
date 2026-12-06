import { error, json } from '@sveltejs/kit';
import { bump, withSummary } from '$lib/server/inventory.js';

/**
 * POST { by } — the −/+ after a scan ("bought six", "took two"): by is how many
 * more (or fewer) this scan moves. The wall sends its taps together, e.g. by: 5.
 */
export async function POST({ params, request, url }) {
	const { by } = await request.json().catch(() => ({}));
	const n = Math.max(-50, Math.min(50, Math.trunc(Number(by)) || 0)) || 1;
	const r = bump(Number(params.event), n);
	if (!r) error(404, 'That scan can’t be changed');
	return json(withSummary(url, r));
}
