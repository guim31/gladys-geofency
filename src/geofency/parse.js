// -----------------------------------------------------------------------------
// A zone event of Geofency or Locative -> a plain, checked object.
//
// Geofency (webhook, POST JSON or form, or GET): `entry` "1" (enter) / "0"
// (exit), `name` (zone name), `id` (zone id), `device` (an id of the phone),
// `date` (ISO 8601), `latitude`/`longitude` (centre of the zone),
// `currentLatitude`/`currentLongitude` (the phone, when sent), `radius`,
// `address`, and `beaconUUID`/`major`/`minor` for an iBeacon.
// Locative (POST form or GET): `trigger` enter/exit/test, `id` (the location
// id typed in the app: the zone), `device`, `latitude`, `longitude`,
// `timestamp` (Unix seconds).
//
// Formats from the documentation of both apps and from the tests of the Home
// Assistant `geofency` and `locative` integrations (Apache 2.0).
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';

export const MAX_ZONE_LENGTH = 64;
export const MAX_PERSON_LENGTH = 40;

const text = (value) =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
    : '';

const cut = (value, max) => (value.length > max ? value.slice(0, max).trim() : value);

/** The id of a phone: the device id the app sends, normalized (or hashed). */
export function phoneIdOf(device) {
  const raw = text(device);
  if (!raw) return null;
  if (/^[A-Za-z0-9_-]{1,64}$/.test(raw)) return raw.toLowerCase();
  return createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

function coordinate(value, limit) {
  const number = typeof value === 'number' ? value : Number(text(value).replace(',', '.'));
  if (text(value) === '' || !Number.isFinite(number) || Math.abs(number) > limit) return null;
  return number;
}

function position(latitude, longitude) {
  const lat = coordinate(latitude, 90);
  const lon = coordinate(longitude, 180);
  // 0,0 is what an app sends when it has no fix.
  if (lat === null || lon === null || (lat === 0 && lon === 0)) return null;
  return { latitude: lat, longitude: lon };
}

function entryOf(value) {
  const raw = text(value).toLowerCase();
  if (['1', 'true', 'enter', 'entry'].includes(raw)) return true;
  if (['0', 'false', 'exit'].includes(raw)) return false;
  return null;
}

function dateOf(value) {
  const raw = text(value);
  // An ISO 8601 date (Geofency); anything else is no date, not year 2001.
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw)) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function timestampOf(value) {
  const raw = text(value);
  if (!raw) return null;
  const number = Number(raw);
  if (!Number.isFinite(number) || number <= 0) return dateOf(raw);
  // Seconds (Locative), or milliseconds from a tool that sends them.
  return number < 1e11 ? Math.round(number * 1000) : Math.round(number);
}

/**
 * @param {Record<string, unknown>} fields the body merged over the query
 * @returns {{ event?: object, error?: string }} `error`: a short English
 *   reason (`not_an_event`, `no_device`, `no_zone`, `bad_entry`)
 */
export function parseEvent(fields) {
  if (!fields || typeof fields !== 'object') return { error: 'not_an_event' };
  const isGeofency = fields.entry !== undefined;
  const isLocative = !isGeofency && fields.trigger !== undefined;
  if (!isGeofency && !isLocative) return { error: 'not_an_event' };

  const person = cut(text(fields.person), MAX_PERSON_LENGTH);
  const phoneId = phoneIdOf(fields.device);
  if (isLocative && text(fields.trigger).toLowerCase() === 'test') {
    // The "test" button of Locative: answered, never applied.
    return { event: { source: 'locative', test: true, phoneId, person } };
  }
  if (!phoneId) return { error: 'no_device' };

  const entry = entryOf(isGeofency ? fields.entry : fields.trigger);
  if (entry === null) return { error: 'bad_entry' };

  const zoneName = cut(text(isGeofency ? fields.name || fields.id : fields.id), MAX_ZONE_LENGTH);
  if (!zoneName) return { error: 'no_zone' };
  // Geofency keeps the id of a zone when it is renamed; Locative only has the
  // location id. Case-insensitive: "Home" and "home" are one zone.
  const zoneKey = cut(text(isGeofency ? fields.id || fields.name : fields.id), MAX_ZONE_LENGTH)
    .toLowerCase()
    .normalize('NFC');

  const current = position(fields.currentLatitude, fields.currentLongitude);
  const centre = position(fields.latitude, fields.longitude);
  return {
    event: {
      source: isGeofency ? 'geofency' : 'locative',
      test: false,
      phoneId,
      person,
      entry,
      zoneName,
      zoneKey,
      beacon: isGeofency && text(fields.beaconUUID) !== '',
      date: isGeofency ? dateOf(fields.date) : timestampOf(fields.timestamp),
      // Where the phone is: its own position when sent, else the zone.
      position: current ?? centre,
    },
  };
}

/** Matches a zone against the home names of the configuration. */
export function fold(value) {
  return String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
