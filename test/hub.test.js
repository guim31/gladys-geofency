// -----------------------------------------------------------------------------
// The hub against the SDK's fake Gladys, with zone events replayed in the
// exact formats of Geofency and Locative (test/fixtures/geofency/events.json).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createWorld, EVENTS, GEOFENCY_PHONE, LOCATIVE_PHONE } from './helpers/world.js';

const MINUTE = 60_000;
const DEVICE = `ext:test-integration:phone:${GEOFENCY_PHONE}`;

/** A world where the Geofency phone is added to Gladys, in no zone yet. */
async function addedWorld(options) {
  const world = await createWorld(options);
  await world.event('geofency_enter_office_form', { date: '2025-11-30T08:00:00Z' });
  await world.event('geofency_exit_office_form', { date: '2025-11-30T09:00:00Z' });
  await world.addAll();
  const base = world.fake.sceneEvents.length;
  world.fired = () => world.fake.sceneEvents.slice(base).map((e) => [e.key, e.data]);
  return world;
}

const keysOf = (device) => device.features.map((f) => f.external_id.split(':').pop());
const presencePings = (world) =>
  world.fake.states.filter((s) => s.device_feature_external_id.endsWith(':presence')).length;

test('a first event makes one phone, named after the app and its id', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  const devices = world.fake.discoveredDevices;
  assert.equal(devices.length, 1);
  assert.equal(devices[0].name, 'Geofency 4a7fe3');
  assert.equal(devices[0].model, 'Geofency');
  assert.equal(devices[0].should_poll, false);
  assert.equal(devices[0].external_id, DEVICE);
  assert.deepEqual(keysOf(devices[0]), [
    'at_home',
    'presence',
    'zone',
    'last_event',
    'distance_home',
  ]);
  // Not added yet: no state, no scene event.
  assert.equal(world.fake.states.length, 0);
  assert.equal(world.fake.sceneEvents.length, 0);
});

test('?person= names the phone; without a located house, no distance', async (t) => {
  const world = await createWorld({ houses: [{ id: 'h', name: 'H', selector: 'h' }] });
  t.after(() => world.app.stop());
  await world.event('locative_enter_home', {}, 'person=Alice');
  const [device] = world.fake.discoveredDevices;
  assert.equal(device.name, 'Alice');
  assert.equal(device.model, 'Locative');
  assert.ok(!keysOf(device).includes('distance_home'));
});

test('arriving home: states, presence ping, arrived_home and zone_entered', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T10:53:30Z');
  await world.event('geofency_enter_home');
  assert.equal(world.state('at_home'), 1);
  assert.equal(world.state('zone'), 'Home');
  assert.equal(world.state('last_event'), 'Entered Home, 30/11 11:53');
  assert.equal(world.state('distance_home'), 0);
  assert.equal(world.state('presence'), 1);
  assert.deepEqual(world.fired(), [
    [
      'zone_entered',
      { device: DEVICE, phone: 'Geofency 4a7fe3', zone: 'Home', time: '11:53', at_home: true },
    ],
    ['arrived_home', { device: DEVICE, phone: 'Geofency 4a7fe3', time: '11:53' }],
  ]);
});

test('leaving home: left_home, zone_exited, distance of the phone position', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  world.clock.now = Date.parse('2025-11-30T11:10:05Z');
  await world.event('geofency_exit_home');
  assert.equal(world.state('at_home'), 0);
  assert.equal(world.state('zone'), 'No zone');
  assert.equal(world.state('last_event'), 'Left Home, 30/11 12:10');
  // currentLatitude/currentLongitude, not the centre of the zone.
  assert.equal(world.state('distance_home'), 1.7);
  assert.deepEqual(
    world
      .fired()
      .slice(2)
      .map(([key]) => key),
    ['zone_exited', 'left_home'],
  );
});

test('a retried event and a late one are ignored', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T11:15:00Z');
  await world.event('geofency_enter_home');
  await world.event('geofency_enter_home');
  await world.event('geofency_exit_home');
  await world.event('geofency_exit_home');
  // The entry, retried after the exit: older than the last event of the zone.
  await world.event('geofency_enter_home');
  assert.deepEqual(
    world.fired().map(([key]) => key),
    ['zone_entered', 'arrived_home', 'zone_exited', 'left_home'],
  );
  assert.equal(world.state('at_home'), 0);
});

