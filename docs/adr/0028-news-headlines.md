# ADR-0028 — News headlines from providers without an API key

- **Status:** Proposed (2026-12-09). tano asked for the change. The values and the designs below are proposals. The new capability `news.headlines` and the three new providers wait for the review of the maintainer (AGENTS.md).
- **Date:** 2026-12-09
- **Related:** ADR-0006 (no vault yet), ADR-0011 (plugins, capabilities, `many` slots), ADR-0018 (SDK texts, HTTP limits), ADR-0024 (layouts, never-cut text), ADR-0025 (text layout check), INV-019, INV-020

## Context

tano asked for a news widget (2026-12-09) with these requirements:

- The headlines are near real time: a delay of 12 to 24 hours is not acceptable.
- Only providers that do not need an API key. A provider with a key needs the vault, and ADR-0006 is Pending (AGENTS.md rule 14).
- The user sets the filters in the editor. Each filter has values that the user can select from a list (a select or tags), and the user can also type a value.
- News of Argentina in Spanish and world news. News in English is acceptable.

The use is personal and not commercial: the device is a toy on the desk of tano. tano accepted the terms of use of each source below for this use (2026-12-09).

The research of the providers is in `reports/Proveedores de noticias en tiempo real.md` (not in git). The keyless sources that it found:

- **Google News RSS** (`news.google.com/rss`): the top stories of an edition (country and language), a section, or a search with `site:` and `when:1d`. Many outlets, the order of Google News, updated in minutes. No documented quota. The terms permit personal, non-commercial use.
- **RSS feeds of the outlets**: each outlet publishes its own feed, updated in minutes. Some outlets limit the use to the title and the link (Clarín, Perfil). Infobae asks for written permission to reuse its content. The panel shows only the title, the outlet and the time, and tano accepted this for the personal use.
- **Bluesky** (`public.api.bsky.app`): the public posts of the accounts of the outlets, with no authentication.

## Decision

### Capability `news.headlines`

- Query:
  - `region`: one of `ar`, `us`, `gb`, `es`, `mx`, `ca`, `au`, `in`. Default `ar`.
  - `topic`: one of `top`, `world`, `nation`, `business`, `technology`, `science`, `health`, `sports`, `entertainment`. Default `top`.
  - `sources`: up to 8 outlet ids from a fixed list (21 outlets). Default empty: the outlets of the region.
  - `keywords`: up to 5 texts of 2 to 40 characters. Default empty: all headlines.
- Data: `items`, 1 to 20 headlines. Each headline has `title`, `source` (the outlet), `publishedAt` (ISO time) and an optional `url`. An optional `feed`: the name of the feed for a heading, for example "Google News · Argentina" or "Clarín, Perfil · Business". Each provider of this ADR gives it.
- The capability keeps the list of the outlets (`newsSources`: name, group, region, domains) and the names of the regions and the topics. The editor gets only the capabilities, not the providers, so the values of the filters must be in the capability.

### Providers

| Provider | Host | What one run requests |
|---|---|---|
| `google-news` | `news.google.com` | No outlet and no keyword: one feed, the top stories or the section of the edition of the region, in the order of Google News. Outlets or keywords: a search of the last day, with the keywords as `OR` terms. With two outlets or more: one search for each outlet, at the same time, then the outlets in turn. Google News gives the items of one site only for `site:a OR site:b` with no keyword (tested on 2026-12-09) |
| `news-feeds` | the 15 hosts of the feeds of the outlets (literal in the manifest) | The feed of the topic of each selected outlet (default: the outlets of the region), at the same time. The newest headlines, at most 4 for each outlet. An outlet that fails is left out; if all fail, the run fails |
| `bluesky` | `public.api.bsky.app` | The posts of the account of each selected outlet that has one. Only the top stories: another topic gives `not_supported`. Reposts are left out. The headline is the title of the link card, else the first line of the post without links |

