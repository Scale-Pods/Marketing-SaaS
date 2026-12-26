"use client";

import { useSyncExternalStore } from "react";

/** How many page skeletons are on screen: the progress line and the background follow it. */
let showing = 0;
const listeners = new Set<() => void>();

function change(by: number) {
  showing += by;
  listeners.forEach((l) => l());
}

/** Call when a skeleton appears; call the returned function when it goes. */
export function skeletonShown(): () => void {
  change(1);
  return () => change(-1);
}

export function isPageLoading(): boolean {
  return showing > 0;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePageLoading(): boolean {
  return useSyncExternalStore(subscribe, isPageLoading, () => false);
}
