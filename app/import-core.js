(function (root) {
  "use strict";

  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
  const MAX_LESSONS = 500;
  const MAX_PERIOD = 11;
  const MAX_WEEK = 52;
  const UNKNOWN_WEEKS = "未知";

  function parseWeekSet(value) {
    const text = String(value || "").normalize("NFKC").replace(/[‐‑‒–−]/g, "-").replace(/\s/g, "");
    if (!text) return null;
    if (/^(每周|全周|不限)$/.test(text)) {
      return new Set(Array.from({ length: MAX_WEEK }, (_, index) => index + 1));
    }

    const weeks = new Set();
    const segments = text.split(/[,，、;；]/).filter(Boolean);
    let matchedAny = false;
    for (const segment of segments) {
      const odd = /单/.test(segment);
      const even = /双/.test(segment);
      const token = /(第)?(\d+)\s*(?:[-—~至]\s*(\d+))?\s*周?/g;
      let match;
      let matched = false;
      while ((match = token.exec(segment))) {
        matched = matchedAny = true;
        const start = Number(match[2]);
        const end = match[3] ? Number(match[3]) : start;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > MAX_WEEK || end < start) return null;
        const low = Math.min(start, end);
        const high = Math.max(start, end);
        for (let week = low; week <= high; week += 1) {
          if (odd && week % 2 === 0) continue;
          if (even && week % 2 !== 0) continue;
          weeks.add(week);
        }
      }
      if (!matched && (odd || even)) {
        for (let week = 1; week <= MAX_WEEK; week += 1) {
          if (odd && week % 2 === 1) weeks.add(week);
          if (even && week % 2 === 0) weeks.add(week);
        }
      }
    }
    return matchedAny || weeks.size ? (weeks.size ? weeks : null) : null;
  }

  function validateLesson(input, index) {
    const issues = [];
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { lesson: null, issues: [`第 ${index + 1} 条不是课程对象`] };
    }
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) issues.push(`第 ${index + 1} 条缺少课程名`);
    else if (name.length > 160) issues.push(`第 ${index + 1} 条课程名过长`);

    const day = input.day;
    if (!Number.isInteger(day) || day < 0 || day > 6) issues.push(`第 ${index + 1} 条星期必须是 0-6（0 为周日）`);
    const start = input.start;
    const end = input.end == null ? start : input.end;
    if (!Number.isInteger(start) || start < 0 || start > MAX_PERIOD) issues.push(`第 ${index + 1} 条开始节次超出范围`);
    if (!Number.isInteger(end) || end < 0 || end > MAX_PERIOD) issues.push(`第 ${index + 1} 条结束节次超出范围`);
    if (Number.isInteger(start) && Number.isInteger(end) && end < start) issues.push(`第 ${index + 1} 条结束节次早于开始节次`);

    const teacher = input.teacher == null ? "" : input.teacher;
    const place = input.place == null ? "" : input.place;
    const weeks = input.weeks == null ? "" : input.weeks;
    for (const [key, value] of [["教师", teacher], ["地点", place], ["周次", weeks]]) {
      if (typeof value !== "string") issues.push(`第 ${index + 1} 条${key}必须是文本`);
      else if (value.length > 240) issues.push(`第 ${index + 1} 条${key}过长`);
    }
    const explicitAllWeeks = typeof weeks === "string" && /^(每周|全周|不限)$/.test(weeks.replace(/\s/g, ""));
    if (typeof weeks === "string" && weeks.trim() && weeks.trim() !== UNKNOWN_WEEKS && !explicitAllWeeks && !parseWeekSet(weeks)) {
      issues.push(`第 ${index + 1} 条周次无法识别`);
    }

    if (issues.length) return { lesson: null, issues };
    return {
      lesson: { day, start, end, name, teacher: teacher.trim(), place: place.trim(), weeks: weeks.trim() },
      issues,
    };
  }

  function parseImportJson(raw) {
    if (typeof raw !== "string") throw new Error("导入内容必须是文本");
    if (raw.length > MAX_IMPORT_BYTES) throw new Error("JSON 文件超过 5 MB 限制");
    let payload;
    try {
      payload = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } catch (_) {
      throw new Error("JSON 格式错误");
    }
    if (payload && !Array.isArray(payload)) {
      const version = payload.formatVersion == null ? payload.version : payload.formatVersion;
      if (version != null && (!Number.isInteger(version) || version !== 1)) {
        throw new Error(`不支持的课表文件版本：${version}`);
      }
    }
    const list = Array.isArray(payload) ? payload : payload && payload.lessons;
    if (!Array.isArray(list)) throw new Error("文件中没有 lessons 课程数组");
    if (list.length > MAX_LESSONS) throw new Error(`课程数量超过 ${MAX_LESSONS} 条限制`);

    const lessons = [];
    const issues = [];
    if (payload?.source === "scu-visible-timetable" && Array.isArray(payload.readerWarnings)) {
      issues.push(...payload.readerWarnings.filter(value => typeof value === "string").slice(0, 20).map(value => value.slice(0, 240)));
    }
    list.forEach((item, index) => {
      const result = validateLesson(item, index);
      lessons.push(...(result.lesson ? [result.lesson] : []));
      issues.push(...result.issues);
    });
    return { lessons, issues, source: payload && payload.source ? String(payload.source) : "json" };
  }

  function lessonWeeks(lesson) {
    const raw = String(lesson.weeks || "").trim();
    return parseWeekSet(raw || "每周");
  }

  function scheduleKey(lesson) {
    const set = lessonWeeks(lesson);
    return JSON.stringify([lesson.name, lesson.day, lesson.start, lesson.end,
      set ? [...set].sort((a, b) => a - b) : String(lesson.weeks).trim()]);
  }

  function fingerprint(lesson) {
    return JSON.stringify([scheduleKey(lesson), (lesson.teacher || "").trim(), (lesson.place || "").trim()]);
  }

  function planImport(existing, incoming) {
    const group = list => {
      const result = new Map();
      for (const lesson of list) {
        const key = scheduleKey(lesson);
        if (!result.has(key)) result.set(key, []);
        result.get(key).push(lesson);
      }
      return result;
    };
    const unique = findDuplicates([], incoming).additions;
    const oldBySlot = group(existing);
    const newBySlot = group(unique);
    const seen = new Set();
    const entries = incoming.map(lesson => {
      const exact = fingerprint(lesson);
      const key = scheduleKey(lesson);
      const old = oldBySlot.get(key) || [];
      if (seen.has(exact) || old.some(value => fingerprint(value) === exact)) return { kind: "duplicate", lesson };
      seen.add(exact);
      if (!old.length) return { kind: "addition", lesson };
      if (old.length !== 1 || newBySlot.get(key).length !== 1 || !lessonWeeks(lesson)) return { kind: "review", lesson };
      const next = { ...old[0], ...lesson, id: old[0].id, place: lesson.place || old[0].place || "", teacher: lesson.teacher || old[0].teacher || "" };
      if (fingerprint(old[0]) === fingerprint(next)) return { kind: "duplicate", lesson };
      return { kind: "change", lesson: next, previous: old[0] };
    });
    return { entries, additions: entries.filter(e => e.kind === "addition").map(e => e.lesson),
      changes: entries.filter(e => e.kind === "change"), duplicates: entries.filter(e => e.kind === "duplicate"),
      review: entries.filter(e => e.kind === "review") };
  }

  function findDuplicates(existing, incoming) {
    const known = new Set(existing.map(fingerprint));
    const duplicates = [];
    const additions = [];
    for (const lesson of incoming) {
      const key = fingerprint(lesson);
      if (known.has(key)) duplicates.push(lesson);
      else {
        known.add(key);
        additions.push(lesson);
      }
    }
    return { additions, duplicates };
  }

  function findConflicts(lessons, touched = null) {
    const conflicts = [];
    const weekSets = lessons.map(lessonWeeks);
    for (let i = 0; i < lessons.length; i += 1) {
      for (let j = i + 1; j < lessons.length; j += 1) {
        const a = lessons[i];
        const b = lessons[j];
        if ((touched && !touched.has(a) && !touched.has(b)) || a.day !== b.day || a.end < b.start || b.end < a.start) continue;
        const aw = weekSets[i];
        const bw = weekSets[j];
        if (!aw || !bw) {
          conflicts.push({ a, b, weeks: [], uncertain: true });
          continue;
        }
        const weeks = [...aw].filter(week => bw.has(week)).sort((a, b) => a - b);
        if (weeks.length) conflicts.push({ a, b, weeks, uncertain: false });
      }
    }
    return conflicts;
  }

  function placeCards(lessons) {
    const cards = [];
    for (let day = 0; day < 7; day++) {
      let group = [];
      let furthest = -1;
      let ends = [];
      const flush = () => {
        cards.push(...group.map(card => ({ ...card, count: ends.length })));
        group = [];
        ends = [];
        furthest = -1;
      };
      const sorted = lessons.filter(lesson => lesson.day === day).sort((a, b) => a.start - b.start || b.end - a.end);
      for (const lesson of sorted) {
        if (lesson.start > furthest) flush();
        let lane = ends.findIndex(end => end < lesson.start);
        if (lane < 0) lane = ends.length;
        ends[lane] = lesson.end;
        furthest = Math.max(furthest, lesson.end);
        group.push({ lesson, lane });
      }
      flush();
    }
    return cards;
  }

  const api = { MAX_LESSONS, UNKNOWN_WEEKS, parseWeekSet, lessonWeeks, validateLesson, parseImportJson, fingerprint, findDuplicates, planImport, findConflicts, placeCards };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KebiaoImportCore = api;
})(typeof window !== "undefined" ? window : globalThis);
