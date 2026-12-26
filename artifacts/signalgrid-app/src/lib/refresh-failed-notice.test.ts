// cd artifacts/signalgrid-app && node --test src/lib/refresh-failed-notice.test.ts
//
// When a refresh fails, the query library keeps the last data and every page goes
// on showing it. The layout says so once, for every page. The first test pins the
// library behaviour the notice relies on; the second fails if the notice goes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

test("a failed refresh keeps the old data and sets status to error", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let down = false;
  const observer = new QueryObserver(client, {
    queryKey: ["probe"],
    queryFn: async () => {
      if (down) throw new Error("down");
      return "first read";
    },
  });
  const stop = observer.subscribe(() => {});
  const active = () => client.getQueryCache().findAll({ type: "active" }).map((q) => [q.state.status, q.state.data]);

  await client.refetchQueries({ queryKey: ["probe"] });
  assert.deepEqual(active(), [["success", "first read"]]);
  down = true;
  await client.refetchQueries({ queryKey: ["probe"] });
  assert.deepEqual(active(), [["error", "first read"]]);
  down = false;
  await client.refetchQueries({ queryKey: ["probe"] });
  assert.deepEqual(active(), [["success", "first read"]]);
  stop();
  assert.deepEqual(active(), [], "a page that was left does not count");
  client.clear();
});

test("the layout shows the notice above every page", () => {
  const layout = readFileSync(new URL("../components/layout/AppLayout.tsx", import.meta.url), "utf8");
  assert.match(layout, /findAll\(\{ type: "active" \}\)/);
  assert.match(layout, /q\.state\.status === "error" && q\.state\.data !== undefined/);
  const main = layout.slice(layout.indexOf("<main"), layout.indexOf("</main>"));
  assert.match(main, /\{refreshFailed && \([\s\S]*role="alert"[\s\S]*\{children\}/);
});
