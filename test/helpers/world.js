// -----------------------------------------------------------------------------
// A test world: the SDK's fake Gladys, the real wiring (src/app.js), a fake
// link to the receiver driven by the test, a controlled clock, a /data in a
// temporary folder. No timers: the tests call hub.pingPresence() / flush().
// -----------------------------------------------------------------------------

import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import { mergeFields } from '../../src/receiver.js';
import { Store } from '../../src/store.js';

process.env.LOG_LEVEL ??= 'silent';
process.env.TZ = 'Europe/Paris';

export const EVENTS = JSON.parse(
  readFileSync(new URL('../fixtures/geofency/events.json', import.meta.url), 'utf8'),
);

// The time of the first fixture: 30/11/2025 11:53:22 Paris.
export const T0 = Date.parse('2025-11-30T10:53:22Z');

export const GEOFENCY_PHONE = '4a7fe356-2e9d-4264-a43f-bf80ecaee416';
export const LOCATIVE_PHONE = '0e2d5b8c-1f3a-4b6c-9d7e-2a4b6c8d0e1f';

// A located Gladys house, at the centre of the "Home" zone of the fixtures.
export const HOUSE = {
  id: 'h1',
  name: 'Home',
  selector: 'home',
  latitude: 43.5625,
  longitude: 1.3024,
};

export class FakeLink extends EventEmitter {
  constructor() {
    super();
    this.connected = false;
    this.configs = [];
  }

  configure(config) {
    this.configs.push(config);
  }

  start() {
    this.connected = true;
  }

  stop() {
    this.connected = false;
  }
}

/** A fixture -> the fields the receiver forwards (query merged with body). */
export function fieldsOf(name, overrides = {}, query = '') {
  const { body, contentType } = EVENTS[name];
  return { ...mergeFields(new URLSearchParams(query), body, contentType), ...overrides };
}

export async function createWorld({
  config = {},
  devices = [],
  houses = [HOUSE],
  dataDir,
  timings,
} = {}) {
  const clock = { now: T0 };
  const fake = createFakeGladys({
    config: { language: 'en', token: 'a-long-secret', ...config },
    devices,
    houses,
  });
  const link = new FakeLink();
  const directory = dataDir ?? mkdtempSync(join(tmpdir(), 'gladys-geofency-'));
  const app = registerHandlers(fake, {
    store: new Store(directory),
    link,
    timers: false,
    now: () => clock.now,
    timings,
  });
  await fake.connect();
  await app.ready;
  const world = {
    fake: fake.fake,
    gladys: fake,
    app,
    hub: app.hub,
    link,
    clock,
    directory,
    /** An event forwarded by the receiver: a fixture name, with overrides. */
    async event(name, overrides = {}, query = '') {
      link.emit('event', {
        type: 'event',
        fields: fieldsOf(name, overrides, query),
        at: clock.now,
      });
      await world.hub.queue;
    },
    advance(ms) {
      clock.now += ms;
    },
    /** Adds every discovered device to Gladys, as the user would. */
    async addAll() {
      for (const device of fake.fake.discoveredDevices) {
        if (!fake.fake.devices.some((d) => d.external_id === device.external_id)) {
          await fake.fake.deviceCreated(device);
        }
      }
    },
    /** The last published state of a feature key (of the phone `id`, if given). */
    state(key, id) {
      const states = fake.fake.states.filter(
        (s) =>
          s.device_feature_external_id.endsWith(`:${key}`) &&
          (!id || s.device_feature_external_id.includes(`:${id}:`)),
      );
      const last = states[states.length - 1];
      return last ? (last.text ?? last.state) : undefined;
    },
    /** The scene events fired, as [key, data]. */
    events() {
      return fake.fake.sceneEvents.map((event) => [event.key, event.data]);
    },
  };
  return world;
}
