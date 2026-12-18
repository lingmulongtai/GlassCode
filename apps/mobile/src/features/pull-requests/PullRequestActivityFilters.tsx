import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { ActivityFilter } from "./pullRequestActivityFilter";

export function PullRequestActivityFilters({
  value,
  onChange,
  hiddenCount,
}: {
  readonly value: ActivityFilter;
  readonly onChange: (value: ActivityFilter) => void;
  readonly hiddenCount: number;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const kindOptions = [
    { value: "all" as const, label: gt("All activity") },
    { value: "comments" as const, label: gt("Comments", { $context: "activity filter" }) },
    { value: "commits" as const, label: gt("Commits", { $context: "activity filter" }) },
  ];

  return (
    <View className="mb-4 flex-row flex-wrap items-center justify-between gap-2.5">
      <View className="min-w-[240px] max-w-[360px] flex-1" style={{ overflow: "visible" }}>
        <SegmentedControl
          options={kindOptions}
          selected={value.kind}
          onSelect={(kind) => onChange({ ...value, kind })}
          size="compact"
          role="tab"
        />
      </View>
      <View className="flex-row items-center gap-2">
        <Menu
          title={gt("Show in activity")}
          actions={[
            { id: "bots", title: gt("Bot comments"), state: value.bots ? "on" : "off" },
            {
              id: "resolved",
              title: gt("Resolved or dismissed"),
              state: value.resolved ? "on" : "off",
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === "bots" || event === "resolved")
              onChange({ ...value, [event]: !value[event] });
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt(
              "{count, plural, one {Filter activity, {count} hidden} other {Filter activity, {count} hidden}}",
              { count: hiddenCount },
            )}
            accessibilityState={{ selected: hiddenCount > 0 }}
            hitSlop={6}
          >
            <Chip
              label={
                hiddenCount > 0
                  ? gt("{count, plural, one {{count} hidden} other {{count} hidden}}", {
                      count: hiddenCount,
                    })
                  : gt("Filters")
              }
              icon="line.3.horizontal.decrease"
              selected={hiddenCount > 0}
              glass
              colorScheme={themeAppearance}
            />
          </Pressable>
        </Menu>
        <Chip
          label={
            value.newestFirst
              ? gt("Newest", { $context: "sort order" })
              : gt("Oldest", { $context: "sort order" })
          }
          icon={value.newestFirst ? "arrow.down" : "arrow.up"}
          glass
          colorScheme={themeAppearance}
          accessibilityLabel={value.newestFirst ? gt("Newest first") : gt("Oldest first")}
          onPress={() => onChange({ ...value, newestFirst: !value.newestFirst })}
        />
      </View>
    </View>
  );
}
