export interface BlurtableInput {
  readonly blur: () => void;
}

export interface DismissKeyboardDriver {
  readonly dismissController?: (options: { readonly animated: boolean }) => unknown;
  readonly dismissKeyboard?: () => void;
}

/**
 * Dismisses KeyboardController before blurring so Android's FocusedInputHolder still has the
 * windowToken, then blurs and calls Keyboard.dismiss as a fallback if the input unmounts.
 */
export function dismissKeyboardWithDriver(
  inputRef: { readonly current: BlurtableInput | null } | null | undefined,
  driver: DismissKeyboardDriver,
): void {
  try {
    const dismissal = driver.dismissController?.({ animated: true });
    if (
      dismissal !== null &&
      typeof dismissal === "object" &&
      "catch" in dismissal &&
      typeof dismissal.catch === "function"
    ) {
      void dismissal.catch(() => undefined);
    }
  } catch {
    // Fallback when native KeyboardController is unavailable (e.g. unit tests).
  }
  try {
    inputRef?.current?.blur();
  } catch {
    // Ignore blur errors if the native node has already detached.
  }
  try {
    driver.dismissKeyboard?.();
  } catch {
    // Best-effort fallback.
  }
}
