"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8").replace(/\r\n/g, "\n");
const files = ["extension/page-policy.js", "app/import-core.js", "app/web-import.js", "extension-source/ReadPage.js"];
const generated = "extension/read-page.generated.js";
const script = `(() => {\n"use strict";\nconst window = Object.create(null);\nconst module = undefined;\nconst demo = false;\n${files.map(read).join("\n")}\n})()`;
const probe = new vm.Script(script).runInNewContext({ URL, document: { URL: "https://scu.edu.cn.example.org/" } });
if (probe.lessons.length) throw new Error("Origin guard failed");
if (process.argv.includes("--check")) {
  if (read(generated) !== script) throw new Error("Generated extension reader is out of date. Run npm run build:extension.");
  console.log("Generated extension reader matches its source.");
} else {
  fs.writeFileSync(path.join(root, generated), script);
}
