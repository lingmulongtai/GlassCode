import type { RefObject } from "react";
import { Keyboard, type TextInputInstance } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";

import { dismissKeyboardWithDriver, type DismissKeyboardDriver } from "./dismissKeyboardCore";

const NATIVE_DRIVER: DismissKeyboardDriver = {
  dismissController: (options) => KeyboardController.dismiss(options),
  dismissKeyboard: () => Keyboard.dismiss(),
};

/**
 * Reliably dismisses the soft keyboard across Android Fabric and iOS, even when the focused
 * TextInput is unmounted in the same React commit.
 */
export function dismissKeyboardSafely(
  inputRef?: RefObject<TextInputInstance | null> | null,
  driver: DismissKeyboardDriver = NATIVE_DRIVER,
): void {
  dismissKeyboardWithDriver(inputRef, driver);
}
