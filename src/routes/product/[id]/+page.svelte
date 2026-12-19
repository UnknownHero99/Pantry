<script>
	import { KINDS, kindLabel } from '$lib/kinds.js';
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import PrintPanel from '$lib/PrintPanel.svelte';
	import { shrinkPhoto } from '$lib/photo.js';
	import { amount, niceDate, ago, daysUntil } from '$lib/format.js';

	let { data, form } = $props();
	const p = $derived(data.product);

	let picked = $state(new Set());
	let reprint = $state(null);
	let merging = $state(false);
	let moving = $state(false);
	let sharing = $state(false);
	let minStock = $state(0);
	let place = $state('');
	$effect.pre(() => {
		minStock = p.min_stock || (p.needs_review ? 1 : 0);
		// An unknown barcode has no usual place yet: suggest where it was first counted.
		const seenAt = data.locations.find((l) => l.name === data.seen?.location)?.id;
		place = String(p.location_id ?? seenAt ?? '');
	});

	const qtyAt = (locId) => data.stock.find((s) => s.location_id === locId)?.qty ?? 0;
	const keep = () => async ({ update }) => update({ reset: false });
	const code = (c) => (c?.length === 13 ? `${c[0]} ${c.slice(1, 7)} ${c.slice(7)}` : c);
	const meta = $derived(
		[p.brand?.toLowerCase() === p.name.toLowerCase() ? '' : p.brand, p.size, p.kind ? kindLabel(p.kind) : p.category].filter(Boolean).join(' · ')
	);
	const where = $derived(data.locations.filter((l) => qtyAt(l.id) > 0).map((l) => `${qtyAt(l.id)} in ${l.path}`).join(', '));
	// Places that matter here: where it is, plus its usual place.
	const here = $derived(data.locations.filter((l) => qtyAt(l.id) > 0 || l.id === p.location_id));
	// Back to the space it lives in.
	const homeSpace = $derived(data.locations.find((l) => l.id === (p.location_id ?? data.stock.find((s) => s.qty > 0)?.location_id)));

	// Tap the picture to take one: home-made food and odd brands have none from Open Food Facts.
	let photo = $state('');
	let photoForm = $state();
	async function onPhoto(e) {
		const file = e.currentTarget.files?.[0];
		if (!file) return;
		photo = await shrinkPhoto(file);
		await tick(); // the hidden input has to hold it before the form goes
		photoForm.requestSubmit();
	}

	function togglePick(id) {
		const n = new Set(picked);
		n.has(id) ? n.delete(id) : n.add(id);
		picked = n;
	}
	function doReprint(all) {
		reprint = data.items.filter((i) => all || picked.has(i.id)).map((i) => ({ ...i, name: p.name }));
	}
</script>

