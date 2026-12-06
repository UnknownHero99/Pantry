import { error, json } from '@sveltejs/kit';
import { moveScan, resolveLocation, withSummary } from '$lib/server/inventory.js';

/**
 * POST { location } — a scan came from (or went to) another place than the one
 * Pantry picked: "From Pantry › Shelves ▾" on the wall. `location` is a path or an id.
 */
export async function POST({ params, request, url }) {
	const { location } = await request.json().catch(() => ({}));
	if (location == null || location === '') error(400, 'Which place?');
	const r = moveScan(Number(params.event), resolveLocation(location));
	if (!r) error(404, 'That scan can’t be moved');
	return json(withSummary(url, r));
}
