/**
 * A text to show, as a translation key plus parameters, for code that
 * decides WHAT to say (services, utils) but should not decide the language.
 * Templates render it with the `plText` pipe; a parameter may itself be an
 * I18nText, which is translated first (for example a feature name inside a
 * sentence).
 */

export type I18nParam = string | number | I18nText;

export interface I18nText {
  key: string;
  params?: Readonly<Record<string, I18nParam>>;
}

export function i18nText(key: string, params?: Readonly<Record<string, I18nParam>>): I18nText {
  return params ? { key, params } : { key };
}

export function isI18nText(value: unknown): value is I18nText {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { key?: unknown }).key === 'string'
  );
}
