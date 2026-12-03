import { useAtomValue } from "@effect/atom-react";
import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  SIDEBAR_ROW_ITEMS,
  findSidebarRowToken,
  insertSidebarRowSpacer,
  isDefaultSidebarRowLayout,
  moveSidebarRowToken,
  resolveSidebarRowLayout,
  setSidebarRowLineKept,
  setSidebarRowTokenForm,
  sidebarRowItemForms,
  storedSidebarRowLayout,
  withoutSidebarRowItem,
  type SidebarRowItemForm,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@t3tools/client-runtime/thread-row-layout";
import { EnvironmentId, ProviderDriverKind } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { presentThreadPr } from "../../state/thread-pr-presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  ThreadRowLines,
  ThreadRowStatus,
  threadRowItemNode,
  threadRowStatusLabel,
  useThreadRowMetrics,
  type ThreadRowItemContent,
  type ThreadRowStatusValue,
} from "../threads/thread-list-v2-items";
import { THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME } from "../threads/thread-list-v2-row-appearance";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { ThreadRowLayoutLanes } from "./ThreadRowLayoutLanes";

const SAMPLE_ENVIRONMENT_ID = EnvironmentId.make("thread-rows-sample");
const SAMPLE_NOW = Date.parse("2026-01-02T12:00:00Z");
const HOUR = 3_600_000;

/**
 * The built-in sample threads: a working one with every item, a done one, and one with only a
 * project and a title.
 */
function useSampleContent() {
  const gt = useGT();
  const m = useMessages();
  const metrics = useThreadRowMetrics();
  // The working timer counts from the real clock, so it runs while the preview is open.
  const [workingSince] = useState(() => new Date(Date.now() - 4 * 60_000).toISOString());
  const title = gt("Add dynamic workflows to mobile", { $context: "sample thread title" });
  const full: ThreadRowItemContent = {
    environmentId: SAMPLE_ENVIRONMENT_ID,
    title,
    titleClassName: "text-base font-t3-medium text-foreground",
    project: {
      title: "t3code",
      projectIcon: { kind: "monogram", text: "T3", color: "blue" },
      workspaceRoot: null,
      faviconPath: null,
    },
    branch: "t3/mobile-workflows",
    issues: [{ displayKey: "#41" }, { displayKey: "#42" }],
    pr: presentThreadPr(
      {
        number: 18642,
        title,
        url: "https://example.com/pull/18642",
        baseRef: "main",
        headRef: "t3/mobile-workflows",
        state: "merged",
      },
      null,
      m,
    ),
    environmentLabel: gt("Studio Mac", { $context: "sample machine name" }),
    environmentMachine: "laptop",
    agents: {
      instance: {
        driverKind: ProviderDriverKind.make("codex"),
        displayName: "Codex",
        showBadge: false,
      },
      iconUrl: null,
      nameLabel: null,
    },
    subagents: 2,
    timeLabel: relativeTime(new Date(SAMPLE_NOW - 3 * HOUR).toISOString(), SAMPLE_NOW, m),
    metrics,
    tone: {
      text: "text-foreground-tertiary",
      icon: "accent-foreground-tertiary",
      mutedIcon: "accent-foreground-muted",
      time: "text-foreground-tertiary",
      providerSurfaceColor: undefined,
    },
  };
  const sparse: ThreadRowItemContent = {
    ...full,
    title: gt("Quick question about the sidebar", { $context: "sample thread title" }),
    branch: null,
    issues: undefined,
    pr: null,
    environmentLabel: null,
    agents: null,
    subagents: 0,
    timeLabel: relativeTime(new Date(SAMPLE_NOW - 48 * HOUR).toISOString(), SAMPLE_NOW, m),
  };
  const done: ThreadRowItemContent = {
    ...full,
    title: gt("Fix the flaky deploy check", { $context: "sample thread title" }),
    issues: undefined,
    pr: null,
    subagents: 0,
    timeLabel: relativeTime(new Date(SAMPLE_NOW - 26 * HOUR).toISOString(), SAMPLE_NOW, m),
  };
  const statusOf = (
    status: "working" | "ready",
    timerStartedAt: string | null,
  ): ThreadRowStatusValue | null => {
    const label = threadRowStatusLabel(status, { goalActive: false, unread: true });
    return label ? { kind: "run", label, timerStartedAt } : null;
  };
  const rows = [
    { key: "full", content: full, status: statusOf("working", workingSince) },
    { key: "done", content: done, status: statusOf("ready", null) },
    { key: "sparse", content: sparse, status: null },
  ];
  return { full, rows };
}

