<script>
	/*
	 * A wall scanner's settings, saved to the server as they change; the scanner
	 * picks them up at its next check-in (15 s). Used on Wall scanner and Settings.
	 */
	let { sc, places } = $props();

	// What shows: the server's settings, overlaid by changes still on their way.
	let local = $state({});
	let error = $state('');
	const val = (sc, k) => local[sc.id]?.[k] ?? sc.settings[k];
	// Fresh data from the server (it changed, or the scanner reported): it wins.
	$effect(() => {
		sc.settings;
		local = {};
	});

	async function set(sc, key, value) {
		local = { ...local, [sc.id]: { ...local[sc.id], [key]: value } };
		error = '';
		try {
			const res = await fetch(`/api/scanners/${sc.id}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ settings: { [key]: value } })
			});
			if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `HTTP ${res.status}`);
		} catch (e) {
			error = `Didn't save: ${e.message}`;
		}
	}

	const SLEEP = [[30, '30 s'], [60, '1 min'], [120, '2 min'], [300, '5 min']];
	const MODES = [['Auto', 'Auto'], ['Sensing', 'On sight'], ['Continuous', 'Always']];
	const MODE_SUB = {
		Auto: 'All the time while the screen is on; on sight while it’s dimmed.',
		Sensing: 'Its light stays off until something comes in front.',
		Continuous: 'Light always on; a code held there is read twice a second.'
	};
	const SENS = ['Low', 'Medium', 'High'];
	const hours = Array.from({ length: 24 }, (_, h) => h);
	const hh = (h) => `${String(h).padStart(2, '0')}:00`;
	const placeOptions = (sc) => (places.includes(val(sc, 'location')) ? places : [val(sc, 'location'), ...places]);
</script>

{#if error}<p class="note bad">{error}</p>{/if}

	<div class="caps"><span>Screen &amp; sound</span></div>
	<section class="panel group">
		<div class="item">
			<div class="line"><label for="b{sc.id}">Brightness</label><b>{val(sc, 'brightness')} %</b></div>
			<input id="b{sc.id}" type="range" min="10" max="100" step="5" value={val(sc, 'brightness')}
				oninput={(e) => (local = { ...local, [sc.id]: { ...local[sc.id], brightness: +e.currentTarget.value } })}
				onchange={(e) => set(sc, 'brightness', +e.currentTarget.value)} />
		</div>
		<div class="item">
			<span>Dims after</span>
			<div class="seg" role="radiogroup" aria-label="Dims after">
				{#each SLEEP as [s, label]}
					<button type="button" class:on={val(sc, 'sleep_after') === s} onclick={() => set(sc, 'sleep_after', s)}>{label}</button>
				{/each}
			</div>
		</div>
		<div class="item">
			<div class="line"><label for="v{sc.id}">Volume</label><b>{val(sc, 'volume')} %</b></div>
			<input id="v{sc.id}" type="range" min="0" max="100" step="5" value={val(sc, 'volume')}
				oninput={(e) => (local = { ...local, [sc.id]: { ...local[sc.id], volume: +e.currentTarget.value } })}
				onchange={(e) => set(sc, 'volume', +e.currentTarget.value)} />
		</div>
		<label class="item toggle">
			<span><span>Scanner beeps on a read</span><small>Off: the speaker plays each result’s own sound</small></span>
			<input type="checkbox" role="switch" checked={val(sc, 'scanner_beeps')} onchange={(e) => set(sc, 'scanner_beeps', e.currentTarget.checked)} />
		</label>
	</section>

	<div class="caps"><span>Scanner</span></div>
	<section class="panel group">
		<div class="item">
			<span>Reads</span>
			<div class="seg" role="radiogroup" aria-label="Reads">
				{#each MODES as [m, label]}
					<button type="button" class:on={val(sc, 'scan_mode') === m} onclick={() => set(sc, 'scan_mode', m)}>{label}</button>
				{/each}
			</div>
			<small>{MODE_SUB[val(sc, 'scan_mode')]}</small>
		</div>
		<div class="item">
			<span>Sensitivity</span>
			<div class="seg" role="radiogroup" aria-label="Sensitivity">
				{#each SENS as s}
					<button type="button" class:on={val(sc, 'sensitivity') === s} onclick={() => set(sc, 'sensitivity', s)}>{s}</button>
				{/each}
			</div>
		</div>
		<div class="item">
			<label for="l{sc.id}">Hangs in</label>
			<select id="l{sc.id}" value={val(sc, 'location')} onchange={(e) => set(sc, 'location', e.currentTarget.value)}>
				{#each placeOptions(sc) as p}<option value={p}>{p}</option>{/each}
			</select>
			<small>New things go here; known ones to their own place.</small>
		</div>
	</section>

	<div class="caps"><span>Night</span></div>
	<section class="panel group">
		<div class="item two">
			<div><label for="f{sc.id}">From</label>
				<select id="f{sc.id}" value={val(sc, 'night_from')} onchange={(e) => set(sc, 'night_from', +e.currentTarget.value)}>
					{#each hours as h}<option value={h}>{hh(h)}</option>{/each}
				</select></div>
			<div><label for="u{sc.id}">Until</label>
				<select id="u{sc.id}" value={val(sc, 'night_until')} onchange={(e) => set(sc, 'night_until', +e.currentTarget.value)}>
					{#each hours as h}<option value={h}>{hh(h)}</option>{/each}
				</select></div>
		</div>
		<small>The screen shows a dim clock and the scanner sleeps; a tap wakes both.</small>
	</section>


<style>
	.group { display: flex; flex-direction: column; padding: 4px 16px; }
	.item { display: flex; flex-direction: column; gap: 8px; padding: 12px 0; border-bottom: 1px solid var(--surface-2); }
	.item:last-child { border-bottom: 0; }
	.item .seg { background: var(--surface-2); }
	.line { display: flex; justify-content: space-between; }
	input[type='range'] { width: 100%; accent-color: var(--accent); }
	small { font-size: 13px; color: var(--muted); }
	.toggle { flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; cursor: pointer; }
	.toggle > span { display: flex; flex-direction: column; }
	.two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
	.two > div { display: flex; flex-direction: column; gap: 6px; }
</style>
