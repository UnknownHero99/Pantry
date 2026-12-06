<script>
	let { data, form } = $props();
	let wall = $state(true);

	function when(ts) {
		if (!ts) return 'never counted';
		const d = Math.floor((Date.now() - Date.parse(ts.replace(' ', 'T') + 'Z')) / 86400000);
		return d < 1 ? 'counted today' : d < 2 ? 'counted yesterday' : d < 14 ? `counted ${d} days ago` : d < 60 ? `counted ${Math.round(d / 7)} weeks ago` : `counted ${Math.round(d / 30)} months ago`;
	}
	const due = (ts) => !ts || Date.now() - Date.parse(ts.replace(' ', 'T') + 'Z') > 14 * 86400000;
</script>

<a class="back" href="/more">
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
	More
</a>
<h1 class="page">Stocktake</h1>
<p class="lede">Count what’s really on a shelf. Scan everything that’s there; Pantry ticks off what it expected and shows you what’s off at the end.</p>

{#if data.done != null}<p class="note good">Done: {data.done} count{data.done === '1' ? '' : 's'} fixed. Each one is in <a href="/history">History</a>, where it can be undone.</p>{/if}
{#if form?.error}<p class="note bad">{form.error}</p>{/if}

{#if data.open}
	<a class="panel open" href="/stocktake/{data.open.id}">
		<span style="flex: 1">
			<b>Counting {data.open.place}</b>
			<span class="muted">{data.open.checked} of {data.open.total} checked</span>
		</span>
		<span class="btn" style="width: auto; padding: 0 16px">Continue</span>
	</a>
{:else}
	<div class="caps"><span>Where to count</span></div>
	<div class="places">
		{#each data.places as p (p.id)}
			<form method="POST" action="?/start">
				<input type="hidden" name="location_id" value={p.id} />
				<input type="hidden" name="wall" value={wall ? 'on' : ''} />
				<button class="place">
					<span style="flex: 1; text-align: left">
						<b>{p.path}</b>
						<span class="muted">{p.expected} {p.expected === 1 ? 'thing' : 'things'} expected · <span class:warn={due(p.last)}>{when(p.last)}</span></span>
					</span>
					<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="var(--muted)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
				</button>
			</form>
		{:else}
			<p class="muted">No places yet: add them in <a href="/settings#places">Settings</a>.</p>
		{/each}
	</div>

	<label class="panel toggle">
		<span><span>Scan at the wall too</span><small>The wall joins the count while it runs: handy for things you can carry over.</small></span>
		<input type="checkbox" role="switch" bind:checked={wall} />
	</label>
	<p class="muted small">Nothing changes until you’ve seen the differences and said yes.</p>
{/if}

<style>
	.lede { color: var(--ink-2); margin: 6px 0 0; }
	.open { display: flex; align-items: center; gap: 12px; margin-top: 14px; color: inherit; background: var(--accent-soft); box-shadow: inset 0 0 0 2px var(--accent-text); }
	.open b, .place b { display: block; font-size: 17px; }
	.open .muted, .place .muted { display: block; font-size: 14px; font-weight: 400; }
	.places { display: flex; flex-direction: column; gap: 8px; }
	.place { justify-content: flex-start; gap: 12px; min-height: 64px; padding: 10px 16px; background: var(--surface); color: var(--ink); border-radius: var(--r); font-weight: 400; }
	.warn { color: var(--warn); }
	.toggle { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; cursor: pointer; }
	.toggle > span { display: flex; flex-direction: column; }
	.toggle small { font-size: 13px; color: var(--muted); }
	.small { font-size: 13px; margin: 10px 2px 0; }
</style>