/** A pictured choice card, used for Row height and for an item's forms. */
function PictureChoice(props: {
  readonly label: string;
  readonly picture: ReactNode;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const body = (
    <>
      {props.picture}
      <View className="flex-row items-center gap-2 px-0.5">
        {props.selected ? (
          <View className="size-5 items-center justify-center rounded-full bg-primary">
            <SymbolView name="checkmark" size={12} tintColorClassName="accent-primary-foreground" />
          </View>
        ) : (
          <View className="size-5 rounded-full border-[1.5px] border-foreground-tertiary" />
        )}
        <Text
          className={cn(
            "shrink",
            props.selected
              ? "font-t3-bold text-foreground"
              : "font-t3-medium text-foreground-muted",
          )}
        >
          {props.label}
        </Text>
      </View>
    </>
  );

  if (Platform.OS === "android") {
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={props.label}
        accessibilityState={{ checked: props.selected, disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onPress}
        className="flex-1 active:opacity-80"
      >
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={22}
          blurRadius={22}
          refraction={0.2}
          rimColor={props.selected ? "rgba(0, 0, 0, 0)" : undefined}
          tintColor={
            props.selected
              ? isDark
                ? "rgba(32, 52, 96, 0.54)"
                : "rgba(224, 236, 255, 0.78)"
              : undefined
          }
          className="flex-1 justify-between gap-3 p-3"
        >
          {body}
          {props.selected ? (
            <View
              pointerEvents="none"
              className="rounded-[22px] border-2 border-primary"
              style={[StyleSheet.absoluteFill, { borderRadius: 22 }]}
            />
          ) : null}
        </GlassSurface>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "flex-1 justify-between gap-3 rounded-[22px] border-2 bg-grouped-card p-3 active:opacity-70",
        props.selected ? "border-primary" : "border-transparent",
      )}
    >
      {body}
    </Pressable>
  );
}

// Lines each sketched thread has: one full, one with only a title, one without a last line.
const SKETCH_ROWS = [
  { key: "full", lines: [true, true, true] },
  { key: "title-only", lines: [false, true, false] },
  { key: "no-last-line", lines: [true, true, false] },
] as const;
const SKETCH_LINES = ["project", "title", "details"] as const;
const SKETCH_LINE_WIDTHS = [40, 80, 60] as const;

function HeightSketch(props: { readonly sameHeight: boolean }) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  // Fit each thread drops a thread's empty lines; Same height keeps them as blank space.
  return (
    <View
      className={cn("gap-1 rounded-xl p-2", Platform.OS !== "android" && "bg-screen")}
      style={
        Platform.OS === "android"
          ? {
              backgroundColor: isDark ? "rgba(8, 12, 22, 0.38)" : "rgba(255, 255, 255, 0.48)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.08)",
            }
          : undefined
      }
    >
      {SKETCH_ROWS.map(({ key, lines }) => (
        <View
          key={key}
          className={cn(
            "gap-1 rounded-md px-2 py-[7px]",
            Platform.OS !== "android" && "bg-subtle",
          )}
          style={
            Platform.OS === "android"
              ? {
                  backgroundColor: isDark
                    ? "rgba(255, 255, 255, 0.08)"
                    : "rgba(15, 23, 42, 0.06)",
                }
              : undefined
          }
        >
          {SKETCH_LINES.map((name, line) =>
            lines[line] || props.sameHeight ? (
              <View
                key={name}
                className={cn(
                  "h-1 rounded-sm",
                  lines[line] &&
                    (line === 1 ? "bg-foreground-secondary" : "bg-foreground-tertiary"),
                )}
                style={{ width: `${SKETCH_LINE_WIDTHS[line]}%` }}
              />
            ) : null,
          )}
        </View>
      ))}
    </View>
  );
}

