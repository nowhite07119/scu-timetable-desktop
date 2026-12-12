"use strict";

const fs = require("fs");
const path = require("path");

const CURRENT_SCHEMA_VERSION = 2;

function isCoursePayloadFile(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) return false;
    const payload = JSON.parse(fs.readFileSync(file, "utf8"));
    const version = payload?.schemaVersion ?? payload?.version ?? 0;
    if (!payload || Array.isArray(payload) || !Number.isInteger(version) ||
      version < 0 || version > CURRENT_SCHEMA_VERSION) return false;
    if (version < 2) return Array.isArray(payload.lessons) && payload.lessons.length <= 500;
    if (!Array.isArray(payload.terms) || !payload.terms.length || typeof payload.activeTermId !== "string") return false;
    return payload.terms.length <= 32 && payload.terms.some(term => term?.id === payload.activeTermId) &&
      payload.terms.every(term => term && typeof term.id === "string" && Array.isArray(term.lessons)) &&
      payload.terms.reduce((total, term) => total + term.lessons.length, 0) <= 500;
  } catch (_) {
    return false;
  }
}

function migrateLegacyCourseData(legacyDirectory, targetDirectory, options = {}) {
  if (options.enabled === false) return { migrated: false, reason: "disabled" };

  const sourceFile = path.join(legacyDirectory, "kebiao.json");
  if (!fs.existsSync(sourceFile)) return { migrated: false, reason: "source-missing" };
  if (!isCoursePayloadFile(sourceFile)) return { migrated: false, reason: "source-invalid" };

  if (fs.existsSync(targetDirectory)) {
    if (!fs.statSync(targetDirectory).isDirectory()) return { migrated: false, reason: "target-not-directory" };
    if (fs.readdirSync(targetDirectory).length !== 0) return { migrated: false, reason: "target-not-empty" };
  }

  const parent = path.dirname(targetDirectory);
  fs.mkdirSync(parent, { recursive: true });
  const staging = path.join(parent, `.${path.basename(targetDirectory)}.migration-${process.pid}-${Date.now()}`);
  try {
    fs.mkdirSync(staging);
    fs.copyFileSync(sourceFile, path.join(staging, "kebiao.json"), fs.constants.COPYFILE_EXCL);

    const sourceBackups = path.join(legacyDirectory, "backups");
    if (fs.existsSync(sourceBackups) && fs.lstatSync(sourceBackups).isDirectory()) {
      const validBackups = fs.readdirSync(sourceBackups).filter(name =>
        /^kebiao-[A-Za-z0-9-]+\.json$/.test(name) &&
        isCoursePayloadFile(path.join(sourceBackups, name))
      );
      if (validBackups.length) {
        const targetBackups = path.join(staging, "backups");
        fs.mkdirSync(targetBackups);
        for (const name of validBackups) {
          fs.copyFileSync(path.join(sourceBackups, name), path.join(targetBackups, name), fs.constants.COPYFILE_EXCL);
        }
      }
    }

    if (fs.existsSync(targetDirectory)) {
      if (fs.readdirSync(targetDirectory).length !== 0) {
        return { migrated: false, reason: "target-changed" };
      }
      fs.rmdirSync(targetDirectory);
    }
    fs.renameSync(staging, targetDirectory);
    return { migrated: true };
  } catch (error) {
    return { migrated: false, reason: "copy-failed", error };
  } finally {
    try { fs.rmSync(staging, { recursive: true, force: true }); } catch (_) {}
  }
}

module.exports = { migrateLegacyCourseData };
