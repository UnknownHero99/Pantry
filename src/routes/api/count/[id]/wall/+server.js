import { json } from '@sveltejs/kit';
import { setWall } from '$lib/server/stocktake.js';
import { withSummary, summary } from '$lib/server/inventory.js';

/** POST { on } — the wall joins the count or leaves it ("Stop counting here"). */
export async function POST({ params, request, url }) {
	const { on } = await request.json().catch(() => ({}));
	setWall(Number(params.id), !!on);
	return json(url.searchParams.get('summary') === '1' ? withSummary(url, { status: 'ok' }) : { ok: true, summary: summary() });
}
