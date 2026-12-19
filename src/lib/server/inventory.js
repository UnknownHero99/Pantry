import { db, tx, IMG_DIR, getMeta, setMeta } from './db.js';
import { bus } from './bus.js';
import { lookup } from './lookup.js';
import { saveImage, lookupKind } from './off.js';
import { guessKind, guessHomemade, KIND_KEYS, RULES_VERSION } from '../kinds.js';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scheduleHaSync, fireEvent } from './ha.js';
import { wallCount } from './stocktake.js';
import { env } from '$env/dynamic/private';
import { currentWho } from './who.js';
import { parseItemCode, itemCode, amount, ago, age, daysUntil, shortDate } from '../format.js';

const q = (sql) => db.prepare(sql);

/** Products whose barcode lookup is still running in the background. */
const lookingUp = new Set();

/** Tell open PWAs to refresh and push the shopping list to HA. */
export function changed() {
	pruneTicks();
	bus.emit('change');
	scheduleHaSync(() => shoppingList().map((p) => p.name));
}

// ── storage tree ────────────────────────────────────────────────────────
// Locations form a tree: space › place. Spaces are Pantry (home) and Kitchen;
// stock always sits in a place.

/**
 * Every location, with its space, depth and path ("Kitchen › Freezer").
 * The tree is small, so it's rebuilt on each call.
 */
export function tree() {
	const rows = q('SELECT * FROM locations ORDER BY sort, name COLLATE NOCASE').all();
	const byId = new Map(rows.map((r) => [r.id, r]));
	for (const r of rows) {
		const chain = [];
		for (let n = r; n && chain.length < 20; n = byId.get(n.parent_id)) chain.unshift(n);
		const top = chain[0];
		r.space_id = top.kind === 'space' ? top.id : null;
		r.space = top.name;
		r.home = !!top.is_home;
		r.depth = chain.length - 1;
		r.title = r.name;
		r.path = chain.map((c) => c.name).join(' › ');
		r.order = chain.map((c) => `${String(c.sort).padStart(5, '0')} ${c.name.toLowerCase()}`).join('/');
	}
	// Space by space, then place by place: Pantry › Shelves, Pantry › Freezer, Kitchen › …
	return rows.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
}

/** Every place (not the spaces), with its path. */
export function places() {
	return tree().filter((l) => l.kind !== 'space');
}

function firstPlace(spaceId) {
	return q("SELECT id FROM locations WHERE parent_id = ? AND kind = 'place' ORDER BY sort, name LIMIT 1").get(spaceId)?.id ?? null;
}

/** Where things go when nothing says otherwise: the home space's first place (Pantry › Shelves). */
export function homePlace() {
	const home = q('SELECT id FROM locations WHERE is_home = 1').get() ?? q("SELECT id FROM locations WHERE kind = 'space' ORDER BY sort LIMIT 1").get();
	return firstPlace(home?.id) ?? q("SELECT id FROM locations WHERE kind != 'space' ORDER BY sort LIMIT 1").get()?.id;
}

/**
 * Accepts an id, a path ("Kitchen › Freezer"), a space name (the wall scanner
 * sends "Pantry": that means the space's first place) or a place name
 * (an ambiguous "Freezer" prefers the home space). Never returns a space.
 */
export function resolveLocation(ref, product) {
	if (ref != null && ref !== '') {
		const s = String(ref).trim().toLowerCase();
		const all = tree();
		const hit = /^\d+$/.test(s)
			? all.find((l) => l.id === Number(s))
			: (all.find((l) => l.path.toLowerCase() === s) ??
				all.find((l) => l.kind === 'space' && l.name.toLowerCase() === s) ??
				all.filter((l) => l.kind !== 'space' && l.name.toLowerCase() === s).sort((a, b) => b.home - a.home)[0]);
		if (hit) return hit.kind === 'space' ? (firstPlace(hit.id) ?? homePlace()) : hit.id;
	}
	return product?.location_id ?? homePlace();
}

/** "Pantry › Freezer": how a place is named in replies, lists and History. */
export function placeLabel(id) {
	return id == null ? '' : (tree().find((l) => l.id === id)?.path ?? '');
}

/** New space, or a place inside a space. */
export function addLocation({ name, parent_id = null, kind = 'place' }) {
	if (kind !== 'space' && !parent_id) throw new Error('Pick where it goes');
	const sort = q('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM locations WHERE parent_id IS ?').get(parent_id).s;
	const { lastInsertRowid } = q('INSERT INTO locations (name, parent_id, kind, sort) VALUES (?, ?, ?, ?)')
		.run(name, parent_id, kind, sort);
	changed();
	return Number(lastInsertRowid);
}

export function renameLocation(id, name) {
	q('UPDATE locations SET name = ? WHERE id = ?').run(name, id);
	changed();
}

/** Ids of a location and everything inside it. */
function subtree(id) {
	const all = q('SELECT id, parent_id FROM locations').all();
	const out = [id];
	for (let i = 0; i < out.length; i++) for (const r of all) if (r.parent_id === out[i]) out.push(r.id);
	return out;
}

export function deleteLocation(id) {
	const loc = q('SELECT * FROM locations WHERE id = ?').get(id);
	if (!loc) return;
	if (loc.is_home) throw new Error('The home space can’t be deleted');
	const ids = subtree(id);
	const marks = ids.map(() => '?').join(',');
	const used =
		q(`SELECT 1 FROM stock WHERE location_id IN (${marks}) AND qty > 0`).get(...ids) ||
		q(`SELECT 1 FROM items WHERE location_id IN (${marks}) AND status = 'in'`).get(...ids);
	if (used) throw new Error(`${loc.name} still has things in it`);
	q('DELETE FROM locations WHERE id = ?').run(id);
	changed();
}

// ── products ────────────────────────────────────────────────────────────

export function product(id) {
	return q('SELECT * FROM products WHERE id = ?').get(id);
}

export function productByBarcode(code) {
	return q('SELECT p.* FROM products p JOIN barcodes b ON b.product_id = p.id WHERE b.code = ?').get(code);
}

