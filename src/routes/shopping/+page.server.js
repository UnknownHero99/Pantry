import { shoppingList, addExtra, removeExtra, tick, doneShopping, inventory } from '$lib/server/inventory.js';
import { haEnabled } from '$lib/server/ha.js';

export function load() {
	const items = shoppingList();
	// Suggestions for the add box: what you've had before, minus what's already on.
	const on = new Set(items.map((i) => i.id).filter((id) => id != null));
	const known = inventory().filter((p) => !p.needs_review && !on.has(p.id)).map((p) => p.name);
	return { items, known, ha: haEnabled() };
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
