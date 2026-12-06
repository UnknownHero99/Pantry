<script>
	let { data } = $props();
	const b = $derived(data.brief);

	// Each difference's choice; the first one is preselected.
	let picked = $state({});
	const choice = (d) => picked[d.key] ?? d.choices[0];
	const pick = (d, c) => (picked = { ...picked, [d.key]: c });

	const LABEL = {
		set: (d) => `Set to ${d.counted}`, keep: (d) => `Keep ${d.expected}`,
		move: () => 'Move them here', add: (d) => `${d.counted - d.expected} more in total`,
		gone: (d) => (d.expected === 1 ? 'It’s gone' : 'All gone'), skip: () => 'Didn’t look',
		eaten: () => 'Eaten', here: () => 'It’s here'
	};
	const head = (d) =>
		d.kind === 'qty' ? { text: `${d.expected} → ${d.counted}`, cls: 'warn' }
		: d.kind === 'found' ? { text: `+${d.counted - d.expected} here`, cls: 'warn' }
		: d.kind === 'missing' ? { text: d.none ? `${d.expected} → 0` : 'not checked', cls: d.none ? 'bad' : 'muted' }
		: d.kind === 'pkg_missing' ? { text: 'not scanned', cls: 'bad' }
		: d.kind === 'pkg_found' ? { text: 'found here', cls: 'warn' }
		: { text: `+${d.counted}`, cls: 'warn' };
	const note = (d) =>
		d.kind === 'found' ? `Pantry had ${Math.min(d.elsewhere, d.counted - d.expected) === 1 ? 'one' : 'these'} somewhere else.`
		: d.kind === 'missing' ? (d.none ? 'Marked “none here”.' : 'Not checked: say if it’s really gone.')
		: d.kind === 'pkg_missing' ? 'This package wasn’t scanned: say if it was eaten.'
		: d.kind === 'pkg_found' ? 'Listed elsewhere or as used; it goes here.'
		: d.kind === 'new' ? 'A barcode Pantry didn’t know: added here, name it from the inbox.'
		: '';
	const fixes = $derived(data.diffs.filter((d) => !['keep', 'skip'].includes(choice(d))).length);
</script>

<a class="back" href="/stocktake/{b.id}">
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
	Back to counting
</a>
<h1 class="page">{data.diffs.length ? `${data.diffs.length} ${data.diffs.length === 1 ? 'thing is' : 'things are'} different` : 'Everything matches'}</h1>
<p class="muted" style="margin: 4px 0 0">{b.place} · <span style="color: var(--good)">{data.matched} matched</span>{data.diffs.length ? '. Pick what’s true for each.' : '.'}</p>

<form method="POST" action="?/apply">
	{#each data.diffs as d (d.key)}
		{@const h = head(d)}
		<section class="panel diff">
			<div class="title"><b>{d.isNew ? 'New barcode' : d.name}</b><span class={h.cls}>{h.text}</span></div>
			{#if note(d)}<div class="muted note">{note(d)}</div>{/if}
			{#if d.choices.length > 1}
				<div class="seg" role="radiogroup" aria-label={d.name}>
					{#each d.choices as c}
						<label><input type="radio" name="c_{d.key}" value={c} checked={choice(d) === c} onchange={() => pick(d, c)} />{LABEL[c](d)}</label>
					{/each}
				</div>
			{:else}
				<input type="hidden" name="c_{d.key}" value={d.choices[0]} />
			{/if}
		</section>
	{/each}

	<div class="finish">
		<button>{fixes ? `Fix ${fixes} count${fixes === 1 ? '' : 's'}` : 'Finish the count'}</button>
		<span class="muted">In History as “counted”: each one can be undone there.</span>
	</div>
</form>

<style>
	.diff { margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
	.title { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
	.title span { font-weight: 700; white-space: nowrap; }
	.warn { color: var(--warn); }
	.bad { color: var(--bad); }
	.note { font-size: 14px; }
	.diff .seg { background: var(--surface-2); }
	.diff .seg > label { height: 40px; font-size: 14px; }
	.finish { position: sticky; bottom: calc(84px + env(safe-area-inset-bottom)); padding: 12px 0 4px; background: var(--bg); display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
	.finish .muted { font-size: 12px; text-align: center; }
</style>
