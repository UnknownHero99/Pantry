import { error, json } from '@sveltejs/kit';
import { countSet } from '$lib/server/stocktake.js';
import { withSummary } from '$lib/server/inventory.js';

/** POST { product_id, by } for −/+, or { product_id, none: true } for "None here". */
export async function POST({ params, request, url }) {
	const b = await request.json().catch(() => ({}));
	const by = Math.max(-50, Math.min(50, Math.trunc(Number(b.by)) || 0));
	const r = countSet(Number(params.id), Number(b.product_id), { by, none: !!b.none });
	if (!r) error(404, 'No such count or product');
	return json(withSummary(url, r));
}
