import { createContext, startTransition, use, useMemo, type ReactNode } from "react";
import { AppState, Appearance, Platform } from "react-native";

import { manufacturer } from "expo-device";
import {
  resolveAndroidNavigationStyle,
  type AndroidNavigationStyle,
} from "../../../lib/androidNavigationStyle";
import { runAfterInteractions, type ScheduledIdleTask } from "../../../lib/afterInteractions";

import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { ScopedTheme, ScopedVariables, Uniwind } from "uniwind";

import {
  resolveAppearance,
  resolveAppearancePreferences,
  type ResolvedAppearance,
} from "../../../lib/appearancePreferences";
import {
  MOBILE_FONT_FAMILIES,
  MOBILE_MONO_FONT_FAMILIES,
  resolveMobileFontId,
  resolveMobileMonoFontId,
  type MobileFontFamilies,
  type MobileFontId,
  type MobileMonoFontId,
} from "../../../lib/fontFamilies";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { Preferences, TabletNavigationSide } from "../../../persistence/mobile-preferences";
import {
  isSystemColorsAvailable,
  readSystemColorPalettes,
  type MaterialYouPalettes,
} from "../../../lib/materialYouPalette";
import { materialYouPaletteToMobileThemeVariables } from "../../../lib/materialYouTheme";
import {
  applyCustomThemeOverrides,
  sanitizeStoredCustomThemes,
  upsertCustomTheme,
  type StoredCustomTheme,
} from "../../../lib/customThemes";
import type { DiffVisualStyle } from "../../review/diffPreferences";
import { normalizeCustomAccentHex } from "../../../lib/liquidGlassTheme";
import {
  DEFAULT_EFFORT_COLOR_STOPS,
  isDefaultEffortColorStops,
  normalizeEffortColorStops,
  type EffortColorStops,
} from "../../threads/effortEnergy";
import {
  normalizeComposerSeasonPreference,
  resolveComposerEffectStyle,
  type ComposerEffectStyle,
  type ComposerSeasonPreference,
} from "../../threads/composerSeasons";
import { getMobileThemeRuntimeVariables } from "../../../lib/mobileThemeVariables";
import type { MobileThemeVariables } from "../../../lib/mobileTheme";
import {
  createMobileThemePairPatch,
  normalizeMobileThemeMode,
  resolveMobileThemeIds,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
} from "../../../lib/mobileTheme";
import {
  createMobileThemeRuntimeOperations,
  createMobileThemeTextVariables,
  getActiveMobileUniwindThemeNames,
  getDeferredMobileUniwindThemeNames,
  getMobileUniwindThemeName,
  type MobileThemeRuntimeState,
  type MobileUniwindThemeName,
} from "../../../lib/mobileThemeRuntime";

