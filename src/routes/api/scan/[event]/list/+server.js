import { error, json } from '@sveltejs/kit';
import { listScan, withSummary } from '$lib/server/inventory.js';

/** The wall's "That was the last one" tapped: put it on the shopping list. */
export function POST({ params, url }) {
	const r = listScan(Number(params.event));
	if (!r) error(404, 'No such scan');
	return json(withSummary(url, r));
}
