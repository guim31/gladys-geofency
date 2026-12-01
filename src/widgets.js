// -----------------------------------------------------------------------------
// Dashboard widget (manifest `widgets`, Gladys 5.1+): `phones`.
//
// Every phone added to Gladys on one card, in a `card-list`: its name (as
// given in Gladys), a badge with its zone (green at home, blue in another
// zone, grey in none) and since when in the subtitle. Tapping a phone opens
// the detail panel of the core: last zone event, distance from home, and a map
// link (OpenStreetMap) when the user shares coordinates.
//
// In a `card-list`, a `date` replaces the subtitle (core front, v5.2.0): the
// time is written in the subtitle instead.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { WIDGET_KEY } from './hub.js';
import { mapUrl, zoneLabel } from './scenes.js';
import { eventText, formatNumber, formatTime, NAMES, pick } from './texts.js';

export { WIDGET_KEY };

// A `list` card-list shows 8 items at most.
export const MAX_ITEMS = 8;

export const TEXT = {
  empty: {
    en: 'No phone has sent a zone event yet: set the webhook in Geofency or Locative.',
    fr: "Aucun téléphone n'a encore envoyé d'événement de zone : réglez le webhook dans Geofency ou Locative.",
    de: 'Noch kein Telefon hat ein Zonenereignis gesendet: Richte den Webhook in Geofency oder Locative ein.',
    es: 'Ningún teléfono ha enviado todavía un evento de zona: configure el webhook en Geofency o Locative.',
  },
  more: {
    en: '%d more phone(s) not shown.',
    fr: '%d autre(s) téléphone(s) non affiché(s).',
    de: '%d weitere(s) Telefon(e) nicht angezeigt.',
    es: '%d teléfono(s) más no mostrado(s).',
  },
  since: { en: 'since %t', fr: 'depuis %t', de: 'seit %t', es: 'desde %t' },
  map: { en: 'Map', fr: 'Carte', de: 'Karte', es: 'Mapa' },
};

const BADGE_COLORS = {
  home: WIDGET_COLORS.SUCCESS,
  zone: WIDGET_COLORS.INFO,
  away: WIDGET_COLORS.NEUTRAL,
  unknown: WIDGET_COLORS.NEUTRAL,
};

function detail(view, language) {
  // French typography: a space before the colon.
  const line = (label, value) => `${label}${language === 'fr' ? ' : ' : ': '}${value}`;
  const names = NAMES[language];
  const lines = [];
  if (view.lastEvent) lines.push(line(names.last_event, eventText(view.lastEvent, language)));
  if (view.distanceKm !== null) {
    lines.push(line(names.distance_home, `${formatNumber(view.distanceKm, language)} km`));
  }
  return lines.join('\n');
}

/**
 * @param {object} hub
 * @param {{ language?: string }} request
 */
export function buildContent(hub, { language = 'en' } = {}) {
  const lang = NAMES[language] ? language : 'en';
  const views = [...hub.phones.values()]
    .map((phone) => hub.view(phone))
    .filter((view) => view.added)
    .sort((a, b) => a.name.localeCompare(b.name, lang));
  if (views.length === 0) {
    return {
      ttl_seconds: 300,
      components: [{ type: 'text', variant: 'body', text: pick(TEXT.empty, lang) }],
    };
  }
  const now = hub.now();
  const share = hub.config?.shareCoordinates === true;
  const items = views.slice(0, MAX_ITEMS).map((view) => {
    const item = {
      title: view.name,
      badge: { text: zoneLabel(view, lang).slice(0, 40), color: BADGE_COLORS[view.status] },
    };
    const at = view.since ?? view.lastEvent?.at ?? null;
    if (at !== null)
      item.subtitle = pick(TEXT.since, lang).replace('%t', formatTime(at, lang, now));
    const description = detail(view, lang);
    if (description) item.description = description;
    if (share && view.position) {
      item.links = [{ url: mapUrl(view.position), label: pick(TEXT.map, lang) }];
    }
    return item;
  });
  const components = [{ type: 'card-list', display: 'list', items }];
  if (views.length > MAX_ITEMS) {
    components.push({
      type: 'text',
      variant: 'caption',
      text: pick(TEXT.more, lang).replace('%d', String(views.length - MAX_ITEMS)),
    });
  }
  // The hub refreshes the widget on every arrival and departure.
  return { ttl_seconds: 300, components };
}

export const WIDGETS = {
  [WIDGET_KEY]: {
    get(hub, request) {
      return buildContent(hub, request ?? {});
    },
  },
};
