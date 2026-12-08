import { describe, expect, it } from 'vitest';
import { dashboardSchema, dashboardWriteSchema, isOnPanel, widgetInstanceSchema } from './index.js';

const validDashboard = () => ({
  schemaVersion: 1,
  id: 'dash-1',
  name: 'Home',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      instanceId: 'w-1',
      widgetType: 'price',
      widgetVersion: 1,
      layout: { x: 0, y: 0, w: 200, h: 120, zIndex: 0 },
      config: {},
      bindings: { quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC' } } },
    },
  ],
  updatedAt: '2026-12-04T10:00:00.000Z',
});

// Returns the paths of the fields that the schema rejects.
const rejectedPaths = (input: unknown) => {
  const result = dashboardSchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.path.join('.'));
};

describe('dashboardSchema', () => {
  it('accepts a valid schemaVersion 1 dashboard', () => {
    expect(dashboardSchema.safeParse(validDashboard()).success).toBe(true);
  });

  it.each([0, 2, '1'])('rejects schemaVersion %j and names the field', (schemaVersion) => {
    expect(rejectedPaths({ ...validDashboard(), schemaVersion })).toEqual(['schemaVersion']);
  });

  it.each(['red', '#000000', 'background', ''])(
    'rejects the background %j that is not a theme token and names the field',
    (background) => {
      const dashboard = validDashboard();
      dashboard.canvas.background = background;
      expect(rejectedPaths(dashboard)).toEqual(['canvas.background']);
    },
  );

  it.each(['fg', 'bg', 'muted', 'positive', 'negative', 'accent', 'warning'])(
    'accepts the theme token %j as background',
    (background) => {
      const dashboard = validDashboard();
      dashboard.canvas.background = background;
      expect(dashboardSchema.safeParse(dashboard).success).toBe(true);
    },
  );

  it.each([-1, 1000, 1.5])('rejects zIndex %j outside 0-999 and names the field', (zIndex) => {
    const dashboard = validDashboard();
    dashboard.widgets[0]!.layout.zIndex = zIndex;
    expect(rejectedPaths(dashboard)).toEqual(['widgets.0.layout.zIndex']);
  });

  it('accepts a layout on the pasteboard and rejects one past it (ADR-0026)', () => {
    const dashboard = validDashboard();
    dashboard.widgets[0]!.layout.x = -800;
    dashboard.widgets[0]!.layout.y = -480;
    expect(dashboardSchema.safeParse(dashboard).success).toBe(true);
    dashboard.widgets[0]!.layout.x = -801;
    expect(rejectedPaths(dashboard)).toEqual(['widgets.0.layout.x']);
  });

  it('is on the panel only when the whole box is inside the frame', () => {
    expect(isOnPanel({ x: 0, y: 0, w: 800, h: 480 })).toBe(true);
    expect(isOnPanel({ x: 700, y: 380, w: 100, h: 100 })).toBe(true);
    expect(isOnPanel({ x: 701, y: 0, w: 100, h: 100 })).toBe(false);
    expect(isOnPanel({ x: -20, y: 0, w: 100, h: 100 })).toBe(false);
    expect(isOnPanel({ x: 900, y: 0, w: 100, h: 100 })).toBe(false);
  });

  it.each([0, 999])('accepts zIndex %j at the limits', (zIndex) => {
    const dashboard = validDashboard();
    dashboard.widgets[0]!.layout.zIndex = zIndex;
    expect(dashboardSchema.safeParse(dashboard).success).toBe(true);
  });

  it('rejects a repeated widget instanceId and names the repeated one', () => {
    const dashboard = validDashboard();
    const [widget] = dashboard.widgets;
    const widgets = [widget, { ...widget, layout: { ...widget!.layout, x: 300 } }];
    expect(rejectedPaths({ ...dashboard, widgets })).toEqual(['widgets.1.instanceId']);
  });

  it.each(['not a date', '2026-12-04', ''])('rejects updatedAt %j that is not an ISO date-time', (updatedAt) => {
    expect(rejectedPaths({ ...validDashboard(), updatedAt })).toEqual(['updatedAt']);
  });

  it('accepts an unbound slot and a slot with a list of bindings', () => {
    const dashboard = validDashboard();
    const bindings: Record<string, unknown> = {
      quote: null,
      quotes: [{ providerId: 'mock:market.quote', query: {} }],
    };
    expect(
      dashboardSchema.safeParse({ ...dashboard, widgets: [{ ...dashboard.widgets[0], bindings }] }).success,
    ).toBe(true);
  });
});

// Card 1.29 (INV-019): the write body accepts a new instance without `instanceId` (the server
// makes it), but the stored format still requires it. No data migration: the stored format
// does not change.
describe('dashboardWriteSchema', () => {
  const writeBody = () => {
    const { name, canvas, widgets } = validDashboard();
    const [widget] = widgets;
    const newWidget: Partial<typeof widget> = { ...widget };
    delete newWidget.instanceId;
    return { name, canvas, widgets: [widget, newWidget] };
  };

  it('accepts a body with an instance without instanceId, and with no id, updatedAt or schemaVersion', () => {
    const parsed = dashboardWriteSchema.parse(writeBody());
    expect(parsed.widgets.map((widget) => widget.instanceId)).toEqual(['w-1', undefined]);
  });

  it('does not keep an id or an updatedAt of the body: the server sets them', () => {
    const parsed = dashboardWriteSchema.parse({ ...writeBody(), id: 'from-the-client', updatedAt: '2000-01-01T00:00:00.000Z' });
    expect(parsed).not.toHaveProperty('id');
    expect(parsed).not.toHaveProperty('updatedAt');
  });

  it('rejects an empty instanceId and names the field', () => {
    const body = writeBody();
    const result = dashboardWriteSchema.safeParse({ ...body, widgets: [{ ...body.widgets[0], instanceId: '' }] });
    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['widgets.0.instanceId']);
  });

  it('the stored instance still requires instanceId', () => {
    const withoutId: Partial<ReturnType<typeof validDashboard>['widgets'][number]> = { ...validDashboard().widgets[0] };
    delete withoutId.instanceId;
    expect(widgetInstanceSchema.safeParse(withoutId).error?.issues.map((issue) => issue.path.join('.'))).toEqual(['instanceId']);
    expect(rejectedPaths({ ...validDashboard(), widgets: [withoutId] })).toEqual(['widgets.0.instanceId']);
  });
});
