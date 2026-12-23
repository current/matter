import { fetch as expoFetch } from "expo/fetch";

const requests = new WeakMap<Response, AbortController>();

// Matter's event streams carry a ping every 20 s: this long with nothing at all and one is dead.
const SILENCE_MS = 60_000;

/**
 * `expo/fetch` whose response {@link closeResponse} can end. Cancelling a body there only drops
 * its bytes: the connection stays open until the request is aborted, and iOS allows six per host.
 */
export async function closableFetch(
  url: string,
  init: NonNullable<Parameters<typeof expoFetch>[1]> & { readonly signal: AbortSignal },
): Promise<Response> {
  const request = new AbortController();
  const abort = () => request.abort();
  if (init.signal.aborted) abort();
  else init.signal.addEventListener("abort", abort, { once: true });
  request.signal.addEventListener("abort", () => init.signal.removeEventListener("abort", abort), {
    once: true,
  });
  try {
    const response = (await expoFetch(url, {
      ...init,
      signal: request.signal,
    })) as unknown as Response;
    requests.set(response, request);
    return response;
  } catch (error) {
    abort();
    throw error;
  }
}

/** Ends a response's request, read or not, and frees its connection. */
export function closeResponse(response: Response) {
  requests.get(response)?.abort();
}

/**
 * Hands over an event stream's text until it ends, goes silent or `signal` aborts, and throws when
 * the connection breaks. However it stops, the connection is closed.
 */
export async function readEventStream(
  response: Response,
  signal: AbortSignal,
  onText: (text: string) => void,
) {
  let closed = false;
  const close = () => {
    closed = true;
    closeResponse(response);
  };
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted) close();
  const decoder = new TextDecoder();
  try {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("no_stream");
    for (;;) {
      const silent = setTimeout(close, SILENCE_MS);
      const { done, value } = await reader.read().finally(() => clearTimeout(silent));
      if (done) return;
      onText(decoder.decode(value, { stream: true }));
    }
  } catch (error) {
    if (!closed) throw error;
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}
