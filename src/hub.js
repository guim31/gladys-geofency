// -----------------------------------------------------------------------------
// The hub: the phones seen by Geofency or Locative, the zones they are in,
// their states, the scene events, the link to the receiver sub-container and
// the connection status.
//
// Two ways in, the same handling (`handleEvent`):
// - the local receiver (src/receiver.js, published port), which checks the
//   token and forwards the event over the private link;
// - the Gladys Plus webhook `zone_event` (manifest `webhooks`, mode sync), for
//   a phone away from home: the public URL built by Gladys holds the Open API
//   key, it is the secret (as for every Gladys Plus webhook).
//
// A phone is in a set of zones (zones can overlap): an entry adds the zone, an
// exit removes it. The current zone is the last one entered still occupied;
// the phone is at home while one of its zones is a home zone of the
// configuration. The apps retry a webhook that failed: an event already
// applied (same zone, same date) or older than the last one of its zone is
// ignored, and entering a zone already occupied changes nothing.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { buildDevice, buildStates, deviceIds } from './devices.js';
import { fold, parseEvent } from './geofency/parse.js';
import { ProblemLog } from './problems.js';
import { mergeFields } from './receiver.js';
import {
  ACTION_DONE,
  ACTION_ERRORS,
  CONNECTION_TEXT,
  defaultPhoneName,
  formatTime,
  pick,
} from './texts.js';

const logger = createLogger({ name: 'geofency' });

export const RECEIVER_CONTAINER = 'receiver';
export const WIDGET_KEY = 'phones';
export const WEBHOOK_KEY = 'zone_event';
export const TRIGGERS = ['arrived_home', 'left_home', 'zone_entered', 'zone_exited'];
export const MAX_PHONES = 20;
export const MAX_ZONES = 50;

const HEARTBEAT_MS = 12 * 60 * 60 * 1000;
// A date further in the future than this is a wrong phone clock.
const MAX_FUTURE_MS = 5 * 60 * 1000;
// Without a date (a tool that sends none), the same event again within this
// delay is a retry.
const RETRY_WINDOW_MS = 2 * 60 * 1000;

export const DEFAULT_TIMINGS = {
  presenceMs: 5 * 60 * 1000,
  heartbeatCheckMs: 30 * 60 * 1000,
  saveMs: 60_000,
  houseMs: 60 * 60 * 1000,
  restartAfterFailures: 3,
  restartIntervalMs: 5 * 60 * 1000,
};

