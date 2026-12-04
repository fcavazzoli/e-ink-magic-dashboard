import { describe, expect, it } from 'vitest';
import { dashboardSchema } from './index.js';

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
