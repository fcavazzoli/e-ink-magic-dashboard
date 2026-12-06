// The templates of the plugin generators (card 1.36) [PROPOSED, ADR-0018, row "Plugin
// generators"]. Each template is a function that gives the content of one file, so the templates
// are not source files that the lint and the typecheck read with placeholders. The proof
// (`tests/generators.test.ts`) builds, lints and tests what they make.

export type WidgetTemplate = {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly capabilityId: string;
  readonly capabilityExport: string;
};

export const widgetIndex = (t: WidgetTemplate): string => `import { ${t.capabilityExport} } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, slot, z } from '@magicdashboard/sdk/widget';
import { el } from './element.js';

// The \`${t.id}\` widget, made by \`pnpm gen widget\` (card 1.36). It shows its name and the text
// and number fields of the data of its slot (\`${t.capabilityId}\`). Change \`render\` to draw the
// widget that you want, and give the Spanish name in \`name.es\`. The rules (ADR-0011): a pure
// function, inline styles, only theme colors and fonts, images only through \`assets\`, no \`Date\`
// (use \`ctx.now\` and \`fmt\`).

/** The fields of the data that are text, a number or a boolean, as \`[name, text]\`. */
const rowsOf = (value: unknown): [string, string][] =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, field]): [string, string][] =>
        typeof field === 'string' || typeof field === 'number' || typeof field === 'boolean' ? [[key, String(field)]] : [],
      )
    : [];

/** The name of the widget in each language of the product. */
const name = { es: '${t.title}', en: '${t.title}' };

export default defineWidget({
  id: '${t.id}',
  version: 1,
  name,
  data: { main: slot(${t.capabilityExport}) },
  config: z.object({}),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data, size, theme, ctx }) => {
    const fontSize = Math.max(12, Math.round(16 * Math.min(size.w / 320, size.h / 160)));
    const line = { display: 'flex', fontSize, lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden' } as const;
    const title = ctx.locale.startsWith('es') ? name.es : name.en;
    const rows = rowsOf(data.main.value).map(([key, text]) =>
      el('div', line, el('span', { color: theme.colors.muted, marginRight: Math.round(fontSize / 2) }, key), el('span', { color: theme.colors.fg }, text)),
    );
    return el(
      'div',
      {
        display: 'flex',
        flexDirection: 'column',
        width: size.w,
        height: size.h,
        padding: Math.round(fontSize / 2),
        backgroundColor: theme.colors.bg,
        overflow: 'hidden',
      },
      el('div', { ...line, fontFamily: theme.fonts.display, color: theme.colors.fg }, title),
      ...rows,
      StaleBadge({ state: data.main, theme, ctx }),
    );
  },
});
`;

/** The element helper of a widget: each widget has its own copy, because a widget never imports a different widget. */
export const widgetElement = (): string => `// Elements without a JSX runtime: the same \`{ type, props, key }\` objects that the SDK tiles
// use and that Satori accepts [PROPOSED, ADR-0018]. \`null\` children are left out.

type Style = Readonly<Record<string, string | number>>;

/** An image element. \`src\` must be the direct result of \`assets.resolve\` or \`assets.local\` (ADR-0011). */
export type ImageElement = {
  readonly type: 'img';
  readonly props: { readonly src: string; readonly width: number; readonly height: number; readonly style: Style };
  readonly key: null;
};

/** A \`div\` or a \`span\`. */
export type BoxElement = {
  readonly type: 'div' | 'span';
  readonly props: { readonly style: Style; readonly children?: Child | readonly Child[] };
  readonly key: null;
};

export type Child = BoxElement | ImageElement | string;

/** A \`div\` or a \`span\` with a style and its children. One child stays a single child. */
export const el = (type: BoxElement['type'], style: Style, ...children: (Child | null)[]): BoxElement => {
  const kept = children.filter((child): child is Child => child !== null);
  return {
    type,
    props: kept.length === 0 ? { style } : { style, children: kept.length === 1 ? (kept[0] as Child) : kept },
    key: null,
  };
};
`;

export const widgetTest = (t: WidgetTemplate): string => `import { describe, expect, it } from 'vitest';
import { testGoldens, testWidget } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import ${t.name}Widget from './index.js';

// The widget kit (card 1.35) for \`${t.id}\`. Add tests of what the widget shows.

const widget: AnyWidget = ${t.name}Widget;

describe('${t.id} with the widget kit', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);

  // A new widget has no golden images: this test fails with \`golden-missing\` until
  // \`pnpm golden:update\` makes them in the container. Commit the files of \`__golden__/\`.
  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);
});
`;

