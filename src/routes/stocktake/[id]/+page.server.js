import { error, redirect } from '@sveltejs/kit';
import { getCount, countBrief, countRows, cancelCount, setWall } from '$lib/server/stocktake.js';

export function load({ params }) {
	const c = getCount(Number(params.id));
	if (!c) error(404, 'No such count');
	if (c.status !== 'open') redirect(303, '/stocktake');
	return { brief: countBrief(c.id), rows: countRows(c.id) };
}

export const actions = {
	cancel: async ({ params }) => {
		cancelCount(Number(params.id));
		redirect(303, '/stocktake');
	},
	wall: async ({ params, request }) => {
		setWall(Number(params.id), (await request.formData()).get('on') === '1');
	}
};
