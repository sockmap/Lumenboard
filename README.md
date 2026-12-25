<img src="docs/logo.svg" width="72" alt="">

# Lumenboard

**Keep the lights on.** A self-hosted uptime monitor and incident board in one Node process and one SQLite file.

![The board, with one service down](docs/board-light.png)

On the board every monitor is a house in a small town at night. Its windows are lit while it is healthy, dimmed when it is degraded and dark when it is down. In the history rows, taller bars mean trouble, so nothing depends on colour alone.

| Monitor, dark | Status page | Phone |
| --- | --- | --- |
| ![Response times and 90 day history](docs/monitor-dark.png) | ![Public status page](docs/status-light.png) | ![Board on a phone](docs/board-mobile.png) |

The pictures come from `npm run demo`, whose services and history are simulated.

## What it does

- Checks websites and APIs (status code, text in the body, response time), TCP ports, and TLS certificates (trust and days until expiry).
- Retries inside a check, needs several bad checks in a row before it opens an incident, and holds one incident open while a service flaps.
- Opens, escalates, eases and resolves incidents on its own, each with a timeline you can add private notes or public updates to.
- Updates every open page over server-sent events.
- Draws response times and works out uptime from the stored checks.
- Serves a status page at `/status` that shows only the monitors you pick, never their addresses or error details.
- Sends signed webhooks from a queue that survives restarts and retries with growing delays.

The server has no runtime npm dependencies. It uses Node's own `node:sqlite`, `node:http` and `node:crypto`. The interface is React, Tailwind and Phosphor duotone icons.

## Run it

You need Node 24 or newer. It was built and tested on Node 26.

```
npm ci
npm run build
npm start
```

```
Lumenboard is running at http://127.0.0.1:41700
Data file: <current folder>/data/lumenboard.db
Allowed private networks: none, only public addresses can be monitored
```

Open the address and create the account. To look around with simulated data first, run `npm run build` and then `npm run demo`, which uses port 41730 and a temporary database.

Forgot the password? Stop the server and run `npm run reset-account`. Monitors and history are kept.

### Settings

All settings are environment variables, read once at start.

| Variable | Default | Meaning |
| --- | --- | --- |
| `LUMENBOARD_HOST` | `127.0.0.1` | Address to listen on |
| `LUMENBOARD_PORT` | `41700` | Port to listen on |
| `LUMENBOARD_ORIGIN` | none | The address people open, such as `https://status.example.com`. Required when the host is not loopback |
| `LUMENBOARD_ALLOW_NETWORKS` | none | Private ranges that may be contacted, such as `10.0.0.0/8,127.0.0.0/8` |
| `LUMENBOARD_DATA` | `data/lumenboard.db` | Database file |
| `LUMENBOARD_RETENTION_DAYS` | `35` | How long single checks and finished deliveries are kept |
| `LUMENBOARD_RETRY_DELAY_MS` | `2000` | Pause between retries inside one check |
| `LUMENBOARD_WEBHOOK_RETRY_MS` | `5000,30000,120000,600000,3600000` | Delays between webhook attempts |

To publish it, put a reverse proxy with HTTPS in front, keep the `Host` header, turn off response buffering for `/api/events` and `/api/status/events`, and set `LUMENBOARD_ORIGIN` to the public `https://` address. Cookies then become `Secure`, and the first-run page asks for a setup code printed in the server output, so nobody else can claim the server first.

## Where it may connect

A monitor is a request that the server makes for whoever is signed in. Without limits, a stolen session could use it to reach internal services or cloud credentials (server-side request forgery). The rules are:

| Address | Policy |
| --- | --- |
| Public | Allowed |
| Private, loopback, carrier NAT, IPv6 unique local | Refused unless listed in `LUMENBOARD_ALLOW_NETWORKS` |
| Cloud metadata, link-local, multicast, documentation and other reserved ranges | Always refused, even when listed |

How they are enforced:

- The list is set by whoever starts the process. It cannot be changed from the web interface.
- Names are resolved before every connection. If any address is refused, the target is refused. The socket then connects to the addresses that were checked, so a DNS answer that changes in between has no effect.
- IPv4 addresses hidden inside IPv6 (mapped, NAT64, 6to4) and odd spellings such as `0x7f.1` are unwrapped first.
- Every redirect of a check goes through the same rules. Webhooks never follow redirects.
- Response bodies are searched for your text but never stored or shown.

