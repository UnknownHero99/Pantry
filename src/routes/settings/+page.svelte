<script>
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import PrintPanel from '$lib/PrintPanel.svelte';
	import ScannerSettings from '$lib/ScannerSettings.svelte';
	import { forget, printerKind, labelLength } from '$lib/printer.js';
	import { today, addDays } from '$lib/format.js';

	let { data, form } = $props();

	let energy = $state(0x3000);
	onMount(() => {
		energy = Number(localStorage.getItem('printer.energy')) || 0x3000;
	});
	function saveEnergy() {
		try { localStorage.setItem('printer.energy', String(energy)); } catch {}
	}

	const sample = [{ id: 0, name: 'Test label', amount: 500, unit: 'g', packed_at: today(), best_before: addDays(today(), 120), location: 'Freezer', note: 'Darkness check' }];
	// Names save when you leave the field; the field flashes green.
	let saved = $state(0);
	const rename = (id) => () => async ({ update }) => {
		await update({ reset: false });
		saved = id;
		setTimeout(() => saved === id && (saved = 0), 1500);
	};
	const submit = (e) => e.currentTarget.form.requestSubmit();
</script>

{#snippet deleteBtn(l)}
	<form method="POST" action="?/delete" use:enhance onsubmit={(e) => confirm(`Delete ${l.name}?`) || e.preventDefault()}>
		<input type="hidden" name="id" value={l.id} />
		<button class="icon-btn" aria-label="Delete {l.name}" style="height: 48px; width: 48px">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></svg>
		</button>
	</form>
{/snippet}

{#snippet nameField(l, label)}
	<form method="POST" action="?/rename" use:enhance={rename(l.id)} class:saved={saved === l.id} style="flex: 1; min-width: 0">
		<input type="hidden" name="id" value={l.id} />
		<input type="text" name="name" value={l.name} aria-label={label} onchange={submit} enterkeyhint="done" style:font-weight={l.kind === 'space' ? 700 : null} />
	</form>
{/snippet}

<a class="back" href="/more">
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
	More
</a>
<h1 class="page">Settings</h1>

<section class="card" id="places">
	<h2>Spaces and places</h2>
	<div class="sub">Pantry is home: the app opens there and the wall scanner files into its first place. Tap a name to rename it. Only an empty place or space can be deleted.</div>
	{#each data.tree.filter((l) => l.kind === 'space') as sp (sp.id)}
		<div class="space-block">
			<div style="display: flex; align-items: center; gap: 8px">
				{@render nameField(sp, 'Space name')}
				{#if sp.home}<span class="badge-list">HOME</span>{:else}{@render deleteBtn(sp)}{/if}
			</div>
			{#each data.tree.filter((l) => l.space_id === sp.id && l.kind === 'place') as pl (pl.id)}
				<div style="display: flex; gap: 8px; margin: 8px 0 0 {Math.min(pl.depth, 3) * 14}px">
					{@render nameField(pl, 'Place name')}
					{@render deleteBtn(pl)}
				</div>
			{/each}
			<form method="POST" action="?/addPlace" use:enhance class="actions" style="margin-top: 8px">
				<input type="hidden" name="parent_id" value={sp.id} />
				<input type="text" name="name" placeholder="New place, e.g. Top shelf" aria-label="New place in {sp.name}" style="background: var(--surface-2)" />
				<button style="flex: 0 0 auto; width: auto">Add</button>
			</form>
		</div>
	{/each}
	<form method="POST" action="?/addSpace" use:enhance class="space-block">
		<input type="text" name="name" placeholder="New space, e.g. Cellar" aria-label="New space" style="background: var(--surface-2)" />
		<button style="margin-top: 8px">Add space</button>
	</form>
	{#if form?.error}<p class="note bad">{form.error}</p>{/if}
</section>

<section class="card" id="scanner">
	<div class="wall-head">
		<h2>Wall scanner</h2>
		<a href="/scanner">Status &amp; firmware ›</a>
	</div>
	{#each data.scanners as sc (sc.id)}
		<div class="sub wall-state">
			<span class="dot" class:on={sc.online}></span>
			{sc.online ? 'Online' : 'Offline'}{data.scanners.length > 1 ? ` · ${sc.name}` : ''}
		</div>
		<ScannerSettings {sc} places={data.places} />
	{:else}
		<div class="sub">No scanner has checked in yet. Flash it with the current firmware and give it a token from <a href="/users">Users &amp; devices</a>; it shows up here within 15 seconds of starting.</div>
	{/each}
	<div class="sub wall-foot">The scanner picks changes up within 15 seconds; Wi-Fi is changed on the scanner itself.</div>
</section>

<section class="card">
	<h2>Label printer</h2>
	<div class="sub">Pick it from Chrome's list on the first print; the app recognises which kind it is.</div>
	<div class="seg" role="radiogroup" aria-label="Printer">
		<label><input type="radio" name="kind" value="p15" bind:group={$printerKind} />P15 labels</label>
		<label><input type="radio" name="kind" value="cat" bind:group={$printerKind} />C15 receipt</label>
	</div>
	{#if $printerKind === 'p15'}
		<div class="lbl">Label length <span class="hint">die-cut labels, 12–15 mm wide</span></div>
		<div class="seg" role="radiogroup" aria-label="Label length">
			{#each [30, 40, 50] as mm}
				<label><input type="radio" name="len" value={mm} bind:group={$labelLength} />{mm} mm</label>
			{/each}
		</div>
		<p class="muted" style="font-size: 13px; margin: 8px 0 0">Marklife / Pristar P15, P12, L13. Close the Marklife app first: the printer takes one connection at a time.</p>
	{:else}
		<label class="lbl" for="energy">Darkness <span class="hint">{energy}</span></label>
		<input id="energy" type="range" min="4096" max="24576" step="1024" bind:value={energy} onchange={saveEnergy} style="width: 100%" />
		<p class="muted" style="font-size: 13px; margin: 8px 0 0">C15 and other Fun Print “cat” printers, 57 mm sticker rolls.</p>
	{/if}
	<PrintPanel labels={sample} />
	<button class="ghost" style="margin-top: 8px" onclick={forget}>Forget printer</button>
</section>

<section class="card">
	<h2>Home Assistant</h2>
	<div class="sub">
		Shopping list: {data.ha ? 'synced' : 'off (HA_TODO_ENTITY)'}.
		REST sensor endpoint: <code>/api/summary</code>, with a token from <a href="/users">Users &amp; devices</a>
	</div>
</section>

<section class="card">
	<h2>Open Food Facts</h2>
	<div class="sub">
		{#if data.off}
			Sharing is on, as <b>{data.off}</b>: a barcode nobody knew gets a <i>Share with Open Food Facts</i> button once you've named it.
		{:else}
			Sharing is off. To give barcodes nobody knew back to Open Food Facts, set <code>OFF_USER</code> and <code>OFF_PASSWORD</code> (your account there) and <code>OFF_LANG</code> (the language you name things in, e.g. <code>sl</code>).
		{/if}
	</div>
</section>

<style>
	.space-block { border-top: 1px solid var(--surface-2); padding-top: 12px; margin-top: 12px; }
	form input[type='text'] { background: var(--surface-2); transition: box-shadow 0.3s; }
	.saved input[type='text'] { box-shadow: inset 0 0 0 2px var(--good); }
	.wall-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
	.wall-head a { font-size: 14px; font-weight: 600; white-space: nowrap; }
	.wall-state { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
	.dot { width: 10px; height: 10px; border-radius: 5px; background: var(--muted); }
	.dot.on { background: var(--good); }
	.wall-foot { margin-top: 10px; }
	.badge-list { flex: none; font-size: 11px; font-weight: 700; letter-spacing: 1px; color: var(--muted); }
</style>
