import { error, fail, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import {
	product, updateProduct, deleteProduct, mergeProduct, barcodesFor, addBarcode, removeBarcode,
	itemsFor, removeItem, places, adjust, onHand, relookup, moveProduct, savePhoto, undo
} from '$lib/server/inventory.js';
import { shareEnabled, shareable, shareProduct, productUrl } from '$lib/server/share.js';

function ago(ts) {
	const min = Math.floor((Date.now() - Date.parse(ts.replace(' ', 'T') + 'Z')) / 60000);
	if (min < 1) return 'just now';
	if (min < 60) return `${min} min ago`;
	if (min < 48 * 60) return `${Math.floor(min / 60)} h ago`;
	return `${Math.floor(min / 1440)} days ago`;
}

export function load({ params }) {
	const p = product(Number(params.id));
	if (!p) error(404, 'No such product');
	return {
		product: p,
		barcodes: barcodesFor(p.id),
		items: itemsFor(p.id),
		stock: db.prepare('SELECT location_id, qty FROM stock WHERE product_id = ?').all(p.id),
		locations: places(),
		others: db.prepare('SELECT id, name FROM products WHERE id != ? AND needs_review = 0 ORDER BY name COLLATE NOCASE').all(p.id),
		total: onHand(p.id),
		// For naming an unknown barcode: where and when it was first scanned,
		// and what's next in the inbox.
		seen: p.needs_review ? firstSeen(p.id) : null,
		nextToName: db.prepare('SELECT id FROM products WHERE needs_review = 1 AND id != ? ORDER BY created_at LIMIT 1').get(p.id)?.id ?? null,
		toName: db.prepare('SELECT COUNT(*) AS n FROM products WHERE needs_review = 1').get().n,
		// Open Food Facts didn't know this barcode: offer to share it (share.js).
		share: {
			enabled: shareEnabled(),
			can: !!shareable(p),
			state: p.off_share,
			at: p.off_shared_at,
			error: p.off_error,
			url: p.off_share === 'shared' ? productUrl(p.off_site, barcodesFor(p.id)[0]) : null
		}
	};
}

function firstSeen(id) {
	const e = db.prepare(
		`SELECT e.ts, e.device, l.name AS location FROM events e LEFT JOIN locations l ON l.id = e.location_id
		 WHERE e.product_id = ? ORDER BY e.id LIMIT 1`
	).get(id);
	return e ? { ago: ago(e.ts), device: e.device, location: e.location } : null;
}

const id = (params) => Number(params.id);

export const actions = {
	/** A photo the phone already shrank to a JPEG: for things Open Food Facts has no picture of. */
	photo: async ({ request, params }) => {
		const m = /^data:image\/jpeg;base64,(.+)$/.exec(String((await request.formData()).get('photo') || ''));
		if (!m) return fail(400, { photoError: 'That photo didn’t come through. Try again.' });
		await savePhoto(id(params), Buffer.from(m[1], 'base64'));
	},
	save: async ({ request, params }) => {
		const f = Object.fromEntries(await request.formData());
		if (!String(f.name || '').trim()) return fail(400, { error: 'Name is required' });
		updateProduct(id(params), {
			name: f.name.trim(),
			brand: f.brand?.trim(),
			size: f.size?.trim(),
			category: f.category?.trim(),
			kind: f.kind ?? undefined,
			location_id: Number(f.location_id) || null,
			min_stock: parseInt(f.min_stock) || 0,
			shelf_days: parseInt(f.shelf_days) || null,
			unit: f.unit,
			homemade: f.homemade === 'on'
		});
		return { saved: true };
	},
	addBarcode: async ({ request, params }) => {
		const code = String((await request.formData()).get('code') || '').trim();
		if (!code) return fail(400);
		try {
			addBarcode(id(params), code);
		} catch (e) {
			return fail(400, { error: e.message });
		}
	},
	move: async ({ request, params }) => {
		const f = await request.formData();
		const to = Number(f.get('to'));
		if (!to) return fail(400, { error: 'Pick where it goes' });
		moveProduct(id(params), Number(f.get('from')) || null, to);
	},
	/** Give this barcode to Open Food Facts (or Beauty / Products Facts: kind). */
	share: async ({ request, params }) => {
		const kind = String((await request.formData()).get('kind') || 'food');
		try {
			const r = await shareProduct(id(params), kind);
			return { shared: r };
		} catch (e) {
			return fail(502, { shareError: e.message });
		}
	},
	lookup: async ({ params }) => {
		if (!(await relookup(id(params)))) return fail(404, { notFound: true });
	},
	removeBarcode: async ({ request }) => {
		removeBarcode(String((await request.formData()).get('code')));
	},
	adjust: async ({ request, params }) => {
		const f = await request.formData();
		adjust(id(params), Number(f.get('location_id')), Number(f.get('delta')));
	},
	/** "Used" on a package; it answers with the event, so a wrong tap can be undone right there. */
	removeItem: async ({ request }) => {
		const item = Number((await request.formData()).get('item_id'));
		const event = removeItem(item);
		return event ? { used: { item, event } } : undefined;
	},
	undoUsed: async ({ request }) => {
		undo(Number((await request.formData()).get('event')));
		return { undone: true };
	},
	merge: async ({ request, params }) => {
		const into = Number((await request.formData()).get('into'));
		if (!into) return fail(400);
		mergeProduct(id(params), into);
		redirect(303, `/product/${into}`);
	},
	delete: async ({ params }) => {
		deleteProduct(id(params));
		redirect(303, '/');
	}
};
