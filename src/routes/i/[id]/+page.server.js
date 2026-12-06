import { error, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';

/**
 * A package label scanned with any phone's camera (HTTPS://…/I/17, rerouted
 * here by src/hooks.js): open its product, scrolled to that package. Opening
 * it changes nothing; "Used" on the product page or a scan OUT takes it out.
 */
export function load({ params }) {
	const item = db.prepare("SELECT product_id FROM items WHERE id = ? AND status != 'void'").get(Number(params.id));
	if (!item) error(404, `No package #${String(params.id).padStart(6, '0')}`);
	redirect(307, `/product/${item.product_id}#pkg-${Number(params.id)}`);
}
