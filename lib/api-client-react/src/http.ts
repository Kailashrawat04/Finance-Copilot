export let sessionToken: () => Promise<string | null> = async () => null;
export function setSessionToken(get: typeof sessionToken) {
  sessionToken = get;
}
export async function request<T>(
  url: string,
  options: RequestInit,
): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    throw Error("Offline. Reconnect before continuing.");
  const token = await sessionToken();
  const headers = new Headers(options.headers);
  if (
    options.method &&
    options.method !== "GET" &&
    !headers.has("Idempotency-Key")
  )
    headers.set("Idempotency-Key", crypto.randomUUID());
  if (import.meta.env?.MODE === "sandbox")
    headers.set(
      "X-Demo-Profile",
      sessionStorage.getItem("demoProfile") === "B" ? "B" : "A",
    );
  if (token) headers.set("Authorization", "Bearer " + token);
  if (options.body) headers.set("Content-Type", "application/json");
  const send = () =>
    fetch(url, {
      ...options,
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(22500)])
        : AbortSignal.timeout(22500),
      headers,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    });
  let res: Response;
  const replay =
    headers.has("Idempotency-Key") &&
    url.startsWith("/api/finance/") &&
    !url.endsWith("/assistant");
  try {
    res = await send();
  } catch (e) {
    if (!replay || options.signal?.aborted) throw e;
    await new Promise((r) => setTimeout(r, 350));
    res = await send();
  }
  if (res.status === 401 && url.startsWith("/api/finance/"))
    window.dispatchEvent(new Event("finance:expired"));
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw new Error(
      data?.message || "Could not reach your workspace. Please try again.",
    );
  return data as T;
}
