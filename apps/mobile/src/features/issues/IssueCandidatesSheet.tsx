import { LegendList } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { androidWallpaperTextShadow, PickerGlassCard } from "../../components/ui/PickerGlassCard";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { PullRequestSearchSheet } from "../pull-requests/PullRequestSearchSheet";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

interface Candidate {
  readonly key: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly leading: ReactNode;
  readonly selected: boolean;
}

/** The searchable checklist behind the label and assignee pickers. */
export function IssueCandidatesSheet(props: {
  readonly title: string;
  readonly noun: "labels" | "people";
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly candidates: ReadonlyArray<Candidate>;
  readonly allowed: boolean;
  readonly notice: string | null;
  readonly pending: boolean;
  readonly loadError: string | null;
  readonly onRetry: () => void;
  readonly truncated: boolean;
  readonly onToggle: (key: string) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const isAndroid = Platform.OS === "android" || Platform.OS === "ios";
  const labels = props.noun === "labels";
  const searching = props.query.trim().length > 0;
  const emptyContent = props.pending ? (
    <AppActivityIndicator className="my-8" />
  ) : (
    <View className="items-center gap-3">
      <EmptyState
        title={
          props.loadError
            ? labels
              ? gt`Couldn't load labels`
              : gt`Couldn't load people`
            : searching
              ? labels
                ? gt`No matching labels`
                : gt`No matching people`
              : labels
                ? gt`This tracker has no labels`
                : gt`Nobody can be assigned here`
        }
        detail={
          props.loadError ??
          (searching ? gt`Try another name.` : gt`Add them on the tracker to use them here.`)
        }
        variant="plain"
      />
      {props.loadError ? <Button label={gt`Retry`} onPress={props.onRetry} /> : null}
    </View>
  );
  const footerContent = props.truncated ? (
    <Text
      className={
        isAndroid ? "px-4 py-4 text-xs text-foreground-muted" : "py-4 text-xs text-foreground-muted"
      }
    >
      {labels
        ? gt`More labels exist than are listed here.`
        : gt`More people exist than are listed here.`}
    </Text>
  ) : undefined;
  return (
    <PullRequestSearchSheet
      title={props.title}
      placeholder={labels ? gt`Search labels` : gt`Search people`}
      closeAccessibilityLabel={gt`Close ${{ title: props.title.toLowerCase() }}`}
      clearAccessibilityLabel={gt`Clear search`}
      query={props.query}
      onQueryChange={props.onQueryChange}
      glassBackdrop
    >
      {({ paddingBottom }) =>
        isAndroid ? (
          <View className="flex-1 px-4 pt-4" style={{ paddingBottom }}>
            {props.notice ? (
              <View className="items-start gap-2 pb-3">
                <Text
                  className="text-xs text-foreground-muted"
                  style={androidWallpaperTextShadow(isDark)}
                >
                  {props.notice}
                </Text>
                {props.loadError && props.candidates.length > 0 ? (
                  <Button label={gt`Retry`} size="compact" onPress={props.onRetry} />
                ) : null}
              </View>
            ) : null}
            {props.candidates.length === 0 ? (
              <View className="flex-1 items-center justify-center">
                <PickerGlassCard className="w-full items-center gap-3 px-6 py-8">
                  {emptyContent}
                </PickerGlassCard>
              </View>
            ) : (
              <PickerGlassCard className="flex-1">
                <LegendList
                  renderScrollComponent={NativeScrollView}
                  data={props.candidates}
                  keyExtractor={(candidate) => candidate.key}
                  extraData={props.candidates}
                  estimatedItemSize={64}
                  recycleItems
                  className="flex-1 bg-transparent"
                  contentInsetAdjustmentBehavior="automatic"
                  automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
                  keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                  renderItem={({ item, index }) => (
                    <SelectionRow
                      title={item.title}
                      {...(item.subtitle ? { subtitle: item.subtitle } : {})}
                      role="checkbox"
                      transparentOnAndroid
                      selected={item.selected}
                      disabled={!props.allowed}
                      isFirst={index === 0}
                      isLast={index === props.candidates.length - 1}
                      leading={item.leading}
                      onPress={() => props.onToggle(item.key)}
                    />
                  )}
                  ListFooterComponent={footerContent}
                />
              </PickerGlassCard>
            )}
          </View>
        ) : (
          <LegendList
            renderScrollComponent={NativeScrollView}
            data={props.candidates}
            keyExtractor={(candidate) => candidate.key}
            extraData={props.candidates}
            estimatedItemSize={64}
            recycleItems
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom }}
            ListHeaderComponent={
              props.notice ? (
                <View className="items-start gap-2 pb-3">
                  <Text className="text-xs text-foreground-muted">{props.notice}</Text>
                  {props.loadError && props.candidates.length > 0 ? (
                    <Button label={gt`Retry`} size="compact" onPress={props.onRetry} />
                  ) : null}
                </View>
              ) : undefined
            }
            renderItem={({ item, index }) => (
              <SelectionRow
                title={item.title}
                {...(item.subtitle ? { subtitle: item.subtitle } : {})}
                role="checkbox"
                selected={item.selected}
                disabled={!props.allowed}
                isFirst={index === 0}
                isLast={index === props.candidates.length - 1}
                leading={item.leading}
                onPress={() => props.onToggle(item.key)}
              />
            )}
            ListEmptyComponent={emptyContent}
            ListFooterComponent={footerContent}
          />
        )
      }
    </PullRequestSearchSheet>
  );
}
