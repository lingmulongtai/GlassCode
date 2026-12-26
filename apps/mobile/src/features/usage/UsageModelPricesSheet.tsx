import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageModelPriceOverride } from "@t3tools/contracts/settings";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { formatTokens } from "@t3tools/shared/usageFormat";
import type { ModelTotals } from "@t3tools/shared/usageMerge";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";
import { useContext, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { KeyboardSheetBody } from "../../components/ui/KeyboardSheetBody";
import { RowPressable } from "../../components/ui/RowPressable";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import type { EnvironmentUsageStatus } from "../../state/usage";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  collectCustomModels,
  describeModelPricing,
  formatPriceSummary,
  FREE_USAGE_PRICE,
  isUsageModelUnpriced,
  isUsagePriceEdit,
  knownBaseModelRate,
  parseUsagePriceForm,
  planUsagePriceChanges,
  suggestionToEdit,
  suggestUsageModelFix,
  USAGE_PRICE_FIELDS,
  usagePriceForm,
  writeUsagePrices,
  type ModelPricingStatus,
  type UsageModelEdit,
  type UsageModelSuggestion,
  type UsagePriceForm,
  type UsagePriceTarget,
  type UsagePriceUnavailableReason,
  type UsagePriceWriteResult,
} from "./usagePriceOverrides";

const MSG_OFFLINE = msg("Offline");
const MSG_PRICES_NOT_LOADED = msg("Prices not loaded");
const MSG_CHECKING_PERMISSIONS = msg("Checking permissions…");
const MSG_READ_ONLY_ACCESS = msg("Read-only access");

type RawUsagePriceTarget = Omit<UsagePriceTarget, "unavailable" | "unavailableReason"> & {
  readonly unavailable: string | Msg | null;
  readonly unavailableReason: UsagePriceUnavailableReason | null;
};

function samePriceRecords(
  left: Readonly<Record<string, UsageModelPriceOverride>> | null,
  right: Readonly<Record<string, UsageModelPriceOverride>> | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key)) return false;
    const a = left[key]!;
    const b = right[key]!;
    if (
      a.inputCostPerMillionTokens !== b.inputCostPerMillionTokens ||
      a.outputCostPerMillionTokens !== b.outputCostPerMillionTokens ||
      a.cacheReadCostPerMillionTokens !== b.cacheReadCostPerMillionTokens ||
      a.cacheWriteCostPerMillionTokens !== b.cacheWriteCostPerMillionTokens
    ) {
      return false;
    }
  }
  return true;
}

function sameAliasRecords(
  left: Readonly<Record<string, string>> | null,
  right: Readonly<Record<string, string>> | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || left[key] !== right[key]) return false;
  }
  return true;
}

function sameRawUsagePriceTargets(
  left: readonly RawUsagePriceTarget[],
  right: readonly RawUsagePriceTarget[],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.environmentId !== b.environmentId ||
      a.label !== b.label ||
      a.unavailable !== b.unavailable ||
      a.unavailableReason !== b.unavailableReason ||
      !samePriceRecords(a.prices, b.prices) ||
      !sameAliasRecords(a.aliases, b.aliases)
    ) {
      return false;
    }
  }
  return true;
}

const usagePriceTargetsAtom = Atom.make((get): readonly RawUsagePriceTarget[] =>
  [...get(environmentPresentations.presentationsAtom)].map(([environmentId, environment]) => {
    const settings = get(serverEnvironment.settingsValueAtom(environmentId));
    const config = get(serverEnvironment.configValueAtom(environmentId));
    const session = get(environmentSession.sessionStateAtom(environmentId));
    const sessionData = AsyncResult.getOrElse(session, () => null);
    const access =
      session._tag === "Failure"
        ? "denied"
        : sessionData === null
          ? session.waiting
            ? "pending"
            : "denied"
          : sessionGrantsScope(sessionData, AuthSettingsWriteScope)
            ? "granted"
            : "denied";
    const supportsAliases =
      (config ?? environment.serverConfig)?.environment.capabilities.usageModelAliases === true;
    const availability: {
      readonly unavailable: string | Msg | null;
      readonly unavailableReason: UsagePriceUnavailableReason | null;
    } =
      environment.connection.phase !== "connected"
        ? { unavailable: MSG_OFFLINE, unavailableReason: "offline" }
        : settings === null
          ? { unavailable: MSG_PRICES_NOT_LOADED, unavailableReason: "loading" }
          : access === "pending"
            ? { unavailable: MSG_CHECKING_PERMISSIONS, unavailableReason: "loading" }
            : access === "denied"
              ? { unavailable: MSG_READ_ONLY_ACCESS, unavailableReason: "read-only" }
              : { unavailable: null, unavailableReason: null };
    return {
      environmentId,
      label: environment.entry.target.label,
      prices: settings?.usagePriceOverrides ?? null,
      aliases: supportsAliases ? (settings?.usageModelAliases ?? null) : null,
      ...availability,
    };
  }),
).pipe(Atom.withEquality(sameRawUsagePriceTargets), Atom.withLabel("mobile-usage:price-targets"));

export function useUsagePriceTargets(): readonly UsagePriceTarget[] {
  const m = useMessages();
  const rawTargets = useAtomValue(usagePriceTargetsAtom);
  return rawTargets.map((target) => ({
    ...target,
    unavailable: target.unavailable === null ? null : m(target.unavailable),
  }));
}

export interface UsageModelPricesSheetProps {
  readonly usage: readonly EnvironmentUsageStatus[];
  readonly models: readonly ModelTotals[];
  readonly initialSelectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly initialModel?: {
    readonly model: string;
    readonly provider?: UsageProviderKind;
  } | null;
  readonly onClose: () => void;
}

type EditorMode = "alias" | "price";

interface EditorState {
  readonly fromOverview: boolean;
  readonly isNew: boolean;
  readonly dirty: boolean;
  readonly model: string;
  readonly provider: UsageProviderKind | undefined;
  readonly mode: EditorMode;
  readonly aliasInput: string;
  readonly aliasQueryDirty: boolean;
  readonly priceForm: UsagePriceForm;
}

interface SaveDestination {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

type SaveDestinationResult =
  | UsagePriceWriteResult
  | { readonly status: "saving" }
  | { readonly status: "partial"; readonly error: string };

interface SaveAttempt {
  readonly edits: readonly UsageModelEdit[];
  readonly destinations: readonly SaveDestination[];
  readonly results: ReadonlyMap<EnvironmentId, SaveDestinationResult>;
}

interface AggregatedModel {
  readonly model: string;
  readonly provider: UsageProviderKind;
  readonly totalTokens: number;
  readonly records: number;
  readonly unpricedRecords: number;
  readonly isUnpriced: boolean;
}

interface SuggestedModelItem {
  readonly model: AggregatedModel;
  readonly suggestion: UsageModelSuggestion;
}

const MAX_QUICK_PICK_MODELS = 12;

function providerIconKey(provider: UsageProviderKind): string {
  return provider === "claude" ? "claudeAgent" : provider;
}

function triggerSelectionHaptic(): void {
  void Haptics.selectionAsync().catch(() => undefined);
}

function triggerSuccessHaptic(): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
}