{#snippet hidden()}
	<!-- The naming form only shows a few fields; keep the rest as they are. -->
	<input type="hidden" name="category" value={p.category ?? ''} />
	<input type="hidden" name="unit" value={p.unit} />
	<input type="hidden" name="shelf_days" value={p.shelf_days ?? ''} />
	{#if p.homemade}<input type="hidden" name="homemade" value="on" />{/if}
{/snippet}

{#snippet places(name = 'location_id')}
	<!-- The places as a switch (usually four of them). -->
	<div class="seg" role="radiogroup" aria-label="Usually kept in">
		{#each data.locations as l (l.id)}
			<label class="two"><input type="radio" {name} value={String(l.id)} bind:group={place} /><small>{l.space}</small>{l.name}</label>
		{/each}
	</div>
{/snippet}

{#snippet anyPlace(name = 'location_id')}
	<select {name} bind:value={place} aria-label="Usually kept in">
		<option value="">—</option>
		{#each data.locations as l (l.id)}<option value={String(l.id)}>{l.path}</option>{/each}
	</select>
{/snippet}

{#snippet minimum()}
	<div class="panel" style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 8px 8px 14px">
		<div>
			<div>Keep at least</div>
			<div class="muted" style="font-size: 13px">{minStock ? 'Goes on the shopping list below this' : 'Off: never on the shopping list'}</div>
		</div>
		<div class="stepper">
			<button type="button" aria-label="Lower minimum" onclick={() => (minStock = Math.max(0, minStock - 1))}>−</button>
			<span class="n">{minStock}</span>
			<button type="button" aria-label="Raise minimum" onclick={() => (minStock += 1)}>+</button>
		</div>
		<input type="hidden" name="min_stock" value={minStock} />
	</div>
{/snippet}

{#if p.needs_review}
	<!-- Naming an unknown barcode, usually straight from the wall's QR code. -->
	<a class="back" href="/inbox">
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
		Inbox · {data.toName} to name
	</a>

	<section class="result unknown" style="gap: 6px">
		<div class="chip-l">
			{`NEW BARCODE${data.seen ? ` · SCANNED ${data.seen.device === 'wall' ? 'AT THE WALL' : 'ON A PHONE'} ${data.seen.ago.toUpperCase()}` : ''}`}
		</div>
		<div class="t" style="letter-spacing: 1px; color: var(--warn-ink)">{code(data.barcodes[0])}</div>
		<div class="text">Not in Open Food Facts or its sister databases.{#if where}{' '}{where}.{/if}</div>
	</section>
	{#if form?.notFound}<p class="note warn">Still not in Open Food Facts. Name it yourself.</p>{/if}

	<form method="POST" action="?/save" use:enhance={keep}>
		{@render hidden()}
		<label class="lbl" for="name">What is it?</label>
		<!-- svelte-ignore a11y_autofocus -->
		<input id="name" class="big" type="text" name="name" placeholder="e.g. Ajvar, mild" required autofocus autocomplete="off" />
		<div class="row2">
			<div><label class="lbl" for="brand">Brand</label><input id="brand" type="text" name="brand" value={p.brand ?? ''} /></div>
			<div><label class="lbl" for="size">Pack size</label><input id="size" type="text" name="size" value={p.size ?? ''} placeholder="e.g. 350 g" /></div>
		</div>
		<div class="lbl">Usually kept in</div>
		{@render places()}
		<div style="margin-top: 12px">{@render minimum()}</div>
		{#if form?.error}<p class="note bad">{form.error}</p>{/if}
		<button class="cta" style="margin-top: 16px">Save</button>
	</form>

	<div style="display: flex; justify-content: space-between; margin-top: 14px">
		<button class="linkish" onclick={() => (merging = !merging)}>Same as something I have…</button>
		<form method="POST" action="?/lookup" use:enhance>
			<button class="linkish">Look it up again</button>
		</form>
	</div>
	{#if merging}
		<form method="POST" action="?/merge" class="actions">
			<select name="into" required aria-label="Product it's the same as">
				<option value="">Pick the product…</option>
				{#each data.others as o}<option value={o.id}>{o.name}</option>{/each}
			</select>
			<button style="flex: 0 0 auto; width: auto">Merge</button>
		</form>
		<p class="muted" style="font-size: 13px">The barcode becomes a second barcode of that product; this count moves over too.</p>
	{/if}
{:else}
	<a class="back" href={homeSpace && !homeSpace.home ? `/?space=${homeSpace.space_id}` : '/'}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
		{homeSpace?.space ?? 'Stock'}
	</a>

	{#if form?.saved}
		<p class="note good" style="margin: 0 0 12px">
			Saved.{#if data.nextToName}{' '}<a href="/product/{data.nextToName}">Next to name ({data.toName}) →</a>{/if}
		</p>
	{/if}

	<!-- A barcode Open Food Facts didn't know: share what you typed, so the next scan finds it. -->
	{#if data.share.can}
		<form method="POST" action="?/share" use:enhance={() => { sharing = true; return async ({ update }) => { await update({ reset: false }); sharing = false; }; }} class="panel share">
			<b>Open Food Facts doesn’t know this barcode</b>
			<span class="muted">Share its name, brand and size{p.image ? ' and your photo' : ''}, so the next scan finds it, yours and anyone’s.{p.image ? '' : ' Take a photo first to share that too.'}</span>
			{#if data.share.enabled}
				<div class="seg" role="radiogroup" aria-label="What it is">
					<label><input type="radio" name="kind" value="food" checked />Food</label>
					<label><input type="radio" name="kind" value="cosmetics" />Cosmetics</label>
					<label><input type="radio" name="kind" value="other" />Other</label>
				</div>
				{#if data.share.state === 'failed'}<p class="note bad" style="margin: 0">Last try didn’t work: {data.share.error}</p>{/if}
				{#if form?.shareError}<p class="note bad" style="margin: 0">{form.shareError}</p>{/if}
				<button disabled={sharing}>{sharing ? 'Sharing…' : data.share.state === 'failed' ? 'Try again' : 'Share with Open Food Facts'}</button>
			{:else}
				<span class="muted small">Sharing is off: it needs an Open Food Facts account in <code>OFF_USER</code> and <code>OFF_PASSWORD</code> (see the README).</span>
			{/if}
		</form>
	{:else if data.share.state === 'shared'}
		<p class="muted small" style="margin: 0 0 12px">
			Shared with Open Food Facts{data.share.at ? ` on ${Number(data.share.at.slice(8, 10))}. ${Number(data.share.at.slice(5, 7))}.` : ''}{form?.shared && !form.shared.photo && p.image ? ' (the photo didn’t go through)' : ''} · <a href={data.share.url} target="_blank" rel="noopener">see it there</a>
		</p>
	{/if}

	<div style="display: flex; gap: 14px; align-items: center">
		<form method="POST" action="?/photo" bind:this={photoForm} use:enhance={() => async ({ update }) => { await update({ reset: false }); photo = ''; }}>
			<label class="snap" aria-label={p.image ? 'Take a new photo' : 'Take a photo'}>
				{#if photo || p.image}
					<img src={photo || p.image} alt="" />
				{:else}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						{#if p.homemade}<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />{:else}<path d="M8 8v8M11 8v8M14 8v5M17 8v8" />{/if}
					</svg>
				{/if}
				<span class="cam" aria-hidden="true">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
				</span>
				<input type="file" accept="image/*" capture="environment" onchange={onPhoto} />
			</label>
			<input type="hidden" name="photo" value={photo} />
		</form>
		<div style="flex: 1; min-width: 0">
			<h1 class="page" style="font-size: 24px">{p.name}</h1>
			{#if meta}<div class="muted">{meta}</div>{/if}
		</div>
		<div style="text-align: right; flex: none">
			<div style="font-size: 34px; font-weight: 700; line-height: 1; color: {p.min_stock && data.total < p.min_stock ? 'var(--warn)' : 'inherit'}">{data.total}</div>
			<div class="muted" style="font-size: 12px">{p.min_stock ? `min ${p.min_stock}` : 'in stock'}</div>
		</div>
	</div>

	{#if form?.photoError}<p class="note bad">{form.photoError}</p>{/if}

	{#if moving}
		<form method="POST" action="?/move" use:enhance={() => async ({ update }) => { await update({ reset: false }); moving = false; }} class="panel" style="margin-top: 12px">
			<div class="caps" style="margin-top: 0"><span>Move from</span></div>
			{#if here.filter((l) => qtyAt(l.id) > 0).length > 1}
				<select name="from" aria-label="Move from">
					<option value="">Everywhere</option>
					{#each here.filter((l) => qtyAt(l.id) > 0) as l (l.id)}<option value={l.id}>{l.path} ({qtyAt(l.id)})</option>{/each}
				</select>
			{/if}
			<select name="to" required aria-label="Move to" style="margin-top: 8px">
				<option value="">To…</option>
				{#each data.locations as l (l.id)}<option value={l.id}>{l.path}</option>{/each}
			</select>
			<button style="margin-top: 10px">Move</button>
		</form>
	{/if}

	{#if form?.used}
		<form method="POST" action="?/undoUsed" use:enhance={keep} class="note good" style="display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 12px 0 0">
			<span>#{String(form.used.item).padStart(6, '0')} used.</span>
			<input type="hidden" name="event" value={form.used.event} />
			<button class="linkish">Undo</button>
		</form>
	{/if}

	{#if data.items.length}
		<div class="caps">
			<span>Packages · oldest first</span>
			<span>{amount(data.items.reduce((s, i) => s + (i.amount || 0), 0), p.unit)}</span>
		</div>
		<div class="rows">
			{#each data.items as i (i.id)}
				{@const d = daysUntil(i.best_before)}
				<!-- id: a label's QR link (/I/17) lands here, on #pkg-17 -->
				<div class="row pkg" id="pkg-{i.id}" style="min-height: 0">
					<input type="checkbox" checked={picked.has(i.id)} onchange={() => togglePick(i.id)} style="width: 22px; height: 22px; flex: none" aria-label="Select #{String(i.id).padStart(6, '0')} to reprint" />
					<div class="info">
						<div class="nm">#{String(i.id).padStart(6, '0')} · {amount(i.amount, i.unit)} · {i.location ?? ''}</div>
						<div class="sm" style="white-space: normal">
							packed {niceDate(i.packed_at)} ({ago(i.packed_at)}){#if i.best_before}{' '}· use by <span style="color: {d < 0 ? 'var(--bad)' : d < 14 ? 'var(--warn)' : 'inherit'}">{niceDate(i.best_before)}</span>{/if}
							{#if i.note}<br />{i.note}{/if}
						</div>
					</div>
					<form method="POST" action="?/removeItem" use:enhance={keep}>
						<input type="hidden" name="item_id" value={i.id} />
						<button class="ghost" style="width: auto; min-height: 40px; padding: 0 12px; font-size: 14px">Used</button>
					</form>
				</div>
			{/each}
		</div>
		<div class="actions">
			<button class="ghost" disabled={!picked.size} onclick={() => doReprint(false)}>Reprint {picked.size || ''}</button>
			<button class="ghost" onclick={() => doReprint(true)}>Reprint all</button>
		</div>
		{#if reprint}<PrintPanel labels={reprint} />{/if}
	{/if}

	{#if !p.homemade || data.stock.some((s) => s.qty > 0)}
		<div class="caps"><span>Where it is</span><button class="linkish" style="font-size: 12px" onclick={() => (moving = !moving)}>Move…</button></div>
		<div class="rows">
			{#each here.length ? here : data.locations.slice(0, 1) as l (l.id)}
				<div class="row" style="min-height: 56px">
					<div class="info"><div class="nm" style="white-space: normal">{l.path}</div></div>
					<form method="POST" action="?/adjust" use:enhance={keep} class="stepper">
						<input type="hidden" name="location_id" value={l.id} />
						<button name="delta" value="-1" aria-label="One less in {l.name}">−</button>
						<span class="n">{qtyAt(l.id)}</span>
						<button name="delta" value="1" aria-label="One more in {l.name}">+</button>
					</form>
				</div>
			{/each}
		</div>
	{/if}

	<details class="panel" style="margin-top: 18px" open={!!form?.error}>
		<summary class="caps" style="margin: 0"><span>Edit details</span><span aria-hidden="true">▾</span></summary>
		<form method="POST" action="?/save" use:enhance={keep}>
			<label class="lbl" for="name">Name</label>
			<input id="name" type="text" name="name" value={p.name} required />
			<div class="row2">
				<div><label class="lbl" for="brand">Brand</label><input id="brand" type="text" name="brand" value={p.brand ?? ''} /></div>
				<div><label class="lbl" for="size">Pack size</label><input id="size" type="text" name="size" value={p.size ?? ''} placeholder="500 g" /></div>
			</div>
			<div class="row2">
				<div>
					<label class="lbl" for="kind">Type</label>
					<select id="kind" name="kind" value={p.kind ?? ''}>
						<option value="">Not sure</option>
						{#each KINDS as k (k.key)}<option value={k.key}>{k.label}</option>{/each}
					</select>
				</div>
				<div><label class="lbl" for="cat">Category</label><input id="cat" type="text" name="category" value={p.category ?? ''} /></div>
			</div>
			<div class="lbl">Usually kept in</div>
			{@render anyPlace()}
			<div style="margin-top: 12px">{@render minimum()}</div>
			<div class="row2">
				<div>
					<label class="lbl" for="unit">Unit</label>
					<select id="unit" name="unit" value={p.unit}>
						<option value="pcs">pcs</option><option value="g">g</option><option value="ml">ml</option>
					</select>
				</div>
				<div>
					<label class="lbl" for="shelf">Keeps (days)</label>
					<input id="shelf" type="number" name="shelf_days" min="0" value={p.shelf_days ?? ''} inputmode="numeric" />
				</div>
			</div>
			<div class="pills">
				<label class="pill"><input type="checkbox" name="homemade" checked={!!p.homemade} /> Home-made (labelled packages)</label>
			</div>
			{#if form?.error}<p class="note bad">{form.error}</p>{/if}
			<button style="margin-top: 14px">Save</button>
		</form>
	</details>

	<!-- Home-made food goes by its labels; barcodes only if it ever had one. -->
	{#if !p.homemade || data.barcodes.length}
	<details class="panel" style="margin-top: 10px">
		<summary class="caps" style="margin: 0"><span>Barcodes · {data.barcodes.length}</span><span aria-hidden="true">▾</span></summary>
		<div class="sub" style="margin-top: 8px">Scanning any of these counts as this product.</div>
		{#each data.barcodes as c}
			<form method="POST" action="?/removeBarcode" use:enhance={keep} class="line" style="align-items: center">
				<input type="hidden" name="code" value={c} />
				<span style="font-family: ui-monospace, monospace">{c}</span>
				<button class="linkish">Remove</button>
			</form>
		{/each}
		<form method="POST" action="?/addBarcode" use:enhance class="actions">
			<input type="text" name="code" inputmode="numeric" placeholder="Add barcode" aria-label="Add barcode" />
			<button class="ghost" style="flex: 0 0 auto; width: auto">Add</button>
		</form>
	</details>
	{/if}

	<details class="panel" style="margin-top: 10px">
		<summary class="caps" style="margin: 0"><span>Merge or delete</span><span aria-hidden="true">▾</span></summary>
		<div class="sub" style="margin-top: 8px">Merging moves barcodes, stock and history into the other product.</div>
		<form method="POST" action="?/merge" class="actions">
			<select name="into" required aria-label="Merge into">
				<option value="">Merge into…</option>
				{#each data.others as o}<option value={o.id}>{o.name}</option>{/each}
			</select>
			<button class="ghost" style="flex: 0 0 auto; width: auto">Merge</button>
		</form>
		<form method="POST" action="?/delete" onsubmit={(e) => confirm(`Delete ${p.name} and all its history?`) || e.preventDefault()}>
			<button class="danger" style="margin-top: 12px">Delete product</button>
		</form>
	</details>
{/if}

<style>
	.share { display: flex; flex-direction: column; gap: 10px; margin: 0 0 14px; }
	.share .seg { background: var(--surface-2); }
	.small { font-size: 13px; }
	/* The package whose label was just opened with a phone camera. */
	.pkg { scroll-margin-top: 80px; }
	.pkg:target { box-shadow: inset 0 0 0 2px var(--accent-text); }
	.snap { position: relative; display: grid; place-items: center; width: 72px; height: 72px; flex: none; border-radius: 14px; background: var(--surface-2); color: var(--muted); cursor: pointer; }
	.snap > svg { width: 24px; height: 24px; }
	.snap img { width: 100%; height: 100%; border-radius: 14px; object-fit: cover; }
	.snap input { position: absolute; inset: 0; opacity: 0; }
	.cam { position: absolute; right: -4px; bottom: -4px; width: 26px; height: 26px; border-radius: 13px; display: grid; place-items: center; background: var(--surface-3); color: var(--ink); border: 2px solid var(--bg); }
	.cam svg { width: 14px; height: 14px; }
</style>
