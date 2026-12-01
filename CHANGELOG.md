# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-01

### Added

- Presence from the zones of the Geofency iOS app, and of Locative: one device
  per phone with at home, presence (for "Check user presence"), current zone,
  last zone event and distance from home of the last event.
- A local receiver protected by a secret token, and the Gladys Plus webhook to
  receive the events away from home.
- Scene triggers: a phone arrives home, leaves home, enters a zone, leaves a
  zone. Scene action "Get where a phone is". Dashboard widget "Phones and
  zones".
- Retried and late webhooks are ignored; overlapping zones and iBeacons are
  supported.

[Unreleased]: https://github.com/guim31/gladys-geofency/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-geofency/releases/tag/v1.0.0
