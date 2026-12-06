<script>
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import Camera from '$lib/Camera.svelte';

	let { data } = $props();
	const b = $derived(data.brief);
	let last = $state(null);
	let busy = $state(false);
	let err = $state('');

	const todo = $derived(data.rows.filter((r) => r.expected > 0 && !r.checked));
	const checked = $derived(
		data.rows.filter((r) => r.checked || r.expected === 0).sort((x, y) => (y.touched ?? '').localeCompare(x.touched ?? ''))
	);

	async function api(path, body) {
		err = '';
		busy = true;
		try {
			const res = await fetch(`/api/count/${b.id}/${path}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body)
			});
			if (res.status === 401) window.location.href = `/login?next=/stocktake/${b.id}`;
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const r = await res.json();
			if (r.status === 'error') err = `${r.title}${r.detail ? ': ' + r.detail : ''}`;
			else if (r.status === 'count') last = r;
			await invalidateAll();
		} catch (e) {
			err = `Didn't reach Pantry: ${e.message}`;
		} finally {
			busy = false;
		}
	}
	const onscan = (code) => api('scan', { code });
	const plus = (productId, by) => api('set', { product_id: productId, by });
	const none = (productId) => api('set', { product_id: productId, none: true });
	const diff = (r) => (r.counted === r.expected ? '✓' : r.counted > r.expected ? `+${r.counted - r.expected}` : `−${r.expected - r.counted}`);
</script>

<div class="band">
	<div class="top">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="var(--accent-text)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" /></svg>
		<b class="tag">COUNTING</b>
		<span class="where">{b.place}</span>
		<form method="POST" action="?/cancel" use:enhance onsubmit={(e) => confirm('Stop this count? Nothing changes.') || e.preventDefault()}>
			<button class="ghost stop">Stop</button>
		</form>
	</div>
	<div class="progress">
		<div class="bar"><span style="width: {b.total ? (b.checked / b.total) * 100 : 0}%"></span></div>
		{b.checked} of {b.total} checked
	</div>
</div>

<Camera {onscan} cooldown={1500} />

{#if err}<p class="note bad">{err}</p>{/if}

{#if last}
	<section class="last" class:new={last.is_new}>
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke={last.is_new ? 'var(--warn)' : 'var(--good)'} stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
		<span style="flex: 1; min-width: 0">
			<b>{last.is_new ? 'New barcode' : last.title}</b>
			<span class="muted">{last.is_new ? 'Added to the inbox to name' : `${last.expected} expected here`}</span>
		</span>
		<span class="n">{last.counted}</span>
		{#if last.item_id == null}
			<span class="pm">
				<button aria-label="One more" onclick={() => plus(last.product_id, 1)}>+</button>
				<button aria-label="One fewer" onclick={() => plus(last.product_id, -1)}>−</button>
			</span>
		{/if}
	</section>
{/if}

{#if todo.length}
	<div class="caps"><span>Not checked yet · {todo.length}</span></div>
	<div class="panel list">
		{#each todo as r (r.key)}
			<div class="line">
				<span class="nm">{r.name}</span>
				<span class="muted">{r.expected} expected</span>
				{#if r.item_id == null}<button class="ghost small" onclick={() => none(r.product_id)}>None here</button>{/if}
			</div>
		{/each}
	</div>
{/if}

{#if checked.length}
	<div class="caps"><span>Checked · {checked.length}</span></div>
	<div class="panel list">
		{#each checked as r (r.key)}
			<div class="line">
				<span class="nm">{r.name}{#if r.elsewhere && r.counted > r.expected}<small>also listed elsewhere</small>{/if}</span>
				<b class:ok={r.counted === r.expected} class:off={r.counted !== r.expected}>{r.counted}</b>
				<span class="muted of">of {r.expected} · {diff(r)}</span>
				{#if r.item_id == null}
					<span class="pm small">
						<button aria-label="One more {r.name}" onclick={() => plus(r.product_id, 1)}>+</button>
						<button aria-label="One fewer {r.name}" onclick={() => plus(r.product_id, -1)}>−</button>
					</span>
				{/if}
			</div>
		{/each}
	</div>
{/if}

<form method="POST" action="?/wall" use:enhance class="panel wall">
	<input type="hidden" name="on" value={b.wall ? '0' : '1'} />
	<span style="flex: 1">{b.wall ? 'The wall scanner counts too' : 'The wall scanner works as usual'}</span>
	<button class="ghost" style="width: auto; padding: 0 14px">{b.wall ? 'Leave it out' : 'Let it count'}</button>
</form>

<div class="finish">
	<a class="btn" href="/stocktake/{b.id}/review">Finish · see what’s different</a>
</div>

<style>
	.band { background: var(--surface); border-radius: var(--r); padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
	.top { display: flex; align-items: center; gap: 10px; }
	.tag { color: var(--accent-text); letter-spacing: 1px; font-size: 15px; }
	.where { flex: 1; color: var(--ink-2); }
	.stop { width: auto; min-height: 36px; padding: 0 12px; font-size: 14px; }
	.progress { display: flex; align-items: center; gap: 10px; font-size: 14px; color: var(--muted); }
	.bar { flex: 1; height: 6px; border-radius: 3px; background: var(--surface-3); }
	.bar span { display: block; height: 6px; border-radius: 3px; background: var(--accent-text); transition: width 0.25s; }
	.last { display: flex; align-items: center; gap: 10px; margin-top: 12px; background: var(--surface); box-shadow: inset 0 0 0 2px var(--good); border-radius: 14px; padding: 10px 12px; }
	.last.new { box-shadow: inset 0 0 0 2px var(--warn); }
	.last b, .last .muted { display: block; }
	.last .muted { font-size: 13px; }
	.n { font-size: 28px; font-weight: 700; }
	.pm { display: flex; flex-direction: column; gap: 4px; }
	.pm button { width: 40px; min-height: 28px; height: 28px; padding: 0; border-radius: 8px; background: var(--surface-3); color: var(--ink); font-size: 18px; font-weight: 700; }
	.pm.small { flex-direction: row; }
	.pm.small button { width: 34px; }
	.list { padding: 2px 14px; }
	.line { display: flex; align-items: center; gap: 10px; min-height: 50px; border-bottom: 1px solid var(--surface-2); }
	.line:last-child { border-bottom: 0; }
	.line .nm { flex: 1; min-width: 0; }
	.line .nm small { display: block; font-size: 12px; color: var(--muted); }
	.line .muted { font-size: 14px; }
	.of { min-width: 64px; text-align: right; }
	.ok { color: var(--good); }
	.off { color: var(--warn); }
	button.small { width: auto; min-height: 34px; padding: 0 10px; font-size: 13px; }
	.wall { display: flex; align-items: center; gap: 12px; margin-top: 14px; }
	.finish { position: sticky; bottom: calc(84px + env(safe-area-inset-bottom)); padding: 12px 0 4px; background: var(--bg); }
	.finish .btn { width: 100%; }
</style>
