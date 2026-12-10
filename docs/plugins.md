# Plugin guide: make a widget or a provider

This guide tells you how to add a widget or a provider to Magic Dashboard and how to make the checks pass before you open a pull request (PR). The main part is a tutorial: you make a new widget from the start to the PR. Then there are shorter sections for providers and capabilities, a reference of the rules, and a table of failures and their fixes. You do not need a Raspberry Pi, a display or an API key.

The design of the plugin system is in [ADR-0011](adr/0011-widgets-and-providers-as-plugins.md). The small decisions of the tools (names of commands, file formats, limits) are in [ADR-0018](adr/0018-phase-1-implementation-defaults.md). When this guide and the code are different, the code is correct: tell the maintainer in your PR.

## Words that this guide uses

The plugin system has three concepts and some tools. Read this list before you start:

- **Capability**: a named data contract, for example `market.quote`. It defines the query (what to ask for), the data (what comes back) and two examples, `full` and `minimal`. Capabilities are in `packages/capabilities/src/`.
- **Widget**: a pure function that draws data on a tile of the 800×480 screen. It does not know where the data comes from. Widgets are in `packages/widgets/src/<id>/`.
- **Provider**: code that requests data from an external service and returns it in the shape of a capability. It draws nothing. Providers are in `packages/providers/src/<id>/`.
- **Slot**: an input of a widget. Each slot has one capability. The user connects each slot to a provider in the editor.
- **Slot state**: the state of the data of a slot when the widget draws: `unbound`, `loading`, `ok`, `stale` or `error`.
- **Registry**: the list of all widgets (`packages/widgets/src/index.ts`) or all providers (`packages/providers/src/index.ts`). The generator edits it for you.
- **Kit**: the test functions of `packages/plugin-testing`. The kit draws your widget in each example, size and state, and finds the problems.
- **Golden image**: a reference PNG of your widget. The kit compares each new drawing with it. You make golden images only in a Docker container.

## What you need

You need these tools on macOS or Linux. Windows was not tested:

