import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

import { cn } from "../../lib/cn";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { AppText as Text } from "./AppText";
import { SkeletonBar, useSkeletonShimmer } from "./GlassSkeletonBar";
import { GlassSurface } from "./GlassSurface";

function GlassSkeletonHeader({
  title,
  detail,
  children,
  showSpinner = true,
}: {
  readonly title?: string;
  readonly detail?: string;
  readonly children?: ReactNode;
  readonly showSpinner?: boolean;
}) {
  const hasHeading = Boolean(title) || children !== undefined;
  if (!showSpinner && !hasHeading && !detail) return null;
  return (
    <View className="items-center gap-2 pb-1">
      {showSpinner || hasHeading ? (
        <View className="flex-row items-center justify-center gap-2.5">
          {showSpinner ? <AppActivityIndicator size="small" /> : null}
          {hasHeading ? (
            <Text textRole="headline" className="text-center font-t3-semibold text-foreground">
              {children ?? title}
            </Text>
          ) : null}
        </View>
      ) : null}
      {detail ? (
        <Text textRole="footnote" className="max-w-[320px] text-center text-foreground-secondary">
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

const THREAD_SKELETON_WIDTHS: ReadonlyArray<readonly [ViewStyle["width"], ViewStyle["width"]]> = [
  ["78%", "52%"],
  ["68%", "44%"],
  ["84%", "58%"],
];

export function GlassThreadListSkeleton({
  title,
  detail,
  count = 3,
}: {
  readonly title?: string;
  readonly detail?: string;
  readonly count?: number;
}) {
  const shimmer = useSkeletonShimmer();
  return (
    <View className="w-full gap-3">
      <GlassSkeletonHeader title={title} detail={detail} />
      <View className="gap-2.5">
        {Array.from({ length: count }, (_, index) => {
          const [titleWidth, metaWidth] = THREAD_SKELETON_WIDTHS[
            index % THREAD_SKELETON_WIDTHS.length
          ] ?? ["74%", "48%"];
          const basePhase = index * 2;
          return (
            <GlassSurface
              key={index}
              tuningGroup="containers"
              backdropChannel="wallpaper"
              cornerRadius={22}
              className="gap-2.5 px-4 py-3.5"
            >
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-row items-center gap-2">
                  <SkeletonBar
                    width={16}
                    height={16}
                    radius={5}
                    strong
                    shimmer={shimmer}
                    phase={basePhase}
                  />
                  <SkeletonBar
                    width={88}
                    height={11}
                    radius={5}
                    shimmer={shimmer}
                    phase={basePhase}
                  />
                </View>
                <SkeletonBar
                  width={42}
                  height={10}
                  radius={5}
                  shimmer={shimmer}
                  phase={basePhase + 1}
                />
              </View>
              <SkeletonBar
                width={titleWidth}
                height={15}
                radius={7}
                strong
                shimmer={shimmer}
                phase={basePhase + 1}
              />
              <View className="flex-row items-center justify-between gap-2 pt-0.5">
                <View className="flex-row items-center gap-1.5">
                  <SkeletonBar
                    width={metaWidth}
                    height={11}
                    radius={5}
                    shimmer={shimmer}
                    phase={basePhase + 2}
                  />
                </View>
                <SkeletonBar
                  width={64}
                  height={18}
                  radius={9}
                  shimmer={shimmer}
                  phase={basePhase + 2}
                />
              </View>
            </GlassSurface>
          );
        })}
      </View>
    </View>
  );
}

export function GlassChatFeedSkeleton({
  message,
  topInset = 0,
  bottomInset = 0,
  horizontalPadding = 16,
}: {
  readonly message?: string;
  readonly topInset?: number;
  readonly bottomInset?: number;
  readonly horizontalPadding?: number;
}) {
  return (
    <View
      className="flex-1 items-center justify-center gap-3"
      style={{
        paddingTop: topInset + 16,
        paddingBottom: bottomInset + 24,
        paddingHorizontal: horizontalPadding,
      }}
    >
      <AppActivityIndicator size="large" />
      {message ? (
        <Text textRole="headline" className="text-center font-t3-semibold text-foreground">
          {message}
        </Text>
      ) : null}
    </View>
  );
}

export function GlassGitHubDashboardSkeleton({ message }: { readonly message?: string }) {
  const shimmer = useSkeletonShimmer();
  return (
    <View className="gap-4">
      <GlassSkeletonHeader title={message} />
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        className="gap-3.5 p-4"
      >
        <View className="flex-row items-center gap-3.5">
          <SkeletonBar width={56} height={56} radius={28} strong shimmer={shimmer} phase={0} />
          <View className="min-w-0 flex-1 gap-2">
            <SkeletonBar width="48%" height={16} radius={7} strong shimmer={shimmer} phase={0} />
            <SkeletonBar width="32%" height={12} radius={6} shimmer={shimmer} phase={1} />
          </View>
        </View>
        <SkeletonBar width="85%" height={12} radius={6} shimmer={shimmer} phase={1} />
        <SkeletonBar width="60%" height={12} radius={6} shimmer={shimmer} phase={2} />
      </GlassSurface>

      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        className="gap-3.5 p-4"
      >
        <SkeletonBar width={116} height={15} radius={7} strong shimmer={shimmer} phase={2} />
        <View className="flex-row justify-between gap-3">
          {Array.from({ length: 4 }, (_, index) => (
            <View key={index} className="min-w-0 flex-1 gap-2">
              <SkeletonBar
                width="72%"
                height={20}
                radius={7}
                strong
                shimmer={shimmer}
                phase={3 + index}
              />
              <SkeletonBar width="88%" height={11} radius={5} shimmer={shimmer} phase={4 + index} />
            </View>
          ))}
        </View>
      </GlassSurface>

      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        className="gap-3 p-4"
      >
        <View className="flex-row items-center justify-between">
          <SkeletonBar width={148} height={15} radius={7} strong shimmer={shimmer} phase={5} />
          <SkeletonBar width={74} height={12} radius={6} shimmer={shimmer} phase={5} />
        </View>
        <SkeletonBar width="100%" height={92} radius={16} shimmer={shimmer} phase={6} />
      </GlassSurface>
    </View>
  );
}

export function GlassUsageSkeleton({ message }: { readonly message?: string }) {
  const shimmer = useSkeletonShimmer();
  return (
    <View className="gap-4">
      <GlassSkeletonHeader title={message} />
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        className="gap-3.5 p-4"
      >
        <View className="flex-row items-center justify-between">
          <SkeletonBar width={132} height={16} radius={7} strong shimmer={shimmer} phase={0} />
          <SkeletonBar width={68} height={14} radius={6} shimmer={shimmer} phase={1} />
        </View>
        <SkeletonBar width="100%" height={124} radius={16} shimmer={shimmer} phase={1} />
      </GlassSurface>
      {Array.from({ length: 2 }, (_, index) => {
        const basePhase = 2 + index * 2;
        return (
          <GlassSurface
            key={index}
            tuningGroup="containers"
            backdropChannel="wallpaper"
            cornerRadius={24}
            className="gap-3 p-4"
          >
            <View className="flex-row items-center justify-between">
              <SkeletonBar
                width={118}
                height={15}
                radius={7}
                strong
                shimmer={shimmer}
                phase={basePhase}
              />
              <SkeletonBar width={54} height={13} radius={6} shimmer={shimmer} phase={basePhase} />
            </View>
            <SkeletonBar
              width="100%"
              height={10}
              radius={5}
              strong
              shimmer={shimmer}
              phase={basePhase + 1}
            />
            <SkeletonBar
              width="46%"
              height={11}
              radius={5}
              shimmer={shimmer}
              phase={basePhase + 2}
            />
          </GlassSurface>
        );
      })}
    </View>
  );
}

const LIST_SKELETON_WIDTHS: ReadonlyArray<readonly [ViewStyle["width"], ViewStyle["width"]]> = [
  ["64%", "42%"],
  ["78%", "52%"],
  ["56%", "38%"],
  ["72%", "48%"],
];

export function GlassListSkeleton({
  message,
  children,
  count = 4,
  className,
  showSpinner = true,
}: {
  readonly message?: string;
  readonly children?: ReactNode;
  readonly count?: number;
  readonly className?: string;
  readonly showSpinner?: boolean;
}) {
  const shimmer = useSkeletonShimmer();
  return (
    <View className={cn("w-full gap-4", className)}>
      <GlassSkeletonHeader title={message} showSpinner={showSpinner}>
        {children}
      </GlassSkeletonHeader>
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        className="gap-4 p-4"
      >
        {Array.from({ length: count }, (_, index) => {
          const [primaryWidth, secondaryWidth] = LIST_SKELETON_WIDTHS[
            index % LIST_SKELETON_WIDTHS.length
          ] ?? ["68%", "44%"];
          return (
            <View key={index} className="flex-row items-center gap-3">
              <SkeletonBar
                width={28}
                height={28}
                radius={10}
                strong
                shimmer={shimmer}
                phase={index}
              />
              <View className="min-w-0 flex-1 gap-1.5">
                <SkeletonBar
                  width={primaryWidth}
                  height={14}
                  radius={6}
                  strong
                  shimmer={shimmer}
                  phase={index}
                />
                <SkeletonBar
                  width={secondaryWidth}
                  height={11}
                  radius={5}
                  shimmer={shimmer}
                  phase={index + 1}
                />
              </View>
            </View>
          );
        })}
      </GlassSurface>
    </View>
  );
}
