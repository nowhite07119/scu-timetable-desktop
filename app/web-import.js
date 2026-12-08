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
