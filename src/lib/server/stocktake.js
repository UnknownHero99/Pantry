import { db, tx } from './db.js';
import {
	places, product, productByBarcode, createProduct, lookupLater, addStock, logEvent, changed
} from './inventory.js';
import { parseItemCode, itemCode } from '../format.js';

/*
 * Stocktake (inventura): count what's really on one place. A count is a session
 * of its own; scanning into it changes nothing. At the end the differences are
 * shown, each with a choice, and only the ones confirmed are written, as
 * "count" events that History can undo one by one.
 *
 * Store-bought things are counted per product (count_lines); home-made packages
 * one by one by their label (count_items). One count is open at a time, and the
 * wall scanner can join it (`wall`): its scans then count instead of moving stock.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS counts (
	id INTEGER PRIMARY KEY,
	location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
	started_at TEXT NOT NULL DEFAULT (datetime('now')),
	wall INTEGER NOT NULL DEFAULT 1,
	status TEXT NOT NULL DEFAULT 'open',   -- open | applied | cancelled
	finished_at TEXT
);
CREATE TABLE IF NOT EXISTS count_lines (
	count_id INTEGER NOT NULL REFERENCES counts(id) ON DELETE CASCADE,
	product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
	qty INTEGER NOT NULL DEFAULT 0,
	none INTEGER NOT NULL DEFAULT 0,       -- "None here": checked, nothing there
	touched_at TEXT NOT NULL DEFAULT (datetime('now')),
	PRIMARY KEY (count_id, product_id)
);
CREATE TABLE IF NOT EXISTS count_items (
	count_id INTEGER NOT NULL REFERENCES counts(id) ON DELETE CASCADE,
	item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
	touched_at TEXT NOT NULL DEFAULT (datetime('now')),
	PRIMARY KEY (count_id, item_id)
);
`);

const q = (sql) => db.prepare(sql);
const pkgName = (name, id) => `${name} #${itemCode(id).slice(-6)}`;

export function openCount() {
	return q("SELECT * FROM counts WHERE status = 'open' ORDER BY id DESC LIMIT 1").get() ?? null;
}
export function getCount(id) {
	return q('SELECT * FROM counts WHERE id = ?').get(id) ?? null;
}

/** The places to count, with what's expected there and when each was last counted. */
export function countPlaces() {
	return places().map((p) => ({
		id: p.id,
		path: p.path,
		expected:
			q('SELECT COALESCE(SUM(qty), 0) AS n FROM stock WHERE location_id = ? AND qty > 0').get(p.id).n +
			q("SELECT COUNT(*) AS n FROM items WHERE location_id = ? AND status = 'in'").get(p.id).n,
		last: q("SELECT MAX(finished_at) AS t FROM counts WHERE location_id = ? AND status = 'applied'").get(p.id).t
	}));
}

export function startCount(locationId, wall = true) {
	if (!places().some((p) => p.id === Number(locationId))) throw new Error('Pick a place to count');
	const open = openCount();
	if (open) return open.id;
	const id = Number(q('INSERT INTO counts (location_id, wall) VALUES (?, ?)').run(Number(locationId), wall ? 1 : 0).lastInsertRowid);
	changed();
	return id;
}

export function cancelCount(id) {
	q("UPDATE counts SET status = 'cancelled', finished_at = datetime('now') WHERE id = ? AND status = 'open'").run(id);
	changed();
}

export function setWall(id, on) {
	q("UPDATE counts SET wall = ? WHERE id = ? AND status = 'open'").run(on ? 1 : 0, id);
	changed();
}

/**
 * Everything on the count's place and in the count, one row per product
 * (store-bought) or package (home-made):
 *   { key, product_id, item_id?, name, expected, counted, checked, none, elsewhere }
 */
