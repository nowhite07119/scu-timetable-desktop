(function (root) {
  "use strict";

  const MAX_WEEK = 52;
  const PERIOD_TIMES = [
    "08:00-08:45", "08:55-09:40", "10:00-10:45", "10:55-11:40",
    "14:00-14:45", "14:55-15:40", "15:50-16:35", "16:55-17:40",
    "17:50-18:35", "19:30-20:15", "20:25-21:10", "21:20-22:05",
  ];
  const DAY_NAME = { 0: "周日", 1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六" };

  function copyDate(value) {
    const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    date.setHours(0, 0, 0, 0);
    return date;
  }

  function formatDate(date) {
    const d = copyDate(date);
    if (!d) return "";
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function parseDateInput(value, now = new Date()) {
    const base = copyDate(now) || copyDate(new Date());
    const text = String(value || "").trim();
    if (!text || /^(今天|今日)$/.test(text)) return base;
    if (text === "明天") { base.setDate(base.getDate() + 1); return base; }
    if (text === "后天") { base.setDate(base.getDate() + 2); return base; }
    let match = text.match(/^(\d{4})[-年](\d{1,2})[-月](\d{1,2})日?$/);
    if (!match) match = text.match(/^(\d{1,2})月(\d{1,2})日?$/);
    if (match) {
      const year = match.length === 4 ? Number(match[1]) : base.getFullYear();
      const month = match.length === 4 ? Number(match[2]) : Number(match[1]);
      const day = match.length === 4 ? Number(match[3]) : Number(match[2]);
      const date = new Date(year, month - 1, day);
      date.setHours(0, 0, 0, 0);
      return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      const [year, month, day] = text.split("-").map(Number);
      const date = new Date(year, month - 1, day);
      date.setHours(0, 0, 0, 0);
      return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
    }
    return null;
  }

  function weekForDate(startDate, date) {
    const start = parseDateInput(startDate);
    const target = copyDate(date);
    if (!start || !target || start.getDay() !== 1) return null;
    const days = Math.floor((target - start) / 86400000);
    const week = Math.floor(days / 7) + 1;
    return week >= 1 && week <= MAX_WEEK ? week : null;
  }

  function chineseNumber(value) {
    const text = String(value || "").trim();
    if (/^\d+$/.test(text)) return Number(text);
    const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (text === "十") return 10;
    const ten = text.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/);
    if (ten) return (ten[1] ? digits[ten[1]] * 10 : 10) + (ten[2] ? digits[ten[2]] : 0);
    if (text.length === 1 && digits[text] != null) return digits[text];
    return null;
  }

  function parseWeekday(value) {
    const text = String(value || "").trim();
    const match = text.match(/(?:周|星期|礼拜)\s*([一二两三四五六日天0-6])/);
    if (!match) return null;
    return { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 }[match[1]];
  }

  function dateForWeekDay(startDate, week, day) {
    const start = parseDateInput(startDate);
    if (!start || start.getDay() !== 1 || !Number.isInteger(week) || week < 1 || week > MAX_WEEK || !Number.isInteger(day) || day < 0 || day > 6) return null;
    const date = new Date(start);
    date.setDate(start.getDate() + (week - 1) * 7 + (day === 0 ? 6 : day - 1));
    return date;
  }

  function lessonMatches(lesson, date, startDate, lessonWeeks) {
    const target = copyDate(date);
    if (!target || !lesson || lesson.day !== target.getDay()) return false;
    const week = weekForDate(startDate, target);
    if (week == null) return false;
    const weeks = lessonWeeks(lesson);
    return Boolean(weeks && weeks.has(week));
  }

  function scheduleForDate(lessons, date, startDate, lessonWeeks) {
    const target = copyDate(date);
    if (!target) return { ok: false, reason: "invalid-date", lessons: [], unknownWeeks: 0 };
    if (!startDate) return { ok: false, reason: "missing-start", date: target, lessons: [], unknownWeeks: 0 };
    const week = weekForDate(startDate, target);
    if (week == null) return { ok: false, reason: "out-of-term", date: target, lessons: [], unknownWeeks: 0 };
    const sameDay = (Array.isArray(lessons) ? lessons : []).filter(lesson => lesson.day === target.getDay());
    const unknownWeeks = sameDay.filter(lesson => !lessonWeeks(lesson)).length;
    const matches = sameDay.filter(lesson => lessonMatches(lesson, target, startDate, lessonWeeks))
      .sort((a, b) => a.start - b.start || a.end - b.end || a.name.localeCompare(b.name));
    return { ok: true, date: target, dateText: formatDate(target), week, lessons: matches, unknownWeeks };
  }

  function scheduleForWeek(lessons, week, lessonWeeks, day = null) {
    if (!Number.isInteger(week) || week < 1 || week > MAX_WEEK) return { ok: false, reason: "invalid-week", week, lessons: [], unknownWeeks: 0 };
    const list = Array.isArray(lessons) ? lessons : [];
    const sameDay = day == null ? list : list.filter(lesson => lesson.day === day);
    const unknownWeeks = sameDay.filter(lesson => !lessonWeeks(lesson)).length;
    const matches = sameDay.filter(lesson => {
      const weeks = lessonWeeks(lesson);
      return Boolean(weeks && weeks.has(week));
    }).sort((a, b) => a.day - b.day || a.start - b.start || a.end - b.end || a.name.localeCompare(b.name));
    return { ok: true, week, day, lessons: matches, unknownWeeks };
  }

  function periodText(start, end = start) {
    const first = Number.isInteger(start) ? start + 1 : "?";
    const last = Number.isInteger(end) ? end + 1 : first;
    return first === last ? `第${first}节` : `第${first}-${last}节`;
  }

  function timeText(start, end = start) {
    const first = PERIOD_TIMES[start] || "";
    const last = PERIOD_TIMES[end] || first;
    if (!first) return "时间未设置";
    return `${first.split("-")[0]}-${last.split("-")[1]}`;
  }

  function freeSlots(scheduleLessons, periodCount = 12) {
    const occupied = Array.from({ length: periodCount }, () => false);
    (Array.isArray(scheduleLessons) ? scheduleLessons : []).forEach(lesson => {
      const start = Math.max(0, Number(lesson.start));
      const end = Math.min(periodCount - 1, Number(lesson.end == null ? lesson.start : lesson.end));
      for (let period = start; period <= end; period += 1) occupied[period] = true;
    });
    const result = [];
    let start = null;
    occupied.forEach((busy, period) => {
      if (!busy && start == null) start = period;
      if ((busy || period === occupied.length - 1) && start != null) {
        const end = busy ? period - 1 : period;
        result.push({ start, end, periods: periodText(start, end), time: timeText(start, end) });
        start = null;
      }
    });
    return result;
  }

  function conflicts(scheduleLessons) {
    const list = Array.isArray(scheduleLessons) ? scheduleLessons : [];
    const result = [];
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (list[i].start <= list[j].end && list[j].start <= list[i].end) {
          result.push({ first: list[i], second: list[j], periods: periodText(Math.max(list[i].start, list[j].start), Math.min(list[i].end, list[j].end)) });
        }
      }
    }
    return result;
  }

  function nextCourse(lessons, startDate, now = new Date(), lessonWeeks) {
    const current = new Date(now);
    const base = copyDate(current);
    if (!base || !startDate) return { ok: false, reason: "missing-start" };
    for (let offset = 0; offset <= 7; offset += 1) {
      const date = new Date(base);
      date.setDate(base.getDate() + offset);
      const schedule = scheduleForDate(lessons, date, startDate, lessonWeeks);
      if (!schedule.ok) continue;
      const found = schedule.lessons.find(lesson => {
        const hm = (PERIOD_TIMES[lesson.start] || "00:00").split("-")[0].split(":").map(Number);
        const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hm[0], hm[1]);
        return offset > 0 || at > current;
      });
      if (found) return { ok: true, date, week: schedule.week, lesson: found };
    }
    return { ok: true, none: true };
  }

  function weekSummary(lessons, week, lessonWeeks) {
    const days = [1, 2, 3, 4, 5, 6, 0].map(day => {
      const result = scheduleForWeek(lessons, week, lessonWeeks, day);
      return { day, lessons: result.lessons, count: result.lessons.length, free: freeSlots(result.lessons) };
    });
    const least = Math.min(...days.map(item => item.count));
    return { week, days, leastDays: days.filter(item => item.count === least), total: days.reduce((sum, item) => sum + item.count, 0) };
  }

  function courseMatches(lessons, keyword, week, lessonWeeks) {
    const needle = String(keyword || "").trim().toLowerCase();
    const list = Array.isArray(lessons) ? lessons : [];
    return list.filter(lesson => {
      if (needle && !`${lesson.name || ""} ${lesson.place || ""}`.toLowerCase().includes(needle)) return false;
      const weeks = lessonWeeks(lesson);
      return week == null || Boolean(weeks && weeks.has(week));
    });
  }

  function parseQuery(text, now = new Date()) {
    const input = String(text || "").trim();
    if (!input) return { intent: "schedule", date: copyDate(now) };
    const explicitWeekMatch = input.match(/第\s*([0-9]{1,2}|[零一二两三四五六七八九十]+)\s*周/);
    const weekday = parseWeekday(input);
    const relativeWeekMatch = input.match(/(下下|下|这|本|上)\s*(?:周|星期|礼拜)/);
    const intent = /下一节|下节|接下来|最近一节/.test(input)
      ? "next"
      : /连续\s*(?:\d+|[一二两三四五六七八九十]+)?\s*(?:小时|个?小时)|最长空闲|空闲时间段/.test(input)
        ? "free-window"
        : /哪天.*(?:课|安排).*(?:少|最少)|课最少/.test(input)
          ? "least-day"
          : /(?:剩余|还有).*(?:次|节)|(?:几节|多少节)/.test(input)
            ? "count"
      : /空闲|有空|空余|没课|空档/.test(input)
        ? "free"
        : /冲突|重叠/.test(input)
          ? "conflicts"
          : "schedule";
    if (explicitWeekMatch) {
      const week = chineseNumber(explicitWeekMatch[1]);
      if (!Number.isInteger(week) || week < 1 || week > MAX_WEEK) return { intent: "invalid-week" };
      return { intent, scope: "week", week, day: weekday };
    }
    if (relativeWeekMatch && (weekday != null || /(?:周|星期|礼拜)\s*几/.test(input))) {
      const offset = { 上: -1, 这: 0, 本: 0, 下: 1, 下下: 2 }[relativeWeekMatch[1]];
      return { intent, scope: "relative-week", weekOffset: offset, day: weekday };
    }
    if (/第\s*(?:几|[0-9]{1,2}|[零一二两三四五六七八九十]+)\s*周/.test(input)) return { intent: "invalid-week" };
    const dateMatch = input.match(/(今天|今日|明天|后天|\d{4}[-年]\d{1,2}[-月]\d{1,2}日?|\d{1,2}月\d{1,2}日?)/);
    const date = parseDateInput(dateMatch ? dateMatch[1] : "今天", now);
    if (!date) return { intent: "invalid-date" };
    return { intent, date };
  }

  const api = { DAY_NAME, PERIOD_TIMES, parseDateInput, formatDate, weekForDate, lessonMatches,
    dateForWeekDay, scheduleForDate, scheduleForWeek, periodText, timeText, freeSlots, conflicts, nextCourse, weekSummary, courseMatches, parseQuery };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KebiaoAssistantCore = api;
})(typeof window !== "undefined" ? window : globalThis);
