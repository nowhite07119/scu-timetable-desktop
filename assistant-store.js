"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CURRENT_SCHEMA_VERSION = 1;
const MAX_TODOS = 200;
const TODO_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.json$/;

function createAssistantStore(directory, options = {}) {
  const maxBackups = options.maxBackups || 14;
  const dataFile = path.join(directory, "assistant-data.json");
  const backupDir = path.join(directory, "assistant-backups");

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

  function normalizeTodo(todo, index) {
    if (!todo || typeof todo !== "object" || Array.isArray(todo)) throw new Error(`第 ${index + 1} 条待办格式不正确`);
    const title = typeof todo.title === "string" ? todo.title.trim() : "";
    if (!title || title.length > 160) throw new Error(`第 ${index + 1} 条待办标题不正确`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(todo.date || "")) throw new Error(`第 ${index + 1} 条待办日期不正确`);
    const start = todo.start == null || todo.start === "" ? null : Number(todo.start);
    const end = todo.end == null || todo.end === "" ? start : Number(todo.end);
    if (start != null && (!Number.isInteger(start) || start < 0 || start > 11)) throw new Error(`第 ${index + 1} 条待办开始节次不正确`);
    if (end != null && (!Number.isInteger(end) || end < 0 || end > 11 || (start != null && end < start))) throw new Error(`第 ${index + 1} 条待办结束节次不正确`);
    const repeat = ["once", "daily", "weekdays", "weekly"].includes(todo.repeat) ? todo.repeat : "once";
    const id = typeof todo.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(todo.id) ? todo.id : `todo-${Date.now()}-${index}`;
    return {
      id,
      title,
      date: todo.date,
      start,
      end,
      repeat,
      completed: todo.completed === true,
      notes: typeof todo.notes === "string" ? todo.notes.slice(0, 500) : "",
      createdAt: typeof todo.createdAt === "string" ? todo.createdAt : new Date().toISOString(),
      updatedAt: typeof todo.updatedAt === "string" ? todo.updatedAt : new Date().toISOString(),
    };
  }

  function normalizePayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("助手数据格式不正确");
    if (payload.schemaVersion !== CURRENT_SCHEMA_VERSION) throw new Error(`不支持的助手数据版本：${payload.schemaVersion}`);
    if (!Array.isArray(payload.todos) || payload.todos.length > MAX_TODOS) throw new Error(`待办数量超过 ${MAX_TODOS} 条限制`);
    const todos = payload.todos.map(normalizeTodo);
    const ids = new Set(todos.map(todo => todo.id));
    if (ids.size !== todos.length) throw new Error("待办 ID 不能重复");
    return { schemaVersion: CURRENT_SCHEMA_VERSION, todos };
  }

  function load() {
    if (!fs.existsSync(dataFile)) return { ok: true, missing: true, json: JSON.stringify({ schemaVersion: 1, todos: [] }) };
    try {
      const payload = normalizePayload(JSON.parse(fs.readFileSync(dataFile, "utf8")));
      return { ok: true, json: JSON.stringify(payload, null, 2) };
    } catch (error) {
      return { ok: false, corrupt: true, error: error.message };
    }
  }

  function createBackup() {
    if (!fs.existsSync(dataFile)) return { ok: true, skipped: true };
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(backupDir, `assistant-${stamp}.json`);
    atomicWrite(file, fs.readFileSync(dataFile, "utf8"));
    const names = fs.readdirSync(backupDir).filter(name => /^assistant-.*\.json$/.test(name))
      .map(name => ({ name, time: fs.statSync(path.join(backupDir, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    names.slice(maxBackups).forEach(entry => fs.unlinkSync(path.join(backupDir, entry.name)));
    return { ok: true, name: path.basename(file) };
  }

  function save(json) {
    if (typeof json !== "string" || Buffer.byteLength(json, "utf8") > 2 * 1024 * 1024) return { ok: false, error: "助手数据超过 2 MB 限制" };
    try {
      const payload = normalizePayload(JSON.parse(json));
      createBackup();
      atomicWrite(dataFile, JSON.stringify(payload, null, 2));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  return { dataFile, backupDir, load, save, createBackup };
}

module.exports = { createAssistantStore, CURRENT_SCHEMA_VERSION, MAX_TODOS };
