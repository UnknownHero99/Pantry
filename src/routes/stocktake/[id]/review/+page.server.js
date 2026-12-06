import { error, redirect } from '@sveltejs/kit';
import { getCount, countBrief, countDiff, applyCount } from '$lib/server/stocktake.js';

export function load({ params }) {
	const c = getCount(Number(params.id));
	if (!c) error(404, 'No such count');
	if (c.status !== 'open') redirect(303, '/stocktake');
	return { brief: countBrief(c.id), ...countDiff(c.id) };
}

export const actions = {
	apply: async ({ params, request }) => {
		const f = await request.formData();
		const choices = {};
		for (const [k, v] of f) if (k.startsWith('c_')) choices[k.slice(2)] = String(v);
		const n = applyCount(Number(params.id), choices);
		redirect(303, `/stocktake?done=${n}`);
	}
};
