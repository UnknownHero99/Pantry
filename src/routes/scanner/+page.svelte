<script>
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import ScannerSettings from '$lib/ScannerSettings.svelte';

	let { data } = $props();

	let error = $state('');
	let sent = $state('');

	async function post(id, body) {
		error = '';
		try {
			const res = await fetch(`/api/scanners/${id}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body)
			});
			if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `HTTP ${res.status}`);
		} catch (e) {
			error = `Didn't save: ${e.message}`;
		}
	}
	async function command(sc, cmd) {
		await post(sc.id, { command: cmd });
		if (!error) {
			sent = cmd;
			setTimeout(() => sent === cmd && (sent = ''), 4000);
		}
	}

	// Firmware: upload a firmware.ota.bin, then the scanner downloads and installs it.
	let fwFile = $state(null);
	let fwBusy = $state(false);
	let fwMsg = $state('');
	async function uploadFirmware() {
		if (!fwFile) return;
		fwBusy = true;
		fwMsg = '';
		try {
			const res = await fetch('/api/firmware', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: fwFile });
			if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `HTTP ${res.status}`);
			fwMsg = 'Uploaded.';
			fwFile = null;
			await invalidateAll();
		} catch (e) {
			fwMsg = `Didn't take it: ${e.message}`;
		} finally {
			fwBusy = false;
		}
	}
	const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
	function when(iso) {
		const d = new Date(iso);
		return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	}

	const signal = (rssi) =>
		rssi == null ? { text: '—', cls: '' } : rssi >= -67 ? { text: `${rssi} dBm · good`, cls: 'good' } : rssi >= -75 ? { text: `${rssi} dBm · fair`, cls: '' } : { text: `${rssi} dBm · weak`, cls: 'warn' };
	function uptime(s) {
		if (s == null) return '—';
		const m = Math.floor(s / 60);
		return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
	}
	function seen(ts) {
		if (!ts) return 'never';
		const s = Math.floor((Date.now() - Date.parse(ts.replace(' ', 'T') + 'Z')) / 1000);
		return s < 30 ? 'just now' : s < 3600 ? `${Math.floor(s / 60) || 1} min ago` : `${Math.floor(s / 3600)} h ago`;
	}
</script>

<a class="back" href="/more">
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
	More
</a>
<h1 class="page">Wall scanner</h1>

{#if error}<p class="note bad">{error}</p>{/if}

{#each data.scanners as sc (sc.id)}
	{@const st = sc.status}
	{@const sig = signal(st.rssi)}
	<section class="card status">
		<div class="head">
			<span class="dot" class:on={sc.online}></span>
			<b>{sc.online ? 'Online' : 'Offline'}</b>
			<span class="muted">· seen {seen(sc.seen_at)}{data.scanners.length > 1 ? ` · ${sc.name}` : ''}</span>
		</div>
		<dl>
			<div><dt>Wi-Fi</dt><dd class={sig.cls}>{sig.text}{st.ssid ? ` · ${st.ssid}` : ''}</dd></div>
			<div><dt>Last scan</dt><dd>{st.last_scan || '—'}</dd></div>
			<div><dt>Firmware</dt><dd>{st.firmware || '—'}</dd></div>
			<div><dt>Up for</dt><dd>{uptime(st.uptime)}</dd></div>
			<div class="wide"><dt>Address</dt><dd>{#if st.ip}<a href="http://{st.ip}/" target="_blank" rel="noopener">{st.ip}</a> <span class="muted">(its own page)</span>{:else}—{/if}</dd></div>
		</dl>
		<div class="actions">
			<button class="ghost" onclick={() => command(sc, 'beep')}>{sent === 'beep' ? 'Sent' : 'Beep it'}</button>
			<button class="ghost" onclick={() => confirm('Restart the wall scanner?') && command(sc, 'restart')}>{sent === 'restart' ? 'Sent' : 'Restart'}</button>
		</div>
	</section>

	<div class="caps"><span>Firmware</span></div>
	<section class="panel group fw">
		<div class="item">
			<div class="line"><span>On the scanner</span><b>{st.firmware || '—'}</b></div>
			{#if data.firmware}
				<div class="line"><span>Uploaded</span><span>{when(data.firmware.uploaded_at)} · {mb(data.firmware.size)}</span></div>
				{#if sc.current}
					<p class="ok">The scanner runs this one.</p>
				{:else if st.update === 'failed'}
					<p class="bad">The last install didn’t work; it kept the firmware it had. Try again, or flash it over USB.</p>
				{:else}
					<button onclick={() => confirm('Install the uploaded firmware on the wall scanner? It restarts, and is back in about a minute.') && command(sc, 'update')} disabled={!sc.online}>
						{sent === 'update' ? 'Sent: it installs within 15 seconds' : 'Install on the scanner'}
					</button>
					<small>{sc.online ? 'It downloads it from here, checks it and restarts.' : 'It installs once it’s online.'}</small>
				{/if}
			{:else}
				<small>No firmware uploaded yet.</small>
			{/if}
		</div>
		{#if page.data.user?.admin}
			<div class="item">
				<label for="fw{sc.id}">Upload firmware.ota.bin</label>
				<input id="fw{sc.id}" type="file" accept=".bin" onchange={(e) => (fwFile = e.currentTarget.files?.[0] ?? null)} />
				<button class="ghost" disabled={!fwFile || fwBusy} onclick={uploadFirmware}>{fwBusy ? 'Uploading…' : 'Upload'}</button>
				{#if fwMsg}<small>{fwMsg}</small>{/if}
				<small>Build it where secrets.yaml is: <code>esphome/tools/build-firmware.sh</code> prints the file to upload.</small>
			</div>
		{/if}
	</section>

	<ScannerSettings {sc} places={data.places} />

	<p class="muted foot">Saved here. The scanner picks changes up within 15 seconds, and what’s changed on its own screen shows up here. Wi-Fi is changed on the scanner itself.</p>
{:else}
	<section class="panel" style="margin-top: 14px">
		<b>No scanner has checked in yet</b>
		<p class="muted" style="margin: 4px 0 0">Flash the wall scanner with the current firmware; it shows up here within 15 seconds of starting.</p>
	</section>
{/each}

<style>
	.status .head { display: flex; align-items: center; justify-content: flex-start; gap: 8px; }
	.status .head > * { flex: none; width: auto; }
	.dot { width: 10px; height: 10px; border-radius: 5px; background: var(--muted); }
	.dot.on { background: var(--good); }
	dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; margin: 12px 0 0; }
	dl .wide { grid-column: 1 / -1; }
	dt { font-size: 12px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; color: var(--muted); }
	dd { margin: 0; overflow-wrap: anywhere; }
	dd.warn { color: var(--warn); }
	dd.good { color: var(--good); }
	.group { display: flex; flex-direction: column; padding: 4px 16px; }
	.item { display: flex; flex-direction: column; gap: 8px; padding: 12px 0; border-bottom: 1px solid var(--surface-2); }
	.item:last-child { border-bottom: 0; }
	.line { display: flex; justify-content: space-between; }
	small { font-size: 13px; color: var(--muted); }
	.foot { font-size: 13px; margin: 14px 2px 0; }
	.fw p { margin: 0; font-size: 14px; }
	.fw .ok { color: var(--good); }
	.fw .bad { color: var(--bad); }
	.fw input[type='file'] { font: inherit; font-size: 14px; color: var(--ink-2); }
	.fw code { font-size: 12px; }
</style>
