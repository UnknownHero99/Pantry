import { env } from '$env/dynamic/private';
import { readFile } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { db, IMG_DIR } from './db.js';
import { bus } from './bus.js';
import { product, barcodesFor } from './inventory.js';

/*
 * Give a barcode nobody knew back to Open Food Facts, so the next scan (yours or
 * anyone's) finds it. Lidl and Hofer own brands are often missing.
 *
 * Only what the person typed is shared: the name, brand and size they gave an
 * unknown barcode, and a photo they took. Never a name from Veš kaj ješ (its terms
 * forbid reusing its content), and only barcodes neither database knew
 * (products.off_share = 'missing', set when the placeholder was made).
 *
 * It writes with the person's own Open Food Facts account (OFF_USER, OFF_PASSWORD
 * in .env), in OFF_LANG (default en). Food goes to Open Food Facts, cosmetics to
 * Open Beauty Facts, other household things to Open Products Facts.
 */
export const SITES = {
	food: 'https://world.openfoodfacts.org',
	cosmetics: 'https://world.openbeautyfacts.org',
	other: 'https://world.openproductsfacts.org'
};
const UA = 'Pantry/0.1 (self-hosted home inventory)';

export const shareEnabled = () => Boolean(env.OFF_USER && env.OFF_PASSWORD);
export const shareUser = () => env.OFF_USER || '';

/** Where a shared product can be seen. */
export const productUrl = (site, code) => `${SITES[site] ?? SITES.food}/product/${code}`;

/** Can this product be shared now? Returns its barcode, or null. */
export function shareable(p) {
	if (!p || p.needs_review || p.homemade || !['missing', 'failed'].includes(p.off_share)) return null;
	return barcodesFor(p.id).find((c) => /^\d{8,14}$/.test(c)) ?? null;
}

export async function shareProduct(id, kind = 'food') {
	if (!shareEnabled()) throw new Error('Sharing is off: set OFF_USER and OFF_PASSWORD');
	const p = product(id);
	const code = shareable(p);
	if (!code) throw new Error('Nothing to share for this one');
	const site = SITES[kind] ? kind : 'food';
	// OFF_API: a test server instead of the real ones (https://world.openfoodfacts.net).
	const base = env.OFF_API || SITES[site];
	const lc = (env.OFF_LANG || 'en').toLowerCase();
	const auth = { user_id: env.OFF_USER, password: env.OFF_PASSWORD };
	try {
		const form = new URLSearchParams({
			code,
			...auth,
			lang: lc,
			[`product_name_${lc}`]: p.name,
			comment: 'Added with Pantry, a self-hosted home inventory'
		});
		if (p.brand) form.set('brands', p.brand);
		if (p.size) form.set('quantity', p.size);
		const res = await fetch(`${base}/cgi/product_jqm2.pl`, {
			method: 'POST',
			headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
			body: form,
			signal: AbortSignal.timeout(20000)
		});
		const j = await res.json().catch(() => ({}));
		if (!res.ok || j.status !== 1) throw new Error(j.status_verbose || `HTTP ${res.status}`);

		// The person's own photo, as the front image. Its failing doesn't undo the rest.
		let photo = false;
		if (p.image?.startsWith('/img/')) {
			const file = await readFile(join(IMG_DIR, basename(p.image.split('?')[0]))).catch(() => null);
			if (file) {
				const fd = new FormData();
				fd.set('code', code);
				fd.set('imagefield', `front_${lc}`);
				fd.set('user_id', auth.user_id);
				fd.set('password', auth.password);
				fd.set(`imgupload_front_${lc}`, new Blob([file], { type: 'image/jpeg' }), 'front.jpg');
				const r2 = await fetch(`${base}/cgi/product_image_upload.pl`, {
					method: 'POST',
					headers: { 'User-Agent': UA },
					body: fd,
					signal: AbortSignal.timeout(30000)
				}).catch(() => null);
				const j2 = r2 ? await r2.json().catch(() => ({})) : {};
				photo = !!r2?.ok && j2.status === 'status ok';
			}
		}
		db.prepare("UPDATE products SET off_share = 'shared', off_site = ?, off_shared_at = datetime('now'), off_error = NULL WHERE id = ?")
			.run(site, id);
		bus.emit('change');
		return { url: productUrl(site, code), photo };
	} catch (e) {
		const msg = e.name === 'TimeoutError' ? 'Open Food Facts didn’t answer'
			: e.message === 'fetch failed' ? 'Couldn’t reach Open Food Facts'
			: String(e.message || e);
		db.prepare("UPDATE products SET off_share = 'failed', off_error = ? WHERE id = ?").run(msg.slice(0, 200), id);
		bus.emit('change');
		throw new Error(msg);
	}
}