interface AppearancePreferencesContextValue {
  readonly appearance: ResolvedAppearance;
  readonly themeId: MobileThemeId;
  readonly themeIds: MobileThemeIds;
  readonly themeMode: MobileThemeMode;
  readonly accentColor: string | null;
  readonly setAccentColor: (value: string | null) => void;
  readonly customThemes: ReadonlyArray<StoredCustomTheme>;
  readonly activeCustomThemeId: string | null;
  readonly selectCustomTheme: (id: string | null) => void;
  readonly saveCustomTheme: (theme: StoredCustomTheme) => void;
  readonly removeCustomTheme: (id: string) => void;
  readonly diffStyle: DiffVisualStyle;
  readonly setDiffStyle: (value: DiffVisualStyle) => void;
  readonly diffIgnoreWhitespace: boolean;
  readonly setDiffIgnoreWhitespace: (value: boolean) => void;
  readonly diffStartCollapsed: boolean;
  readonly setDiffStartCollapsed: (value: boolean) => void;
  readonly composerEffortColorsEnabled: boolean;
  readonly setComposerEffortColorsEnabled: (value: boolean) => void;
  readonly composerEffectStyle: ComposerEffectStyle;
  readonly setComposerEffectStyle: (value: ComposerEffectStyle) => void;
  readonly composerSeason: ComposerSeasonPreference;
  readonly setComposerSeason: (value: ComposerSeasonPreference) => void;
  readonly effortColors: EffortColorStops;
  readonly customEffortColors: EffortColorStops | null;
  readonly setEffortColors: (value: EffortColorStops | null) => void;
  readonly asciiAnimalsEnabled?: boolean;
  readonly androidNavigationStyle: AndroidNavigationStyle;
  readonly setAndroidNavigationStyle: (value: AndroidNavigationStyle) => void;
  readonly tabletNavigationSide: TabletNavigationSide;
  readonly setTabletNavigationSide: (value: TabletNavigationSide) => void;
  readonly themeAppearance: MobileThemeAppearance;
  readonly systemColorsAvailable: boolean;
  readonly systemColorsActive: boolean;
  readonly themeVariables: MobileThemeVariables;
  readonly themeVariablesByAppearance: Readonly<
    Record<MobileThemeAppearance, MobileThemeVariables>
  >;
  readonly systemColorPalettes: ReturnType<typeof readSystemColorPalettes>;
  readonly isReady: boolean;
  readonly setThemeIdForBothAppearances: (value: MobileThemeId) => void;
  readonly setBaseFontSize: (value: number) => void;
  readonly fontId: MobileFontId;
  readonly fontFamilies: MobileFontFamilies;
  readonly setFontId: (value: MobileFontId) => void;
  readonly monoFontId: MobileMonoFontId;
  readonly monoFontFamily: string;
  readonly setMonoFontId: (value: MobileMonoFontId) => void;
  readonly setTerminalFontSize: (value: number | null) => void;
  readonly setCodeFontSize: (value: number | null) => void;
  readonly setCodeWordBreak: (value: boolean) => void;
  readonly mathRenderingEnabled: boolean;
  readonly setMathRenderingEnabled: (value: boolean) => void;
}

const AppearancePreferencesContext = createContext<AppearancePreferencesContextValue | null>(null);

function storedPreferencesOf<E>(result: AsyncResult.AsyncResult<Preferences, E>) {
  return AsyncResult.isSuccess(result) ? result.value : null;
}

/**
 * Material You palettes follow the system wallpaper, which can change while the
 * app is in the background.
 */
const systemColorPalettesAtom = Atom.make((get): MaterialYouPalettes | null => {
  const initial = readSystemColorPalettes();
  if (!isSystemColorsAvailable) return initial;
  let current = initial;
  const refresh = () => {
    const next = readSystemColorPalettes();
    if (JSON.stringify(current) === JSON.stringify(next)) return;
    current = next;
    get.setSelf(next);
  };
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") refresh();
  });
  const focusSubscription = AppState.addEventListener("focus", refresh);
  get.addFinalizer(() => {
    subscription.remove();
    focusSubscription.remove();
  });
  return initial;
}).pipe(Atom.withLabel("mobile:system-color-palettes"));

function resolveThemeVariablesByAppearance(
  themeIds: MobileThemeIds,
  palettes: MaterialYouPalettes | null,
  accentColor: string | null,
  customTheme: StoredCustomTheme | null,
): Readonly<Record<MobileThemeAppearance, MobileThemeVariables>> {
  const resolve = (appearance: MobileThemeAppearance) => {
    const base = getMobileThemeRuntimeVariables(
      themeIds[appearance],
      appearance,
      Platform.OS,
      customTheme?.accent ?? accentColor,
    );
    const withSystem =
      Platform.OS !== "android" && themeIds[appearance] === "material-you" && palettes
        ? materialYouPaletteToMobileThemeVariables(palettes[appearance], appearance, base)
        : base;
    return applyCustomThemeOverrides(withSystem, customTheme);
  };
  return { light: resolve("light"), dark: resolve("dark") };
}

/** GlassCode is dark-mode only regardless of OS appearance or legacy saved preferences. */
export function resolveThemeAppearance(_stored: Preferences | null): MobileThemeAppearance {
  return "dark";
}

