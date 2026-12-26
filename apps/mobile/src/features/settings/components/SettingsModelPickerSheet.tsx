import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import { EmptyState } from "../../../components/ui/EmptyState";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListSection } from "../../../components/ui/ListSection";
import type { ModelOption } from "../../../lib/modelOptions";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { PullRequestSearchSheet } from "../../pull-requests/PullRequestSearchSheet";

export function sameModelSelection(
  left: ModelSelection | null | undefined,
  right: ModelSelection | null | undefined,
): boolean {
  return (
    left != null &&
    right != null &&
    left.instanceId === right.instanceId &&
    left.model === right.model
  );
}

export function SettingsModelPickerSheet(props: {
  readonly title: string;
  readonly closeAccessibilityLabel: string;
  readonly models: ReadonlyArray<ModelOption>;
  readonly selected: ModelSelection | null;
  readonly defaultOption: {
    readonly label: string;
    readonly description?: string;
    readonly footer?: string;
  };
  readonly emptyDetail: string;
  readonly onSelect: (selection: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? props.models.filter((option) =>
        `${option.label} ${option.providerLabel}`.toLowerCase().includes(needle),
      )
    : props.models;

  return (
    <PullRequestSearchSheet
      title={props.title}
      placeholder={gt`Search models`}
      closeAccessibilityLabel={props.closeAccessibilityLabel}
      clearAccessibilityLabel={gt`Clear search`}
      query={query}
      onQueryChange={setQuery}
      glassBackdrop
    >
      {({ paddingBottom }) => (
        <NativeScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom, paddingTop: 12, gap: 12 }}
        >
          {!needle ? (
            <ListSection
              {...(props.defaultOption.footer ? { footer: props.defaultOption.footer } : {})}
            >
              <ListChoiceRow
                label={props.defaultOption.label}
                {...(props.defaultOption.description
                  ? { description: props.defaultOption.description }
                  : {})}
                selected={props.selected === null}
                onPress={() => props.onSelect(null)}
              />
            </ListSection>
          ) : null}
          {visible.length > 0 ? (
            <ListSection>
              {visible.map((item, index) => (
                <ListChoiceRow
                  key={item.key}
                  label={item.label}
                  description={item.providerLabel}
                  selected={sameModelSelection(props.selected, item.selection)}
                  separated={index > 0}
                  onPress={() => props.onSelect(item.selection)}
                />
              ))}
            </ListSection>
          ) : (
            <EmptyState
              title={needle ? gt`No models match` : gt`No available models`}
              detail={needle ? gt`Try another model or provider name.` : props.emptyDetail}
            />
          )}
        </NativeScrollView>
      )}
    </PullRequestSearchSheet>
  );
}
