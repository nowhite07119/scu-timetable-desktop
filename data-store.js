"use strict";

const fs = require("fs");
const path = require("path");

const CURRENT_SCHEMA_VERSION = 2;
const MAX_LESSONS = 500;
const MAX_TERMS = 32;
const BACKUP_NAME_RE = /^kebiao-[A-Za-z0-9-]+\.json$/;

function createCourseStore(directory, options = {}) {
  const maxBackups = options.maxBackups || 14;
  const dataFile = path.join(directory, "kebiao.json");
  const backupDir = path.join(directory, "backups");

  function atomicWrite(file, contents) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temp, contents, { encoding: "utf8", flag: "wx" });
      fs.renameSync(temp, file);
    } finally {
      try { fs.unlinkSync(temp); } catch (_) {}
    }
  }

  function pruneBackups() {
    const names = fs.readdirSync(backupDir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => ({ name, time: fs.statSync(path.join(backupDir, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    for (const entry of names.slice(maxBackups)) fs.unlinkSync(path.join(backupDir, entry.name));
  }

  function normalizeDate(value, field, required = false) {
    if (value == null || value === "") {
      if (required) throw new Error(`${field}不能为空`);
      return "";
    }
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T[^\s]+)?$/.test(value)) {
      throw new Error(`${field}格式不正确`);
    }
    return value;
  }

  function normalizeTerm(term, index) {
    if (!term || typeof term !== "object" || Array.isArray(term)) {
      throw new Error(`第 ${index + 1} 个学期格式不正确`);
    }
    if (typeof term.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(term.id)) {
      throw new Error(`第 ${index + 1} 个学期 ID 不正确`);
    }
    if (typeof term.name !== "string" || !term.name.trim() || term.name.length > 80) {
      throw new Error(`第 ${index + 1} 个学期名称不正确`);
    }
    if (!Array.isArray(term.lessons)) throw new Error(`第 ${index + 1} 个学期课程数据不正确`);
    normalizeDate(term.startDate, `第 ${index + 1} 个学期的起始日期`);
    normalizeDate(term.createdAt, `第 ${index + 1} 个学期的创建时间`);
    normalizeDate(term.updatedAt, `第 ${index + 1} 个学期的更新时间`);
    return {
      id: term.id,
      name: term.name.trim(),
      startDate: term.startDate || "",
      lessons: term.lessons,
      createdAt: term.createdAt || new Date().toISOString(),
      updatedAt: term.updatedAt || new Date().toISOString(),
    };
  }

  function normalizeV2(payload) {
    if (!Array.isArray(payload.terms) || payload.terms.length === 0) {
      throw new Error("至少需要一个学期");
    }
    if (payload.terms.length > MAX_TERMS) throw new Error(`学期数量超过 ${MAX_TERMS} 个限制`);
    if (typeof payload.activeTermId !== "string" || !payload.activeTermId) {
      throw new Error("当前学期未指定");
    }
    const terms = payload.terms.map(normalizeTerm);
    const ids = new Set(terms.map(term => term.id));
    if (ids.size !== terms.length) throw new Error("学期 ID 不能重复");
    if (!ids.has(payload.activeTermId)) throw new Error("当前学期不存在");
    const lessonCount = terms.reduce((total, term) => total + term.lessons.length, 0);
    if (lessonCount > MAX_LESSONS) throw new Error(`课程数量超过 ${MAX_LESSONS} 条限制`);
    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      activeTermId: payload.activeTermId,
      terms,
    };
  }

  function migrateV1(payload) {
    if (!Array.isArray(payload.lessons)) throw new Error("课程数据格式不正确");
    if (payload.lessons.length > MAX_LESSONS) throw new Error(`课程数量超过 ${MAX_LESSONS} 条限制`);
    const now = new Date().toISOString();
    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      activeTermId: "term-default",
      terms: [{
        id: "term-default",
        name: "默认学期",
        startDate: "",
        lessons: payload.lessons,
        createdAt: now,
        updatedAt: now,
      }],
    };
  }

  function normalizePayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("课程数据格式不正确");
    }
    const version = payload.schemaVersion ?? payload.version ?? 0;
    if (!Number.isInteger(version) || version < 0 || version > CURRENT_SCHEMA_VERSION) {
      throw new Error(`不支持的数据版本：${version}`);
    }
    const migrated = version < CURRENT_SCHEMA_VERSION;
    return {
      payload: version >= 2 ? normalizeV2(payload) : migrateV1(payload),
      migrated,
    };
  }

  function summarizePayload(payload) {
    const terms = Array.isArray(payload?.terms) ? payload.terms : [];
    const active = terms.find(term => term.id === payload.activeTermId) || terms[0];
    return {
      schemaVersion: payload.schemaVersion || CURRENT_SCHEMA_VERSION,
      termCount: terms.length,
      lessonCount: terms.reduce((total, term) => total + term.lessons.length, 0),
      activeTermName: active?.name || "",
    };
  }

  function createBackup(label = "daily") {
    if (!fs.existsSync(dataFile)) return { ok: true, skipped: true };
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const date = new Date().toISOString().slice(0, 10);
    const suffix = label === "daily" ? date : `${label}-${stamp}`;
    const backupFile = path.join(backupDir, `kebiao-${suffix}.json`);
    const contents = fs.readFileSync(dataFile, "utf8");
    if (!fs.existsSync(backupFile)) atomicWrite(backupFile, contents);
    pruneBackups();
    let summary = null;
    try { summary = summarizePayload(normalizePayload(JSON.parse(contents)).payload); } catch (_) {}
    const stat = fs.statSync(backupFile);
    return { ok: true, path: backupFile, name: path.basename(backupFile), label, modifiedAt: stat.mtime.toISOString(), summary };
  }

  function load() {
    if (!fs.existsSync(dataFile)) return { ok: false, missing: true };
    try {
      const json = fs.readFileSync(dataFile, "utf8");
      const { payload, migrated } = normalizePayload(JSON.parse(json));
      const normalized = JSON.stringify(payload, null, 2);
      if (migrated) {
        createBackup("schema-migration");
        atomicWrite(dataFile, normalized);
      }
      return { ok: true, json: normalized, migrated };
    } catch (error) {
      return { ok: false, corrupt: true, error: error.message };
    }
  }

  function save(json) {
    if (typeof json !== "string" || Buffer.byteLength(json, "utf8") > 5 * 1024 * 1024) {
      return { ok: false, error: "课程文件格式错误或超过 5 MB" };
    }
    let payload;
    try { payload = JSON.parse(json); }
    catch (_) { return { ok: false, error: "JSON 格式错误" }; }
    let normalized;
    try { normalized = normalizePayload(payload).payload; }
    catch (error) { return { ok: false, error: error.message }; }
    try {
      if (fs.existsSync(dataFile)) createBackup("daily");
      atomicWrite(dataFile, JSON.stringify(normalized, null, 2));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  function listBackups() {
    if (!fs.existsSync(backupDir)) return { ok: true, backups: [] };
    const backups = fs.readdirSync(backupDir)
      .filter(name => BACKUP_NAME_RE.test(name))
      .map(name => {
        const file = path.join(backupDir, name);
        const stat = fs.statSync(file);
        let valid = false;
        let summary = null;
        try {
          summary = summarizePayload(normalizePayload(JSON.parse(fs.readFileSync(file, "utf8"))).payload);
          valid = true;
        } catch (_) {}
        return { name, modifiedAt: stat.mtime.toISOString(), size: stat.size, valid, summary };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    return { ok: true, backups };
  }

  function restoreBackup(name) {
    if (typeof name !== "string" || path.basename(name) !== name || !BACKUP_NAME_RE.test(name)) {
      return { ok: false, error: "备份文件名无效" };
    }
    const file = path.join(backupDir, name);
    try {
      const { payload } = normalizePayload(JSON.parse(fs.readFileSync(file, "utf8")));
      createBackup("before-restore");
      atomicWrite(dataFile, JSON.stringify(payload, null, 2));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: `恢复失败：${error.message}` };
    }
  }

  function deleteBackup(name) {
    if (typeof name !== "string" || path.basename(name) !== name || !BACKUP_NAME_RE.test(name)) {
      return { ok: false, error: "备份文件名无效" };
    }
    const file = path.resolve(backupDir, name);
    if (path.dirname(file) !== path.resolve(backupDir)) {
      return { ok: false, error: "备份文件路径无效" };
    }
    try {
      if (!fs.existsSync(file)) return { ok: false, error: "备份文件不存在" };
      if (!fs.lstatSync(file).isFile()) return { ok: false, error: "备份目标不是普通文件" };
      fs.unlinkSync(file);
      return { ok: true, name };
    } catch (error) {
      return { ok: false, error: `删除备份失败：${error.message}` };
    }
  }

  return { dataFile, backupDir, load, save, createBackup, listBackups, restoreBackup, deleteBackup };
}

module.exports = { createCourseStore, CURRENT_SCHEMA_VERSION };
