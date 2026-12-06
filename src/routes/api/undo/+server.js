import { json } from '@sveltejs/kit';
import { undo, withSummary } from '$lib/server/inventory.js';

export async function POST({ request, url }) {
	const { event_id } = await request.json().catch(() => ({}));
	return json(withSummary(url, undo(event_id) ?? { status: 'error', title: 'Nothing to undo', detail: '', count: 0, image: '' }));
}
