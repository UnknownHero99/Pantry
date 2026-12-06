import { shoppingList, addExtra, removeExtra, tick, doneShopping } from '$lib/server/inventory.js';
import { haEnabled } from '$lib/server/ha.js';

export function load() {
	return { items: shoppingList(), ha: haEnabled() };
}

export const actions = {
	/** "Add something": a one-off, like lemons. */
	add: async ({ request }) => {
		addExtra((await request.formData()).get('name'));
	},
	remove: async ({ request }) => {
		removeExtra(Number((await request.formData()).get('id')));
	},
	/** In the trolley, shared: every phone sees the same ticks. */
	tick: async ({ request }) => {
		const f = await request.formData();
		tick(String(f.get('key')), f.get('on') === '1');
	},
	done: () => doneShopping()
};