test('without a date, the same event again within 2 minutes is a retry', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  const noDate = { date: '' };
  await world.event('geofency_enter_home', noDate);
  world.advance(MINUTE);
  await world.event('geofency_enter_home', noDate);
  world.advance(MINUTE);
  await world.event('geofency_exit_home', noDate);
  assert.deepEqual(
    world.fired().map(([key]) => key),
    ['zone_entered', 'arrived_home', 'zone_exited', 'left_home'],
  );
});

test('overlapping zones: the last one entered is current, home stays home', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T11:15:00Z');
  await world.event('geofency_enter_home');
  await world.event('geofency_enter_office_form', {
    id: 'garden',
    name: 'Garden',
    date: '2025-11-30T11:00:00Z',
  });
  assert.equal(world.state('zone'), 'Garden');
  assert.equal(world.state('at_home'), 1);
  await world.event('geofency_exit_office_form', {
    id: 'garden',
    name: 'Garden',
    date: '2025-11-30T11:05:00Z',
  });
  assert.equal(world.state('zone'), 'Home');
  assert.ok(!world.fired().some(([key]) => key === 'left_home'));
});

test('an iBeacon entry is a zone entry like another', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_beacon_enter');
  assert.equal(world.state('at_home'), 1);
  assert.deepEqual(
    world.fired().map(([key]) => key),
    ['zone_entered', 'arrived_home'],
  );
});

test('Locative: home zone "Maison" by default, Unix timestamps', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await world.event('locative_enter_home');
  await world.addAll();
  world.clock.now = Date.parse('2025-11-30T12:00:00Z');
  await world.event('locative_exit_home');
  assert.equal(world.state('at_home', LOCATIVE_PHONE), 0);
  assert.equal(world.state('last_event', LOCATIVE_PHONE), 'Left Maison, 30/11 12:53');
});

test('home zones: case and accents ignored, a change applies without trigger', async (t) => {
  const world = await addedWorld({ config: { home_zones: 'bureau, OFFICE' } });
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  assert.equal(world.state('at_home'), 0, 'Home is not a home zone here');
  await world.gladys.fake.configUpdated({
    language: 'en',
    token: 'a-long-secret',
    home_zones: 'Hôme',
  });
  await world.hub.queue;
  assert.equal(world.state('at_home'), 1);
  assert.ok(!world.fired().some(([key]) => key === 'arrived_home'));
});

test('presence: pinged every 5 minutes while at home, never away', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  await world.hub.pingPresence();
  assert.equal(presencePings(world), 0, 'not at home');
  await world.event('geofency_enter_home');
  assert.equal(presencePings(world), 1);
  world.advance(MINUTE);
  await world.hub.pingPresence();
  assert.equal(presencePings(world), 1, 'too soon');
  world.advance(5 * MINUTE);
  await world.hub.pingPresence();
  assert.equal(presencePings(world), 2);
  await world.event('geofency_exit_home');
  world.advance(5 * MINUTE);
  await world.hub.pingPresence();
  assert.equal(presencePings(world), 2);
});

test('a phone not added to Gladys fires no scene event', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  await world.event('geofency_exit_home');
  assert.equal(world.fake.sceneEvents.length, 0);
});

test('adding the device in Gladys publishes every state at once', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  await world.addAll();
  assert.equal(world.state('at_home'), 1);
  assert.equal(world.state('zone'), 'Home');
  assert.equal(world.state('presence'), 1);
  assert.ok(world.fake.widgetRefreshes.length > 0);
});

test('a future date (wrong phone clock) becomes the reception time', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T10:00:00Z');
  await world.event('geofency_enter_home', { date: '2025-12-30T10:00:00Z' });
  assert.equal(world.state('last_event'), 'Entered Home, 30/11 11:00');
});

test('a restart keeps the zones and at home, never a coordinate in /data', async (t) => {
  const first = await addedWorld();
  await first.event('geofency_enter_home');
  await first.app.stop();
  const saved = await readFile(join(first.directory, 'geofency-phones.json'), 'utf8');
  assert.ok(!/latitude|longitude|position/i.test(saved), saved);
  assert.ok(!saved.includes('43.5') && !saved.includes('1.30'), saved);
  const world = await createWorld({ dataDir: first.directory, devices: first.fake.devices });
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T12:00:00Z');
  assert.equal(world.state('at_home'), 1);
  assert.equal(world.state('zone'), 'Home');
  // Already home: leaving fires left_home, entering again does not re-arrive.
  await world.event('geofency_exit_home');
  assert.deepEqual(
    world.fake.sceneEvents.map((e) => e.key),
    ['zone_exited', 'left_home'],
  );
});

