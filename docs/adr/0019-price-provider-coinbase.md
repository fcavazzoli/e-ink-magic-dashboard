# ADR-0019 — First price provider: Coinbase Exchange without an API key

- **Status:** Accepted (tano, 2026-12-06): the first provider of the capability `market.quote` is the Coinbase Exchange public market data API, with no API key and no account. Proposed: the implementation details of card 2.8 (section "Implementation defaults"). Implemented in card 2.8 (2026-12-07), see section "Findings of card 2.8"
- **Date:** 2026-12-06
- **Related:** RFP §7.2, §7.3, §15.3; INV-010; AGENTS.md rules 3, 9 and 14; [ADR-0011](0011-widgets-and-providers-as-plugins.md), [ADR-0018](0018-phase-1-implementation-defaults.md) (row "CoinGecko without an API key", superseded by this ADR), [ADR-0006](0006-authentication-and-pairing.md); [plan](../plan.md) card 2.8

## Context

The RFP (§7.2) named CoinGecko as the initial example of a price provider. ADR-0018 (row "CoinGecko without an API key") proposed to use CoinGecko with no key, so that a real provider does not wait for the vault ([ADR-0006](0006-authentication-and-pairing.md) is Pending, AGENTS.md rule 14).

tano (the owner) wants price services that need no API key. CoinGecko pushes users to a Demo key and limits the access with no key.

Research on 2026-12-06:

