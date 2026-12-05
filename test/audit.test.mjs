import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { CoreApp } from "../server/core.mjs";
import { testWorkDir } from "./support/workdir.mjs";

test("audit events are queryable without exposing credential hashes", (t) => {
  const work = testWorkDir(t, "audit-test-");
  const dir = work.dir;
  const app = new CoreApp({ dbPath: resolve(dir, "db.sqlite"), clock: () => 1700000000000 });
  work.addCleanup(() => app.close());
  app.putScreenCard({ id: "audit-test", title: "Audit test", html: "<p>a</p>" }, "agent");
  const events = app.auditHistory();
  assert.ok(events.some((event) => event.action === "screen.card.put"));
  assert.equal(Object.hasOwn(events[0], "token_hash"), false);
});