test('the Gladys Plus webhook: JSON, form, parsed object, test, invalid', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T12:00:00Z');
  const sync = (request) => world.fake.webhook('zone_event', request, { mode: 'sync' });
  const json = await sync({
    method: 'POST',
    query: { person: 'Alice' },
    body: EVENTS.geofency_enter_home.body,
    contentType: 'application/json',
  });
  assert.equal(json.success, true);
  assert.deepEqual(json.data, { status: 200, content_type: 'text/plain', body: 'OK' });
  assert.equal(world.fake.discoveredDevices[0].name, 'Alice');
  const form = await sync({
    method: 'POST',
    body: EVENTS.locative_enter_home.body,
    contentType: 'application/x-www-form-urlencoded',
  });
  assert.equal(form.data.status, 200);
  const object = await sync({
    method: 'POST',
    body: JSON.parse(EVENTS.geofency_exit_home.body),
    contentType: 'application/json',
  });
  assert.equal(object.data.status, 200);
  assert.equal(world.hub.phones.get(GEOFENCY_PHONE).zones.size, 0);
  const test = await sync({
    method: 'POST',
    body: EVENTS.locative_test.body,
    contentType: 'application/x-www-form-urlencoded',
  });
  assert.equal(test.data.body, 'OK: test received');
  const invalid = await sync({ method: 'GET', query: {} });
  assert.equal(invalid.data.status, 400);
  assert.equal(world.fake.discoveredDevices.length, 2);
});

test('scene action get_phone: sentence and values; unknown phone fails in red', async (t) => {
  const world = await addedWorld({ config: { share_coordinates: true } });
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T11:40:30Z');
  await world.event('geofency_enter_office_form');
  const ack = await world.fake.sceneAction('get_phone', { device: DEVICE });
  assert.equal(ack.success, true);
  assert.equal(ack.data.outputs.sentence, 'Geofency 4a7fe3 is in Office since 12:40.');
  assert.equal(ack.data.outputs.zone, 'Office');
  assert.equal(ack.data.outputs.at_home, false);
  assert.ok(ack.data.outputs.distance_km > 10);
  assert.match(ack.data.outputs.map_url, /openstreetmap\.org\/\?mlat=43\.60490&mlon=1\.44400/);
  const failed = await world.fake.sceneAction('get_phone', {
    device: 'ext:test-integration:phone:x',
  });
  assert.equal(failed.success, false);
  assert.match(failed.error.fr, /téléphone/);
});

test('action forget_phones: red when nothing to forget, else forgets', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  const nothing = await world.fake.action('forget_phones', {});
  assert.equal(nothing.success, false);
  assert.match(nothing.error.fr, /rien à oublier/);
  await world.event('locative_enter_home');
  const done = await world.fake.action('forget_phones', {});
  assert.equal(done.success, true);
  assert.equal(world.hub.phones.size, 1);
});

test('widget: the names given in Gladys, zone badges, valid content', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  await world.gladys.fake.deviceUpdated({ ...world.fake.devices[0], name: 'Alice' });
  for (const language of ['en', 'fr', 'de', 'es']) {
    const ack = await world.fake.widgetGet('phones', { settings: {}, language });
    assert.equal(ack.success, true);
    assert.deepEqual(validateWidgetContent(ack.data.content), []);
    const item = ack.data.content.components[0].items[0];
    assert.equal(item.title, 'Alice');
    assert.equal(item.badge.text, 'Home');
    assert.ok(item.subtitle.includes('11:53'));
    assert.equal(item.links, undefined, 'coordinates not shared');
  }
});

test('no valid token: red status with the multi-language message', async (t) => {
  const short = await createWorld({ config: { token: 'short' } });
  t.after(() => short.app.stop());
  assert.equal(short.fake.connectionStatus.connected, false);
  assert.equal(typeof short.fake.connectionStatus.message, 'object');
  assert.match(short.fake.connectionStatus.message.fr, /jeton/);
  assert.deepEqual(short.link.configs.at(-1), { token: '' }, 'the receiver refuses all');
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.equal(world.fake.connectionStatus.connected, true);
  assert.deepEqual(world.link.configs.at(-1), { token: 'a-long-secret' });
});

