import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { fetchPublicLink } from '../node-link.mjs';
import { handleImport, handleTailor } from '../worker.mjs';

const types = {
  'index.html': 'text/html',
  'style.css': 'text/css',
  'default-resume.tex': 'text/plain',
  'app.mjs': 'text/javascript',
  'gemini.mjs': 'text/javascript',
  'history.mjs': 'text/javascript',
  'import.mjs': 'text/javascript',
  'jobs.mjs': 'text/javascript',
  'resume.mjs': 'text/javascript',
};

function authorized(header, password) {
  if (!header?.startsWith('Basic ') || header.length > 2048) return false;
  const credentials = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const hash = text => createHash('sha256').update(text).digest();
  return timingSafeEqual(hash(credentials), hash('resume:' + password));
}

export default async function gateway(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const password = process.env.DRESUME_ACCESS_PASSWORD;
  if (!password) {
    res.statusCode = 503;
    return res.end('Dynamic Resume is waiting for its server access configuration.');
  }
  if (!authorized(req.headers.authorization, password)) {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Dynamic Resume", charset="UTF-8"');
    return res.end('Sign in to Dynamic Resume.');
  }
  try {
    const url = new URL(req.url, 'https://' + req.headers.host);
    const route = url.searchParams.get('asset') ?? (url.pathname.slice(1) || 'index.html');
    if (route === 'tailor' || route === 'import-job') {
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const raw = req.body;
      const body = raw !== undefined && raw !== null
        ? (typeof raw === 'string' || Buffer.isBuffer(raw) ? raw : JSON.stringify(raw))
        : Readable.toWeb(req);
      const request = new Request(url, {
        method: req.method, headers: req.headers, ...(hasBody ? { body, duplex: 'half' } : {}),
      });
      const result = route === 'tailor' ? await handleTailor(request, process.env) : await handleImport(request, fetchPublicLink);
      res.writeHead(result.status, Object.fromEntries(result.headers)).end(await result.text());
      return;
    }
    if (!Object.hasOwn(types, route)) { res.statusCode = 404; return res.end('Page not found.'); }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
    const source = route === 'default-resume.tex' && process.env.DRESUME_TEMPLATE_BASE64
      ? Buffer.from(process.env.DRESUME_TEMPLATE_BASE64, 'base64')
      : await readFile(new URL('../dist/' + route, import.meta.url));
    res.setHeader('Content-Type', types[route] + '; charset=utf-8');
    return res.end(req.method === 'HEAD' ? undefined : source);
  } catch {
    res.statusCode = 500;
    return res.end('Dynamic Resume could not complete this request.');
  }
}
