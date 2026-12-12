"use strict";
const select = document.getElementById("week");
const root = document.getElementById("schedule");
let data = null;
let pinned = true;
const auto = document.createElement("option");
auto.value = "auto";
auto.textContent = "自动";
select.appendChild(auto);
for (let week = 1; week <= 52; week++) {
  const option = document.createElement("option"); option.value = String(week); option.textContent = `第 ${week} 周`; select.appendChild(option);
}
select.value = "auto";
const weekOptions = { weekday: "short", month: "numeric", day: "numeric" };
const localDay = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
function displayWeek() {
  if (select.value !== "auto") return Number(select.value);
  const start = new Date(data.semester + "T00:00:00");
  return Number.isNaN(start.getTime()) ? data.week :
    Math.max(1, Math.min(52, Math.floor((localDay(new Date()) - localDay(start)) / (7 * 86400000)) + 1));
}
function render() {
  root.replaceChildren();
  if (!data) return;
  const week = displayWeek();
  document.getElementById("date").textContent = `第 ${week} 周` + (select.value === "auto" ? ` · ${new Date().toLocaleDateString("zh-CN", weekOptions)}` : "");
  const lessons = data.lessons.filter(lesson => {
    const weeks = KebiaoImportCore.lessonWeeks(lesson);
    return weeks?.has(week);
  }).sort((a, b) => a.day - b.day || a.start - b.start || a.end - b.end);
  if (!lessons.length) {
    const empty = document.createElement("div"); empty.className = "empty"; empty.textContent = "所选周没有课程安排"; root.appendChild(empty); return;
  }
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const entries = lessons.filter(lesson => lesson.day === day);
    if (!entries.length) continue;
    const section = document.createElement("section"); section.className = "day";
    const title = document.createElement("h2"); title.textContent = `周${"日一二三四五六"[day]}`; section.appendChild(title);
    for (const lesson of entries) {
      const item = document.createElement("article"); item.className = "lesson";
      const time = document.createElement("div"); time.className = "time";
      const start = (data.times[lesson.start] || "").split("-")[0];
      const end = (data.times[lesson.end] || "").split("-")[1];
      time.textContent = start && end ? `${start}–${end}` : `${lesson.start + 1}–${lesson.end + 1} 节`;
      const detail = document.createElement("div");
      const name = document.createElement("div"); name.className = "name"; name.textContent = lesson.name;
      const meta = document.createElement("div"); meta.className = "meta";
      meta.textContent = [lesson.place, lesson.teacher, lesson.weeks].filter(Boolean).join(" · ");
      detail.append(name, meta); item.append(time, detail); section.appendChild(item);
    }
    root.appendChild(section);
  }
}
async function refresh() {
  data = await window.kebiaoAPI.widgetData();
  render();
}
select.addEventListener("change", render);
const weekHeading = document.getElementById("weekHeading");
let lastWheelChange = -Infinity;
weekHeading.addEventListener("wheel", event => {
  if (!data || event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const current = displayWeek();
  if (!Number.isInteger(current)) return;
  event.preventDefault();
  const next = Math.min(52, Math.max(1, current + Math.sign(event.deltaY)));
  const now = Date.now();
  if (next === current || now - lastWheelChange < 160) return;
  lastWheelChange = now;
  select.value = String(next);
  render();
}, { passive: false });
weekHeading.addEventListener("dblclick", () => window.kebiaoAPI.focusMain());
document.getElementById("pin").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    pinned = await window.kebiaoAPI.setWidgetPin(!pinned);
    button.title = pinned ? "取消置顶" : "保持在最前面";
    button.setAttribute("aria-pressed", String(pinned));
  } finally { button.disabled = false; }
});
document.getElementById("main").addEventListener("click", () => window.kebiaoAPI.focusMain());
window.kebiaoAPI.onWidgetRefresh(refresh);
refresh();
setInterval(refresh, 30000);
