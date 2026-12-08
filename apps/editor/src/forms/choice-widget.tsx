import SelectWidget from '@rjsf/core/lib/components/widgets/SelectWidget.js';
import type { WidgetProps } from '@rjsf/utils';

/** The most choices that show as a segmented control; a longer list stays a select. */
const MAX_SEGMENTS = 5;

/** The text of a choice: the value with a capital first letter and spaces for `-` ("partly-cloudy" → "Partly cloudy"). */
export const choiceLabel = (value: unknown): string => {
  const text = String(value).replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * A short list of choices (the layout, the border or the style of a widget) as a segmented
 * control of a design tool: radio buttons in one row, so all the choices show at one time and one
 * click selects one. A longer list, or a list of more than one value, is the select of rjsf.
 */
export function ChoiceWidget(props: WidgetProps) {
  const { id, options, value, disabled, readonly, multiple, label, onChange, onBlur, onFocus } = props;
  const choices = options.enumOptions ?? [];
  if (multiple === true || choices.length === 0 || choices.length > MAX_SEGMENTS) return <SelectWidget {...props} />;
  return (
    <div className="segmented" role="radiogroup" aria-label={label} id={id}>
      {choices.map((choice) => {
        const checked = choice.value === value;
        return (
          <label key={String(choice.value)} className={checked ? 'segment segment-checked' : 'segment'}>
            <input
              type="radio"
              name={id}
              value={String(choice.value)}
              checked={checked}
              disabled={disabled || readonly}
              onChange={() => onChange(choice.value)}
              onBlur={() => onBlur(id, choice.value)}
              onFocus={() => onFocus(id, choice.value)}
            />
            <span>{choiceLabel(choice.label)}</span>
          </label>
        );
      })}
    </div>
  );
}
