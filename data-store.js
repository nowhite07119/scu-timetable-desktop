"use strict";

const fs = require("fs");
const path = require("path");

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
      const payload = JSON.parse(json);
      if (!payload || !Array.isArray(payload.lessons)) throw new Error("课程数据格式不正确");
      return { ok: true, json };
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
    if (!payload || !Array.isArray(payload.lessons) || payload.lessons.length > 500) {
      return { ok: false, error: "课程数据结构不正确" };
    }
    try {
      if (fs.existsSync(dataFile)) createBackup("daily");
      atomicWrite(dataFile, JSON.stringify(payload, null, 2));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  return { dataFile, backupDir, load, save, createBackup };
}

module.exports = { createCourseStore };
