// -----------------------------------------------------------------------------
// Every text the container produces, in the four languages of the Gladys
// interface (German says "du", Spanish "usted"). Picked with the `language`
// field of the configuration: a device integration and its scene actions do
// not receive the user's language (a widget does).
// -----------------------------------------------------------------------------

export const pick = (table, language) => table[language] ?? table.en;

// Feature names (frozen at the device creation in Gladys).
export const NAMES = {
  en: {
    at_home: 'At home',
    presence: 'Presence',
    zone: 'Current zone',
    last_event: 'Last zone event',
    distance_home: 'Distance from home (last zone)',
  },
  fr: {
    at_home: 'À la maison',
    presence: 'Présence',
    zone: 'Zone actuelle',
    last_event: 'Dernière entrée ou sortie',
    distance_home: 'Distance maison (dernière zone)',
  },
  de: {
    at_home: 'Zu Hause',
    presence: 'Anwesenheit',
    zone: 'Aktuelle Zone',
    last_event: 'Letztes Zonenereignis',
    distance_home: 'Entfernung Zuhause (letzte Zone)',
  },
  es: {
    at_home: 'En casa',
    presence: 'Presencia',
    zone: 'Zona actual',
    last_event: 'Último evento de zona',
    distance_home: 'Distancia de casa (última zona)',
  },
};

// The `zone` text of a phone in no zone, and the widget badges.
export const STATUS_LABELS = {
  en: { home: 'At home', away: 'No zone', unknown: 'No data' },
  fr: { home: 'À la maison', away: 'Hors zone', unknown: 'Aucune donnée' },
  de: { home: 'Zu Hause', away: 'Keine Zone', unknown: 'Keine Daten' },
  es: { home: 'En casa', away: 'Fuera de zona', unknown: 'Sin datos' },
};

// `last_event` text: "Entered Office, 01/12 14:05".
export const EVENT_TEXT = {
  en: { enter: 'Entered %z, %t', exit: 'Left %z, %t' },
  fr: { enter: 'Entrée dans %z, %t', exit: 'Sortie de %z, %t' },
  de: { enter: 'Betreten: %z, %t', exit: 'Verlassen: %z, %t' },
  es: { enter: 'Entrada en %z, %t', exit: 'Salida de %z, %t' },
};

// Connection status shown in the Configuration screen (multi-language).
export const CONNECTION_TEXT = {
  receiverDown: {
    en: 'The receiver of the zone events does not answer: restart the integration.',
    fr: "Le récepteur des entrées et sorties de zone ne répond pas : redémarrez l'intégration.",
    de: 'Der Empfänger der Zonenereignisse antwortet nicht: Starte die Integration neu.',
    es: 'El receptor de los eventos de zona no responde: reinicie la integración.',
  },
  noToken: {
    en: 'Choose a secret token of at least 8 characters: the local address refuses events until then.',
    fr: "Choisissez un jeton secret d'au moins 8 caractères : l'adresse locale refuse les événements en attendant.",
    de: 'Wähle ein geheimes Token mit mindestens 8 Zeichen: Bis dahin lehnt die lokale Adresse Ereignisse ab.',
    es: 'Elija un token secreto de al menos 8 caracteres: hasta entonces la dirección local rechaza los eventos.',
  },
  initFailed: {
    en: 'The integration could not start: see its logs.',
    fr: "L'intégration n'a pas pu démarrer : consultez ses journaux.",
    de: 'Die Integration konnte nicht starten: Sieh dir ihre Protokolle an.',
    es: 'La integración no ha podido iniciarse: consulte sus registros.',
  },
};

