"use strict";

const fs = require("fs");
const path = require("path");

const CURRENT_SCHEMA_VERSION = 1;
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

  function normalizePayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.lessons)) {
      throw new Error("课程数据格式不正确");
    }
    if (payload.lessons.length > 500) throw new Error("课程数量超过 500 条限制");
    const version = payload.schemaVersion ?? payload.version ?? 0;
    if (!Number.isInteger(version) || version < 0 || version > CURRENT_SCHEMA_VERSION) {
      throw new Error(`不支持的数据版本：${version}`);
    }
    return {
      payload: { schemaVersion: CURRENT_SCHEMA_VERSION, lessons: payload.lessons },
      migrated: payload.schemaVersion !== CURRENT_SCHEMA_VERSION,
    };
  }

  function createBackup(label = "daily") {
    if (!fs.existsSync(dataFile)) return { ok: true, skipped: true };
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const date = new Date().toISOString().slice(0, 10);
    const suffix = label === "daily" ? date : `${label}-${stamp}`;
    const backupFile = path.join(backupDir, `kebiao-${suffix}.json`);
    if (!fs.existsSync(backupFile)) atomicWrite(backupFile, fs.readFileSync(dataFile, "utf8"));
    pruneBackups();
    return { ok: true, path: backupFile };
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
    if (normalized.lessons.length > 500) {
      return { ok: false, error: "课程数据结构不正确" };
    }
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
        try { normalizePayload(JSON.parse(fs.readFileSync(file, "utf8"))); valid = true; } catch (_) {}
        return { name, modifiedAt: stat.mtime.toISOString(), size: stat.size, valid };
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
