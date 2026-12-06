import { env } from '$env/dynamic/private';
import { getMeta, setMeta } from './db.js';

/**
 * Mirror the shopping list into a Home Assistant to-do list, HA_TODO_ENTITY.
 *
 * Only items this app added are ever removed, tracked in meta, so things you
 * put on a list by hand in HA are left alone. Ticking an item off in HA is
 * fine too — remove_item on a missing item just errors and is ignored.
 */
const META = 'ha_synced';

/** Sync is set up (what the shopping page and settings report). */
export function haEnabled() {
	return Boolean(env.HA_URL && env.HA_TOKEN && env.HA_TODO_ENTITY);
}

async function service(domain, name, body) {
	const res = await fetch(`${env.HA_URL.replace(/\/$/, '')}/api/services/${domain}/${name}`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${env.HA_TOKEN}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(5000)
	});
	if (!res.ok) throw new Error(`HA ${domain}.${name} ${res.status}`);
}

let timer;
/** getNames() → the names on the shopping list now */
export function scheduleHaSync(getNames) {
	if (!haEnabled()) return;
	clearTimeout(timer);
	timer = setTimeout(() => {
		sync(getNames(), env.HA_TODO_ENTITY, META).catch((e) => console.warn('[pantry] HA sync:', e.message));
	}, 3000);
}

async function sync(names, entity_id, metaKey) {
	// Saved even on failure, so a half-finished sync doesn't re-add duplicates.
	const synced = new Set(JSON.parse(getMeta(metaKey) || '[]'));
	try {
		for (const n of names) {
			if (synced.has(n)) continue;
			await service('todo', 'add_item', { entity_id, item: n });
			synced.add(n);
		}
		for (const n of [...synced]) {
			if (names.includes(n)) continue;
			await service('todo', 'remove_item', { entity_id, item: n }).catch(() => {});
			synced.delete(n);
		}
	} finally {
		setMeta(metaKey, JSON.stringify([...synced]));
	}
}

// ── events and reminders ────────────────────────────────────────────────
// Need only HA_URL and HA_TOKEN (the shopping list sync above needs its entity too).

/** HA is reachable at all: events and the daily reminder can go out. */
export function haConnected() {
	return Boolean(env.HA_URL && env.HA_TOKEN);
}

/**
 * Fire a Home Assistant event, for automations: pantry_last_one when the last of
 * something is taken, pantry_use_soon once a day when packages need eating.
 * Fire and forget: a down HA never holds up a scan.
 */
export function fireEvent(type, data = {}) {
	if (!haConnected()) return;
	fetch(`${env.HA_URL.replace(/\/$/, '')}/api/events/${type}`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${env.HA_TOKEN}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(data),
		signal: AbortSignal.timeout(5000)
	})
		.then((res) => res.ok || console.warn(`[pantry] HA event ${type}: ${res.status}`))
		.catch((e) => console.warn(`[pantry] HA event ${type}:`, e.message));
}

/** Where the daily reminder goes: HA_NOTIFY, one or more notify services ("notify.mobile_app_pixel"). */
export function notifyTargets() {
	return String(env.HA_NOTIFY ?? '')
		.split(',')
		.map((s) => s.trim().replace(/^notify\./, ''))
		.filter(Boolean);
}

export async function notify(title, message) {
	if (!haConnected()) return;
	for (const target of notifyTargets()) {
		await service('notify', target, { title, message }).catch((e) => console.warn('[pantry] HA notify:', e.message));
	}
}