export function SettingsThreadRowsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const preferences = useAtomValue(mobilePreferencesAtom);
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const save = useAtomCommand(saveMobilePreferences);
  const sample = useSampleContent();
  const [dragging, setDragging] = useState(false);
  const [formKey, setFormKey] = useState<string | null>(null);
  const layout = resolveSidebarRowLayout(
    AsyncResult.isSuccess(preferences) ? (preferences.value.threadRowLayout ?? {}) : {},
    MOBILE_DEFAULT_STORED_LAYOUT,
  );
  // The thread list does not track terminals, so the preview leaves them out as the list does.
  const rowLayout = withoutSidebarRowItem(layout, "terminals");
  // Each edit reads the newest saved layout, so quick changes never undo one another.
  const edit = (change: (current: SidebarRowLayout) => SidebarRowLayout) => {
    void save({
      transform: (current) => ({
        threadRowLayout: storedSidebarRowLayout(
          change(
            resolveSidebarRowLayout(current.threadRowLayout ?? {}, MOBILE_DEFAULT_STORED_LAYOUT),
          ),
          MOBILE_DEFAULT_STORED_LAYOUT,
        ),
      }),
    });
  };
  const sameHeight = layout.keepLines.length > 0;
  const formItem = formKey ? findSidebarRowToken(layout, formKey) : null;
  const formToken = formItem?.token;
  const setSameHeight = (value: boolean) =>
    edit((current) =>
      setSidebarRowLineKept(setSidebarRowLineKept(current, "middle", value), "bottom", value),
    );

  return (
    <SettingsScreen title={gt("Thread rows")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        scrollEnabled={!dragging}
      >
        <SettingsSection
          title={gt("Preview", { $context: "sample of how thread rows look" })}
          trailing={
            <Text textRole="footnote" className="px-2 text-foreground-tertiary">
              {gt("Sample threads")}
            </Text>
          }
        >
          <View pointerEvents="none">
            {sample.rows.map(({ key, content, status }, index) => (
              <View
                key={key}
                className={cn(
                  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
                  index > 0 && "border-t border-border-subtle",
                )}
              >
                <ThreadRowLines
                  content={content}
                  layout={rowLayout}
                  status={
                    status ? (
                      <ThreadRowStatus
                        environmentId={content.environmentId}
                        selected={false}
                        value={status}
                      />
                    ) : undefined
                  }
                />
              </View>
            ))}
          </View>
        </SettingsSection>
        <SettingsSection
          title={gt("Layout", { $context: "arrangement of items in a thread row" })}
          trailing={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Add spacer")}
              disabled={!ready}
              onPress={() =>
                edit(
                  (current) =>
                    insertSidebarRowSpacer(current, "bottom", Number.POSITIVE_INFINITY).layout,
                )
              }
              className="-my-4 flex-row items-center gap-1 px-2 py-4 active:opacity-60"
              style={{ opacity: ready ? 1 : 0.4 }}
            >
              <SymbolView name="plus" size={14} tintColorClassName="accent-primary-text" />
              <Text className="font-t3-medium text-primary-text">
                {gt("Spacer", { $context: "flexible empty space in a layout" })}
              </Text>
            </Pressable>
          }
          footer={gt(
            "Touch and hold an item to drag it to another line, or to Hidden to hide it. Tap the title, Branch or Environment to change how it shows.",
          )}
        >
          <ThreadRowLayoutLanes
            layout={layout}
            disabled={!ready}
            edit={edit}
            sample={sample.full}
            onDragActiveChange={setDragging}
            onChooseForm={(token) => setFormKey(token.key)}
          />
        </SettingsSection>
        <View className="gap-2">
          <Text
            textRole="footnote"
            className={
              Platform.OS === "android"
                ? "px-4 font-t3-bold text-foreground"
                : "px-2 font-t3-medium text-foreground-muted"
            }
            style={
              Platform.OS === "android"
                ? {
                    textShadowColor: isDark
                      ? "rgba(0, 0, 0, 0.55)"
                      : "rgba(255, 255, 255, 0.85)",
                    textShadowOffset: { width: 0, height: 1 },
                    textShadowRadius: 4,
                  }
                : undefined
            }
          >
            {gt("Row height")}
          </Text>
          <View className="flex-row gap-2.5">
            <PictureChoice
              label={gt("Fit each thread")}
              picture={<HeightSketch sameHeight={false} />}
              selected={!sameHeight}
              disabled={!ready}
              onPress={() => setSameHeight(false)}
            />
            <PictureChoice
              label={gt("Same height", { $context: "every thread row has the same height" })}
              picture={<HeightSketch sameHeight />}
              selected={sameHeight}
              disabled={!ready}
              onPress={() => setSameHeight(true)}
            />
          </View>
        </View>
        {Platform.OS === "android" ? (
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="wallpaper"
            cornerRadius={999}
            blurRadius={20}
            refraction={0.2}
          >
            <Button
              label={gt("Reset to default")}
              tone="text"
              fullWidth
              disabled={!ready || isDefaultSidebarRowLayout(layout, MOBILE_DEFAULT_STORED_LAYOUT)}
              onPress={() => {
                void save({ threadRowLayout: {} });
              }}
            />
          </GlassSurface>
        ) : (
          <View className="rounded-full bg-grouped-card">
            <Button
              label={gt("Reset to default")}
              tone="text"
              fullWidth
              disabled={!ready || isDefaultSidebarRowLayout(layout, MOBILE_DEFAULT_STORED_LAYOUT)}
              onPress={() => {
                void save({ threadRowLayout: {} });
              }}
            />
          </View>
        )}
      </ScreenScrollView>
      {formToken?.form ? (
        <ItemFormSheet
          token={formToken}
          form={formToken.form}
          content={sample.full}
          disabled={!ready}
          onChoose={(form) =>
            edit((current) => setSidebarRowTokenForm(current, formToken.key, form))
          }
          onHide={
            // Every row needs its title, so it cannot be hidden.
            formItem?.line === "hidden" || formToken.id === "title"
              ? null
              : () => {
                  edit((current) =>
                    moveSidebarRowToken(current, formToken.key, "hidden", Number.POSITIVE_INFINITY),
                  );
                  setFormKey(null);
                }
          }
          onClose={() => setFormKey(null)}
        />
      ) : null}
    </SettingsScreen>
  );
}

