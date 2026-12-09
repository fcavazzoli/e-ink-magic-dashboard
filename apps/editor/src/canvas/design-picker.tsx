import type { AnyWidget } from '@magicdashboard/sdk/widget';
import type { Ctx } from '@magicdashboard/types';
import { useId, useMemo } from 'react';

import { choiceLabel } from '../forms/choice-widget';
import type { PickerField } from '../forms/form-schema';
import type { DraftInstance } from './document';
import type { SlotData } from './slot-data';
import { WidgetTile } from './widget-tile';

/** The box of one preview, in CSS px: two previews in one row of the inspector. */
const PREVIEW_W = 116;
const PREVIEW_H = 72;

/**
 * One field of the configuration that the widget marks with `picker: 'preview'` (for example the
 * layout of the weather): a radio button for each value, each one with a small drawing of the
 * selected widget with that value, at its size on the canvas and with the data of the canvas
 * [PROPOSED, ADR-0018, row "Editor design picker"]. So the user sees each design before selecting it.
 */
export function DesignPicker({
  instance,
  widget,
  field,
  data,
  ctx,
  disabled,
  onSelect,
}: {
  instance: DraftInstance;
  widget: AnyWidget;
  field: PickerField;
  data: SlotData;
  ctx: Ctx;
  disabled: boolean;
  onSelect: (value: string) => void;
}) {
  const name = useId();
  const descriptionId = useId();
  const parsed = widget.config.safeParse(instance.config);
  const current: unknown = parsed.success ? (parsed.data as Record<string, unknown>)[field.name] : field.defaultValue;
  // The instance with each value: the previews draw again only when the instance changes.
  const variants = useMemo(
    () => field.values.map((value) => ({ value, instance: { ...instance, config: { ...instance.config, [field.name]: value } } })),
    [field, instance],
  );
  return (
    <div className="design-picker">
      <span className="design-picker-title">{field.title}</span>
      {field.description === null ? null : (
        <p id={descriptionId} className="design-picker-description">
          {field.description}
        </p>
      )}
      <div className="design-options" role="radiogroup" aria-label={field.title} aria-describedby={field.description === null ? undefined : descriptionId}>
        {variants.map((variant) => {
          const checked = variant.value === current;
          return (
            <label key={variant.value} className={checked ? 'design-option design-option-checked' : 'design-option'}>
              <input type="radio" name={name} value={variant.value} checked={checked} disabled={disabled} onChange={() => onSelect(variant.value)} />
              <DesignPreview instance={variant.instance} widget={widget} data={data} ctx={ctx} width={PREVIEW_W} height={PREVIEW_H} />
              <span className="design-option-name">{choiceLabel(variant.value)}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A small drawing of one instance, scaled to fit a box of `width` × `height` CSS px, with the
 * data of the canvas: the preview of one value of a picker (here and in the selection toolbar,
 * ADR-0029) and of a widget of the dock.
 */
export function DesignPreview({ instance, widget, data, ctx, width, height }: { instance: DraftInstance; widget: AnyWidget; data: SlotData; ctx: Ctx; width: number; height: number }) {
  const { w, h } = instance.layout;
  const scale = Math.min(width / w, height / h);
  return (
    <span className="design-preview" aria-hidden="true" style={{ width, height }}>
      <span className="design-preview-tile" style={{ width: w, height: h, left: (width - w * scale) / 2, top: (height - h * scale) / 2, transform: `scale(${scale})` }}>
        <WidgetTile instance={instance} widget={widget} data={data} w={w} h={h} ctx={ctx} />
      </span>
    </span>
  );
}
