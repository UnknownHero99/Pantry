<script>
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { kindLabel, kindOrder } from '$lib/kinds.js';

	let { data } = $props();

	// Ticks are "in the trolley", not "in the pantry", and they're shared: two people
	// in the shop see each other's. Stock changes when the things are scanned in at home.
	// `pending` shows a tap at once, before the server (and every other phone) has it.
	let pending = $state(new Map());
	const isTicked = (i) => (pending.has(i.key) ? pending.get(i.key) : i.ticked);
	async function toggle(i) {
		const on = !isTicked(i);
		pending = new Map(pending).set(i.key, on);
		const body = new FormData();
		body.set('key', i.key);
		body.set('on', on ? '1' : '0');
		try {
			await fetch('?/tick', { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } });
			await invalidateAll();
		} finally {
			const next = new Map(pending);
			next.delete(i.key);
			pending = next;
		}
	}

	const todo = $derived(data.items.filter((i) => !isTicked(i)));
	const got = $derived(data.items.filter((i) => isTicked(i)));
	// In the shop, what's still to buy goes by type: all the meat, then all the dairy.
	const groups = $derived.by(() => {
		const m = new Map();
		for (const i of todo) {
			const k = i.kind ?? 'other';
			if (!m.has(k)) m.set(k, []);
			m.get(k).push(i);
		}
		return [...m].sort((a, b) => kindOrder(a[0]) - kindOrder(b[0]));
	});
	const who = (i) => (i.who ? `added by ${i.who.charAt(0).toUpperCase()}${i.who.slice(1)}` : '');
	const meta = (i) =>
		i.extra != null && i.id == null
			? who(i) || 'one-off'
			: [
					[i.brand?.toLowerCase() === i.name.toLowerCase() ? '' : i.brand, i.size].filter(Boolean).join(' '),
					i.extra != null ? `${i.total ? `have ${i.total}` : 'ran out'} · ${who(i) || 'one-off'}` : `have ${i.total} of ${i.min}`
				]
					.filter(Boolean)
					.join(' · ');
	const initials = (n) => n.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

	let name = $state('');
	let adding = $state(false);
	let addBox = $state();
</script>

<div class="head">
	<h1 class="page">Shopping</h1>
	{#if data.items.length}<span class="aside">{got.length} of {data.items.length} in the trolley</span>{/if}
</div>
{#if data.ha}
	<p class="lede" style="display: flex; align-items: center; gap: 6px">
		<span style="width: 8px; height: 8px; border-radius: 4px; background: var(--good)"></span>Also on your Home Assistant shopping list
	</p>
{/if}

{#if data.items.length}
	<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax={data.items.length} aria-valuenow={got.length} aria-label="In the trolley">
		<span style="width: {(got.length / data.items.length) * 100}%"></span>
	</div>
{/if}

<form
	method="POST"
	action="?/add"
	class="add"
	use:enhance={() => {
		adding = true;
		return async ({ update }) => {
			await update();
			name = '';
			adding = false;
			// Bread, lemons, eggs: the keyboard stays up for the next one.
			addBox?.focus();
		};
	}}
>
	<input type="text" name="name" bind:this={addBox} bind:value={name} placeholder="Add something: bread, lemons…" autocomplete="off" maxlength="80" aria-label="Add to the shopping list" list="known" />
	<button class="cta" disabled={!name.trim() || adding}>Add</button>
	<datalist id="known">{#each data.known as k}<option value={k}></option>{/each}</datalist>
</form>

{#snippet item(i, ticked)}
	<div class="row" style="opacity: {ticked ? 0.55 : 1}">
		<label class="pick">
			<input type="checkbox" class="tick" checked={ticked} onchange={() => toggle(i)} aria-label="{i.name} in the trolley" />
			{#if i.image}<img class="thumb" src={i.image} alt="" loading="lazy" />{:else}<span class="thumb">{initials(i.name)}</span>{/if}
			<span class="info">
				<div class="nm" style="text-decoration: {ticked ? 'line-through' : 'none'}">{i.name}</div>
				<div class="sm">{meta(i)}</div>
			</span>
		</label>
		{#if i.need}<span class="need">×{i.need}</span>{/if}
		{#if i.extra != null}
			<form method="POST" action="?/remove" use:enhance>
				<input type="hidden" name="id" value={i.extra} />
				<button class="linkish x" aria-label="Take {i.name} off the list">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
				</button>
			</form>
		{/if}
	</div>
{/snippet}

{#each groups as [k, list] (k)}
	<div class="caps"><span>{groups.length > 1 ? kindLabel(k) : 'To buy'}</span><span>{list.length}</span></div>
	<div class="rows">{#each list as i (i.key)}{@render item(i, false)}{/each}</div>
{/each}

{#if got.length}
	<div class="caps">
		<span>In the trolley</span>
		<form method="POST" action="?/done" use:enhance>
			<button class="linkish" style="font-size: 12px">Done shopping</button>
		</form>
	</div>
	<div class="rows">{#each got as i (i.key)}{@render item(i, true)}{/each}</div>
{/if}

{#if !data.items.length}
	<section class="panel" style="margin-top: 14px">
		<b>Nothing to buy</b>
		<p class="muted" style="margin: 4px 0 0">Add something above, or set a minimum on a product and it shows up here when you're running low.</p>
	</section>
{:else}
	<section class="banner blue" style="margin-top: 18px">
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7M5 10v10h14V10" /></svg>
		<span style="flex: 1">Back home? Scan it all in; things leave the list once they're in stock. "Done shopping" clears ticked one-offs like bread.</span>
		<a class="btn" href="/scan?mode=in" style="width: auto; min-height: 44px; padding: 0 14px; font-size: 14px">Put away</a>
	</section>
{/if}

<style>
	.progress { height: 6px; border-radius: 3px; background: var(--surface-2); overflow: hidden; margin-top: 14px; }
	.progress span { display: block; height: 100%; background: var(--good); transition: width 0.25s; }
	.add { display: flex; gap: 8px; margin-top: 14px; }
	.add input { flex: 1; min-width: 0; }
	/* Suggestions show as you type; no dropdown arrow over the placeholder. */
	.add input::-webkit-calendar-picker-indicator { display: none !important; }
	.add button { width: auto; min-height: 48px; padding: 0 18px; font-size: 16px; }
	.pick { display: flex; align-items: center; gap: inherit; flex: 1; min-width: 0; cursor: pointer; }
	.tick { width: 26px; height: 26px; margin: 0; accent-color: var(--good); flex: none; }
	.need { font-size: 18px; font-weight: 700; background: var(--surface-2); border-radius: 10px; padding: 4px 10px; flex: none; }
	.x { color: var(--muted); padding: 8px; display: flex; }
	.x svg { width: 20px; height: 20px; }
</style>