// Icon only comes first, as it is the reason to open the sheet.
const FORM_ORDER: ReadonlyArray<SidebarRowItemForm> = ["compact", "wide", "truncate", "wrap"];

/** Icon only keeps a name, such as a computer's, off the thread list; Title can wrap or not. */
function ItemFormSheet(props: {
  readonly token: SidebarRowToken;
  readonly form: SidebarRowItemForm;
  readonly content: ThreadRowItemContent;
  readonly disabled: boolean;
  readonly onChoose: (form: SidebarRowItemForm) => void;
  /** Null when the item is already hidden. */
  readonly onHide: (() => void) | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const forms = FORM_ORDER.filter((form) => sidebarRowItemForms(props.token.id).includes(form));
  const formLabel = (form: SidebarRowItemForm) => {
    switch (form) {
      case "compact":
        return gt("Icon only");
      case "wide":
        return gt("Icon and name");
      case "truncate":
        return gt("One line", { $context: "thread title stays on one line" });
      case "wrap":
        return gt("Wrap to two lines", { $context: "thread title may wrap" });
    }
  };
  const name = m(
    SIDEBAR_ROW_ITEMS.find((item) => item.id === props.token.id)?.label ??
      SIDEBAR_ROW_ITEMS[0].label,
  );
  return (
    <Sheet title={gt("Show {item} as", { item: name })} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-2 pb-8"
      >
        <View className="flex-row gap-2.5">
          {forms.map((form) => (
            <PictureChoice
              key={form}
              label={formLabel(form)}
              picture={
                <View
                  className={cn(
                    "h-16 items-center justify-center overflow-hidden rounded-xl px-3",
                    Platform.OS !== "android" && "bg-screen",
                  )}
                  style={
                    Platform.OS === "android"
                      ? {
                          backgroundColor: isDark
                            ? "rgba(8, 12, 22, 0.38)"
                            : "rgba(255, 255, 255, 0.48)",
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: isDark
                            ? "rgba(255, 255, 255, 0.14)"
                            : "rgba(15, 23, 42, 0.08)",
                        }
                      : undefined
                  }
                >
                  <View
                    className={cn(
                      "max-w-full flex-row items-center",
                      props.token.id === "title" && "w-full",
                    )}
                  >
                    {props.token.id === "title" ? (
                      <View className="flex-1">
                        {threadRowItemNode({ ...props.token, form }, props.content)}
                      </View>
                    ) : (
                      threadRowItemNode({ ...props.token, form }, props.content)
                    )}
                  </View>
                </View>
              }
              selected={props.form === form}
              disabled={props.disabled}
              onPress={() => props.onChoose(form)}
            />
          ))}
        </View>
        {props.onHide ? (
          Platform.OS === "android" ? (
            <GlassSurface
              tuningGroup="controls"
              backdropChannel="wallpaper"
              cornerRadius={999}
              blurRadius={20}
              refraction={0.2}
            >
              <Button
                label={gt("Hide {item}", { item: name })}
                tone="text"
                fullWidth
                disabled={props.disabled}
                onPress={props.onHide}
              />
            </GlassSurface>
          ) : (
            <View className="rounded-full bg-grouped-card">
              <Button
                label={gt("Hide {item}", { item: name })}
                tone="text"
                fullWidth
                disabled={props.disabled}
                onPress={props.onHide}
              />
            </View>
          )
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