/** An error whose message is the multi-language object (shown red by Gladys). */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance in km. */
export function haversineKm(a, b) {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export class GeofencyHub {
  constructor({ gladys, store, link, timers = true, timings, now = () => Date.now() }) {
    this.gladys = gladys;
    this.store = store;
    this.link = link;
    this.timers = timers;
    this.timings = { ...DEFAULT_TIMINGS, ...timings };
    this.now = now;
    this.problems = new ProblemLog(logger);
    /** @type {Map<string, object>} phones by id */
    this.phones = new Map();
    this.house = null;
    this.config = null;
    this.status = null;
    this.restartAt = -Infinity;
    this.stopped = false;
    this.queue = Promise.resolve();
    this.intervals = [];
  }

  // --- lifecycle --------------------------------------------------------------

  async start(config) {
    this.config = config;
    const saved = await this.store.load();
    for (const entry of Array.isArray(saved.phones) ? saved.phones : []) {
      const phone = this.#restore(entry);
      if (phone && this.phones.size < MAX_PHONES) this.phones.set(phone.id, phone);
    }
    await this.#loadHouse();
    this.link.on('event', (item) => {
      const at = Math.min(Number(item.at) || this.now(), this.now());
      this.handleEvent(item.fields, at).catch((err) => logger.error('Zone event failed', err));
    });
    this.link.on('stats', (stats) => this.handleStats(stats));
    this.link.on('up', () => this.onLinkUp());
    this.link.on('down', (info) => this.onLinkDown(info));
    this.#configureLink();
    this.link.start();
    if (this.timers) {
      const every = (ms, fn) => {
        const timer = setInterval(() => fn().catch(() => {}), ms);
        timer.unref?.();
        this.intervals.push(timer);
      };
      every(this.timings.presenceMs, () => this.pingPresence());
      every(this.timings.heartbeatCheckMs, () => this.flush({ all: true }));
      every(this.timings.saveMs, () => this.save());
      every(this.timings.houseMs, () => this.#relocate());
    }
    await this.publishDevices();
    await this.updateStatus();
    // The restored phones: their states again (Gladys may have restarted too).
    await this.flush();
    logger.info(`Geofency integration started, ${this.phones.size} phone(s) known`);
  }

  /** Gladys restarted: send again what it may have lost. */
  async resync(config) {
    this.config = config;
    this.#configureLink();
    await this.#loadHouse();
    this.gladys.forgetPublishedStates?.();
    await this.publishDevices();
    this.status = null;
    await this.updateStatus();
    await this.flush({ all: true });
  }

  async reconfigure(config) {
    this.config = config;
    this.#configureLink();
    await this.#loadHouse();
    for (const phone of this.phones.values()) {
      // The home zones may have changed: at home follows, without a trigger
      // (nobody arrived, the rule changed).
      if (phone.lastEvent) phone.atHome = this.#isHome(phone);
      this.#locate(phone);
    }
    this.saveNeeded = true;
    this.gladys.forgetPublishedStates?.();
    await this.publishDevices();
    await this.updateStatus();
    await this.flush({ all: true });
    this.refreshWidget(true);
  }

  async stop() {
    this.stopped = true;
    for (const timer of this.intervals) clearInterval(timer);
    this.link.stop();
    await this.queue;
    await this.save();
    await this.store.flush();
  }

  #configureLink() {
    this.link.configure({ token: this.config.tokenValid ? this.config.token : '' });
  }

  // --- events -----------------------------------------------------------------

  /**
   * One zone event, from the receiver or the webhook.
   * @returns {Promise<{ ok: boolean, error?: string, test?: boolean } | undefined>}
   *   undefined once stopping
   */
  handleEvent(fields, at = this.now()) {
    return this.#serialized(() => this.#apply(fields, at));
  }

  /** The Gladys Plus webhook (sync): the apps get a plain answer. */
  async handleWebhook({ query, body, contentType } = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item !== undefined && item !== null) params.append(key, String(item));
      }
    }
    const result = await this.handleEvent(mergeFields(params, body, contentType ?? ''));
    if (result === undefined) {
      return { status: 503, contentType: 'text/plain', body: 'Stopping' };
    }
    if (!result.ok) {
      return {
        status: 400,
        contentType: 'text/plain',
        body: `Not a Geofency or Locative zone event (${result.error})`,
      };
    }
    return {
      status: 200,
      contentType: 'text/plain',
      body: result.test ? 'OK: test received' : 'OK',
    };
  }

  async #apply(fields, at) {
    const { event, error } = parseEvent(fields);
    if (error) {
      logger.debug(`Request that is not a zone event (${error}): ignored`);
      return { ok: false, error };
    }
    if (event.test) {
      logger.info('Test request received from Locative');
      return { ok: true, test: true };
    }
    let phone = this.phones.get(event.phoneId);
    let isNew = false;
    if (!phone) {
      if (this.phones.size >= MAX_PHONES) {
        this.problems.fail(
          'max-phones',
          `More than ${MAX_PHONES} phones: event of a new one ignored`,
        );
        return { ok: true };
      }
      phone = this.#newPhone(event.phoneId, event.source);
      this.phones.set(phone.id, phone);
      isNew = true;
    }
    let renamed = false;
    if (event.person && event.person !== phone.person) {
      phone.person = event.person;
      phone.name = event.person;
      renamed = !isNew;
    }
    if (isNew) {
      phone.name = defaultPhoneName(phone.id, phone.source, phone.person);
      logger.info(
        `New phone seen by ${event.source === 'locative' ? 'Locative' : 'Geofency'}: ${phone.name}`,
      );
    }

    // The date of the event (the phone's clock), else the reception time.
    const date = event.date !== null && event.date <= at + MAX_FUTURE_MS ? event.date : at;
    const last = phone.lastDates[event.zoneKey];
    if (last && this.#isRetry(event, last, at)) {
      logger.debug(`Retried or late event for zone ${event.zoneName}: ignored`);
      if (isNew || renamed) await this.publishDevices();
      return { ok: true };
    }
    // `raw`: the date as sent, for the retries (a clamped date moves with them).
    this.#remember(phone, event.zoneKey, {
      date,
      raw: event.date,
      entry: event.entry,
      receivedAt: at,
    });

    const wasHome = phone.atHome;
    const wasIn = phone.zones.has(event.zoneKey);
    // An entry into a zone already occupied, not a retry: its exit was lost
    // (iOS drops some). The phone left and came back: a new entry.
    const reentry = event.entry && wasIn;
    if (event.entry) {
      if (reentry) phone.zones.delete(event.zoneKey); // last entered again
      phone.zones.set(event.zoneKey, { name: event.zoneName, since: date });
      if (phone.zones.size > MAX_ZONES) {
        // The oldest entry whose exit was missed.
        phone.zones.delete(phone.zones.keys().next().value);
      }
    } else {
      phone.zones.delete(event.zoneKey);
    }
    // A late event of another zone does not move the last event backwards.
    if (!phone.lastEvent || date >= phone.lastEvent.at) {
      phone.lastEvent = { zone: event.zoneName, entry: event.entry, at: date };
      if (event.position) phone.position = event.position;
      this.#locate(phone);
    }
    phone.atHome = this.#isHome(phone);
    phone.dirty = true;
    this.saveNeeded = true;
    if (isNew || renamed) await this.publishDevices();

    // States first: a scene started by the events below reads the new ones.
    await this.#flushNow();
    const arrived = phone.atHome && (wasHome !== true || (reentry && this.#isHomeZone(event)));
    if (arrived) await this.#ping(phone, { force: true });

    const time = formatTime(date, this.#lang, at);
    const zoneData = { zone: event.zoneName, time, at_home: phone.atHome };
    if (event.entry) {
      await this.#fire('zone_entered', phone, zoneData);
    } else {
      // An exit is real even when the entry was missed (installed inside).
      await this.#fire('zone_exited', phone, zoneData);
    }
    if (arrived) {
      await this.#fire('arrived_home', phone, { time });
    } else if (!phone.atHome && wasHome !== false && this.#isHomeZone(event)) {
      // Leaving home; a first event "left Home" counts too (state unknown).
      await this.#fire('left_home', phone, { time });
    }
    this.refreshWidget(wasHome !== phone.atHome || isNew);
    await this.save();
    return { ok: true };
  }

  /** A retry of an event already applied, or an event older than the last one. */
  #isRetry(event, last, at) {
    if (event.date !== null && typeof last.raw === 'number') {
      if (event.date < last.raw) return true; // late
      // Same second: a retry if same direction; enter then exit is real.
      return event.date === last.raw && event.entry === last.entry;
    }
    return last.entry === event.entry && at - last.receivedAt < RETRY_WINDOW_MS;
  }

  #remember(phone, key, value) {
    delete phone.lastDates[key];
    phone.lastDates[key] = value;
    const keys = Object.keys(phone.lastDates);
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ZONES))) {
      delete phone.lastDates[old];
    }
  }

  #isHomeZone({ zoneKey, zoneName }) {
    const homes = this.config.homeZones;
    return homes.includes(fold(zoneName)) || homes.includes(fold(zoneKey));
  }

  #isHome(phone) {
    for (const [key, zone] of phone.zones) {
      if (this.#isHomeZone({ zoneKey: key, zoneName: zone.name })) return true;
    }
    return false;
  }

  // --- states -----------------------------------------------------------------

  flush({ all = false } = {}) {
    return this.#serialized(() => {
      if (all) for (const phone of this.phones.values()) phone.dirty = true;
      return this.#flushNow();
    });
  }

  async #flushNow() {
    const created = this.#createdDevices();
    const states = [];
    for (const phone of this.phones.values()) {
      if (!phone.dirty) continue;
      const device = created.get(deviceIds(this.gladys, phone.id).device);
      phone.dirty = false;
      if (!device) continue;
      const keys = new Set(
        (device.features ?? []).map((f) => f.external_id.slice(f.external_id.lastIndexOf(':') + 1)),
      );
      states.push(...buildStates(this.gladys, this.view(phone), { language: this.#lang, keys }));
    }
    if (!states.length) return;
    try {
      await this.gladys.publishChangedStates(states, { heartbeat: HEARTBEAT_MS });
      this.problems.recover('states', 'States accepted by Gladys again');
    } catch (err) {
      this.problems.fail('states', `States refused by Gladys: ${err.message}`);
    }
  }

  /** A device just added (or updated) in Gladys: every state, at once. */
  async onDeviceCreated(device) {
    const phone = this.phoneOf(device?.external_id);
    if (phone) {
      phone.dirty = true;
      await this.#serialized(async () => {
        await this.#flushNow();
        await this.#ping(phone, { force: true });
      });
    }
    this.refreshWidget(true);
  }

  /**
   * "Seen at home": a presence-sensor/push value at the arrival, then every
   * 5 minutes while the phone is in a home zone. Geofency says when it leaves:
   * no age limit, unlike a GPS tracker.
   */
  pingPresence() {
    return this.#serialized(async () => {
      for (const phone of this.phones.values()) {
        await this.#ping(phone);
      }
    });
  }

  async #ping(phone, { force = false } = {}) {
    if (!phone.atHome) return;
    const ids = deviceIds(this.gladys, phone.id);
    const device = this.#createdDevices().get(ids.device);
    if (!device?.features?.some((f) => f.external_id === ids.feature('presence'))) return;
    const now = this.now();
    if (!force && now - (phone.pingAt ?? -Infinity) < this.timings.presenceMs / 2) return;
    phone.pingAt = now;
    try {
      await this.gladys.publishState(ids.feature('presence'), 1);
      this.problems.recover('presence');
    } catch (err) {
      this.problems.fail('presence', `Presence refused by Gladys: ${err.message}`);
    }
  }

  // --- discovery ------------------------------------------------------------------

  async publishDevices() {
    const devices = [...this.phones.values()].map((phone) =>
      buildDevice(this.gladys, phone, { language: this.#lang, hasHouse: this.house !== null }),
    );
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.problems.recover('discovery');
    } catch (err) {
      this.problems.fail('discovery', `Discovered devices refused by Gladys: ${err.message}`);
    }
  }

  async rediscover() {
    await this.#relocate();
    await this.publishDevices();
  }

  /** Action `forget_phones`: the phones never added to Gladys leave the Discovery tab. */
  async forgetUnadded() {
    const created = this.#createdDevices();
    const forgotten = [...this.phones.values()].filter(
      (phone) => !created.has(deviceIds(this.gladys, phone.id).device),
    );
    if (!forgotten.length) {
      throw new ActionFailure(ACTION_ERRORS.nothing_to_forget);
    }
    for (const phone of forgotten) this.phones.delete(phone.id);
    logger.info(`${forgotten.length} phone(s) not added to Gladys forgotten`);
    this.saveNeeded = true;
    await this.save();
    await this.publishDevices();
    const text = {};
    for (const [language, value] of Object.entries(ACTION_DONE.forgotten)) {
      text[language] = value.replace('%d', String(forgotten.length));
    }
    return text;
  }

  // --- views ---------------------------------------------------------------------

  get #lang() {
    return this.config?.language ?? 'fr';
  }

  #createdDevices() {
    return new Map((this.gladys.devices ?? []).map((device) => [device.external_id, device]));
  }

  /** The phone of a device external id, or null. */
  phoneOf(externalId) {
    if (typeof externalId !== 'string') return null;
    for (const phone of this.phones.values()) {
      if (deviceIds(this.gladys, phone.id).device === externalId) return phone;
    }
    return null;
  }

  /** What the widget, the scenes and the states show of a phone. */
  view(phone) {
    const externalId = deviceIds(this.gladys, phone.id).device;
    const device = this.#createdDevices().get(externalId);
    // The current zone: the last one entered still occupied.
    let current = null;
    let home = null;
    for (const [key, zone] of phone.zones) {
      if (!current || zone.since >= current.since) current = zone;
      if (this.#isHomeZone({ zoneKey: key, zoneName: zone.name })) {
        if (!home || zone.since < home.since) home = zone;
      }
    }
    let status = 'unknown';
    if (phone.lastEvent) {
      status = phone.atHome ? 'home' : current ? 'zone' : 'away';
    }
    return {
      id: phone.id,
      externalId,
      added: device !== undefined,
      name: device?.name || phone.name,
      status,
      atHome: phone.atHome === true,
      zone: current?.name ?? null,
      since: status === 'home' ? home.since : (current?.since ?? null),
      lastEvent: phone.lastEvent,
      position: phone.position,
      distanceKm: phone.distanceKm,
    };
  }

  // --- house ----------------------------------------------------------------------

  #locate(phone) {
    // Restored phones have no position (never saved): keep their distance.
    if (!this.house) phone.distanceKm = null;
    else if (phone.position) phone.distanceKm = haversineKm(phone.position, this.house);
  }

  async #relocate() {
    const had = this.house !== null;
    await this.#loadHouse();
    if (had !== (this.house !== null)) {
      for (const phone of this.phones.values()) this.#locate(phone);
      await this.publishDevices();
    }
  }

  async #loadHouse() {
    let houses;
    try {
      houses = await this.gladys.getHouses();
      this.problems.recover('houses', 'Gladys houses read again');
    } catch (err) {
      this.problems.fail('houses', `Cannot read the Gladys houses (${err.message})`);
      return;
    }
    const located = (houses ?? []).filter(
      (house) => typeof house.latitude === 'number' && typeof house.longitude === 'number',
    );
    const wanted = this.config.house.toLowerCase();
    const house =
      (wanted && located.find((h) => String(h.name).toLowerCase() === wanted)) || located[0];
    this.house = house ? { latitude: house.latitude, longitude: house.longitude } : null;
  }

  // --- scene events ----------------------------------------------------------------

  async #fire(key, phone, data) {
    // Only the phones added to Gladys fire: a scene "any phone" must not run
    // for one the user left out.
    const view = this.view(phone);
    if (!view.added) return;
    logger.debug(`Scene event ${key} for phone ${phone.id}`);
    try {
      await this.gladys.publishSceneEvent(key, {
        device: view.externalId,
        phone: view.name,
        ...data,
      });
      this.problems.recover('scene');
    } catch (err) {
      this.problems.fail('scene', `Scene event refused by Gladys: ${err.message}`);
    }
  }

  // --- receiver link and status ----------------------------------------------------

  async onLinkUp() {
    this.problems.recover('link', 'Receiver reachable again');
    await this.updateStatus();
  }

  async onLinkDown({ wasConnected, failures, error }) {
    const reason = error?.code ?? error?.message ?? 'closed';
    if (wasConnected) {
      this.problems.fail('link', `Lost the link to the receiver (${reason})`);
    } else {
      logger.debug(`Receiver not reachable (${reason}), attempt ${failures}`);
    }
    if (failures < this.timings.restartAfterFailures) return;
    this.problems.fail('link', 'The receiver does not answer');
    await this.updateStatus();
    const now = this.now();
    if (now - this.restartAt < this.timings.restartIntervalMs) return;
    this.restartAt = now;
    try {
      await this.gladys.startContainer(RECEIVER_CONTAINER);
      logger.info('Receiver container started again');
    } catch (err) {
      logger.warn(`Cannot start the receiver container: ${err.message}`);
    }
  }

  handleStats({ unauthorized = 0, limited = 0, malformed = 0, dropped = 0 }) {
    if (unauthorized) {
      this.problems.fail('unauthorized', 'Requests refused: wrong or missing token');
    } else {
      this.problems.recover('unauthorized');
    }
    if (limited) {
      this.problems.fail('limited', 'Too many requests: events refused (HTTP 429)');
    } else {
      this.problems.recover('limited');
    }
    if (malformed) logger.debug(`${malformed} request(s) that are not zone events`);
    if (dropped) {
      this.problems.fail('dropped', 'Events dropped while the link to the receiver was down');
    }
  }

  async updateStatus() {
    let connected = this.link.connected;
    let message;
    if (!this.config.tokenValid) {
      connected = false;
      message = CONNECTION_TEXT.noToken;
    } else if (!connected) {
      message = CONNECTION_TEXT.receiverDown;
    }
    const key = JSON.stringify([connected, message && pick(message, 'en')]);
    if (key === this.status) return;
    try {
      await this.gladys.setConnectionStatus(connected, message);
      this.status = key;
      this.problems.recover('status');
    } catch (err) {
      this.problems.fail('status', `Connection status refused: ${err.message}`);
    }
  }

  refreshWidget(force = false) {
    const now = this.now();
    if (!force && now - (this.widgetAt ?? -Infinity) < 10_000) return;
    this.widgetAt = now;
    Promise.resolve(this.gladys.requestWidgetRefresh(WIDGET_KEY)).catch(() => {});
  }

  // --- persistence ----------------------------------------------------------------

  #newPhone(id, source) {
    return {
      id,
      name: defaultPhoneName(id, source, ''),
      person: '',
      source,
      firstSeen: this.now(),
      zones: new Map(),
      lastDates: Object.create(null),
      lastEvent: null,
      atHome: null,
      position: null,
      distanceKm: null,
      pingAt: null,
      dirty: false,
    };
  }

  #restore(entry) {
    if (!entry || typeof entry.id !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(entry.id)) {
      return null;
    }
    const source = entry.source === 'locative' ? 'locative' : 'geofency';
    const phone = this.#newPhone(entry.id, source);
    const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
    const str = (value, max = 64) =>
      typeof value === 'string' && value.length <= max ? value : null;
    phone.name = str(entry.name) || phone.name;
    phone.person = str(entry.person) ?? '';
    phone.firstSeen = number(entry.firstSeen) ?? phone.firstSeen;
    for (const zone of Array.isArray(entry.zones) ? entry.zones.slice(0, MAX_ZONES) : []) {
      if (str(zone?.key) && str(zone?.name) && number(zone?.since) !== null) {
        phone.zones.set(zone.key, { name: zone.name, since: zone.since });
      }
    }
    for (const [key, value] of Object.entries(entry.lastDates ?? {}).slice(-MAX_ZONES)) {
      if (number(value?.date) !== null && typeof value?.entry === 'boolean') {
        phone.lastDates[key] = {
          date: value.date,
          raw: number(value.raw),
          entry: value.entry,
          receivedAt: number(value.receivedAt) ?? value.date,
        };
      }
    }
    const last = entry.lastEvent;
    if (str(last?.zone) && typeof last?.entry === 'boolean' && number(last?.at) !== null) {
      phone.lastEvent = { zone: last.zone, entry: last.entry, at: last.at };
      phone.atHome = this.#isHome(phone);
    }
    phone.distanceKm = number(entry.distanceKm);
    phone.dirty = true;
    return phone;
  }

  async save() {
    if (!this.saveNeeded) return;
    this.saveNeeded = false;
    // Never a GPS position: zones, dates and the distance only.
    const phones = [...this.phones.values()].map((phone) => ({
      id: phone.id,
      name: phone.name,
      person: phone.person,
      source: phone.source,
      firstSeen: phone.firstSeen,
      zones: [...phone.zones].map(([key, zone]) => ({ key, name: zone.name, since: zone.since })),
      lastDates: phone.lastDates,
      lastEvent: phone.lastEvent,
      distanceKm: phone.distanceKm,
    }));
    await this.store.save({ version: 1, phones });
  }

  /** Runs fn after the previous events: states stay in order. */
  #serialized(fn) {
    const run = this.queue.then(() => (this.stopped ? undefined : fn()));
    this.queue = run.catch((err) => logger.error('Geofency update failed', err));
    return run;
  }
}
