import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";

export function testWorkDir(t, prefix) {
  mkdirSync(resolve(".work"), { recursive: true });
  const dir = mkdtempSync(resolve(".work", prefix));
  const finalizers = [];

  t.after(() => {
    for (const finalize of finalizers.reverse()) {
      try {
        finalize();
      } catch {
        // Cleanup remains best-effort after the test has failed.
      }
    }
    rmSync(dir, { recursive: true, force: true });
  });

  return {
    dir,
    addCleanup(finalize) {
      finalizers.push(finalize);
    },
  };
}