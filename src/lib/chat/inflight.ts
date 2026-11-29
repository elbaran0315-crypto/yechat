// Which conversations have an answer being generated right now. The app runs as a single
// container, so memory is enough. Kept on globalThis because Next bundles each route
// separately and a plain module variable would not be shared between them.
const store = globalThis as typeof globalThis & { __yechatInFlight?: Map<string, string> };
const inFlight = (store.__yechatInFlight ??= new Map<string, string>()); // key → owner email

// At most this many answers per person at once: a stuck retry loop or several tabs can't
// fan out into a pile of parallel paid calls.
const MAX_PER_USER = 3;

export function tryBegin(key: string, email: string): 'ok' | 'busy' | 'too_many' {
  if (inFlight.has(key)) return 'busy';
  let mine = 0;
  for (const owner of inFlight.values()) if (owner === email) mine += 1;
  if (mine >= MAX_PER_USER) return 'too_many';
  inFlight.set(key, email);
  return 'ok';
}

export function end(key: string): void {
  inFlight.delete(key);
}

export function isBusy(key: string): boolean {
  return inFlight.has(key);
}
