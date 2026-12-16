/**
 * Cloudflare Pages Function: proxies /api/* to the origin server (e.g. a Hugging Face Space).
 * UNTESTED against a deployed origin (see docs/DEPLOY-CLOUDFLARE-PAGES.md).
 * Set the Pages environment variable ORIGIN_URL (plain variable), e.g. https://user-notes-jpg.hf.space
 */
interface Env {
  ORIGIN_URL?: string;
}

// Hop-by-hop / platform headers that must not be forwarded.
const DROP_REQUEST = [
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'cf-connecting-ip',
  'x-forwarded-for',
  'x-real-ip',
  'forwarded',
  'cookie',
];

export const onRequest = async ({
  request,
  env,
}: {
  request: Request;
  env: Env;
}): Promise<Response> => {
  const origin = env.ORIGIN_URL?.trim().replace(/\/+$/, '');
  if (!origin || !/^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(origin)) {
    return Response.json(
      { error: { code: 'PROXY_NOT_CONFIGURED', message: 'The server address is not set up yet.' } },
      { status: 503 },
    );
  }
  const url = new URL(request.url);
  const target = origin + url.pathname + url.search;

  const headers = new Headers(request.headers);
  for (const h of DROP_REQUEST) headers.delete(h);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) headers.set('X-Forwarded-For', ip);

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      // Streamed through, never buffered in the Function.
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
      // @ts-expect-error `duplex` is required by the runtime for streaming request bodies.
      duplex: hasBody ? 'half' : undefined,
    });
  } catch {
    return Response.json(
      {
        error: {
          code: 'UPSTREAM_UNREACHABLE',
          message: 'The server is waking up or unavailable. Please try again in a minute.',
        },
      },
      { status: 502 },
    );
  }
  // Status, Content-Disposition, Retry-After, etc. pass through unchanged; the body is streamed.
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: upstream.headers,
  });
};
