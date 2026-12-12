(function () {
  "use strict";

  const CORE = window.KebiaoAssistantCore;
  const API = window.kebiaoAPI || {};
  const TODO_STORAGE_KEY = "kebiao.assistant.todos.fallback.v1";
  let todos = [];
  let todoTimer = null;
  const sent = new Set();

  const $ = id => document.getElementById(id);
  const localDate = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  const escapeText = value => String(value == null ? "" : value);

  function setAssistantResult(text, empty = false) {
    const result = $("assistantResult");
    result.classList.toggle("empty", empty);
    result.textContent = text;
  }

  function setTodoStatus(text) {
    $("assistantTodoStatus").textContent = text || "";
  }

  function todoId() {
    return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `todo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  async function loadTodos() {
    try {
      const result = await API.assistantLoad?.();
      if (result?.ok && result.json) {
        todos = JSON.parse(result.json).todos || [];
        return;
      }
      if (result?.corrupt) setTodoStatus(`待办数据无法读取：${result.error || "文件损坏"}`);
    } catch (_) {}
    try {
      const fallback = JSON.parse(localStorage.getItem(TODO_STORAGE_KEY) || "null");
      todos = Array.isArray(fallback) ? fallback : [];
    } catch (_) { todos = []; }
  }

  async function saveTodos() {
    const payload = JSON.stringify({ schemaVersion: 1, todos });
    try {
      if (API.assistantSave) {
        const result = await API.assistantSave(payload);
        if (!result?.ok) throw new Error(result?.error || "待办保存失败");
      } else {
        localStorage.setItem(TODO_STORAGE_KEY, JSON.stringify(todos));
      }
      return true;
    } catch (error) {
      setTodoStatus(`待办保存失败：${error.message}`);
      return false;
    }
  }

  function todoRepeatText(repeat) {
    return { once: "仅一次", daily: "每天", weekdays: "工作日", weekly: "每周" }[repeat] || "仅一次";
  }

  function todoMatchesDate(todo, date) {
    const target = CORE.formatDate(date);
    if (todo.date === target) return true;
    if (todo.repeat === "daily" && target >= todo.date) return true;
    if (todo.repeat === "weekdays" && target >= todo.date && date.getDay() >= 1 && date.getDay() <= 5) return true;
    if (todo.repeat === "weekly" && target >= todo.date && date.getDay() === CORE.parseDateInput(todo.date).getDay()) return true;
    return false;
  }

  function todoWhen(todo) {
    const range = todo.start == null ? "不指定时段" : CORE.periodText(todo.start, todo.end == null ? todo.start : todo.end);
    return `${todo.date} · ${range} · ${todoRepeatText(todo.repeat)}`;
  }

  function renderTodos() {
    const list = $("assistantTodoList");
    list.replaceChildren();
    const ordered = todos.slice().sort((a, b) => `${a.date}${a.start ?? 99}`.localeCompare(`${b.date}${b.start ?? 99}`));
    if (!ordered.length) {
      const empty = document.createElement("li");
      empty.className = "assistant-status";
      empty.textContent = "还没有本地待办。";
      list.appendChild(empty);
      return;
    }
    ordered.forEach(todo => {
      const item = document.createElement("li");
      item.className = `assistant-todo-item${todo.completed ? " done" : ""}`;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = todo.completed === true;
      checkbox.title = "标记完成";
      checkbox.addEventListener("change", async () => {
        todo.completed = checkbox.checked;
        todo.updatedAt = new Date().toISOString();
        if (await saveTodos()) renderTodos();
      });
      const text = document.createElement("span");
      const title = document.createElement("b");
      title.textContent = escapeText(todo.title);
      const meta = document.createElement("small");
      meta.textContent = todoWhen(todo);
      text.append(title, meta);
      const remove = document.createElement("button");
      remove.className = "danger";
      remove.type = "button";
      remove.textContent = "删除";
      remove.title = "删除本地待办";
      remove.addEventListener("click", async () => {
        todos = todos.filter(itemValue => itemValue.id !== todo.id);
        if (await saveTodos()) { renderTodos(); setTodoStatus("待办已删除。"); }
      });
      item.append(checkbox, text, remove);
      list.appendChild(item);
    });
  }

  function formatLessons(result) {
    const header = `${result.dateText} · 第 ${result.week} 教学周 · ${result.lessons.length ? `共 ${result.lessons.length} 节课` : "没有已确认的课程"}`;
    const lines = result.lessons.map(lesson => `${CORE.DAY_NAME[lesson.day]} ${CORE.periodText(lesson.start, lesson.end)} ${lesson.name}${lesson.place ? ` · ${lesson.place}` : ""}`);
    if (result.unknownWeeks) lines.push(`还有 ${result.unknownWeeks} 条课程周次未知，未猜测是否在当天上课。`);
    return [header, ...lines].join("\n");
  }

  function formatWeekLessons(result) {
    const scope = result.day == null ? `第${result.week}教学周` : `第${result.week}教学周 · ${CORE.DAY_NAME[result.day]}`;
    const header = `${scope} · ${result.lessons.length ? `共 ${result.lessons.length} 节课` : "没有已确认的课程"}`;
    const lines = result.lessons.map(lesson => `${CORE.DAY_NAME[lesson.day]} ${CORE.periodText(lesson.start, lesson.end)} ${lesson.name}${lesson.place ? ` · ${lesson.place}` : ""}`);
    if (result.unknownWeeks) lines.push(`还有 ${result.unknownWeeks} 条课程周次未知，未猜测是否在本教学周上课。`);
    return [header, ...lines].join("\n");
  }

  function runQuery(value) {
    const bridge = window.kebiaoAssistantBridge;
    const snapshot = bridge?.snapshot?.();
    if (!snapshot || !CORE) { setAssistantResult("助手尚未准备好，请稍后再试。", false); return; }
    const query = CORE.parseQuery(value);
    if (query.intent === "invalid-date") { setAssistantResult("日期无法识别，请使用“今天”“明天”、YYYY-MM-DD 或“9月16日”。", false); return; }
    if (query.intent === "invalid-week") { setAssistantResult("教学周无法识别，请使用“第 3 周有什么课”或“下周三有什么课”。", false); return; }
    if (query.intent === "next") {
      const next = CORE.nextCourse(snapshot.lessons, snapshot.startDate, new Date(), window.KebiaoImportCore.lessonWeeks);
      if (next.reason === "missing-start") { setAssistantResult("请先在“学期设置”中填写第 1 周的周一，助手才能按日期和周次判断下一节课。", false); return; }
      if (next.none) { setAssistantResult("未来 7 天没有找到已确认周次的课程。", false); return; }
      setAssistantResult(`${CORE.formatDate(next.date)} · 第 ${next.week} 教学周\n${CORE.periodText(next.lesson.start, next.lesson.end)} ${next.lesson.name}${next.lesson.place ? ` · ${next.lesson.place}` : ""}`, false);
      return;
    }
    if (query.scope === "week") {
      const result = CORE.scheduleForWeek(snapshot.lessons, query.week, window.KebiaoImportCore.lessonWeeks, query.day);
      if (query.intent === "count") { setAssistantResult(`第${query.week}教学周${query.day == null ? "" : ` · ${CORE.DAY_NAME[query.day]}`}共有 ${result.lessons.length} 节课。`, false); return; }
      if (query.intent === "least-day") { const summary = CORE.weekSummary(snapshot.lessons, query.week, window.KebiaoImportCore.lessonWeeks); setAssistantResult(`第${query.week}教学周课最少：${summary.leastDays.map(item => CORE.DAY_NAME[item.day]).join("、")}（${summary.leastDays[0].count} 节）`, false); return; }
      if (query.intent === "free-window") { const slots = result.lessons.length ? CORE.freeSlots(result.lessons) : CORE.freeSlots([]); const longest = slots.slice().sort((a, b) => (b.end - b.start) - (a.end - a.start))[0]; setAssistantResult(longest ? `第${query.week}教学周${query.day == null ? "" : ` · ${CORE.DAY_NAME[query.day]}`}最长连续空闲：${longest.periods}（${longest.time}）` : "没有可用空闲时段。", false); return; }
      if (query.intent === "free") {
        setAssistantResult("“空闲”目前需要指定某一天，例如“第 3 周周三有空吗”。", false);
        return;
      }
      if (query.intent === "conflicts") {
        const found = CORE.conflicts(result.lessons);
        setAssistantResult(found.length ? `${formatWeekLessons(result)}\n${found.length} 组课程重叠：\n${found.map(item => `${item.periods}：${item.first.name} ↔ ${item.second.name}`).join("\n")}` : `${formatWeekLessons(result)}\n没有检测到课程重叠。`, false);
        return;
      }
      setAssistantResult(formatWeekLessons(result), false);
      return;
    }
    if (query.scope === "relative-week") {
      const currentWeek = CORE.weekForDate(snapshot.startDate, new Date());
      if (currentWeek == null) { setAssistantResult("请先在“学期设置”中填写第 1 周的周一，助手才能判断“本周/下周/下下周”。", false); return; }
      const week = currentWeek + query.weekOffset;
      if (week < 1 || week > 52) { setAssistantResult("目标教学周不在当前学期范围内。", false); return; }
      if (query.day == null) {
        if (query.intent === "count") { setAssistantResult(`第${week}教学周共有 ${CORE.scheduleForWeek(snapshot.lessons, week, window.KebiaoImportCore.lessonWeeks).lessons.length} 节课。`, false); return; }
        if (query.intent === "least-day") { const summary = CORE.weekSummary(snapshot.lessons, week, window.KebiaoImportCore.lessonWeeks); setAssistantResult(`第${week}教学周课最少：${summary.leastDays.map(item => CORE.DAY_NAME[item.day]).join("、")}（${summary.leastDays[0].count} 节）`, false); return; }
        setAssistantResult(formatWeekLessons(CORE.scheduleForWeek(snapshot.lessons, week, window.KebiaoImportCore.lessonWeeks)), false);
        return;
      }
      const date = CORE.dateForWeekDay(snapshot.startDate, week, query.day);
      const result = CORE.scheduleForDate(snapshot.lessons, date, snapshot.startDate, window.KebiaoImportCore.lessonWeeks);
      if (query.intent === "count") { setAssistantResult(`${result.dateText} 共有 ${result.lessons.length} 节课。`, false); return; }
      if (query.intent === "free-window") { const longest = CORE.freeSlots(result.lessons).slice().sort((a, b) => (b.end - b.start) - (a.end - a.start))[0]; setAssistantResult(longest ? `${result.dateText} 最长连续空闲：${longest.periods}（${longest.time}）` : "没有可用空闲时段。", false); return; }
      if (query.intent === "free") {
        const slots = CORE.freeSlots(result.lessons);
        setAssistantResult(`${result.dateText} · 第 ${result.week} 教学周\n${slots.length ? slots.map(slot => `${slot.periods}（${slot.time}）`).join("、") : "当天没有空闲节次"}`, false);
        return;
      }
      if (query.intent === "conflicts") {
        const found = CORE.conflicts(result.lessons);
        setAssistantResult(found.length ? `${result.dateText} 有 ${found.length} 组冲突：\n${found.map(item => `${item.periods}：${item.first.name} ↔ ${item.second.name}`).join("\n")}` : `${result.dateText} 没有检测到课程重叠。`, false);
        return;
      }
      setAssistantResult(formatLessons(result), false);
      return;
    }
    const result = CORE.scheduleForDate(snapshot.lessons, query.date, snapshot.startDate, window.KebiaoImportCore.lessonWeeks);
    if (result.reason === "missing-start") { setAssistantResult("请先在“学期设置”中填写第 1 周的周一，助手才能判断指定日期对应的教学周。", false); return; }
    if (result.reason === "out-of-term") { setAssistantResult(`${CORE.formatDate(query.date)} 不在当前学期的第 1-52 周范围内，未猜测课程。`, false); return; }
    if (result.reason !== undefined && !result.ok) { setAssistantResult("日期无法识别，请重新输入。", false); return; }
    if (query.intent === "count") { setAssistantResult(`${result.dateText} 共有 ${result.lessons.length} 节课。`, false); return; }
    if (query.intent === "free-window") { const longest = CORE.freeSlots(result.lessons).slice().sort((a, b) => (b.end - b.start) - (a.end - a.start))[0]; setAssistantResult(longest ? `${result.dateText} 最长连续空闲：${longest.periods}（${longest.time}）` : "没有可用空闲时段。", false); return; }
    if (query.intent === "free") {
      const slots = CORE.freeSlots(result.lessons);
      setAssistantResult(`${result.dateText} · 第 ${result.week} 教学周\n${slots.length ? slots.map(slot => `${slot.periods}（${slot.time}）`).join("、") : "当天没有空闲节次"}${result.unknownWeeks ? `\n另有 ${result.unknownWeeks} 条课程周次未知，未计入。` : ""}`, false);
      return;
    }
    if (query.intent === "conflicts") {
      const found = CORE.conflicts(result.lessons);
      setAssistantResult(found.length ? `${result.dateText} 有 ${found.length} 组冲突：\n${found.map(item => `${item.periods}：${item.first.name} ↔ ${item.second.name}`).join("\n")}` : `${result.dateText} 没有检测到课程重叠。`, false);
      return;
    }
    setAssistantResult(formatLessons(result), false);
  }

  function fillPeriods() {
    [$("assistantTodoStart"), $("assistantTodoEnd")].forEach(select => {
      for (let index = 0; index < 12; index += 1) {
        const option = document.createElement("option");
        option.value = index;
        option.textContent = CORE.periodText(index);
        select.appendChild(option);
      }
    });
  }

  async function addTodo() {
    const title = $("assistantTodoTitle").value.trim();
    const dateText = $("assistantTodoDate").value;
    if (!title || !dateText) { setTodoStatus("请填写待办内容和日期。"); return; }
    const date = CORE.parseDateInput(dateText);
    if (!date) { setTodoStatus("日期格式不正确。"); return; }
    const startValue = $("assistantTodoStart").value;
    const endValue = $("assistantTodoEnd").value;
    const start = startValue === "" ? null : Number(startValue);
    const end = endValue === "" ? start : Number(endValue);
    if (start != null && end != null && end < start) { setTodoStatus("结束节不能早于开始节。"); return; }
    const snapshot = window.kebiaoAssistantBridge.snapshot();
    if (start != null && snapshot.startDate) {
      const schedule = CORE.scheduleForDate(snapshot.lessons, date, snapshot.startDate, window.KebiaoImportCore.lessonWeeks);
      if (schedule.ok) {
        const clashes = schedule.lessons.filter(lesson => lesson.start <= end && start <= lesson.end);
        if (clashes.length && !confirm(`这个待办会与 ${clashes.map(item => item.name).join("、")} 冲突，仍要保存吗？`)) return;
      }
    } else if (start != null && !snapshot.startDate && !confirm("尚未设置学期第一周，暂时无法检查课程冲突。仍要保存吗？")) return;
    const now = new Date().toISOString();
    todos.push({ id: todoId(), title, date: dateText, start, end, repeat: $("assistantTodoRepeat").value, completed: false, notes: "", createdAt: now, updatedAt: now });
    if (!await saveTodos()) return;
    $("assistantTodoTitle").value = "";
    setTodoStatus("待办已保存到本机。");
    renderTodos();
  }

  function checkTodoReminders() {
    const bridge = window.kebiaoAssistantBridge;
    if (!bridge?.reminderEnabled?.() || !todos.length) return;
    const now = new Date();
    todos.forEach(todo => {
      if (todo.completed || todo.start == null || !todoMatchesDate(todo, now)) return;
      const hm = CORE.PERIOD_TIMES[todo.start].split("-")[0].split(":").map(Number);
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hm[0], hm[1]);
      const diff = (at - now) / 60000;
      const key = `${todo.id}|${CORE.formatDate(now)}|${todo.start}`;
      if (diff > 0 && diff <= bridge.reminderAhead() && !sent.has(key)) {
        sent.add(key);
        bridge.notify("待办提醒", `${todo.title} · ${CORE.periodText(todo.start, todo.end == null ? todo.start : todo.end)}`);
      }
    });
  }

  async function openAssistant() {
    $("assistantMask").classList.add("on");
    await loadTodos();
    renderTodos();
    if (!$('assistantTodoDate').value) $("assistantTodoDate").value = localDate();
    setAssistantResult("输入问题或点击上面的快捷查询。", true);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    fillPeriods();
    $("assistantTodoDate").value = localDate();
    $("btnAssistant").addEventListener("click", openAssistant);
    $("btnAssistantAsk").addEventListener("click", () => runQuery($("assistantQuery").value));
    $("assistantQuery").addEventListener("keydown", event => { if (event.key === "Enter") runQuery($("assistantQuery").value); });
    document.querySelectorAll("[data-assistant-query]").forEach(button => button.addEventListener("click", () => {
      const query = button.dataset.assistantQuery;
      $("assistantQuery").value = query;
      runQuery(query);
    }));
    $("btnAssistantTodoAdd").addEventListener("click", addTodo);
    await loadTodos();
    renderTodos();
    todoTimer = setInterval(checkTodoReminders, 30000);
  });
})();
