import { guessKind, guessHomemade, RULES_VERSION } from '../kinds.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, rmSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { env } from '$env/dynamic/private';
import { building } from '$app/environment';

export const DATA_DIR = env.DATA_DIR || 'data';
export const IMG_DIR = join(DATA_DIR, 'img');
mkdirSync(IMG_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'pantry.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

/*
 * Backups: data/backups/pantry-<date>-<time>-<kind>.db, a consistent copy even while
 * the app writes (VACUUM INTO, so copying pantry.db by hand with its -wal file isn't
 * needed). One each time the server starts, before the changes below can touch
 * anything (the last 5 are kept), and one a night (the last 14, see hooks.server.js).
 * Restore: stop Pantry, copy one over data/pantry.db, delete pantry.db-wal and -shm.
 */
export const BACKUP_DIR = join(DATA_DIR, 'backups');
const KEEP = { start: 5, nightly: 14 };

export function backup(kind = 'start') {
	mkdirSync(BACKUP_DIR, { recursive: true });
	// Local time (TZ), like the "after 03:00" of the nightly one: pantry-2026-12-06-031000-nightly.db
	const d = new Date();
	const two = (n) => String(n).padStart(2, '0');
	const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
	const file = join(BACKUP_DIR, `pantry-${stamp}-${kind}.db`);
	rmSync(file, { force: true }); // VACUUM INTO won't overwrite
	db.prepare('VACUUM INTO ?').run(file);
	const mine = readdirSync(BACKUP_DIR).filter((f) => f.startsWith('pantry-') && f.endsWith(`-${kind}.db`)).sort();
	for (const old of mine.slice(0, Math.max(0, mine.length - (KEEP[kind] ?? 5)))) rmSync(join(BACKUP_DIR, old), { force: true });
	return file;
}

// Only a database with something in it (not a brand-new install), and not while `npm run build` loads this.
if (!building && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'products'").get()) {
	try {
		backup('start');
	} catch (e) {
		console.warn('[pantry] backup before start failed:', e.message);
	}
}

/*
 * Two ways a product can be in stock:
 *  - store-bought: counted in `stock` (product × location → qty), identified by
 *    its EAN in `barcodes`. Packs of the same product are interchangeable.
 *  - home-made: every package is a row in `items` with its own printed QR
 *    label, because each one has its own weight and packed date.
 * A product's on-hand count is stock.qty + active items.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS locations (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE,
	sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS products (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	brand TEXT,
	image TEXT,
	category TEXT,
	location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
	min_stock INTEGER NOT NULL DEFAULT 0,
	shelf_days INTEGER,
	unit TEXT NOT NULL DEFAULT 'g',
	homemade INTEGER NOT NULL DEFAULT 0,
	needs_review INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS barcodes (
	code TEXT PRIMARY KEY,
	product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS stock (
	product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
	location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
	qty INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (product_id, location_id)
);
CREATE TABLE IF NOT EXISTS items (
	id INTEGER PRIMARY KEY,
	product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
	location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
	amount REAL,
	unit TEXT,
	note TEXT,
	packed_at TEXT NOT NULL,
	best_before TEXT,
	status TEXT NOT NULL DEFAULT 'in',
	removed_at TEXT
);
CREATE TABLE IF NOT EXISTS events (
	id INTEGER PRIMARY KEY,
	ts TEXT NOT NULL DEFAULT (datetime('now')),
	type TEXT NOT NULL,
	product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
	item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
	location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
	delta INTEGER NOT NULL DEFAULT 0,
	code TEXT,
	device TEXT,
	undone INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE INDEX IF NOT EXISTS items_active ON items(product_id) WHERE status = 'in';
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
`);

// Added after v1: pack size from Open Food Facts ("500 g"), shown on the wall display.
if (!db.prepare("SELECT 1 FROM pragma_table_info('products') WHERE name = 'size'").get()) {
	db.exec('ALTER TABLE products ADD COLUMN size TEXT');
}

// Categories from Open Food Facts used to keep their language tag ("fr:Nutella").
db.exec("UPDATE products SET category = substr(category, 4) WHERE category GLOB '[a-z][a-z]:*'");

if (!db.prepare('SELECT 1 FROM locations LIMIT 1').get()) {
	const add = db.prepare('INSERT INTO locations (name, sort) VALUES (?, ?)');
	['Pantry', 'Fridge', 'Freezer'].forEach((n, i) => add.run(n, i));
}

const hasColumn = (table, col) => !!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(col);

/*
 * Storage tree: locations become space (Pantry, Kitchen) › place (Shelves, Freezer).
 * Place names repeat across spaces ("Freezer" in Pantry and in Kitchen), so the
 * old UNIQUE(name) has to go, and SQLite can only drop that by rebuilding the table.
 */
if (!hasColumn('locations', 'parent_id')) {
	db.exec('PRAGMA foreign_keys = OFF');
	db.exec(`
		BEGIN;
		CREATE TABLE locations_new (
			id INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			sort INTEGER NOT NULL DEFAULT 0,
			parent_id INTEGER REFERENCES locations(id) ON DELETE CASCADE,
			kind TEXT NOT NULL DEFAULT 'place',   -- space | place
			is_home INTEGER NOT NULL DEFAULT 0     -- the one space the app and the wall scanner start in
		);
		INSERT INTO locations_new (id, name, sort) SELECT id, name, sort FROM locations;
		DROP TABLE locations;
		ALTER TABLE locations_new RENAME TO locations;
		COMMIT;
	`);
	db.exec('PRAGMA foreign_keys = ON');
}

// First run with the tree: Pantry (home: Shelves, Freezer), Kitchen (Fridge,
// Freezer). The old flat Pantry / Fridge / Freezer move in.
if (!db.prepare("SELECT 1 FROM locations WHERE kind = 'space'").get()) {
	tx(() => {
		const space = (name, sort, home = 0) =>
			Number(db.prepare("INSERT INTO locations (name, sort, kind, is_home) VALUES (?, ?, 'space', ?)").run(name, sort, home).lastInsertRowid);
		const pantry = space('Pantry', 0, 1);
		const kitchen = space('Kitchen', 1);
		const old = (name) => db.prepare("SELECT id FROM locations WHERE kind = 'place' AND parent_id IS NULL AND name = ? COLLATE NOCASE").get(name)?.id;
		const place = (parent, name, sort, id = null) =>
			id
				? db.prepare('UPDATE locations SET parent_id = ?, name = ?, sort = ? WHERE id = ?').run(parent, name, sort, id)
				: db.prepare('INSERT INTO locations (parent_id, name, sort) VALUES (?, ?, ?)').run(parent, name, sort);
		place(pantry, 'Shelves', 0, old('Pantry'));
		place(pantry, 'Freezer', 1, old('Freezer'));
		place(kitchen, 'Fridge', 0, old('Fridge'));
		place(kitchen, 'Freezer', 1);
		// Anything else you'd added sits in the Pantry until you move it.
		db.prepare("UPDATE locations SET parent_id = ? WHERE kind = 'place' AND parent_id IS NULL").run(pantry);
	});
}

/*
 * The Garage is gone, and with it everything only it used: boxes, lending,
 * located things ("where's the drill?") and spare parts' "fits". Databases
 * from before lose it here, once:
 *  - the Garage space, its places, and the products kept only there;
 *  - boxes elsewhere hand what's in them to the place they sat in;
 *  - the loans table and the garage-only columns.
 */
if (hasColumn('locations', 'list')) {
	const all = db.prepare('SELECT id, parent_id, kind, list FROM locations').all();
	const kids = (id) => all.filter((l) => l.parent_id === id).map((l) => l.id);
	const within = (id) => {
		const out = [id];
		for (let i = 0; i < out.length; i++) out.push(...kids(out[i]));
		return out;
	};
	const garage = all.filter((l) => l.kind === 'space' && l.list === 'garage').flatMap((l) => within(l.id));
	const images = [];
	tx(() => {
		if (garage.length) {
			const g = garage.join(',');
			// Kept only in the Garage: nothing in stock anywhere else.
			const doomed = db.prepare(
				`SELECT id, image FROM products p
				 WHERE (location_id IN (${g})
				        OR EXISTS (SELECT 1 FROM stock WHERE product_id = p.id AND location_id IN (${g}))
				        OR EXISTS (SELECT 1 FROM items WHERE product_id = p.id AND location_id IN (${g})))
				   AND NOT EXISTS (SELECT 1 FROM stock WHERE product_id = p.id AND qty > 0 AND location_id NOT IN (${g}))
				   AND NOT EXISTS (SELECT 1 FROM items WHERE product_id = p.id AND status = 'in' AND (location_id IS NULL OR location_id NOT IN (${g})))`
			).all();
			for (const p of doomed) {
				if (p.image) images.push(p.image);
				db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
			}
			// Kept, but usually in the Garage: its usual place is now where most of it is.
			db.prepare(
				`UPDATE products SET location_id = (SELECT location_id FROM stock WHERE product_id = products.id AND qty > 0
				                                    AND location_id NOT IN (${g}) ORDER BY qty DESC LIMIT 1)
				 WHERE location_id IN (${g})`
			).run();
			db.prepare(`DELETE FROM locations WHERE id IN (${g})`).run();
		}
		// Boxes outside the Garage: their contents go to the place the box was in.
		const placeOf = (id) => {
			let n = all.find((l) => l.id === id);
			while (n && n.kind === 'box') n = all.find((l) => l.id === n.parent_id);
			return n?.id ?? null;
		};
		for (const b of all.filter((l) => l.kind === 'box' && !garage.includes(l.id))) {
			const to = placeOf(b.parent_id);
			if (to == null) continue;
			for (const s of db.prepare('SELECT product_id, qty FROM stock WHERE location_id = ?').all(b.id)) {
				db.prepare(
					`INSERT INTO stock (product_id, location_id, qty) VALUES (?, ?, ?)
					 ON CONFLICT(product_id, location_id) DO UPDATE SET qty = qty + excluded.qty`
				).run(s.product_id, to, s.qty);
			}
			db.prepare('DELETE FROM stock WHERE location_id = ?').run(b.id);
			for (const t of ['items', 'events']) db.prepare(`UPDATE ${t} SET location_id = ? WHERE location_id = ?`).run(to, b.id);
			db.prepare('UPDATE products SET location_id = ? WHERE location_id = ?').run(to, b.id);
		}
		db.exec("DELETE FROM locations WHERE kind = 'box'");
		// Taking out and putting back located things, and moving boxes, meant nothing outside the Garage.
		db.exec("DELETE FROM events WHERE type IN ('took', 'back') OR code LIKE 'box:%'");
		db.exec("DELETE FROM meta WHERE key = 'ha_synced_garage'");
	});
	db.exec(`
		DROP TABLE IF EXISTS loans;
		ALTER TABLE locations DROP COLUMN list;
		ALTER TABLE locations DROP COLUMN code;
	`);
	for (const col of ['counted', 'fits', 'taken_at']) {
		if (hasColumn('products', col)) db.exec(`ALTER TABLE products DROP COLUMN ${col}`);
	}
	// Photos of the products that went (a downloaded or a phone photo: /img/12.jpg?v=…).
	for (const img of images) rmSync(join(IMG_DIR, basename(img.split('?')[0])), { force: true });
	console.log(`[pantry] removed the Garage, boxes and lending`);
}

// Barcodes nobody knew can be shared with Open Food Facts (src/lib/server/share.js):
// 'missing' (neither database knew it), 'shared' or 'failed'; where to, when, and why not.
if (!hasColumn('products', 'off_share')) {
	db.exec(`
		ALTER TABLE products ADD COLUMN off_share TEXT;
		ALTER TABLE products ADD COLUMN off_site TEXT;
		ALTER TABLE products ADD COLUMN off_shared_at TEXT;
		ALTER TABLE products ADD COLUMN off_error TEXT;
	`);
	db.exec("UPDATE products SET off_share = 'missing' WHERE needs_review = 1");
}

// What kind of thing a product is (src/lib/kinds.js), and who said so: 'off' (Open
// Food Facts' categories), 'name' (guessed from its name), 'you' (picked in the app),
// or 'guess' (guessed here; Open Food Facts is asked later, see kinds.js on the server).
if (!hasColumn('products', 'kind')) {
	db.exec('ALTER TABLE products ADD COLUMN kind TEXT; ALTER TABLE products ADD COLUMN kind_by TEXT;');
	const set = db.prepare("UPDATE products SET kind = ?, kind_by = 'guess' WHERE id = ?");
	for (const p of db.prepare('SELECT id, name, category, homemade, needs_review FROM products').all()) {
		if (p.needs_review) continue;
		set.run(p.homemade ? guessHomemade(p.name) : guessKind(p.name, p.category), p.id);
	}
	db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('kinds_rules', ?)").run(String(RULES_VERSION));
}

// A scan's own id, made on the wall scanner (prefixed with its token's id here), so
// one sent again after a lost reply is booked once; and who did it, by name: the
// signed-in person, or the device token's name (src/lib/server/who.js).
if (!hasColumn('events', 'scan_id')) {
	db.exec(`
		ALTER TABLE events ADD COLUMN scan_id TEXT;
		CREATE UNIQUE INDEX IF NOT EXISTS events_scan_id ON events(scan_id) WHERE scan_id IS NOT NULL;
	`);
}
if (!hasColumn('events', 'who')) db.exec('ALTER TABLE events ADD COLUMN who TEXT');

/*
 * The shopping list is everything below its minimum, plus:
 *  - shop_extra: one-offs. Typed on a phone ("lemons", no product), or a product
 *    put on from the wall's "That was the last one" (it goes once it's put away).
 *  - shop_ticks: what's in the trolley, shared by every phone: 'p12' (product 12),
 *    'x3' (extra 3). A product's tick goes once it's off the list.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS shop_extra (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	kind TEXT,
	product_id INTEGER UNIQUE REFERENCES products(id) ON DELETE CASCADE,
	who TEXT,
	added_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS shop_ticks (
	key TEXT PRIMARY KEY,
	at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

/** Run fn inside a transaction; node:sqlite has no helper for this. */
export function tx(fn) {
	db.exec('BEGIN');
	try {
		const out = fn();
		db.exec('COMMIT');
		return out;
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}

export function getMeta(key) {
	return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value;
}
export function setMeta(key, value) {
	db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
