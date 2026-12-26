import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  saveUsageAccess,
  type UsageAccessAgent,
  usageAccessAgentKeys,
  usageAccessAgents,
  type UsageAccessPrompt,
  usageAccessReadsLabel,
} from "@t3tools/client-runtime/state/usage-access";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { Platform, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { ProviderIcon } from "../../components/ProviderIcon";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProblemRow } from "../settings/components/ProblemRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { resolveUsageCardInitialReveal } from "./usageAccessCardMotion";

const USAGE_CARD_REVEAL_SPRING = {
  damping: 26,
  stiffness: 280,
  mass: 0.9,
  overshootClamping: true,
  energyThreshold: 4e-3,
  reduceMotion: ReduceMotion.Never,
} as const;
/** Asks before T3 reads an agent's usage files or sign-in. It stays until every agent is answered. */
export function UsageAccessCard({ prompts }: { readonly prompts: readonly UsageAccessPrompt[] }) {
  const gt = useGT();
  const messages = useMessages();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const isAndroid = Platform.OS === "android";
  const initialReveal = resolveUsageCardInitialReveal({
    isAndroid,
    reducedMotion: reduceMotion,
  });
  const revealOpacity = useSharedValue(initialReveal.opacity);
  const revealTranslateY = useSharedValue(initialReveal.translateY);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveals the Usage access card smoothly on Android mount without a blank opacity-0 frame
  useLayoutEffect(() => {
    if (!isAndroid) return;
    pulseNativeGlassBackdrop(scaleAnimationDuration(360, animationSpeed));
    revealOpacity.set(
      withTiming(1, {
        duration: scaleAnimationDuration(reduceMotion ? 130 : 170, animationSpeed),
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.Never,
      }),
    );
    if (reduceMotion) {
      revealTranslateY.set(0);
    } else {
      revealTranslateY.set(
        withSpring(0, scaleSpringConfig(USAGE_CARD_REVEAL_SPRING, animationSpeed)),
      );
    }
    return () => {
      cancelAnimation(revealOpacity);
      cancelAnimation(revealTranslateY);
    };
  }, [animationSpeed, isAndroid, reduceMotion, revealOpacity, revealTranslateY]);

  const revealStyle = useAnimatedStyle(() => ({
    opacity: revealOpacity.value,
    transform: [{ translateY: revealTranslateY.value }],
  }));
  const mutateProviderInstance = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
    reportDefect: false,
  });
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const [declined, setDeclined] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const agents = usageAccessAgents(prompts, providersByEnvironment);
  const isDeclined = (agent: UsageAccessAgent) =>
    usageAccessAgentKeys(agent).some((key) => declined.has(key));
  const allowed = agents.filter((agent) => !isDeclined(agent));

  const setAllowed = (agent: UsageAccessAgent, allow: boolean) =>
    setDeclined((current) => {
      const next = new Set(current);
      for (const key of usageAccessAgentKeys(agent)) {
        if (allow) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  const answer = async (allowSelected: boolean) => {
    setSaving(true);
    setError(null);
    const failure = await saveUsageAccess(
      prompts,
      (prompt) => allowSelected && allowed.some((agent) => agent.prompts.includes(prompt)),
      (environmentId) => appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)),
      mutateProviderInstance,
    );
    setSaving(false);
    if (failure === null) return;
    const { cause } = failure;
    setError(
      cause instanceof Error
        ? (errorDisplayMessage(cause, messages) ?? cause.message)
        : gt`The environment's settings haven't loaded yet.`,
    );
  };

  return (
    <Animated.View
      collapsable={false}
      className="w-full max-w-[540px] self-center"
      style={isAndroid ? revealStyle : undefined}
    >
      <EmptyState
        variant="plain"
        title={gt`Show agent usage?`}
        detail={gt`Pick the agents whose usage GlassCode may read.`}
      />
      <View className="gap-5">
        <SettingsSection separated footer={gt`You can change this in Settings → Providers.`}>
          {agents.map((agent) => (
            <ListRowLayout
              key={agent.key}
              leading={<ProviderIcon provider={agent.driver} iconUrl={agent.iconUrl} size={20} />}
              label={agent.name}
              description={usageAccessReadsLabel(agent.driver, messages)}
              oneLine
              disabled={saving}
              accessory={
                <ThemedSwitch
                  accessibilityLabel={agent.name}
                  disabled={saving}
                  style={{ alignSelf: "center" }}
                  value={!isDeclined(agent)}
                  onValueChange={(allow) => setAllowed(agent, allow)}
                />
              }
            />
          ))}
        </SettingsSection>
        {error === null ? null : (
          <SettingsSection>
            <ProblemRow title={gt`Could not save usage access`} reason={error} />
          </SettingsSection>
        )}
        <View className="flex-row gap-2.5">
          <View className="min-w-0 flex-1">
            <Button
              label={gt`Don't allow`}
              fullWidth
              disabled={saving}
              onPress={() => void answer(false)}
            />
          </View>
          <View className="min-w-0 flex-1">
            <Button
              label={gt`Allow`}
              tone="primary"
              fullWidth
              loading={saving}
              disabled={allowed.length === 0}
              onPress={() => void answer(true)}
            />
          </View>
        </View>
      </View>
    </Animated.View>
  );
}
