import { error, json } from '@sveltejs/kit';
import { putAwayInstead, withSummary } from '$lib/server/inventory.js';

/** "Putting it away" on the nothing-in-stock screen (wall and phone): that scan becomes a put-away. */
export async function POST({ params, url }) {
	const r = await putAwayInstead(Number(params.event));
	if (!r) error(404, 'Nothing to put away');
	return json(withSummary(url, r));
}