function aggregateModels(models: readonly ModelTotals[]): readonly AggregatedModel[] {
  const byModel = new Map<
    string,
    {
      model: string;
      provider: UsageProviderKind;
      topProviderTokens: number;
      totalTokens: number;
      records: number;
      unpricedRecords: number;
      hasCostUnknown: boolean;
    }
  >();

  for (const entry of models) {
    const existing = byModel.get(entry.model);
    const costUnknown = isUsageModelUnpriced(entry);
    if (existing === undefined) {
      byModel.set(entry.model, {
        model: entry.model,
        provider: entry.provider,
        topProviderTokens: entry.totalTokens,
        totalTokens: entry.totalTokens,
        records: entry.records,
        unpricedRecords: entry.unpricedRecords,
        hasCostUnknown: costUnknown,
      });
    } else {
      existing.totalTokens += entry.totalTokens;
      existing.records += entry.records;
      existing.unpricedRecords += entry.unpricedRecords;
      existing.hasCostUnknown ||= costUnknown;
      if (entry.totalTokens > existing.topProviderTokens) {
        existing.provider = entry.provider;
        existing.topProviderTokens = entry.totalTokens;
      }
    }
  }

  return [...byModel.values()].map((entry) => ({
    model: entry.model,
    provider: entry.provider,
    totalTokens: entry.totalTokens,
    records: entry.records,
    unpricedRecords: entry.unpricedRecords,
    isUnpriced: entry.hasCostUnknown,
  }));
}

function collectKnownPricedModels(
  models: readonly ModelTotals[],
  usage: readonly EnvironmentUsageStatus[],
): ReadonlySet<string> {
  const priced = new Set<string>();
  for (const entry of models) {
    if (entry.records > 0 && !isUsageModelUnpriced(entry)) {
      const trimmed = entry.model.trim();
      if (trimmed.length > 0) priced.add(trimmed);
    }
  }
  for (const env of usage) {
    for (const bucket of env.summary?.buckets ?? []) {
      if (bucket.records > 0 && bucket.unpricedRecords < bucket.records) {
        const trimmed = bucket.model.trim();
        if (trimmed.length > 0) priced.add(trimmed);
      }
    }
  }
  return priced;
}

function isCustomizedOnTargets(targets: readonly UsagePriceTarget[], model: string): boolean {
  if (targets.length === 0) return false;
  return targets.every(
    (target) =>
      (target.prices !== null && Object.hasOwn(target.prices, model)) ||
      (target.aliases !== null && Object.hasOwn(target.aliases, model)),
  );
}

function createCleanEditorState(input: {
  readonly model: string;
  readonly provider?: UsageProviderKind | undefined;
  readonly isNew: boolean;
  readonly fromOverview: boolean;
}): EditorState {
  const model = input.isNew ? "" : input.model;
  return {
    fromOverview: input.fromOverview,
    isNew: input.isNew,
    dirty: false,
    model,
    provider: input.provider,
    mode: "price",
    aliasInput: "",
    aliasQueryDirty: false,
    priceForm: usagePriceForm(model),
  };
}

function deriveCleanEditorDraft(input: {
  readonly isNew: boolean;
  readonly model: string;
  readonly currentStatus: ModelPricingStatus;
  readonly suggestion: UsageModelSuggestion | null;
  readonly anySelectedSupportsAliases: boolean;
}): {
  readonly mode: EditorMode;
  readonly aliasInput: string;
  readonly priceForm: UsagePriceForm;
} {
  if (input.isNew) {
    return {
      mode: "price",
      aliasInput: "",
      priceForm: usagePriceForm(input.model),
    };
  }
  if (input.currentStatus.kind === "alias" && input.anySelectedSupportsAliases) {
    return {
      mode: "alias",
      aliasInput: input.currentStatus.alias,
      priceForm: usagePriceForm(input.model),
    };
  }
  if (input.currentStatus.kind === "price") {
    return {
      mode: "price",
      aliasInput: "",
      priceForm: usagePriceForm(input.model, input.currentStatus.price),
    };
  }
  if (
    input.suggestion?.kind === "alias" &&
    input.suggestion.alias !== undefined &&
    input.anySelectedSupportsAliases
  ) {
    return {
      mode: "alias",
      aliasInput: input.suggestion.alias,
      priceForm: usagePriceForm(input.model, input.suggestion.fallbackPrice),
    };
  }
  if (input.suggestion?.kind === "price" && input.suggestion.price !== undefined) {
    return {
      mode: "price",
      aliasInput: "",
      priceForm: usagePriceForm(input.model, input.suggestion.price),
    };
  }
  return {
    mode: "price",
    aliasInput: "",
    priceForm: usagePriceForm(input.model),
  };
}

function formatPlanErrors(errors: ReadonlyMap<string, string>): string {
  return [...errors.entries()]
    .map(([model, error]) => (model.length > 0 ? `${model}: ${error}` : error))
    .join("; ");
}

// Keep try/finally outside the component so React Compiler compiles UsageModelPricesSheet cleanly.
async function runWithCleanup(work: () => Promise<void>, cleanup: () => void): Promise<void> {
  try {
    await work();
  } finally {
    cleanup();
  }
}

function formatPricingStatusSummary(
  status: ModelPricingStatus,
  locale: string,
  m: MessageResolver,
): string {
  switch (status.kind) {
    case "alias":
      return `→ ${status.alias}`;
    case "price":
      return formatPriceSummary(status.price, locale, m);
    case "mixed":
      return m(msg({ context: "model pricing status across environments" })`Mixed`);
    case "automatic":
      return m(msg({ context: "model pricing status" })`Automatic`);
  }
}

function formatSuggestionSummary(
  suggestion: UsageModelSuggestion,
  locale: string,
  m: MessageResolver,
): string {
  if (suggestion.kind === "alias" && suggestion.alias !== undefined) {
    return `→ ${suggestion.alias}`;
  }
  if (suggestion.price !== undefined) {
    return formatPriceSummary(suggestion.price, locale, m);
  }
  return "";
}

function SectionLabel(props: { readonly title: string; readonly trailing?: React.ReactNode }) {
  return (
    <View className="flex-row items-center justify-between gap-2 px-1">
      <Text className="text-xs font-t3-semibold uppercase tracking-wide text-foreground-muted">
        {props.title}
      </Text>
      {props.trailing}
    </View>
  );
}

