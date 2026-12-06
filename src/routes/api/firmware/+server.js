import { error, json } from '@sveltejs/kit';
import { saveFirmware, firmware } from '$lib/server/firmware.js';

/** GET: what's uploaded. POST: a new firmware.ota.bin (the raw file, or multipart "firmware"), admins only. */
export function GET({ locals }) {
	if (!locals.user) error(403, 'Sign in');
	return json(firmware());
}

export async function POST({ request, locals }) {
	if (!locals.user?.admin) error(403, 'Only an admin can upload firmware');
	let buf;
	if ((request.headers.get('content-type') || '').startsWith('multipart/form-data')) {
		const file = (await request.formData()).get('firmware');
		buf = file && typeof file !== 'string' ? Buffer.from(await file.arrayBuffer()) : null;
	} else {
		buf = Buffer.from(await request.arrayBuffer());
	}
	try {
		return json(saveFirmware(buf));
	} catch (e) {
		error(400, e.message);
	}
}
