import {
  cancelAnimation,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { ThreebotTapMotionKind } from "./threebotPhysics";

export interface ThreebotReactionMotionValues {
  readonly squishX: SharedValue<number>;
  readonly squishY: SharedValue<number>;
  readonly hopY: SharedValue<number>;
  readonly rotateDeg: SharedValue<number>;
}

/**
 * Plays a brief, one-shot expressive micro-motion (zero idle loops, zero `withRepeat`) paired
 * with the companion's randomized tap facial expression.
 */
export function triggerThreebotTapMotion(
  motion: ThreebotTapMotionKind,
  values: ThreebotReactionMotionValues,
): void {
  const { squishX, squishY, hopY, rotateDeg } = values;
  cancelAnimation(squishX);
  cancelAnimation(squishY);
  cancelAnimation(hopY);
  cancelAnimation(rotateDeg);

  const settleSpring = { damping: 12, stiffness: 250 };
  const crispSpring = { damping: 14, stiffness: 300 };

  switch (motion) {
    case "squish":
      squishX.set(withSequence(withTiming(1.16, { duration: 85 }), withSpring(1, settleSpring)));
      squishY.set(withSequence(withTiming(0.84, { duration: 85 }), withSpring(1, settleSpring)));
      hopY.set(withSpring(0, crispSpring));
      rotateDeg.set(withSpring(0, crispSpring));
      break;
    case "hop":
      squishX.set(
        withSequence(
          withTiming(1.12, { duration: 65 }),
          withTiming(0.92, { duration: 110 }),
          withSpring(1, settleSpring),
        ),
      );
      squishY.set(
        withSequence(
          withTiming(0.88, { duration: 65 }),
          withTiming(1.1, { duration: 110 }),
          withSpring(1, settleSpring),
        ),
      );
      hopY.set(
        withSequence(
          withTiming(3, { duration: 60 }),
          withTiming(-14, { duration: 130 }),
          withSpring(0, settleSpring),
        ),
      );
      rotateDeg.set(withSpring(0, crispSpring));
      break;
    case "double_hop":
      squishX.set(
        withSequence(
          withTiming(1.1, { duration: 60 }),
          withTiming(0.94, { duration: 90 }),
          withTiming(1.08, { duration: 70 }),
          withSpring(1, settleSpring),
        ),
      );
      squishY.set(
        withSequence(
          withTiming(0.9, { duration: 60 }),
          withTiming(1.08, { duration: 90 }),
          withTiming(0.92, { duration: 70 }),
          withSpring(1, settleSpring),
        ),
      );
      hopY.set(
        withSequence(
          withTiming(-11, { duration: 110 }),
          withTiming(0, { duration: 90 }),
          withTiming(-8, { duration: 95 }),
          withSpring(0, crispSpring),
        ),
      );
      rotateDeg.set(withSpring(0, crispSpring));
      break;
    case "tilt_left":
      squishX.set(withSequence(withTiming(1.08, { duration: 80 }), withSpring(1, settleSpring)));
      squishY.set(withSequence(withTiming(0.93, { duration: 80 }), withSpring(1, settleSpring)));
      hopY.set(withSequence(withTiming(-4, { duration: 90 }), withSpring(0, crispSpring)));
      rotateDeg.set(
        withSequence(
          withTiming(-13, { duration: 110 }),
          withSpring(0, { damping: 10, stiffness: 220 }),
        ),
      );
      break;
    case "tilt_right":
      squishX.set(withSequence(withTiming(1.06, { duration: 80 }), withSpring(1, settleSpring)));
      squishY.set(withSequence(withTiming(0.95, { duration: 80 }), withSpring(1, settleSpring)));
      hopY.set(withSequence(withTiming(-3, { duration: 90 }), withSpring(0, crispSpring)));
      rotateDeg.set(
        withSequence(
          withTiming(13, { duration: 110 }),
          withSpring(0, { damping: 10, stiffness: 220 }),
        ),
      );
      break;
    case "pop":
      squishX.set(
        withSequence(
          withTiming(0.88, { duration: 60 }),
          withTiming(1.16, { duration: 100 }),
          withSpring(1, settleSpring),
        ),
      );
      squishY.set(
        withSequence(
          withTiming(1.16, { duration: 60 }),
          withTiming(0.9, { duration: 100 }),
          withSpring(1, settleSpring),
        ),
      );
      hopY.set(withSequence(withTiming(-10, { duration: 95 }), withSpring(0, crispSpring)));
      rotateDeg.set(withSpring(0, crispSpring));
      break;
    case "pulse":
      squishX.set(
        withSequence(
          withTiming(1.14, { duration: 110 }),
          withTiming(0.96, { duration: 90 }),
          withTiming(1.08, { duration: 90 }),
          withSpring(1, settleSpring),
        ),
      );
      squishY.set(
        withSequence(
          withTiming(1.14, { duration: 110 }),
          withTiming(0.96, { duration: 90 }),
          withTiming(1.08, { duration: 90 }),
          withSpring(1, settleSpring),
        ),
      );
      hopY.set(withSequence(withTiming(-5, { duration: 120 }), withSpring(0, crispSpring)));
      rotateDeg.set(withSpring(0, crispSpring));
      break;
    case "wiggle":
      squishX.set(withSequence(withTiming(1.09, { duration: 85 }), withSpring(1, settleSpring)));
      squishY.set(withSequence(withTiming(0.92, { duration: 85 }), withSpring(1, settleSpring)));
      hopY.set(withSpring(0, crispSpring));
      rotateDeg.set(
        withSequence(
          withTiming(-10, { duration: 75 }),
          withTiming(10, { duration: 90 }),
          withTiming(-6, { duration: 80 }),
          withSpring(0, crispSpring),
        ),
      );
      break;
  }
}
