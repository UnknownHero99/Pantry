import { json } from '@sveltejs/kit';
import { uncountItem } from '$lib/server/stocktake.js';

/** POST { item_id } — a package scanned into the count by mistake. */
export async function POST({ params, request }) {
	const { item_id } = await request.json().catch(() => ({}));
	uncountItem(Number(params.id), Number(item_id));
	return json({ ok: true });
}
