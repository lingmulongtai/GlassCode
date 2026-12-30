import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { View, type ViewStyle } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import {
  buildTraitsTriggerDisplay,
  getPromptControlledTraits,
} from "@t3tools/client-runtime/model-traits";
import type { ModelOption } from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { AppText as Text } from "./ui/AppText";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon, ProviderInstanceIcon, providerInstanceNameLabel } from "./ProviderIcon";

export const THREAD_COMPOSER_INLINE_EDITOR_MIN_WIDTH = "29%";
const COMPACT_MODEL_MAX_ROW_RATIO = 0.44;
const COMPACT_EDITOR_MIN_RATIO = 0.29;
const COMPACT_CHEVRON_MIN_BUDGET_DP = 122;

export function resolveCompactModelControlLayout(input: {
  readonly isExpanded: boolean;
  readonly hasAttachments: boolean;
  readonly hasCompactChip: boolean;
  readonly rowWidth: number;
  readonly hasMicButton: boolean;
  readonly usesLargeControls?: boolean;
  readonly extraControlsWidth?: number;
}): {
  readonly iconOnly: boolean;
  readonly showSuffix: boolean;
  readonly revealLabel: boolean;
  readonly showChevron: boolean;
  readonly maxWidth: ViewStyle["maxWidth"];
} {
  const crowded = input.hasAttachments || input.hasCompactChip;
  const extraWidth = Math.max(0, input.extraControlsWidth ?? 0);
  if (input.isExpanded) {
    return {
      iconOnly: false,
      showSuffix: true,
      revealLabel: crowded,
      showChevron: true,
      maxWidth: "100%",
    };
  }
  if (crowded) {
    return {
      iconOnly: true,
      showSuffix: false,
      revealLabel: true,
      showChevron: true,
      maxWidth: undefined,
    };
  }
  if (input.rowWidth <= 0) {
    return {
      iconOnly: extraWidth >= 60,
      showSuffix: false,
      revealLabel: false,
      showChevron: extraWidth === 0,
      maxWidth: extraWidth > 0 ? Math.max(76, 148 - extraWidth) : 148,
    };
  }
  const fixedButtonsWidth =
    (input.usesLargeControls ? 106 : 88) + (input.hasMicButton ? 44 : 0) + extraWidth;
  const maxByRatio = Math.floor(input.rowWidth * COMPACT_MODEL_MAX_ROW_RATIO);
  const editorMinWidth = Math.ceil(input.rowWidth * COMPACT_EDITOR_MIN_RATIO);
  const rawAvailable = input.rowWidth - fixedButtonsWidth - editorMinWidth;
  if (extraWidth > 0 && rawAvailable < 86) {
    return {
      iconOnly: true,
      showSuffix: false,
      revealLabel: false,
      showChevron: false,
      maxWidth: undefined,
    };
  }
  const available = Math.max(76, rawAvailable);
  const maxWidth = Math.min(maxByRatio, available);
  return {
    iconOnly: false,
    showSuffix: false,
    revealLabel: false,
    showChevron: maxWidth >= COMPACT_CHEVRON_MIN_BUDGET_DP,
    maxWidth,
  };
}

export function ComposerModelControl(props: {
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly provider: ProviderDriverKind | undefined;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly compareModels?: ReadonlyArray<ModelOption>;
  readonly prompt: string;
  readonly surfaceColor: string;
  readonly labelColor?: string;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly iconOnly?: boolean;
  readonly showSuffix?: boolean;
  readonly revealLabel?: boolean;
  readonly showChevron?: boolean;
  readonly maxWidth?: ViewStyle["maxWidth"];
  readonly revealProgress?: SharedValue<number>;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const activeCompareModels =
    props.compareModels && props.compareModels.length >= 2 ? props.compareModels : null;
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, props.prompt);
  const summary = props.provider
    ? buildTraitsTriggerDisplay(
        {
          descriptors,
          primarySelectDescriptorId: promptTraits.primarySelectDescriptor?.id ?? null,
          ultrathinkPromptControlled: promptTraits.ultrathinkPromptControlled,
          modelSelection: props.selection,
          reportedModelSelection: props.reportedSelection,
        },
        m,
      ).label
    : "";
  const badge = props.modelOption?.providerBadge;
  const label = props.modelOption?.label ?? props.selection?.model ?? gt`Choose model`;
  const providerNameLabel = badge
    ? providerInstanceNameLabel({
        provider: props.modelOption?.providerDriver,
        iconUrl: props.modelOption?.providerIconUrl,
        displayName: badge.displayName,
        showBadge: badge.showBadge,
      })
    : null;
  const shortLabel = props.modelOption?.shortName ?? label;
  const compareCount = activeCompareModels?.length ?? 0;
  const compareLabel = activeCompareModels
    ? gt`${plural(
        { count: compareCount },
        {
          one: part`${{ count: compareCount }} model`,
          other: part`${{ count: compareCount }} models`,
        },
      )}`
    : null;
  const stackedCompareModels = activeCompareModels ? activeCompareModels.slice(0, 3) : null;
  return (
    <ComposerInlineControl
      accessibilityLabel={
        activeCompareModels && compareLabel
          ? [
              gt`Model and reasoning settings`,
              compareLabel,
              activeCompareModels.map((option) => option.label).join(", "),
            ]
              .filter(Boolean)
              .join(", ")
          : [
              gt`Model and reasoning settings`,
              label,
              badge?.showBadge ? badge.displayName : null,
              summary,
            ]
              .filter(Boolean)
              .join(", ")
      }
      size={props.size}
      disabled={props.disabled}
      emphasized
      renderIcon={(size) => {
        if (stackedCompareModels) {
          const innerSize = Math.max(12, size - 2);
          const ringSize = innerSize + 4;
          return (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              {stackedCompareModels.map((option, index) => (
                <View
                  key={option.key}
                  style={{
                    width: ringSize,
                    height: ringSize,
                    borderRadius: 999,
                    borderWidth: 1.5,
                    borderColor: props.surfaceColor,
                    backgroundColor: props.surfaceColor,
                    alignItems: "center",
                    justifyContent: "center",
                    marginLeft: index > 0 ? -5 : 0,
                    zIndex: stackedCompareModels.length - index,
                  }}
                >
                  <ProviderIcon
                    iconUrl={option.providerIconUrl}
                    provider={option.providerDriver}
                    size={innerSize}
                  />
                </View>
              ))}
            </View>
          );
        }
        return badge?.showBadge ? (
          <ProviderInstanceIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            displayName={badge.displayName}
            accentColor={badge.accentColor}
            badgeText={badge.initials}
            showBadge
            surfaceColor={props.surfaceColor}
            size={size}
          />
        ) : (
          <ProviderIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            size={size}
          />
        );
      }}
      label={compareLabel ?? providerNameLabel ?? shortLabel}
      labelColor={props.labelColor}
      labelEllipsizeMode={compareLabel ? "tail" : providerNameLabel ? "middle" : "tail"}
      iconOnly={props.iconOnly}
      showSuffix={props.showSuffix}
      revealLabel={props.revealLabel}
      showChevron={props.showChevron}
      revealProgress={props.revealProgress}
      suffixWidth={compareLabel ? undefined : providerNameLabel ? 96 : undefined}
      suffix={
        compareLabel ? undefined : providerNameLabel ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {shortLabel}
            {summary ? ` · ${summary}` : ""}
          </Text>
        ) : summary ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {summary}
          </Text>
        ) : undefined
      }
      maxWidth={props.maxWidth ?? "100%"}
      onPress={props.onPress}
    />
  );
}