export function countRows(id) {
	const c = getCount(id);
	if (!c) return [];
	const rows = new Map();
	for (const s of q(
		`SELECT s.product_id, s.qty, p.name FROM stock s JOIN products p ON p.id = s.product_id
		 WHERE s.location_id = ? AND s.qty > 0`
	).all(c.location_id)) {
		rows.set(`p${s.product_id}`, { key: `p${s.product_id}`, product_id: s.product_id, name: s.name, expected: s.qty, counted: 0, checked: false, none: false });
	}
	for (const l of q(
		'SELECT l.*, p.name, p.needs_review FROM count_lines l JOIN products p ON p.id = l.product_id WHERE l.count_id = ?'
	).all(id)) {
		const r = rows.get(`p${l.product_id}`) ?? { key: `p${l.product_id}`, product_id: l.product_id, name: l.name, expected: 0 };
		Object.assign(r, { counted: l.qty, checked: true, none: !!l.none, touched: l.touched_at, isNew: !!l.needs_review });
		rows.set(r.key, r);
	}
	// Home-made packages: each one expected here, and each one scanned.
	for (const it of q(
		`SELECT i.id, i.product_id, p.name FROM items i JOIN products p ON p.id = i.product_id
		 WHERE i.location_id = ? AND i.status = 'in'`
	).all(c.location_id)) {
		rows.set(`i${it.id}`, { key: `i${it.id}`, product_id: it.product_id, item_id: it.id, name: pkgName(it.name, it.id), expected: 1, counted: 0, checked: false });
	}
	for (const it of q(
		`SELECT ci.item_id, ci.touched_at, i.product_id, i.location_id, i.status, p.name FROM count_items ci
		 JOIN items i ON i.id = ci.item_id JOIN products p ON p.id = i.product_id WHERE ci.count_id = ?`
	).all(id)) {
		const r = rows.get(`i${it.item_id}`) ?? { key: `i${it.item_id}`, product_id: it.product_id, item_id: it.item_id, name: pkgName(it.name, it.item_id), expected: 0 };
		Object.assign(r, { counted: 1, checked: true, touched: it.touched_at });
		rows.set(r.key, r);
	}
	// Found more here than expected: is it listed somewhere else? ("Move them here")
	for (const r of rows.values()) {
		r.elsewhere = r.item_id == null
			? q('SELECT COALESCE(SUM(qty), 0) AS n FROM stock WHERE product_id = ? AND location_id != ? AND qty > 0').get(r.product_id, c.location_id).n
			: 0;
	}
	return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Progress and the next things to check: what the phone and the wall show. */
export function countBrief(id) {
	const c = getCount(id);
	if (!c) return null;
	const rows = countRows(id);
	const expected = rows.filter((r) => r.expected > 0);
	const todo = expected.filter((r) => !r.checked);
	return {
		id: c.id,
		place: places().find((p) => p.id === c.location_id)?.path ?? '',
		wall: !!c.wall,
		total: expected.length,
		checked: expected.length - todo.length,
		todo: todo.slice(0, 4).map((r) => ({ name: r.name, expected: r.expected })),
		more: Math.max(0, todo.length - 4)
	};
}

/** For the wall's summary: the open count it has joined, or null. */
export function wallCount() {
	const c = openCount();
	return c?.wall ? countBrief(c.id) : null;
}

/** A reply shaped like a scan's, for the phone's card and the wall's counting card. */
function countReply(id, productId, itemId, extra = {}) {
	const brief = countBrief(id);
	const row = countRows(id).find((r) => (itemId != null ? r.item_id === itemId : r.item_id == null && r.product_id === productId));
	const p = product(productId);
	return {
		status: 'count', mode: 'count', count_id: id, product_id: productId, item_id: itemId ?? null,
		title: row?.name ?? p?.name ?? '', meta: p?.size ?? '', image: p?.image ?? '',
		counted: row?.counted ?? 0, expected: row?.expected ?? 0, is_new: !!p?.needs_review,
		place: brief.place, checked: brief.checked, total: brief.total, todo: brief.todo, more: brief.more,
		event_id: 0, ...extra
	};
}

/** One scan into the count: a barcode adds one of that product, a label checks that package. */
export function countScan(id, code) {
	const c = getCount(id);
	if (!c || c.status !== 'open') return { status: 'error', title: 'No count running', detail: '', count: 0, image: '' };
	code = String(code || '').trim();
	const itemId = parseItemCode(code);
	if (itemId != null) {
		const it = q('SELECT * FROM items WHERE id = ?').get(itemId);
		if (!it) return { status: 'error', title: 'Unknown label', detail: `No package #${itemId}`, count: 0, image: '' };
		q('INSERT OR IGNORE INTO count_items (count_id, item_id) VALUES (?, ?)').run(id, itemId);
		changed();
		return countReply(id, it.product_id, itemId);
	}
	let p = productByBarcode(code);
	if (!p) {
		// New here: a placeholder for the inbox, looked up in the background.
		p = tx(() => {
			const created = createProduct({ name: `Unknown ${code}`, location_id: c.location_id, needs_review: true });
			q('INSERT INTO barcodes (code, product_id) VALUES (?, ?)').run(code, created.id);
			return created;
		});
		lookupLater(p.id, code);
	}
	q(
		`INSERT INTO count_lines (count_id, product_id, qty) VALUES (?, ?, 1)
		 ON CONFLICT(count_id, product_id) DO UPDATE SET qty = qty + 1, none = 0, touched_at = datetime('now')`
	).run(id, p.id);
	changed();
	return countReply(id, p.id, null);
}

/** −/+ on a counted product, or "None here" (none: true). */
export function countSet(id, productId, { by = 0, none = false } = {}) {
	const c = getCount(id);
	if (!c || c.status !== 'open' || !product(productId)) return null;
	if (none) {
		q(
			`INSERT INTO count_lines (count_id, product_id, qty, none) VALUES (?, ?, 0, 1)
			 ON CONFLICT(count_id, product_id) DO UPDATE SET qty = 0, none = 1, touched_at = datetime('now')`
		).run(id, productId);
	} else {
		q(
			`INSERT INTO count_lines (count_id, product_id, qty) VALUES (?, ?, MAX(?, 0))
			 ON CONFLICT(count_id, product_id) DO UPDATE SET qty = MAX(qty + ?, 0), none = 0, touched_at = datetime('now')`
		).run(id, productId, by, by);
	}
	changed();
	return countReply(id, productId, null);
}

/** A package scanned by mistake: not counted after all. */
export function uncountItem(id, itemId) {
	q('DELETE FROM count_items WHERE count_id = ? AND item_id = ?').run(id, itemId);
	changed();
}

/**
 * What's off, each with its choices (the first is preselected):
 *   qty      counted ≠ expected           set | keep
 *   found    more here, listed elsewhere  move | add
 *   missing  expected, none here          gone | skip (skip first if it was never checked)
 *   new      a barcode Pantry didn't know: added here, name it from the inbox
 *   pkg_missing / pkg_found               a package not scanned / scanned here but listed elsewhere
 */
export function countDiff(id) {
	const rows = countRows(id);
	const diffs = [];
	let matched = 0;
	for (const r of rows) {
		if (r.item_id != null) {
			if (r.expected && r.counted) matched++;
			// Not scanned: maybe eaten, maybe just not reached. Eaten only when you say so.
			else if (r.expected) diffs.push({ ...r, kind: 'pkg_missing', choices: ['skip', 'eaten'] });
			else diffs.push({ ...r, kind: 'pkg_found', choices: ['here'] });
			continue;
		}
		if (r.counted === r.expected) {
			if (r.expected) matched++;
			continue;
		}
		if (r.isNew) diffs.push({ ...r, kind: 'new', choices: ['add'] });
		// "None here" says it's gone; never checked only says the count didn't get to it.
		else if (r.counted === 0) diffs.push({ ...r, kind: 'missing', choices: r.none ? ['gone', 'skip'] : ['skip', 'gone'] });
		else if (r.counted > r.expected && r.elsewhere > 0) diffs.push({ ...r, kind: 'found', choices: ['move', 'add'] });
		else diffs.push({ ...r, kind: 'qty', choices: ['set', 'keep'] });
	}
	return { diffs, matched };
}

/**
 * Write the chosen fixes. `choices` maps a row's key to its choice; a row left
 * out takes its first one. Returns how many counts changed.
 */
export function applyCount(id, choices = {}) {
	const c = getCount(id);
	if (!c || c.status !== 'open') return 0;
	const { diffs } = countDiff(id);
	const here = c.location_id;
	let n = 0;
	tx(() => {
		for (const d of diffs) {
			const choice = d.choices.includes(choices[d.key]) ? choices[d.key] : d.choices[0];
			if (choice === 'keep' || choice === 'skip') continue;
			if (d.item_id != null) {
				if (choice === 'eaten') {
					q("UPDATE items SET status = 'out', removed_at = datetime('now') WHERE id = ?").run(d.item_id);
					logEvent({ type: 'count', product_id: d.product_id, item_id: d.item_id, location_id: here, delta: -1, device: 'count' });
				} else if (choice === 'here') {
					const it = q('SELECT * FROM items WHERE id = ?').get(d.item_id);
					q("UPDATE items SET status = 'in', removed_at = NULL, location_id = ? WHERE id = ?").run(here, d.item_id);
					if (it.status !== 'in') logEvent({ type: 'count', product_id: d.product_id, item_id: d.item_id, location_id: here, delta: 1, device: 'count' });
				}
				n++;
				continue;
			}
			let delta = d.counted - d.expected;
			if (choice === 'move') {
				// Take them off the other places, fullest first, up to what was found extra.
				let left = delta;
				for (const s of q('SELECT location_id, qty FROM stock WHERE product_id = ? AND location_id != ? AND qty > 0 ORDER BY qty DESC').all(d.product_id, here)) {
					const k = Math.min(left, s.qty);
					if (k <= 0) break;
					addStock(d.product_id, s.location_id, -k);
					logEvent({ type: 'count', product_id: d.product_id, location_id: s.location_id, delta: -k, device: 'count' });
					left -= k;
				}
			}
			if (delta) {
				addStock(d.product_id, here, delta);
				logEvent({ type: 'count', product_id: d.product_id, location_id: here, delta, device: 'count' });
			}
			n++;
		}
		q("UPDATE counts SET status = 'applied', finished_at = datetime('now') WHERE id = ?").run(id);
	});
	changed();
	return n;
}

