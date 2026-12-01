// -----------------------------------------------------------------------------
// The receiver with real sockets on the loopback interface: Geofency and
// Locative webhooks in their exact formats (JSON, form, GET), wrong tokens,
// malformed requests, bursts, and the private link (src/link.js) that carries
// the events to the main container.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { ReceiverLink } from '../src/link.js';
import { fieldsOfBody, RateLimiter, Receiver, sameToken, tokensOf } from '../src/receiver.js';
import { EVENTS } from './helpers/world.js';

process.env.LOG_LEVEL ??= 'silent';

const TOKEN = 'a-long-secret';

async function setup(t, options = {}) {
  const receiver = new Receiver({ httpPort: 0, linkPort: 0, host: '127.0.0.1', ...options });
  await receiver.start();
  const link = new ReceiverLink({ host: '127.0.0.1', port: receiver.linkPort, minDelayMs: 20 });
  const events = [];
  link.on('event', (item) => events.push(item));
  t.after(async () => {
    link.stop();
    await receiver.stop();
  });
  const base = `http://127.0.0.1:${receiver.httpPort}`;
  const request = async (path, init) => {
    const res = await fetch(`${base}${path}`, init);
    return { status: res.status, body: await res.text() };
  };
  /** POST a fixture as the app sends it. */
  const post = (path, name, headers = {}) =>
    request(path, {
      method: 'POST',
      headers: { 'Content-Type': EVENTS[name].contentType, ...headers },
      body: EVENTS[name].body,
    });
  const connect = async (token = TOKEN) => {
    link.configure({ token });
    const up = once(link, 'up');
    link.start();
    await up;
    // The configuration line reaches the receiver right after the connection.
    for (let i = 0; i < 50 && receiver.token === null; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const waitEvents = async (count) => {
    for (let i = 0; i < 100 && events.length < count; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  return { receiver, link, events, request, post, connect, waitEvents };
}

test('token: path, token parameter or Basic credentials, compared in constant time', () => {
  assert.ok(tokensOf(new URL('http://x/abc')).includes('abc'));
  assert.ok(tokensOf(new URL('http://x/geofency/abc')).includes('abc'));
  assert.ok(tokensOf(new URL('http://x/?token=abc')).includes('abc'));
  const basic = `Basic ${Buffer.from('alice:abc').toString('base64')}`;
  assert.ok(tokensOf(new URL('http://x/'), basic).includes('abc'));
  assert.deepEqual(tokensOf(new URL('http://x/%E0%A4%A')), []);
  assert.equal(sameToken('abc', 'abc'), true);
  assert.equal(sameToken('abd', 'abc'), false);
  assert.equal(sameToken('', ''), false, 'an empty token never matches');
});

test('bodies: JSON, form, or JSON sent without its content type', () => {
  assert.equal(fieldsOfBody(EVENTS.geofency_enter_home.body, 'application/json').entry, '1');
  const form = fieldsOfBody(
    EVENTS.geofency_enter_office_form.body,
    'application/x-www-form-urlencoded',
  );
  assert.equal(form.date, '2025-11-30T11:40:00Z');
  assert.equal(form.address, '2 Example Avenue');
  assert.equal(fieldsOfBody(EVENTS.geofency_enter_home.body, 'text/plain').name, 'Home');
  assert.deepEqual(fieldsOfBody('{broken', 'application/json'), {});
  assert.deepEqual(fieldsOfBody('[1,2]', 'application/json'), {});
});

test('Geofency (JSON, form) and Locative events get OK and reach the main container', async (t) => {
  const { events, post, request, connect, waitEvents } = await setup(t);
  await connect();
  assert.deepEqual(await post(`/${TOKEN}`, 'geofency_enter_home'), { status: 200, body: 'OK' });
  assert.deepEqual(await post(`/${TOKEN}?person=Alice`, 'geofency_enter_office_form'), {
    status: 200,
    body: 'OK',
  });
  const basic = `Basic ${Buffer.from(`user:${TOKEN}`).toString('base64')}`;
  assert.equal((await post('/', 'locative_enter_home', { Authorization: basic })).status, 200);
  // Locative in GET mode: everything in the query string.
  const get = await request(`/?token=${TOKEN}&${EVENTS.locative_exit_home.body}`);
  assert.deepEqual(get, { status: 200, body: 'OK' });
  await waitEvents(4);
  assert.equal(events.length, 4);
  assert.equal(events[0].fields.name, 'Home');
  assert.equal(events[0].fields.latitude, 43.5625, 'JSON numbers stay numbers');
  assert.equal(events[1].fields.person, 'Alice');
  assert.equal(events[2].fields.trigger, 'enter');
  assert.equal(events[3].fields.trigger, 'exit');
  assert.ok(
    events.every((e) => e.fields.token === undefined),
    'the token never leaves',
  );
});

test('the Locative test button is answered, not forwarded', async (t) => {
  const { events, post, connect } = await setup(t);
  await connect();
  assert.deepEqual(await post(`/${TOKEN}`, 'locative_test'), {
    status: 200,
    body: 'OK: test received',
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(events.length, 0);
});

test('wrong token, no configuration, missing fields, other methods: refused', async (t) => {
  const { receiver, events, post, request, connect } = await setup(t);
  receiver.refusals = new RateLimiter({ perKey: 100, burst: 100, total: 100 });
  assert.equal((await post(`/${TOKEN}`, 'geofency_enter_home')).status, 503, 'main not ready');
  await connect();
  assert.equal((await post('/wrong-token', 'geofency_enter_home')).status, 401);
  assert.equal((await post('/', 'geofency_enter_home')).status, 401);
  assert.equal((await post('/?token=', 'geofency_enter_home')).status, 401);
  const browser = await request(`/${TOKEN}`);
  assert.equal(browser.status, 400, 'a browser checking the URL');
  assert.match(browser.body, /not_an_event/);
  const noDevice = await request(`/${TOKEN}?entry=1&name=Home`);
  assert.deepEqual(noDevice, {
    status: 400,
    body: 'Not a Geofency or Locative zone event (no_device)',
  });
  assert.match((await request(`/${TOKEN}?entry=1&device=abc`)).body, /no_zone/);
  assert.match((await request(`/${TOKEN}?entry=maybe&device=abc&name=A`)).body, /bad_entry/);
  assert.equal((await request(`/${TOKEN}`, { method: 'PUT', body: 'x' })).status, 405);
  assert.equal((await request(`/${TOKEN}?id=${'x'.repeat(5 * 1024)}`)).status, 414);
  const large = await request(`/${TOKEN}`, { method: 'POST', body: 'x'.repeat(17 * 1024) });
  assert.equal(large.status, 413);
  assert.equal(receiver.stats.unauthorized, 3);
  assert.equal(events.length, 0);
});

test('an empty token in the configuration refuses everything', async (t) => {
  const { post, connect } = await setup(t);
  await connect('');
  assert.equal((await post('/', 'geofency_enter_home')).status, 401);
  assert.equal((await post('/?token=', 'geofency_enter_home')).status, 401);
});

test('a burst is limited per sender (429), then allowed again', async (t) => {
  let now = 0;
  const limiter = new RateLimiter({ perKey: 2, burst: 10, total: 20, now: () => now });
  const { post, connect } = await setup(t, { limiter });
  await connect();
  const statuses = [];
  for (let i = 0; i < 13; i += 1) {
    statuses.push((await post(`/${TOKEN}`, 'geofency_enter_home')).status);
  }
  assert.equal(statuses.filter((s) => s === 200).length, 10);
  assert.equal(statuses.filter((s) => s === 429).length, 3);
  now += 1000;
  assert.equal((await post(`/${TOKEN}`, 'geofency_enter_home')).status, 200);
});

test('events received while the link is down wait in a bounded buffer', async (t) => {
  const { receiver, events, request, connect, link, waitEvents } = await setup(t, {
    bufferSize: 3,
  });
  receiver.token = TOKEN; // configured by an earlier link
  for (let i = 0; i < 5; i += 1) {
    const path = `/${TOKEN}?entry=1&device=abc&name=Zone${i}`;
    assert.equal((await request(path, { method: 'POST' })).status, 200);
  }
  assert.equal(receiver.stats.dropped, 2);
  await connect();
  await waitEvents(3);
  assert.deepEqual(
    events.map((e) => e.fields.name),
    ['Zone2', 'Zone3', 'Zone4'],
  );
  assert.ok(link.connected);
});

test('wrong tokens have their own budget: they never lock the apps out', async (t) => {
  const { post, connect } = await setup(t);
  await connect();
  const refused = [];
  for (let i = 0; i < 20; i += 1) {
    refused.push((await post('/wrong', 'geofency_enter_home')).status);
  }
  assert.equal(refused.filter((s) => s === 401).length, 5);
  assert.equal(refused.filter((s) => s === 429).length, 15);
  assert.equal((await post(`/${TOKEN}`, 'geofency_enter_home')).status, 200);
});
