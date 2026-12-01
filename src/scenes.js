// -----------------------------------------------------------------------------
// Scene actions (manifest `scene_actions`, Gladys 5.1+).
//
// `get_phone`: where is this person? A ready-made sentence for a message or a
// voice answer, and the raw values for the conditions of the scene. Read from
// the last zone events: no request, instant. The map link stays empty unless
// the user shares coordinates.
// -----------------------------------------------------------------------------

import { ActionFailure } from './hub.js';
import { ACTION_ERRORS, formatTime, phoneSentence, pick, STATUS_LABELS } from './texts.js';

/** OpenStreetMap link to a position. */
export function mapUrl(position) {
  const lat = position.latitude.toFixed(5);
  const lon = position.longitude.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
}

/** The text of the `zone` state: the zone, "At home"... or "No zone". */
export function zoneLabel(view, language) {
  const labels = pick(STATUS_LABELS, language);
  if (view.status === 'zone' || view.status === 'home') return view.zone;
  return labels[view.status];
}

export const SCENE_ACTIONS = {
  async get_phone(hub, { fields = {} }) {
    const language = hub.config?.language ?? 'fr';
    const phone = hub.phoneOf(fields.device);
    if (!phone) {
      throw new ActionFailure(ACTION_ERRORS.unknown_phone);
    }
    const view = hub.view(phone);
    const now = hub.now();
    return {
      sentence: phoneSentence(view, language, now),
      phone: view.name,
      at_home: view.atHome,
      zone: view.zone ?? '',
      since: view.since === null ? '' : formatTime(view.since, language, now),
      last_event: view.lastEvent ? formatTime(view.lastEvent.at, language, now) : '',
      distance_km: view.distanceKm === null ? -1 : Math.round(view.distanceKm * 10) / 10,
      map_url: hub.config?.shareCoordinates && view.position ? mapUrl(view.position) : '',
    };
  },
};