To monitor your own network, start with, for example, `LUMENBOARD_ALLOW_NETWORKS=192.168.1.0/24`.

## How incidents are decided

| Situation | Result |
| --- | --- |
| Failure threshold reached with failed checks | Incident opens as an outage |
| Threshold reached with slow answers or a certificate close to expiry | Incident opens as degraded |
| Degraded, then enough failed checks | Escalates to an outage |
| Recovery threshold reached | Incident resolves |
| 4 or more changes within the last 12 checks | Marked unstable. One incident stays open until at most 2 changes remain in the window |

Uptime is the share of checks that did not fail. Degraded checks count as up. A period without checks shows "No data", and 99.999% shows as 99.99%, never 100%.

## Webhooks

Events are `incident.opened`, `incident.escalated`, `incident.resolved` and `ping`.

```json
{
  "event": "incident.opened",
  "occurredAt": "2026-01-05T09:30:00.000Z",
  "monitor": { "id": 1, "name": "Checkout API", "kind": "http", "target": "https://example.com/health" },
  "incident": {
    "id": 4,
    "severity": "outage",
    "cause": "HTTP 503, expected 200-299",
    "openedAt": "2026-01-05T09:30:00.000Z",
    "resolvedAt": null
  }
}
```

The `Lumenboard-Signature` header looks like `t=1767605400,v1=<hex>`. To verify it, compute HMAC-SHA256 over `<t>.<raw body>` with the signing secret, compare in constant time, and reject old timestamps:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

export function isGenuine(secret, header, rawBody) {
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header) ?? []
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest()
  return timingSafeEqual(expected, Buffer.from(v1, 'hex'))
}
```

Any 2xx answer counts as delivered. A message can arrive twice if your endpoint handled it but the answer was lost, so use `Lumenboard-Delivery` to spot repeats.

## Account security

- Passwords are hashed with scrypt (N=65536, r=8, p=2) and a random salt.
- Sessions are random 256-bit tokens in `HttpOnly`, `SameSite=Strict` cookies. Only their hash is stored. They end after 7 idle days or 30 days in total.
- Every change needs a CSRF token and a matching `Origin`. Requests for unknown host names are refused, which stops DNS rebinding.
- After 5 failed logins the wait starts at 30 seconds and doubles up to 15 minutes, per address and for the account.
- A strict content security policy is sent with every page. Fonts and icons are bundled, so the browser contacts nobody else.

## Develop and test

```
npm run check
npm run build
npm run e2e
```

`check` runs the type checker, the linter and 116 tests against local servers. `e2e` needs Microsoft Edge. It starts the built server, then drives setup, login, a refused target, all three monitor types, an outage, notes, recovery, the status page, a restart, and every page in light and dark at 1280 and 390 pixels. It takes about a minute and fails on any browser console error. Screenshots land in `e2e/output`.

For interface work, run `npm run dev` and `npm run dev:web`, then open `http://127.0.0.1:41701`.

### Measured

Response times over loopback, 40 requests each, with the demo's 59,562 stored checks across 6 monitors. Taken on a shared 24-core Windows 11 machine, so treat them as a rough guide.

| Request | Median | 95th percentile |
| --- | --- | --- |
| Board, 24 hours | 6.2 ms | 7.6 ms |
| Board, 30 days | 13.1 ms | 18.6 ms |
| Monitor detail | 5.0 ms | 5.7 ms |
| Response times, 30 days | 5.8 ms | 6.5 ms |
| Public status page | 3.1 ms | 4.4 ms |

## Limitations

- One account, no roles or two-factor login.
- Checks come from one place. If this server loses its network, everything looks down.
- If the server is off, no checks are recorded and uptime ignores the gap.
- Uptime is based on checks, not on time, so pressing "Check now" many times shifts it a little.
- Webhook secrets are stored unencrypted in the database because they are needed for signing. Protect the data file and its backups.
- Login throttling lives in memory and resets on restart. Behind a reverse proxy all visitors share one address, so someone guessing passwords can also delay your login, for at most 15 minutes at a time.
- Notifications are webhooks only. There is no email or SMS.
- Tested on Windows 11 with Node 26 and Edge. Other systems should work but were not tried.