export function onHand(productId) {
	return (
		q('SELECT COALESCE(SUM(qty), 0) AS n FROM stock WHERE product_id = ?').get(productId).n +
		q("SELECT COUNT(*) AS n FROM items WHERE product_id = ? AND status = 'in'").get(productId).n
	);
}

/**
 * [kind, kind_by] for a new product: what Open Food Facts said (lookup.js), else a
 * guess from its name. An unnamed placeholder gets none until it's named.
 */
function kindFor(f) {
	if (f.kind && KIND_KEYS.includes(f.kind)) return [f.kind, f.kind_by ?? 'off'];
	if (f.needs_review) return [null, null];
	const g = f.homemade ? guessHomemade(f.name) : guessKind(f.name, f.category);
	return [g, g ? 'name' : null];
}

export function createProduct(fields) {
	const { lastInsertRowid } = q(
		`INSERT INTO products (name, brand, size, category, location_id, homemade, needs_review, unit, shelf_days, off_share, kind, kind_by)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	).run(
		fields.name,
		fields.brand ?? null,
		fields.size ?? null,
		fields.category ?? null,
		fields.location_id ?? null,
		fields.homemade ? 1 : 0,
		fields.needs_review ? 1 : 0,
		fields.unit ?? (fields.homemade ? 'g' : 'pcs'),
		fields.shelf_days ?? null,
		// Neither Open Food Facts nor Veš kaj ješ knew it: it can be shared once named.
		fields.needs_review ? 'missing' : null,
		...kindFor(fields)
	);
	return product(Number(lastInsertRowid));
}

export function newProduct(fields) {
	const p = createProduct(fields);
	changed();
	return p;
}

export function updateProduct(id, f) {
	const before = product(id);
	if (f.kind !== undefined && f.kind !== before?.kind && (KIND_KEYS.includes(f.kind) || !f.kind)) {
		q("UPDATE products SET kind = ?, kind_by = 'you' WHERE id = ?").run(f.kind || null, id);
	} else if (before && before.kind_by !== 'you' && before.kind_by !== 'off') {
		// Renamed (or named for the first time): guess again from the new name.
		const g = (f.homemade ? guessHomemade(f.name) : guessKind(f.name, f.category)) ?? before.kind;
		q("UPDATE products SET kind = ?, kind_by = ? WHERE id = ?").run(g, g ? (before.kind_by === 'guess' ? 'guess' : 'name') : null, id);
	}
	q(
		`UPDATE products SET name = ?, brand = ?, size = ?, category = ?, location_id = ?, min_stock = ?,
		 shelf_days = ?, unit = ?, homemade = ?, needs_review = 0 WHERE id = ?`
	).run(f.name, f.brand || null, f.size || null, f.category || null, f.location_id || null, f.min_stock || 0,
		f.shelf_days || null, f.unit || 'pcs', f.homemade ? 1 : 0, id);
	changed();
}

/**
 * Name a barcode nobody knew, from the wall's keyboard. Only one still waiting
 * for a name: a scanner's token can't rename what someone already named.
 * It stays shareable with Open Food Facts (off_share is kept).
 */
export function nameUnknown(id, name) {
	const p = product(id);
	name = String(name ?? '').trim().slice(0, 80);
	if (!p || !p.needs_review || !name) return null;
	updateProduct(p.id, { ...p, name });
	return product(p.id);
}

export function deleteProduct(id) {
	q('DELETE FROM products WHERE id = ?').run(id);
	changed();
}

export function barcodesFor(productId) {
	return q('SELECT code FROM barcodes WHERE product_id = ? ORDER BY code').all(productId).map((r) => r.code);
}

export function addBarcode(productId, code) {
	const other = productByBarcode(code);
	if (other && other.id !== productId) throw new Error(`Barcode already belongs to “${other.name}”`);
	q('INSERT OR IGNORE INTO barcodes (code, product_id) VALUES (?, ?)').run(code, productId);
	changed();
}

export function removeBarcode(code) {
	q('DELETE FROM barcodes WHERE code = ?').run(code);
	changed();
}

/**
 * Fold `fromId` into `intoId`: barcodes, stock, packages and history move over.
 * This is how an "Unknown 3830…" placeholder becomes a second barcode of a
 * product you already have (e.g. the same pasta in a different pack).
 */
export function mergeProduct(fromId, intoId) {
	if (fromId === intoId) return;
	tx(() => {
		q('UPDATE barcodes SET product_id = ? WHERE product_id = ?').run(intoId, fromId);
		for (const s of q('SELECT * FROM stock WHERE product_id = ?').all(fromId)) {
			addStock(intoId, s.location_id, s.qty);
		}
		q('UPDATE items SET product_id = ? WHERE product_id = ?').run(intoId, fromId);
		q('UPDATE events SET product_id = ? WHERE product_id = ?').run(intoId, fromId);
		q('DELETE FROM products WHERE id = ?').run(fromId);
	});
	changed();
}

/**
 * Retry the lookup for an inbox placeholder — the first lookup may have
 * timed out rather than found nothing.
 */
export async function relookup(id) {
	const p = product(id);
	const code = barcodesFor(id)[0];
	if (!p || !code) return false;
	const info = await lookup(code);
	if (!info) return false;
	applyInfo(id, info);
	if (info.imageUrl) await fetchImage(id, info.imageUrl);
	changed();
	return true;
}

function applyInfo(id, info) {
	q('UPDATE products SET name = ?, brand = ?, size = ?, category = ?, needs_review = 0, off_share = NULL WHERE id = ?')
		.run(info.name, info.brand, info.size, info.category, id);
	const kind = info.kind ?? guessKind(info.name, info.category);
	if (kind) q("UPDATE products SET kind = ?, kind_by = 'off' WHERE id = ? AND COALESCE(kind_by, '') != 'you'").run(kind, id);
}

/**
 * Products made before Pantry had kinds were guessed from their names; ask Open
 * Food Facts what each barcode is, slowly (one every 1.5 s, its limit is 100 a
 * minute), once. Runs a little after start; nothing waits for it.
 */
export async function refreshKinds() {
	// New word lists (kinds.js): guess again whatever was only guessed, never what
	// Open Food Facts said or someone picked by hand.
	if (getMeta('kinds_rules') !== String(RULES_VERSION)) {
		let moved = 0;
		for (const p of q("SELECT id, name, category, homemade, kind FROM products WHERE needs_review = 0 AND (kind_by IS NULL OR kind_by IN ('name', 'guess'))").all()) {
			const g = p.homemade ? guessHomemade(p.name) : guessKind(p.name, p.category);
			if (g && g !== p.kind) {
				q("UPDATE products SET kind = ?, kind_by = COALESCE(kind_by, 'name') WHERE id = ?").run(g, p.id);
				moved++;
			}
		}
		setMeta('kinds_rules', String(RULES_VERSION));
		if (moved) {
			console.log(`[pantry] kinds: new word lists sorted ${moved} products again`);
			changed();
		}
	}
	const todo = q(
		`SELECT p.id, p.name, p.category, MIN(b.code) AS code FROM products p JOIN barcodes b ON b.product_id = p.id
		 WHERE p.kind_by = 'guess' AND p.homemade = 0 AND p.needs_review = 0 GROUP BY p.id`
	).all();
	let found = 0;
	for (const p of todo) {
		const kind = /^\d{8,14}$/.test(p.code) ? await lookupKind(p.code) : null;
		// Only if nobody picked one by hand meanwhile.
		if (kind) found++;
		q("UPDATE products SET kind = COALESCE(?, kind), kind_by = ? WHERE id = ? AND kind_by = 'guess'")
			.run(kind, kind ? 'off' : 'name', p.id);
		await new Promise((r) => setTimeout(r, 1500));
	}
	// Homemade and unbarcoded ones keep their guess.
	q("UPDATE products SET kind_by = 'name' WHERE kind_by = 'guess'").run();
	if (todo.length) {
		console.log(`[pantry] kinds: asked Open Food Facts about ${todo.length} products, ${found} answered`);
		changed();
	}
}

async function fetchImage(id, url) {
	const path = await saveImage(id, url);
	if (path) {
		q('UPDATE products SET image = ? WHERE id = ?').run(path, id);
		bus.emit('change');
	}
}

/**
 * The wall unit's background lookup. It polls the scan meanwhile, so the photo
 * gets a few seconds' head start before the product counts as looked up.
 */
export function lookupLater(id, code) {
	lookingUp.add(id);
	lookup(code)
		.then(async (info) => {
			if (!info) return;
			applyInfo(id, info);
			if (info.imageUrl) {
				await Promise.race([fetchImage(id, info.imageUrl), new Promise((r) => setTimeout(r, 5000))]);
			}
		})
		.finally(() => {
			lookingUp.delete(id);
			changed();
		});
}

// ── stock movements ─────────────────────────────────────────────────────

export function addStock(productId, locationId, delta) {
	q(
		`INSERT INTO stock (product_id, location_id, qty) VALUES (?, ?, MAX(?, 0))
		 ON CONFLICT(product_id, location_id) DO UPDATE SET qty = MAX(qty + ?, 0)`
	).run(productId, locationId, delta, delta);
}

/**
 * e.scan_id / e.ts: a wall scan's own id and the time it was read (see scan()).
 * Who did it comes from the request (who.js).
 */
export function logEvent(e) {
	return Number(q(
		`INSERT INTO events (type, product_id, item_id, location_id, delta, code, device, who, scan_id, ts)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`
	).run(e.type, e.product_id ?? null, e.item_id ?? null, e.location_id ?? null, e.delta ?? 0, e.code ?? null,
		e.device ?? null, e.who ?? currentWho(), e.scan_id ?? null, e.ts ?? null).lastInsertRowid);
}

/**
 * When a scan that waited in the wall's offline queue really happened: its Unix
 * time, if it's believable (the last week, not in the future), else now (null).
 */
function scanTime(at) {
	const t = Number(at) * 1000;
	if (!Number.isFinite(t) || t <= 0 || t > Date.now() + 5 * 60000 || t < Date.now() - 7 * 86400000) return null;
	return new Date(t).toISOString().slice(0, 19).replace('T', ' ');
}

/** Manual +/- from the inventory screen. */
export function adjust(productId, locationId, delta, device = 'app') {
	tx(() => {
		const before = q('SELECT qty FROM stock WHERE product_id = ? AND location_id = ?').get(productId, locationId)?.qty ?? 0;
		addStock(productId, locationId, delta);
		const real = Math.max(before + delta, 0) - before;
		if (real) logEvent({ type: 'adjust', product_id: productId, location_id: locationId, delta: real, device });
		if (real > 0) restocked(productId);
	});
	changed();
}

/** Pick which shelf an OUT scan takes from: the scanner's, then the product's home, then the fullest. */
function takeFrom(productId, preferred) {
	const rows = q('SELECT location_id, qty FROM stock WHERE product_id = ? AND qty > 0 ORDER BY qty DESC').all(productId);
	return (rows.find((r) => r.location_id === preferred) ?? rows[0])?.location_id ?? null;
}

function img(p) {
	return p?.image || '';
}

/**
 * The one entry point for every scan, from the wall unit or the phone.
 * The reply is shaped for the 4.3" display (see scanReply); the phone only
 * reads title, detail, status and count from it.
 *
 * `location` is an explicit choice (phone dropdown) and always wins.
 * `default_location` is where the device hangs (wall unit) — used only for
 * products that have no usual place yet, so milk scanned at the pantry wall
 * still lands in the fridge.
 *
 * `async_lookup`: the wall unit can't redraw while it waits for a reply, so it
 * asks for a new barcode's lookup to run in the background and
 * polls GET /api/scan/<event_id> while the reply says status "lookup".
 */
export async function scan({ code, mode, device, location, default_location, async_lookup, scan_id, at }) {
	code = String(code || '').trim();
	if (!code) return { status: 'error', title: 'Empty scan', detail: '', count: 0, image: '' };
	mode = mode === 'in' ? 'in' : 'out';

	// The wall sent this one before and the server booked it, but the reply got lost
	// (or it waited offline and is sent again): the same answer, nothing moves twice.
	const booked = scan_id && q('SELECT id FROM events WHERE scan_id = ?').get(scan_id);
	if (booked) return scanReply(booked.id);
	const stamp = { scan_id: scan_id || null, ts: scanTime(at) };

	const itemId = parseItemCode(code);
	if (itemId != null) return scanItem(itemId, mode, device, location, stamp);

	let p = productByBarcode(code);
	let isNew = false;
	if (!p) {
		const background = mode === 'in' && !!async_lookup;
		const info = mode === 'in' && !background ? await lookup(code) : null;
		// Re-check: the lookup awaited, and a double scan may have created it meanwhile.
		p = productByBarcode(code);
		if (!p) {
			isNew = true;
			p = tx(() => {
				const created = createProduct({
					name: info?.name ?? `Unknown ${code}`,
					brand: info?.brand,
					size: info?.size,
					category: info?.category,
					location_id: mode === 'in' ? resolveLocation(location || default_location) : null,
					needs_review: !info
				});
				q('INSERT INTO barcodes (code, product_id) VALUES (?, ?)').run(code, created.id);
				return created;
			});
			if (background) lookupLater(p.id, code);
			else if (info?.imageUrl) fetchImage(p.id, info.imageUrl);
		}
	}

	const loc = location ? resolveLocation(location, p) : (p.location_id ?? resolveLocation(default_location));
	let eventId;
	if (mode === 'in') {
		tx(() => {
			addStock(p.id, loc, 1);
			eventId = logEvent({ type: 'in', product_id: p.id, location_id: loc, delta: 1, code, device, ...stamp });
			restocked(p.id);
		});
	} else {
		const from = takeFrom(p.id, loc);
		if (from == null) {
			// Still logged: an OUT with nothing on the shelf means the counts have drifted.
			// The shelf it would have come from is kept so the wall's "fix count" can use it.
			eventId = logEvent({ type: 'out', product_id: p.id, location_id: loc, delta: 0, code, device, ...stamp });
		} else {
			tx(() => {
				addStock(p.id, from, -1);
				eventId = logEvent({ type: 'out', product_id: p.id, location_id: from, delta: -1, code, device, ...stamp });
			});
		}
	}
	changed();
	return announce(scanReply(eventId, { isNew }));
}

/** The last of something just went: tell Home Assistant (automations: "milk is out"). */
function announce(r) {
	if (r?.last_one) fireEvent('pantry_last_one', { product_id: r.product_id, name: r.title, place: r.location, on_list: r.on_list });
	return r;
}

function scanItem(id, mode, device, location, stamp = {}) {
	const it = q('SELECT i.*, p.name, p.image FROM items i JOIN products p ON p.id = i.product_id WHERE i.id = ?').get(id);
	if (!it) return { status: 'error', mode, title: 'Unknown label', detail: `No package #${id}`, count: 0, image: '' };

	let eventId;
	if (mode === 'out') {
		if (it.status === 'in') {
			tx(() => {
				q("UPDATE items SET status = 'out', removed_at = datetime('now') WHERE id = ?").run(id);
				eventId = logEvent({ type: 'out', product_id: it.product_id, item_id: id, location_id: it.location_id, delta: -1, code: String(id), device, ...stamp });
			});
		}
	} else if (it.status !== 'in') {
		const loc = resolveLocation(location, { location_id: it.location_id });
		tx(() => {
			q("UPDATE items SET status = 'in', removed_at = NULL, location_id = ? WHERE id = ?").run(loc, id);
			eventId = logEvent({ type: 'in', product_id: it.product_id, item_id: id, location_id: loc, delta: 1, code: String(id), device, ...stamp });
			restocked(it.product_id);
		});
	}
	if (eventId == null) {
		// Nothing moved: scanning OUT a package that's already gone, or IN one that's already here.
		const count = onHand(it.product_id);
		return mode === 'out'
			? { status: 'empty', mode, title: it.name, detail: 'This package was already removed', count, prev: count, image: it.image || '', product_id: it.product_id, event_id: null }
			: { status: 'ok', mode, title: it.name, detail: 'Already in stock · ' + packageWhat(it), count, prev: count, image: it.image || '', product_id: it.product_id, event_id: null };
	}
	changed();
	return announce(scanReply(eventId));
}

function packageWhat(it) {
	return [amount(it.amount, it.unit), `packed ${ago(it.packed_at)}`].filter(Boolean).join(' · ');
}

const locationName = placeLabel;

/**
 * Everything the wall display shows about one scan, rebuilt from its event so
 * the wall can poll it (background lookup) and get it back after −/+ or "fix count".
 *
 *   status   ok | lookup | unknown | empty (OUT found nothing: counts drifted)
 *   prev → count   on-hand before and after; units = how many this scan moved
 *   meta     "Barilla · 500 g · Pantry"
 *   last_one, on_list, list_count   "That was the last one" banner
 *   pkg, packed, use_by, use_by_days, left_text, older   home-made package card
 *   qr       link that opens the product on the phone, for naming unknowns
 */
export function scanReply(eventId, { isNew = false } = {}) {
	const e = q('SELECT * FROM events WHERE id = ?').get(eventId);
	const p = e && product(e.product_id);
	if (!p) return null;
	const mode = e.type === 'out' || e.delta < 0 ? 'out' : 'in';
	const count = onHand(p.id);
	const moved = e.undone ? 0 : e.delta;
	const location = locationName(e.location_id);
	const r = {
		status: 'ok', mode, title: p.name, detail: '', count, prev: count - moved, units: Math.abs(e.delta),
		image: img(p), product_id: p.id, event_id: e.id, code: e.code ?? '',
		meta: [p.brand?.toLowerCase() === p.name.toLowerCase() ? '' : p.brand, p.size, location].filter(Boolean).join(' · '), location,
		last_one: mode === 'out' && moved !== 0 && count === 0, on_list: onList(p),
		list_count: 0, qr: '', pkg: '', packed: '', use_by: '', use_by_days: null, left_text: '', older: ''
	};
	if (r.last_one) r.list_count = shoppingList().length;

	if (lookingUp.has(p.id)) {
		return { ...r, status: 'lookup', title: 'Looking it up…', meta: '' };
	}
	if (p.needs_review) {
		r.status = 'unknown';
		r.title = 'Unknown item';
		r.detail = mode === 'in' ? 'Added to inbox — name it on your phone' : moved ? 'Removed — still needs a name' : 'Not in inventory — added to inbox';
		if (env.ORIGIN) r.qr = `${env.ORIGIN.replace(/\/$/, '')}/product/${p.id}`;
		return r;
	}
	if (mode === 'out' && e.delta === 0 && e.item_id == null) {
		return { ...r, status: 'empty', detail: 'None in stock — counts are off?' };
	}

	if (e.item_id != null) {
		const it = q('SELECT * FROM items WHERE id = ?').get(e.item_id);
		const what = packageWhat(it);
		r.detail = mode === 'out' ? what : 'Put back · ' + what;
		r.pkg = '#' + itemCode(it.id).slice(-6);
		r.meta = amount(it.amount, it.unit);
		r.packed = ago(it.packed_at);
		if (it.best_before) {
			const d = daysUntil(it.best_before);
			r.use_by_days = d;
			r.use_by = `${shortDate(it.best_before)} · ${d < 0 ? 'expired' : d === 0 ? 'today' : `${d} day${d === 1 ? '' : 's'}`}`;
		}
		const left = q(
			`SELECT COUNT(*) AS n, SUM(amount) AS a, COUNT(DISTINCT location_id) AS places, MIN(location_id) AS loc
			 FROM items WHERE product_id = ? AND status = 'in'`
		).get(p.id);
		r.left_text = [
			`left${left.places === 1 ? ' in ' + locationName(left.loc) : ''}`,
			left.a ? amount(left.a, it.unit) : ''
		].filter(Boolean).join(' · ');
		if (mode === 'out') {
			const older = q(
				`SELECT id, packed_at FROM items WHERE product_id = ? AND status = 'in' AND packed_at < ?
				 ORDER BY packed_at, id LIMIT 1`
			).get(p.id, it.packed_at);
			if (older) r.older = `#${itemCode(older.id).slice(-6)}, packed ${shortDate(older.packed_at)}`;
		}
		return r;
	}

	r.detail = mode === 'in' ? (isNew ? 'New product added' : 'Added') : 'Removed';
	return r;
}

/**
 * The wall's −/+ right after a scan: "bought six of these", "took two".
 * It changes that scan's own event, so UNDO still reverses all of it.
 */
export function bump(eventId, by) {
	const e = q('SELECT * FROM events WHERE id = ? AND undone = 0').get(eventId);
	if (!e || e.item_id != null || !e.delta || e.location_id == null || !['in', 'out'].includes(e.type)) return null;
	const sign = Math.sign(e.delta);
	const shelf = q('SELECT qty FROM stock WHERE product_id = ? AND location_id = ?').get(e.product_id, e.location_id)?.qty ?? 0;
	// Never fewer than one, and never more taken than the shelf has: the wall sends
	// several taps at once, so as much of them as fits counts.
	by = Math.max(by, 1 - Math.abs(e.delta));
	if (sign < 0 && by > 0) by = Math.min(by, shelf);
	const units = Math.abs(e.delta) + by;
	if (by !== 0) {
		tx(() => {
			addStock(e.product_id, e.location_id, sign * by);
			q('UPDATE events SET delta = ? WHERE id = ?').run(sign * units, e.id);
		});
		changed();
	}
	return scanReply(e.id);
}

/**
 * "It was there, fix count": an OUT that found nothing in stock really did
 * take one. Record the one we never knew about, and make the OUT a real one.
 */
export function fixDrift(eventId) {
	const e = q("SELECT * FROM events WHERE id = ? AND type = 'out' AND delta = 0 AND item_id IS NULL AND undone = 0").get(eventId);
	if (!e) return null;
	const loc = e.location_id ?? resolveLocation(null, product(e.product_id));
	tx(() => {
		logEvent({ type: 'adjust', product_id: e.product_id, location_id: loc, delta: 1, device: e.device });
		q('UPDATE events SET delta = -1, location_id = ? WHERE id = ?').run(loc, e.id);
	});
	changed();
	return scanReply(e.id);
}

/**
 * "Putting it away" on the nothing-in-stock screen: the scan was meant as PUT AWAY
 * (unpacking with the scanner still on TAKE OUT). The OUT moved nothing, so it's
 * marked undone and isn't a "counts are off" in History; the code is booked as one
 * put away, where it would have come from.
 */
export async function putAwayInstead(eventId) {
	const e = q("SELECT * FROM events WHERE id = ? AND type = 'out' AND delta = 0 AND item_id IS NULL AND undone = 0").get(eventId);
	if (!e?.code) return null;
	q('UPDATE events SET undone = 1 WHERE id = ?').run(e.id);
	return scan({ code: e.code, mode: 'in', device: e.device, location: e.location_id ?? undefined });
}

// ── photos, moving ──────────────────────────────────────────────────────

/** Save a photo taken on the phone (already shrunk to a JPEG there) as the product's image. */
export async function savePhoto(productId, jpeg) {
	await writeFile(join(IMG_DIR, `${productId}.jpg`), jpeg);
	// ?v= so phones don't keep showing an old photo from their cache.
	q('UPDATE products SET image = ? WHERE id = ?').run(`/img/${productId}.jpg?v=${Date.now()}`, productId);
	changed();
}

/**
 * Move a product from one place to another: its stock and packages there, and
 * its usual place too when that's where it came from. `from` null = from everywhere.
 */
export function moveProduct(productId, from, to) {
	const p = product(productId);
	if (!p || !to) return;
	tx(() => {
		const rows = q('SELECT location_id, qty FROM stock WHERE product_id = ? AND qty > 0').all(productId)
			.filter((r) => from == null || r.location_id === from);
		for (const r of rows) {
			if (r.location_id === to) continue;
			addStock(productId, r.location_id, -r.qty);
			addStock(productId, to, r.qty);
		}
		q(`UPDATE items SET location_id = ? WHERE product_id = ? AND status = 'in' ${from == null ? '' : 'AND location_id = ?'}`)
			.run(...[to, productId, ...(from == null ? [] : [from])]);
		if (from == null || p.location_id === from) q('UPDATE products SET location_id = ? WHERE id = ?').run(to, productId);
		logEvent({ type: 'move', product_id: productId, location_id: to, device: 'app' });
	});
	changed();
}

// ── home-made packages ──────────────────────────────────────────────────

/** Create `count` labelled packages at once — they're in stock straight away. */
export function pack({ productId, count, amount: amt, unit, locationId, bestBefore, note, packedAt }) {
	const ids = tx(() => {
		const ins = q(
			'INSERT INTO items (product_id, location_id, amount, unit, note, packed_at, best_before) VALUES (?, ?, ?, ?, ?, ?, ?)'
		);
		const out = [];
		for (let i = 0; i < count; i++) {
			const id = Number(ins.run(productId, locationId, amt ?? null, unit ?? null, note || null, packedAt, bestBefore || null).lastInsertRowid);
			logEvent({ type: 'pack', product_id: productId, item_id: id, location_id: locationId, delta: 1, device: 'app' });
			out.push(id);
		}
		return out;
	});
	changed();
	return labelData(ids);
}

/** Everything the phone needs to draw a label for these packages. */
export function labelData(ids) {
	if (!ids.length) return [];
	return q(
		`SELECT i.id, i.amount, i.unit, i.note, i.packed_at, i.best_before, p.name, l.name AS location
		 FROM items i JOIN products p ON p.id = i.product_id LEFT JOIN locations l ON l.id = i.location_id
		 WHERE i.id IN (${ids.map(() => '?').join(',')}) ORDER BY i.id`
	).all(...ids);
}

export function itemsFor(productId) {
	return q(
		`SELECT i.*, l.name AS location FROM items i LEFT JOIN locations l ON l.id = i.location_id
		 WHERE i.product_id = ? AND i.status = 'in' ORDER BY i.packed_at, i.id`
	).all(productId);
}

export function removeItem(id) {
	const it = q("SELECT * FROM items WHERE id = ? AND status = 'in'").get(id);
	if (!it) return null;
	const event = tx(() => {
		q("UPDATE items SET status = 'out', removed_at = datetime('now') WHERE id = ?").run(id);
		return logEvent({ type: 'out', product_id: it.product_id, item_id: id, location_id: it.location_id, delta: -1, device: 'app' });
	});
	changed();
	return event;
}

// ── undo / history ──────────────────────────────────────────────────────

export function undo(eventId) {
	const e = eventId
		? q('SELECT * FROM events WHERE id = ? AND undone = 0').get(eventId)
		: q('SELECT * FROM events WHERE undone = 0 AND delta != 0 ORDER BY id DESC LIMIT 1').get();
	if (!e) return null;
	tx(() => {
		if (e.item_id != null) {
			if (e.type === 'pack') q("UPDATE items SET status = 'void' WHERE id = ?").run(e.item_id);
			else if (e.delta < 0) q("UPDATE items SET status = 'in', removed_at = NULL WHERE id = ?").run(e.item_id);
			else if (e.delta > 0) q("UPDATE items SET status = 'out', removed_at = datetime('now') WHERE id = ?").run(e.item_id);
		} else if (e.delta && e.location_id != null) {
			addStock(e.product_id, e.location_id, -e.delta);
		}
		q('UPDATE events SET undone = 1 WHERE id = ?').run(e.id);
	});
	changed();
	const r = scanReply(e.id);
	if (!r) return { status: 'ok', mode: 'undo', title: 'Undone', detail: 'Undone', count: 0, prev: 0, image: '', product_id: e.product_id };
	// prev → count reads as the undo itself, e.g. "2 → 3" after undoing a take-out.
	return { ...r, status: 'ok', mode: 'undo', detail: 'Undone', prev: r.count + e.delta, last_one: false, event_id: null };
}

/**
 * The wall's UNDO list: this device's own scans from the last day that moved
 * stock and haven't been undone, newest first.
 */
const agoShort = (ts) => {
	const min = Math.floor((Date.now() - Date.parse(ts.replace(' ', 'T') + 'Z')) / 60000);
	return min < 1 ? 'just now' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
};

/** The wall's home screen: the last few scans from anywhere in the past day. */
export function recentAll(limit = 3) {
	return q(
		`SELECT e.delta, e.ts, e.item_id, e.code, p.name, p.needs_review FROM events e
		 JOIN products p ON p.id = e.product_id
		 WHERE e.undone = 0 AND e.delta != 0 AND e.type IN ('in', 'out')
		   AND e.ts >= datetime('now', '-1 day')
		 ORDER BY e.id DESC LIMIT ?`
	).all(limit).map((e) => ({
		title: e.needs_review ? `New item ${e.code ?? ''}`.trim() : e.name,
		units: e.delta,
		ago: agoShort(e.ts)
	}));
}

/**
 * A scan came from (or went to) another place than Pantry picked: move what it
 * moved there. Putting something away somewhere also makes that its usual place.
 */
export function moveScan(eventId, locationId) {
	const e = q('SELECT * FROM events WHERE id = ? AND undone = 0').get(eventId);
	if (!e || !['in', 'out'].includes(e.type) || e.location_id == null) return null;
	const to = places().find((l) => l.id === Number(locationId));
	if (to && to.id !== e.location_id) {
		tx(() => {
			if (e.item_id != null) q('UPDATE items SET location_id = ? WHERE id = ?').run(to.id, e.item_id);
			else if (e.delta) {
				addStock(e.product_id, e.location_id, -e.delta);
				addStock(e.product_id, to.id, e.delta);
			}
			q('UPDATE events SET location_id = ? WHERE id = ?').run(to.id, e.id);
			if (e.delta > 0) q('UPDATE products SET location_id = ? WHERE id = ?').run(to.id, e.product_id);
		});
		changed();
	}
	return scanReply(e.id);
}

export function recentScans(device, limit = 5) {
	return q(
		`SELECT e.id, e.delta, e.ts, e.item_id, e.code, p.name, p.needs_review FROM events e
		 JOIN products p ON p.id = e.product_id
		 WHERE e.device = ? AND e.undone = 0 AND e.delta != 0 AND e.type IN ('in', 'out')
		   AND e.ts >= datetime('now', '-1 day')
		 ORDER BY e.id DESC LIMIT ?`
	).all(device, limit).map((e) => {
		const min = Math.floor((Date.now() - Date.parse(e.ts.replace(' ', 'T') + 'Z')) / 60000);
		return {
			event_id: e.id,
			title: e.needs_review ? `New item ${e.code ?? ''}`.trim()
				: e.item_id != null ? `${e.name} #${itemCode(e.item_id).slice(-6)}` : e.name,
			unknown: !!e.needs_review,
			mode: e.delta > 0 ? 'in' : 'out',
			units: Math.abs(e.delta),
			ago: min < 1 ? 'just now' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`
		};
	});
}

export function history(limit = 100) {
	const where = new Map(tree().map((l) => [l.id, l]));
	return q(
		`SELECT e.*, p.name, p.image, p.needs_review FROM events e
		 LEFT JOIN products p ON p.id = e.product_id
		 ORDER BY e.ts DESC, e.id DESC LIMIT ?` // by when it happened: a scan that waited offline sits where it belongs
	).all(limit).map((e) => ({ ...e, location: where.get(e.location_id)?.path ?? '' }));
}

// ── views ───────────────────────────────────────────────────────────────

/** Every product with its per-location counts. */
export function inventory() {
	const counts = q(
		`SELECT product_id, location_id, SUM(n) AS n FROM (
			SELECT product_id, location_id, qty AS n FROM stock WHERE qty > 0
			UNION ALL SELECT product_id, location_id, 1 FROM items WHERE status = 'in'
		 ) GROUP BY product_id, location_id`
	).all();
	const products = q('SELECT * FROM products ORDER BY name COLLATE NOCASE').all();
	const byProduct = new Map(products.map((p) => [p.id, { ...p, total: 0, at: {}, amount_total: 0 }]));
	// Home-made: how old the oldest package is, and the first use-by date.
	for (const r of q("SELECT product_id, SUM(amount) AS a, MIN(packed_at) AS oldest, MIN(best_before) AS use_by FROM items WHERE status = 'in' GROUP BY product_id").all()) {
		const p = byProduct.get(r.product_id);
		if (p) Object.assign(p, { amount_total: r.a ?? 0, oldest: r.oldest, use_by: r.use_by });
	}
	for (const c of counts) {
		const p = byProduct.get(c.product_id);
		if (!p) continue;
		p.total += c.n;
		p.at[c.location_id ?? 0] = c.n;
	}
	return [...byProduct.values()];
}

/**
 * The shopping list: everything below its minimum, then the one-offs (shop_extra):
 * products put on from the wall, and things typed in on a phone. `key` is what a
 * tick is kept under (shop_ticks); `extra` is the one-off's id, for removing it.
 */
export function shoppingList() {
	const all = inventory();
	const low = all
		.filter((p) => p.min_stock > 0 && p.total < p.min_stock)
		.map((p) => ({
			key: `p${p.id}`, id: p.id, name: p.name, brand: p.brand, size: p.size, image: p.image, kind: p.kind,
			total: p.total, min: p.min_stock, need: p.min_stock - p.total, extra: null
		}));
	const listed = new Set(low.map((p) => p.id));
	const byId = new Map(all.map((p) => [p.id, p]));
	const extras = q('SELECT * FROM shop_extra ORDER BY added_at, id').all()
		.filter((x) => x.product_id == null || !listed.has(x.product_id))
		.map((x) => {
			const p = x.product_id != null ? byId.get(x.product_id) : null;
			return p
				? { key: `x${x.id}`, id: p.id, name: p.name, brand: p.brand, size: p.size, image: p.image, kind: p.kind,
					total: p.total, min: 0, need: 1, extra: x.id, who: x.who }
				: { key: `x${x.id}`, id: null, name: x.name, brand: null, size: null, image: null, kind: x.kind,
					total: null, min: 0, need: null, extra: x.id, who: x.who };
		});
	const ticked = new Set(q('SELECT key FROM shop_ticks').all().map((t) => t.key));
	return [...low, ...extras].map((i) => ({ ...i, ticked: ticked.has(i.key) }));
}

/** On the list: below its minimum, or put on as a one-off. */
function onList(p) {
	if (p.min_stock > 0 && onHand(p.id) < p.min_stock) return true;
	return !!q('SELECT 1 FROM shop_extra WHERE product_id = ?').get(p.id);
}

/** Put away again: a one-off for it is bought, so it leaves the list. */
function restocked(productId) {
	q('DELETE FROM shop_extra WHERE product_id = ?').run(productId);
}

/** Ticks for things no longer on the list go, so milk running low next week isn't already "in the trolley". */
function pruneTicks() {
	const keys = shoppingList().map((i) => i.key);
	q(`DELETE FROM shop_ticks WHERE key NOT IN (${keys.map(() => '?').join(',') || "''"})`).run(...keys);
}

/**
 * Something typed in on the Shopping page: "lemons", "bread". A product it already
 * knows ("Nutella") goes on as that product, like the wall's "last one": with its
 * photo and count, and it leaves the list when it's scanned in.
 */
export function addExtra(name) {
	name = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
	if (!name) return;
	const p = q('SELECT * FROM products WHERE needs_review = 0 AND name = ? COLLATE NOCASE ORDER BY id LIMIT 1').get(name);
	if (p) {
		if (!onList(p)) q('INSERT OR IGNORE INTO shop_extra (name, kind, product_id, who) VALUES (?, ?, ?, ?)').run(p.name, p.kind, p.id, currentWho());
		changed();
		return;
	}
	// Already on as a one-off: once is enough.
	if (q('SELECT 1 FROM shop_extra WHERE product_id IS NULL AND name = ? COLLATE NOCASE').get(name)) return;
	q('INSERT INTO shop_extra (name, kind, who) VALUES (?, ?, ?)').run(name, guessKind(name, null), currentWho());
	changed();
}

export function removeExtra(id) {
	q('DELETE FROM shop_extra WHERE id = ?').run(id);
	changed();
}

/** The wall's "That was the last one" tapped: put that product on the list, once. */
export function listScan(eventId) {
	const e = q('SELECT * FROM events WHERE id = ?').get(eventId);
	const p = e && product(e.product_id);
	if (!p) return null;
	if (!onList(p)) {
		q('INSERT OR IGNORE INTO shop_extra (name, kind, product_id, who) VALUES (?, ?, ?, ?)').run(p.name, p.kind, p.id, currentWho());
		changed();
	}
	const r = scanReply(e.id);
	return r && { ...r, list_count: shoppingList().length };
}

/** In the trolley or not, for every phone at once. */
export function tick(key, on) {
	if (!/^[px]\d+$/.test(String(key))) return;
	if (on) q('INSERT OR IGNORE INTO shop_ticks (key) VALUES (?)').run(key);
	else q('DELETE FROM shop_ticks WHERE key = ?').run(key);
	bus.emit('change');
}

/**
 * Done shopping: the ticked one-offs are bought, so they go; the ticked products
 * stay on until they're put away (scanned in), and their ticks are cleared.
 */
export function doneShopping() {
	tx(() => {
		const ticked = q("SELECT key FROM shop_ticks WHERE key LIKE 'x%'").all().map((t) => Number(t.key.slice(1)));
		for (const id of ticked) q('DELETE FROM shop_extra WHERE id = ? AND product_id IS NULL').run(id);
		q('DELETE FROM shop_ticks').run();
	});
	changed();
}

/** "Use soon" means within this many days, on the phone, the wall and in HA alike. */
export const SOON_DAYS = 14;

export function expiring(withinDays = SOON_DAYS) {
	const where = new Map(tree().map((l) => [l.id, l.path]));
	return q(
		`SELECT i.*, p.name FROM items i JOIN products p ON p.id = i.product_id
		 WHERE i.status = 'in' AND i.best_before IS NOT NULL AND i.best_before <= date('now', ?)
		 ORDER BY i.best_before`
	).all(`+${withinDays} days`).map((i) => ({ ...i, location: where.get(i.location_id) ?? '' }));
}

export function inbox() {
	return q(
		`SELECT p.*, (SELECT GROUP_CONCAT(code, ', ') FROM barcodes WHERE product_id = p.id) AS codes
		 FROM products p WHERE needs_review = 1 ORDER BY created_at DESC`
	).all();
}

/** Packages expiring soon, one entry per product and use-by date. */
function groupExpiring(items) {
	const groups = new Map();
	for (const i of items) {
		const key = `${i.name}\0${i.best_before}`;
		const g = groups.get(key) ?? { ...i, n: 0 };
		g.n++;
		groups.set(key, g);
	}
	return [...groups.values()].map((g) => ({ name: g.name, n: g.n, days: daysUntil(g.best_before) }));
}

/**
 * A scan reply with the idle screen's tiles added, when the wall asks with
 * ?summary=1: one request per scan instead of a second one for the tiles,
 * which on the wall's weak Wi-Fi is the slow part.
 */
export function withSummary(url, reply) {
	if (!reply || url.searchParams.get('summary') !== '1') return reply;
	const { expiring, ...tiles } = summary(); // the wall reads `soon`, not HA's `expiring` text
	return { ...reply, summary: tiles };
}

/**
 * THAW TONIGHT: the home-made pack that's been in a freezer longest, so the oldest
 * goulash gets eaten before it's forgotten. A freezer is any place named so.
 */
export function thawTonight() {
	const freezers = places().filter((l) => /freez|zamrz/i.test(l.name));
	if (!freezers.length) return null;
	const it = q(
		`SELECT i.*, p.name FROM items i JOIN products p ON p.id = i.product_id
		 WHERE i.status = 'in' AND i.location_id IN (${freezers.map(() => '?').join(',')})
		 ORDER BY i.packed_at, i.id LIMIT 1`
	).get(...freezers.map((l) => l.id));
	if (!it) return null;
	return {
		item_id: it.id,
		name: it.name,
		amount: amount(it.amount, it.unit),
		age: age(it.packed_at),
		place: freezers.find((l) => l.id === it.location_id)?.path ?? ''
	};
}

/** Compact status for the wall display's idle screen and HA REST sensors. */
export function summary() {
	const low = shoppingList();
	const soon = expiring();
	const groups = groupExpiring(soon);
	return {
		low_count: low.length,
		low: low.map((p) => p.name).slice(0, 8),
		expiring_count: soon.length,
		expiring: groups
			.slice(0, 5)
			.map((g) => `${g.name}${g.n > 1 ? ` ×${g.n}` : ''} (${g.days < 0 ? 'expired' : g.days === 0 ? 'today' : g.days + 'd'})`),
		// The same, structured, for the wall's USE SOON tile.
		soon: groups.slice(0, 5),
		inbox_count: q('SELECT COUNT(*) AS n FROM products WHERE needs_review = 1').get().n,
		// The wall's home screen: the last three scans.
		recent: recentAll(3),
		// A stocktake the wall has joined: it shows the count instead of the home screen.
		count: wallCount(),
		// THAW TONIGHT: the oldest home-made pack in a freezer, or null.
		thaw: thawTonight()
	};
}
