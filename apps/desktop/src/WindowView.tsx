import { Button, EmptyState } from "@agenteschat/ui";
import { lazy, Suspense, useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import type { WindowName } from "./host/types";

const windows = {
  app: () => import("./layer/AppLayer").then((m) => ({ default: m.AppLayer })),
  notch: () => import("./windows/Notch").then((m) => ({ default: m.Notch })),
  popover: () => import("./windows/Popover").then((m) => ({ default: m.Popover })),
};
const screens = { app: lazy(windows.app), notch: lazy(windows.notch), popover: lazy(windows.popover) };

export function preloadWindow(name: WindowName) {
  // React's lazy import retries on render and reports a failure to the window's boundary.
  void windows[name]().catch(() => {});
}

/** One entry, three code-split screens: each web view only parses and executes its own screen. */
export function WindowView({ name }: { name: WindowName }) {
  const Screen = screens[name];
  useLayoutEffect(() => {
    document.body.dataset.window = name;
  }, [name]);
  return (
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  );
}

/** A window that broke while drawing (main.tsx's boundary): what happened, and drawn again from the start. */
export function WindowError() {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon="alert"
      actions={
        <Button variant="primary" icon="refresh" onClick={() => window.location.reload()}>
          {t("desktop.common.retry")}
        </Button>
      }
    >
      {t("desktop.common.error")}
    </EmptyState>
  );
}
