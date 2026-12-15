import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup, render } from "@testing-library/react";
import { Suspense } from "react";
import { preloadable } from "@/lib/lazy-dialog";

afterEach(cleanup);

test("a warmed page draws in the first commit without a loading shell or a second import", async () => {
  let fetches = 0;
  let shells = 0;
  const Page = preloadable(async () => {
    fetches++;
    return ({ id }: { id: string }) => <main>{id}</main>;
  });
  const Shell = () => {
    shells++;
    return null;
  };
  await Promise.all([Page.load(), Page.load()]);
  const view = render(
    <Suspense fallback={<Shell />}>
      <Page id="eng" />
    </Suspense>,
  );
  expect(view.container.textContent).toBe("eng");
  expect(shells).toBe(0);
  expect(fetches).toBe(1);
});

test("a failed preload does not pin a rejected promise for future visits", async () => {
  let fetches = 0;
  const Page = preloadable(async () => {
    if (++fetches === 1) throw new Error("offline");
    return () => <main>eng</main>;
  });
  await expect(Page.load()).rejects.toThrow("offline");
  await Page.load();
  expect(render(<Page />).container.textContent).toBe("eng");
  expect(fetches).toBe(2);
});
