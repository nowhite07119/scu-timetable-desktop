"use strict";

globalThis.KebiaoImportCore = require("./app/import-core");
require("./app/web-import");
const { validateLesson, fingerprint } = globalThis.KebiaoImportCore;
const { isWeek, coursePeriod, periodLabel } = globalThis.KebiaoWebImport;
const DAYS = "日一二三四五六";
const middle = numbers => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];
const normalized = text => text.normalize("NFKC").replace(/\s+/g, "").replace(/[–−]/g, "-");
const numericLabel = text => normalized(text).replace(/(?<=\d)[.·一](?=\d)/g, "-");
const weekMatch = text => {
  const spaced = text.normalize("NFKC").replace(/[–−]/g, "-").trim().replace(/^周次\s*[:：]\s*/, "");
  const spacedRange = spaced.match(/^(\d{1,2})\s+(\d{1,2})\s*周$/);
  const value = spacedRange ? `${spacedRange[1]}-${spacedRange[2]}周` : numericLabel(text).replace(/^周次:/, "");
  return isWeek(value) ? value : "";
};
const period = text => {
  const value = numericLabel(text);
  return coursePeriod([value]).range || (/^\d{1,2}-\d{1,2}(?:[·。])?$/.test(value) ? periodLabel(value.replace(/[·。]$/, "") + "节") : null);
};

function rowsOf(words, size) {
  const rows = [];
  for (const word of [...words].sort((a, b) => a.cy - b.cy || a.x - b.x)) {
    let row = rows.at(-1);
    if (!row || word.cy - row.y > size * .65) {
      row = { y: word.cy, words: [] };
      rows.push(row);
    }
    row.words.push(word);
  }
  return rows.map(({ y, words }) => ({ y, words: words.sort((a, b) => a.x - b.x) }));
}

function textOf(words, size) {
  return words.map((word, i) => {
    const prev = words[i - 1];
    return (prev && word.x - prev.right > size * .2 ? " " : "") + word.text;
  }).join("").trim();
}

function chunksOf(words, size, space) {
  const groups = [];
  for (const word of words) {
    const last = groups.at(-1);
    if (!last || word.x - last.at(-1).right > size * space) groups.push([word]);
    else last.push(word);
  }
  return groups.map(group => ({ x: group[0].x, right: group.at(-1).right, text: textOf(group, size), y: middle(group.map(w => w.cy)) }));
}

