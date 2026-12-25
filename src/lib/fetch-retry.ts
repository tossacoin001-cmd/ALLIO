// Ask again when a request drops or the server stumbles, so one lost packet on
// a slow connection does not reach the person as an error. Reads only (GET):
// never use it for something that must happen once.
const DELAYS = [700, 2000, 4000]
type Options = { delays?: number[]; wait?: (ms: number) => Promise<void>; fetcher?: typeof fetch }

export async function fetchRetry(url: string, init?: RequestInit, { delays = DELAYS, wait = (ms) => new Promise((r) => setTimeout(r, ms)), fetcher = fetch }: Options = {}): Promise<Response> {
  for (let i = 0; ; i++) {
    const last = i >= delays.length
    try {
      const res = await fetcher(url, init)
      if (res.status < 500 || last) return res
    } catch (e) {
      if (last || init?.signal?.aborted) throw e
    }
    await wait(delays[i])
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  }
}
