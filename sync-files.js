"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { normalizeSyncPayload, MAX_SYNC_BYTES } = require("./sync-core");
const NAME = "kebiao-sync.json";
const messages = {
  folder: "请先选择同步文件夹。", unavailable: "同步文件夹不存在或暂不可用。", missing: "未找到同步文件，请先在来源电脑导出，并等待同步盘完成传输。",
  corrupt: "同步文件不完整或格式不正确。", version: "同步文件版本过高，请更新应用后再读取。", size: "同步文件超过 5 MB 限制。",
  permission: "没有访问同步文件夹或文件的权限，或文件被占用。", read: "无法读取同步文件。", write: "无法写入同步文件，原文件未被主动删除。",
};
const failure = code => ({ ok: false, code, error: `${messages[code]} 当前课表未改变。` });

async function resolveFolder(folder) {
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return failure("folder");
  try { return (await fs.stat(folder)).isDirectory() ? { ok: true, path: path.resolve(folder) } : failure("unavailable"); }
  catch (error) { return failure(["EACCES", "EPERM"].includes(error.code) ? "permission" : "unavailable"); }
}

function parse(json) {
  try {
    const value = JSON.parse(json);
    if ((Number.isInteger(value?.syncFormat) && value.syncFormat > 1) || Number.isInteger(value?.schemaVersion ?? value?.version) && (value.schemaVersion ?? value.version) > 2) return failure("version");
    return { ok: true, value, terms: normalizeSyncPayload(value).payload.terms };
  } catch (_) { return failure("corrupt"); }
}

async function readSync(folder, includeData = false) {
  const resolved = await resolveFolder(folder);
  if (!resolved.ok) return resolved;
  let handle;
  try {
    const target = path.join(resolved.path, NAME);
    if (!(await fs.lstat(target)).isFile()) return failure("corrupt");
    handle = await fs.open(target, "r");
    const stat = await handle.stat();
    if (!stat.isFile()) return failure("corrupt");
    if (stat.size > MAX_SYNC_BYTES) return failure("size");
    const bytes = Buffer.allocUnsafe(MAX_SYNC_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_SYNC_BYTES) return failure("size");
    const after = await handle.stat();
    if (length !== stat.size || stat.mtimeMs !== after.mtimeMs || stat.size !== after.size) return failure("read");
    const contents = bytes.subarray(0, length);
    const json = new TextDecoder("utf-8", { fatal: true }).decode(contents);
    const parsed = parse(json);
    if (!parsed.ok) return parsed;
    return { ok: true, ...(includeData ? { json } : {}), metadata: { size: length, modifiedAt: stat.mtime.toISOString(),
      fingerprint: createHash("sha256").update(contents).digest("hex"), termCount: parsed.terms.length,
      lessonCount: parsed.terms.reduce((total, term) => total + term.lessons.length, 0) } };
  } catch (error) {
    return failure(error.code === "ENOENT" ? "missing" : ["EACCES", "EPERM", "EBUSY"].includes(error.code) ? "permission" : error instanceof TypeError ? "corrupt" : "read");
  } finally { if (handle) await handle.close().catch(() => {}); }
}

async function writeSync(folder, json) {
  const resolved = await resolveFolder(folder);
  if (!resolved.ok) return resolved;
  if (typeof json !== "string") return failure("corrupt");
  if (Buffer.byteLength(json) > MAX_SYNC_BYTES) return failure("size");
  const parsed = parse(json.replace(/^\uFEFF/, ""));
  if (!parsed.ok) return parsed;
  const temp = path.join(resolved.path, `.${NAME}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, json, { flag: "wx" });
    await fs.rename(temp, path.join(resolved.path, NAME));
    return { ok: true };
  } catch (error) { return failure(["EACCES", "EPERM", "EBUSY"].includes(error.code) ? "permission" : "write"); }
  finally { await fs.unlink(temp).catch(() => {}); }
}

module.exports = { resolveFolder, readSync, writeSync };
