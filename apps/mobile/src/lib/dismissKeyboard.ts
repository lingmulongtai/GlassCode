import type { RefObject } from "react";
import { Keyboard, type TextInputInstance } from "react-native";

import { dismissKeyboardWithDriver, type DismissKeyboardDriver } from "./dismissKeyboardCore";

const DEFAULT_DRIVER: DismissKeyboardDriver = {
  dismissKeyboard: () => Keyboard?.dismiss?.(),
};

/**
 * Reliably dismisses the soft keyboard across Android Fabric and iOS, even when the focused
 * TextInput is unmounted in the same React commit.
 */
export function dismissKeyboardSafely(
  inputRef?: RefObject<TextInputInstance | null> | null,
  driver: DismissKeyboardDriver = DEFAULT_DRIVER,
): void {
  dismissKeyboardWithDriver(inputRef, driver);
}
