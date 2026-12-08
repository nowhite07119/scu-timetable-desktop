"use strict";
const read = document.querySelector("#read");
const preview = document.querySelector("#preview");
const statusLine = document.querySelector("#status");
const warnings = document.querySelector("#warnings");
const diagnostics = document.querySelector("#diagnostics");
const report = document.querySelector("#layout-report");
let payload;

const api = globalThis.chrome;
const inExtension = globalThis.location?.protocol === "chrome-extension:" && Boolean(api?.runtime?.id);
const canRead = inExtension && typeof api.tabs?.query === "function" && typeof api.scripting?.executeScript === "function";
document.querySelector("#open-timetable").href = TIMETABLE_URL;
const version = inExtension ? api.runtime.getManifest?.()?.version : null;
if (version) document.querySelector("#version").textContent = `v${version}`;

function status(text, isError = false) {
  statusLine.textContent = text;
  statusLine.classList.toggle("error", isError);
}

function item(list, text) {
  const li = document.createElement("li");
  li.textContent = text;
  list.appendChild(li);
}

if (!canRead) {
  read.disabled = true;
  status(inExtension ? "扩展接口不可用。请在 Edge 或 Chrome 的扩展管理页重新加载本版本。" :
    "这是扩展界面文件，不能作为网页打开。请在 Edge 或 Chrome 加载扩展，再从工具栏打开。", true);
}

read.addEventListener("click", async () => {
  if (!canRead) return;
  read.disabled = true;
  payload = null;
  preview.hidden = true;
  warnings.replaceChildren();
  diagnostics.hidden = true;
  diagnostics.open = false;
  report.value = "";
  status("正在读取…");
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (!tab || !Number.isInteger(tab.id)) throw new Error("未找到当前标签页，请回到教务课表页后重试。");
    const pageStatus = timetablePageStatus(tab.url);
    if (pageStatus === "login") throw new Error("当前是登录页。请完成登录并打开课表后再读取。");
    if (pageStatus === "home") throw new Error("当前是教务首页。先点「打开本学期课表」，等课表显示后再读取。");
    if (pageStatus !== "timetable") throw new Error("当前不是本学期课表页。请先打开本学期课表，再从工具栏读取。");
    let frames;
    try {
      frames = await api.scripting.executeScript({ target: { tabId: tab.id }, files: ["read-page.generated.js"] });
    } catch (_) {
      throw new Error("浏览器未允许读取当前页。请确认课表已加载，再从工具栏打开扩展重试。");
    }
    const [frame] = frames;
    const result = frame?.result;
    for (const warning of result?.issues || []) item(warnings, warning);
    if (result?.framesSkipped) item(warnings, "有嵌入页面未读取，请核对课表是否完整。");
    if (result?.layout?.length || result?.headers?.length) {
      // Only coordinates, dimensions and parsed period numbers are included.
      const ranges = (items) => items.map(range => range ? range.join("-") : "?").join(",");
      report.value = [`课表版式 ${version || ""}`,
        ...(result.headers || []).map(head => `星期${"日一二三四五六"[head.weekday]}：起始列${head.column} / 跨${head.colspan}列`),
        ...(result.layout || []).map(cell =>
          `行${cell.row} 列${cell.column} 跨${cell.rowspan}行/${cell.colspan}列 涉及星期=${cell.weekdayColumns} 课程块=${cell.blocks ?? "?"} 已拆=${cell.split ?? "?"} 行节次=${ranges(cell.periodRows)} 格内节次=${ranges([cell.explicitPeriod])} 左侧=${(cell.left || []).join(",") || "无"}`)].join("\n");
      diagnostics.hidden = false;
    }
    if (!result?.lessons?.length) {
      throw new Error(result?.issues?.length ? "找到课表，但没能确认可导入的课程。" : (result?.framesSkipped ? "没有识别到课程。课表可能在不可读的嵌入页里。" :
        "已进入本学期课表页，但没有识别到课程。请确认课表已显示；若表格可见，说明当前版式可能尚未适配。"));
    }
    const readerWarnings = [...(result.issues || [])];
    if (result.framesSkipped) readerWarnings.unshift("有嵌入页面未读取，请核对课表是否完整。");
    if (result.issueCount > (result.issues || []).length) readerWarnings.unshift(`共 ${result.issueCount} 条识别提示，仅列出前 20 条。`);
    payload = { format: "kebiao-import", formatVersion: 1, source: "scu-visible-timetable", exportedAt: new Date().toISOString(), lessons: result.lessons, readerWarnings };
    const pending = result.lessons.filter(lesson => !lesson.weeks || lesson.weeks === "未知").length;
    document.querySelector("#count").textContent = `识别到 ${result.lessons.length} 条课程安排${pending ? `，${pending} 条待补周次` : ""}`;
    const list = document.querySelector("#lessons");
    list.replaceChildren();
    for (const lesson of result.lessons) {
      const period = lesson.start === lesson.end ? `${lesson.start + 1}` : `${lesson.start + 1}–${lesson.end + 1}`;
      const details = [lesson.name, lesson.weeks && lesson.weeks !== "未知" ? lesson.weeks : "待补周次", lesson.place, lesson.teacher].filter(Boolean).join(" · ");
      item(list, `周${"日一二三四五六"[lesson.day]} ${period}节 · ${details}`);
    }
    preview.hidden = false;
    status(readerWarnings.length || pending ? "有待核对项，请与网页课表对照后再导出。" : "");
  } catch (error) {
    status(error.message, true);
  } finally {
    read.disabled = false;
  }
});

document.querySelector("#copy-layout").addEventListener("click", async () => {
  if (!report.value) return;
  try {
    await navigator.clipboard.writeText(report.value);
    status("已复制版式诊断。");
  } catch (_) {
    report.focus();
    report.select();
    status("已选中版式诊断。");
  }
});

document.querySelector("#download").addEventListener("click", () => {
  if (!payload) return;
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "川大课表.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
});
