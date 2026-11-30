import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { loadEnvFile } from 'node:process';
import { handleImport, handleTailor } from './worker.mjs';
import { fetchPublicLink } from './node-link.mjs';

try {
  loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const root = fileURLToPath(new URL('./dist', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.tex': 'text/plain; charset=utf-8',
};
const port = Number(process.env.DYNAMIC_RESUME_PORT || 4176);

createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (path === '/api/tailor' || path === '/api/import-job') {
      const url = 'http://' + request.headers.host + path;
      const hasBody = !['GET', 'HEAD'].includes(request.method);
      const workerRequest = new Request(url, {
        method: request.method, headers: request.headers,
        ...(hasBody ? { body: Readable.toWeb(request), duplex: 'half' } : {}),
      });
      const result = path === '/api/tailor' ? await handleTailor(workerRequest, process.env) :
        await handleImport(workerRequest, fetchPublicLink);
      response.writeHead(result.status, Object.fromEntries(result.headers)).end(await result.text());
      return;
    }
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + sep) || !types[extname(file)]) {
      response.writeHead(404).end();
      return;
    }
    const body = await readFile(file);
    response.writeHead(200, { 'Content-Type': types[extname(file)], 'X-Content-Type-Options': 'nosniff' }).end(body);
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => process.stdout.write('Dynamic Resume: http://127.0.0.1:' + port + '\n'));
