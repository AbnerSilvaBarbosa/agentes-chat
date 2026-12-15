import { type ComponentProps, type ComponentType, createElement, lazy } from "react";

const loaders = new Set<() => Promise<unknown>>();

/**
 * A dialog whose code comes when it first renders (React's `lazy`) and, before that, in the background once the
 * workspace's first page is up (`preloadDialogs`): the first page doesn't wait for it, and opening it doesn't either.
 * Once its code is here it renders directly: a `lazy` still suspends on its first render even with its code loaded,
 * and React holds suspended content back for a moment before showing it.
 */
// biome-ignore lint/suspicious/noExplicitAny: the same bound as React's own `lazy`, any component's props
export function lazyDialog<T extends ComponentType<any>>(load: () => Promise<T>) {
  const Dialog = preloadable(load);
  loaders.add(Dialog.load);
  return Dialog;
}

/** One import for intent and render. If it has finished, render synchronously without a Suspense fallback. */
// biome-ignore lint/suspicious/noExplicitAny: the same bound as React's own `lazy`, any component's props
export function preloadable<T extends ComponentType<any>>(load: () => Promise<T>) {
  let loaded: T | null = null;
  let loading: Promise<T> | null = null;
  const get = () => {
    loading ??= load().then(
      (component) => {
        loaded = component;
        return component;
      },
      (error: unknown) => {
        // A failed fetch (offline, a deploy in between) tries again on the next open.
        loading = null;
        throw error;
      },
    );
    return loading;
  };
  const Lazy = lazy(() => get().then((component) => ({ default: component })));
  function Preloaded(props: ComponentProps<T>) {
    "use no memo";
    const Shown = (loaded ?? Lazy) as ComponentType<ComponentProps<T>>;
    return createElement(Shown, props);
  }
  /** Its code, now: what must draw it in the very frame it opens (a view transition's last picture) waits for it. */
  Preloaded.load = get;
  return Preloaded;
}

/** Quiet time after the workspace mounts or the person last interacted with it. */
const PRELOAD_DELAY_MS = 4_000;
/** How many lazy dialog chunks to fetch per idle slice (avoids 48 concurrent fetches starving conversation switches). */
const PRELOAD_BATCH = 4;
const PRELOAD_GAP_MS = 350;

/** Fetch the dialogs known so far in small batches. A failure is left for the dialog's own open. */
export function preloadDialogs() {
  if (import.meta.env?.MODE === "test") return;
  return scheduleDialogPreloads([...loaders]);
}

export function scheduleDialogPreloads(queue: readonly (() => Promise<unknown>)[]) {
  let cancelled = false;
  let timer = 0;
  let idleId: number | undefined;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let at = 0;

  // An import can attach a stylesheet and force WebKit to lay out the conversation on the next key.
  // Idle callbacks can fire between keystrokes. Check the quiet period when a batch actually starts.
  const activity = ["focusin", "input", "keydown", "pointerdown", "scroll"];
  let quietAt = 0;
  const postpone = () => {
    quietAt = performance.now() + PRELOAD_DELAY_MS;
  };
  const stop = () => {
    if (cancelled) return;
    cancelled = true;
    window.clearTimeout(timer);
    if (idleId !== undefined) w.cancelIdleCallback?.(idleId);
    for (const type of activity) window.removeEventListener(type, postpone, true);
  };

  const nextSlice = () => {
    idleId = undefined;
    if (cancelled) return;
    const remaining = quietAt - performance.now();
    if (remaining > 0) {
      timer = window.setTimeout(scheduleIdle, Math.ceil(remaining));
      return;
    }
    const end = Math.min(at + PRELOAD_BATCH, queue.length);
    for (; at < end; at++) void queue[at]?.().catch(() => undefined);
    if (at < queue.length) {
      timer = window.setTimeout(scheduleIdle, PRELOAD_GAP_MS);
    } else {
      stop();
    }
  };

  const scheduleIdle = () => {
    if (cancelled || at >= queue.length) return;
    if (typeof w.requestIdleCallback === "function") {
      idleId = w.requestIdleCallback(nextSlice, { timeout: PRELOAD_DELAY_MS });
    } else {
      nextSlice();
    }
  };

  if (queue.length) {
    for (const type of activity) window.addEventListener(type, postpone, { capture: true, passive: true });
    timer = window.setTimeout(scheduleIdle, PRELOAD_DELAY_MS);
  }
  return stop;
}
