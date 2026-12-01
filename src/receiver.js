// -----------------------------------------------------------------------------
// The receiver, run in the `receiver` sub-container (src/receiver-main.js):
// the only container of the integration with a published port (Gladys picks
// the host port). It answers the webhooks of Geofency and Locative and
// forwards the zone events to the main container over a private link:
//
//   HTTP_PORT (8640, published)  POST /<token>  (JSON or form; GET too)  -> OK
//   LINK_PORT (8641, private)    main container <-> receiver, one JSON per line:
//     main -> receiver  { type: 'config', token }
//     receiver -> main  { type: 'event', fields, at } | { type: 'stats', … }
//
// The token travels in the path (`/<token>`, last segment), in a `token`
// query parameter, or as the password (or user) of HTTP Basic authentication
// (both apps can send one). A request without the right one gets a 401 and is
// never forwarded. Before the main container has sent the configuration every
// request gets a 503 (nothing to check the token against).
//
// Limits: GET and POST only, URL ≤ 4 KB, body ≤ 16 KB, 100 fields, 32
// connections (8 per IP, idle keep-alive 5 s). The token is checked first:
// refused requests have their own small budget (1/s per IP, burst 5, 10/s in
// all), so they cannot exhaust the budget of the real events (2/s per IP,
// burst 10, 20/s in all). 200 events are buffered while the main container is
// away. (Adapted from guim31/gladys-torque.)
//
// The private link port is reachable only on the private network of the
// integration (its own containers); one link at a time, the newest wins.
// -----------------------------------------------------------------------------

import http from 'node:http';
import net from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createLogger } from '@gladysassistant/integration-sdk';
import { parseEvent } from './geofency/parse.js';

const logger = createLogger({ name: 'geofency-receiver' });

export const HTTP_PORT = 8640;
export const LINK_PORT = 8641;

const MAX_URL = 4 * 1024;
const MAX_BODY = 16 * 1024;
const MAX_FIELDS = 100;
const MAX_CONNECTIONS = 32;
const MAX_CONNECTIONS_PER_IP = 8;
const LINK_HIGH_WATER = 1024 * 1024;
const STATS_MS = 10_000;
const MAX_LINE = 64 * 1024;

const digest = (text) => createHash('sha256').update(String(text)).digest();

/** Constant-time comparison of two tokens. */
export function sameToken(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || expected === '') {
    return false;
  }
  return timingSafeEqual(digest(given), digest(expected));
}

/** The tokens a request carries: path, `token` parameter, Basic credentials. */
export function tokensOf(url, authorization) {
  const tokens = [];
  for (const fromQuery of url.searchParams.getAll('token').slice(0, 4)) {
    if (fromQuery) tokens.push(fromQuery);
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length) {
    try {
      tokens.push(decodeURIComponent(segments[segments.length - 1]));
    } catch {
      // not a token
    }
  }
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authorization ?? '');
  if (match) {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    if (colon >= 0) {
      tokens.push(decoded.slice(colon + 1), decoded.slice(0, colon));
    }
  }
  return tokens;
}

/** A body of Geofency or Locative -> fields (JSON object or form). */
export function fieldsOfBody(body, contentType = '') {
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) {
    return Array.isArray(body) ? {} : body;
  }
  const raw = Buffer.isBuffer(body) ? body.toString('utf8') : String(body ?? '');
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (/json/i.test(contentType) || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  const fields = {};
  let count = 0;
  for (const [key, value] of new URLSearchParams(trimmed)) {
    if (++count > MAX_FIELDS) break;
    fields[key] = value;
  }
  return fields;
}

/** The query (without the token) and the body of a request, merged. */
export function mergeFields(searchParams, body, contentType) {
  const fields = {};
  let count = 0;
  for (const [key, value] of searchParams) {
    if (key === 'token') continue;
    if (++count > MAX_FIELDS) break;
    fields[key] = value;
  }
  const fromBody = fieldsOfBody(body, contentType);
  for (const [key, value] of Object.entries(fromBody).slice(0, MAX_FIELDS)) {
    if (key === 'token' || key === '__proto__') continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      fields[key] = value;
    }
  }
  return fields;
}