// Errors of the scene action and of the manual action.
export const ACTION_ERRORS = {
  unknown_phone: {
    en: 'This phone has not sent any zone event to the integration yet.',
    fr: "Ce téléphone n'a encore envoyé aucun événement de zone à l'intégration.",
    de: 'Dieses Telefon hat der Integration noch kein Zonenereignis gesendet.',
    es: 'Este teléfono todavía no ha enviado ningún evento de zona a la integración.',
  },
  nothing_to_forget: {
    en: 'Every phone is added to Gladys: nothing to forget.',
    fr: 'Tous les téléphones sont ajoutés à Gladys : rien à oublier.',
    de: 'Alle Telefone sind in Gladys hinzugefügt: Nichts zu vergessen.',
    es: 'Todos los teléfonos están añadidos a Gladys: nada que olvidar.',
  },
};

export const ACTION_DONE = {
  forgotten: {
    en: '%d phone(s) not added to Gladys forgotten.',
    fr: '%d téléphone(s) non ajouté(s) à Gladys oublié(s).',
    de: '%d nicht in Gladys hinzugefügte(s) Telefon(e) vergessen.',
    es: '%d teléfono(s) no añadido(s) a Gladys olvidado(s).',
  },
};

/** The default name of a phone: the `person` of its URL, else app + id. */
export function defaultPhoneName(id, source, person) {
  if (person) return person;
  return `${source === 'locative' ? 'Locative' : 'Geofency'} ${id.slice(0, 6)}`;
}

const LOCALES = { en: 'en-GB', fr: 'fr-FR', de: 'de-DE', es: 'es-ES' };

/**
 * A time for a text feature or a scene: `14:05` today, `03/11 14:05` before.
 * @param {number} ms
 * @param {string} language
 * @param {number | null} now null: always the full date
 */
export function formatTime(ms, language, now) {
  const locale = LOCALES[language] ?? LOCALES.en;
  const date = new Date(ms);
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const sameDay =
    now !== null && new Date(now).toLocaleDateString(locale) === date.toLocaleDateString(locale);
  if (sameDay) {
    return time;
  }
  const day = date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
  return `${day} ${time}`;
}

/** `12.3` with the decimal separator of the language. */
export function formatNumber(value, language, digits = 1) {
  return value.toLocaleString(LOCALES[language] ?? LOCALES.en, {
    maximumFractionDigits: digits,
  });
}

/** The `last_event` text of a phone. */
export function eventText(lastEvent, language) {
  const texts = pick(EVENT_TEXT, language);
  return texts[lastEvent.entry ? 'enter' : 'exit']
    .replace('%z', lastEvent.zone)
    .replace('%t', formatTime(lastEvent.at, language, null));
}

// The sentence of the scene action `get_phone`.
const SENTENCES = {
  en: {
    home: '%s is at home since %t',
    zone: '%s is in %z since %t',
    away: '%s left %z at %t',
    unknown: '%s has sent no zone event yet',
  },
  fr: {
    home: '%s est à la maison depuis %t',
    zone: '%s est dans la zone %z depuis %t',
    away: '%s a quitté %z à %t',
    unknown: "%s n'a encore envoyé aucun événement de zone",
  },
  de: {
    home: '%s ist seit %t zu Hause',
    zone: '%s ist seit %t in %z',
    away: '%s hat %z um %t verlassen',
    unknown: '%s hat noch kein Zonenereignis gesendet',
  },
  es: {
    home: '%s está en casa desde %t',
    zone: '%s está en %z desde %t',
    away: '%s salió de %z a las %t',
    unknown: '%s todavía no ha enviado ningún evento de zona',
  },
};

/** "Alice is in Office since 14:05." */
export function phoneSentence(view, language, now) {
  const texts = pick(SENTENCES, language);
  const fill = (template, zone, at) =>
    template
      .replace('%s', view.name)
      .replace('%z', zone ?? '')
      .replace('%t', at === null ? '' : formatTime(at, language, now));
  if (view.status === 'unknown') return `${fill(texts.unknown, null, null)}.`;
  if (view.status === 'home') return `${fill(texts.home, null, view.since)}.`;
  if (view.status === 'zone') return `${fill(texts.zone, view.zone, view.since)}.`;
  return `${fill(texts.away, view.lastEvent.zone, view.lastEvent.at)}.`;
}
