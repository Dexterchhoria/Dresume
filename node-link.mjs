import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { publicIPv4 } from './link-import.mjs';

export async function fetchPublicLink(url, signal) {
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  if (!addresses.length || addresses.some(({ address }) => !publicIPv4(address))) {
    throw new Error('The job link must point to a public website.');
  }
  const address = addresses[0].address;
  return new Promise((resolve, reject) => {
    const outgoing = httpsRequest(url, {
      family: 4,
      lookup: (_hostname, options, callback) => options.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4),
      headers: { Accept: 'text/html, text/plain', 'Accept-Encoding': 'identity' },
      signal,
    }, incoming => resolve(new Response(incoming.statusCode === 204 || incoming.statusCode === 304 ? null : Readable.toWeb(incoming), {
      status: incoming.statusCode, headers: incoming.headers,
    })));
    outgoing.on('error', reject).end();
  });
}
