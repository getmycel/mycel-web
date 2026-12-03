const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Wraps a host check so it also refuses `pageHost`, the host the app itself
 * is served from. Framed inside OpenCloud the bundled editor shares
 * OpenCloud's origin, and a document's `request()` mustn't reach its API.
 * Loopback pages are exempt, so development servers can still be reached.
 */
export function refusingOwnHost(pageHost: string, allows: (host: string) => boolean): (host: string) => boolean {
  const own = pageHost.toLowerCase();
  if (LOOPBACK.has(own)) return allows;
  return (host) => host.toLowerCase() !== own && allows(host);
}
