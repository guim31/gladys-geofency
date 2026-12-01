// -----------------------------------------------------------------------------
// A phone seen by Geofency or Locative -> Gladys device, and phone view ->
// feature states.
//
// One device per phone, keyed on the `device` id the app sends (a UUID kept
// for the life of the app). Named after the `person` parameter of its URL,
// else "Geofency 4a7fe3"; the user renames it in Gladys.
//
// Couples chosen among those the Gladys front knows (test/gladys-rules.test.js):
// - at home: presence-sensor/binary, a state scenes can test and trigger on;
// - presence: presence-sensor/push, the couple the core's "Check user
//   presence" scene action reads (a value received in the last N minutes
//   means "seen at home"), like the Bluetooth presence of the core and
//   gladys-owntracks;
// - current zone and last zone event: two text/text (two features of one
//   couple: the dashboard shows their names);
// - distance from home of the last event: distance-sensor/decimal in km, only
//   with a located Gladys house.
// No coordinates in any feature: they stay in the container (a map link only
// when the user shares them, in the widget and the scene action).
//
// Feature keys are forever: never renamed.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as CAT,
  DEVICE_FEATURE_TYPES as TYPE,
  DEVICE_FEATURE_UNITS as UNIT,
} from '@gladysassistant/integration-sdk';
import { eventText, NAMES, STATUS_LABELS, pick } from './texts.js';

export const DEVICE_TYPE = 'phone';
export const MAX_DISTANCE_KM = 20_040; // half the Earth's circumference

export const FEATURES = {
  at_home: { category: CAT.PRESENCE_SENSOR, type: TYPE.SENSOR.BINARY, min: 0, max: 1 },
  presence: { category: CAT.PRESENCE_SENSOR, type: TYPE.SENSOR.PUSH, min: 0, max: 1 },
  zone: { category: CAT.TEXT, type: TYPE.TEXT.TEXT, min: 0, max: 0 },
  last_event: { category: CAT.TEXT, type: TYPE.TEXT.TEXT, min: 0, max: 0 },
  distance_home: {
    category: CAT.DISTANCE_SENSOR,
    type: TYPE.SENSOR.DECIMAL,
    unit: UNIT.KM,
    min: 0,
    max: MAX_DISTANCE_KM,
    needsHouse: true,
  },
};

export function deviceIds(gladys, id) {
  return gladys.externalIds(DEVICE_TYPE, id);
}

/** The feature key of a feature external id (`...:phone:abc:zone` -> `zone`). */
export function featureKeyOf(externalId) {
  return externalId.slice(externalId.lastIndexOf(':') + 1);
}

/**
 * @param {object} gladys
 * @param {{ id: string, name: string, source: string }} phone
 * @param {{ language: string, hasHouse: boolean }} options
 */
export function buildDevice(gladys, phone, { language, hasHouse }) {
  const names = NAMES[language] ?? NAMES.en;
  const ids = deviceIds(gladys, phone.id);
  const features = Object.entries(FEATURES)
    .filter(([, spec]) => hasHouse || !spec.needsHouse)
    .map(([key, { category, type, unit, min, max }]) => ({
      name: names[key],
      external_id: ids.feature(key),
      selector: ids.feature(key),
      category,
      type,
      ...(unit ? { unit } : {}),
      min,
      max,
      read_only: true,
      has_feedback: false,
    }));
  return {
    name: phone.name,
    external_id: ids.device,
    selector: ids.device,
    model: phone.source === 'locative' ? 'Locative' : 'Geofency',
    // Pushed by the zone events: never polled.
    should_poll: false,
    features,
  };
}

/**
 * The states of a phone view, for the features the device has (`keys`). The
 * presence push is not here: it is a "seen at home" ping, sent by the hub.
 * @returns {{ device_feature_external_id: string, state?: number, text?: string }[]}
 */
export function buildStates(gladys, view, { language, keys }) {
  const ids = deviceIds(gladys, view.id);
  const states = [];
  if (view.status === 'unknown') return states;
  const add = (key, value) => {
    if (!keys.has(key) || value === null || value === undefined || value === '') return;
    states.push(
      typeof value === 'string'
        ? { device_feature_external_id: ids.feature(key), text: value }
        : { device_feature_external_id: ids.feature(key), state: value },
    );
  };
  add('at_home', view.atHome ? 1 : 0);
  add('zone', view.zone ?? pick(STATUS_LABELS, language).away);
  add('last_event', eventText(view.lastEvent, language));
  if (view.distanceKm !== null) {
    add('distance_home', Math.round(view.distanceKm * 10) / 10);
  }
  return states;
}
