"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_TERMS,
  MAX_LESSONS,
  normalizeSyncPayload,
  createSyncPackage,
  planMerge,
  mergeWithDecisions,
  mergePreservingConflicts,
} = require("../sync-core");

function term(id, name = id, lessons = []) {
  return {
    id,
    name,
    startDate: "2026-09-07",
    lessons,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
  };
}

function lesson(name, overrides = {}) {
  return {
    id: "lesson-" + name,
    name,
    day: 1,
    start: 0,
    end: 1,
    teacher: "老师",
    place: "江安 C307",
    weeks: "1-16",
    ...overrides,
  };
}

function payload(terms, activeTermId = terms[0].id) {
  return { schemaVersion: 2, activeTermId, terms };
}

test("normalizes a v2 multi-term sync payload", () => {
  const result = normalizeSyncPayload(payload([
    term("fall", "秋季学期", [lesson("高等数学")]),
    term("spring", "春季学期", [lesson("大学英语")]),
  ], "spring"));
  assert.equal(result.payload.schemaVersion, 2);
  assert.equal(result.payload.activeTermId, "spring");
  assert.equal(result.payload.terms.length, 2);
  assert.equal(result.payload.terms[0].lessons[0].name, "高等数学");
  assert.equal(result.migrated, false);
});

test("wraps a legacy single-term lessons payload", () => {
  const result = normalizeSyncPayload({ version: 1, lessons: [lesson("旧格式课程")] });
  assert.equal(result.migrated, true);
  assert.equal(result.payload.activeTermId, "term-default");
  assert.equal(result.payload.terms[0].name, "默认学期");
  assert.equal(result.payload.terms[0].lessons[0].name, "旧格式课程");
});

test("creates a complete sync package without local path or account fields", () => {
  const result = createSyncPackage(payload([term("fall", "秋季学期", [lesson("课程")])]), "device-a", 4);
  assert.equal(result.syncFormat, 1);
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.deviceId, "device-a");
  assert.equal(result.revision, 4);
  assert.ok(result.exportedAt);
  assert.equal(Object.hasOwn(result, "syncFolder"), false);
  assert.equal(Object.hasOwn(result, "cookies"), false);
});

test("rejects duplicate term IDs and an unknown active term", () => {
  const duplicate = payload([term("fall"), term("fall", "另一个学期")]);
  assert.throws(() => normalizeSyncPayload(duplicate), /学期 ID 不能重复/);
  assert.throws(() => normalizeSyncPayload(payload([term("fall")], "missing")), /当前学期不存在/);
});

test("rejects term, lesson, and date limits", () => {
  const tooManyTerms = Array.from({ length: MAX_TERMS + 1 }, (_, i) => term("term-" + i));
  assert.throws(() => normalizeSyncPayload(payload(tooManyTerms)), /学期数量/);

  const tooManyLessons = Array.from({ length: MAX_LESSONS + 1 }, (_, i) => lesson("课程" + i));
  assert.throws(() => normalizeSyncPayload(payload([term("fall", "秋季学期", tooManyLessons)])), /课程数量/);

  const invalidDate = term("fall");
  invalidDate.startDate = "2026/09/07";
  assert.throws(() => normalizeSyncPayload(payload([invalidDate])), /日期格式/);
  assert.throws(() => normalizeSyncPayload(payload([term("fall", "秋季学期", [lesson("坏星期", { day: 7 })])])), /星期/);
});

test("merge planning distinguishes additions, unchanged terms, conflicts, and local-only terms", () => {
  const local = payload([
    term("fall", "秋季学期", [lesson("高等数学")]),
    term("old", "旧学期", [lesson("旧课程")]),
  ]);
  const incoming = payload([
    term("fall", "秋季学期", [lesson("高等数学")]),
    term("new", "新学期", [lesson("大学英语")]),
  ]);
  const plan = planMerge(local, incoming);
  assert.equal(plan.unchanged.length, 1);
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.conflicts.length, 0);
  assert.equal(plan.localOnly.length, 1);
});

test("same term changes become a unique sync copy instead of overwriting local data", () => {
  const local = payload([term("fall", "秋季学期", [lesson("高等数学", { place: "A101" })])]);
  const incoming = payload([term("fall", "秋季学期", [lesson("高等数学", { place: "B202" })])]);
  const plan = planMerge(local, incoming);
  assert.equal(plan.conflicts.length, 1);
  const merged = mergePreservingConflicts(plan);
  assert.equal(merged.terms.length, 2);
  assert.equal(merged.terms[0].lessons[0].place, "A101");
  assert.equal(merged.terms[1].lessons[0].place, "B202");
  assert.match(merged.terms[1].name, /同步副本/);
  assert.notEqual(merged.terms[0].id, merged.terms[1].id);
});

test("conflict decisions can keep local, replace with incoming, or create a copy", () => {
  const local = payload([
    term("keep", "保留本地", [lesson("本地课程", { place: "A101" })]),
    term("replace", "替换学期", [lesson("旧课程", { place: "B101" })]),
    term("copy", "副本学期", [lesson("本地版本", { place: "C101" })]),
  ]);
  const incoming = payload([
    term("keep", "保留本地", [lesson("同步课程", { place: "A202" })]),
    term("replace", "替换学期", [lesson("新课程", { place: "B202" })]),
    term("copy", "副本学期", [lesson("同步版本", { place: "C202" })]),
  ]);
  const plan = planMerge(local, incoming);
  const result = mergeWithDecisions(plan, { keep: "local", replace: "incoming", copy: "copy" });
  assert.equal(result.state.terms.find(item => item.id === "keep").lessons[0].place, "A101");
  assert.equal(result.state.terms.find(item => item.id === "replace").lessons[0].place, "B202");
  assert.equal(result.createdTermIds.length, 1);
  assert.equal(result.replacedTermIds[0], "replace");
  assert.deepEqual(result.skippedTermIds, ["keep"]);
  assert.match(result.state.terms.find(item => item.id === result.createdTermIds[0]).name, /同步副本/);
});

test("merge refuses to exceed term or lesson limits", () => {
  const localTerms = Array.from({ length: MAX_TERMS }, (_, i) => term("term-" + i));
  const plan = planMerge(payload(localTerms), payload([term("new-term")]));
  assert.throws(() => mergePreservingConflicts(plan), /学期数量/);

  const localLessons = Array.from({ length: MAX_LESSONS }, (_, i) => lesson("本地" + i));
  const planWithConflict = planMerge(
    payload([term("fall", "秋季学期", localLessons)]),
    payload([term("fall", "秋季学期", [lesson("incoming", { place: "B202" })])]),
  );
  assert.throws(() => mergePreservingConflicts(planWithConflict), /课程数量/);
});
