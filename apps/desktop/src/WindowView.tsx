import { Button, EmptyState } from "@agenteschat/ui";
import { lazy, Suspense, useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { WindowName } from "./host/types";

const LazyAppLayer = lazy(() => import("./layer/AppLayer").then((m) => ({ default: m.AppLayer })));
const LazyNotch = lazy(() => import("./windows/Notch").then((m) => ({ default: m.Notch })));
const LazyPopover = lazy(() => import("./windows/Popover").then((m) => ({ default: m.Popover })));

/** One entry, three code-split screens: each web view only parses and executes its own screen. */
export function WindowView({ name }: { name: WindowName }) {
  useEffect(() => {
    document.body.dataset.window = name;
  }, [name]);
  return (
    <Suspense fallback={null}>
      {name === "app" ? <LazyAppLayer /> : name === "notch" ? <LazyNotch /> : <LazyPopover />}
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
