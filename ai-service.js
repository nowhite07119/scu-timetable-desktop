"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const { randomUUID } = require("node:crypto");

const MAX_RESPONSE = 1024 * 1024;
const fields = ["date", "courses", "places", "todos"];
const fail = error => ({ ok: false, error });
const str = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const system = '你是课表助手，只按提供的信息答复，数据不足就说明。简洁回答，不执行操作。若用户要求拟定待办，返回 JSON：{"answer":"说明","todo":{"title":"待办标题","date":"YYYY-MM-DD"}}，日期不明确时留空。';

function endpoint(value) {
  if (typeof value !== "string" || value.length > 500 || /[?#\s\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || !/^https?:\/\/[^/]+/i.test(value)) return null;
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url.protocol === "https:" || (url.protocol === "http:" && local) ? url : null;
  } catch (_) { return null; }
}

function makeBody(model, allowed, input) {
  const question = str(input?.question, 2000);
  if (!question || input.question.length > 2000) return null;
  const data = { question };
  if (allowed.date && input.fields?.date === true) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(input.date)) data.date = input.date;
    if (Number.isInteger(input.week) && input.week >= 1 && input.week <= 52) data.week = input.week;
  }
  if (allowed.courses && input.fields?.courses === true && Array.isArray(input.courses)) {
    data.courses = input.courses.slice(0, 200).map(item => ({
      name: str(item?.name, 160), day: Number.isInteger(item?.day) ? item.day : null,
      start: Number.isInteger(item?.start) ? item.start : null, end: Number.isInteger(item?.end) ? item.end : null,
      weeks: str(item?.weeks, 120), ...(allowed.places && input.fields?.places === true ? { place: str(item?.place, 160) } : {}),
    }));
  }
  if (allowed.todos && input.fields?.todos === true && Array.isArray(input.todos)) {
    data.todos = input.todos.slice(0, 100).map(item => ({ title: str(item?.title, 160), date: str(item?.date, 32), completed: item?.completed === true }));
  }
  return { data, body: JSON.stringify({ model, stream: false, messages: [
    { role: "system", content: system }, { role: "user", content: JSON.stringify(data) },
  ] }) };
}

function parseAnswer(raw, key) {
  const content = raw?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) return fail("AI 没有返回可显示的文字，请检查接口是否兼容 Chat Completions。");
  const text = (key ? content.split(key).join("[已隐藏]") : content).trim().slice(0, 12000);
  try {
    const value = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ""));
    if (typeof value?.answer === "string") return { ok: true, text: str(value.answer, 12000), todo: value.todo && {
      title: str(value.todo.title, 160), date: /^\d{4}-\d{2}-\d{2}$/.test(value.todo.date) ? value.todo.date : "",
    } };
  } catch (_) {}
  return { ok: true, text };
}

