import {
  createErrorHandler,
  toErrorSchema,
  unwrapErrorHandler,
  validationDataMerge,
  type CustomValidator,
  type ErrorTransformer,
  type RJSFSchema,
  type RJSFValidationError,
  type UiSchema,
  type ValidationData,
  type ValidatorType,
} from '@rjsf/utils';
import type { z } from 'zod';

/**
 * An rjsf validator that wraps one Zod schema (card 1.30) [PROPOSED, ADR-0018, row "rjsf
 * validator"]. It calls `safeParse` of the Zod schema: no JSON Schema compiler, no `new
 * Function`, so it works with the strict CSP of the editor. `@rjsf/validator-ajv8` compiles each
 * schema with `new Function`, and the CSP (no `'unsafe-eval'`) blocks it.
 *
 * The JSON Schema that rjsf gets is only for the fields of the form: the Zod schema decides what is
 * valid. The same Zod schema validates again on the server, and that validation is the one that
 * counts (ADR-0011).
 *
 * `isValid` gets a schema of rjsf (for example one option of an `anyOf`), not a Zod schema. It can
 * only answer for the root schema of the form; for any other schema it gives `false`, and rjsf
 * then chooses an option by its own score. The schemas of the widgets and capabilities of today
 * have no `anyOf`, `oneOf` or `if`.
 */

/** The errors of rjsf for the issues of a failed `safeParse`. `property` is the path with a leading dot, as rjsf expects. */
export const errorsOf = (issues: readonly z.core.$ZodIssue[]): RJSFValidationError[] =>
  issues.map((issue) => {
    const property = issue.path.length === 0 ? '' : `.${issue.path.map(String).join('.')}`;
    return { name: issue.code, property, message: issue.message, stack: property === '' ? issue.message : `${property} ${issue.message}`, params: {} };
  });

export function createZodValidator<T = unknown>(schema: z.ZodType, rootSchema: RJSFSchema): ValidatorType<T> {
  const validate = (formData: unknown): RJSFValidationError[] => {
    const result = schema.safeParse(formData ?? {});
    return result.success ? [] : errorsOf(result.error.issues);
  };
  return {
    validateFormData(formData: T | undefined, _schema: RJSFSchema, customValidate?: CustomValidator<T>, transformErrors?: ErrorTransformer<T>, uiSchema?: UiSchema<T>): ValidationData<T> {
      let errors = validate(formData);
      if (transformErrors !== undefined) errors = transformErrors(errors, uiSchema);
      const data: ValidationData<T> = { errors, errorSchema: toErrorSchema<T>(errors) };
      if (customValidate === undefined) return data;
      const custom = customValidate(formData, createErrorHandler<T>(formData as T), uiSchema, data.errorSchema);
      return validationDataMerge(data, unwrapErrorHandler(custom));
    },
    isValid(candidate: RJSFSchema, formData: T | undefined): boolean {
      return candidate === rootSchema && validate(formData).length === 0;
    },
    rawValidation<Result = unknown>(_schema: RJSFSchema, formData?: T): { errors?: Result[]; validationError?: Error } {
      const result = schema.safeParse(formData ?? {});
      return result.success ? {} : { errors: result.error.issues as unknown as Result[] };
    },
  };
}