function runtimeStateFor(stored: Preferences | null): MobileThemeRuntimeState {
  const themeIds = resolveMobileThemeIds(stored ?? {});
  return {
    baseFontSize: resolveAppearancePreferences(stored).baseFontSize,
    fontId: resolveMobileFontId(stored?.fontId),
    monoFontId: resolveMobileMonoFontId(stored?.monoFontId),
    themeMode: normalizeMobileThemeMode(stored?.themeMode),
    themeAppearance: resolveThemeAppearance(stored),
    lightThemeId: themeIds.light,
    darkThemeId: themeIds.dark,
  };
}

const themeRuntimeStateAtom = Atom.make((get): MobileThemeRuntimeState | null => {
  const result = get(mobilePreferencesAtom);
  if (AsyncResult.isInitial(result)) return null;
  return runtimeStateFor(storedPreferencesOf(result));
}).pipe(
  Atom.withEquality(
    (left: MobileThemeRuntimeState | null, right: MobileThemeRuntimeState | null) =>
      left === right ||
      (left !== null &&
        right !== null &&
        left.baseFontSize === right.baseFontSize &&
        left.fontId === right.fontId &&
        left.monoFontId === right.monoFontId &&
        left.themeMode === right.themeMode &&
        left.themeAppearance === right.themeAppearance &&
        left.lightThemeId === right.lightThemeId &&
        left.darkThemeId === right.darkThemeId),
  ),
);

// Native appearance and Uniwind text variables are process-global, so the
// last applied state is too. Setters apply ahead of the preference write so the
// first frame after a change already uses it; the atom subscription then sees
// no difference.
let appliedRuntimeState: MobileThemeRuntimeState | null = null;
const appliedTextKeyByTheme = new Map<MobileUniwindThemeName, string>();
let deferredThemeUpdateHandle: ScheduledIdleTask | null = null;

function textVariablesKey(state: MobileThemeRuntimeState): string {
  return `${state.baseFontSize}:${state.fontId}:${state.monoFontId}`;
}

function scheduleDeferredThemeVariableSync(state: MobileThemeRuntimeState) {
  deferredThemeUpdateHandle?.cancel();
  const key = textVariablesKey(state);
  const deferredThemes = getDeferredMobileUniwindThemeNames(
    getActiveMobileUniwindThemeNames(state),
  ).filter((themeName) => appliedTextKeyByTheme.get(themeName) !== key);
  if (deferredThemes.length === 0) {
    deferredThemeUpdateHandle = null;
    return;
  }
  deferredThemeUpdateHandle = runAfterInteractions(() => {
    deferredThemeUpdateHandle = null;
    if (appliedRuntimeState === null || textVariablesKey(appliedRuntimeState) !== key) return;
    const variables = createMobileThemeTextVariables(state);
    for (const themeName of deferredThemes) {
      if (appliedTextKeyByTheme.get(themeName) === key) continue;
      Uniwind.updateCSSVariables(themeName, variables);
      appliedTextKeyByTheme.set(themeName, key);
    }
  });
}

function applyThemeRuntime(next: MobileThemeRuntimeState | null) {
  if (next === null) return;
  const key = textVariablesKey(next);
  let syncedText = false;
  for (const operation of createMobileThemeRuntimeOperations(appliedRuntimeState, next)) {
    if (operation.kind === "update-text-variables") {
      if (appliedTextKeyByTheme.get(operation.themeName) !== key) {
        Uniwind.updateCSSVariables(operation.themeName, operation.variables);
        appliedTextKeyByTheme.set(operation.themeName, key);
      }
      syncedText = true;
      continue;
    }
    if (operation.kind === "set-appearance-mode") {
      Appearance.setColorScheme("dark");
    }
  }
  appliedRuntimeState = next;
  if (syncedText) {
    scheduleDeferredThemeVariableSync(next);
  }
}

function currentRuntimeState(): MobileThemeRuntimeState {
  return appliedRuntimeState ?? appAtomRegistry.get(themeRuntimeStateAtom) ?? runtimeStateFor(null);
}

