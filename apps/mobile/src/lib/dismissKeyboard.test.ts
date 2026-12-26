import { describe, expect, it, vi } from "vite-plus/test";

import { dismissKeyboardWithDriver, type BlurtableInput } from "./dismissKeyboardCore";

describe("dismissKeyboardWithDriver", () => {
  it("calls KeyboardController.dismiss before blurring the focused input and calling Keyboard.dismiss", () => {
    const order: string[] = [];
    const inputRef: { readonly current: BlurtableInput | null } = {
      current: {
        blur: () => {
          order.push("blur");
        },
      },
    };
    const dismissController = vi.fn((options: { readonly animated: boolean }) => {
      order.push(`controller:${String(options.animated)}`);
      return Promise.resolve();
    });
    const dismissKeyboard = vi.fn(() => {
      order.push("keyboard");
    });

    dismissKeyboardWithDriver(inputRef, { dismissController, dismissKeyboard });

    expect(order).toEqual(["controller:true", "blur", "keyboard"]);
    expect(dismissController).toHaveBeenCalledWith({ animated: true });
    expect(dismissKeyboard).toHaveBeenCalledTimes(1);
  });

  it("handles null, undefined, and detached input refs without throwing", () => {
    const dismissController = vi.fn();
    const dismissKeyboard = vi.fn();

    expect(() =>
      dismissKeyboardWithDriver(undefined, { dismissController, dismissKeyboard }),
    ).not.toThrow();
    expect(() =>
      dismissKeyboardWithDriver(null, { dismissController, dismissKeyboard }),
    ).not.toThrow();
    expect(() =>
      dismissKeyboardWithDriver({ current: null }, { dismissController, dismissKeyboard }),
    ).not.toThrow();

    expect(dismissController).toHaveBeenCalledTimes(3);
    expect(dismissKeyboard).toHaveBeenCalledTimes(3);
  });

  it("continues dismissing when blur throws, controller throws, or controller rejects", async () => {
    const order: string[] = [];
    const throwingRef: { readonly current: BlurtableInput | null } = {
      current: {
        blur: () => {
          order.push("blur-throw");
          throw new Error("detached native node");
        },
      },
    };

    expect(() =>
      dismissKeyboardWithDriver(throwingRef, {
        dismissController: () => {
          order.push("controller-throw");
          throw new Error("controller unavailable");
        },
        dismissKeyboard: () => {
          order.push("keyboard-throw");
          throw new Error("keyboard unavailable");
        },
      }),
    ).not.toThrow();
    expect(order).toEqual(["controller-throw", "blur-throw", "keyboard-throw"]);

    const rejectionOrder: string[] = [];
    dismissKeyboardWithDriver(
      {
        current: {
          blur: () => {
            rejectionOrder.push("blur");
          },
        },
      },
      {
        dismissController: () => {
          rejectionOrder.push("controller-reject");
          return Promise.reject(new Error("animated dismiss cancelled"));
        },
        dismissKeyboard: () => {
          rejectionOrder.push("keyboard");
        },
      },
    );
    await Promise.resolve();
    expect(rejectionOrder).toEqual(["controller-reject", "blur", "keyboard"]);
  });
});
