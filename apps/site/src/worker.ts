/**
 * getmycel.dev's Worker: static assets, plus `/download/<anything>`, which
 * points at the landing page's desktop app section while the desktop app has
 * no release (older links named a file per platform).
 */

export default {
  async fetch(request: Request, env: { ASSETS: Fetcher }): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/download" || url.pathname.startsWith("/download/")) {
      const location = new URL("/#download", url).toString();
      return new Response(null, { status: 302, headers: { location, "cache-control": "public, max-age=300" } });
    }
    return env.ASSETS.fetch(request);
  },
};