| Finding | Source | Confidence |
|---|---|---|
| `GET /products/BTC-USD/ticker` (price, time), `GET /products/BTC-USD/stats` (open, high, low, last, volume) and `GET /products/BTC-USD/candles?granularity=3600` returned HTTP 200 with no authentication. The candles call returned 350 hourly candles, newest first, each one `[time, low, high, open, close, volume]`. | Live calls to `api.exchange.coinbase.com` | High (observed) |
| `GET /products/BTC-ARS/*` returns HTTP 404: there is no BTC-ARS pair. | Live calls | High (observed) |
| `api.coinbase.com/v2/prices/BTC-EUR/spot` works with no key, but it gives no change data. | Live call | High (observed) |
| The operations "Get product ticker", "Get product stats" and "Get product candles" declare no security (no authentication). | The pages of the operations `getproductticker`, `getproductstats` and `getproductcandles` of the Coinbase Exchange REST API reference (`docs.cdp.coinbase.com`) | High (official docs) |
| Public limit: 10 requests/s for each IP address, bursts of 15. Above the limit, HTTP 429. | [Rate limits](https://docs.cdp.coinbase.com/exchange/rest-api/rate-limits) | High (official docs) |
| Candle granularities: 60, 300, 900, 3600, 21600 and 86400 s. The docs say a maximum of 300 candles for each request (the live call returned 350). The docs ask clients not to poll historical rates frequently. | `getproductcandles` page | High (official docs); the maximum is not consistent with the live call |
| The docs do not define `stats.open` as the price 24 h ago. | `getproductstats` page | High (official docs) |

## Decision

### Accepted (tano, 2026-12-06)

- The **first price provider** of the capability `market.quote` is **Coinbase Exchange** (`api.exchange.coinbase.com`), **with no API key and no account**. It replaces CoinGecko as the initial example of RFP §7.2.
- CoinGecko is **not** the initial provider. It stays a possible alternative provider that needs a key, as CoinMarketCap. A provider that needs a key waits for the vault ([ADR-0006](0006-authentication-and-pairing.md), card 2.6).

Reason: the owner wants price services with no API key. With no key, the provider does not need the vault, so card 2.8 does not wait for ADR-0006.

### Implementation defaults for card 2.8 — all **[PROPOSED]**

These defaults are reversible. Card 2.8 implements them; tano can change each one.

**Changed (2026-12-06), after the code review of this ADR.** The first version of this table used one hourly candles call with `start` and `end` from the current time. That version had these problems: the URL changed at each call, so `testProvider` could not replay a recording (the kit compares each query parameter); the provider has no clock (`FetchContext` has only `query`, `config`, `http` and `signal`), and AGENTS.md rule 13 does not allow `Date.now()`; the "1h" change covered 0 to 60 min; the changes were measured from the newest candle, so a pair with no recent trades showed old values as `ok`; a 404 became the generic code `unknown`. The table below replaces it.

| Topic | Default | Why | Alternative if it does not work |
|---|---|---|---|
| Endpoints | Two calls for each refresh, with **no `start` and no `end`**: (A) `GET /products/<SYMBOL>-<CURRENCY>/candles?granularity=300` and (B) `GET /products/<SYMBOL>-<CURRENCY>/candles?granularity=3600`. Each call returns the newest candles. The design uses the documented maximum of 300 candles (the live call returned 350): (A) covers 25 h, (B) covers 300 h (12.5 days) | The URL of each call is the same for a pair at each refresh, so `testProvider` replays a recording of `pnpm record`. The provider calculates no time window, so it needs no clock | Ticker for the price + the same two calls |
| Reference time `T` | `T` = the `Date` header of the response of call (A) (the clock of Coinbase, not the clock of the Pi). A response with no `Date` header, or a header that is not a valid HTTP date, is an error with the code `schema` | No change to `FetchContext`: `http.get` gives the `HttpResponse` with its `headers`. The provider reads the header with a name that is not case-sensitive (`pnpm record` writes the names in lower case). No `Date.now()` in the provider (AGENTS.md rule 13). The Pi has no hardware clock; the clock of the service is correct also before NTP synchronizes the Pi. `pnpm record` keeps the response headers, so the replay gives the recorded `T` | A wall-clock `now` in `FetchContext` (an SDK contract change): the kit gives a fixed value, and the runner does not run a provider while the clock of the Pi is not synchronized. Or the public `GET /time` call of Coinbase Exchange (a third request) |
| Candle times | A candle `[time, low, high, open, close, volume]` covers `[time, time + granularity)`. Its `close` is the price of the last trade in that interval. Coinbase can leave out an interval with no trades (open question "Candles with no trades"), so the provider never uses the position of a candle in the array, only its `time` | The close is the price at the end of the interval (or at the last trade), not at its start | — |
| Price | `price` = the `close` of the newest candle of (A) | The last trade price is the market price of an exchange | The ticker `price` (one more call) |
| No recent trade | If the newest candle of (A) ends more than 15 min before `T` (`time + 300 < T − 900 s`), or (A) has no candle, the provider throws a `ProviderError` with the new code `no_recent_data` (row "Error codes"). It returns no data. The snapshot store keeps the last valid data and saves the error as `lastError`, so the slot shows the old value as `stale` at once, not as `ok` | An old price never shows as fresh `ok` data (the store sets `observedAt` to the time of the fetch, so the provider cannot give an older time). 15 min is 3 intervals of 5 min | Return the old price with no `change`; a larger limit for pairs with a low volume |
| Changes | For each window `w` (1 h, 24 h, 7 d), the reference price is the `close` of the newest candle that ends at or before `T − w`: the price of the last trade at or before that time. `change[w]` = (`price` / reference − 1) × 100. 1h and 24h use (A) (resolution 5 min: the window is from `w` to `w` + 5 min). 7d uses (B) (resolution 1 h: the window is from 168 h to 169 h). | Each window is measured from `T`, not from the newest candle, so the window does not move when there are no trades. A gap in the candles gives the last price before the gap, which is the correct price at that time | Candles of 60 s for the 1h change (resolution 1 min; a third call) |
| Missing candle | If no candle of the call ends at or before `T − w`, the provider leaves that window out of `change` and does not fail. (A) covers 25 h and (B) covers 300 h, so this occurs only for a new pair or when Coinbase returns fewer candles | The capability allows a partial `change` | The provider fails with an error |
| `stats.open` | Not used for the 24h change | The docs do not define it as the price 24 h ago | — |
| Supported pairs | Only the pairs that Coinbase Exchange trades (for example USD and EUR; ARS is not traded). The `mapError` of the provider maps HTTP 404 to a `ProviderError` with the new code `not_supported` (row "Error codes"). The SDK `codeForStatus` does not change: for a different provider, a 404 does not always mean "not supported" | The 404 is the observed behavior. The editor shows the fixed text of the code | A list of pairs in the `configSchema` of the editor |
| Error codes (contract change) | Card 2.8 adds two codes to `SlotErrorCode` of `@magicdashboard/types` (the error contract of [ADR-0011](0011-widgets-and-providers-as-plugins.md)), with a fixed text in `packages/sdk/src/provider/errors.ts`: `not_supported` ("The service does not have this item, for example a pair that it does not trade.") and `no_recent_data` ("The service has no recent data for this item."). The change only adds values: a stored `SlotError` stays valid. Each consumer that lists all the codes (the fixed texts, the badges of the editor) gets the two codes in the same card, with tests | A `SlotError` never carries the text of the service (AGENTS.md rule 9), so a clear message needs its own code | One code `unavailable` for the two cases |
| Hosts of the manifest | `api.exchange.coinbase.com` only | ADR-0011 ("Restricted network"): the `http` of the provider gets only to the hosts of its manifest | — |
| Logos | No logos in card 2.8. The data has no `icon` from this provider, and the `price` widget shows the symbol as text. A bundled logo is a different card: it needs one logo for each symbol (a Bitcoin logo next to "ETH" is wrong), each with its `licenses.json` entry | No trademark or license risk from a third-party image host; the generic `price` widget does not depend on one asset | Bundled logos for each symbol in `assets/` of the `price` widget; logos through the image cache from a host with a clear license |
| Quota of the manifest | `quota: { perMinute: 60 }`. **Update (2026-12-07):** [ADR-0024](0024-widget-layouts-frames-and-fine-grid.md) adds call (C) (candles of 6 h, for the 30d change and history) and proposes `perMinute: 90`, so 30 runs can still start in one minute. **Changed (2026-12-07, card 2.8):** card 2.7 counts one unit for each HTTP request, not for each run, so one run (calls (A) and (B)) uses 2 units. The first value (`perMinute: 1`, or 2 with this counter) let only one run start in one minute: at boot, a second price key got `rate_limited` and showed an error tile until the next try. 60 units are 30 runs in one minute, so the first runs of all the price keys of a dashboard (at most about 25 tiles of the minimum size on 800×480) can start together. The scheduler plans one unit for each run; a value for each run in the manifest (requests for each run) is a change to the scheduler, not to this card. The scheduler (`planKeys`) spaces the runs of a key by `60 s / perMinute` × the number of keys of the provider, and the `maxAgeMs` of the widget sets the usual interval (for `price`: 15 min − 30 s − the minimum refresh interval of the display profile, so about 11.5 min on the HAT (E)) | 2 requests for each run, about every 11.5 min for each key, are much less than the public limit (10 requests/s for each IP address); 60 requests in one minute are 1 request/s. The manifest gives only an upper limit; RFP §6.3 proposes 5–15 min for crypto, which obeys "do not poll historical rates frequently" | `perMinute: 2` if tano prefers a lower limit and accepts the `rate_limited` at boot with more than one key
| Auth of the manifest | `auth: { kind: 'none' }` | No key, no account | — |

## Consequences

- Card 2.8 builds a `coinbase` provider and does not need the vault (2.6). It does not need the image cache, because it has no logos.
- Card 2.8 adds the codes `not_supported` and `no_recent_data` to `SlotErrorCode` **[PROPOSED]** (row "Error codes").
- The row "CoinGecko without an API key" of [ADR-0018](0018-phase-1-implementation-defaults.md) is superseded by this ADR.
- The text of the RFP does not change. The RFP has a dated note that links this ADR: where §3, §7.2, §15.3, §16 and §17 name CoinGecko as the initial provider, this ADR applies. [ADR-0002](0002-package-structure.md) (Superseded) and [ADR-0011](0011-widgets-and-providers-as-plugins.md) have dated notes too; their text does not change.
- The examples of ADR-0011 and of the tests that use the id `coingecko` stay as they are: they are sample names. The example `icon` of `market.quote` uses a neutral URL (`https://example.com/btc.png`) that implies no provider.
- No BTC-ARS price with this provider. A user who needs ARS needs a different provider (for example one that needs a key, after ADR-0006).

## Open questions

- **Candles with no trades.** Do the candles leave out an interval with no trades? Card 2.8 verifies this in the docs and with the recorded responses. The default (row "Changes") finds each candle by its `time`, so it is correct in both cases.
- **The newest candle.** Is the newest candle the interval that is in progress (a close that changes)? Card 2.8 verifies this. The default is correct in both cases: the price is the newest close, and the reference of each window is the newest candle that ends at or before `T − w`.
- **The `Date` header.** Card 2.8 verifies with `pnpm record` that the responses of `api.exchange.coinbase.com` have a `Date` header. If they do not, card 2.8 uses the alternative of row "Reference time `T`".
- **Candles of 5 min with no window.** The live calls used only `granularity=3600`. Card 2.8 verifies with `pnpm record` that `granularity=300` with no `start` and no `end` returns the newest candles (approximately 300).

## Findings of card 2.8 (2026-12-07)

Live calls to `api.exchange.coinbase.com` and `pnpm record coinbase` on 2026-12-07 answer the open questions. The defaults of the table do not change, except the quota (row "Quota of the manifest") and the three [PROPOSED] changes below.

| Question | Finding |
|---|---|
| Candles with no trades | Coinbase leaves out an interval with no trades: SHIB-USD (5 min) had 22 gaps in 350 candles; BTC-USD and ETH-EUR had none. The provider finds each candle by its `time`, as the table says |
| The newest candle | It is the interval in progress: with a `Date` of 13:48:36, the newest 5-min candle started at 13:45:00. Its close is the last trade so far |
| The `Date` header | Each response has a `Date` header |
| Candles of 5 min with no window | `granularity=300` with no `start` and no `end` returned the 350 newest candles (29 h), as `granularity=3600` (350 h) |
| BTC-ARS | `GET /products/BTC-ARS/candles` returns HTTP 404 with the body `{"message":"NotFound"}` |
| Cache (new) | The responses come through a CDN (`cache-control: public, max-age=300`; `age` 98 to 258 s seen). The `Date` header is the current time, but the body can be up to 5 min older. **Change to row "Reference time `T`" [PROPOSED]:** `T` = `Date` − `Age` (seconds; no `Age`, or a value that is not a number of seconds, is 0) |
| `User-Agent` (new) | A request with no `User-Agent` gets HTTP 400 when the CDN does not have the response (ETH-BTC, 2026-12-07); the `http` of the server sends none. **[PROPOSED]:** the provider sends `user-agent: magicdashboard` (no version, no data of the device) |
| Call (B) fails (new) | **[PROPOSED]:** (B) gives only the 7d change, so a failure of (B) (5xx, timeout, no quota unit, body not valid) leaves out the 7d window and keeps the price, 1h and 24h of (A), as row "Missing candle". A failure of (A) fails the run. Reason: one failed optional call does not discard a valid price, and a retry of the run does not repeat (A) |
| `Set-Cookie` (new) | The responses set a Cloudflare cookie. The provider does not send cookies; `pnpm record` writes its value as `REDACTED` |