function completeHeaders(found, width) {
  if (found.length < 6 || found.length > 7) return null;
  const candidates = [];
  for (const start of [0, 1]) {
    for (const hole of found.length === 6 ? [0, 1, 2, 3, 4, 5, 6] : [-1]) {
      const indices = Array.from({ length: 7 }, (_, i) => i).filter(i => i !== hole);
      if (!found.every((h, i) => h.day === (start + indices[i]) % 7)) continue;
      const first = found[0];
      const last = found.at(-1);
      const step = (last.x - first.x) / (indices.at(-1) - indices[0]);
      const at = i => first.x + (i - indices[0]) * step;
      if (step < 12 || at(0) < 0 || at(6) > width - step * .35 ||
          !found.every((h, i) => Math.abs(h.x - at(indices[i])) < step * .18)) continue;
      const labels = Array.from({ length: 7 }, (_, i) => i === hole ?
        { day: (start + i) % 7, x: at(i), inferred: true } : found[indices.indexOf(i)]);
      candidates.push(labels);
    }
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function parsePage(page, n) {
  const issues = [];
  const prefix = `第 ${n} 页`;
  const lessons = [];
  const words = (page.words || []).slice(0, 16000).filter(w => Array.isArray(w) && typeof w[4] === "string" && w[3] > 0)
    .map(([x, y, w, h, text]) => ({ x, right: x + w, cy: y + h / 2, h, text }));
  const size = middle(words.map(w => w.h));
  if (!size) return { lessons, issues: [`${prefix}：没有识别出文字。`], text: "" };
  const rows = rowsOf(words, size);
  const alt = (page.alternate || []).filter(w => Array.isArray(w) && typeof w[4] === "string" && w[3] > 0)
    .map(([x, y, w, h, text]) => ({ x, right: x + w, cy: y + h / 2, h, text }));
  const altRows = rowsOf(alt, size);
  const raw = rows.map(row => chunksOf(row.words, size, 1.35).map(cell => cell.text).join("    ")).join("\n");
  if (/未安排时间[\/／]地点/u.test(normalized(raw))) {
    issues.push(`${prefix}：PDF 中的「未安排时间/地点课程清单」属于未排课记录，不会加进每周课表。`);
  }
  let headers;
  let headY;
  for (const row of rows) {
    const found = chunksOf(row.words, size, .85).flatMap(cell => {
      const m = normalized(cell.text).match(/^(?:星期|周|礼拜)([日天一二三四五六])$/);
      return m ? [{ ...cell, day: DAYS.indexOf(m[1].replace("天", "日")) }] : [];
    });
    headers = completeHeaders(found, page.width);
    if (headers) { headY = row.y; break; }
  }
  if (!headers) return { lessons, issues: [`${prefix}：没有可靠识别到完整的星期表头。请选原始 PDF 或保留完整星期表头的清晰截图。`], text: raw };
  const inferred = headers.find(header => header.inferred);
  if (inferred) issues.push(`${prefix}：星期${DAYS[inferred.day]}的表头未读出，已按相邻列补位，请核对。`);

  const step = middle(headers.slice(1).map((h, i) => h.x - headers[i].x));
  const body = rows.filter(r => r.y > headY + size);
  const markers = body.flatMap(r => chunksOf(r.words, size, .75)).filter(c => weekMatch(c.text) || period(c.text));
  // Infer whether weekday labels are left-aligned or centered from the repeated card metadata.
  const distance = (x, offsets) => Math.min(...headers.flatMap(h => offsets.map(o => Math.abs(x - h.x - step * o))));
  const evidence = markers.filter(m => m.x > headers[0].x - step * .57 && m.x < headers[6].x + step);
  const centered = evidence.filter(c => distance(c.x, [-.42]) < step * .15 && distance(c.x, [0, .50]) > step * .08).length;
  const left = evidence.filter(c => distance(c.x, [0]) < step * .15).length;
  const offset = centered > left * 1.5 && centered >= 3 ? -.50 : -.06;
  const borders = headers.map(h => h.x + step * offset).concat(headers[6].x + step * (1 + offset));
  const leftRows = body.flatMap(row => chunksOf(row.words.filter(w => w.x < borders[0]), size, .75)).flatMap(chunk => {
    const label = /节$/.test(normalized(chunk.text)) ? periodLabel(normalized(chunk.text)) : null;
    return label && label[0] === label[1] ? [{ y: chunk.y, p: label[0] }] : [];
  });
  const ending = body.find(r => r.words[0]?.x < borders[0] && /全部理论课安排|未安排的课程|未排课课程|未安排时间.*地点|实验课安排/.test(normalized(textOf(r.words, size))));
  const lastY = ending?.y || Infinity;

  headers.forEach(({ day }, i) => {
    const date = `周${DAYS[day]}`;
    const area = body.filter(r => r.y < lastY).map(r => ({ y: r.y, words: r.words.filter(w => w.x >= borders[i] && w.x < borders[i + 1]) }))
      .filter(r => r.words.length);
    const cardMarkers = area.flatMap(r => chunksOf(r.words, size, .75))
      .filter(c => weekMatch(c.text) || period(c.text));
    const altMarkers = altRows.flatMap(r => chunksOf(r.words.filter(w => w.x >= borders[i] && w.x < borders[i + 1]), size, .75));
    const periodMarkers = [...cardMarkers, ...altMarkers].filter(c => period(c.text) || /^\d[^\p{Script=Han}]{1,5}节$/u.test(normalized(c.text)));
    // On the SCU layout, concurrent cards can have separate left edges under one weekday.
    const splitAt = borders[i] + step * .48;
    const activeY = periodMarkers.filter(p => p.x >= splitAt && periodMarkers.some(q => q.x < splitAt && Math.abs(q.y - p.y) < size * 2))
      .map(p => p.y);
    const inSplit = y => activeY.some(p => y >= p - size * 6 && y <= p + size * 3);

    for (const lane of activeY.length ? [0, 1] : [0]) {
      const lines = area.flatMap(r => {
        const picked = inSplit(r.y) ? r.words.filter(w => (w.x >= splitAt ? 1 : 0) === lane) : lane === 0 ? r.words : [];
        return picked.length ? [{ y: r.y, text: textOf(picked, size) }] : [];
      });
      const alternative = altRows.flatMap(r => {
        const picked = r.words.filter(w => w.x >= borders[i] && w.x < borders[i + 1] && (inSplit(r.y) ? (w.x >= splitAt ? 1 : 0) === lane : lane === 0));
        return picked.length ? [{ y: r.y, text: textOf(picked, size) }] : [];
      });
      const matching = (y, check) => alternative.filter(line => Math.abs(line.y - y) <= size * .8 && check(line.text));
      let prior = 0;
      for (let p = 1; p < lines.length; p++) {
        const base = lines[p].text;
        const slot = period(base) || (/^\d.{0,8}节$/.test(normalized(base)) ? matching(lines[p].y, period).map(l => period(l.text))[0] : null);
        if (!slot) continue;
        const weekLine = lines[p - 1];
        const otherWeeks = matching(weekLine.y, weekMatch).map(l => weekMatch(l.text))[0];
        let weeks = weekMatch(weekLine.text) || otherWeeks;
        if (weeks && otherWeeks && weeks !== otherWeeks) weeks = "";
        if (!weeks && !/[\d,.-].*周$/.test(normalized(weekLine.text))) continue;
        if (lines[p].y - weekLine.y > size * 4) continue;
        let startAt = p - 2;
        while (startAt > prior && lines[startAt].y - lines[startAt - 1].y <= size * 2.15 && p - startAt < 9 &&
               !period(lines[startAt - 1].text) && !weekMatch(lines[startAt - 1].text)) startAt--;
        if (startAt < prior || startAt < 0 || lines[p - 1].y - lines[p - 2].y > size * 3) continue;
        const heading = lines.slice(startAt, p - 1).filter(l => !/^[一·：。]$/.test(l.text));
        if (!heading.length) continue;
        const titleEnd = heading.findIndex(l => /(?:[_一-]\s*\d{1,3}|\s\d{2})$/.test(l.text));
        const titleLen = titleEnd >= 0 ? titleEnd + 1 : heading[1] && /^[\dIlⅠⅡⅢ\s·.一_()-]+$/u.test(heading[1].text) ? 2 : 1;
        const course = heading.slice(0, titleLen).map(l => l.text).join("").replace(/^课程(?:名称)?\s*[:：]\s*/, "");
        const teacher = heading.slice(titleLen).map(l => l.text).join(" ").replace(/^(?:任课教师|老师|教师)\s*[:：]\s*/, "");
        const tail = lines[p + 1];
        const room = tail && tail.y - lines[p].y <= size * 2.7 && !period(tail.text) && !weekMatch(tail.text) &&
          !/_(?:0*\d+)\s*$/.test(tail.text) ? tail.text.replace(/^(?:上课地点|地点|教室|场地)\s*[:：]\s*/, "") : "";
        prior = p + (room ? 2 : 1);
        if (!course || weekMatch(course) || period(course)) continue;
        const visibleLabel = leftRows.find(label => label.p === slot[0]);
        const nextLabel = leftRows.find(label => label.p === slot[0] + 1);
        if (visibleLabel && Math.abs(lines[startAt].y - visibleLabel.y) > Math.max(size * 4, (nextLabel?.y - visibleLabel.y || 0) * .75)) {
          issues.push(`${prefix} ${date}：有一项的课程位置与节次不一致，未列入预览。`);
          continue;
        }
        const check = validateLesson({ name: course, teacher, place: room, weeks: weeks || "未知", day, start: slot[0] - 1, end: slot[1] - 1 }, lessons.length);
        if (check.lesson) {
          lessons.push(check.lesson);
          if (!weeks) issues.push(`${prefix} ${date}：有一条安排的周次无法确认，导入前请补齐。`);
        }
        else issues.push(`${prefix} ${date}：有一项的文字或周次不明确，未列入预览。`);
      }
    }
  });
  if (!lessons.length) issues.push(`${prefix}：识别到星期表头，但没找到可以确认节次和周次的课程卡片。`);
  else if (lessons.length < markers.filter(c => weekMatch(c.text) || /\d\s*周$/.test(normalized(c.text))).length) issues.push(`${prefix}：部分周次文字未匹配到课程，请对照原件检查是否漏课。`);
  return { lessons, issues, text: raw };
}

function parsePages(pages, omitted = 0) {
  function variantsFor(page, i, aligned) {
    const passes = [page.words, page.contrast, page.detail].filter(words => words?.length);
    const alternates = passes.concat(aligned?.length ? [aligned] : []);
    if (!passes.length) return [parsePage(page, i + 1)];
    return passes.flatMap(words => [parsePage({ ...page, words }, i + 1),
      ...alternates.filter(other => other !== words).map(alternate => parsePage({ ...page, words, alternate }, i + 1))]);
  }
  const parsed = pages.map((page, i) => {
    const crop = page.crop;
    const scale = (words, ratio) => words.map(([x, y, w, h, text]) => [x * ratio, y * ratio, w * ratio, h * ratio, text]);
    const ratio = crop?.width && page.width / crop.width;
    const full = variantsFor(page, i, ratio && scale(crop.words || [], ratio));
    const detail = ratio ? variantsFor(crop, i, scale(page.words || [], 1 / ratio)) : [];
    const variants = full.concat(detail);
    const score = result => result.lessons.length * 100 + result.lessons.reduce((sum, lesson) => sum + (lesson.weeks === "未知" ? 0 : 2) + (lesson.teacher ? 1 : 0), 0);
    const best = variants.reduce((current, result) => score(result) > score(current) ? result : current);
    // The larger pass can recover a wrapped course title if the full page only read its teacher.
    if (full.includes(best)) for (const lesson of best.lessons) {
      if (lesson.teacher || !lesson.place) continue;
      const matches = detail[0]?.lessons.filter(other => other.day === lesson.day && other.start === lesson.start && other.end === lesson.end &&
        normalized(other.place) === normalized(lesson.place) && other.weeks === lesson.weeks && other.teacher && other.name.length > lesson.name.length);
      if (matches?.length === 1) ({ name: lesson.name, teacher: lesson.teacher } = matches[0]);
    }
    return best;
  });
  const seen = new Set();
  const lessons = parsed.flatMap(result => result.lessons).filter(lesson => {
    const key = fingerprint(lesson);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const issues = parsed.flatMap(result => result.issues);
  if (omitted) issues.push(`只识别前 12 页，剩余 ${omitted} 页未处理。`);
  if (lessons.length > 500) issues.push("只预览前 500 条安排，请缩小文件范围后继续。");
  return { lessons: lessons.slice(0, 500), issues, text: parsed.map(page => page.text).join("\n\n").slice(0, 30000) };
}

module.exports = { parsePages };
