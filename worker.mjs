import { generateGemini, validateAiInput } from './dist/gemini.mjs';
import { readLink } from './link-import.mjs';

const assets = {}; // Replaced with embedded web assets by build-worker.mjs.

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function handleTailor(request, env) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Open this app to submit a resume.' }, 403);
  if (request.method !== 'POST') return json({ error: 'Use the Tailor with Gemini button.' }, 405);
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'Expected a JSON request.' }, 415);
  let input;
  try {
    const body = await request.text();
    if (body.length > 4 * 1024 * 1024) return json({ error: 'The resume or JD is too large.' }, 413);
    const payload = JSON.parse(body);
    input = validateAiInput(payload);
  } catch (error) {
    return json({ error: error instanceof SyntaxError ? 'Invalid request.' : error.message }, 400);
  }
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return json({ error: 'Gemini is not configured on this server.' }, 503);
  try {
    return json(await generateGemini(input, key));
  } catch (error) {
    const message = error.name === 'TimeoutError' ? 'Gemini timed out. Try again.' :
      /^Gemini /.test(error.message) ? error.message : 'Gemini could not be reached. Try again shortly.';
    return json({ error: message }, 502);
  }
}

export async function handleImport(request, transport) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Open Dynamic Resume to import a JD.' }, 403);
  if (request.method !== 'POST') return json({ error: 'Use the job link field.' }, 405);
  try {
    const body = await request.text();
    if (body.length > 8192) return json({ error: 'The job link is too long.' }, 413);
    const { url } = JSON.parse(body);
    if (typeof url !== 'string') return json({ error: 'Enter a public HTTPS job link.' }, 400);
    return json(await readLink(url, transport));
  } catch (error) {
    return json({ error: /^(?:Use |The |Could |This )/.test(error.message) ? error.message :
      'Could not read the job link. Open it and paste the JD text.' }, 422);
  }
}

export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/api/import-job') return handleImport(request);
    if (path === '/api/tailor') return handleTailor(request, env);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const page = Object.hasOwn(assets, path) ? assets[path] : null;
    if (!page) return new Response('Page not found', { status: 404 });
    return new Response(request.method === 'HEAD' ? null : page.body, {
      headers: { 'Content-Type': page.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-cache' },
    });
  },
};
