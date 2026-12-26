import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  AntigravityDiagnosticCheck,
  AntigravityDiagnosticCheckId,
  ServerGetAntigravityDiagnosticsResult,
} from "@t3tools/contracts/server";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { PickerGlassCard } from "../../components/ui/PickerGlassCard";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

function checkTitle(id: AntigravityDiagnosticCheckId, gt: ReturnType<typeof useGT>): string {
  switch (id) {
    case "agy_cli":
      return gt`Antigravity CLI (agy)`;
    case "auto_mode":
      return gt`Auto permission mode`;
    case "browser_helper":
      return gt`Browser helper (Node.js)`;
    case "chrome_devtools_mcp":
      return "chrome-devtools-mcp";
    case "chrome_remote_debugging":
      return gt`Chrome remote debugging`;
  }
}

function statusIcon(status: AntigravityDiagnosticCheck["status"]): {
  readonly icon: AppSymbolName;
  readonly tintClassName: string;
} {
  switch (status) {
    case "ready":
      return { icon: "checkmark.circle.fill", tintClassName: "accent-success-foreground" };
    case "warning":
      return { icon: "exclamationmark.triangle", tintClassName: "accent-warning-foreground" };
    case "missing":
      return { icon: "xmark.circle.fill", tintClassName: "accent-danger-foreground" };
  }
}

export function AntigravityDiagnosticsCard(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd?: string | null | undefined;
  readonly embedded?: boolean;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery<ServerGetAntigravityDiagnosticsResult, unknown>(
    serverEnvironment.antigravityDiagnostics({
      environmentId: props.environmentId,
      input: {
        instanceId: props.instanceId,
        ...(props.cwd ? { cwd: props.cwd } : {}),
      },
    }),
  );

  const data = query.data;
  const summaryLabel =
    data?.summary === "ready"
      ? gt`Ready`
      : data?.summary === "partial"
        ? gt`Needs setup`
        : data?.summary === "not_ready"
          ? gt`Not ready`
          : query.isPending
            ? gt`Checking…`
            : gt`Unavailable`;

  const body = (
    <View className="gap-2.5 px-4 py-3">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <SymbolView
            name="globe"
            size={15}
            tintColorClassName="accent-primary"
            type="monochrome"
          />
          <Text className="font-t3-semibold text-sm text-foreground" numberOfLines={1}>
            <T>Antigravity /browser readiness</T>
          </Text>
        </View>
        <View className="flex-row items-center gap-2">
          <View
            className={cn(
              "rounded-full px-2 py-0.5",
              data?.summary === "ready"
                ? "bg-success/16"
                : data?.summary === "not_ready"
                  ? "bg-danger/16"
                  : "bg-warning/16",
            )}
          >
            <Text
              className={cn(
                "font-t3-semibold text-2xs",
                data?.summary === "ready"
                  ? "text-success-foreground"
                  : data?.summary === "not_ready"
                    ? "text-danger-foreground"
                    : "text-warning-foreground",
              )}
            >
              {summaryLabel}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Recheck Antigravity readiness`}
            disabled={query.isPending}
            onPress={() => {
              void Haptics.selectionAsync();
              query.refresh();
            }}
            className="rounded-full p-1 active:opacity-60"
          >
            <SymbolView
              name="arrow.clockwise"
              size={14}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        </View>
      </View>

      {query.error !== null ? (
        <Text className="text-xs text-danger-foreground">{String(query.error)}</Text>
      ) : data == null ? (
        <Text className="text-xs text-foreground-muted">
          <T>Checking agy version, Auto mode, and Chrome DevTools…</T>
        </Text>
      ) : (
        <View className="gap-2">
          {data.checks.map((check) => {
            const visual = statusIcon(check.status);
            return (
              <View key={check.id} className="flex-row items-start gap-2">
                <View className="pt-0.5">
                  <SymbolView
                    name={visual.icon}
                    size={13}
                    tintColorClassName={visual.tintClassName}
                    type="monochrome"
                  />
                </View>
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="font-t3-medium text-xs text-foreground">
                    {checkTitle(check.id, gt)}
                  </Text>
                  <Text className="text-2xs text-foreground-muted">{check.detail}</Text>
                </View>
              </View>
            );
          })}

          {!data.chromeRemoteDebuggingReady ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Copy Chrome remote debugging URL`}
              onPress={() => copyTextWithHaptic(data.chromeRemoteDebuggingUrl)}
              className="mt-1 flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card/40 px-3 py-2 active:opacity-70"
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="font-t3-medium text-2xs text-foreground-secondary">
                  <T>Enable remote debugging on the host Chrome</T>
                </Text>
                <Text className="font-mono text-2xs text-foreground" numberOfLines={1}>
                  {data.chromeRemoteDebuggingUrl}
                </Text>
              </View>
              <SymbolView
                name="doc.on.doc"
                size={13}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );

  if (props.embedded) {
    return body;
  }
  return <PickerGlassCard>{body}</PickerGlassCard>;
}
