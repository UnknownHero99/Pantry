import { scanners } from '$lib/server/devices.js';
import { places } from '$lib/server/inventory.js';
import { firmware } from '$lib/server/firmware.js';

export function load() {
	return { scanners: scanners(), places: places().map((p) => p.path), firmware: firmware() };
}