- Keywords: `google-news` sends them to the search of Google News. `news-feeds` and `bluesky` filter the headlines: a keyword matches the start of a word, with no difference for capital letters and accents.
- None of the providers needs a credential or sends data of the user. The query (region, topic, outlets, keywords) goes to the service.

### Feed parser in the SDK

`parseFeed` (`packages/sdk/src/provider/feed.ts`) reads RSS 2.0 and Atom with string search, not with an XML library: no DTD, no entity expansion except the named and numeric entities of HTML, no network. It reads at most a fixed number of items. Each text goes through `plainText` (no tags, decoded entities). `matchesKeywords` and `mergeNewest` are also in the SDK, so each news provider uses the same rules.

### Widget `news`

- tano asked for a widget like the table of prices (2026-12-09): several feeds, each with its top headlines. So the widget works as the `watchlist`: one `many` slot of `news.headlines`, at most 6 bindings, and one section for each binding.
- A section has a heading and the first `count` headlines of the feed, in the order of the feed. The heading is the outlet when all the headlines of the feed are of one outlet, else the `feed` of the data. A feed that is loading, in error or unbound has a section with one line that says so.
- Config: `count` (`1` to `5` headlines for each feed, default `3`, a segmented control), `layout` (`picker: 'preview'`: `list`, the default, with the outlet and the time under each headline; `titles`, only the headlines), `label`, `showSource` (the outlet of each headline, only for a feed of several outlets), `showTime`, `frame`.
- When the sections do not fit: first a smaller size (to 12 px), then fewer lines for each headline, then fewer headlines for each feed, then the first feeds and "+N more".
- The text is never cut (ADR-0024). The widget estimates the lines of each headline with an approximate width for each class of character (narrow, normal, wide, capital) of the fonts of the server renderer. The editor canvas draws with the fonts of the browser, which are narrower, so a tile in the editor can show some free space at its end. A headline that is longer than its lines ends with "…" after a whole word.
- Times are absolute. A headline of an earlier day shows the short weekday before the time.
- A character that the fonts do not have becomes a near character (curly quotes, dashes) or a space (emoji).
- `freshness.maxAgeMs` is 30 minutes. A new set of headlines is a full refresh of the panel, so the widget does not ask for more.

### Editor: filters as selects and tags

Two new keys in the `.meta()` of a capability or config field:

- `optionLabels` on an enum: the names of the values in the select or the segmented control (`ui:enumNames`).
- `input: 'tags'` on an array: the `TagsWidget` of the editor.
  - An array of enum values (the outlets): the selected values are tags with a remove button. A select adds one of the other values, in the groups of `optionGroups` and with the names of `optionLabels`.
  - An array of texts (the keywords): the texts are tags. A text field adds a tag (Enter or a comma). The `suggestions` are buttons that add a ready value with one click.
  - When the array has its `maxItems`, the add control is disabled.

A change to a tag field is committed at once, as a select.

## Consequences

- The panel can show news of Argentina and of the world with no account and no key.
- Google News RSS and the Bluesky public API are not contracts: a change of their format gives `schema` or no data, never wrong data on the panel. The recordings of the tests show the format of 2026-12-09.
- An edition of Google News has few items of an outlet of a different country (for example 2 items of Reuters in the edition of Argentina on 2026-12-09). For such an outlet, select its region, or use `news-feeds` or `bluesky`.
- The feeds of the outlets change their URLs sometimes. A feed that fails is left out, and the other outlets stay.
- The list of outlets is in the capability. To add an outlet is an addition to the capability (a new id), with the review of the maintainer.
- The default provider of a new binding is the first keyless provider in alphabetical order (`bluesky`). It has only the top stories. The user can select `google-news` in the editor.

## Open questions

- Should the editor select `google-news` as the default provider of `news.headlines`? A default for each capability would be a new rule of ADR-0018.
- More outlets with a feed (for example the sections of Ámbito).
- A provider with a key (for example The Guardian or NewsAPI) after ADR-0006.
