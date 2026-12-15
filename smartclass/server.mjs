/* ==========================================================================
   Smart Class — zero-dependency static server.
   Binds 0.0.0.0 so the sandbox preview proxy can reach it.  The app is fully
   offline: all data lives in localStorage and the service worker caches the
   shell.  Nothing is sent anywhere.
   ========================================================================== */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3200);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors *",
  'Service-Worker-Allowed': '/',
};

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': MIME['.json'],
    'Content-Length': Buffer.byteLength(body),
    ...HEADERS,
  });
  res.end(body);
}

async function serve(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return json(res, 400, { error: 'Bad path' }); }
  if (rel.includes('\0')) return json(res, 400, { error: 'Bad path' });
  if (rel === '/' || rel === '') rel = '/index.html';
  let target = path.resolve(ROOT, '.' + rel);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return json(res, 403, { error: 'Forbidden' });
  let stat;
  try { stat = await fsp.stat(target); } catch { return json(res, 404, { error: 'Not found' }); }
  if (stat.isDirectory()) {
    // allow /dist/ style folders that ship their own index.html
    const idx = path.join(target, 'index.html');
    try {
      const s2 = await fsp.stat(idx);
      if (s2.isFile()) { stat = s2; target = idx; } else return json(res, 404, { error: 'Not found' });
    } catch { return json(res, 404, { error: 'Not found' }); }
  }
  if (!stat.isFile()) return json(res, 404, { error: 'Not found' });
  const ext = path.extname(target).toLowerCase();
  const headers = { ...HEADERS };
  delete headers['Service-Worker-Allowed'];
  if (ext === '.js' || ext === '.mjs') headers['Service-Worker-Allowed'] = '/';
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': ['.html', '.js', '.css', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=3600',
    ...headers,
  });
  fs.createReadStream(target).pipe(res);
}

/* ----------------------- build downloads (attachment) ---------------------- */

const DIST = path.join(ROOT, 'dist');

function sendAttachment(res, filePath, downloadName) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      return json(res, 404, {
        error: 'Build not found',
        hint: 'Run `npm run build` inside smartclass/ first, then retry the download.',
      });
    }
    res.writeHead(200, {
      'Content-Type': downloadName.endsWith('.zip') ? 'application/zip' : 'text/html; charset=utf-8',
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename="${downloadName}"`,
      'Cache-Control': 'no-cache',
      ...HEADERS,
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try { pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname; }
  catch { return json(res, 400, { error: 'Bad request' }); }
  try {
    if (pathname === '/api/health') return json(res, 200, { ok: true, service: 'smart-class', version: '1.0.0' });
    if (pathname === '/download') {
      return sendAttachment(res, path.join(DIST, 'smart-class.zip'), 'smart-class.zip');
    }
    if (pathname === '/download/single') {
      return sendAttachment(res, path.join(DIST, 'smart-class-standalone.html'), 'smart-class-standalone.html');
    }
    if (pathname === '/download/status') {
      const zip = path.join(DIST, 'smart-class.zip');
      const single = path.join(DIST, 'smart-class-standalone.html');
      const size = (p) => { try { return fs.statSync(p).size; } catch { return null; } };
      return json(res, 200, {
        built: size(zip) != null,
        zip: { url: '/download', bytes: size(zip) },
        single: { url: '/download/single', bytes: size(single) },
      });
    }
    if (pathname.startsWith('/api/') || pathname.startsWith('/download')) {
      return json(res, 404, { error: 'Unknown route' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
    return await serve(req, res, pathname);
  } catch {
    if (!res.headersSent) json(res, 500, { error: 'Internal server error' });
    else if (!res.writableEnded) res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Smart Class running at http://${HOST}:${PORT}`);
});
