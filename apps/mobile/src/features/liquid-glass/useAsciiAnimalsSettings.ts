import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import {
  normalizeAsciiAnimalsSettings,
  type AsciiAnimalsSettings,
} from "../../lib/asciiAnimalsBackground";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useAsciiAnimalsSettings() {
  const result = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const isReady = AsyncResult.isSuccess(result);
  const settings = normalizeAsciiAnimalsSettings(isReady ? result.value.asciiAnimals : undefined);
  const update = (patch: Partial<AsciiAnimalsSettings>) => {
    void savePreferences({ asciiAnimals: { ...settings, ...patch } });
  };
  return { isReady, settings, update } as const;
}
