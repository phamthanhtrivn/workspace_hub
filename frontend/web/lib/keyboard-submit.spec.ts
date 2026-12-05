import { test } from "node:test";
import assert from "node:assert/strict";
import { isImeComposing, isSubmitEnter } from "./keyboard-submit";
import { createSingleFlight } from "./single-flight";

test("Enter during Vietnamese IME composition does not submit", () => {
  assert.equal(
    isImeComposing({ key: "Enter", nativeEvent: { isComposing: true } }),
    true,
  );
  assert.equal(
    isSubmitEnter({ key: "Enter", nativeEvent: { isComposing: true } }),
    false,
  );
  assert.equal(
    isSubmitEnter({ key: "Enter", nativeEvent: { keyCode: 229 } }),
    false,
  );
  assert.equal(isSubmitEnter({ key: "Enter", keyCode: 229 }), false);
});

test("plain Enter submits and Shift+Enter only when allowed", () => {
  assert.equal(
    isSubmitEnter({
      key: "Enter",
      nativeEvent: { isComposing: false, keyCode: 13 },
    }),
    true,
  );
  assert.equal(isSubmitEnter({ key: "Enter", shiftKey: true }), false);
  assert.equal(
    isSubmitEnter({ key: "Enter", shiftKey: true }, { allowShift: true }),
    true,
  );
  assert.equal(isSubmitEnter({ key: "a" }), false);
});

test("single flight lets only the first of two same-tick submits run", async () => {
  const lock = createSingleFlight();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  const task = async () => {
    calls += 1;
    await release.promise;

    return "created";
  };

  const first = lock.run(task);
  const second = lock.run(task);
  assert.deepEqual(await second, { started: false });
  assert.equal(lock.isRunning(), true);
  release.resolve();
  assert.deepEqual(await first, { started: true, value: "created" });
  assert.equal(calls, 1);
  assert.equal(lock.isRunning(), false);
});

test("single flight releases the lock after a failure", async () => {
  const lock = createSingleFlight();
  await assert.rejects(
    lock.run(async () => {
      throw new Error("network");
    }),
    /network/,
  );
  assert.deepEqual(await lock.run(async () => 1), { started: true, value: 1 });
});
