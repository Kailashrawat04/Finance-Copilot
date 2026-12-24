export let sessionToken: () => Promise<string | null> = async () => null;
export function setSessionToken(get: typeof sessionToken) {
  sessionToken = get;
}
export async function request<T>(
  url: string,
  options: RequestInit,
): Promise<T> {
  const token = await sessionToken();
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  if (options.body) headers.set("Content-Type", "application/json");
  const res = await fetch(url, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw new Error(
      data?.message || "Could not reach your workspace. Please try again.",
    );
  return data as T;
}