- **Git**.
- **Node.js 22.23.5**, the version of `.nvmrc`. Other Node 22 versions from 22.18.0 can work, but `pnpm install` refuses Node 23 and later, and Node 22.17 and earlier. With [nvm](https://github.com/nvm-sh/nvm), run `nvm install` and `nvm use` in the repository folder.
- **pnpm 11.29.0**, the version of `packageManager` in `package.json`. Install it with `npm install --global pnpm@11.29.0`, or run `corepack enable` (Node 22 includes Corepack).
- **Docker**, to make the golden images. The container uses the `linux/amd64` platform. On an Apple silicon Mac, Docker emulates it, and the run takes less than one minute.
- **Network access to the npm registry** (`registry.npmjs.org`) for the install, also inside the container.

Check the versions:

```bash
node --version    # v22.23.5
pnpm --version    # 11.29.0
docker info --format '{{.ServerVersion}}'
```

## Set up the repository

Clone the repository, install the dependencies and build all packages one time. The tests of one package need the built packages that it imports.

```bash
git clone https://github.com/fcavazzoli/e-ink-magic-dashboard.git
cd e-ink-magic-dashboard
nvm use
pnpm install --frozen-lockfile
pnpm turbo build
```

`--frozen-lockfile` installs the exact versions of `pnpm-lock.yaml` and does not change the file. If `pnpm install` fails with `ERR_PNPM_IGNORED_BUILDS`, a new dependency has an install script: see [Rules for dependencies](#rules-for-dependencies).

Make a branch for your widget. Use one branch for each plugin:

```bash
git checkout -b widget/price-changes
```

## Tutorial: make a widget

In this tutorial you make the widget `price-changes`. It shows the symbol of an asset and its price change in the last hour, the last day and the last week. The data comes from the capability `market.quote`, which the `price` widget also uses. For your own widget, use your own id and your own drawing: the steps are the same.

### Step 1: choose the capability and the id

Your widget gets its data from one or more capabilities. The capabilities that exist now:

| Capability | Data | Use |
|---|---|---|
| `market.quote` | `symbol`, `price`, `currency`, `change` (`1h`, `24h`, `7d`, each optional), `icon` (optional image) | Prices of assets. The `price` widget uses it |
| `device.info` | `hostname`, `ips`, `adminUrl`, `version`, `network`, `clock` | Status of the device. Only the system provider of the server gives it |
| `time.clock` | `time` (ISO time, rounded down to the `stepMinutes` of the query: 5, 15, 30 or 60) | The time of the device. Only the system provider of the server gives it. The `clock` widget uses it. **[PROPOSED]**: waits for the review of the maintainer |
| `weather.current` | `temperature`, `condition`, `isDay`, `units`; optional `apparentTemperature`, `humidity`, `windSpeed`, `today` (`high`, `low`) | The current weather at a latitude and a longitude. The `weather` widget uses it; the `open-meteo` provider gives it. Not approved yet: it waits for the review of the maintainer |
| `news.headlines` | `items` (1 to 20): `title`, `source`, `publishedAt`, optional `url`; optional `feed` (the name of the feed) | Headlines of news. Query: `region`, `topic`, `sources` (outlet ids), `keywords`. The `news` widget uses it; the `google-news`, `news-feeds` and `bluesky` providers give it ([ADR-0028](adr/0028-news-headlines.md)). **[PROPOSED]**: waits for the review of the maintainer |

Read the file of the capability (for example `packages/capabilities/src/market-quote.ts`). Each field has a `.describe()` text that tells you what the field means, and the `examples` show real values. If no capability has the data that you need, see [Add a capability](#add-a-capability).

The id of a widget is 2 to 40 characters: lowercase letters, digits and single `-`, and it starts with a letter. The id is also the folder name, and you cannot change it after a merge without a migration. Use a name that tells what the widget shows, not the name of a service: a widget must work with each provider of its capability.

### Step 2: generate the widget

Run the generator with the id and the capability. The default capability is `market.quote`:

```bash
pnpm gen widget price-changes --capability market.quote
```

The generator writes these files and prints the next steps:

| File | Content |
|---|---|
| `packages/widgets/src/price-changes/index.ts` | The widget: one required slot `main` that shows the fields of the data |
| `packages/widgets/src/price-changes/element.ts` | `el()`, a helper that makes the elements that the renderer draws |
| `packages/widgets/src/price-changes/price-changes.test.ts` | The kit test and the golden image test |
| `packages/widgets/src/index.ts` | The registry, with your widget added in alphabetical order |
| `packages/widgets/plugins.snapshot.json` | The plugin check list, with `{ "id": "price-changes", "version": 1 }` added |

Do not edit the registry or the snapshot by hand. The generator puts each line in the correct place, so that two PRs that add two widgets do not change the same line.

### Step 3: write the drawing

A widget is a call to `defineWidget` with its properties and a `render` function. `render` receives the data and returns a tree of elements. The renderer draws the tree with [Satori](https://github.com/vercel/satori), on the device and in the editor.

Widgets in this repository do not use JSX. ADR-0011 shows JSX, but the code uses the helper `el(type, style, ...children)` of `element.ts`: it makes the same `{ type, props, key }` objects that JSX makes, without a JSX compiler. `type` is `'div'` or `'span'`, `style` is an object of CSS properties, and a `null` child is left out.

Replace the content of `packages/widgets/src/price-changes/index.ts` with this code. The first part chooses a color token for a change value:

```typescript
import { marketQuote } from '@magicdashboard/capabilities';
import {
  StaleBadge, defineWidget, fmt, slot, z,
} from '@magicdashboard/sdk/widget';
import { el } from './element.js';

const windows = ['1h', '24h', '7d'] as const;

/** The theme token of a change: positive, negative, or muted for no value or zero. */
type Tone = 'muted' | 'positive' | 'negative';
const toneOf = (change: number | undefined): Tone =>
  change === undefined || change === 0
    ? 'muted'
    : change > 0 ? 'positive' : 'negative';
```

The second part is the widget. `data` declares the slot `main` with the capability `market.quote`. `config` is a Zod schema: the user edits it in the editor, and each field must have a default, so that the widget draws before the user changes it.

```typescript
export default defineWidget({
  id: 'price-changes',
  version: 1,
  name: { es: 'Cambios de precio', en: 'Price changes' },
  data: { main: slot(marketQuote) },
  config: z.object({
    showSymbol: z.boolean().default(true)
      .describe('Show the symbol above the changes.'),
  }),
  size: {
    min: { w: 160, h: 90 },
    default: { w: 320, h: 160 },
    max: { w: 800, h: 480 },
  },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data, config, size, theme, ctx }) => {
    const quote = data.main.value;
    const scale = Math.min(size.w / 320, size.h / 160);
    const fontSize = Math.max(12, Math.round(16 * scale));
    const line = {
      display: 'flex', fontSize, lineHeight: 1.2, whiteSpace: 'nowrap',
    } as const;
```

The last part makes one line for each window and returns the tile. `fmt.percent(ctx, n)` writes the number for the locale of the device. `StaleBadge` draws "Stale" and the time of the data when the data is old, and nothing when the data is fresh.

```typescript
    const rows = windows.map((window) => {
      const change = quote.change[window];
      const text = change === undefined ? '-' : fmt.percent(ctx, change);
      return el('div', line,
        el('span', { color: theme.colors.muted, width: fontSize * 3 }, window),
        el('span', { color: theme.colors[toneOf(change)] }, text));
    });
    return el('div', {
      display: 'flex', flexDirection: 'column',
      width: size.w, height: size.h, padding: Math.round(fontSize / 2),
      backgroundColor: theme.colors.bg, overflow: 'hidden',
    },
    config.showSymbol
      ? el('div', { ...line, fontFamily: theme.fonts.display,
        color: theme.colors.fg }, quote.symbol)
      : null,
    ...rows,
    StaleBadge({ state: data.main, theme, ctx }));
  },
});
```

The built-in widgets `price`, `clock` and `weather` use the panel tile layout of [ADR-0023](adr/0023-editor-grid-and-material-style.md) (section "Panel tiles"): a rule of 2 px in `fg` on top, a label in the display font, and the content from the top left. The padding and the label do not grow above their size at the default tile size, so tiles of different sizes in one row line up. Use the same layout for a new widget so that a dashboard looks consistent on the panel. The example above does not use it, to stay short.

These are the properties of `defineWidget`:

| Property | Content |
|---|---|
| `id` | The id of step 1. It must be equal to the folder name |
| `version` | `1` for a new widget. See [Change or remove a widget](#change-or-remove-a-widget) |
| `name` | The name in the editor, in Spanish (`es`) and English (`en`) |
| `data` | The slots. `slot(capability)` is required; `slot(capability, { optional: true })` is optional; `slot(capability, { many: true, max: 6 })` is a list |
| `config` | A `z.object` of the settings of the widget. Give a default to each field |
| `size` | The minimum, default and maximum size of the tile, in pixels of the 800×480 screen |
| `freshness.maxAgeMs` | After this time, the data of a slot is `stale` |
| `redraw` (optional) | When the panel draws new data in the tile ([ADR-0031](adr/0031-redraw-rules-and-windowed-refresh.md) [PROPOSED]): `holdMs` keeps the pixels for at least this time after a change; `significant(slot, shown, next)` tells if a new value of one item (one row of a list) must replace the shown value, for example `movedBy(0.01, (q) => q.price)` for a move of 1 %. A new slot state (for example `stale`) is always drawn |
| `render` | The drawing function. It receives `data`, `config`, `size`, `theme`, `assets` and `ctx` |

These are the properties that `render` receives:

- **`data.<slot>`**: the slot state. For a required slot, `render` gets only `ok` or `stale`, and `data.main.value` has the data. The SDK draws the `unbound`, `loading` and `error` tiles for you and does not call `render`. An optional slot can be in each state: check `status` first.
- **`config`**: the settings, after Zod applied the defaults.
- **`size`**: `{ w, h }` of the tile. Your drawing must fit in each size between `size.min` and `size.max`.
- **`theme`**: `theme.colors` has the tokens `fg`, `bg`, `muted`, `positive`, `negative`, `accent` and `warning`; `theme.fonts` has `body` and `display`. Use only these values.
- **`assets`**: `assets.resolve(imageRef)` for an image of the data, and `assets.local('file.png')` for a file of your widget. See [Images and asset licenses](#images-and-asset-licenses).
- **`ctx`**: `{ now, locale, timeZone }`. `now` is a `Date` rounded to the minute, or `null` when the clock of the device is not synchronized. Use it and the format functions of `fmt` for all times and numbers: `fmt.price(ctx, n, currency)` (for example `$97,250.50`), `fmt.percent(ctx, n)` with `n` in percent units (`-1.85` gives `-1.85%`), `fmt.time(ctx, iso)`, `fmt.date(ctx, iso)` and `fmt.weekday(ctx, iso)` (for example `Wednesday`). They use the locale and the time zone of `ctx`.

### Step 4: write tests of what the widget shows

The generated test runs the kit. Add tests of what a person sees on the tile. The kit function `kit.render` draws the widget with the real renderer and gives the texts of the tile (`texts`), the pixels (`tile.rgba`), the missing glyphs and the colors outside the theme.

Replace `packages/widgets/src/price-changes/price-changes.test.ts` with this file. The first test is yours; the last two come from the generator:

```typescript
import { describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import {
  createWidgetKit, examplesOf, okSlot, testGoldens, testWidget,
} from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import priceChangesWidget from './index.js';

const widget: AnyWidget = priceChangesWidget;
const examples = examplesOf(marketQuote);
```

The content test draws the `full` example of the capability, then the same data with `showSymbol: false`:

```typescript
describe('price-changes content', () => {
  it('shows each change, and hides the symbol when showSymbol is false', async () => {
    const kit = await createWidgetKit();
    const input = {
      data: { main: okSlot(examples.full) }, size: widget.size.default,
    };
    const shown = await kit.render(widget, input);
    expect(shown.texts).toEqual(
      expect.arrayContaining(['BTC', '+0.42%', '-1.85%', '+6.3%']));
    const hidden = await kit.render(widget, {
      ...input, config: { showSymbol: false },
    });
    expect(hidden.texts).not.toContain('BTC');
  });
});
```

Keep the two kit tests of the generator at the end of the file. `testWidget` draws each example (`full` and `minimal`) at each size, and each state, in English and in Spanish. `testGoldens` compares the drawings with the golden images:

```typescript
describe('price-changes with the widget kit', () => {
  it('draws each example, size and state without a problem', async () => {
    const report = await testWidget(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);

  it('matches its golden images', async () => {
    const report = await testGoldens(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);
});
```

Other kit functions that you can use in a test: `staleSlot(value, observedAt)` makes stale data, `ctxAt({ locale })` makes a context with a different locale, and `unsyncedCtx()` makes a context with no clock. The tests of `packages/widgets/src/price/price.test.ts` use all of them.

Write tests of behavior that a person sees. Do not write a test that only repeats the code, for example a test that checks that `version` is `1`.

### Step 5: run the tests of your widget

Run the tests of your widget only:

```bash
pnpm --filter @magicdashboard/widgets test price-changes
```

All tests must pass, except the golden image test. That test fails with `golden-missing` for the six cases, because a new widget has no golden images yet. You make them in step 7. If a different test fails, see [When a check fails](#when-a-check-fails).

### Step 6: look at the widget

Draw PNG files of your widget with the real renderer:

```bash
pnpm preview price-changes
```

The command writes six files to `.preview/price-changes/`: the `full` and `minimal` examples at the `min`, `default` and `max` sizes. Open them and look at each one: a text must not go out of the tile, and the minimum size must stay readable. To draw a different configuration, give it as JSON:

```bash
pnpm preview price-changes --config '{"showSymbol":false}'
```

`.preview/` is in `.gitignore`. Do not commit these files: attach them to the PR.

### Step 7: make the golden images

Start Docker, then run:

```bash
pnpm golden:update
```

The command copies the repository into a pinned `node:22-bookworm-slim` container, installs the dependencies there, draws the golden images of all widgets and copies the `__golden__/` folders back. Your widget gets six files in `packages/widgets/src/price-changes/__golden__/`: `full.png`, `minimal.png`, `loading.png`, `stale.png`, `error.png` and `unbound.png`. Open them and make sure that they show what you expect. The golden images of the other widgets must not change: `git status` must show your widget folder and the two files that the generator changed (`packages/widgets/src/index.ts` and `packages/widgets/plugins.snapshot.json`), and no file of a different widget.

Run the widget tests again. Now the golden image test also passes.

When you change the drawing later, run `pnpm golden:update` again and commit the new images. To compare without a change, run `pnpm golden:check`. When a comparison fails, the kit writes `<case>.actual.png` and `<case>.diff.png` (different pixels in red) to `.golden-diff/price-changes/`.

### Step 8: run all checks

Run the same checks as the maintainer before a merge. There is no CI now, so this command is the check of your PR:

```bash
pnpm turbo build test typecheck lint
```

All tasks must pass. `test` also runs the plugin check (the registries against `plugins.snapshot.json`), the license check of the asset files and the generator tests. `lint` runs ESLint with the rules of [Rules for widgets](#rules-for-widgets). The first run takes some minutes; Turborepo then uses its cache for the packages that did not change.

### Step 9: commit and open the PR

Add only the files of your widget and the two files that the generator changed. Write the commit message in English with a [Conventional Commits](https://www.conventionalcommits.org/) prefix:

```bash
git add packages/widgets/src/price-changes \
  packages/widgets/src/index.ts packages/widgets/plugins.snapshot.json
git commit -m "feat(widgets): add the price-changes widget"
```

Push the branch to your fork and open a PR to `master`. The PR template asks for the scope, the changed contract, the tests, the hardware risk, the acceptance criteria and the links to ADRs. For a widget, attach the PNG files of `pnpm preview`. [CONTRIBUTING.md](../CONTRIBUTING.md) tells how the maintainer reviews a PR.

## Rules for widgets

ESLint and the kit enforce these rules. A widget runs in the editor of the administrator and on the server, so the rules also protect the device:

| Rule | Why | Who checks |
|---|---|---|
| A pure function: no state, no hooks, no `async` | The same data must give the same image | Review |
| Import only `@magicdashboard/sdk/widget`, `@magicdashboard/capabilities`, `@magicdashboard/types` and the files of your own folder | A widget does not know other widgets, providers, npm packages or Node APIs | ESLint |
| No `Date`, `Intl`, `Temporal`, `performance`, `crypto`, `process` or `Math.random` | The image must not change at each refresh. Use `ctx.now` and `fmt` | ESLint |
| No network: no `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or dynamic `import()` | A widget never requests data. A provider does | ESLint |
| No `dangerouslySetInnerHTML` | External text is always text, never markup | ESLint |
| The `src` of an `<img>` and the content of `url()` come only from `assets.resolve(...)` or `assets.local(...)` | A widget never loads an address from the data | ESLint and the renderer |
| Only the elements and attributes of the renderer allowlist | Satori and the editor draw the same tree | Kit (`render-failed`) |
| Inline styles only: no `className` or other attribute outside the allowlist of the renderer | Satori supports only inline styles | Kit (`render-failed`) |
| Each `<img>` has a `width` and a `height` | Satori needs the size of each image | Review |
| Colors only from `theme.colors` | The e-paper display has a fixed palette | Kit (`off-theme-color`) |
| Characters only from the fonts of `packages/fonts` | A missing character shows as an empty square | Kit (`missing-glyph`) |
| Each text in full at each size of the widget, in English and in Spanish | The panel cannot scroll, and a cut text is lost | Kit (`text-layout`) |
| No relative times such as "5 min ago" | The image must not change at each refresh. Show an absolute time | Review |

The fonts (Inter) have Basic Latin, Latin-1 Supplement, Latin Extended-A and the symbols `₿ ° ▲ ▼ · …`. Other characters, for example the en dash `–`, the arrows `↑ ↓` and emoji, are not in the fonts ([ADR-0016](adr/0016-fonts-and-themes.md)). To add a symbol, ask in your PR: the maintainer makes the font subset again with `pnpm fonts:subset`.

## Layouts and borders

[ADR-0024](adr/0024-widget-layouts-frames-and-fine-grid.md) (Proposed) adds two tools of `@magicdashboard/sdk/widget`:

- `frameConfig`: add `frame: frameConfig` to your config. The user selects the border of the tile (`rule`, `outline`, `rounded`, `inverted` or `none`).
- `tileFrame({ frame, size, theme })`: it gives the styles of the tile, the box of the content and the theme to use in it. With `inverted`, use the theme that it gives, not the theme of the props.

To give a widget more than one layout, add a config field with an enum and a default, and keep one function for each value in a map (see `packages/widgets/src/price/index.ts`). Make the default value the earlier look. A layout that does not have its data or does not fit the tile draws the default layout. A new config field with a default needs no new version and no migration.

To let the user select the layout from small previews in the editor, add `picker: 'preview'` to the `.meta()` of the field: `z.enum(layouts).default('current').meta({ picker: 'preview', title: 'Layout', description: '…' })`. The editor then shows one radio button for each value, each with a drawing of the widget in that layout, at its size and with its data, and leaves the field out of the form. Use it for a field whose values change the look of the whole tile (a layout, a view, a style); `frameConfig` has it. A field with values that do not change the look much (a time window, an hour format) stays a segmented control.

Two more `.meta()` keys change the control of a field in the editor ([ADR-0028](adr/0028-news-headlines.md), **[PROPOSED]**). They work on a capability query and on a widget config:

- `optionLabels: { value: 'Name' }` on a `z.enum`: the select or the segmented control shows the names, not the values.
- `input: 'tags'` on a `z.array`: the editor shows the items as tags. For an array of a `z.enum`, a select adds a value; `optionLabels` gives the names and `optionGroups: { 'Group': ['value', …] }` gives the groups of the select. For an array of `z.string()`, a text field adds a value (Enter or a comma), and `suggestions: ['…']` gives buttons that add a ready value. Give the array a `.max()`: at the maximum, the editor disables the add control.

## Images and asset licenses

A widget gets images in two ways:

- **An image of the data**, for example the `icon` of `market.quote`: use `assets.resolve(quote.icon)`. The server downloads and checks the image. The result can be `null` (the server could not load it), so draw the tile without the image in that case.
- **A file of your widget**: put it in `packages/widgets/src/<id>/assets/` and use `assets.local('logo.png')`. The server accepts `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` and `.svg`.

**Limit today:** the kit, `pnpm preview` and `pnpm render` cannot draw a file of `assets/`. In the kit, `assets.local` throws an error, so a widget that calls it fails `testWidget` with `render-failed`; in `pnpm preview` and `pnpm render` you get an error tile ([ADR-0018](adr/0018-phase-1-implementation-defaults.md), rows "pnpm preview" and "Images and local files in `pnpm render`"). Until the kit supports local files, do not use `assets.local` in a new widget. If your widget needs its own image, open an issue first.

Each `assets/` folder needs a `licenses.json` file with one entry for each file of the folder, also for the license text. The key is the path of the file in the folder:

```json
{
  "logo.png": {
    "spdx": "CC-BY-4.0",
    "origin": "Drawn by the author for this widget, 2026-12-06",
    "license": "LICENSE.txt"
  },
  "LICENSE.txt": {
    "spdx": "CC-BY-4.0",
    "origin": "Text of the license, unchanged",
    "license": "LICENSE.txt"
  }
}
```

`pnpm licenses:check` checks each `assets/` folder in `apps/` and `packages/` (it also runs in `pnpm turbo test`):

- Each file of the folder, also in a subfolder, has an entry, and each entry names a file that exists
- `spdx` is a valid [SPDX license expression](https://spdx.org/licenses/), for example `MIT`, `OFL-1.1` or `CC-BY-4.0`
- `origin` says where the file comes from: a URL with a version, or "made by the author"
- `license` names a license text file in the same folder, not `licenses.json`
- A font file of `packages/fonts` is in `packages/fonts/assets/`

The check does not prove that the license lets you use the file. Do not add a logo or a trademark of a company unless its license permits it, and say in the PR where the file comes from.

## Change or remove a widget

The device keeps the configuration of each widget on the SD card. A change that breaks the saved configuration must come with a migration:

1. Increase `version` by one (for example from `1` to `2`).
2. Add a step to `migrations`: `migrations: { 2: ({ config, bindings }) => ({ config: newConfig, bindings: newBindings }) }`. A step changes the `config` and the slot connections (`bindings`) of version `n - 1` to version `n`.
3. Add a fixture of each earlier version: `packages/widgets/src/<id>/fixtures/v1.json` with `{ "config": {...}, "bindings": {...} }` as a saved widget of that version has it.
4. Change the `version` of your widget in `packages/widgets/plugins.snapshot.json`.

The kit runs each fixture through the steps and checks the result against the current schemas. If a change only adds a config field with a default, the saved configurations stay valid for the new schema, and the kit asks for no migration. If you are not sure, ask in the PR.

To remove a widget, remove its folder, its registry lines and its entry in `plugins.snapshot.json`. The entry of the snapshot is the line where the maintainer approves the removal. Saved dashboards then show a "not available" tile for that widget.

## Make a provider

A provider requests data from a service and returns it in the shape of a capability. **A provider runs in the server process, next to the secrets, so the maintainer reviews it as trusted code** ([threat model](security/threat-model.md)). Before you write one, open an issue and agree on the service with the maintainer.

Generate the provider with its capability and the host of the service:

```bash
pnpm gen provider crypto-prices --capability market.quote --host api.crypto.example
```

The generator writes `manifest.ts`, `index.ts`, a test and `recordings/market-quote.jsonl`, and adds the provider to `packages/providers/src/index.ts` and `packages/providers/plugins.snapshot.json`.

Edit the two source files:

- **`manifest.ts`**: the id, the names, `auth` (`noAuth()`, `apiKey({ in, name, optional })` or `bearer()`), `configSchema`, `hosts` (the only hosts that the provider can request, HTTPS only), `quota` (the limits of the service) and `provides`. This file must not import network code: the editor imports it.
- **`index.ts`**: one `fetcher(capability, async ({ query, config, http }) => ...)` for each capability. Request only with the `http` that you receive, never with `fetch`. Convert the response of the service to the data of the capability. Add `mapError` if the service sends errors in its own format.

The SDK applies the timeout (10 s for each attempt), the retries, the quota of `manifest.ts`, the credential, the host allowlist and the validation of the data. Do not write them again. The SDK gives a 2xx response to your code, and changes other statuses to normalized errors (`auth`, `rate_limited`, `upstream`). Throw a `ProviderError` with the code `not_supported` for an item that the service does not have (for example a 404 of a pair that it does not trade, in `mapError`), and `no_recent_data` when the service has only old data for the item: the editor and the widget tiles show a fixed text for each code, never the text of the service. For a 429, the default mapping reads the `Retry-After` header (seconds, or an HTTP-date measured from the `Date` header). A `mapError` that returns its own 429 error gives the wait in `retryAfterMs`. Each request of `http` uses one unit of the quota, also a retry: a fetch that makes two requests uses two units, so declare the real limits of the service in `quota`.

The generated recording is a **placeholder** made from the example of the capability (its response has the header `x-magicdashboard-synthetic`). Replace it with a real response before the PR:

```bash
pnpm record crypto-prices
```

`pnpm record` runs your provider one time against the real service and writes the redacted request and response to `recordings/<capability>.jsonl`, with a `-` in place of each `.` of the capability id (for example `recordings/market-quote.jsonl`). If the service needs a credential, give it in an environment variable or a file, never as an argument: `MAGICDASHBOARD_RECORD_TOKEN`, `--token-env <variable>` or `--token-file <path>`. The command replaces each copy of the credential with `REDACTED` and writes nothing if a copy stays. Read the file before you commit it.

Then run the provider kit:

```bash
pnpm --filter @magicdashboard/providers test crypto-prices
```

The kit plays the recording back with no network and checks that the data is valid, that 401, 429 and a timeout give normalized errors, and that each request goes to a host of `hosts`.

Know these limits before you start:

- The vault and the connections (stored credentials) are not implemented: [ADR-0006](adr/0006-authentication-and-pairing.md) is Pending. A provider with a required `auth` shows as disabled in the editor until then.
- A provider must not add an npm dependency without a review by the maintainer.

## Add a capability

A capability is a contract between all widgets and all providers that use it, so **a new or changed capability needs a review by the maintainer**. Open an issue first.

```bash
pnpm gen capability weather.forecast
```

The generator writes `packages/capabilities/src/weather-forecast.ts` and its export. Write the query and the data with Zod, with a `.describe()` for each field, and a `full` and a `minimal` example. The `minimal` example has only the required fields: each widget must draw it.

After a merge, change a capability only by addition: an optional data field, or a query field with a default. An incompatible change is a new capability, for example `weather.current.v2`.

## Rules for dependencies

- Each version in `package.json` is exact (`1.2.3`, not `^1.2.3`). `pnpm add` writes exact versions.
- A widget never adds a dependency. A provider adds one only after a review by the maintainer.
- A dependency with an install script must be in `allowBuilds` of `pnpm-workspace.yaml`, or `pnpm install` fails with `ERR_PNPM_IGNORED_BUILDS`. Only the maintainer adds an entry.
- The device is a Raspberry Pi 2 (32-bit ARM, 1 GB of memory). Do not add a native or a large dependency.

## When a check fails

Find the message or the `kind` of the problem in the first column:

| Message or problem | Cause | Fix |
|---|---|---|
| `Failed to resolve entry for package "@magicdashboard/..."` | The packages are not built | Run `pnpm turbo build`, then the command again |
| `ERR_PNPM_UNSUPPORTED_ENGINE` or a Node version error | Node is not 22.18 or a later Node 22 | Run `nvm use` |
| `missing-glyph` | A character is not in the fonts | Use a character of the list in [Rules for widgets](#rules-for-widgets), for example `-` for `–` |
| `off-theme-color` | A color in a `style` (or an SVG `fill` or `stroke`) is not a theme color, or a theme color has an alpha below 1 | Use only `theme.colors.*`, with no change |
| `text-layout` | Satori does not show a text in full: `outside-tile`, `clipped`, `squeezed` (the box is lower than one line), `ellipsis` (the text ends in "…") or `overlap` ([ADR-0025](adr/0025-watchlist-fear-greed-and-text-layout-check.md)) | Read the `detail`: it names the text, the case and the boxes. Make the text smaller, leave out a less important part, or let the text wrap. Give `StaleBadge` the width of the content (`width: frame.content.w`) |
| `render-failed` | `render` threw an error, the config does not parse, or the tree has an element or attribute that the renderer does not accept | Read the `detail`. Give each config field a default |
| `golden-missing` | The widget has no golden images | Run `pnpm golden:update` (step 7) |
| `golden-different` | The drawing changed | Open `.golden-diff/<id>/`. If the change is correct, run `pnpm golden:update` |
| `pnpm golden:update` fails with a Docker error | Docker is not running | Start Docker and run the command again |
| `snapshot-outdated` | The registry and `plugins.snapshot.json` are different | Use the generator, or write the content that the message gives |
| `widget-removed`, `provider-removed`, `capability-removed` | A plugin of the snapshot is not in the registry | Put it back, or remove its snapshot entry (the maintainer must approve) |
| `missing-migration`, `missing-fixture`, `migration-failed`, `migration-invalid` | A version increase without a step or a fixture | See [Change or remove a widget](#change-or-remove-a-widget) |
| `migration-out-of-range` | A key of `migrations` is not a version from 2 to the `version` of the widget | Give each step the key of the version that it makes (2 to `version`). See [Change or remove a widget](#change-or-remove-a-widget) |
| `version-decreased` | The `version` of the widget is lower than the version in `plugins.snapshot.json` | Never decrease `version`. Set it back to the snapshot version or higher |
| A plugin with the same id exists | The generator refuses an id that is in use | Choose a different id |
| `host-not-allowed`, `url-not-allowed` | The provider requests a host that is not in `hosts`, or not HTTPS | Add the host to `hosts`, or fix the URL |
| `recording-missing`, `recording-unused` | The requests of the provider and the recording are different | Run `pnpm record <id>` again |
| `error-not-normalized` | The provider hides a 401, 429 or timeout | Do not catch the errors of `http`; use `mapError` |
| `data-invalid` | The data does not match the capability schema | Fix the conversion in `index.ts` |
| A test in `tests/generators.test.ts` fails because a plugin exists | Your plugin has an id that the generator test makes: `gauge`, `ticker`, `registry` or `test` (widgets), `coin-quotes`, `energy-meter` or `providers` (providers), or `energy.reading` (capability) | Choose a different id |

If you cannot find the cause, open the PR as a draft and describe the failure.

## What this guide was tested with

The maintainer checks this guide with a person who did not write the SDK (plan card 1.37). Until that happens, the proof is weaker:

- On 2026-12-06, an AI agent followed only this guide in a clean copy of the repository and made a new widget, from `pnpm gen` to `pnpm turbo build test typecheck lint` with golden images from the container. That agent also wrote the guide, and it is not a human.
- There is no CI and no PR was opened. The check of a PR is the command of step 8 on the computer of the maintainer.
