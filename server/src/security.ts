import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type RequestHandler, type Router } from 'express';
import helmet from 'helmet';

/**
 * Security headers for every response (D82). The CSP is written for the built SPA: everything
 * comes from our own origin, no inline script or style, no eval.
 *
 * - img-src blob: data:   page thumbnails are object URLs; Vite may inline tiny assets.
 * - worker-src 'self'     the pdf.js worker is a bundled same-origin file.
 * - font-src 'self' data: Geist and Instrument Serif are bundled by @fontsource (no CDN).
 * - frame-ancestors 'none' + X-Frame-Options DENY: no clickjacking.
 *
 * The Vite DEV server (port 5173) doesn't send these headers (HMR needs inline scripts); the
 * production build served by this server does, and the e2e suite runs against it.
 */
export const CONTENT_SECURITY_POLICY = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'blob:', 'data:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'"],
  'worker-src': ["'self'"],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'frame-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
} as const;

export const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), ' +
  'magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=()';

export function securityHeaders(): RequestHandler[] {
  return [
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: Object.fromEntries(
          Object.entries(CONTENT_SECURITY_POLICY).map(([k, v]) => [k, [...v]]),
        ),
      },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      referrerPolicy: { policy: 'no-referrer' },
      frameguard: { action: 'deny' },
      // HSTS only matters over HTTPS (the host terminates TLS); browsers ignore it on http://.
      strictTransportSecurity: { maxAge: 15_552_000, includeSubDomains: true },
    }),
    (_req, res, next) => {
      res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
      next();
    },
  ];
}

/** Default location of the built client: <repo>/client/dist (from server/src or server/dist). */
export function defaultClientDist(): string {
  return fileURLToPath(new URL('../../client/dist/', import.meta.url));
}

/**
 * Serves the built SPA (Phase 9/10: one process serves API + app). Hashed files under /assets
 * are cached for a year (immutable); index.html is always revalidated; unknown non-API paths
 * without a file extension get index.html (client-side routing). Returns null when the build
 * doesn't exist (dev: Vite serves the client).
 */
export function clientRouter(dir: string): Router | null {
  const root = path.resolve(dir);
  const indexFile = path.join(root, 'index.html');
  if (!existsSync(indexFile)) return null;
  const router = express.Router();
  router.use(
    express.static(root, {
      index: false,
      dotfiles: 'ignore',
      fallthrough: true,
      setHeaders: (res, filePath) => {
        const rel = path.relative(root, filePath).split(path.sep).join('/');
        if (rel.startsWith('assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (rel === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    }),
  );
  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/') || req.path === '/api') return next();
    if (path.posix.extname(req.path)) return next(); // a missing file: 404, not the app
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });
  return router;
}
