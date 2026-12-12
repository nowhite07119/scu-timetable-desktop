"use strict";

const MAX_TERMS = 32;
const MAX_LESSONS = 500;
const MAX_SYNC_BYTES = 5 * 1024 * 1024;
const TERM_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function nowIso() {
  return new Date().toISOString();
}

function shortHash(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function validDate(value, required = false) {
  if (value == null || value === "") return !required;
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:T[^\s]+)?$/.test(value);
}

function normalizeLesson(lesson, termIndex, lessonIndex) {
  if (!lesson || typeof lesson !== "object" || Array.isArray(lesson)) {
    throw new Error(`第 ${termIndex + 1} 个学期的第 ${lessonIndex + 1} 条课程格式不正确`);
  }
  const name = typeof lesson.name === "string" ? lesson.name.trim() : "";
  if (!name || name.length > 160) throw new Error(`第 ${termIndex + 1} 个学期的课程名称不正确`);
  if (!Number.isInteger(lesson.day) || lesson.day < 0 || lesson.day > 6) throw new Error("课程星期不正确");
  if (!Number.isInteger(lesson.start) || lesson.start < 0 || lesson.start > 11) throw new Error("课程开始节次不正确");
  const end = lesson.end == null ? lesson.start : lesson.end;
  if (!Number.isInteger(end) || end < lesson.start || end > 11) throw new Error("课程结束节次不正确");
  for (const [label, value] of [["教师", lesson.teacher], ["地点", lesson.place], ["周次", lesson.weeks]]) {
    if (value != null && typeof value !== "string") throw new Error(`课程${label}必须是文本`);
    if (typeof value === "string" && value.length > 240) throw new Error(`课程${label}过长`);
  }
  return {
    id: typeof lesson.id === "string" && lesson.id ? lesson.id.slice(0, 120) : undefined,
    day: lesson.day,
    start: lesson.start,
    end,
    name,
    teacher: typeof lesson.teacher === "string" ? lesson.teacher.trim() : "",
    place: typeof lesson.place === "string" ? lesson.place.trim() : "",
    weeks: typeof lesson.weeks === "string" ? lesson.weeks.trim() : "",
  };
}

function normalizeTerm(term, index) {
  if (!term || typeof term !== "object" || Array.isArray(term)) throw new Error(`第 ${index + 1} 个学期格式不正确`);
  if (typeof term.id !== "string" || !TERM_ID_RE.test(term.id)) throw new Error(`第 ${index + 1} 个学期 ID 不正确`);
  if (typeof term.name !== "string" || !term.name.trim() || term.name.length > 80) throw new Error(`第 ${index + 1} 个学期名称不正确`);
  if (!Array.isArray(term.lessons)) throw new Error(`第 ${index + 1} 个学期课程数据不正确`);
  if (term.lessons.length > MAX_LESSONS) throw new Error(`课程数量超过 ${MAX_LESSONS} 条限制`);
  if (!validDate(term.startDate) || !validDate(term.createdAt) || !validDate(term.updatedAt)) throw new Error(`第 ${index + 1} 个学期日期格式不正确`);
  const createdAt = term.createdAt || nowIso();
  const updatedAt = term.updatedAt || nowIso();
  return {
    id: term.id,
    name: term.name.trim(),
    startDate: term.startDate || "",
    lessons: term.lessons.map((lesson, lessonIndex) => normalizeLesson(lesson, index, lessonIndex)),
    createdAt,
    updatedAt,
  };
}

function normalizeSyncPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("同步文件格式不正确");
  if (input.syncFormat != null && input.syncFormat !== 1) throw new Error(`不支持的同步文件版本：${input.syncFormat}`);
  const version = input.schemaVersion ?? input.version ?? 0;
  if (!Number.isInteger(version) || version < 0 || version > 2) throw new Error(`不支持的数据版本：${version}`);

  let source = input;
  let migrated = false;
  if (!Array.isArray(source.terms)) {
    if (!Array.isArray(source.lessons)) throw new Error("同步文件缺少学期数据");
    const time = nowIso();
    source = {
      schemaVersion: 2,
      activeTermId: "term-default",
      terms: [{ id: "term-default", name: "默认学期", startDate: "", lessons: source.lessons, createdAt: time, updatedAt: time }],
    };
    migrated = true;
  }
  if (!source.terms.length || source.terms.length > MAX_TERMS) throw new Error(`学期数量必须在 1-${MAX_TERMS} 之间`);
  const terms = source.terms.map(normalizeTerm);
  const ids = new Set(terms.map(term => term.id));
  if (ids.size !== terms.length) throw new Error("学期 ID 不能重复");
  const activeTermId = typeof source.activeTermId === "string" ? source.activeTermId : terms[0].id;
  if (!ids.has(activeTermId)) throw new Error("当前学期不存在");
  const lessonCount = terms.reduce((total, term) => total + term.lessons.length, 0);
  if (lessonCount > MAX_LESSONS) throw new Error(`课程数量超过 ${MAX_LESSONS} 条限制`);
  return {
    payload: { schemaVersion: 2, activeTermId, terms },
    metadata: {
      syncFormat: input.syncFormat || 1,
      exportedAt: typeof input.exportedAt === "string" ? input.exportedAt : "",
      deviceId: typeof input.deviceId === "string" ? input.deviceId.slice(0, 120) : "",
      revision: Number.isInteger(input.revision) && input.revision >= 0 ? input.revision : 0,
    },
    migrated,
  };
}

