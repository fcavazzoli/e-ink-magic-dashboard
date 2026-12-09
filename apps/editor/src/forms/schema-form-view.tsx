import Form from '@rjsf/core/lib/components/Form.js';
import type { UiSchema } from '@rjsf/utils';
import { useEffect, useEffectEvent, useState, type KeyboardEvent } from 'react';
import type { z } from 'zod';

import { ChoiceWidget } from './choice-widget';
import { formOf, withoutUndefined, type SchemaForm } from './form-schema';
import { TagsWidget } from './tags-widget';

/** rjsf draws no submit button: a valid value goes to the document, and Save saves the document. */
const baseUiSchema: UiSchema = { 'ui:submitButtonOptions': { norender: true } };

// One UI schema for each form: rjsf gets the same object at each render.
const uiSchemas = new WeakMap<SchemaForm, UiSchema>();

/**
 * The UI schema of one field from the `.meta()` of its Zod schema, which is in its JSON Schema
 * [PROPOSED, ADR-0028]: `input: 'tags'` shows a list as tags (`TagsWidget`), and `optionLabels`
 * gives the names of the values of a list of choices (`ui:enumNames`). `null`: the default field.
 */
const fieldUiOf = (property: unknown): UiSchema | null => {
  if (typeof property !== 'object' || property === null) return null;
  const field = property as { input?: unknown; optionLabels?: unknown; enum?: unknown };
  if (field.input === 'tags') return { 'ui:widget': 'TagsWidget' };
  if (Array.isArray(field.enum) && typeof field.optionLabels === 'object' && field.optionLabels !== null) return { 'ui:enumNames': field.optionLabels as Record<string, string> };
  return null;
};

/** The UI schema of a form: the fields of a picker with previews (`DesignPicker`) are not in the form. */
const uiSchemaOf = (form: SchemaForm): UiSchema => {
  const cached = uiSchemas.get(form);
  if (cached !== undefined) return cached;
  const fields = Object.entries(form.jsonSchema.properties ?? {}).flatMap(([name, property]) => {
    const ui = fieldUiOf(property);
    return ui === null ? [] : [[name, ui] as const];
  });
  const uiSchema: UiSchema = {
    ...baseUiSchema,
    ...Object.fromEntries(fields),
    ...Object.fromEntries(form.pickers.map((field) => [field.name, { 'ui:widget': 'hidden' }])),
  };
  uiSchemas.set(form, uiSchema);
  return uiSchema;
};

/** A short list of choices is a segmented control (`ChoiceWidget`), not a select; `TagsWidget` for a field with `input: 'tags'`. */
const widgets = { SelectWidget: ChoiceWidget, TagsWidget };

type Value = Record<string, unknown>;

/**
 * The value that the form shows instead of the document value: what the user typed (or the
 * defaults that rjsf filled in), the document value that it started from, and `edited` = the user
 * changed a field (not only rjsf).
 */
type Draft = { readonly base: Value; readonly data: unknown; readonly edited: boolean };

/**
 * A form drawn by rjsf from a Zod schema (card 1.30), for a value of the editor document.
 *
 * - The form shows the typed value (a draft) while it is a change of the document value that it
 *   started from. When the document value changes in a different way (undo, redo, a save), the form
 *   shows the document value again.
 * - The validator wraps the Zod schema (`safeParse`, `.strict()` for an object, as the server);
 *   rjsf shows its errors while the user types.
 * - A value goes to the document only when it is valid, and as one history entry for each value:
 *   at once for a field with a list of choices (a select, a checkbox), and for a text field when
 *   the user leaves the field or presses Enter (as the layout fields). An invalid value never goes
 *   to the document, so a save never sends it; `onValidity` tells the editor, which disables Save.
 */
export function SchemaFormView({
  idPrefix,
  schema,
  value,
  disabled,
  onCommit,
  onValidity,
}: {
  idPrefix: string;
  schema: z.ZodType;
  value: Value;
  disabled: boolean;
  onCommit: (value: Value) => void;
  onValidity: (valid: boolean) => void;
}) {
  const form = formOf(schema);
  const [draft, setDraft] = useState<Draft | null>(null);
  // The document value changed in a different way (undo, redo, a save): the form drops the draft
  // and shows the document value. A redo back to the value that the draft started from does not
  // show the draft again.
  if (draft !== null && draft.base !== value) setDraft(null);
  const current = draft !== null && draft.base === value ? draft : null;
  const data = current === null ? value : current.data;
  const valid = form.validator.validateFormData(data, form.jsonSchema).errors.length === 0;

  const report = useEffectEvent((next: boolean) => onValidity(next));
  useEffect(() => {
    report(valid);
  }, [valid]);
  // A form that goes away (an other widget is selected) has no invalid value any more.
  useEffect(() => () => report(true), []);

  /**
   * A valid value goes to the document, and the form drops its draft: from now on it shows the
   * document value, also after an undo back to the value that the draft started from. A value
   * that gives the same result of the Zod schema as the document value (only defaults that rjsf
   * filled in) does not go to the document: no history entry, the document does not become
   * dirty. An invalid value stays a draft.
   */
  const commit = (next: unknown) => {
    const clean = withoutUndefined(next) as Value;
    if (form.validator.validateFormData(clean, form.jsonSchema).errors.length !== 0) {
      setDraft({ base: value, data: next, edited: true });
      return;
    }
    setDraft(null);
    if (!form.same(clean, value)) onCommit(clean);
  };

  /** `true` for a field of the first level whose JSON Schema has a fixed list of values, or a list (tags: one click adds or removes a value). */
  const isChoice = (fieldId: string | undefined): boolean => {
    for (const [name, property] of Object.entries(form.jsonSchema.properties ?? {})) {
      if (fieldId !== `${idPrefix}_${name}` || typeof property !== 'object') continue;
      return Array.isArray(property.enum) || property.type === 'boolean' || property.type === 'array';
    }
    return false;
  };

  /**
   * Enter in a text field commits its value. The browser does not submit a form that has no
   * submit button and more than one text field (the implicit submission of HTML), so the form
   * does not rely on `onSubmit` for Enter.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    if (current?.edited === true) commit(current.data);
  };

  return (
    <div onKeyDown={onKeyDown}>
    <Form
      schema={form.jsonSchema}
      validator={form.validator}
      uiSchema={uiSchemaOf(form)}
      widgets={widgets}
      idPrefix={idPrefix}
      formData={data}
      disabled={disabled}
      liveValidate="onChange"
      noHtml5Validate
      showErrorList={false}
      onChange={(event, fieldId) => {
        // A change with no field id comes from rjsf itself (the defaults when it draws the form).
        if (fieldId !== undefined && isChoice(fieldId)) commit(event.formData);
        else setDraft({ base: value, data: event.formData, edited: fieldId !== undefined || current?.edited === true });
      }}
      onBlur={() => {
        if (current?.edited === true) commit(current.data);
      }}
      onSubmit={(event) => commit(event.formData)}
    />
    </div>
  );
}
