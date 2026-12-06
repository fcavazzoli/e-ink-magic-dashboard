import type { AnyProvider } from '@magicdashboard/sdk/provider';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { z } from 'zod';

/**
 * The JSON Schema of a Zod schema, for the forms of the editor (rjsf, card 1.30). A type that JSON
 * Schema cannot show becomes `{}` (any value): the server still validates with Zod.
 */
const jsonSchemaOf = (schema: z.ZodType): unknown => z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

/** One widget of `GET /api/widgets/catalog` [PROPOSED, ADR-0018]. */
export const widgetCatalogEntry = (widget: AnyWidget) => ({
  id: widget.id,
  version: widget.version,
  name: widget.name,
  size: widget.size,
  freshness: widget.freshness,
  slots: Object.fromEntries(
    Object.entries(widget.data).map(([name, slot]) => [
      name,
      { capability: slot.capability.id, many: slot.many, optional: slot.optional, ...(slot.max === undefined ? {} : { max: slot.max }), query: jsonSchemaOf(slot.capability.query) },
    ]),
  ),
  config: jsonSchemaOf(widget.config),
});

/**
 * One provider of `GET /api/providers` [PROPOSED, ADR-0018]: the manifest, an allowlist of its
 * fields. No credential and no configuration value exist in a manifest, and the auth part gives
 * only the kind of credential (not the header or parameter name). The vault and the connections
 * wait for ADR-0006 (AGENTS.md rule 14).
 */
export const providerCatalogEntry = (provider: AnyProvider) => {
  const { manifest } = provider;
  const auth =
    manifest.auth.kind === 'none'
      ? { kind: 'none' as const }
      : manifest.auth.kind === 'apiKey'
        ? { kind: 'apiKey' as const, optional: manifest.auth.optional }
        : { kind: 'bearer' as const, optional: manifest.auth.optional };
  return {
    id: manifest.id,
    name: manifest.name,
    auth,
    hosts: manifest.hosts,
    quota: manifest.quota,
    capabilities: manifest.provides.map((capability) => capability.id),
    configSchema: jsonSchemaOf(manifest.configSchema),
  };
};
