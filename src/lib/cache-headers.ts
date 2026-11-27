/**
 * Pages are rendered for one signed-in person (spec 12 B3: the server reads the session from the
 * cookie into the HTML — their role, name, demo clock). Neither a browser nor a shared cache may
 * keep or reuse them: every HTML page and every server-function answer that doesn't set its own
 * Cache-Control is sent `private, no-store`, and varies on Cookie. Static files and the API
 * routes (which already send `no-store`) are left as they are.
 */
export const PRIVATE_NO_STORE = "private, no-store";

export function needsPrivateCaching(request: Request, response: Response): boolean {
  if (response.headers.has("cache-control")) return false;
  const type = response.headers.get("content-type") ?? "";
  const path = new URL(request.url).pathname;
  return type.includes("text/html") || path.startsWith("/_serverFn");
}

/** The response, made private and uncacheable when it needs to be (see above). */
export function withPrivateCaching(request: Request, response: Response): Response {
  if (!needsPrivateCaching(request, response)) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", PRIVATE_NO_STORE);
  const vary = headers.get("vary");
  if (!vary || !/\bcookie\b/i.test(vary)) headers.set("vary", vary ? `${vary}, Cookie` : "Cookie");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
