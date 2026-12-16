# Optional free front: Cloudflare Pages + Function proxy

**This layer is optional.** The server (Docker image) already serves the app and the API. Pages only adds a
`*.pages.dev` address in front. notes.jpg cannot run *on* Workers/Pages (sharp, pdfkit/fontkit, worker threads).

## Design
Pages serves the built client (`client/dist`). `functions/api/[[path]].ts` proxies every `/api/*` request to the
server named by `ORIGIN_URL`: request bodies and responses are streamed (not buffered), status, `Content-Disposition`
and `Retry-After` pass through, and the client IP from `CF-Connecting-IP` is sent as `X-Forwarded-For`
(set the server's `TRUST_PROXY=2`: Pages hop + your host's proxy, adjust to your host; wrong values make
per-IP limits see the wrong address). Config: `wrangler.toml`, `client/public/_headers`.

## Limits (official docs, read 2026-12-16)
- Pages Free (https://developers.cloudflare.com/pages/platform/limits/): 20,000 files per site, **25 MiB max per
  static asset**, 500 builds per month. Function requests count toward the Workers quota.
- Workers Free (https://developers.cloudflare.com/workers/platform/limits/): **request body 100 MB** (from the
  domain's Cloudflare plan), **10 ms CPU time per request** (waiting on `fetch` does not count), 50 subrequests,
  **100,000 requests per day**; no response-size limit from Workers (CDN cache limits are separate).
- Consequences: the proxy does almost no CPU work (streaming), so 10 ms should hold; I could not verify that on the
  real platform. Uploads above 100 MB fail, but our default `MAX_UPLOAD_MB` is 50. A notes.jpg download carries
  all original photos (the largest allowed is bigger than a typical one), passes as a stream and is not limited by
  Cloudflare. 100,000 requests/day is far above the quotas of the server itself.
- Not verified: how Cloudflare treats a long (up to ~15 s or more) AI request through a free Function. Wall-clock
  duration is not listed on the limits page as a free-plan cap but treat it as a risk.

## Setup (no paid features)
1. Deploy the server somewhere first (a public https URL).
2. Cloudflare dashboard > Workers & Pages > Create > Pages > Connect to Git (or upload). Build command
   `npm run build`, output directory `client/dist`.
3. Settings > Variables: `ORIGIN_URL` = `https://your-server.example` (no trailing slash).
4. On the server set `TRUST_PROXY` as above. Do not put the Gemini key in Cloudflare; it stays on the server.

## Test status
- `npx wrangler pages dev client/dist --persist-to <short path> --binding ORIGIN_URL=http://localhost:PORT` (no
  login) **ran** on this machine against a local production server: `/api/health` 200, a notes.jpg export through
  the proxy returned 200 with the original `Content-Disposition` and byte-identical output, unknown API path stayed
  404, `/about` served the SPA. (Needed `--persist-to` with a short path: the default path inside this deep
  checkout made workerd fail with SQLITE_CANTOPEN.)
- **Untested:** a real Cloudflare deployment, `CF-Connecting-IP` forwarding (local wrangler sends no such header),
  free-plan limit enforcement, very large uploads through the proxy (a 30 MB random file reached the server and was
  rejected there with 415, as intended).
