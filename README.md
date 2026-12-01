# Geofency for Gladys Assistant

Gladys Assistant integration that turns the zones of the
[Geofency](https://www.geofency.com/) iOS app into presence in Gladys, without
any cloud service: Geofency calls a webhook when the iPhone enters or leaves a
zone (GPS zone or iBeacon). The same receiver understands the webhooks of
**Locative**. Each phone becomes a device in Gladys:

- at home (from the zones you name "home"), presence for the core's "Check user
  presence" scene action, current zone, last zone event;
- distance from home of the last event (the position itself stays in the
  integration unless you choose to share it);
- scene triggers when a phone arrives home, leaves home, enters or leaves a
  zone; a scene action that answers "where is Alice, since when"; a dashboard
  widget with every phone and its zone.

**Developed without the hardware: feedback welcome.** The tests replay the
webhooks of Geofency and Locative in their exact formats (JSON and form, unit
tests and the Docker image under the sandbox constraints of Gladys); it has not
run with a real iPhone nor on a real Gladys instance yet. Please report how it
works on [the issues](https://github.com/guim31/gladys-geofency/issues).

## Requirements

- Gladys Assistant 5.2.0 or later (sub-container ports and Gladys Plus
  webhooks).
- An iPhone with Geofency (paid) or Locative.
- To receive events away from home: Gladys Plus, or a VPN to the home network.

## Installation

In Gladys: **Integrations → Install from GitHub**, address
`https://github.com/guim31/gladys-geofency`. Then choose a secret token and set
the webhook in the app: the configuration screen shows the address. Details in
[docs/en.md](docs/en.md).

## How it works

- A small `receiver` sub-container publishes an HTTP port (picked by Gladys) and
  accepts `POST` (JSON or form) or `GET` requests carrying the secret token (in
  the path, a `token` parameter, or as the HTTP Basic password). It forwards the
  events to the main container over the private network of the integration.
- From anywhere, the Gladys Plus webhook `zone_event` relays the same requests;
  its URL is the secret, no token needed.
- A phone is in a set of zones (they can overlap); it is at home while one of
  them is a home zone. Retried webhooks (same zone, same date) and late ones are
  ignored.

## Limits

- Only zone entries and exits: no GPS track. iOS may delay an event by a few
  minutes.
- Opening the port on the Internet is not recommended: use Gladys Plus or a
  VPN.
- 20 phones at most. Coordinates are kept in memory only.

## Development

```bash
npm ci
npm run format:check && npm run lint && npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

See [CLAUDE.md](CLAUDE.md) for the project rules and the notes on Geofency.

## Credits

- The webhook formats of Geofency and Locative, as documented by the apps and
  by the [Home Assistant geofency](https://www.home-assistant.io/integrations/geofency/)
  and [locative](https://www.home-assistant.io/integrations/locative/)
  integrations (Apache 2.0), whose tests gave the shape of the fixtures. The
  ids and positions of the fixtures are invented.
- Built from the official
  [Gladys integration template](https://github.com/GladysAssistant/integration-template-js)
  and on the architecture of [gladys-torque](https://github.com/guim31/gladys-torque)
  (receiver sub-container and Gladys Plus webhook) and
  [gladys-owntracks](https://github.com/guim31/gladys-owntracks) (presence).

- Cover: the official Geofency app icon, from [geofency.com](https://www.geofency.com/).

Not affiliated with Geofency, Locative nor Apple.

## License

Apache-2.0, see [LICENSE](LICENSE).
