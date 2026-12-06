import { env } from '$env/dynamic/private';
import { backup, getMeta, setMeta } from './db.js';
import { expiring, thawTonight } from './inventory.js';
import { haConnected, fireEvent, notify, notifyTargets } from './ha.js';
import { daysUntil } from '../format.js';

/*
 * Once a day, by the server's clock (TZ, Europe/Ljubljana in compose):
 *  - after 03:00, a backup (db.js keeps the last 14);
 *  - at HA_REMIND_AT (18:00 unless set), the use-soon reminder to Home Assistant:
 *    the event pantry_use_soon for automations, and a notification to HA_NOTIFY.
 * Each is remembered in meta by date, so a restart never sends it twice.
 */
const REMIND_WITHIN = 3; // days: "use before Sunday", not the wall's two weeks

const today = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const remindAt = () => {
	const h = Number(env.HA_REMIND_AT ?? 18);
	return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 18;
};

function nightlyBackup() {
	if (new Date().getHours() < 3 || getMeta('backup_nightly') === today()) return;
	try {
		const file = backup('nightly');
		console.log(`[pantry] nightly backup: ${file}`);
	} catch (e) {
		console.warn('[pantry] nightly backup failed:', e.message);
	}
	setMeta('backup_nightly', today());
}

/** "Goulash ×2 today, Chicken soup in 2 days", soonest first. */
export function useSoonText(items) {
	const groups = new Map();
	for (const i of items) {
		const key = `${i.name}\0${i.best_before}`;
		groups.set(key, { name: i.name, days: daysUntil(i.best_before), n: (groups.get(key)?.n ?? 0) + 1 });
	}
	return [...groups.values()]
		.map((g) => `${g.name}${g.n > 1 ? ` ×${g.n}` : ''} ${g.days < 0 ? 'past its date' : g.days === 0 ? 'today' : g.days === 1 ? 'tomorrow' : `in ${g.days} days`}`)
		.join(', ');
}

/** Today's reminder: what needs eating soon, and what to take out of the freezer. Null when there's nothing to say. */
export function reminder() {
	const soon = expiring(REMIND_WITHIN);
	const thaw = thawTonight();
	const lines = [];
	if (soon.length) lines.push(`Use soon: ${useSoonText(soon)}.`);
	if (thaw) lines.push(`Thaw tonight: ${thaw.name}${thaw.amount ? ` (${thaw.amount})` : ''}, in the freezer ${thaw.age}.`);
	if (!soon.length) return null; // a thaw tip alone isn't worth a buzz every evening
	return { title: soon.length === 1 ? '1 thing to use soon' : `${soon.length} things to use soon`, message: lines.join('\n'), soon, thaw };
}

async function dailyReminder() {
	if (!haConnected() || new Date().getHours() < remindAt() || getMeta('ha_reminded') === today()) return;
	setMeta('ha_reminded', today());
	const r = reminder();
	if (!r) return;
	fireEvent('pantry_use_soon', {
		message: r.message,
		items: r.soon.map((i) => ({ name: i.name, best_before: i.best_before, place: i.location })),
		thaw: r.thaw
	});
	if (notifyTargets().length) await notify(r.title, r.message);
}

/** Started once from hooks.server.js; checks every 10 minutes. */
export function startDaily() {
	if (globalThis.__pantryDaily) return;
	const run = () => {
		nightlyBackup();
		dailyReminder().catch((e) => console.warn('[pantry] reminder:', e.message));
	};
	globalThis.__pantryDaily = setInterval(run, 10 * 60000);
	globalThis.__pantryDaily.unref?.();
	setTimeout(run, 60000).unref?.();
}
