"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAiService, endpoint, makeBody, parseAnswer } = require("../ai-service");

test("AI endpoint policy allows HTTPS and loopback only", () => {
  assert.ok(endpoint("https://example.com/v1/chat/completions"));
  assert.ok(endpoint("http://localhost:1234/v1/chat/completions"));
  assert.equal(endpoint("http://example.com/v1/chat/completions"), null);
  assert.equal(endpoint("https://user:pass@example.com/v1/chat/completions"), null);
});

test("AI request body keeps context opt-in and excludes identity fields", () => {
  const result = makeBody("demo", { date: true, courses: true, places: true, todos: false }, {
    question: "下周有什么课", date: "2026-09-14", week: 2,
    fields: { date: true, courses: true, places: true, todos: false },
    courses: [{ name: "高数", day: 1, start: 0, end: 1, place: "A101", teacher: "不应发送", account: "不应发送" }],
  });
  assert.ok(result.body.includes("高数"));
  assert.ok(result.body.includes("A101"));
  assert.equal(result.body.includes("不应发送"), false);
  assert.equal(result.body.includes("account"), false);
});

test("AI stays off until explicitly enabled and parses compatible response", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kebiao-ai-test-"));
  const storage = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async value => Buffer.from(value), decryptStringAsync: async value => ({ result: value.toString() }) };
  const service = createAiService(dir, storage, async (_url, _body, key) => parseAnswer({ choices: [{ message: { content: "回答" } }] }, key));
  assert.equal(service.load().config.enabled, false);
  assert.equal(service.preview({ question: "测试", fields: {} }).ok, false);
  assert.equal((await service.save({ enabled: true, endpoint: "https://example.com/chat", model: "demo", apiKey: "secret", fields: {} })).ok, true);
  const preview = service.preview({ question: "测试", fields: {} });
  assert.equal(preview.ok, true);
  const result = await service.chat(preview.token);
  assert.deepEqual(result, { ok: true, text: "回答" });
  assert.equal(service.load().config.hasApiKey, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
