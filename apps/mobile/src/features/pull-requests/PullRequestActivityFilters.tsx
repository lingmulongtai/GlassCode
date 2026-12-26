import { useGT, plural, part } from "gt-react-native";
import { Pressable, View } from "react-native";

import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import type { ActivityFilter } from "@t3tools/client-runtime/pull-request-activity-filter";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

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
    { value: "all" as const, label: gt`All activity` },
    { value: "comments" as const, label: gt({ context: "activity filter" })`Comments` },
    { value: "commits" as const, label: gt({ context: "activity filter" })`Commits` },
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
          title={gt`Show in activity`}
          actions={[
            { id: "bots", title: gt`Bot comments`, state: value.bots ? "on" : "off" },
            {
              id: "resolved",
              title: gt`Resolved or dismissed`,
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
            accessibilityLabel={gt`${plural(
              { count: hiddenCount },
              {
                one: part`Filter activity, ${{ count: hiddenCount }} hidden`,
                other: part`Filter activity, ${{ count: hiddenCount }} hidden`,
              },
            )}`}
            accessibilityState={{ selected: hiddenCount > 0 }}
            hitSlop={6}
            className="min-h-[44px] min-w-[44px] flex-row items-center justify-center gap-1.5 active:opacity-60"
          >
            <Chip
              label={
                hiddenCount > 0
                  ? gt`${plural(
                      { count: hiddenCount },
                      {
                        one: part`${{ count: hiddenCount }} hidden`,
                        other: part`${{ count: hiddenCount }} hidden`,
                      },
                    )}`
                  : gt`Filters`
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
              ? gt({ context: "sort order" })`Newest`
              : gt({ context: "sort order" })`Oldest`
          }
          icon={value.newestFirst ? "arrow.down" : "arrow.up"}
          glass
          colorScheme={themeAppearance}
          accessibilityLabel={value.newestFirst ? gt`Newest first` : gt`Oldest first`}
          onPress={() => onChange({ ...value, newestFirst: !value.newestFirst })}
        />
      </View>
    </View>
  );
}
