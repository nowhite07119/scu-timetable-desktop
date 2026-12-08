const empty = { lessons: [], issues: [], framesSkipped: 0 };
const school = (url) => url.protocol === "https:" && (!url.port || url.port === "443") &&
  (url.hostname === "scu.edu.cn" || url.hostname.endsWith(".scu.edu.cn"));
const allowed = (doc) => demo ? doc.URL === "about:blank" : typeof timetablePageStatus === "function" ?
  timetablePageStatus(doc.URL) === "timetable" : school(new URL(doc.URL));
const allowedFrame = (doc) => {
  if (demo || typeof timetablePageStatus !== "function") return allowed(doc);
  const state = timetablePageStatus(doc.URL);
  return state === "timetable" || (state === "other-school-page" && new URL(doc.URL).origin === new URL(document.URL).origin);
};
if (!allowed(document)) return empty;

const visible = (el) => {
  const style = el.ownerDocument.defaultView.getComputedStyle(el);
  return el.getClientRects().length > 0 && style.visibility === "visible" &&
    !el.closest("[hidden], [aria-hidden='true']");
};
const tables = [];
let framesSkipped = 0;
const weekdays = /^(周|星期|礼拜)[一二三四五六日天]$/;
function find(doc, depth) {
  for (const table of Array.from(doc.querySelectorAll("table")).slice(0, 150)) {
    if (tables.length >= 24) break;
    if (!visible(table) || table.rows.length < 2 || table.rows.length > 120) continue;
    const rows = Array.from(table.rows).filter(visible);
    if (rows.length !== table.rows.length) continue; // Keep rowspan coordinates valid.
    if (!rows.slice(0, 6).some((row) => Array.from(row.cells).slice(0, 24).filter((cell) =>
      visible(cell) && weekdays.test(cell.innerText.replace(/\s/g, ""))).length >= 3)) continue;
    tables.push(table);
  }
  if (depth >= 2) return;
  for (const frame of Array.from(doc.querySelectorAll("iframe,frame")).filter(visible).slice(0, 20)) {
    if (frame.contentDocument && allowedFrame(frame.contentDocument)) find(frame.contentDocument, depth + 1);
    else framesSkipped++;
  }
}
find(document, 0);

const result = window.KebiaoWebImport.fromTables(tables, node => (node.innerText || "").slice(0, 4000), visible, true);
return { lessons: result.lessons, issues: result.issues.slice(0, 20), issueCount: result.issues.length,
  layout: result.layout, headers: result.headers, framesSkipped };
