/** Shared between server responses (wall display) and the PWA. */

export const LABEL_PREFIX = 'PNTRY:I:';

export function itemCode(id) {
	return LABEL_PREFIX + String(id).padStart(6, '0');
}

/**
 * What a label's QR holds now: a link any phone's camera opens,
 * HTTPS://PANTRY.EXAMPLE.COM/I/17. Upper case keeps the QR in alphanumeric
 * mode, small enough for a 12 mm label; the server routes /I/ either way.
 */
export function itemLink(origin, id) {
	return `${origin}/I/${id}`.toUpperCase();
}

// Labels printed before the links hold PNTRY:I:000017; both kinds scan.
export function parseItemCode(code) {
	const m = /^(?:PNTRY:I:|https?:\/\/[^/]+\/I\/)(\d+)$/i.exec(code.trim());
	return m ? Number(m[1]) : null;
}

export function amount(value, unit) {
	if (value == null || value === '') return '';
	if (unit === 'g' && value >= 1000) return `${+(value / 1000).toFixed(2)} kg`;
	if (unit === 'ml' && value >= 1000) return `${+(value / 1000).toFixed(2)} l`;
	return `${+value} ${unit || ''}`.trim();
}

/** "today", "5 days", "3 weeks", "4 months" — short enough for the wall screen. */
export function age(isoDate, now = new Date()) {
	// Calendar days, not 24 h periods: packed this morning is "today", not "1 day".
	return span(-daysUntil(isoDate.slice(0, 10), now));
}

/** "packed today", "packed 3 months ago". */
export function ago(isoDate, now = new Date()) {
	const a = age(isoDate, now);
	return a === 'today' ? 'today' : `${a} ago`;
}

export function span(days) {
	const d = Math.abs(days);
	if (d < 1) return 'today';
	if (d < 14) return `${d} day${d === 1 ? '' : 's'}`;
	if (d < 60) return `${Math.round(d / 7)} weeks`;
	if (d < 730) return `${Math.round(d / 30.4)} months`;
	return `${+(d / 365).toFixed(1)} years`;
}

export function daysUntil(isoDate, now = new Date()) {
	if (!isoDate) return null;
	const a = new Date(isoDate + 'T00:00:00');
	const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	return Math.round((a - b) / 86400000);
}

export function fmtDate(isoDate) {
	if (!isoDate) return '';
	const [y, m, d] = isoDate.slice(0, 10).split('-');
	return `${+d}.${+m}.${y}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2 Jun" — for the wall screen, where a full date is too long. */
export function shortDate(isoDate) {
	if (!isoDate) return '';
	const [, m, d] = isoDate.slice(0, 10).split('-');
	return `${+d} ${MONTHS[+m - 1]}`;
}

/** "9 Nov", or "9 Nov 2027" outside this year: how the app writes a date (labels keep 9.11.26). */
export function niceDate(isoDate, now = new Date()) {
	if (!isoDate) return '';
	const [y, m, d] = isoDate.slice(0, 10).split('-');
	return `${+d} ${MONTHS[+m - 1]}${+y === now.getFullYear() ? '' : ` ${y}`}`;
}

/** A UTC database timestamp ("2026-12-19 22:03:00") in local time: "19 Dec, 23:03". */
export function niceTime(ts) {
	const d = new Date(ts.replace(' ', 'T') + 'Z');
	return `${niceDate(today(d))}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The local calendar day, as 2026-12-19. */
export function today(d = new Date()) {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(isoDate, days) {
	const d = new Date(isoDate + 'T12:00:00');
	d.setDate(d.getDate() + days);
	return d.toISOString().slice(0, 10);
}