test('quiet logs: normal zone events write nothing at info', async (t) => {
  const lines = [];
  const original = process.stdout.write.bind(process.stdout);
  const originalErr = process.stderr.write.bind(process.stderr);
  const previous = process.env.LOG_LEVEL;
  const world = await addedWorld();
  t.after(() => world.app.stop());
  process.env.LOG_LEVEL = 'info';
  process.stdout.write = (chunk) => {
    lines.push(String(chunk));
    return true;
  };
  process.stderr.write = process.stdout.write;
  try {
    await world.event('geofency_enter_home');
    await world.event('geofency_enter_home');
    await world.event('geofency_exit_home');
    await world.hub.pingPresence();
    await world.hub.flush({ all: true });
  } finally {
    process.stdout.write = original;
    process.stderr.write = originalErr;
    process.env.LOG_LEVEL = previous;
  }
  assert.deepEqual(lines, []);
});

test('states are published before the scene events that describe them', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  const order = [];
  const { gladys } = world;
  const publish = gladys.publishChangedStates.bind(gladys);
  const fire = gladys.publishSceneEvent.bind(gladys);
  gladys.publishChangedStates = (states, options) => {
    order.push('states');
    return publish(states, options);
  };
  gladys.publishSceneEvent = (key, data) => {
    order.push(key);
    return fire(key, data);
  };
  world.clock.now = Date.parse('2025-11-30T11:15:00Z');
  await world.event('geofency_enter_home');
  await world.event('geofency_exit_home');
  assert.deepEqual(order, [
    'states',
    'zone_entered',
    'arrived_home',
    'states',
    'zone_exited',
    'left_home',
  ]);
});

test('a phone clock ahead: retried exits still fire once', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  // Date one hour ahead of the reception: clamped, then retried twice.
  const ahead = { date: '2025-11-30T12:00:00Z' };
  await world.event('geofency_exit_home', ahead);
  world.advance(MINUTE);
  await world.event('geofency_exit_home', ahead);
  world.advance(MINUTE);
  await world.event('geofency_exit_home', ahead);
  assert.deepEqual(
    world.fired().map(([key]) => key),
    ['zone_entered', 'arrived_home', 'zone_exited', 'left_home'],
  );
});

test('a lost exit: entering home again is a new arrival', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T16:00:00Z');
  await world.event('geofency_enter_home', { date: '2025-11-30T11:00:00Z' });
  await world.event('geofency_enter_home', { date: '2025-11-30T15:59:00Z' });
  assert.deepEqual(
    world.fired().map(([key]) => key),
    ['zone_entered', 'arrived_home', 'zone_entered', 'arrived_home'],
  );
  const ack = await world.fake.sceneAction('get_phone', { device: DEVICE });
  assert.equal(ack.data.outputs.since, '16:59');
});

test('enter and exit in the same second: the exit is applied', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T11:15:00Z');
  const same = { date: '2025-11-30T11:00:00Z' };
  await world.event('geofency_enter_home', same);
  await world.event('geofency_exit_home', same);
  assert.equal(world.state('at_home'), 0);
  assert.equal(world.hub.phones.get(GEOFENCY_PHONE).zones.size, 0);
});

test('a late event of another zone does not move the last event backwards', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  world.clock.now = Date.parse('2025-11-30T14:10:00Z');
  await world.event('geofency_enter_office_form', { date: '2025-11-30T14:05:00Z' });
  await world.event('geofency_exit_home', { date: '2025-11-30T14:00:00Z' });
  assert.equal(world.state('last_event'), 'Entered Office, 30/11 15:05');
  assert.ok(world.state('distance_home') > 10);
});

test('every applied event is written to /data at once', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home');
  await world.hub.store.flush();
  const saved = JSON.parse(await readFile(join(world.directory, 'geofency-phones.json'), 'utf8'));
  assert.deepEqual(
    saved.phones[0].zones.map((zone) => zone.name),
    ['Home'],
  );
});

test('parsing: JSON booleans for entry, a date that is not ISO is no date', async (t) => {
  const world = await addedWorld();
  t.after(() => world.app.stop());
  await world.event('geofency_enter_home', { entry: true, date: '1' });
  assert.equal(world.state('at_home'), 1);
  assert.equal(world.state('last_event'), 'Entered Home, 30/11 11:53');
});