/**
 * App-lifetime: applies theme preferences to the native runtime and holds the
 * system palette listeners. Holding them here instead of `keepAlive` lets the
 * fast-refresh disposer release the replaced module's AppState listeners.
 */
export function installAppearanceRuntime(): () => void {
  const unsubscribeRuntime = appAtomRegistry.subscribe(themeRuntimeStateAtom, applyThemeRuntime, {
    immediate: true,
  });
  const releasePalettes = appAtomRegistry.mount(systemColorPalettesAtom);
  return () => {
    deferredThemeUpdateHandle?.cancel();
    deferredThemeUpdateHandle = null;
    unsubscribeRuntime();
    releasePalettes();
  };
}

export function AppearancePreferencesProvider(props: { readonly children: ReactNode }) {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const storedPreferences = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value
    : null;
  const preferences = useMemo(
    () => resolveAppearancePreferences(storedPreferences),
    [storedPreferences],
  );
  const androidNavigationStyle = resolveAndroidNavigationStyle(
    storedPreferences?.androidNavigationStyle,
    manufacturer,
    process.env.EXPO_PUBLIC_T3_FLOATING_TABS === "1",
  );
  const tabletNavigationSide: TabletNavigationSide =
    storedPreferences?.tabletNavigationSide === "right" ? "right" : "left";
  const themeMode = normalizeMobileThemeMode(storedPreferences?.themeMode);
  const themeAppearance: MobileThemeAppearance = "dark";
  const resolvedThemeIds = resolveMobileThemeIds(storedPreferences ?? {});
  const themeIds = useMemo<MobileThemeIds>(
    () => ({ light: resolvedThemeIds.light, dark: resolvedThemeIds.dark }),
    [resolvedThemeIds.dark, resolvedThemeIds.light],
  );
  const themeId = themeIds[themeAppearance];
  const systemColorsActive =
    Platform.OS !== "android" && themeId === "material-you" && isSystemColorsAvailable;
  const systemColorPalettes = useAtomValue(systemColorPalettesAtom);
  const accentColor = normalizeCustomAccentHex(storedPreferences?.accentColor);
  const customThemes = useMemo(
    () => sanitizeStoredCustomThemes(storedPreferences?.customThemes),
    [storedPreferences?.customThemes],
  );
  const activeCustomThemeId =
    typeof storedPreferences?.activeCustomThemeId === "string" &&
    customThemes.some((item) => item.id === storedPreferences.activeCustomThemeId)
      ? storedPreferences.activeCustomThemeId
      : null;
  const activeCustomTheme =
    activeCustomThemeId === null
      ? null
      : (customThemes.find((item) => item.id === activeCustomThemeId) ?? null);
  const themeVariablesByAppearance = resolveThemeVariablesByAppearance(
    themeIds,
    systemColorPalettes,
    accentColor,
    activeCustomTheme,
  );
  const themeVariables = themeVariablesByAppearance[themeAppearance];
  const activeThemeName = getMobileUniwindThemeName(themeId, themeAppearance);
  const { baseFontSize, codeFontSize, codeWordBreak, terminalFontSize } = preferences;
  const appearance = useMemo(
    () => resolveAppearance({ baseFontSize, codeFontSize, codeWordBreak, terminalFontSize }),
    [baseFontSize, codeFontSize, codeWordBreak, terminalFontSize],
  );
  const isReady = AsyncResult.isSuccess(preferencesResult);
  const updatePreferences = (patch: Partial<Preferences>) => {
    startTransition(() => {
      void savePreferences(patch);
    });
  };

  const updateThemePreferences = (patch: Partial<Preferences>) => {
    void savePreferences(patch);
  };

  const setThemeIdForBothAppearances = (value: MobileThemeId) => {
    updateThemePreferences(createMobileThemePairPatch(value));
  };

  const setAndroidNavigationStyle = (value: AndroidNavigationStyle) =>
    updatePreferences({ androidNavigationStyle: value });

  const setTabletNavigationSide = (value: TabletNavigationSide) =>
    updatePreferences({ tabletNavigationSide: value });

  const setAccentColor = (value: string | null) => {
    updateThemePreferences({ accentColor: normalizeCustomAccentHex(value) });
  };

  const selectCustomTheme = (id: string | null) => {
    updateThemePreferences({ activeCustomThemeId: id });
  };

  const saveCustomTheme = (theme: StoredCustomTheme) => {
    const next = upsertCustomTheme(customThemes, theme);
    updateThemePreferences({ customThemes: next, activeCustomThemeId: theme.id });
  };

  const removeCustomTheme = (id: string) => {
    const next = customThemes.filter((item) => item.id !== id);
    updateThemePreferences({
      customThemes: next,
      ...(activeCustomThemeId === id ? { activeCustomThemeId: null } : {}),
    });
  };

  const diffStyle: DiffVisualStyle = storedPreferences?.diffStyle === "bars" ? "bars" : "tint";
  const setDiffStyle = (value: DiffVisualStyle) => updatePreferences({ diffStyle: value });
  const diffIgnoreWhitespace = storedPreferences?.diffIgnoreWhitespace === true;
  const setDiffIgnoreWhitespace = (value: boolean) =>
    updatePreferences({ diffIgnoreWhitespace: value });
  const diffStartCollapsed = storedPreferences?.diffStartCollapsed === true;
  const setDiffStartCollapsed = (value: boolean) =>
    updatePreferences({ diffStartCollapsed: value });

  const setBaseFontSize = (value: number) => {
    applyThemeRuntime({ ...currentRuntimeState(), baseFontSize: value });
    updatePreferences({ baseFontSize: value });
  };

  const fontId = resolveMobileFontId(storedPreferences?.fontId);
  const setFontId = (value: MobileFontId) => {
    applyThemeRuntime({ ...currentRuntimeState(), fontId: value });
    updatePreferences({ fontId: value });
  };

  const monoFontId = resolveMobileMonoFontId(storedPreferences?.monoFontId);
  const setMonoFontId = (value: MobileMonoFontId) => {
    applyThemeRuntime({ ...currentRuntimeState(), monoFontId: value });
    updatePreferences({ monoFontId: value });
  };

  const setTerminalFontSize = (value: number | null) => {
    updatePreferences({ terminalFontSize: value });
  };

  const setCodeFontSize = (value: number | null) => {
    updatePreferences({ codeFontSize: value });
  };

  const setCodeWordBreak = (value: boolean) => {
    updatePreferences({ codeWordBreak: value });
  };

  const mathRenderingEnabled = storedPreferences?.mathRenderingEnabled !== false;
  const setMathRenderingEnabled = (value: boolean) =>
    updatePreferences({ mathRenderingEnabled: value });
  const composerEffectStyle = resolveComposerEffectStyle(
    storedPreferences?.composerEffectStyle,
    storedPreferences?.composerEffortColorsEnabled,
  );
  const composerEffortColorsEnabled = composerEffectStyle === "energy";
  const setComposerEffortColorsEnabled = (value: boolean) =>
    updatePreferences({
      composerEffortColorsEnabled: value,
      composerEffectStyle: value ? "energy" : "none",
    });
  const setComposerEffectStyle = (value: ComposerEffectStyle) =>
    updatePreferences({
      composerEffectStyle: value,
      composerEffortColorsEnabled: value === "energy",
    });
  const composerSeason: ComposerSeasonPreference =
    normalizeComposerSeasonPreference(storedPreferences?.composerSeason) ?? "auto";
  const setComposerSeason = (value: ComposerSeasonPreference) =>
    updatePreferences({ composerSeason: value });
  const storedEffortColors = normalizeEffortColorStops(storedPreferences?.effortColors);
  const storedStop0 = storedEffortColors?.[0];
  const storedStop1 = storedEffortColors?.[1];
  const storedStop2 = storedEffortColors?.[2];
  const storedStop3 = storedEffortColors?.[3];
  const customEffortColors = useMemo<EffortColorStops | null>(() => {
    if (!storedStop0 || !storedStop1 || !storedStop2 || !storedStop3) return null;
    const candidate: EffortColorStops = [storedStop0, storedStop1, storedStop2, storedStop3];
    return isDefaultEffortColorStops(candidate) ? null : candidate;
  }, [storedStop0, storedStop1, storedStop2, storedStop3]);
  const effortColors = customEffortColors ?? DEFAULT_EFFORT_COLOR_STOPS;
  const setEffortColors = (value: EffortColorStops | null) => {
    const normalized = value === null ? null : normalizeEffortColorStops(value);
    updatePreferences({
      effortColors:
        normalized === null || isDefaultEffortColorStops(normalized) ? undefined : normalized,
    });
  };
  const asciiAnimalsEnabled = storedPreferences?.asciiAnimals?.enabled === true;

  const value = useMemo(
    (): AppearancePreferencesContextValue => ({
      appearance,
      themeId,
      themeIds,
      themeMode,
      accentColor,
      setAccentColor,
      customThemes,
      activeCustomThemeId,
      selectCustomTheme,
      saveCustomTheme,
      removeCustomTheme,
      diffStyle,
      setDiffStyle,
      diffIgnoreWhitespace,
      setDiffIgnoreWhitespace,
      diffStartCollapsed,
      setDiffStartCollapsed,
      composerEffortColorsEnabled,
      setComposerEffortColorsEnabled,
      composerEffectStyle,
      setComposerEffectStyle,
      composerSeason,
      setComposerSeason,
      effortColors,
      customEffortColors,
      setEffortColors,
      asciiAnimalsEnabled,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      tabletNavigationSide,
      setTabletNavigationSide,
      themeAppearance,
      systemColorsAvailable: isSystemColorsAvailable,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      systemColorPalettes,
      isReady,
      setThemeIdForBothAppearances,
      setBaseFontSize,
      fontId,
      fontFamilies: MOBILE_FONT_FAMILIES[fontId],
      setFontId,
      monoFontId,
      monoFontFamily: MOBILE_MONO_FONT_FAMILIES[monoFontId],
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      mathRenderingEnabled,
      setMathRenderingEnabled,
    }),
    [
      appearance,
      themeId,
      themeIds,
      themeMode,
      accentColor,
      setAccentColor,
      customThemes,
      activeCustomThemeId,
      selectCustomTheme,
      saveCustomTheme,
      removeCustomTheme,
      diffStyle,
      setDiffStyle,
      diffIgnoreWhitespace,
      setDiffIgnoreWhitespace,
      diffStartCollapsed,
      setDiffStartCollapsed,
      composerEffortColorsEnabled,
      setComposerEffortColorsEnabled,
      composerEffectStyle,
      setComposerEffectStyle,
      composerSeason,
      setComposerSeason,
      effortColors,
      customEffortColors,
      setEffortColors,
      asciiAnimalsEnabled,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      tabletNavigationSide,
      setTabletNavigationSide,
      themeAppearance,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      systemColorPalettes,
      isReady,
      setThemeIdForBothAppearances,
      setBaseFontSize,
      fontId,
      setFontId,
      monoFontId,
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      mathRenderingEnabled,
      setMathRenderingEnabled,
    ],
  );

  return (
    <AppearancePreferencesContext.Provider value={value}>
      <ScopedTheme theme={activeThemeName}>
        <ScopedVariables variables={themeVariables}>{props.children}</ScopedVariables>
      </ScopedTheme>
    </AppearancePreferencesContext.Provider>
  );
}

export function useOptionalAppearancePreferences(): AppearancePreferencesContextValue | null {
  return use(AppearancePreferencesContext);
}

export function useAppearancePreferences(): AppearancePreferencesContextValue {
  const context = use(AppearancePreferencesContext);
  if (!context) {
    throw new Error("useAppearancePreferences must be used within AppearancePreferencesProvider");
  }
  return context;
}

export function useAndroidFloatingTabs() {
  const { androidNavigationStyle } = useAppearancePreferences();
  return Platform.OS === "android" && androidNavigationStyle === "one-ui";
}

export function useTabletNavigationSide(): TabletNavigationSide {
  return use(AppearancePreferencesContext)?.tabletNavigationSide ?? "left";
}