/** Token bucket per key, plus one for all. */
export class RateLimiter {
  constructor({ perKey = 2, burst = 10, total = 20, now = () => Date.now() } = {}) {
    this.perKey = perKey;
    this.burst = burst;
    this.total = total;
    this.now = now;
    this.buckets = new Map();
    this.all = { tokens: total, at: now() };
  }

  take(bucket, rate, capacity) {
    const now = this.now();
    bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.at) / 1000) * rate);
    bucket.at = now;
    if (bucket.tokens < 1) {
      return false;
    }
    bucket.tokens -= 1;
    return true;
  }

  allow(key) {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= 1000) {
        // Evict the oldest sender, not everyone's limits.
        this.buckets.delete(this.buckets.keys().next().value);
      }
      bucket = { tokens: this.burst, at: this.now() };
      this.buckets.set(key, bucket);
    }
    return (
      this.take(bucket, this.perKey, this.burst) && this.take(this.all, this.total, this.total)
    );
  }
}

export class Receiver {
  constructor({
    httpPort = HTTP_PORT,
    linkPort = LINK_PORT,
    host = '0.0.0.0',
    bufferSize = 200,
    limiter,
    now = () => Date.now(),
  } = {}) {
    this.options = { httpPort, linkPort, host };
    this.bufferSize = bufferSize;
    this.now = now;
    this.limiter = limiter ?? new RateLimiter({ now });
    this.refusals = new RateLimiter({ perKey: 1, burst: 5, total: 10, now });
    this.connectionsByIp = new Map();
    this.token = null;
    this.buffer = [];
    this.link = null;
    this.resetStats();
  }

  resetStats() {
    this.stats = { unauthorized: 0, limited: 0, malformed: 0, dropped: 0 };
  }

  async start() {
    const { httpPort, linkPort, host } = this.options;
    this.http = http.createServer(
      { maxHeaderSize: MAX_URL + 4096, requestTimeout: 15_000, headersTimeout: 10_000 },
      (req, res) => this.handle(req, res),
    );
    this.http.maxConnections = MAX_CONNECTIONS;
    this.http.keepAliveTimeout = 5_000;
    this.http.on('connection', (socket) => {
      const ip = socket.remoteAddress ?? '';
      const count = (this.connectionsByIp.get(ip) ?? 0) + 1;
      if (count > MAX_CONNECTIONS_PER_IP) {
        socket.destroy();
        return;
      }
      this.connectionsByIp.set(ip, count);
      socket.once('close', () => {
        const left = (this.connectionsByIp.get(ip) ?? 1) - 1;
        if (left > 0) this.connectionsByIp.set(ip, left);
        else this.connectionsByIp.delete(ip);
      });
    });
    this.http.on('clientError', (err, socket) => {
      if (socket.writable) {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      } else {
        socket.destroy();
      }
    });
    await listen(this.http, httpPort, host);
    this.linkServer = net.createServer((socket) => this.acceptLink(socket));
    await listen(this.linkServer, linkPort, host);
    for (const server of [this.http, this.linkServer]) {
      server.on('error', (err) => logger.error(`Server error: ${err.message}`));
    }
    this.statsTimer = setInterval(() => this.sendStats(), STATS_MS);
    this.statsTimer.unref();
    logger.info(`Listening for Geofency and Locative webhooks on HTTP port ${this.httpPort}`);
  }

  get httpPort() {
    return this.http.address().port;
  }

  get linkPort() {
    return this.linkServer.address().port;
  }

  async stop() {
    clearInterval(this.statsTimer);
    this.link?.destroy();
    this.http?.closeAllConnections?.();
    await Promise.all([
      new Promise((resolve) => (this.http ? this.http.close(() => resolve()) : resolve())),
      new Promise((resolve) =>
        this.linkServer ? this.linkServer.close(() => resolve()) : resolve(),
      ),
    ]);
  }

