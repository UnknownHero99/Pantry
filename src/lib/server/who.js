import { AsyncLocalStorage } from 'node:async_hooks';

/*
 * Who is doing what this request does: the signed-in person's name, or the device
 * token's ("Wall scanner", "Home Assistant"). Set once per request in hooks.server.js,
 * read by logEvent, so History can say who took the last milk without every
 * function passing it along.
 */
const store = (globalThis.__pantryWho ??= new AsyncLocalStorage());

export function runAs(who, fn) {
	return store.run({ who }, fn);
}

/** The person or device behind the current request, or null (background work). */
export function currentWho() {
	return store.getStore()?.who ?? null;
}
