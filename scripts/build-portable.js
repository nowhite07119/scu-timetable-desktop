"use strict";
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../package.json");
const root = path.join(__dirname, "..");
const [, , runtimeArg, outputArg] = process.argv;
const runtime = fs.realpathSync(runtimeArg || path.join(root, "node_modules/electron/dist"));
const output = path.resolve(outputArg || path.join(root, "dist", `scu-timetable-${pkg.version}-win-x64`));
const relative = path.relative(runtime, output);
if (!relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
  throw new Error("Output directory cannot be inside the Electron runtime directory");
}
if (fs.existsSync(output)) throw new Error(`Output already exists: ${output}`);
const version = fs.readFileSync(path.join(runtime, "version"), "utf8").trim().replace(/^v/, "");
if (version !== pkg.devDependencies.electron) throw new Error(`Expected Electron ${pkg.devDependencies.electron}; found ${version}`);
const appName = "\u6211\u7684\u8bfe\u8868";
const extensionName = "\u5ddd\u5927\u8bfe\u8868\u63d2\u4ef6";
const guideName = "\u4f7f\u7528\u8bf4\u660e.txt";
const exe = ["electron.exe", `${appName}.exe`].find(name => fs.existsSync(path.join(runtime, name)));
if (!exe || !["LICENSE", "LICENSES.chromium.html"].every(name => fs.existsSync(path.join(runtime, name)))) {
  throw new Error("Supply a complete Windows Electron runtime with LICENSE and LICENSES.chromium.html");
}
const program = path.join(output, appName);
const app = path.join(program, "resources", "app");
fs.mkdirSync(app, { recursive: true });
for (const name of fs.readdirSync(runtime)) {
  if ([exe, "resources", "ocr"].includes(name)) continue;
  fs.cpSync(path.join(runtime, name), path.join(program, name), { recursive: true, force: false, errorOnExist: true });
}
for (const name of ["LICENSE", "LICENSES.chromium.html"]) {
  fs.copyFileSync(path.join(runtime, name), path.join(program, name));
}
fs.copyFileSync(path.join(runtime, exe), path.join(program, `${appName}.exe`));
const stage = (base, from, to = from) => fs.cpSync(path.join(root, from), path.join(base, to), { recursive: true });
for (const name of ["package.json", "main.js", "preload.js", "browser-preload.js", "data-store.js", "assistant-store.js", "user-data-migration.js", "widget-bounds.js", "ocr-layout.js", "sync-core.js", "sync-files.js", "ai-service.js", "app"]) stage(app, name);
stage(program, "ocr");
stage(output, "extension", extensionName);
stage(output, guideName);
stage(output, "启动我的课表.cmd");
stage(output, "启动我的课表.ps1");
stage(output, "README.md");
stage(output, "CHANGELOG.md");
stage(output, "RELEASE_NOTES.md");
stage(output, "screenshots");
stage(output, "LICENSE", "项目LICENSE.txt");
stage(output, "THIRD-PARTY-NOTICES.md");
stage(output, "test/demo-scu-layout.json", "\u79bb\u7ebf\u8bfe\u8868\u6837\u4f8b.json");
stage(output, "examples/ocr-demo.pdf", "\u79bb\u7ebf\u8bc6\u522b\u6837\u4f8b.pdf");
stage(output, "examples/ocr-demo.png", "\u79bb\u7ebf\u8bc6\u522b\u6837\u4f8b.png");
console.log(`Built portable directory: ${output}`);
