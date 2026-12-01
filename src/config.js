// -----------------------------------------------------------------------------
// DEFAULT_CONFIG mirrors the manifest defaults (test/manifest.test.js checks
// it), normalizeConfig turns what Gladys returns into checked values.
// -----------------------------------------------------------------------------

import { fold } from './geofency/parse.js';

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

export const MIN_TOKEN_LENGTH = 8;

export const DEFAULT_CONFIG = {
  token: '',
  home_zones: 'Home, Maison',
  house: '',
  share_coordinates: false,
  language: 'fr',
};

const text = (value) => (typeof value === 'string' ? value.trim() : '');

function bool(value, fallback) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

/**
 * @param {Record<string, unknown>} raw the configuration returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const token = text(source.token);
  // Empty: the default, rather than "nobody is ever home".
  const homeZones = (text(source.home_zones) || DEFAULT_CONFIG.home_zones)
    .split(/[,;\n]+/)
    .map(fold)
    .filter(Boolean);
  return {
    token,
    tokenValid: token.length >= MIN_TOKEN_LENGTH,
    homeZones,
    house: text(source.house),
    shareCoordinates: bool(source.share_coordinates, DEFAULT_CONFIG.share_coordinates),
    language: LANGUAGES.includes(source.language) ? source.language : DEFAULT_CONFIG.language,
  };
}