export type ProviderTemplate = {
  readonly id: string;
  readonly title: string;
  readonly host: string;
  readonly capabilityId: string;
  readonly capabilityExport: string;
  readonly recording: string;
};

/** The URL of the generated fetch function, also in the generated recording. */
export const providerUrlOf = (t: Pick<ProviderTemplate, 'host' | 'capabilityId'>): string => `https://${t.host}/v1/${t.capabilityId}`;

export const providerManifest = (t: ProviderTemplate): string => `import { ${t.capabilityExport} } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the \`${t.id}\` provider, made by \`pnpm gen provider\` (card 1.36). The editor
// reads it: it imports only \`sdk/manifest\`, \`capabilities\` and \`types\`, never network code
// (ADR-0011). Give the real hosts, quota and auth of the service. A credential is only declared
// here: the SDK \`http\` applies it (\`apiKey(...)\` or \`bearer()\` of \`sdk/manifest\`).

export const manifest = defineProviderManifest({
  id: '${t.id}',
  name: { es: '${t.title}', en: '${t.title}' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['${t.host}'],
  quota: { perMinute: 10 },
  provides: [${t.capabilityExport}],
});
`;

export const providerIndex = (t: ProviderTemplate): string => `import { ${t.capabilityExport} } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, z } from '@magicdashboard/sdk/provider';
import { manifest } from './manifest.js';

// The runtime of the \`${t.id}\` provider, made by \`pnpm gen provider\` (card 1.36). Server only.
// It uses only the \`http\` that it receives, never the global \`fetch\`, and only the hosts of its
// manifest. The SDK applies the timeout, the auth and the error codes (401 → auth, 429 →
// rate_limited): do not do them again. Then record the real responses with
// \`pnpm record ${t.id}\` (the file recordings/${t.recording}).

/** The text, number and boolean fields of the query, as the query parameters of the request. */
const searchOf = (query: Readonly<Record<string, unknown>>): Record<string, string | number | boolean> =>
  Object.fromEntries(
    Object.entries(query).filter((entry): entry is [string, string | number | boolean] => ['string', 'number', 'boolean'].includes(typeof entry[1])),
  );

export default defineProvider(manifest, {
  fetch: {
    [${t.capabilityExport}.id]: fetcher(${t.capabilityExport}, async ({ query, http }) => {
      const response = await http.get('${providerUrlOf(t)}', { query: searchOf(query) });
      // Map the response of the service to the data of \`${t.capabilityId}\` here. The runner of the
      // SDK validates the result against the schema of the capability.
      return (await response.json()) as z.input<typeof ${t.capabilityExport}.data>;
    }),
  },
});
`;

export const providerTest = (t: ProviderTemplate): string => `import { describe, expect, it } from 'vitest';
import { ${t.capabilityExport} } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import provider from './index.js';

// The provider kit (card 1.35) for \`${t.id}\`. The recording \`recordings/${t.recording}\` is a
// PLACEHOLDER that \`pnpm gen provider\` wrote from the \`full\` example of \`${t.capabilityId}\`
// (its response has the header \`x-magicdashboard-synthetic\`), not a response of the service:
// replace it with \`pnpm record ${t.id}\` (it redacts the credential) before the PR.

describe('${t.id} with the provider kit', () => {
  it('gives valid data from its recording, normalizes 401, 429 and a timeout, and requests only its hosts', async () => {
    const report = await testProvider(provider, {
      cases: [{ name: 'example', capability: ${t.capabilityExport}, query: ${t.capabilityExport}.examples.query ?? {}, recording: '${t.recording}' }],
    });
    expect(report.problems).toEqual([]);
  });
});
`;

export type CapabilityTemplate = { readonly id: string; readonly name: string };

export const capabilityFile = (t: CapabilityTemplate): string => `import { z } from 'zod';
import { defineCapability } from './capability.js';

// The \`${t.id}\` capability, made by \`pnpm gen capability\` (card 1.36). NOT APPROVED: a new
// capability waits for the review of the maintainer (AGENTS.md). Write the query that selects the
// data and the data that a widget shows, with a \`.describe()\` for each field, and a \`full\` and a
// \`minimal\` example. After the review, a change must only add (an optional field, a query field
// with a default): an incompatible change is a new capability.

export const ${t.name} = defineCapability({
  id: '${t.id}',
  query: z.object({}),
  data: z.object({
    label: z.string().describe('What the value is.'),
    value: z.number().describe('The value.'),
    unit: z.string().optional().describe('The unit of the value, if it has one.'),
  }),
  examples: {
    full: { label: 'Example', value: 42.5, unit: 'units' },
    minimal: { label: 'Example', value: 42.5 },
  },
});
`;
