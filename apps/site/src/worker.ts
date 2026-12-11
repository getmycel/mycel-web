/**
 * getmycel.dev's Worker: static assets, plus `/download/<anything>`, which
 * redirects to the latest GitHub release's page (older links named a file per
 * platform; the page lists every file).
 */

const releases = "https://github.com/getmycel/mycel/releases/latest";

export default {
  async fetch(request: Request, env: { ASSETS: Fetcher }): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/download" || pathname.startsWith("/download/")) {
      return new Response(null, { status: 302, headers: { location: releases, "cache-control": "public, max-age=300" } });
    }
    return env.ASSETS.fetch(request);
  },
};