  reply(res, status, body) {
    if (res.headersSent) return;
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(status === 401 ? { 'WWW-Authenticate': 'Basic realm="Gladys"' } : {}),
    });
    res.end(body);
  }

  handle(req, res) {
    const ip = req.socket.remoteAddress ?? '';
    // A refusal is limited on its own budget, never on the one of the events.
    const refuse = (status, body, stat = 'malformed') => {
      this.stats[stat] += 1;
      req.resume();
      if (!this.refusals.allow(ip)) {
        this.reply(res, 429, 'Too many requests');
        return;
      }
      this.reply(res, status, body);
    };
    if (req.method !== 'GET' && req.method !== 'POST') {
      refuse(405, 'Method not allowed');
      return;
    }
    if ((req.url ?? '').length > MAX_URL) {
      refuse(414, 'URI too long');
      return;
    }
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://receiver');
    } catch {
      refuse(400, 'Bad request');
      return;
    }
    if (this.token === null) {
      refuse(503, 'Not ready');
      return;
    }
    const expected = this.token;
    if (!tokensOf(url, req.headers.authorization).some((token) => sameToken(token, expected))) {
      refuse(401, 'Unauthorized', 'unauthorized');
      return;
    }
    if (!this.limiter.allow(ip)) {
      this.stats.limited += 1;
      req.resume();
      this.reply(res, 429, 'Too many requests');
      return;
    }
    if (Number(req.headers['content-length']) > MAX_BODY) {
      this.stats.malformed += 1;
      req.resume();
      this.reply(res, 413, 'Payload too large');
      return;
    }
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => {});
    req.on('end', () => {
      if (tooLarge) {
        this.stats.malformed += 1;
        this.reply(res, 413, 'Payload too large');
        return;
      }
      const fields = mergeFields(
        url.searchParams,
        Buffer.concat(chunks),
        req.headers['content-type'] ?? '',
      );
      const { event, error } = parseEvent(fields);
      if (error) {
        // A browser opening the URL to check it: say what is missing.
        this.stats.malformed += 1;
        this.reply(res, 400, `Not a Geofency or Locative zone event (${error})`);
        return;
      }
      if (event.test) {
        this.reply(res, 200, 'OK: test received');
        return;
      }
      this.forward({ type: 'event', fields, at: this.now() });
      this.reply(res, 200, 'OK');
    });
  }

  forward(item) {
    if (this.link && !this.link.destroyed && this.link.writableLength < LINK_HIGH_WATER) {
      this.link.write(`${JSON.stringify(item)}\n`);
      return;
    }
    this.buffer.push(item);
    if (this.buffer.length > this.bufferSize) {
      this.buffer.shift();
      this.stats.dropped += 1;
    }
  }

  acceptLink(socket) {
    // One main container: a new link replaces the previous one.
    this.link?.destroy();
    this.link = socket;
    socket.setEncoding('utf8');
    socket.setKeepAlive(true, 30_000);
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk;
      let index;
      while ((index = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, index);
        pending = pending.slice(index + 1);
        this.command(line);
      }
      if (pending.length > MAX_LINE) {
        pending = '';
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (this.link === socket) {
        this.link = null;
      }
    });
    const buffered = this.buffer;
    this.buffer = [];
    for (const item of buffered) {
      this.forward(item);
    }
  }

  command(line) {
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      return;
    }
    if (item?.type === 'config') {
      this.token = typeof item.token === 'string' ? item.token : '';
    }
  }

  sendStats() {
    const { unauthorized, limited, malformed, dropped } = this.stats;
    if (!this.link || !(unauthorized || limited || malformed || dropped)) {
      return;
    }
    this.link.write(`${JSON.stringify({ type: 'stats', ...this.stats })}\n`);
    this.resetStats();
  }
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}
