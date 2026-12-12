"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createSyncPackage } = require("../sync-core");
const { readSync, writeSync } = require("../sync-files");

function payload() { const time = new Date().toISOString(); return { schemaVersion: 2, activeTermId: "fall", terms: [{ id: "fall", name: "秋季", startDate: "2026-09-07", lessons: [], createdAt: time, updatedAt: time }] }; }

test("sync file reports missing, metadata, and corrupt states", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kebiao-sync-test-"));
  assert.equal((await readSync(dir, true)).code, "missing");
  const json = JSON.stringify(createSyncPackage(payload(), "device", 1));
  assert.equal((await writeSync(dir, json)).ok, true);
  const read = await readSync(dir, true);
  assert.equal(read.ok, true);
  assert.equal(read.metadata.termCount, 1);
  await fs.writeFile(path.join(dir, "kebiao-sync.json"), "{bad", "utf8");
  assert.equal((await readSync(dir, true)).code, "corrupt");
  await fs.rm(dir, { recursive: true, force: true });
});
