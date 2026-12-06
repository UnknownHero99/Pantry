import { fail, redirect } from '@sveltejs/kit';
import { countPlaces, openCount, countBrief, startCount } from '$lib/server/stocktake.js';

export function load({ url }) {
	const open = openCount();
	return { places: countPlaces(), open: open ? countBrief(open.id) : null, done: url.searchParams.get('done') };
}

export const actions = {
	start: async ({ request }) => {
		const f = await request.formData();
		let id;
		try {
			id = startCount(Number(f.get('location_id')), f.get('wall') === 'on');
		} catch (e) {
			return fail(400, { error: e.message });
		}
		redirect(303, `/stocktake/${id}`);
	}
};
