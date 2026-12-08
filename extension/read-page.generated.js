(() => {
"use strict";
const window = Object.create(null);
const module = undefined;
const demo = false;
"use strict";

const TEACHING_ORIGIN = "http://zhjw.scu.edu.cn";
const TIMETABLE_PATH = "/student/courseSelect/thisSemesterCurriculum/index";
const TIMETABLE_URL = TEACHING_ORIGIN + TIMETABLE_PATH;

const timetablePageStatus = (address) => {
  try {
    const url = new URL(address);
    if (url.hostname !== "zhjw.scu.edu.cn" || !["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password) return "unsupported";
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, "");
    if (/(?:^|\/)(?:login|logon|signin|sso|cas|oauth2?|authorize|auth|authentication)(?=$|[\/;._-])/i.test(path)) return "login";
    if (path === TIMETABLE_PATH) return "timetable";
    if (path === "" || path === "/index") return "home";
    return "other-school-page";
  } catch (_) { return "unsupported"; }
};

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

(function (root) {
  "use strict";

  const days = "日一二三四五六";
  const field = /^(?:课程(?:名称)?|任课教师|教师|老师|上课地点|地点|教室|场地|周次)\s*[:：]/;
  const week = /^(?:(?:第?\s*\d{1,2}(?:\s*[-—~至]\s*\d{1,2})?\s*周?\s*[,，、;；]\s*)*第?\s*\d{1,2}(?:\s*[-—~至]\s*\d{1,2})?\s*周(?:\s*[（(]?(?:单|双)周?[）)]?)?|单周|双周|每周|全周)$/;
  const validPeriod = (n) => n >= 1 && n <= 12;
  const timeOfDay = /\d{1,2}:\d{2}/;
  const isWeek = line => week.test(line.normalize("NFKC")) || /^周次\s*[:：]/.test(line);
  const toLines = text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

  function periodLabel(value) {
    const names = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
    const number = "(?:\\d{1,2}|十一|十二|[一二三四五六七八九十])";
    const token = new RegExp(`^第?(${number})(?:小?节)?$`);
    const times = /(?:[（(]\s*\d{1,2}:\d{2}\s*[-–—~至]\s*\d{1,2}:\d{2}\s*[）)]|\s+\d{1,2}:\d{2}\s*[-–—~至]\s*\d{1,2}:\d{2})\s*$/;
    const text = value.normalize("NFKC").replace(times, "").replace(/^\s*(?:上课)?(?:起止)?节次\s*[:：]\s*/, "").replace(/\s+/g, "");
    function toPeriod(part) {
      const m = token.exec(part);
      if (!m) return 0;
      return /^\d+$/.test(m[1]) ? Number(m[1]) : names.indexOf(m[1]) + 1;
    }
    const parts = text.split(/[-‐‑‒–—−~～至到、,，]/);
    const values = parts.map(toPeriod);
    if (!values.every(validPeriod)) return null;
    const first = values[0];
    const last = values[values.length - 1];
    if (/[,，、]/.test(text) ? values.some((p, i) => p !== first + i) : values.length > 2 || last < first) return null;
    return [first, last];
  }

  function coursePeriod(lines) {
    const candidates = lines.filter(line => /^(?:上课)?(?:起止)?节次\s*[:：]|^第[\d０-９一二三四五六七八九十].*节\s*$/u.test(line) || (/节$/.test(line) && periodLabel(line)));
    if (!candidates.length) return { candidates, range: null };
    return { candidates, range: candidates.length === 1 ? periodLabel(candidates[0]) : null };
  }

  function readCell(cell) {
    if (cell.tagName === "BR") return "";
    return [...cell.childNodes].map(function read(node) {
      if (node.nodeType === 3) return node.nodeValue;
      if (node.nodeType !== 1 || node.matches("script,style,template,noscript,[hidden],[aria-hidden=true]")) return "";
      if (/none|hidden/i.test(node.style?.display + " " + node.style?.visibility)) return "";
      if (node.tagName === "BR") return "\n";
      const contents = [...node.childNodes].map(read).join("");
      return /^(DIV|P|LI|SECTION|TR)$/.test(node.tagName) ? "\n" + contents + "\n" : contents;
    }).join("").trim();
  }

  function splitBlocks(cell, text, read, visible, depth = 0) {
    if (depth >= 6 || !text || !cell.children?.length || cell.children.length > 100) return [];
    const children = [...(cell.children || [])].filter(visible).map(child => ({ child, text: read(child).trim() })).filter(child => child.text);
    const compact = value => value.replace(/\s+/g, "");
    if (compact(children.map(child => child.text).join("")) !== compact(text)) return [];
    if (children.length === 1) return splitBlocks(children[0].child, children[0].text, read, visible, depth + 1);
    if (children.length > 1 && children.length <= 12 && children.every(({ text }) => {
      const lines = toLines(text);
      return lines.length >= 2 && !isWeek(lines[0]) && lines.filter(isWeek).length === 1;
    })) return children.map(child => child.text);
    return [];
  }

  function flatBlocks(text) {
    const lines = toLines(text);
    // Accept flattened cards only when each repeats the full visible five-line layout.
    if (lines.length < 10 || lines.length % 5) return [];
    const blocks = [];
    for (let i = 0; i < lines.length; i += 5) {
      const [name, teacher, weeks, period, place] = lines.slice(i, i + 5);
      if (!/_\d+[\s)*）]*$/.test(name) || isWeek(teacher) || !isWeek(weeks) || !coursePeriod([period]).range ||
          isWeek(place) || coursePeriod([place]).candidates.length) return [];
      blocks.push(lines.slice(i, i + 5).join("\n"));
    }
    return blocks;
  }

  function parseGrid(grid, allowAnchoredCards = false) {
    const issues = [];
    const layout = [];
    let headerIndex = -1;
    let columns = [];
    for (let i = 0; i < Math.min(6, grid.length); i++) {
      const found = grid[i].flatMap((item, col) => {
        const match = item?.col === col && item.text.replace(/\s/g, "").match(/^(?:周|星期|礼拜)([一二三四五六日天])$/);
        return match ? [{ col, width: item.width, day: days.indexOf(match[1].replace("天", "日")) }] : [];
      });
      if (found.length >= 3 && new Set(found.map(({ day }) => day)).size === found.length) {
        headerIndex = i;
        columns = found;
        break;
      }
    }
    if (headerIndex < 0) return { lessons: [], issues, layout, headers: [] };
    const headers = columns.map(({ col, width, day }) => ({ column: col + 1, colspan: width, weekday: day }));
    const dayColumns = columns.flatMap(({ col, width, day }) => Array.from({ length: width }, (_, i) => ({ col: col + i, day })));

    const firstColumn = Math.min(...columns.map(({ col }) => col));
    const periods = grid.map((row, index) => {
      if (index <= headerIndex) return null;
      const items = Array.from(new Set(row.slice(0, firstColumn).filter(item => item && item.row > headerIndex)));
      const parsed = items.map(item => ({ item, range: periodLabel(item.text) })).filter(label => label.range);
      // A row-level label is more precise than an enclosing group label.
      const local = parsed.filter(label => label.item.height === 1);
      const choices = local.length ? local : parsed;
      if (new Set(choices.map(label => label.range.join("-"))).size !== 1) return null;
      return choices[0];
    });

    function gridRange(row, height) {
      let offset = 0;
      const ranges = [];
      while (offset < height) {
        const label = periods[row + offset];
        if (!label || label.item.row !== row + offset || offset + label.item.height > height) return null;
        for (let k = 0; k < label.item.height; k++) {
          if (periods[row + offset + k]?.item !== label.item) return null;
        }
        if (ranges.length && label.range[0] !== ranges[ranges.length - 1][1] + 1) return null;
        ranges.push(label.range);
        offset += label.item.height;
      }
      return ranges.length ? [ranges[0][0], ranges[ranges.length - 1][1]] : null;
    }

    const lessons = [];
    const seen = new Set();
    for (let row = headerIndex + 1; row < grid.length; row++) {
      for (const { col, day } of dayColumns) {
        const item = grid[row][col];
        if (!item?.text || item.row !== row || seen.has(item) || /^[-—–/／\s]+$/.test(item.text)) continue;
        seen.add(item);
        const where = `第 ${row + 1} 行，第 ${col + 1} 列`;
        const touchedDays = new Set(dayColumns.filter(({ col: dayCol }) => grid[row][dayCol] === item).map(entry => entry.day)).size;
        const structured = item.blocks?.length ? item.blocks : flatBlocks(item.text);
        const blocks = structured.length ? structured : [item.text];
        const metadata = layout.length < 40 ? { row: row + 1, column: col + 1, weekday: day, rowspan: item.height, colspan: item.width,
          weekdayColumns: touchedDays, blocks: structured.length || Math.max(1, toLines(item.text).filter(isWeek).length),
          split: blocks.length, periodRows: periods.slice(row, row + item.height).map(label => label?.range || null) } : null;
        if (metadata) layout.push(metadata);
        for (const block of blocks) {
        const lines = toLines(block);
        if (lines.some(line => /^(?:上课时间\s*[:：]\s*)?(?:未安排具体(?:上课)?时间|暂无具体(?:上课)?时间|未排课)[。！!]?$/u.test(line))) {
          issues.push(`${where}：此项明确标记为未排课，不写入周课表。`);
          continue;
        }
        if (lines.filter(isWeek).length > 1 || lines.filter(line => /^课程(?:名称)?\s*[:：]/.test(line)).length > 1) {
          issues.push(`${where}：有多条课程安排，但无法可靠分开，未导入该格。`);
          continue;
        }
        const explicit = coursePeriod(lines);
        const range = gridRange(row, item.height);
        const covered = Array.from(new Set(periods.slice(row, row + item.height).filter(Boolean))).map(label => label.range);
        const overlaps = !covered.length || (explicit.range && covered.every(([start, end], i) => explicit.range[0] <= end && explicit.range[1] >= start &&
          (!i || start === covered[i - 1][1] + 1)));
        // SCU uses one DOM row per card start; the visual height can come from CSS.
        const anchored = allowAnchoredCards && item.height === 1 && range?.[0] === range?.[1] && explicit.range?.[0] === range?.[0];
        const agrees = !explicit.range || anchored || (overlaps && (!range || (explicit.range[0] >= range[0] && explicit.range[1] <= range[1])));
        const slot = explicit.range || range;
        let reason = "";
        if (touchedDays !== 1) reason = "这个格子跨了多个星期，无法确认上课日";
        else if (!agrees || (explicit.candidates.length && !explicit.range)) reason = "格内节次与表格不一致或不明确";
        else if (!slot) reason = item.height > 1 ? "跨行后节次缺失或不连续" : "没有找到这一行的明确节次";
        if (reason) {
          issues.push(`${where}：${reason}，未导入。`);
          if (metadata) Object.assign(metadata, { explicitPeriod: explicit.range, left: grid[row].slice(0, firstColumn).filter(Boolean).map(label => {
              const text = label.text.normalize("NFKC");
              const shape = !text ? "空" : timeOfDay.test(text) ? "含时刻" : /\d/.test(text) ? "含数字" : "文字";
              return `${shape}/${label.height}行`;
            }) });
          continue;
        }
        const pick = (labels) => {
          const pattern = new RegExp("^(?:" + labels + ")\\s*[:：]\\s*(.+)$");
          return lines.map((line) => line.match(pattern)).find(Boolean)?.[1] || "";
        };
        const name = pick("课程|课程名称") || lines.find((line) => !field.test(line) && !isWeek(line) && !explicit.candidates.includes(line));
        if (!name) {
          issues.push(`${where}：未找到课程名称，未导入。`);
          continue;
        }
        const weekLine = lines.findIndex(isWeek);
        const periodLine = explicit.candidates.length === 1 ? lines.indexOf(explicit.candidates[0]) : -1;
        const teacherLine = weekLine === 2 && periodLine === 3 && !field.test(lines[1]) ? lines[1] : "";
        const roomLine = weekLine > 0 && periodLine === weekLine + 1 && lines.length === periodLine + 2 && !field.test(lines[periodLine + 1]) ? lines[periodLine + 1] : "";
        const weeks = pick("周次") || lines.find(isWeek) || "未知";
        const result = root.KebiaoImportCore.validateLesson({
          day, start: slot[0] - 1, end: slot[1] - 1, name,
          teacher: pick("任课教师|教师|老师") || teacherLine,
          place: pick("上课地点|地点|教室|场地") || roomLine || lines.find((line) => line !== name && line !== teacherLine && !field.test(line) && /楼|室|校区|操场|教学区|馆/.test(line)) || "",
          weeks,
        }, lessons.length);
        if (result.lesson) {
          if (lessons.length >= root.KebiaoImportCore.MAX_LESSONS) {
            issues.push("课程数量超出单次预览上限，请缩小复制范围。");
            return { lessons: [], issues, layout, headers };
          }
          lessons.push(result.lesson);
        }
        else issues.push(`${where}：${result.issues.join("；")}`);
        }
      }
    }
    return { lessons, issues, layout, headers };
  }

  function fromHtml(html, document) {
    // Clipboard markup stays in an inert template. Only plain strings enter the app.
    const template = document.createElement("template");
    template.innerHTML = html;
    return fromTables([...template.content.querySelectorAll("table")], readCell, cell => !cell.hidden &&
      cell.getAttribute("aria-hidden") !== "true" && cell.style.visibility !== "hidden" && cell.style.display !== "none");
  }

  function fromTables(tables, read, visible, allowAnchoredCards = false) {
    let best = { lessons: [], issues: [], layout: [], headers: [] };
    for (const table of tables.slice(0, 30)) {
      const rows = [...table.rows];
      if (rows.length > 120) continue;
      const grid = Array.from(rows, () => []);
      rows.forEach((row, r) => {
        let c = 0;
        for (const cell of row.cells) {
          while (grid[r][c] && c < 24) c++;
          if (c >= 24) break;
          const width = Math.min(cell.colSpan, 24 - c);
          const remaining = row.parentElement?.rows ? row.parentElement.rows.length - row.sectionRowIndex : grid.length - r;
          const height = Math.min(cell.rowSpan || remaining, remaining, grid.length - r);
          const text = visible(cell) ? read(cell).trim() : "";
          const item = { row: r, col: c, width, height, text, blocks: splitBlocks(cell, text, read, visible) };
          for (let y = r; y < r + height; y++) {
            for (let x = c; x < c + width; x++) grid[y][x] ??= item;
          }
          c += width;
        }
      });
      const result = parseGrid(grid, allowAnchoredCards);
      if (result.lessons.length > best.lessons.length || (!best.headers.length && result.headers.length)) best = result;
    }
    return best;
  }

  function fromText(text) {
    const rows = text.split(/\r?\n/).filter(Boolean);
    if (rows.length > 120 || !rows.some((row) => row.includes("\t"))) return { lessons: [], issues: [] };
    return parseGrid(rows.map((row, r) => row.split("\t").slice(0, 24).map((text, col) => ({ row: r, col, text: text.trim(), width: 1, height: 1 }))));
  }

  root.KebiaoWebImport = { fromHtml, fromText, fromTables, periodLabel, coursePeriod, isWeek };
})(typeof window === "undefined" ? globalThis : window);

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

})()