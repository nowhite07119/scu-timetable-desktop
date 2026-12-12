"use strict";

(function attach(root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KebiaoIcs = factory();
})(globalThis, function createIcsExporter() {
  const DAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

  function escapeText(value) {
    return String(value || "").replace(/\\/g, "\\").replace(/\r?\n/g, "\\n")
      .replace(/,/g, "\\,").replace(/;/g, "\\;");
  }

  function foldLine(line) {
    const encoder = new TextEncoder();
    const chunks = [];
    let chunk = "";
    let bytes = 0;
    for (const character of line) {
      const size = encoder.encode(character).length;
      if (bytes + size > 75) {
        chunks.push(chunk);
        chunk = " " + character;
        bytes = 1 + size;
      } else {
        chunk += character;
        bytes += size;
      }
    }
    chunks.push(chunk);
    return chunks.join("\r\n");
  }

  function hash(value) {
    let result = 2166136261;
    for (const character of value) {
      result ^= character.codePointAt(0);
      result = Math.imul(result, 16777619);
    }
    return (result >>> 0).toString(16);
  }

  function utcStamp(date, time) {
    const [hour, minute] = time.split(":").map(Number);
    const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), hour - 8, minute));
    return utc.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }

  function generateIcs(lessons, semesterStart, periodTimes, weeksForLesson) {
    if (!Array.isArray(lessons) || !Array.isArray(periodTimes) || typeof weeksForLesson !== "function") {
      throw new TypeError("课表、节次时间或周次解析器无效");
    }
    const start = new Date(`${semesterStart}T00:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(semesterStart) || Number.isNaN(start.getTime()) || start.getDay() !== 1) {
      throw new Error("请先设置有效的学期第一周周一");
    }

    const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const events = [];
    const issues = [];
    lessons.forEach((lesson, index) => {
      const weeks = weeksForLesson(lesson);
      if (!(weeks instanceof Set) || weeks.size === 0) {
        issues.push(`${lesson.name || `第 ${index + 1} 门课`}：周次不明确，未导出`);
        return;
      }
      const first = periodTimes[lesson.start]?.split("-")[0];
      const last = periodTimes[lesson.end]?.split("-")[1];
      if (!first || !last || !Number.isInteger(lesson.day) || lesson.day < 0 || lesson.day > 6) {
        issues.push(`${lesson.name || `第 ${index + 1} 门课`}：节次或星期无效，未导出`);
        return;
      }
      const identity = hash([lesson.id || "", lesson.name, lesson.teacher, lesson.place,
        lesson.day, lesson.start, lesson.end, lesson.weeks].join("|"));
      for (const week of weeks) {
        if (!Number.isInteger(week) || week < 1 || week > 52) continue;
        const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + (week - 1) * 7 + ((lesson.day + 6) % 7));
        const nextDate = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
        const dateKey = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
        const description = `第 ${week} 教学周，${DAYS[lesson.day]}，第 ${lesson.start + 1}-${lesson.end + 1} 节`;
        const lines = [
          "BEGIN:VEVENT",
          `UID:${identity}-${dateKey}@scu-timetable.local`,
          `DTSTAMP:${now}`,
          `DTSTART:${utcStamp(date, first)}`,
          `DTEND:${utcStamp(date, last)}`,
          `SUMMARY:${escapeText(lesson.name)}`,
          ...(lesson.place ? [`LOCATION:${escapeText(lesson.place)}`] : []),
          `DESCRIPTION:${escapeText(description + (lesson.teacher ? `，教师：${lesson.teacher}` : ""))}`,
          "END:VEVENT",
        ];
        events.push(lines);
      }
    });

    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SCU Timetable Desktop//1.15.0//ZH-CN",
      "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:我的课表", "X-WR-TIMEZONE:Asia/Shanghai",
      ...events.flat(), "END:VCALENDAR"];
    return { text: lines.map(foldLine).join("\r\n") + "\r\n", events: events.length, issues };
  }

  return { generateIcs, escapeText, foldLine };
});