function sendRequest(url, body, key, timeout = 30000) {
  return new Promise(resolve => {
    let timer;
    const finish = result => { clearTimeout(timer); resolve(result); };
    const client = url.protocol === "https:" ? https : http;
    const options = { method: "POST", agent: false, headers: { "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body), ...(key ? { Authorization: `Bearer ${key}` } : {}) } };
    if (url.protocol === "http:" && url.hostname === "localhost") {
      options.lookup = (_host, opts, cb) => opts.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4);
    }
    const req = client.request(url, options, res => {
      res.on("error", () => finish(fail("AI 响应中断。")));
      if (res.statusCode < 200 || res.statusCode >= 300) {
        finish(fail(`AI 接口返回 HTTP ${res.statusCode}，请检查地址、模型和密钥。`));
        res.destroy();
        return;
      }
      let size = 0;
      const chunks = [];
      res.on("data", chunk => {
        size += chunk.length;
        if (size > MAX_RESPONSE) { finish(fail("AI 响应超过 1 MB。")); res.destroy(); }
        else chunks.push(chunk);
      });
      res.on("end", () => {
        try { finish(parseAnswer(JSON.parse(Buffer.concat(chunks).toString("utf8")), key)); }
        catch (_) { finish(fail("AI 接口没有返回有效的 JSON。")); }
      });
    });
    timer = setTimeout(() => { finish(fail("AI 请求超时。")); req.destroy(); }, timeout);
    req.on("error", () => finish(fail("无法连接 AI 接口，请检查地址、网络和证书。")));
    req.end(body);
  });
}

const defaults = () => ({ enabled: false, endpoint: "", model: "", fields: {}, encryptedKey: "" });

function createAiService(dir, storage, transport = sendRequest) {
  const file = path.join(dir, "ai-config.json");
  let pending, busy = false, revision = 0;
  function read() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      return { ...defaults(), enabled: raw.enabled === true, endpoint: str(raw.endpoint, 500), model: str(raw.model, 120),
        fields: Object.fromEntries(fields.map(name => [name, raw.fields?.[name] === true])), encryptedKey: str(raw.encryptedKey, 32000) };
    } catch (_) { return defaults(); }
  }
  function load() {
    const { encryptedKey, ...config } = read();
    return { ok: true, config: { ...config, hasApiKey: Boolean(encryptedKey) } };
  }
  function write(config) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(temp, JSON.stringify(config), { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, file);
      pending = null;
      revision += 1;
      return load();
    } finally { try { fs.unlinkSync(temp); } catch (_) {} }
  }
  async function save(input) {
    if (typeof input?.enabled !== "boolean") return fail("AI 设置无效。");
    const old = read();
    const found = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
    const url = found ? endpoint(found) : null;
    const model = typeof input.model === "string" ? input.model.trim() : "";
    if ((found && !url) || (input.enabled && !url)) return fail("请填写完整 HTTPS 接口地址；本机回环服务允许 HTTP。地址不得含账号、查询参数或片段。");
    if (model.length > 120 || (input.enabled && !model)) return fail("请填入有效模型名称（最多 120 字符）。");
    const key = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    if (key.length > 4000 || /[^\x21-\x7e]/.test(key) || (key && !url)) return fail("API Key 格式不正确。");
    const currentRevision = revision;
    try {
      let encryptedKey = url?.href === old.endpoint ? old.encryptedKey : "";
      if (key) {
        if (!await storage.isAsyncEncryptionAvailable()) return fail("系统无法安全保存密钥。");
        encryptedKey = (await storage.encryptStringAsync(key)).toString("base64");
      }
      if (currentRevision !== revision) return fail("设置已改变，请重新保存。");
      return write({ enabled: input.enabled, endpoint: url?.href || "", model, encryptedKey,
        fields: Object.fromEntries(fields.map(name => [name, input.fields?.[name] === true])) });
    } catch (_) { return fail("无法保存 AI 设置或密钥。"); }
  }
  function clearKey() {
    try { return write({ ...read(), encryptedKey: "" }); }
    catch (_) { return fail("无法删除已保存的密钥。"); }
  }
  function preview(input) {
    pending = null;
    const config = read();
    if (!config.enabled) return fail("请先在设置中启用 AI 助手。");
    const url = endpoint(config.endpoint);
    const message = makeBody(config.model, config.fields, input);
    if (!url || !config.model || !message) return fail("请检查 AI 设置，并输入 1–2000 字符的问题。");
    const token = randomUUID();
    pending = { token, url, body: message.body, config, expires: Date.now() + 120000, revision };
    return { ok: true, token, destination: url.href, model: config.model, data: message.data };
  }
  async function chat(token) {
    if (!pending || pending.token !== token || pending.expires < Date.now() || busy) return fail("发送预览已失效或当前请求尚未结束，请重试。");
    const request = pending;
    pending = null;
    busy = true;
    try {
      const encrypted = request.config.encryptedKey;
      const key = encrypted ? (await storage.decryptStringAsync(Buffer.from(encrypted, "base64"))).result : "";
      if (request.revision !== revision || !read().enabled) return fail("AI 设置已更改，本次未发送。");
      if (key && request.body.includes(key)) return fail("发送内容中包含已保存的 API Key，本次未发送。");
      return await transport(request.url, request.body, key);
    } catch (_) { return fail("AI 请求失败，或无法解密密钥。请检查设置。"); }
    finally { busy = false; }
  }
  return { load, save, clearKey, preview, chat, cancel: () => { pending = null; revision += 1; } };
}

module.exports = { createAiService, endpoint, makeBody, parseAnswer, sendRequest };
