export type MotionRect = { left: number; top: number; width: number; height: number };

export function flipTransform(rect: MotionRect, target: MotionRect): string {
  const translateX = clean(rect.left - target.left);
  const translateY = clean(rect.top - target.top);
  const scaleX = clean(rect.width / target.width);
  const scaleY = clean(rect.height / target.height);
  return `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
}

export function normalMotionKeyframes(from: MotionRect, target: MotionRect): Keyframe[] {
  return [
    { transform: flipTransform(from, target), opacity: 1 },
    { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
  ];
}

export function closingMotionKeyframes(from: MotionRect, to: MotionRect, target: MotionRect): Keyframe[] {
  return [
    { transform: flipTransform(from, target), opacity: 1 },
    { transform: flipTransform(to, target), opacity: 1 },
  ];
}

function clean(value: number): number {
  return Object.is(value, -0) ? 0 : Number(value.toFixed(6));
}
