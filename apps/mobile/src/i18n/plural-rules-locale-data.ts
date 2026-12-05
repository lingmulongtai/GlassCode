// Lazy-require non-English PluralRules locale data so cold boot does not evaluate all 10 unused
// locale tables; callers invoke ensurePluralRulesLocaleData before activating a locale.
const PLURAL_RULES_LOCALE_LOADERS: Readonly<Record<string, () => void>> = {
  de: () => {
    require("@formatjs/intl-pluralrules/locale-data/de");
  },
  es: () => {
    require("@formatjs/intl-pluralrules/locale-data/es");
  },
  fr: () => {
    require("@formatjs/intl-pluralrules/locale-data/fr");
  },
  ja: () => {
    require("@formatjs/intl-pluralrules/locale-data/ja");
  },
  ko: () => {
    require("@formatjs/intl-pluralrules/locale-data/ko");
  },
  pl: () => {
    require("@formatjs/intl-pluralrules/locale-data/pl");
  },
  pt: () => {
    require("@formatjs/intl-pluralrules/locale-data/pt");
  },
  ru: () => {
    require("@formatjs/intl-pluralrules/locale-data/ru");
  },
  sv: () => {
    require("@formatjs/intl-pluralrules/locale-data/sv");
  },
  zh: () => {
    require("@formatjs/intl-pluralrules/locale-data/zh");
  },
};

const loadedPluralLocales = new Set<string>(["en"]);

/** Loads the `Intl.PluralRules` CLDR data for `locale`'s base language once on demand. */
export function ensurePluralRulesLocaleData(locale: string): void {
  const language = locale.trim().toLowerCase().split(/[-_]/)[0];
  if (!language || loadedPluralLocales.has(language)) return;
  const load = PLURAL_RULES_LOCALE_LOADERS[language];
  if (!load) return;
  load();
  loadedPluralLocales.add(language);
}
