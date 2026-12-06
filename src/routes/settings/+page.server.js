import { fail } from '@sveltejs/kit';
import { tree, places, addLocation, renameLocation, deleteLocation } from '$lib/server/inventory.js';
import { scanners } from '$lib/server/devices.js';
import { haEnabled } from '$lib/server/ha.js';
import { shareEnabled, shareUser } from '$lib/server/share.js';

export function load() {
	return {
		tree: tree(),
		ha: haEnabled(),
		off: shareEnabled() ? shareUser() : '',
		scanners: scanners(),
		places: places().map((p) => p.path)
	};
}

const name = (f) => String(f.get('name') || '').trim();

export const actions = {
	addSpace: async ({ request }) => {
		const f = await request.formData();
		if (!name(f)) return fail(400, { error: 'Name the space' });
		addLocation({ name: name(f), kind: 'space' });
	},
	addPlace: async ({ request }) => {
		const f = await request.formData();
		if (!name(f)) return fail(400, { error: 'Name the place' });
		try {
			addLocation({ name: name(f), parent_id: Number(f.get('parent_id')) });
		} catch (e) {
			return fail(400, { error: e.message });
		}
	},
	rename: async ({ request }) => {
		const f = await request.formData();
		if (name(f)) renameLocation(Number(f.get('id')), name(f));
	},
	/** Only an empty place or space goes; one with things in it says so. */
	delete: async ({ request }) => {
		try {
			deleteLocation(Number((await request.formData()).get('id')));
		} catch (e) {
			return fail(400, { error: e.message });
		}
	}
};
