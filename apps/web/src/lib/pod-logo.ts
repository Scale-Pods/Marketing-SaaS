/** The ScalePods mark, measured from public/brand/icon.png: a core with 8 dots around it and 15 around those. */
export const POD = { core: 26, dot: 12.4, inner: { count: 8, radius: 47, start: 0 }, outer: { count: 15, radius: 89, start: -6.2 } } as const;

export interface PodDot {
  x: number;
  y: number;
}

/** Rounded, so the server and the browser print the same numbers. */
export function podRing({ count, radius, start }: { count: number; radius: number; start: number }): PodDot[] {
  return Array.from({ length: count }, (_, i) => {
    const a = ((start + (i * 360) / count) * Math.PI) / 180;
    return { x: Math.round(radius * Math.cos(a) * 100) / 100, y: Math.round(radius * Math.sin(a) * 100) / 100 };
  });
}
