import { maxPageBytes } from './dist/jobs.mjs';

export function validateLink(value) {
  let url;
  try { url = new URL(value); } catch { /* Report a consistent error. */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.href.length > 4096 || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(url.hostname) ||
      /\.(?:local|localhost|internal|test|invalid|home|lan)$/i.test(url.hostname)) {
    throw new Error('Use a public HTTPS link to the job posting.');
  }
  url.hash = '';
  return url;
}

export function publicIPv4(ip) {
  const [a, b, c] = ip.split('.').map(Number);
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every(part => Number(part) <= 255) &&
    a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && [0, 2].includes(c)))) &&
    !(a === 198 && ([18, 19].includes(b) || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

async function edgeFetch(url, signal) {
  const recordsUrl = new URL('https://cloudflare-dns.com/dns-query');
  recordsUrl.search = new URLSearchParams({ name: url.hostname, type: 'A' });
  const dns = await fetch(recordsUrl, { headers: { Accept: 'application/dns-json' }, signal });
  if (!dns.ok) throw new Error('Could not resolve the job link.');
  const data = await dns.json();
  const records = (data.Answer ?? []).filter(record => record.type === 1);
  if (!records.length || records.some(record => !publicIPv4(record.data))) {
    throw new Error('The job link must point to a public website.');
  }
  return fetch(url, { redirect: 'manual', signal, headers: { Accept: 'text/html, text/plain' } });
}

export async function readLink(value, transport = edgeFetch) {
  let url = validateLink(value);
  const signal = AbortSignal.timeout(18000);
  for (let redirect = 0; redirect <= 4; redirect++) {
    const response = await transport(url, signal);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) break;
      url = validateLink(new URL(location, url).href);
      continue;
    }
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!response.ok || !['text/html', 'application/xhtml+xml', 'text/plain'].includes(type) || !response.body) {
      await response.body?.cancel();
      throw new Error('This page did not return a readable posting. Open it and paste the JD text.');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parts = [];
    let received = 0;
    try {
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        received += chunk.byteLength;
        if (received > maxPageBytes) throw new Error('The page is larger than 4 MB. Copy the JD text instead.');
        parts.push(decoder.decode(chunk, { stream: true }));
      }
      parts.push(decoder.decode());
      return { page: parts.join(''), type };
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  throw new Error('The job link has too many redirects.');
}