function contentTerm(term) {
  return {
    id: term.id,
    name: term.name,
    startDate: term.startDate || "",
    lessons: term.lessons.slice().sort((a, b) => String(a.id || "").localeCompare(String(b.id || ""))).map(lesson => ({
      id: lesson.id || "",
      day: lesson.day,
      start: lesson.start,
      end: lesson.end,
      name: lesson.name,
      teacher: lesson.teacher || "",
      place: lesson.place || "",
      weeks: lesson.weeks || "",
    })),
  };
}

function fingerprintTerm(term) {
  return JSON.stringify(contentTerm(term));
}

function createSyncPackage(termState, deviceId = "", revision = 0) {
  const normalized = normalizeSyncPayload(termState).payload;
  return {
    syncFormat: 1,
    schemaVersion: 2,
    exportedAt: nowIso(),
    deviceId: String(deviceId || "").slice(0, 120),
    revision: Number.isInteger(revision) && revision >= 0 ? revision : 0,
    activeTermId: normalized.activeTermId,
    terms: clone(normalized.terms),
  };
}

function planMerge(localInput, incomingInput) {
  const local = normalizeSyncPayload(localInput).payload;
  const incoming = normalizeSyncPayload(incomingInput).payload;
  const localById = new Map(local.terms.map(term => [term.id, term]));
  const additions = [];
  const unchanged = [];
  const conflicts = [];
  for (const term of incoming.terms) {
    const current = localById.get(term.id);
    if (!current) additions.push(term);
    else if (fingerprintTerm(current) === fingerprintTerm(term)) unchanged.push(term);
    else conflicts.push({ local: current, incoming: term });
  }
  return {
    local,
    incoming,
    additions,
    unchanged,
    conflicts,
    localOnly: local.terms.filter(term => !incoming.terms.some(other => other.id === term.id)),
  };
}

function mergeWithDecisions(plan, decisions = {}) {
  const terms = clone(plan.local.terms);
  const ids = new Set(terms.map(term => term.id));
  const createdTermIds = [];
  const replacedTermIds = [];
  const skippedTermIds = [];
  for (const term of plan.additions) {
    if (ids.has(term.id)) continue;
    terms.push(clone(term));
    ids.add(term.id);
  }
  for (const conflict of plan.conflicts) {
    const choice = decisions[conflict.incoming.id] || "copy";
    if (choice === "local") {
      skippedTermIds.push(conflict.incoming.id);
      continue;
    }
    if (choice === "incoming") {
      const index = terms.findIndex(term => term.id === conflict.local.id);
      if (index >= 0) {
        const replacement = clone(conflict.incoming);
        replacement.id = conflict.local.id;
        replacement.createdAt = conflict.local.createdAt;
        terms[index] = replacement;
        replacedTermIds.push(replacement.id);
        continue;
      }
    }
    const base = `${conflict.incoming.id}-sync-${shortHash(fingerprintTerm(conflict.incoming))}`;
    let id = base.slice(0, 64);
    let suffix = 2;
    while (ids.has(id)) id = `${base.slice(0, 64 - String(suffix).length - 1)}-${suffix++}`;
    const copy = clone(conflict.incoming);
    copy.id = id;
    copy.name = `${copy.name}（同步副本）`.slice(0, 80);
    copy.createdAt = nowIso();
    copy.updatedAt = nowIso();
    terms.push(copy);
    ids.add(id);
    createdTermIds.push(id);
  }
  if (terms.length > MAX_TERMS) throw new Error(`合并后学期数量超过 ${MAX_TERMS} 个限制`);
  if (terms.reduce((total, term) => total + term.lessons.length, 0) > MAX_LESSONS) throw new Error(`合并后课程数量超过 ${MAX_LESSONS} 条限制`);
  return {
    state: { schemaVersion: 2, activeTermId: plan.local.activeTermId, terms },
    createdTermIds,
    replacedTermIds,
    skippedTermIds,
  };
}

function mergePreservingConflicts(plan) {
  return mergeWithDecisions(plan).state;
}

const api = {
  MAX_TERMS,
  MAX_LESSONS,
  MAX_SYNC_BYTES,
  normalizeSyncPayload,
  createSyncPackage,
  fingerprintTerm,
  planMerge,
  mergeWithDecisions,
  mergePreservingConflicts,
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.KebiaoSyncCore = api;
