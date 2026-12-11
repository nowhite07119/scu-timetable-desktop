"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHistory } = require("../app/course-history");

test("commits and undoes changes in reverse order", async () => {
  let state = [];
  const history = createHistory({ read: () => state, write: async () => true,
    accept: next => { state = next; } });
  assert.equal(await history.commit([{ id: "a" }], "add"), true);
  assert.equal(await history.commit([{ id: "a" }, { id: "b" }], "add"), true);
  assert.equal(await history.undo(), true);
  assert.deepEqual(state, [{ id: "a" }]);
  assert.equal(await history.undo(), true);
  assert.deepEqual(state, []);
  assert.equal(history.nextLabel, undefined);
});

test("failed persistence preserves state and undo entry", async () => {
  let state = [{ id: "original" }];
  let fail = false;
  const history = createHistory({ read: () => state,
    write: async () => !fail,
    accept: next => { state = next; } });
  assert.equal(await history.commit([{ id: "changed" }], "edit"), true);
  fail = true;
  assert.equal(await history.undo(), false);
  assert.deepEqual(state, [{ id: "changed" }]);
  assert.equal(history.nextLabel, "edit");
});

test("limits retained steps and supports clearing history", async () => {
  let state = [];
  const history = createHistory({ read: () => state, write: async () => true,
    accept: next => { state = next; }, limit: 2 });
  for (let i = 1; i <= 3; i++) await history.commit([{ id: String(i) }], String(i));
  await history.undo();
  assert.deepEqual(state, [{ id: "2" }]);
  await history.undo();
  assert.deepEqual(state, [{ id: "1" }]);
  assert.equal(await history.undo(), false);
  history.clear();
  assert.equal(history.nextLabel, undefined);
});
