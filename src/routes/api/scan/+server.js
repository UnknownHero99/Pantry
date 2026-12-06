import { json } from '@sveltejs/kit';
import { scan, withSummary } from '$lib/server/inventory.js';
import { openCount, countScan } from '$lib/server/stocktake.js';

/**
 * POST { code, mode: 'in'|'out', device?, location?, default_location?, async_lookup?, scan_id?, at? }
 * Used by both the wall scanner (ESPHome http_request) and the PWA camera.
 * ?summary=1 adds the idle screen's tiles (the wall asks for them).
 *
 * scan_id: the wall's own number for this scan; sent again (its reply was lost, or
 * it waited in the offline queue) it's booked once. at: when it was scanned (Unix
 * seconds), for scans that waited offline.
 */
export async function POST({ request, url, locals }) {
	const body = await request.json().catch(() => ({}));
	const owner = locals.device ? `d${locals.device.id}` : `u${locals.user?.id}`;
	const scanId = body.scan_id ? `${owner}:${String(body.scan_id).slice(0, 40)}` : null;
	// A stocktake the wall has joined: its scans count instead of moving stock.
	const c = body.device === 'wall' ? openCount() : null;
	if (c?.wall) {
		// Counting books no stock event to find a resent scan by, so remember the last few here.
		if (scanId && counted.has(scanId)) return json(withSummary(url, counted.get(scanId)));
		const r = countScan(c.id, body.code);
		if (scanId) {
			counted.set(scanId, r);
			if (counted.size > 200) counted.delete(counted.keys().next().value);
		}
		return json(withSummary(url, r));
	}
	return json(withSummary(url, await scan({ ...body, scan_id: scanId })));
}

/** Stocktake scans already counted, by scan id (newest last). */
const counted = (globalThis.__pantryCounted ??= new Map());
