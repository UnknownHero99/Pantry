import { error, json } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { nameUnknown, scanReply, withSummary } from '$lib/server/inventory.js';

/**
 * POST { product_id, name, event_id? }: the wall's "Name it here" keyboard.
 * With the scan's event_id, answers that scan's reply as it is now (named), so
 * the wall repaints its card; without one (a stocktake count), { status: 'named', title }.
 */
export async function POST({ request, url }) {
	const body = await request.json().catch(() => ({}));
	const id = Number(body.product_id);
	const p = nameUnknown(id, body.name);
	if (!p) error(400, 'Nothing to name');
	const ev = Number(body.event_id) || 0;
	const e = ev && db.prepare('SELECT product_id FROM events WHERE id = ?').get(ev);
	const r = e && e.product_id === id ? scanReply(ev) : null;
	return json(withSummary(url, r ?? { status: 'named', title: p.name, product_id: p.id }));
}
