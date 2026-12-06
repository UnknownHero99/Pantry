import { json } from '@sveltejs/kit';
import { countScan } from '$lib/server/stocktake.js';

/** POST { code } — one scan into a stocktake, from the phone's camera. */
export async function POST({ params, request }) {
	const { code } = await request.json().catch(() => ({}));
	return json(countScan(Number(params.id), code));
}
