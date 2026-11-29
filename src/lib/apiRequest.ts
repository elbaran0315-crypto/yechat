// Plain `fetch` only rejects on network failure — a 409/500 still resolves, which is how
// failed saves used to look successful. This throws on any non-2xx response instead,
// carrying the server's own `{ error }` message when it sent one.
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly serverMessage: string | null,
  ) {
    super(message);
  }
}

export async function apiRequest<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let serverMessage: string | null = null;
    try {
      const body = await res.json();
      if (typeof body?.error === 'string') serverMessage = body.error;
    } catch {
      // Non-JSON error body (e.g. an HTML error page) — fall back to the caller's message.
    }
    throw new ApiError(`${init?.method ?? 'GET'} ${url} failed with ${res.status}`, res.status, serverMessage);
  }
  return res.json() as Promise<T>;
}
