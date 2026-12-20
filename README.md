# weather-mcp

An MCP server for US weather from the National Weather Service (api.weather.gov). It gives forecasts, hourly
forecasts, current conditions and active alerts for any point in the United States. It also gives everything in one
line that fits a Meshtastic text message. NWS needs no key.

It runs as a remote MCP server (Streamable HTTP, with its own OAuth) or over stdio for a local client.

## Tools

Every tool takes a `latitude` and `longitude` in decimal degrees. Leave both out to use the server's default place
(`DEFAULT_LATITUDE`, `DEFAULT_LONGITUDE`). Each answer is text for an agent, plus the same facts as structured data
for a program.

| Tool               | What it gives                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `weather_forecast` | The forecast in 12-hour periods (Today, Tonight, Monday...). `periods` 1 to 14, `detail` short or detailed. |
| `weather_hourly`   | The forecast for each hour ahead: temperature, sky, chance of precipitation, wind.                          |
| `weather_now`      | The latest observation from the nearest station, in °F and mph.                                             |
| `weather_alerts`   | Every active alert for the point, with its stable id. `full: true` adds the text and what to do.            |
| `weather_brief`    | Alerts, now, and the next three periods in one line, cut to `max_bytes` (default 200).                      |

### For a program that broadcasts alerts

`weather_alerts` returns each alert's NWS id. Keep the ids you have sent. An id you have not seen is a new alert or
an update (its `messageType` says which). An id that is gone has expired or been cancelled.

### When NWS is down

NWS's forecast endpoint sometimes answers 503 for a few minutes. The server then gives its last forecast, up to 6
hours old, and says so. Alerts are never served from an old copy: they are fetched at most a minute apart.

## Setup with Docker Compose

1. Make the folders and the settings file, readable only by you:

   ```sh
   mkdir -p /docker/weather-mcp/data && chmod 700 /docker/weather-mcp
   install -m 600 /dev/null /docker/weather-mcp/weather.env
   ```

2. Fill in `weather.env` (see [Settings](#settings-weatherenv)).

3. Start the service. The image is `ghcr.io/murphy360/weather-mcp:main`. It listens on port 8080 and keeps its
   state in `/data`.

### Settings (`weather.env`)

See `.env.example`. Only `PUBLIC_URL` and `OWNER_PASSWORD` are needed.

| Setting                                 | What it does                                                          |
| --------------------------------------- | --------------------------------------------------------------------- |
| `PUBLIC_URL`                            | The public URL of the MCP endpoint, e.g. `https://host/mcp/weather`.  |
| `OWNER_PASSWORD`                        | What you type to approve a client. At least 12 characters.            |
| `DEFAULT_LATITUDE`, `DEFAULT_LONGITUDE` | Optional. The place a tool uses when the caller sends none.           |
| `NWS_USER_AGENT`                        | Optional. The User-Agent sent to NWS. NWS asks that it names the app. |
| `OAUTH_STATIC_CLIENTS`, `MCP_API_KEYS`  | Optional. Other clients and bots, as in mychart-mcp.                  |

### What is stored

`/data/oauth.json` holds the client registrations. Nothing else is stored. Weather answers are cached in memory
only.

## Connecting a client

- **claude.ai** (Settings > Connectors > Add custom connector): enter `PUBLIC_URL`. Claude registers itself. You
  approve it with `OWNER_PASSWORD`.
- **Grok and other clients with a fixed client id**: list them in `OAUTH_STATIC_CLIENTS` as `id=https://redirect`.
- **Bots**: put `name:<sha256 of a key>` in `MCP_API_KEYS` and send the key as `Authorization: Bearer <key>`.
  Make a key and its hash with `key=$(openssl rand -hex 32); echo "$key"; printf %s "$key" | sha256sum`.
- **Local stdio** (Claude Code, Claude Desktop): `npm install && npm run build`, then `npm start`.

## Development

Tests run in Docker and never contact NWS: they use a made-up NWS (`test/fake.ts`).

```sh
docker build --target test -t weather-mcp-test:me .
docker run --rm -v "$PWD:/src" weather-mcp-test:me sh -c "npm run typecheck && npm test"
```

The live check calls every tool against the real NWS and prints the answers (`scripts/live-check.ts`). It runs
from the Actions tab (workflow `live-check`), and on a pull request that changes the NWS parser. It is not part of
the required CI, because NWS can be down. By hand: `npm run live-check`.