function EnvironmentTargetSelector(props: {
  readonly targets: readonly UsagePriceTarget[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly disabled: boolean;
  readonly onSelectAll: () => void;
  readonly onToggleTarget: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const { targets, selectedEnvironmentIds, disabled } = props;

  if (targets.length === 0) {
    return (
      <View className="rounded-2xl border border-border-subtle bg-subtle px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          {gt`Connect an environment to set model prices.`}
        </Text>
      </View>
    );
  }

  const allSelected = selectedEnvironmentIds === null;
  const hasSelectedTarget =
    allSelected || targets.some((target) => selectedEnvironmentIds.has(target.environmentId));

  if (targets.length === 1 && targets[0]!.unavailable === null && hasSelectedTarget) {
    return (
      <Text className="px-1 text-xs text-foreground-muted">
        {gt`Applies to ${{ label: targets[0]!.label }}`}
      </Text>
    );
  }

  return (
    <View className="gap-2">
      <SectionLabel title={gt`Apply to`} />
      <View className="flex-row flex-wrap gap-2">
        {targets.length > 1 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`All environments`}
            accessibilityState={{ selected: allSelected, disabled }}
            disabled={disabled}
            onPress={props.onSelectAll}
            className={cn(
              "min-h-9 flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-70",
              allSelected
                ? "border-primary bg-primary/15"
                : "border-border-subtle bg-card android:bg-subtle ios:bg-subtle",
              disabled && "opacity-50",
            )}
          >
            {allSelected ? (
              <SymbolView name="checkmark" size={12} tintColorClassName="accent-primary-text" />
            ) : null}
            <Text
              textRole="caption"
              className={cn(
                allSelected ? "font-t3-semibold text-primary-text" : "text-foreground-muted",
              )}
            >
              {gt`All environments`}
            </Text>
          </Pressable>
        ) : null}
        {targets.map((target) => {
          const isSelected = allSelected || selectedEnvironmentIds.has(target.environmentId);
          const isUnavailable = target.unavailable !== null;
          return (
            <Pressable
              key={target.environmentId}
              accessibilityRole="button"
              accessibilityLabel={
                isUnavailable ? `${target.label}, ${target.unavailable}` : target.label
              }
              accessibilityState={{ selected: isSelected, disabled }}
              disabled={disabled}
              onPress={() => props.onToggleTarget(target.environmentId)}
              className={cn(
                "min-h-9 flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-70",
                isSelected
                  ? isUnavailable
                    ? "border-border bg-subtle"
                    : "border-primary bg-primary/15"
                  : "border-border-subtle bg-card android:bg-subtle ios:bg-subtle",
                disabled && "opacity-50",
              )}
            >
              {isSelected && !isUnavailable ? (
                <SymbolView name="checkmark" size={12} tintColorClassName="accent-primary-text" />
              ) : null}
              <Text
                textRole="caption"
                numberOfLines={1}
                className={cn(
                  "max-w-[160px] shrink",
                  isSelected && !isUnavailable
                    ? "font-t3-semibold text-primary-text"
                    : "text-foreground-muted",
                )}
              >
                {target.label}
              </Text>
              {isUnavailable ? (
                <Text
                  textRole="micro"
                  numberOfLines={1}
                  className="max-w-[140px] shrink text-foreground-muted"
                >
                  {`· ${target.unavailable}`}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {!hasSelectedTarget ? (
        <Text className="px-1 text-xs text-foreground-muted">
          {gt`Select at least one environment to save changes.`}
        </Text>
      ) : null}
    </View>
  );
}

function SaveAttemptStatus(props: { readonly attempt: SaveAttempt }) {
  const gt = useGT();
  const issues = props.attempt.destinations.filter((destination) => {
    const status = props.attempt.results.get(destination.environmentId)?.status;
    return status === "failed" || status === "partial";
  });
  const firstIssueError =
    issues.length === 1
      ? (() => {
          const result = props.attempt.results.get(issues[0]!.environmentId);
          return result?.status === "failed" || result?.status === "partial" ? result.error : null;
        })()
      : null;

  return (
    <View className="gap-2.5">
      {issues.length > 0 ? (
        <ErrorBanner
          message={
            firstIssueError !== null
              ? gt`${{ label: issues[0]!.label }}: ${{ error: firstIssueError }}`
              : gt`Could not save changes to all environments.`
          }
        />
      ) : null}
      <View className="gap-1.5 rounded-2xl border border-border-subtle bg-subtle px-3.5 py-2.5">
        {props.attempt.destinations.map((destination) => {
          const result = props.attempt.results.get(destination.environmentId);
          return (
            <View
              key={destination.environmentId}
              className="flex-row items-center justify-between gap-3"
            >
              <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground-muted">
                {destination.label}
              </Text>
              <Text
                numberOfLines={3}
                className={cn(
                  "shrink text-right text-xs",
                  result?.status === "failed"
                    ? "font-t3-medium text-danger-foreground"
                    : result?.status === "partial"
                      ? "font-t3-medium text-warning-foreground"
                      : "text-foreground-muted",
                )}
              >
                {result?.status === "failed"
                  ? result.error
                  : result?.status === "partial"
                    ? `${gt`Saved`} · ${result.error}`
                    : result?.status === "saved"
                      ? gt`Saved`
                      : gt`Saving…`}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function UsageModelPricesSheet(props: UsageModelPricesSheetProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const registry = useContext(RegistryContext);
  const targets = useUsagePriceTargets();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const aggregatedModels = aggregateModels(props.models);
  const modelByName = new Map(aggregatedModels.map((entry) => [entry.model, entry]));
  const knownPricedModels = collectKnownPricedModels(props.models, props.usage);

  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(() => props.initialSelectedEnvironmentIds);

  const selectedTargets =
    selectedEnvironmentIds === null
      ? targets
      : targets.filter((target) => selectedEnvironmentIds.has(target.environmentId));
  const writableSelectedTargets = selectedTargets.filter((target) => target.unavailable === null);
  const hasLoadingSelectedTarget = selectedTargets.some(
    (target) => target.unavailableReason === "loading",
  );
  const anySelectedSupportsAliases =
    selectedTargets.length === 0
      ? targets.some((target) => target.aliases !== null)
      : selectedTargets.some((target) => target.aliases !== null);

  const [editor, setEditor] = useState<EditorState | null>(() => {
    if (props.initialModel == null) return null;
    return createCleanEditorState({
      model: props.initialModel.model,
      provider: props.initialModel.provider,
      isNew: false,
      fromOverview: false,
    });
  });

  // Track unchecked suggestions instead of checked ones so newly discovered suggestions default to selected.
  const [deselectedSuggestions, setDeselectedSuggestions] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [saveAttempt, setSaveAttempt] = useState<SaveAttempt | null>(null);

  const customizationCheckTargets =
    writableSelectedTargets.length > 0
      ? writableSelectedTargets
      : selectedTargets.filter((target) => target.prices !== null || target.aliases !== null);

  const unpricedModels = aggregatedModels
    .filter(
      (entry) => entry.isUnpriced && !isCustomizedOnTargets(customizationCheckTargets, entry.model),
    )
    .sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model));

  const suggestedModels: SuggestedModelItem[] = [];
  const otherUnpricedModels: AggregatedModel[] = [];
  for (const model of unpricedModels) {
    const suggestion = suggestUsageModelFix({
      model: model.model,
      provider: model.provider,
      knownPricedModels,
      supportsAliases: anySelectedSupportsAliases,
    });
    if (suggestion !== null) {
      suggestedModels.push({ model, suggestion });
    } else {
      otherUnpricedModels.push(model);
    }
  }

  const selectedSuggestions = suggestedModels.filter(
    (item) => !deselectedSuggestions.has(item.model.model),
  );

  const customModels = collectCustomModels(selectedTargets);

  const failedDestinations =
    saveAttempt?.destinations.filter(
      (destination) => saveAttempt.results.get(destination.environmentId)?.status === "failed",
    ) ?? [];

  const handleSelectAllEnvironments = () => {
    if (pending) return;
    triggerSelectionHaptic();
    setSelectedEnvironmentIds(null);
    setSaveAttempt(null);
  };

  const handleToggleEnvironment = (environmentId: EnvironmentId) => {
    if (pending) return;
    triggerSelectionHaptic();
    setSelectedEnvironmentIds((previous) => {
      const next = new Set(
        previous === null ? targets.map((target) => target.environmentId) : previous,
      );
      if (next.has(environmentId)) {
        next.delete(environmentId);
      } else {
        next.add(environmentId);
      }
      return next.size === targets.length &&
        targets.every((target) => next.has(target.environmentId))
        ? null
        : next;
    });
    setSaveAttempt(null);
  };

  const openEditorForModel = (input: {
    readonly model: string;
    readonly provider?: UsageProviderKind | undefined;
    readonly isNew: boolean;
    readonly fromOverview: boolean;
  }) => {
    if (pending) return;
    triggerSelectionHaptic();
    setSaveAttempt(null);
    setEditor(
      createCleanEditorState({
        model: input.model,
        provider: input.provider,
        isNew: input.isNew,
        fromOverview: input.fromOverview,
      }),
    );
  };

  const readLiveAccessError = (environmentId: EnvironmentId): string | null => {
    const sessionResult = registry.get(environmentSession.sessionStateAtom(environmentId));
    const sessionData = AsyncResult.getOrElse(sessionResult, () => null);
    if (sessionResult._tag === "Failure") return m(MSG_READ_ONLY_ACCESS);
    if (sessionData === null) {
      return sessionResult.waiting ? m(MSG_CHECKING_PERMISSIONS) : m(MSG_READ_ONLY_ACCESS);
    }
    return sessionGrantsScope(sessionData, AuthSettingsWriteScope) ? null : m(MSG_READ_ONLY_ACCESS);
  };

  const executeEdits = async (input: {
    readonly edits: readonly UsageModelEdit[];
    readonly retry: boolean;
    readonly onComplete: () => void;
  }) => {
    if (pendingRef.current) return;
    const destinations: readonly SaveDestination[] = input.retry
      ? failedDestinations
      : selectedTargets.map((target) => ({
          environmentId: target.environmentId,
          label: target.label,
        }));
    const edits = input.retry && saveAttempt ? saveAttempt.edits : input.edits;
    if (destinations.length === 0 || edits.length === 0) return;

    const resolvedTargets: readonly UsagePriceTarget[] = destinations.map(
      (destination) =>
        targets.find((target) => target.environmentId === destination.environmentId) ?? {
          environmentId: destination.environmentId,
          label: destination.label,
          prices: null,
          aliases: null,
          unavailable: gt`Environment removed`,
          unavailableReason: "offline",
        },
    );

    const plans = new Map(
      resolvedTargets.map((target) => [
        target.environmentId,
        planUsagePriceChanges(target, edits, m),
      ]),
    );

    const writeTargets: readonly UsagePriceTarget[] = resolvedTargets.map((target) => {
      if (target.unavailable !== null) return target;
      const plan = plans.get(target.environmentId);
      if (plan !== undefined && plan.changes.length === 0 && plan.errors.size > 0) {
        return {
          ...target,
          unavailable: formatPlanErrors(plan.errors),
        };
      }
      return target;
    });

    const hadOtherPartial =
      input.retry &&
      saveAttempt !== null &&
      saveAttempt.destinations.some(
        (destination) =>
          !resolvedTargets.some((target) => target.environmentId === destination.environmentId) &&
          saveAttempt.results.get(destination.environmentId)?.status === "partial",
      );

    pendingRef.current = true;
    setPending(true);
    let incomplete = false;
    await runWithCleanup(
      async () => {
        setSaveAttempt((previous) => ({
          edits,
          destinations: input.retry && previous ? previous.destinations : destinations,
          results: new Map([
            ...(input.retry && previous ? previous.results : []),
            ...resolvedTargets.map(
              (target) => [target.environmentId, { status: "saving" } as const] as const,
            ),
          ]),
        }));

        await writeUsagePrices({
          targets: writeTargets,
          changes: new Map(
            [...plans].map(([environmentId, plan]) => [environmentId, plan.changes]),
          ),
          resolve: m,
          write: async (writeInput) => {
            const accessError = readLiveAccessError(writeInput.environmentId);
            if (accessError !== null) {
              return { _tag: "Failure", reason: accessError };
            }
            return updateSettings(writeInput);
          },
          onResult: (environmentId, result) => {
            const plan = plans.get(environmentId);
            const finalResult: SaveDestinationResult =
              result.status === "saved" && plan !== undefined && plan.errors.size > 0
                ? { status: "partial", error: formatPlanErrors(plan.errors) }
                : result;
            if (finalResult.status !== "saved") incomplete = true;
            setSaveAttempt((previous) =>
              previous === null
                ? null
                : {
                    ...previous,
                    results: new Map(previous.results).set(environmentId, finalResult),
                  },
            );
          },
        });
      },
      () => {
        pendingRef.current = false;
        setPending(false);
      },
    );

    if (!incomplete && !hadOtherPartial) {
      triggerSuccessHaptic();
      setSaveAttempt(null);
      input.onComplete();
    }
  };

  const editorTrimmedModel = editor?.model.trim() ?? "";
  const matchedEditorModel =
    editorTrimmedModel.length > 0 ? modelByName.get(editorTrimmedModel) : undefined;
  const resolvedEditorProvider = editor?.provider ?? matchedEditorModel?.provider;
  const editorCurrentStatus: ModelPricingStatus =
    editor !== null && !editor.isNew
      ? describeModelPricing(selectedTargets, editorTrimmedModel)
      : { kind: "automatic" };

  const editorSuggestion =
    editor === null || editorTrimmedModel.length === 0
      ? null
      : suggestUsageModelFix({
          model: editorTrimmedModel,
          provider: resolvedEditorProvider,
          knownPricedModels,
          supportsAliases: anySelectedSupportsAliases,
        });

  const cleanEditorDraft =
    editor === null
      ? null
      : deriveCleanEditorDraft({
          isNew: editor.isNew,
          model: editor.model,
          currentStatus: editorCurrentStatus,
          suggestion: editorSuggestion,
          anySelectedSupportsAliases,
        });

  const activeEditorMode: EditorMode =
    editor === null ? "price" : editor.dirty ? editor.mode : (cleanEditorDraft?.mode ?? "price");
  const effectiveEditorMode: EditorMode =
    editor !== null && activeEditorMode === "alias" && anySelectedSupportsAliases
      ? "alias"
      : "price";
  const effectiveAliasInput =
    editor === null ? "" : editor.dirty ? editor.aliasInput : (cleanEditorDraft?.aliasInput ?? "");
  const effectivePriceForm =
    editor === null
      ? usagePriceForm("")
      : editor.dirty
        ? editor.priceForm
        : (cleanEditorDraft?.priceForm ?? usagePriceForm(editor.model));

  const updateEditorDraft = (updater: (draft: EditorState) => EditorState) => {
    setSaveAttempt(null);
    setEditor((current) => {
      if (current === null) return null;
      const base: EditorState = current.dirty
        ? current
        : {
            ...current,
            mode: effectiveEditorMode,
            aliasInput: effectiveAliasInput,
            priceForm: effectivePriceForm,
          };
      return updater({ ...base, dirty: true });
    });
  };

  const parsedEditorPrice =
    editor === null || effectiveEditorMode !== "price"
      ? null
      : parseUsagePriceForm({ ...effectivePriceForm, model: editorTrimmedModel });

  let editorPlannedEdit: UsageModelEdit | null = null;
  if (editor !== null && editorTrimmedModel.length > 0) {
    if (effectiveEditorMode === "alias") {
      const alias = effectiveAliasInput.trim();
      if (alias.length > 0) {
        const fallbackPrice =
          editorSuggestion?.kind === "alias" && editorSuggestion.alias === alias
            ? editorSuggestion.fallbackPrice
            : knownBaseModelRate(alias);
        editorPlannedEdit = {
          model: editorTrimmedModel,
          kind: "alias",
          alias,
          ...(fallbackPrice === undefined ? {} : { fallbackPrice }),
        };
      }
    } else if (parsedEditorPrice !== null) {
      editorPlannedEdit = {
        model: parsedEditorPrice.model,
        kind: "price",
        price: parsedEditorPrice.price,
      };
    }
  }

  let editorValidationError: string | null = null;
  if (editor !== null) {
    if (effectiveEditorMode === "alias") {
      const alias = effectiveAliasInput.trim();
      if (editorTrimmedModel.length > 0 && alias.length > 0 && alias === editorTrimmedModel) {
        editorValidationError = m(msg("Map to a different model."));
      } else if (editorPlannedEdit !== null) {
        for (const target of writableSelectedTargets) {
          const plan = planUsagePriceChanges(target, [editorPlannedEdit], m);
          const firstError = plan.errors.values().next().value;
          if (firstError !== undefined) {
            editorValidationError = firstError;
            break;
          }
        }
      }
    } else {
      const hasAnyPriceInput = USAGE_PRICE_FIELDS.some(
        (field) => effectivePriceForm[field.key].trim().length > 0,
      );
      if (hasAnyPriceInput && editorTrimmedModel.length > 0 && parsedEditorPrice === null) {
        const hasRequiredInputs =
          effectivePriceForm.inputCostPerMillionTokens.trim().length > 0 &&
          effectivePriceForm.outputCostPerMillionTokens.trim().length > 0;
        if (hasRequiredInputs) {
          editorValidationError = m(msg("Use non-negative numbers for prices."));
        }
      }
    }
  }

  let quickPickAliasModels: readonly AggregatedModel[] = [];
  if (editor !== null && effectiveEditorMode === "alias") {
    const priced = aggregatedModels
      .filter((entry) => !entry.isUnpriced && entry.model !== editorTrimmedModel)
      .sort((a, b) => {
        const aSameProvider =
          resolvedEditorProvider !== undefined && a.provider === resolvedEditorProvider ? 1 : 0;
        const bSameProvider =
          resolvedEditorProvider !== undefined && b.provider === resolvedEditorProvider ? 1 : 0;
        if (aSameProvider !== bSameProvider) return bSameProvider - aSameProvider;
        return b.totalTokens - a.totalTokens || a.model.localeCompare(b.model);
      });
    const query = effectiveAliasInput.trim().toLowerCase();
    const filtered =
      editor.aliasQueryDirty && query.length > 0
        ? priced.filter((entry) => entry.model.toLowerCase().includes(query))
        : priced;
    quickPickAliasModels = filtered.slice(0, MAX_QUICK_PICK_MODELS);
  }

  const sheetTitle =
    editor === null
      ? gt`Model prices`
      : editor.isNew
        ? editorTrimmedModel || gt`Add model price`
        : editorTrimmedModel || gt`Model price`;

  const applyOverviewSuggestions = () => {
    const edits = selectedSuggestions.map((item) => suggestionToEdit(item.suggestion));
    if (edits.length === 0) return;
    void executeEdits({
      edits,
      retry: false,
      onComplete: props.onClose,
    });
  };

  const retryOverviewFailed = () => {
    void executeEdits({
      edits: saveAttempt?.edits ?? [],
      retry: true,
      onComplete: props.onClose,
    });
  };

  const handleEditorSuccess = () => {
    if (props.initialModel != null) {
      props.onClose();
    } else {
      setEditor(null);
    }
  };

  const handleSaveEditor = (retry: boolean) => {
    if (retry) {
      void executeEdits({
        edits: saveAttempt?.edits ?? [],
        retry: true,
        onComplete: handleEditorSuccess,
      });
      return;
    }
    if (editorPlannedEdit === null || editorValidationError !== null) return;
    void executeEdits({
      edits: [editorPlannedEdit],
      retry: false,
      onComplete: handleEditorSuccess,
    });
  };

  const handleResetEditor = () => {
    if (editor === null || editorTrimmedModel.length === 0) return;
    void executeEdits({
      edits: [{ model: editorTrimmedModel, kind: "reset" }],
      retry: false,
      onComplete: handleEditorSuccess,
    });
  };

  let toolbar: React.ReactNode = undefined;
  if (editor === null) {
    if (failedDestinations.length > 0) {
      toolbar = (
        <Button
          tone="primary"
          fullWidth
          loading={pending}
          disabled={pending}
          label={gt`Retry failed`}
          onPress={retryOverviewFailed}
        />
      );
    } else if (selectedSuggestions.length > 0) {
      const count = selectedSuggestions.length;
      toolbar = (
        <Button
          tone="primary"
          fullWidth
          loading={pending}
          disabled={pending || writableSelectedTargets.length === 0 || hasLoadingSelectedTarget}
          label={gt`${plural(
            { count },
            {
              one: part`Apply ${{ count }} suggested`,
              other: part`Apply ${{ count }} suggested`,
            },
          )}`}
          onPress={applyOverviewSuggestions}
        />
      );
    }
  } else {
    const showReset = !editor.isNew && editorCurrentStatus.kind !== "automatic";
    const isRetry = failedDestinations.length > 0;
    const saveDisabled =
      pending ||
      (!isRetry &&
        (writableSelectedTargets.length === 0 ||
          hasLoadingSelectedTarget ||
          editorPlannedEdit === null ||
          editorValidationError !== null));
    const saveButton = (
      <Button
        tone="primary"
        fullWidth
        loading={pending}
        disabled={saveDisabled}
        label={isRetry ? gt`Retry` : gt`Save`}
        onPress={() => handleSaveEditor(isRetry)}
      />
    );
    toolbar = showReset ? (
      <>
        <Button
          tone="danger"
          size="compact"
          label={gt`Reset`}
          disabled={pending || writableSelectedTargets.length === 0 || hasLoadingSelectedTarget}
          onPress={handleResetEditor}
        />
        <View className="flex-1">{saveButton}</View>
      </>
    ) : (
      saveButton
    );
  }

  return (
    <Sheet title={sheetTitle} onClose={props.onClose} dismissDisabled={pending}>
      <KeyboardSheetBody toolbar={toolbar}>
        <SheetScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="gap-5 pt-1"
        >
          {editor === null ? (
            <>
              <EnvironmentTargetSelector
                targets={targets}
                selectedEnvironmentIds={selectedEnvironmentIds}
                disabled={pending}
                onSelectAll={handleSelectAllEnvironments}
                onToggleTarget={handleToggleEnvironment}
              />

              {suggestedModels.length > 0 ? (
                <View className="gap-2">
                  <SectionLabel
                    title={gt`Suggested fixes`}
                    trailing={
                      suggestedModels.length > 1 ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={pending}
                          hitSlop={8}
                          onPress={() => {
                            triggerSelectionHaptic();
                            setSaveAttempt(null);
                            if (selectedSuggestions.length === suggestedModels.length) {
                              setDeselectedSuggestions(
                                new Set(suggestedModels.map((item) => item.model.model)),
                              );
                            } else {
                              setDeselectedSuggestions(new Set());
                            }
                          }}
                          className="active:opacity-60"
                        >
                          <Text className="text-xs font-t3-medium text-primary-text">
                            {selectedSuggestions.length === suggestedModels.length
                              ? gt`Clear`
                              : gt`Select all`}
                          </Text>
                        </Pressable>
                      ) : null
                    }
                  />
                  <View className="overflow-hidden rounded-2xl border border-border-subtle bg-card android:bg-subtle ios:bg-subtle">
                    {suggestedModels.map((item, index) => {
                      const isChecked = !deselectedSuggestions.has(item.model.model);
                      const actionSummary = formatSuggestionSummary(item.suggestion, locale, m);
                      const reasonText = m(item.suggestion.reason);
                      const tokenText = formatTokens(item.model.totalTokens, locale);
                      const estimateLabel = item.suggestion.isEstimate
                        ? gt({ context: "estimated model price badge" })`Estimate`
                        : null;
                      return (
                        <View
                          key={item.model.model}
                          className={cn(
                            "flex-row items-center",
                            index > 0 && "border-t border-separator",
                          )}
                        >
                          <RowPressable
                            accessibilityRole="checkbox"
                            accessibilityLabel={[
                              item.model.model,
                              actionSummary,
                              estimateLabel,
                              reasonText,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                            accessibilityState={{ checked: isChecked, disabled: pending }}
                            disabled={pending}
                            onPress={() => {
                              triggerSelectionHaptic();
                              setSaveAttempt(null);
                              setDeselectedSuggestions((previous) => {
                                const next = new Set(previous);
                                if (next.has(item.model.model)) {
                                  next.delete(item.model.model);
                                } else {
                                  next.add(item.model.model);
                                }
                                return next;
                              });
                            }}
                            className="min-w-0 flex-1 flex-row items-center gap-3 px-3.5 py-3 active:opacity-70"
                          >
                            <SymbolView
                              name={isChecked ? "checkmark.circle.fill" : "circle"}
                              size={20}
                              tintColorClassName={
                                isChecked ? "accent-primary-text" : "accent-icon-muted"
                              }
                            />
                            <ProviderIcon
                              provider={providerIconKey(item.model.provider)}
                              size={18}
                            />
                            <View className="min-w-0 flex-1 gap-0.5">
                              <View className="flex-row items-center gap-2">
                                <Text
                                  numberOfLines={1}
                                  className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                                >
                                  {item.model.model}
                                </Text>
                                <Text className="text-xs tabular-nums text-foreground-muted">
                                  {tokenText}
                                </Text>
                              </View>
                              <View className="flex-row items-center gap-1.5">
                                <Text
                                  numberOfLines={1}
                                  className="min-w-0 shrink text-xs font-t3-medium text-primary-text"
                                >
                                  {actionSummary}
                                </Text>
                                {estimateLabel !== null ? (
                                  <View className="rounded-full bg-warning px-2 py-0.5">
                                    <Text
                                      textRole="micro"
                                      className="font-t3-medium text-warning-foreground"
                                    >
                                      {estimateLabel}
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text numberOfLines={1} className="text-2xs text-foreground-muted">
                                {reasonText}
                              </Text>
                            </View>
                          </RowPressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={gt`Edit ${{ model: item.model.model }}`}
                            disabled={pending}
                            hitSlop={8}
                            onPress={() =>
                              openEditorForModel({
                                model: item.model.model,
                                provider: item.model.provider,
                                isNew: false,
                                fromOverview: true,
                              })
                            }
                            className="items-center justify-center self-stretch px-3 active:opacity-60"
                          >
                            <SymbolView
                              name="pencil"
                              size={16}
                              tintColorClassName="accent-icon-muted"
                            />
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {otherUnpricedModels.length > 0 ? (
                <View className="gap-2">
                  <SectionLabel
                    title={
                      suggestedModels.length > 0 ? gt`Other unpriced models` : gt`Unpriced models`
                    }
                  />
                  <View className="overflow-hidden rounded-2xl border border-border-subtle bg-card android:bg-subtle ios:bg-subtle">
                    {otherUnpricedModels.map((model, index) => {
                      const tokenText = formatTokens(model.totalTokens, locale);
                      return (
                        <RowPressable
                          key={model.model}
                          accessibilityRole="button"
                          accessibilityLabel={gt`Set price for ${{ model: model.model }}`}
                          disabled={pending}
                          onPress={() =>
                            openEditorForModel({
                              model: model.model,
                              provider: model.provider,
                              isNew: false,
                              fromOverview: true,
                            })
                          }
                          className={cn(
                            "flex-row items-center gap-3 px-3.5 py-3 active:opacity-70",
                            index > 0 && "border-t border-separator",
                          )}
                        >
                          <ProviderIcon provider={providerIconKey(model.provider)} size={18} />
                          <View className="min-w-0 flex-1 gap-0.5">
                            <Text
                              numberOfLines={1}
                              className="text-sm font-t3-medium text-foreground"
                            >
                              {model.model}
                            </Text>
                            <Text className="text-xs tabular-nums text-foreground-muted">
                              {tokenText}
                            </Text>
                          </View>
                          <View className="flex-row items-center gap-1">
                            <Text className="text-xs font-t3-medium text-primary-text">
                              {gt`Set price`}
                            </Text>
                            <SymbolView
                              name="chevron.right"
                              size={13}
                              tintColorClassName="accent-icon-muted"
                            />
                          </View>
                        </RowPressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <View className="gap-2">
                <SectionLabel title={gt`Custom prices & mappings`} />
                {customModels.length > 0 ? (
                  <View className="overflow-hidden rounded-2xl border border-border-subtle bg-card android:bg-subtle ios:bg-subtle">
                    {customModels.map((modelId, index) => {
                      const matched = modelByName.get(modelId);
                      const status = describeModelPricing(selectedTargets, modelId);
                      const summary = formatPricingStatusSummary(status, locale, m);
                      return (
                        <RowPressable
                          key={modelId}
                          accessibilityRole="button"
                          accessibilityLabel={`${modelId}, ${summary}`}
                          disabled={pending}
                          onPress={() =>
                            openEditorForModel({
                              model: modelId,
                              provider: matched?.provider,
                              isNew: false,
                              fromOverview: true,
                            })
                          }
                          className={cn(
                            "flex-row items-center gap-3 px-3.5 py-3 active:opacity-70",
                            index > 0 && "border-t border-separator",
                          )}
                        >
                          {matched ? (
                            <ProviderIcon provider={providerIconKey(matched.provider)} size={18} />
                          ) : (
                            <SymbolView
                              name="tag"
                              size={16}
                              tintColorClassName="accent-icon-muted"
                            />
                          )}
                          <View className="min-w-0 flex-1 gap-0.5">
                            <Text
                              numberOfLines={1}
                              className="text-sm font-t3-medium text-foreground"
                            >
                              {modelId}
                            </Text>
                            <Text numberOfLines={1} className="text-xs text-foreground-muted">
                              {summary}
                            </Text>
                          </View>
                          <SymbolView
                            name="chevron.right"
                            size={13}
                            tintColorClassName="accent-icon-muted"
                          />
                        </RowPressable>
                      );
                    })}
                  </View>
                ) : suggestedModels.length === 0 && otherUnpricedModels.length === 0 ? (
                  <View className="rounded-2xl border border-border-subtle bg-subtle px-4 py-3.5">
                    <Text className="text-sm text-foreground-muted">
                      {gt`No custom prices or mappings yet.`}
                    </Text>
                  </View>
                ) : null}

                <RowPressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Add model price`}
                  disabled={pending}
                  onPress={() =>
                    openEditorForModel({
                      model: "",
                      isNew: true,
                      fromOverview: true,
                    })
                  }
                  className="flex-row items-center gap-2.5 rounded-2xl border border-border-subtle bg-card px-3.5 py-3 active:opacity-70 android:bg-subtle ios:bg-subtle"
                >
                  <SymbolView name="plus" size={16} tintColorClassName="accent-primary-text" />
                  <Text className="flex-1 text-sm font-t3-medium text-primary-text">
                    {gt`Add model price`}
                  </Text>
                  <SymbolView
                    name="chevron.right"
                    size={13}
                    tintColorClassName="accent-icon-muted"
                  />
                </RowPressable>
              </View>

              {saveAttempt !== null ? <SaveAttemptStatus attempt={saveAttempt} /> : null}
            </>
          ) : (
            <>
              {editor.fromOverview ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`All model prices`}
                  disabled={pending}
                  hitSlop={8}
                  onPress={() => {
                    triggerSelectionHaptic();
                    setSaveAttempt(null);
                    setEditor(null);
                  }}
                  className="flex-row items-center gap-1.5 self-start py-0.5 active:opacity-60"
                >
                  <SymbolView
                    name="chevron.left"
                    size={14}
                    tintColorClassName="accent-primary-text"
                  />
                  <Text className="text-sm font-t3-medium text-primary-text">
                    {gt`All model prices`}
                  </Text>
                </Pressable>
              ) : null}

              {editor.isNew ? (
                <View className="gap-1.5">
                  <SectionLabel title={gt`Model ID`} />
                  <TextInput
                    value={editor.model}
                    onChangeText={(nextModel) => {
                      updateEditorDraft((draft) => ({
                        ...draft,
                        model: nextModel,
                        priceForm: { ...draft.priceForm, model: nextModel },
                      }));
                    }}
                    placeholder={gt`Model ID`}
                    accessibilityLabel={gt`Model ID`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    editable={!pending}
                  />
                </View>
              ) : (
                <View className="flex-row items-center gap-3 rounded-2xl border border-border-subtle bg-card px-3.5 py-3 android:bg-subtle ios:bg-subtle">
                  {resolvedEditorProvider !== undefined ? (
                    <ProviderIcon provider={providerIconKey(resolvedEditorProvider)} size={20} />
                  ) : (
                    <SymbolView name="tag" size={18} tintColorClassName="accent-icon-muted" />
                  )}
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text numberOfLines={2} className="text-sm font-t3-semibold text-foreground">
                      {editorTrimmedModel}
                    </Text>
                    {matchedEditorModel !== undefined ? (
                      <Text className="text-xs tabular-nums text-foreground-muted">
                        {formatTokens(matchedEditorModel.totalTokens, locale)}
                      </Text>
                    ) : null}
                  </View>
                  <StatusPill
                    status={editorCurrentStatus}
                    isUnpriced={matchedEditorModel?.isUnpriced ?? false}
                  />
                </View>
              )}

              <View className="flex-row flex-wrap gap-2">
                {editorSuggestion !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={pending}
                    onPress={() => {
                      triggerSelectionHaptic();
                      updateEditorDraft((draft) => {
                        if (
                          editorSuggestion.kind === "alias" &&
                          editorSuggestion.alias !== undefined &&
                          anySelectedSupportsAliases
                        ) {
                          return {
                            ...draft,
                            mode: "alias",
                            aliasInput: editorSuggestion.alias,
                            aliasQueryDirty: false,
                          };
                        }
                        const suggestedPrice =
                          editorSuggestion.price ?? editorSuggestion.fallbackPrice;
                        if (suggestedPrice !== undefined) {
                          return {
                            ...draft,
                            mode: "price",
                            priceForm: usagePriceForm(draft.model, suggestedPrice),
                          };
                        }
                        return draft;
                      });
                    }}
                    className={cn(
                      "min-h-8 flex-row items-center gap-1.5 rounded-full border border-primary/30 bg-primary/15 px-3 py-1.5 active:opacity-70",
                      pending && "opacity-50",
                    )}
                  >
                    <SymbolView
                      name={editorSuggestion.kind === "alias" ? "arrow.right" : "tag"}
                      size={13}
                      tintColorClassName="accent-primary-text"
                    />
                    <Text textRole="caption" className="font-t3-medium text-primary-text">
                      {editorSuggestion.kind === "alias" && editorSuggestion.alias !== undefined
                        ? gt`Use ${{ alias: editorSuggestion.alias }}`
                        : editorSuggestion.price !== undefined
                          ? gt`Use estimate (${{ summary: formatPriceSummary(editorSuggestion.price, locale, m) }})`
                          : gt`Use estimate`}
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Free ($0.00)`}
                  disabled={pending}
                  onPress={() => {
                    triggerSelectionHaptic();
                    updateEditorDraft((draft) => ({
                      ...draft,
                      mode: "price",
                      priceForm: usagePriceForm(draft.model, FREE_USAGE_PRICE),
                    }));
                  }}
                  className={cn(
                    "min-h-8 flex-row items-center rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70",
                    pending && "opacity-50",
                  )}
                >
                  <Text textRole="caption" className="font-t3-medium text-foreground">
                    {gt`Free ($0.00)`}
                  </Text>
                </Pressable>
              </View>

              {anySelectedSupportsAliases ? (
                <SegmentedControl
                  size="compact"
                  options={[
                    { value: "alias", label: gt`Map to model` },
                    { value: "price", label: gt`Custom price` },
                  ]}
                  selected={effectiveEditorMode}
                  onSelect={(nextMode) => {
                    if (pending) return;
                    updateEditorDraft((draft) => ({ ...draft, mode: nextMode }));
                  }}
                />
              ) : null}

              {effectiveEditorMode === "alias" ? (
                <View className="gap-3">
                  <View className="gap-1.5">
                    <View className="relative justify-center">
                      <TextInput
                        value={effectiveAliasInput}
                        onChangeText={(nextAlias) => {
                          updateEditorDraft((draft) => ({
                            ...draft,
                            aliasInput: nextAlias,
                            aliasQueryDirty: true,
                          }));
                        }}
                        placeholder={gt`e.g. gemini-4-neon`}
                        accessibilityLabel={gt`Target model ID`}
                        autoCapitalize="none"
                        autoCorrect={false}
                        spellCheck={false}
                        editable={!pending}
                        className={effectiveAliasInput.length > 0 ? "pr-10" : undefined}
                      />
                      {effectiveAliasInput.length > 0 && !pending ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Clear target model`}
                          hitSlop={8}
                          onPress={() => {
                            triggerSelectionHaptic();
                            updateEditorDraft((draft) => ({
                              ...draft,
                              aliasInput: "",
                              aliasQueryDirty: false,
                            }));
                          }}
                          className="absolute right-3 items-center justify-center active:opacity-60"
                        >
                          <SymbolView
                            name="xmark.circle.fill"
                            size={18}
                            tintColorClassName="accent-icon-muted"
                          />
                        </Pressable>
                      ) : null}
                    </View>
                    <Text className="px-1 text-xs text-foreground-muted">
                      {gt`Combines past and future usage under the target model's pricing.`}
                    </Text>
                  </View>

                  {quickPickAliasModels.length > 0 ? (
                    <View className="gap-2">
                      <SectionLabel title={gt`Priced models`} />
                      <View className="overflow-hidden rounded-2xl border border-border-subtle bg-card android:bg-subtle ios:bg-subtle">
                        {quickPickAliasModels.map((candidate, index) => {
                          const isPicked = effectiveAliasInput.trim() === candidate.model;
                          return (
                            <RowPressable
                              key={candidate.model}
                              accessibilityRole="button"
                              accessibilityLabel={candidate.model}
                              accessibilityState={{ selected: isPicked, disabled: pending }}
                              disabled={pending}
                              onPress={() => {
                                triggerSelectionHaptic();
                                updateEditorDraft((draft) => ({
                                  ...draft,
                                  aliasInput: candidate.model,
                                  aliasQueryDirty: false,
                                }));
                              }}
                              className={cn(
                                "flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-70",
                                index > 0 && "border-t border-separator",
                                isPicked && "bg-primary/10",
                              )}
                            >
                              <ProviderIcon
                                provider={providerIconKey(candidate.provider)}
                                size={18}
                              />
                              <Text
                                numberOfLines={1}
                                className={cn(
                                  "min-w-0 flex-1 text-sm",
                                  isPicked
                                    ? "font-t3-semibold text-primary-text"
                                    : "text-foreground",
                                )}
                              >
                                {candidate.model}
                              </Text>
                              {isPicked ? (
                                <SymbolView
                                  name="checkmark"
                                  size={15}
                                  tintColorClassName="accent-primary-text"
                                />
                              ) : null}
                            </RowPressable>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : (
                <View className="gap-3">
                  <Text className="px-1 text-xs text-foreground-muted">
                    {gt`USD per million tokens. Leave cache fields blank to use the input rate.`}
                  </Text>
                  <View className="gap-3">
                    {[USAGE_PRICE_FIELDS.slice(0, 2), USAGE_PRICE_FIELDS.slice(2, 4)].map(
                      (pair) => (
                        <View key={pair[0]!.key} className="flex-row gap-3">
                          {pair.map((field) => {
                            const fieldLabel = m(field.label);
                            return (
                              <View key={field.key} className="min-w-0 flex-1 gap-1.5">
                                <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
                                  {fieldLabel}
                                </Text>
                                <TextInput
                                  value={effectivePriceForm[field.key]}
                                  onChangeText={(next) => {
                                    if (!isUsagePriceEdit(effectivePriceForm[field.key], next)) {
                                      return;
                                    }
                                    updateEditorDraft((draft) => ({
                                      ...draft,
                                      priceForm: { ...draft.priceForm, [field.key]: next },
                                    }));
                                  }}
                                  keyboardType="decimal-pad"
                                  autoCapitalize="none"
                                  autoCorrect={false}
                                  editable={!pending}
                                  placeholder={field.optional ? gt`Input rate` : "0.00"}
                                  accessibilityLabel={fieldLabel}
                                  className="min-h-11 rounded-xl px-3 py-2.5 font-mono text-sm"
                                />
                              </View>
                            );
                          })}
                        </View>
                      ),
                    )}
                  </View>
                </View>
              )}

              {targets.length === 0 ||
              targets.length > 1 ||
              selectedTargets.length === 0 ||
              targets.some((target) => target.unavailable !== null) ? (
                <EnvironmentTargetSelector
                  targets={targets}
                  selectedEnvironmentIds={selectedEnvironmentIds}
                  disabled={pending}
                  onSelectAll={handleSelectAllEnvironments}
                  onToggleTarget={handleToggleEnvironment}
                />
              ) : (
                <Text className="px-1 text-xs text-foreground-muted">
                  {gt`Applies to ${{ label: targets[0]!.label }}`}
                </Text>
              )}

              {editorValidationError !== null ? (
                <ErrorBanner message={editorValidationError} />
              ) : null}

              {saveAttempt !== null ? <SaveAttemptStatus attempt={saveAttempt} /> : null}
            </>
          )}
        </SheetScrollView>
      </KeyboardSheetBody>
    </Sheet>
  );
}

function StatusPill(props: { readonly status: ModelPricingStatus; readonly isUnpriced: boolean }) {
  const gt = useGT();
  const { status, isUnpriced } = props;

  if (status.kind === "alias") {
    return (
      <View className="rounded-full bg-primary/15 px-2.5 py-1">
        <Text textRole="micro" className="font-t3-semibold text-primary-text">
          {gt({ context: "model pricing status" })`Mapped`}
        </Text>
      </View>
    );
  }
  if (status.kind === "price") {
    return (
      <View className="rounded-full bg-primary/15 px-2.5 py-1">
        <Text textRole="micro" className="font-t3-semibold text-primary-text">
          {gt({ context: "model pricing status" })`Custom`}
        </Text>
      </View>
    );
  }
  if (status.kind === "mixed") {
    return (
      <View className="rounded-full bg-warning px-2.5 py-1">
        <Text textRole="micro" className="font-t3-semibold text-warning-foreground">
          {gt({ context: "model pricing status across environments" })`Mixed`}
        </Text>
      </View>
    );
  }
  if (isUnpriced) {
    return (
      <View className="rounded-full bg-warning px-2.5 py-1">
        <Text textRole="micro" className="font-t3-semibold text-warning-foreground">
          {gt({ context: "model with no known price" })`Unpriced`}
        </Text>
      </View>
    );
  }
  return (
    <View className="rounded-full border border-border-subtle bg-subtle px-2.5 py-1">
      <Text textRole="micro" className="font-t3-medium text-foreground-muted">
        {gt({ context: "model pricing status" })`Automatic`}
      </Text>
    </View>
  );
}
