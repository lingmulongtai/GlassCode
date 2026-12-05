import { resolveTextScaleVariables } from "./appearancePreferences";
import {
  resolveFontFamilyVariables,
  type MobileFontId,
  type MobileMonoFontId,
} from "./fontFamilies";
import { BUILT_IN_THEME_IDS, type BuiltInThemeId } from "@t3tools/shared/themePalettes";
import {
  DEFAULT_MOBILE_THEME_ID,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeMode,
} from "./mobileTheme";

export type MobileUniwindThemeName =
  | MobileThemeAppearance
  | `${BuiltInThemeId}-${MobileThemeAppearance}`;

export interface MobileThemeRuntimeState {
  readonly baseFontSize: number;
  readonly fontId: MobileFontId;
  readonly monoFontId: MobileMonoFontId;
  readonly themeAppearance: MobileThemeAppearance;
  readonly themeMode: MobileThemeMode;
  readonly lightThemeId?: MobileThemeId;
  readonly darkThemeId?: MobileThemeId;
}

export type MobileThemeRuntimeOperation =
  | {
      readonly kind: "update-text-variables";
      readonly themeName: "light" | "dark" | MobileUniwindThemeName;
      readonly variables: Readonly<Record<string, string | number>>;
    }
  | {
      readonly kind: "set-appearance-mode";
      readonly appearance: MobileThemeAppearance;
      readonly themeMode: MobileThemeMode;
    };

const UNIWIND_THEME_NAMES: ReadonlyArray<"light" | "dark" | MobileUniwindThemeName> = [
  "light",
  "dark",
  ...BUILT_IN_THEME_IDS.flatMap((themeId) => [
    `${themeId}-light` as const,
    `${themeId}-dark` as const,
  ]),
];

export function getMobileUniwindThemeName(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): MobileUniwindThemeName {
  return themeId === DEFAULT_MOBILE_THEME_ID || themeId === "material-you"
    ? appearance
    : `${themeId}-${appearance}`;
}

export function getActiveMobileUniwindThemeNames(
  state: Pick<MobileThemeRuntimeState, "lightThemeId" | "darkThemeId">,
): ReadonlyArray<MobileUniwindThemeName> {
  const light = getMobileUniwindThemeName(state.lightThemeId ?? DEFAULT_MOBILE_THEME_ID, "light");
  const dark = getMobileUniwindThemeName(state.darkThemeId ?? DEFAULT_MOBILE_THEME_ID, "dark");
  return light === dark ? [light] : [light, dark];
}

export function getDeferredMobileUniwindThemeNames(
  activeThemeNames: ReadonlyArray<MobileUniwindThemeName>,
): ReadonlyArray<MobileUniwindThemeName> {
  const active = new Set<string>(activeThemeNames);
  return UNIWIND_THEME_NAMES.filter((themeName) => !active.has(themeName));
}

export function createMobileThemeTextVariables(
  state: Pick<MobileThemeRuntimeState, "baseFontSize" | "fontId" | "monoFontId">,
): Readonly<Record<string, string | number>> {
  return {
    ...resolveTextScaleVariables(state.baseFontSize),
    ...resolveFontFamilyVariables(state.fontId, state.monoFontId),
  };
}

export function createMobileThemeRuntimeOperations(
  previous: MobileThemeRuntimeState | null,
  next: MobileThemeRuntimeState,
): ReadonlyArray<MobileThemeRuntimeOperation> {
  const operations: MobileThemeRuntimeOperation[] = [];
  const activeThemeNames = getActiveMobileUniwindThemeNames(next);
  const textChanged =
    previous === null ||
    previous.baseFontSize !== next.baseFontSize ||
    previous.fontId !== next.fontId ||
    previous.monoFontId !== next.monoFontId;

  if (textChanged) {
    const variables = createMobileThemeTextVariables(next);
    for (const themeName of activeThemeNames) {
      operations.push({ kind: "update-text-variables", themeName, variables });
    }
  } else {
    const previousActive = new Set(getActiveMobileUniwindThemeNames(previous));
    const newlyActive = activeThemeNames.filter((themeName) => !previousActive.has(themeName));
    if (newlyActive.length > 0) {
      const variables = createMobileThemeTextVariables(next);
      for (const themeName of newlyActive) {
        operations.push({ kind: "update-text-variables", themeName, variables });
      }
    }
  }

  if (previous === null || previous.themeMode !== next.themeMode) {
    operations.push({
      kind: "set-appearance-mode",
      appearance: next.themeAppearance,
      themeMode: next.themeMode,
    });
  }

  return operations;
}
