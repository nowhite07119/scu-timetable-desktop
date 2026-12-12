/* ================= 基础结构 ================= */
const DAYS = [
  { key: 1, label: "星期一" }, { key: 2, label: "星期二" },
  { key: 3, label: "星期三" }, { key: 4, label: "星期四" },
  { key: 5, label: "星期五" }, { key: 6, label: "星期六" },
  { key: 0, label: "星期日" },
];
const DAY_CHAR = { "一":1, "二":2, "三":3, "四":4, "五":5, "六":6, "日":0, "天":0 };
const DAY_NAME = { 0:"周日", 1:"周一", 2:"周二", 3:"周三", 4:"周四", 5:"周五", 6:"周六" };

const PERIOD_TIMES = [
  "08:00-08:45","08:55-09:40","10:00-10:45","10:55-11:40",
  "14:00-14:45","14:55-15:40","15:50-16:35",
  "16:55-17:40","17:50-18:35",
  "19:30-20:15","20:25-21:10","21:20-22:05",
];
const MAX_WEEK = 52;

const SECTIONS = [
  { name: "第一大节", periods: ["第一节","第二节"] },
  { name: "第二大节", periods: ["第三节","第四节"] },
  { name: "第三大节", periods: ["第五节","第六节","第七节"] },
  { name: "第四大节", periods: ["第八节","第九节"] },
  { name: "第五大节", periods: ["第十节","第十一节","第十二节"] },
];
const PERIODS = [];
SECTIONS.forEach((sec, si) => {
  sec.periods.forEach((p, pi) => {
    PERIODS.push({
      name: p, sectionIndex: si,
      isSectionStart: pi === 0,
      isSectionEnd: pi === sec.periods.length - 1,
      rowSpan: sec.periods.length,
    });
  });
});

/* ================= 数据 ================= */
const STORE_KEY = "kebiao.lessons.v1";
let lessons = [];      // {id, day, start, end, name, place, weeks}
let termState = { schemaVersion: 2, activeTermId: "term-default", terms: [] };
let currentWeek = 1;
let storageBlocked = false;
let storageReady = false;
let termNameDialogResolve = null;
const SYNC_FOLDER_KEY = "kebiao.sync.folder.v1";
const SYNC_DEVICE_KEY = "kebiao.sync.device.v1";
const SYNC_REVISION_KEY = "kebiao.sync.revision.v1";
const SYNC_META_KEY = "kebiao.sync.meta.v1";
let pendingSyncImport = null;
let syncCheckId = 0;
function cloneValue(value){ return JSON.parse(JSON.stringify(value)); }
function syncDeviceId(){ let id = localStorage.getItem(SYNC_DEVICE_KEY); if(!id){ id = (globalThis.crypto?.randomUUID ? crypto.randomUUID() : "device-" + Date.now() + "-" + Math.random().toString(36).slice(2)); localStorage.setItem(SYNC_DEVICE_KEY, id); } return id; }
function syncRevision(){ return Math.max(0, Number(localStorage.getItem(SYNC_REVISION_KEY) || 0) || 0); }
function syncFolder(){ return localStorage.getItem(SYNC_FOLDER_KEY) || ""; }
function setSyncStatus(message){ const el = document.getElementById("syncStatus"); if(el) el.textContent = message || ""; }
function renderSyncFolder(){ const el = document.getElementById("syncFolderPath"); if(el) el.textContent = syncFolder() || "未选择"; }
function syncMeta(){ try { return JSON.parse(localStorage.getItem(SYNC_META_KEY) || "null"); } catch (_) { return null; } }
function syncFingerprint(meta){ return meta?.fingerprint || meta?.contentHash || ""; }
function renderSyncFileInfo(meta = syncMeta()){
  const info = document.getElementById("syncFileInfo");
  const details = document.getElementById("syncFileDetails");
  const detailText = document.getElementById("syncFileDetailText");
  const fingerprint = syncFingerprint(meta);
  details.hidden = !meta || !!meta.problem;
  if(details.hidden) details.open = false;
  detailText.textContent = "";
  if(!meta){ info.textContent = "尚未检查同步文件。"; return; }
  if(meta.problem){ info.textContent = `文件状态：${meta.problem}`; return; }
  const counts = Number.isInteger(meta.termCount) && Number.isInteger(meta.lessonCount)
    ? `\n文件内：${meta.termCount} 个学期，${meta.lessonCount} 条课程` : "";
  const when = meta.modifiedAt ? new Date(meta.modifiedAt).toLocaleString() : "未知";
  const checked = meta.checkedAt ? new Date(meta.checkedAt).toLocaleString() : "未知";
  info.textContent = `文件状态：${meta.status || "已检查"}${counts}\n检查时间：${checked}`;
  detailText.textContent = `文件：kebiao-sync.json\n大小：${meta.size} 字节\n修改时间：${when}`;
  if(fingerprint) detailText.textContent += `\n文件指纹（用于比较文件变化）：${fingerprint.slice(0, 12)}…${fingerprint.slice(-6)}`;
}
function storeSyncCheck(result){
  const before = syncFingerprint(syncMeta());
  let next;
  if(!result?.ok || !result.metadata){
    const missing = result?.code === "missing";
    next = { problem: missing ? "未找到同步文件" : "检查失败", fingerprint: missing ? "" : before };
  }else{
    const current = syncFingerprint(result.metadata);
    const status = !current ? "已检查" : !before ? "首次检查" : before === current ? "文件未变化" : "检测到文件变化";
    next = { ...result.metadata, status, checkedAt: new Date().toISOString() };
  }
  localStorage.setItem(SYNC_META_KEY, JSON.stringify(next));
  renderSyncFileInfo(next);
}
function resetSyncCheck(){ syncCheckId++; localStorage.removeItem(SYNC_META_KEY); renderSyncFileInfo(null); }
function currentSyncPackage(){ if(!globalThis.KebiaoSyncCore) throw new Error("同步模块尚未加载"); persistTermState(lessons); return KebiaoSyncCore.createSyncPackage(termState, syncDeviceId(), syncRevision() + 1); }
function syncTermDescription(term){ const updated = term.updatedAt ? `，更新时间 ${new Date(term.updatedAt).toLocaleString()}` : ""; return `${term.name} · ${term.lessons.length} 条课程${updated}`; }
function syncBackupDescription(result){ if(!result?.ok) return result?.error || "本机备份失败。"; if(result.skipped) return "当前还没有可备份的课表。"; const summary = result.summary; return summary ? `同步前已创建本机备份：${summary.termCount} 个学期、${summary.lessonCount} 条课程${summary.activeTermName ? `，当前学期为「${summary.activeTermName}」` : ""}。` : "同步前已创建本机备份。"; }
function syncConflictDecisions(){ const decisions = {}; document.querySelectorAll("#syncImportDetails select[data-sync-conflict-id]").forEach(select => { decisions[select.dataset.syncConflictId] = select.value; }); return decisions; }
async function writeCurrentSyncPackage(showMessage = true){ const folder = syncFolder(); if(!folder){ setSyncStatus("请先选择同步文件夹。"); if(showMessage) showToast("请先在设置 → 同步中选择文件夹。"); return false; } if(!window.kebiaoAPI?.syncWrite){ setSyncStatus("当前环境不支持同步文件夹。"); return false; } try{ const pkg = currentSyncPackage(); const result = await window.kebiaoAPI.syncWrite(folder, JSON.stringify(pkg, null, 2)); if(!result?.ok) throw new Error(result?.error || "写入失败"); localStorage.setItem(SYNC_REVISION_KEY, String(pkg.revision)); setSyncStatus("已写入同步文件：" + new Date().toLocaleString()); if(showMessage) showToast("已导出全部学期到同步文件夹。"); return true; }catch(error){ setSyncStatus("同步写入失败：" + error.message); if(showMessage) showToast("同步写入失败：" + error.message); return false; } }
function showSyncImportPreview(input, label){ try{ const normalized = KebiaoSyncCore.normalizeSyncPayload(input); const plan = KebiaoSyncCore.planMerge(termState, normalized.payload); pendingSyncImport = { plan, metadata: normalized.metadata, label }; document.getElementById("syncImportSource").textContent = (label || "同步文件") + " · " + normalized.payload.terms.length + " 个学期 · " + normalized.payload.terms.reduce((n, term) => n + term.lessons.length, 0) + " 条课程"; const summary = document.getElementById("syncImportSummary"); summary.replaceChildren(); [["新增学期", plan.additions.length], ["无变化", plan.unchanged.length], ["冲突学期", plan.conflicts.length], ["仅本地", plan.localOnly.length]].forEach(([name, count]) => { const item = document.createElement("div"); const value = document.createElement("b"); value.textContent = count; item.append(value, document.createTextNode(name)); summary.appendChild(item); }); const details = document.getElementById("syncImportDetails"); details.replaceChildren(); plan.additions.forEach(term => { const li = document.createElement("li"); li.textContent = "新增：" + syncTermDescription(term); details.appendChild(li); }); plan.unchanged.forEach(term => { const li = document.createElement("li"); li.textContent = "无变化：" + syncTermDescription(term); details.appendChild(li); }); plan.conflicts.forEach(pair => { const li = document.createElement("li"); li.className = "sync-detail-row"; const text = document.createElement("span"); text.textContent = `冲突：${pair.incoming.name} · 本地 ${pair.local.lessons.length} 条 / 同步 ${pair.incoming.lessons.length} 条`; const select = document.createElement("select"); select.dataset.syncConflictId = pair.incoming.id; [["copy", "保留为同步副本"], ["local", "保留本地版本"], ["incoming", "使用同步版本"]].forEach(([value, name]) => { const option = document.createElement("option"); option.value = value; option.textContent = name; select.appendChild(option); }); li.append(text, select); details.appendChild(li); }); plan.localOnly.forEach(term => { const li = document.createElement("li"); li.textContent = "仅本地：" + syncTermDescription(term); details.appendChild(li); }); if(!plan.additions.length && !plan.unchanged.length && !plan.conflicts.length && !plan.localOnly.length){ const li = document.createElement("li"); li.textContent = "没有需要写入本地的新内容。"; details.appendChild(li); } document.getElementById("syncImportBackup").textContent = "确认后会先创建本机备份。冲突默认保留为同步副本，也可以在对应行选择保留本地或使用同步版本。"; document.getElementById("syncImportMask").classList.add("on"); }catch(error){ showToast("同步文件格式错误：" + error.message); } }
async function confirmSyncImport(){ if(!pendingSyncImport || !canChangeCourses()) return; const plan = pendingSyncImport.plan; const previous = cloneValue(termState); const decisions = syncConflictDecisions(); try{ let backup = null; if(window.kebiaoAPI?.backupData){ backup = await window.kebiaoAPI.backupData(); if(!backup?.ok) throw new Error(backup?.error || "无法创建导入前备份"); } const result = KebiaoSyncCore.mergeWithDecisions(plan, decisions); const focusId = result.createdTermIds[0] || plan.additions[0]?.id || result.replacedTermIds[0] || plan.local.activeTermId; const merged = { ...result.state, activeTermId: result.state.terms.some(term => term.id === focusId) ? focusId : result.state.activeTermId }; setTermState(merged); if(!await saveLessons(lessons)) throw new Error("本地课表保存失败"); courseHistory.clear(); document.getElementById("syncImportMask").classList.remove("on"); pendingSyncImport = null; render(); const locationHint = result.createdTermIds.length ? `已切换到「${merged.terms.find(term => term.id === result.createdTermIds[0]).name}」。` : plan.additions.length ? "新增学期已加入主界面顶部的「学期」下拉框。" : result.replacedTermIds.length ? "已使用同步版本替换所选学期。" : "没有生成同步副本。"; const backupHint = syncBackupDescription(backup); setSyncStatus("同步导入完成。" + locationHint + backupHint); const backupButton = document.getElementById("btnSyncBackups"); if(backupButton) backupButton.style.display = backup?.ok && !backup.skipped ? "" : "none"; showToast("同步导入完成。" + locationHint); }catch(error){ setTermState(previous); render(); showToast("同步导入失败，未修改本地课表：" + error.message); } }


function makeDefaultTerm(lessons = []){
  const now = new Date().toISOString();
  return { id: "term-default", name: "默认学期", startDate: "", lessons,
    createdAt: now, updatedAt: now };
}

function activeTerm(){
  return termState.terms.find(term => term.id === termState.activeTermId) || termState.terms[0] || null;
}

function setTermState(payload){
  if(!payload || !Array.isArray(payload.terms) || !payload.terms.length) throw new Error("本机课表文件格式不正确");
  const active = payload.terms.find(term => term.id === payload.activeTermId) || payload.terms[0];
  if(active.id === "term-default" && !active.startDate){
    const legacyStart = localStorage.getItem(SEM_KEY);
    if(/^\d{4}-\d{2}-\d{2}$/.test(legacyStart || "")) active.startDate = legacyStart;
  }
  termState = { schemaVersion: 2, activeTermId: active.id, terms: payload.terms };
  lessons = Array.isArray(active.lessons) ? active.lessons : [];
  renderTermPicker();
}

function currentTermStart(){
  const term = activeTerm();
  if(term?.startDate) return term.startDate;
  return localStorage.getItem(`kebiao.semesterStart.v2.${term?.id || "term-default"}`) || "";
}

function persistTermState(nextLessons = lessons){
  const now = new Date().toISOString();
  const terms = termState.terms.length ? termState.terms.map(term =>
    term.id === termState.activeTermId ? { ...term, lessons: nextLessons, updatedAt: now } : term) : [makeDefaultTerm(nextLessons)];
  if(!terms.some(term => term.id === termState.activeTermId)) termState.activeTermId = terms[0].id;
  termState = { schemaVersion: 2, activeTermId: termState.activeTermId, terms };
  return termState;
}

function renderTermPicker(){
  const select = document.getElementById("termSelect");
  if(!select) return;
  select.replaceChildren();
  termState.terms.forEach(term => {
    const option = document.createElement("option");
    option.value = term.id;
    option.textContent = term.name;
    select.appendChild(option);
  });
  select.value = termState.activeTermId;
  const disabled = termState.terms.length <= 1;
  const deleteButton = document.getElementById("btnTermDelete");
  if(deleteButton){
    deleteButton.disabled = disabled;
    deleteButton.title = disabled ? "至少保留一个学期，创建另一个学期后才能删除" : "删除当前学期";
  }
}

async function switchTerm(id){
  const next = termState.terms.find(term => term.id === id);
  if(!next || next.id === termState.activeTermId) return;
  persistTermState(lessons);
  const previousId = termState.activeTermId;
  const previousLessons = lessons;
  termState.activeTermId = next.id;
  lessons = Array.isArray(next.lessons) ? next.lessons : [];
  if(!await saveLessons(lessons)){
    termState.activeTermId = previousId;
    lessons = previousLessons;
    renderTermPicker();
    return;
  }
  courseHistory.clear();
  currentWeek = todayWeek() || 1;
  sel.value = currentWeek;
  renderTermPicker();
  render();
}

function requestTermName({ title, initial }){
  const mask = document.getElementById("termNameMask");
  const input = document.getElementById("termNameInput");
  const heading = document.getElementById("termNameTitle");
  const error = document.getElementById("termNameError");
  if(!mask || !input || !heading) return Promise.resolve(null);
  if(termNameDialogResolve) termNameDialogResolve(null);
  heading.textContent = title;
  input.value = initial || "";
  if(error) error.textContent = "";
  mask.classList.add("on");
  setTimeout(() => { input.focus(); input.select(); }, 0);
  return new Promise(resolve => { termNameDialogResolve = resolve; });
}

function finishTermNameDialog(value = null){
  if(!termNameDialogResolve) return;
  const mask = document.getElementById("termNameMask");
  const resolve = termNameDialogResolve;
  termNameDialogResolve = null;
  mask?.classList.remove("on");
  resolve(value);
}

function submitTermNameDialog(){
  const input = document.getElementById("termNameInput");
  const error = document.getElementById("termNameError");
  const name = input?.value.trim() || "";
  if(!name){
    if(error) error.textContent = "请输入学期名称。";
    input?.focus();
    return;
  }
  finishTermNameDialog(name.slice(0, 80));
}

async function createTerm(){
  const name = await requestTermName({ title: "新建学期", initial: "新学期" });
  if(!name || !name.trim()) return;
  const now = new Date().toISOString();
  const base = `term-${Date.now().toString(36)}`;
  const term = { id: base, name: name.trim().slice(0, 80), startDate: "", lessons: [], createdAt: now, updatedAt: now };
  persistTermState(lessons);
  termState = { ...termState, activeTermId: term.id, terms: [...termState.terms, term] };
  lessons = [];
  if(!await saveLessons(lessons)){
    termState.terms = termState.terms.filter(item => item.id !== term.id);
    termState.activeTermId = termState.terms[0].id;
    lessons = termState.terms[0].lessons;
    renderTermPicker();
    return;
  }
  courseHistory.clear();
  currentWeek = 1;
  sel.value = 1;
  renderTermPicker();
  render();
}

async function renameTerm(){
  const term = activeTerm();
  if(!term) return;
  const name = await requestTermName({ title: "重命名学期", initial: term.name });
  if(!name || !name.trim() || name.trim() === term.name) return;
  const previous = term.name;
  term.name = name.trim().slice(0, 80);
  if(!await saveLessons(lessons)) term.name = previous;
  renderTermPicker();
}

async function deleteTerm(){
  const term = activeTerm();
  if(!term || termState.terms.length <= 1) return;
  if(term.lessons.length && !confirm(`删除“${term.name}”及其中的 ${term.lessons.length} 条课程？删除前会自动备份。`)) return;
  const previous = termState;
  const replacement = termState.terms.find(item => item.id !== term.id);
  termState = { ...termState, activeTermId: replacement.id, terms: termState.terms.filter(item => item.id !== term.id) };
  lessons = replacement.lessons;
  if(!await saveLessons(lessons)){
    termState = previous;
    lessons = term.lessons;
    renderTermPicker();
    return;
  }
  courseHistory.clear();
  currentWeek = todayWeek() || 1;
  sel.value = currentWeek;
  renderTermPicker();
  render();
}

document.getElementById("termSelect")?.addEventListener("change", event => switchTerm(event.target.value));
document.getElementById("btnTermNew")?.addEventListener("click", createTerm);
document.getElementById("btnTermRename")?.addEventListener("click", renameTerm);
document.getElementById("btnTermDelete")?.addEventListener("click", deleteTerm);
document.getElementById("btnTermNameSave")?.addEventListener("click", submitTermNameDialog);
document.getElementById("btnTermNameCancel")?.addEventListener("click", () => finishTermNameDialog());
document.getElementById("btnTermNameClose")?.addEventListener("click", () => finishTermNameDialog());
document.getElementById("termNameInput")?.addEventListener("keydown", event => {
  if(event.key === "Enter") submitTermNameDialog();
});
const courseHistory = KebiaoHistory.createHistory({
  read: () => lessons,
  write: saveLessons,
  accept: next => { lessons = next; },
});

async function loadLessons(){
  storageBlocked = false;
  if(window.kebiaoAPI && window.kebiaoAPI.loadData){
    try{
      const disk = await window.kebiaoAPI.loadData();
      if(disk && disk.ok){
        const payload = JSON.parse(disk.json);
        if(Array.isArray(payload.terms)) setTermState(payload);
        else if(Array.isArray(payload.lessons)) setTermState({ schemaVersion: 2, activeTermId: "term-default", terms: [makeDefaultTerm(payload.lessons)] });
        else throw new Error("本机课表文件格式不正确");
        try{ localStorage.setItem(STORE_KEY, JSON.stringify(lessons)); }catch(e){}
        return;
      }
      if(!disk?.missing){
        storageBlocked = true;
      }
    }catch(e){
      storageBlocked = true;
    }
  }
  try{
    const raw = localStorage.getItem(STORE_KEY);
    const saved = raw ? JSON.parse(raw) : [];
    lessons = Array.isArray(saved) ? saved : [];
  }catch(e){ lessons = []; }
  termState = { schemaVersion: 2, activeTermId: "term-default", terms: [makeDefaultTerm(lessons)] };
  renderTermPicker();
  if(window.kebiaoAPI?.saveData && !storageBlocked && lessons.length){
    if(await saveLessons()) showToast("已将旧版本地课表迁移到安全存储。");
  }
}
async function saveLessons(next = lessons){
  if(storageBlocked){
    showToast("存储已锁定以保护无法读取的课表文件；请先恢复或备份数据。");
    return false;
  }
  const json = JSON.stringify(persistTermState(next));
  if(window.kebiaoAPI && window.kebiaoAPI.saveData){
    try{
      const result = await window.kebiaoAPI.saveData(json);
      if(!result || !result.ok) throw new Error(result && result.error ? result.error : "写入失败");
      try{ localStorage.setItem(STORE_KEY, JSON.stringify(next)); }catch(e){}
      return true;
    }catch(e){
      showToast("保存失败：" + e.message);
      return false;
    }
  }
  try{
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
    return true;
  }catch(e){
    showToast("保存失败：本地存储空间不足或不可写。请先导出课表备份。");
    return false;
  }
}

const undoButton = document.getElementById("btnUndo");
const historyLabels = { add: "新增", edit: "编辑", delete: "删除", import: "导入" };

function syncStorageControls(){
  document.getElementById("storageWarning").hidden = !storageBlocked;
  undoButton.disabled = !storageReady || storageBlocked || courseHistory.busy || !courseHistory.nextLabel;
  undoButton.title = courseHistory.nextLabel ? `撤销${historyLabels[courseHistory.nextLabel] || "课表改动"}（Ctrl+Z）` : "撤销课表改动（Ctrl+Z）";
}

function openSettings(tabName = "look"){
  const mask = document.getElementById("setMask");
  mask.classList.add("on");
  const tab = document.querySelector(`.set-tab[data-tab="${tabName}"]`);
  if(tab) tab.click();
  applyLook();
  refreshNextLabel();
}

function canChangeCourses(){
  if(!storageReady || courseHistory.busy) return false;
  if(storageBlocked){ openSettings("backup"); return false; }
  return true;
}

async function applyCourseOperation(operation){
  syncStorageControls();
  try{ return await operation; }
  finally{ syncStorageControls(); }
}

async function undoCourseChange(){
  if(undoButton.disabled) return;
  const label = courseHistory.nextLabel;
  if(!await applyCourseOperation(courseHistory.undo())) return;
  render();
  showToast(`已撤销${historyLabels[label] || "课表改动"}。`);
}

undoButton.addEventListener("click", undoCourseChange);
document.getElementById("btnRecover").addEventListener("click", () => openSettings("backup"));

let toastTimer = null;
function showToast(message){
  const toast = document.getElementById("toast");
  if(!toast){ alert(message); return; }
  toast.textContent = message;
  toast.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("on"), 4200);
}

/* ================= 周次解析 ================= */
function weekMatches(lesson, week){
  return Boolean(KebiaoImportCore.lessonWeeks(lesson)?.has(week));
}

/* ================= 渲染 ================= */
const grid = document.getElementById("grid");

function render(){
  document.getElementById("emptyStart").hidden = !storageReady || storageBlocked || lessons.length !== 0;
  grid.innerHTML = "";

  // 表头
  const corner = el("div", "h", "节次");
  corner.style.gridColumn = "1 / span 2";
  grid.appendChild(corner);
  DAYS.forEach((d, i) => {
    const h = el("div", "h", d.label);
    h.style.gridColumn = String(i + 3);
    if(d.key === new Date().getDay()) h.classList.add("today");
    grid.appendChild(h);
  });

  // 大节标签
  let row = 2;
  SECTIONS.forEach(sec => {
    const big = el("div", "big", sec.name);
    big.style.gridColumn = "1";
    big.style.gridRow = `${row} / span ${sec.periods.length}`;
    if(sec !== SECTIONS[SECTIONS.length-1]) big.classList.add("sec-end");
    grid.appendChild(big);
    row += sec.periods.length;
  });

  // 小节 + 单元格
  PERIODS.forEach((p, pi) => {
    const r = pi + 2;
    const small = el("div", "small");
    small.style.gridColumn = "2";
    small.style.gridRow = String(r);
    small.appendChild(el("b", null, p.name));
    small.appendChild(el("i", null, PERIOD_TIMES[pi]));
    if(p.isSectionEnd && pi !== PERIODS.length - 1) small.classList.add("sec-end");
    grid.appendChild(small);

    DAYS.forEach((d, di) => {
      const cell = el("div", "cell");
      cell.style.gridColumn = String(di + 3);
      cell.style.gridRow = String(r);
      cell.dataset.day = d.key;
      cell.dataset.period = pi;
      if(p.isSectionEnd && pi !== PERIODS.length - 1) cell.classList.add("sec-end");
      if(d.key === new Date().getDay()) cell.classList.add("today-col");
      grid.appendChild(cell);
    });
  });

  // 课程块（按当前周过滤）
  const visible = lessons.filter(l => weekMatches(l, currentWeek));
  const cards = KebiaoImportCore.placeCards(visible);
  cards.filter(card => card.count <= 3).forEach(({ lesson: l, lane, count }) => {
    const di = DAYS.findIndex(d => d.key === l.day);
    if(di < 0) return;
    const el2 = el("div", "lesson");
    el2.style.gridColumn = String(di + 3);
    el2.style.gridRow = `${l.start + 2} / span ${l.end - l.start + 1}`;
    if(count > 1){
      el2.classList.add("overlap");
      el2.style.marginLeft = `calc(${100 * lane / count}% + 2px)`;
      el2.style.width = `calc(${100 / count}% - 4px)`;
      el2.style.marginRight = "0";
    }
    el2.title = [l.name, l.teacher, l.place, WEEK_TEXT(l.weeks)].filter(Boolean).join("\n");
    el2.appendChild(el("b", null, l.name));
    if(l.teacher) el2.appendChild(el("span", null, l.teacher));
    if(l.place) el2.appendChild(el("span", null, l.place));
    el2.addEventListener("click", ev => { ev.stopPropagation(); openEdit(l); });
    grid.appendChild(el2);
  });
  const review = document.getElementById("scheduleReview");
  review.replaceChildren();
  const reviewList = (title, list) => {
    if(!list.length) return;
    const details = el("details", "schedule-review");
    details.open = true;
    details.appendChild(el("summary", null, `${title}（${list.length} 条安排）`));
    list.forEach(l => {
      const button = el("button", "plain", `${DAY_NAME[l.day]} 第${l.start + 1}–${l.end + 1}节 · ${l.name}${l.place ? " · " + l.place : ""}`);
      button.addEventListener("click", () => openEdit(l));
      details.appendChild(button);
    });
    review.appendChild(details);
  };
  reviewList("本周重叠课程", cards.filter(card => card.count > 1).map(card => card.lesson));
  reviewList("待补周次", lessons.filter(l => !KebiaoImportCore.lessonWeeks(l)));

  // 点击空白格新增
  grid.querySelectorAll(".cell").forEach(c => {
    c.addEventListener("click", () => {
      openEdit(null, Number(c.dataset.day), Number(c.dataset.period));
    });
  });

  updateTip();
  syncWeekNav();
  if(window.kebiaoAPI?.widgetContext) window.kebiaoAPI.widgetContext({ week: currentWeek, semester: currentTermStart(), times: PERIOD_TIMES });
}

function WEEK_TEXT(w){ return w ? (w + (/(周|week)/.test(w) ? "" : "周")) : "每周"; }

function updateTip(){
  const total = lessons.length;
  const auto = todayWeek() !== null;
  const tag = auto ? "（按学期日期自动定位）" : "";
  if(total === 0){
    document.getElementById("tip").textContent = auto
      ? `当前第 ${currentWeek} 周${tag} · 点击任意空格添加课程`
      : "共 5 大节 / 12 小节 · 点击任意空格添加课程（点右上「学期设置」可自动定位当前周）";
  }else{
    document.getElementById("tip").textContent =
      `第 ${currentWeek} 周${tag} · 本周 ${lessons.filter(l=>weekMatches(l,currentWeek)).length} 门课 · 共 ${total} 门课`;
  }
}

function el(tag, cls, text){
  const n = document.createElement(tag);
  if(cls) n.className = cls;
  if(text != null) n.textContent = text;
  return n;
}

/* ================= 编辑弹窗 ================= */
const editMask = document.getElementById("editMask");
let editingId = null;

const fDay = document.getElementById("fDay");
DAYS.forEach(d => {
  const o = document.createElement("option");
  o.value = d.key; o.textContent = d.label;
  fDay.appendChild(o);
});
[["fStart", 0],["fEnd", 0]].forEach(([id]) => {
  const sel = document.getElementById(id);
  PERIODS.forEach((p, i) => {
    const o = document.createElement("option");
    o.value = i; o.textContent = p.name;
    sel.appendChild(o);
  });
});

function openEdit(lesson, day, period){
  if(!canChangeCourses()) return;
  editingId = lesson ? lesson.id : null;
  document.getElementById("editTitle").textContent = lesson ? "编辑课程" : "添加课程";
  document.getElementById("btnDelete").style.display = lesson ? "block" : "none";

  const d = lesson ? lesson.day : (day != null ? day : new Date().getDay());
  const s = lesson ? lesson.start : (period != null ? period : 0);
  const e = lesson ? lesson.end : s;

  fDay.value = d;
  document.getElementById("fStart").value = s;
  document.getElementById("fEnd").value = e;
  document.getElementById("fName").value = lesson ? lesson.name : "";
  document.getElementById("fTeacher").value = lesson ? (lesson.teacher || "") : "";
  document.getElementById("fPlace").value = lesson ? (lesson.place || "") : "";
  document.getElementById("fWeeks").value = lesson ? (lesson.weeks || "") : "";

  editMask.classList.add("on");
  setTimeout(() => document.getElementById("fName").focus(), 50);
}

function closeEdit(){ editMask.classList.remove("on"); }

document.getElementById("btnSave").addEventListener("click", async () => {
  if(!canChangeCourses()) return;
  const name = document.getElementById("fName").value.trim();
  if(!name){ document.getElementById("fName").focus(); return; }

  let start = +document.getElementById("fStart").value;
  let end = +document.getElementById("fEnd").value;
  if(end < start) [start, end] = [end, start];

  const item = {
    id: editingId || ("l" + Date.now() + Math.random().toString(36).slice(2,6)),
    day: +fDay.value,
    start, end, name,
    teacher: document.getElementById("fTeacher").value.trim(),
    place: document.getElementById("fPlace").value.trim(),
    weeks: document.getElementById("fWeeks").value.trim(),
  };

  const next = editingId ? lessons.map(l => l.id === editingId ? item : l) : [...lessons, item];
  if(!await applyCourseOperation(courseHistory.commit(next, editingId ? "edit" : "add"))) return;
  closeEdit(); render();
});

document.getElementById("btnDelete").addEventListener("click", async () => {
  if(!editingId || !canChangeCourses()) return;
  const next = lessons.filter(l => l.id !== editingId);
  if(!await applyCourseOperation(courseHistory.commit(next, "delete"))) return;
  closeEdit(); render();
});

/* ================= 导入 ================= */
const importMask = document.getElementById("importMask");
let importSession = 0;
let ocrInProgress = false;
let parsedRows = [];
let importIssues = [];
const IMPORT_BACKUP_KEY = "kebiao.import.backup.v1";

function allowReplace(allowed){
  const mode = document.getElementById("importMode");
  mode.querySelector('option[value="replace"]').disabled = !allowed;
  if(!allowed) mode.value = "merge";
}

function openImport(){
  importSession++;
  document.getElementById("importText").value = "";
  document.getElementById("preview").style.display = "none";
  document.getElementById("parseStat").textContent = "";
  document.getElementById("importIssuesPanel").replaceChildren();
  document.getElementById("importIssuesPanel").hidden = true;
  parsedRows = [];
  importIssues = [];
  document.getElementById("onlyIssues").checked = false;
  document.getElementById("issueFilterWrap").hidden = true;
  document.getElementById("importMode").value = "merge";
  allowReplace(true);
  importMask.classList.add("on");
}

document.getElementById("btnImport").addEventListener("click", () => {
  openImport();
  setTimeout(() => document.getElementById("importText").focus(), 50);
});
document.getElementById("btnEmptyOcr").addEventListener("click", () => {
  document.getElementById("ocrInput").click();
});
document.getElementById("btnEmptyAdd").addEventListener("click", () => openEdit(null));

// 逐「词」识别，比整行正则稳：地点里带"楼/座/号"也能完整吃进去
const PLACE_KEY = /[楼室馆厅苑舍号座]|校区|教室|操场/;

function parseLine(line){
  const raw = line.trim();
  if(!raw) return null;

  // 结构化格式（OCR 输出）：周一 第1-2节 课程：X 老师：Y 地点：Z 周次：W
  if(/课程[:：]/.test(raw)){
    const dayM = raw.match(/(?:周|星期)([一二三四五六日天])/);
    const perM = raw.match(/第?\s*(\d{1,2})(?:\s*[-—~至]\s*(\d{1,2}))?\s*节/);
    const take = (labels) => {
      const others = ["课程", "老师", "教师", "地点", "周次"].filter(x => !labels.includes(x)).join("|");
      const re = new RegExp("(?:" + labels.join("|") + ")\\s*[:：]\\s*(.*?)(?=\\s*(?:" + others + ")\\s*[:：]|$)");
      const m = raw.match(re);
      return m ? m[1].trim() : "";
    };
    const name = take(["课程"]);
    const teacher = take(["老师", "教师"]);
    const place = take(["地点"]);
    const weeks = take(["周次"]);
    const day = dayM ? DAY_CHAR[dayM[1]] : null;
    let start = null, end = null;
    if(perM){
      start = +perM[1] - 1; end = +(perM[2] || perM[1]) - 1;
      if(start > end) [start, end] = [end, start];
    }
    return {
      ok: !!(name && day !== null && start !== null),
      name, teacher, place, weeks, day, start, end, raw,
    };
  }

  const tokens = raw.split(/[\t|｜,，、；;]+|\s+/).filter(Boolean);
  let day = null, start = null, end = null;
  let weeks = "", place = "";
  const nameParts = [];

  for(const t of tokens){
    let m;

    // 星期
    if(day === null && (m = t.match(/^(?:周|星期|周星期)([一二三四五六日天])$/))){
      day = DAY_CHAR[m[1]];
      continue;
    }
    // 节次：1-2节 / 第1-2节 / 1~2
    if(start === null && (m = t.match(/^第?(\d{1,2})\s*[-—~至]\s*(\d{1,2})\s*节?$/))){
      // 后面跟"周"的一律当周次，不在这里处理
      if(!/周$/.test(t)){
        start = +m[1] - 1; end = +m[2] - 1;
        if(start > end) [start, end] = [end, start];
        continue;
      }
    }
    // 单个节次：第9节 / 9节
    if(start === null && (m = t.match(/^第?(\d{1,2})\s*节$/))){
      start = end = +m[1] - 1;
      continue;
    }
    // 周次：1-16周 / 1-16 / 1,3,5周 / 单周 / 双周 / 每周
    if(!weeks && (/周/.test(t) || /^(\d{1,2}\s*[-—~至]\s*\d{1,2}|\d{1,2}([,，]\d{1,2})+)$/.test(t))){
      const cleaned = t.replace(/^第/, "").replace(/\s/g, "");
      if(/^(\d{1,2}([,，]\d{1,2})+)$/.test(cleaned) && start !== null){
        // 已经识别过节次，这串数字当周次
        weeks = cleaned + "周";
        continue;
      }
      if(/^(单周|双周|每周|全周)$/.test(cleaned) || /^\d/.test(cleaned) || /[,，]/.test(cleaned)){
        weeks = cleaned;
        continue;
      }
    }
    // 地点
    if(!place && PLACE_KEY.test(t) && !/^\d/.test(t)){
      place = t;
      continue;
    }
    // 其余都是课程名
    nameParts.push(t);
  }

  const name = nameParts.join(" ")
    .replace(/^[\s\-—:：·]+|[\s\-—:：·]+$/g, "")
    .trim();

  const ok = !!(name && day !== null && start !== null);
  return { ok, name, teacher: "", day, start, end: end == null ? start : end, place, weeks, raw };
}

function updatePreview(structuredRows){
  const text = document.getElementById("importText").value;
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  parsedRows = structuredRows || lines.slice(0, KebiaoImportCore.MAX_LESSONS).map(parseLine).filter(Boolean);
  if(!structuredRows && lines.length > KebiaoImportCore.MAX_LESSONS){
    importIssues.push(`只预览前 ${KebiaoImportCore.MAX_LESSONS} 行，请将余下内容分批导入。`);
  }

  const box = document.getElementById("preview");
  const tbody = document.getElementById("previewBody");
  if(!parsedRows.length && !importIssues.length){
    box.style.display = "none";
    tbody.replaceChildren();
    document.getElementById("parseStat").textContent = "";
    return;
  }
  box.style.display = "block";
  tbody.innerHTML = "";

  parsedRows.forEach((r, idx) => {
    const tr = document.createElement("tr");
    tr.dataset.i = idx;
    tr.innerHTML =
      `<td><input class="mini" data-i="${idx}" data-k="name" value="${esc(r.name || "")}" placeholder="课程名"></td>` +
      `<td><input class="mini" data-i="${idx}" data-k="teacher" value="${esc(r.teacher || "")}" placeholder="老师"></td>` +
      `<td><select class="mini" data-i="${idx}" data-k="day">` +
        `<option value="">未指定</option>` +
        DAYS.map(d => `<option value="${d.key}"${r.day === d.key ? " selected" : ""}>${DAY_NAME[d.key]}</option>`).join("") +
      `</select></td>` +
      `<td class="per">` +
        `<input class="n mini" data-i="${idx}" data-k="start" type="number" min="1" max="12" value="${r.start !== null ? r.start + 1 : ""}">` +
        `-` +
        `<input class="n mini" data-i="${idx}" data-k="end" type="number" min="1" max="12" value="${r.end !== null ? r.end + 1 : ""}">` +
      `</td>` +
      `<td><input class="mini" data-i="${idx}" data-k="place" value="${esc(r.place || "")}" placeholder="地点"></td>` +
      `<td><input class="mini" data-i="${idx}" data-k="weeks" value="${esc(r.weeks || "")}" placeholder="每周"></td>` +
      `<td class="preview-status"></td>`;
    refreshRowState(tr);
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll("input,select").forEach(inp => {
    inp.addEventListener("input", () => {
      const i = +inp.dataset.i, k = inp.dataset.k;
      const v = inp.value.trim();
      if(k === "start" || k === "end"){
        parsedRows[i][k] = v === "" ? null : (+v - 1);
      }else if(k === "day"){
        parsedRows[i].day = v === "" ? null : +v;
      }else{
        parsedRows[i][k] = v;
      }
      refreshRowState(inp.closest("tr"));
      updateStat();
    });
    inp.addEventListener("change", () => inp.dispatchEvent(new Event("input")));
  });

  updateStat();
}

function refreshRowState(tr){
  const r = parsedRows[+tr.dataset.i];
  const complete = r && r.name && r.day !== null && r.start !== null;
  tr.classList.toggle("bad", !complete);
}

function currentImportPlan(){
  const results = parsedRows.map((row, index) => KebiaoImportCore.validateLesson({ ...row,
    teacher: row.teacher || "", place: row.place || "", weeks: row.weeks || "" }, index));
  const replace = document.getElementById("importMode").value === "replace";
  const base = replace ? [] : lessons;
  const plan = KebiaoImportCore.planImport(base, results.map(result => result.lesson).filter(Boolean));
  const changes = new Map(plan.changes.map(entry => [entry.previous, entry.lesson]));
  const next = base.map(lesson => changes.get(lesson) || lesson).concat(plan.additions);
  const conflicts = KebiaoImportCore.findConflicts(next, new Set([...plan.additions, ...changes.values()]));
  return { ...plan, results, replace, next, conflicts };
}

function updateStat(){
  const plan = currentImportPlan();
  let position = 0;
  const names = { addition: "新增", duplicate: "重复，跳过", review: "需核对，暂不导入", change: "变更" };
  const tbody = document.getElementById("previewBody");
  plan.results.forEach((result, index) => {
    const cell = tbody.rows[index]?.querySelector(".preview-status");
    const entry = result.lesson ? plan.entries[position++] : null;
    if(!cell) return;
    let title = "";
    if(entry?.kind === "change"){
      title = ["place", "teacher"].filter(key => entry.previous[key] !== entry.lesson[key]).map(key =>
        `${key === "place" ? "地点" : "教师"}：${entry.previous[key] || "未填写"} → ${entry.lesson[key] || "未填写"}`).join("；");
    }
    cell.textContent = entry ? names[entry.kind] + (title ? `：${title}` : entry.lesson.weeks === "未知" ? " · 待补周次" : "") : "待补信息";
    cell.title = title || result.issues.join("；");
    cell.parentElement.classList.toggle("bad", !entry || entry.kind === "review");
  });
  const confirmed = plan.conflicts.filter(pair => !pair.uncertain).length;
  const uncertain = plan.conflicts.length - confirmed;
  document.getElementById("parseStat").textContent = [
    `新增 ${plan.additions.length}`, `变更 ${plan.changes.length}`, `重复 ${plan.duplicates.length}`,
    (plan.review.length + plan.results.filter(result => !result.lesson).length) ? `待核对 ${plan.review.length + plan.results.filter(result => !result.lesson).length}` : "",
    confirmed ? `冲突 ${confirmed} 组` : "", uncertain ? `周次待核对 ${uncertain} 组` : "",
    importIssues.length ? `${importIssues.length} 条导入提示` : "",
  ].filter(Boolean).join(" · ");
  const issueList = document.getElementById("importIssuesPanel");
  issueList.replaceChildren();
  importIssues.slice(0, 30).forEach(issue => {
    const item = document.createElement("li");
    item.textContent = issue;
    issueList.appendChild(item);
  });
  issueList.hidden = importIssues.length === 0;
  const badRows = [...tbody.rows].some(row => row.classList.contains("bad"));
  document.getElementById("issueFilterWrap").hidden = !badRows;
  if(!badRows) document.getElementById("onlyIssues").checked = false;
  applyIssueFilter();
}

function applyIssueFilter(){
  const onlyIssues = document.getElementById("onlyIssues").checked;
  document.querySelectorAll("#previewBody tr").forEach(row => {
    row.hidden = onlyIssues && !row.classList.contains("bad");
  });
}

function esc(s){ return String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }

document.getElementById("importText").addEventListener("input", () => {
  importIssues = [];
  updatePreview();
});
document.getElementById("importMode").addEventListener("change", updateStat);
document.getElementById("onlyIssues").addEventListener("change", applyIssueFilter);

async function startSchoolImport(){
  if(!window.kebiaoAPI?.openSchoolWindow){ showToast("教务网页读取仅在桌面版提供。"); return; }
  try{
    const result = await window.kebiaoAPI.openSchoolWindow();
    if(result?.ok) return;
  }catch(e){}
  showToast("无法打开教务网页窗口。");
}
document.getElementById("btnSchoolImport").addEventListener("click", startSchoolImport);
document.getElementById("btnEmptySchool").addEventListener("click", startSchoolImport);
document.getElementById("btnWidget").addEventListener("click", async () => {
  const result = await window.kebiaoAPI?.openWidget?.();
  if(!result?.ok) showToast("无法打开桌面悬浮窗。");
});
window.kebiaoAPI?.onSchoolResult?.(result => {
  if(!importMask.classList.contains("on")) openImport();
  showStructuredImport(result, "川大教务网页");
  showToast(`已读取 ${result.lessons.length} 条安排，请核对预览和提示。`);
});

function showStructuredImport(result, label){
  importIssues = result.issues;
  allowReplace(!importIssues.length);
  document.getElementById("importText").value = result.lessons.map(lesson => {
    const first = lesson.start + 1;
    const last = lesson.end + 1;
    return `${DAY_NAME[lesson.day]} 第${first}${first === last ? "" : "-" + last}节 课程：${lesson.name}` +
      `${lesson.teacher ? " 老师：" + lesson.teacher : ""}` +
      `${lesson.place ? " 地点：" + lesson.place : ""}` +
      `${lesson.weeks ? " 周次：" + lesson.weeks : ""}`;
  }).join("\n");
  updatePreview(result.lessons.map(lesson => ({ ...lesson, ok: true })));
  document.getElementById("parseStat").textContent += ` · ${label}`;
}

function previewScheduleClipboard(html, text){
  let result = KebiaoWebImport.fromHtml(html, document);
  if(!result.lessons.length && !result.issues.length) result = KebiaoWebImport.fromText(text);
  if(result.lessons.length || result.issues.length){
    showStructuredImport(result, "剪贴板课表");
  }else if(text.trim()){
    const input = document.getElementById("importText");
    input.value = text;
    input.dispatchEvent(new Event("input"));
    if(!parsedRows.some(row => row.ok)) showToast("未识别到标准课表表格，请选择包含星期表头和节次的区域，或检查文字预览。");
  }else{
    showToast("剪贴板中没有可读取的课表或文字。");
  }
}

const btnWebImport = document.getElementById("btnWebImport");
btnWebImport.addEventListener("click", async () => {
  if(!window.kebiaoAPI?.readScheduleClipboard){
    showToast("此功能需要桌面版。也可以直接粘贴课表文字。");
    return;
  }
  btnWebImport.disabled = true;
  try{
    const result = await window.kebiaoAPI.readScheduleClipboard();
    if(!result.ok) showToast(result.error);
    else if(importMask.classList.contains("on")) previewScheduleClipboard(result.html, result.text);
  }catch(e){
    showToast("读取剪贴板失败：" + e.message);
  }finally{
    btnWebImport.disabled = false;
  }
});

document.getElementById("btnParse").addEventListener("click", async () => {
  if(!canChangeCourses()) return;
  const plan = currentImportPlan();
  const skipped = plan.review.length + plan.duplicates.length + plan.results.filter(result => !result.lesson).length;
  if(!plan.additions.length && !plan.changes.length){
    showToast("没有可新增或变更的课程，请核对导入预览。");
    return;
  }
  if(plan.next.length > KebiaoImportCore.MAX_LESSONS){
    showToast(`本机最多保存 ${KebiaoImportCore.MAX_LESSONS} 条课程安排。`);
    return;
  }
  const confirmed = plan.conflicts.filter(pair => !pair.uncertain).length;
  const uncertain = plan.conflicts.length - confirmed;
  const notes = [plan.replace ? `将替换当前 ${lessons.length} 条课程，旧课表会先备份。` : "",
    plan.changes.length ? `将更新 ${plan.changes.length} 条原安排的地点或教师。` : "",
    confirmed ? `${confirmed} 组实际时间冲突。` : "", uncertain ? `${uncertain} 组因周次未知无法确认是否冲突。` : "",
    skipped ? `${skipped} 条重复或待核对条目不会写入。` : "", importIssues.length ? "识别有提示，请核对是否遗漏。" : ""].filter(Boolean);
  if(notes.length && !confirm(notes.join("\n") + "\n继续导入吗？")) return;

  const next = plan.next.map(lesson => lesson.id ? lesson : { ...lesson,
    id: "l" + Date.now() + Math.random().toString(36).slice(2, 9) });
  const saved = await applyCourseOperation(courseHistory.commit(next, "import", async () => {
    if(!plan.replace) return true;
    try{
      if(window.kebiaoAPI?.backupData){
        const backup = await window.kebiaoAPI.backupData();
        if(!backup?.ok) throw new Error(backup?.error || "Backup failed");
      }else{
        localStorage.setItem(IMPORT_BACKUP_KEY, JSON.stringify({ savedAt: new Date().toISOString(), lessons }));
      }
      return true;
    }catch(error){
      showToast("无法创建替换前备份，未修改课表：" + error.message);
      return false;
    }
  }));
  if(!saved) return;
  importMask.classList.remove("on");
  render();
  showToast(`新增 ${plan.additions.length} 条，更新 ${plan.changes.length} 条${skipped ? `，跳过 ${skipped} 条` : ""}。`);
});

/* ================= 文件读取（DOCX / XLSX / TXT） ================= */
// 一个极简 ZIP 读取器：docx/xlsx 本质就是 zip，不需要任何第三方库
async function openZip(buf){
  const dv = new DataView(buf);
  let eocd = -1;
  const minPos = Math.max(0, buf.byteLength - 65558);
  for(let i = buf.byteLength - 22; i >= minPos; i--){
    if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
  }
  if(eocd < 0) throw new Error("不是有效的 Office 文件");

  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const entries = new Map();
  const td = new TextDecoder("utf-8");

  for(let i = 0; i < count; i++){
    if(dv.getUint32(off, true) !== 0x02014b50) break;
    const method = dv.getUint16(off + 10, true);
    const csize  = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const cmtLen = dv.getUint16(off + 32, true);
    const lho = dv.getUint32(off + 42, true);
    const name = td.decode(new Uint8Array(buf, off + 46, nameLen));
    entries.set(name, { method, csize, lho });
    off += 46 + nameLen + extraLen + cmtLen;
  }

  return {
    has: n => entries.has(n),
    names: () => [...entries.keys()],
    async read(name){
      const e = entries.get(name);
      if(!e) throw new Error("压缩包内缺少 " + name);
      const nl = dv.getUint16(e.lho + 26, true);
      const el = dv.getUint16(e.lho + 28, true);
      const start = e.lho + 30 + nl + el;
      const data = new Uint8Array(buf, start, e.csize);
      if(e.method === 0) return td.decode(data);
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }
  };
}

async function docxToText(buf){
  const zip = await openZip(buf);
  const xml = await zip.read("word/document.xml");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const out = [];

  // 正文按文档顺序走：表格按行拼成制表符分隔，段落单独成行
  function walk(node){
    for(const child of node.children){
      const tag = child.localName;
      if(tag === "tbl"){
        for(const tr of child.children){
          if(tr.localName !== "tr") continue;
          const cells = [];
          for(const tc of tr.children){
            if(tc.localName !== "tc") continue;
            cells.push(collectText(tc));
          }
          const line = cells.join("\t").trim();
          if(line) out.push(line);
        }
      }else if(tag === "p"){
        const t = collectText(child).trim();
        if(t) out.push(t);
      }else{
        walk(child);
      }
    }
  }
  function collectText(el){
    let s = "";
    for(const node of el.getElementsByTagName("*")){
      if(node.localName === "t") s += node.textContent;
      else if(node.localName === "tab") s += "\t";
      else if(node.localName === "br") s += " ";
    }
    return s;
  }

  const body = doc.getElementsByTagNameNS("*", "body")[0] || doc.documentElement;
  walk(body);
  return out.join("\n");
}

async function xlsxToText(buf){
  const zip = await openZip(buf);

  let shared = [];
  if(zip.has("xl/sharedStrings.xml")){
    const d = new DOMParser().parseFromString(await zip.read("xl/sharedStrings.xml"), "application/xml");
    shared = Array.from(d.getElementsByTagNameNS("*", "si")).map(si =>
      Array.from(si.getElementsByTagNameNS("*", "t")).map(t => t.textContent).join(""));
  }

  const sheets = zip.names().filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
  const out = [];
  for(const s of sheets){
    const d = new DOMParser().parseFromString(await zip.read(s), "application/xml");
    for(const row of d.getElementsByTagNameNS("*", "row")){
      const cells = [];
      for(const c of row.getElementsByTagNameNS("*", "c")){
        const t = c.getAttribute("t");
        let v = "";
        const vEl = c.getElementsByTagNameNS("*", "v")[0];
        const isEl = c.getElementsByTagNameNS("*", "is")[0];
        if(t === "s" && vEl) v = shared[+vEl.textContent] || "";
        else if(t === "inlineStr" && isEl) v = Array.from(isEl.getElementsByTagNameNS("*","t")).map(x=>x.textContent).join("");
        else if(vEl) v = vEl.textContent;
        cells.push(v.trim());
      }
      const line = cells.join("\t").replace(/\t+$/,"");
      if(line.trim()) out.push(line);
    }
  }
  return out.join("\n");
}

async function fileToText(file){
  const name = file.name.toLowerCase();
  if(/\.(txt|csv)$/.test(name)) return await file.text();
  const buf = await file.arrayBuffer();
  if(name.endsWith(".docx")) return await docxToText(buf);
  if(name.endsWith(".xlsx")) return await xlsxToText(buf);
  throw new Error("暂不支持 " + name.split(".").pop() + " 格式");
}

document.getElementById("btnDoc").addEventListener("click", () => {
  document.getElementById("docInput").click();
});

document.getElementById("docInput").addEventListener("change", async ev => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if(!f) return;
  const note = document.getElementById("fileNote");
  const stat = document.getElementById("parseStat");
  stat.textContent = "读取中…";
  try{
    const text = await fileToText(f);
    const ta = document.getElementById("importText");
    ta.value = text;
    ta.dispatchEvent(new Event("input"));
    stat.textContent = `${f.name} · 已读取 ${text.split(/\r?\n/).filter(l=>l.trim()).length} 行`;
  }catch(e){
    stat.textContent = "读取失败：" + e.message;
  }
});

/* 「图片」按钮：下拉选择 文件 或 剪贴板截图 */
const imageMenu = document.getElementById("imageMenu");
document.getElementById("btnImage").addEventListener("click", (e) => {
  e.stopPropagation();
  imageMenu.classList.toggle("on");
});
document.addEventListener("click", () => imageMenu.classList.remove("on"));
imageMenu.addEventListener("click", (e) => {
  const act = e.target.dataset.act;
  if(!act) return;
  imageMenu.classList.remove("on");
  if(act === "file") document.getElementById("ocrInput").click();
  if(act === "clip") runClipboardOcr();
});

document.getElementById("ocrInput").addEventListener("change", async ev => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if(!f) return;
  if(!importMask.classList.contains("on")) openImport();

  const stat = document.getElementById("parseStat");
  if(!(window.kebiaoAPI && window.kebiaoAPI.ocrFile)){
    stat.textContent = "图片识别需要在桌面版中使用（网页版不支持）";
    return;
  }
  const filePath = window.kebiaoAPI.getFilePath(f);
  if(!filePath){ stat.textContent = "读不到文件路径，请重试"; return; }
  await previewOcr(() => window.kebiaoAPI.ocrFile(filePath), f.name);
});

async function runClipboardOcr(){
  if(!window.kebiaoAPI?.ocrClipboard){
    showToast("截图识别需要桌面版。");
    return;
  }
  await previewOcr(() => window.kebiaoAPI.ocrClipboard(), "剪贴板截图");
}

async function previewOcr(read, label){
  if(ocrInProgress){ showToast("上一项识别尚未完成，请稍后重试。"); return; }
  ocrInProgress = true;
  const session = importSession;
  const active = () => session === importSession && importMask.classList.contains("on");
  const stat = document.getElementById("parseStat");
  const button = document.getElementById("btnImage");
  const commit = document.getElementById("btnParse");
  button.disabled = true;
  commit.disabled = true;
  stat.textContent = "正在本机识别…";
  try{
    const result = await read();
    if(!active()) return;
    if(!result?.ok){ stat.textContent = "识别失败：" + (result?.error || "识别组件未返回结果"); return; }
    const issues = ["请先对照原件核对星期、节次、周次、教室及课程总数，再确认导入。", ...result.issues];
    if(result.lessons.length){
      showStructuredImport({ ...result, issues }, label);
    }else{
      importIssues = issues;
      allowReplace(false);
      document.getElementById("importText").value = result.text || "";
      updatePreview([]);
      stat.textContent = "未识别出可确认的课程 · " + label;
    }
  }catch(e){
    if(active()) stat.textContent = "识别失败，请换用原始 PDF 或较清晰的截图重试。";
  }finally{
    ocrInProgress = false;
    button.disabled = false;
    commit.disabled = false;
  }
}

async function importDroppedFile(file){
  const name = file.name.toLowerCase();
  importMask.classList.add("on");
  if(name.endsWith(".json")){
    if(file.size > 5 * 1024 * 1024){ showToast("JSON 文件超过 5 MB 限制。"); return; }
    try{
      const raw = await file.text();
      const parsedJson = JSON.parse(raw.replace(/^\uFEFF/, ""));
      if(parsedJson && !Array.isArray(parsedJson) && (parsedJson.syncFormat != null || Array.isArray(parsedJson.terms))){ showSyncImportPreview(parsedJson, file.name); return; }
      const result = KebiaoImportCore.parseImportJson(raw);
      if(!result.lessons.length){ showToast("没有可导入的有效课程。"); return; }
      showStructuredImport(result, file.name);
    }catch(error){ showToast("JSON 导入失败：" + error.message); }
    return;
  }

  if(/\.(txt|csv|docx|xlsx)$/.test(name)){
    try{
      const text = await fileToText(file);
      document.getElementById("importText").value = text;
      document.getElementById("importText").dispatchEvent(new Event("input"));
      document.getElementById("parseStat").textContent = `${file.name} · 已读取 ${text.split(/\r?\n/).filter(line => line.trim()).length} 行`;
    }catch(error){ showToast("文件读取失败：" + error.message); }
    return;
  }
  if(/\.(pdf|png|jpe?g|bmp|tiff?)$/.test(name)){
    if(!window.kebiaoAPI?.ocrFile){ showToast("PDF 和截图识别需要桌面版。"); return; }
    const filePath = window.kebiaoAPI.getFilePath(file);
    if(!filePath){ showToast("无法读取拖入文件的路径，请改用文件选择按钮。"); return; }
    await previewOcr(() => window.kebiaoAPI.ocrFile(filePath), file.name);
    return;
  }
  showToast("支持拖入 PDF、图片、TXT、CSV、DOCX、XLSX 或 JSON 文件。");
}

let fileDragDepth = 0;
window.addEventListener("dragenter", event => {
  if(![...(event.dataTransfer?.types || [])].includes("Files")) return;
  event.preventDefault();
  fileDragDepth++;
  document.getElementById("dropOverlay").hidden = false;
});
window.addEventListener("dragover", event => {
  if([...(event.dataTransfer?.types || [])].includes("Files")) event.preventDefault();
});
window.addEventListener("dragleave", event => {
  if(![...(event.dataTransfer?.types || [])].includes("Files")) return;
  fileDragDepth = Math.max(0, fileDragDepth - 1);
  if(fileDragDepth === 0) document.getElementById("dropOverlay").hidden = true;
});
window.addEventListener("drop", async event => {
  if(!event.dataTransfer?.files?.length) return;
  event.preventDefault();
  document.getElementById("dropOverlay").hidden = true;
  fileDragDepth = 0;
  if(event.dataTransfer.files.length > 1) showToast("一次处理一个文件，已选用第一个文件。");
  if(importMask.classList.contains("on") && document.getElementById("importText").value.trim() &&
    !confirm("替换当前导入预览内容？已保存的课表不会受影响。")) return;
  await importDroppedFile(event.dataTransfer.files[0]);
});

/* ================= 导出 / 导入 JSON ================= */
document.getElementById("btnExport").addEventListener("click", () => {
  let data;
  try{ data = JSON.stringify(currentSyncPackage(), null, 2); }
  catch(error){ showToast("导出失败：" + error.message); return; }
  const blob = new Blob([data], {type:"application/json"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "我的课表_全部学期_" + new Date().toISOString().slice(0,10) + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

document.getElementById("btnCalendarExport").addEventListener("click", () => {
  const start = getSemesterStart();
  if(!start){
    document.getElementById("btnSemester").click();
    showToast("先设置学期第一周的周一，再导出日历。");
    return;
  }
  try{
    const result = KebiaoIcs.generateIcs(lessons,
      `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`,
      PERIOD_TIMES, KebiaoImportCore.lessonWeeks);
    if(!result.events){ showToast(result.issues[0] || "没有可导出的课程。"); return; }
    const blob = new Blob([result.text], { type: "text/calendar;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `我的课表_${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}.ics`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    showToast(`已导出 ${result.events} 次课程${result.issues.length ? `；${result.issues.length} 门周次不明确的课程未导出` : ""}。`);
  }catch(error){ showToast("日历导出失败：" + error.message); }
});

document.getElementById("btnLoadJson").addEventListener("click", () => {
  document.getElementById("fileInput").click();
});
document.getElementById("fileInput").addEventListener("change", async ev => {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = "";
  if(!file) return;
  if(file.size > 5 * 1024 * 1024){ showToast("JSON 文件超过 5 MB 限制。"); return; }
  try{
    const raw = await file.text();
    let parsedJson;
    try{ parsedJson = JSON.parse(raw.replace(/^\uFEFF/, "")); }catch(error){ throw new Error("JSON 格式错误"); }
    if(parsedJson && !Array.isArray(parsedJson) && (parsedJson.syncFormat != null || Array.isArray(parsedJson.terms))){
      showSyncImportPreview(parsedJson, file.name);
      return;
    }
    const result = KebiaoImportCore.parseImportJson(raw);
    if(!result.lessons.length){
      alert("没有有效课程。" + (result.issues.length ? "\n" + result.issues.slice(0, 8).join("\n") : ""));
      return;
    }
    showStructuredImport(result, file.name);
  }catch(e){ showToast("JSON 导入失败：" + e.message); }
});

/* ================= 学期起始 & 当前教学周 ================= */
const SEM_KEY = "kebiao.semesterStart.v1";

function getSemesterStart(){
  const v = currentTermStart();
  if(!v) return null;
  const d = new Date(v + "T00:00:00");
  return isNaN(d.getTime()) ? null : d;
}

function todayWeek(){
  const start = getSemesterStart();
  if(!start) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.floor((today - start) / 86400000);
  return Math.min(MAX_WEEK, Math.max(1, Math.floor(days / 7) + 1));
}

const semMask = document.getElementById("semMask");

document.getElementById("btnSemester").addEventListener("click", () => {
  const s = getSemesterStart();
  if(s){
    const iso = s.getFullYear() + "-" +
      String(s.getMonth() + 1).padStart(2, "0") + "-" +
      String(s.getDate()).padStart(2, "0");
    document.getElementById("fSemester").value = iso;
  }else{
    document.getElementById("fSemester").value = "";
  }
  semMask.classList.add("on");
});

document.getElementById("btnSemSave").addEventListener("click", async () => {
  const v = document.getElementById("fSemester").value;
  const term = activeTerm();
  if(term){
    term.startDate = v || "";
    term.updatedAt = new Date().toISOString();
    if(!await saveLessons(lessons)) return;
  }
  if(v) localStorage.setItem(`kebiao.semesterStart.v2.${term?.id || "term-default"}`, v);
  else localStorage.removeItem(`kebiao.semesterStart.v2.${term?.id || "term-default"}`);
  semMask.classList.remove("on");
  applyCurrentWeek();
});

document.getElementById("btnSemClear").addEventListener("click", async () => {
  const term = activeTerm();
  if(term){
    term.startDate = "";
    term.updatedAt = new Date().toISOString();
    if(!await saveLessons(lessons)) return;
  }
  localStorage.removeItem(`kebiao.semesterStart.v2.${term?.id || "term-default"}`);
  localStorage.removeItem(SEM_KEY);
  document.getElementById("fSemester").value = "";
  semMask.classList.remove("on");
  applyCurrentWeek();
});

function applyCurrentWeek(){
  const w = todayWeek();
  if(w !== null){
    currentWeek = w;
    sel.value = w;
  }
  render();
}

/* ================= 周次切换 ================= */
const sel = document.getElementById("weekSelect");
for(let i = 1; i <= MAX_WEEK; i++){
  const o = document.createElement("option");
  o.value = i; o.textContent = `第 ${i} 周`;
  sel.appendChild(o);
}
sel.value = 1;

function syncWeekNav(){
  const prev = document.getElementById("weekPrev");
  const next = document.getElementById("weekNext");
  if(!prev || !next) return;
  prev.disabled = currentWeek <= 1;
  next.disabled = currentWeek >= MAX_WEEK;
  prev.title = currentWeek <= 1 ? "已经是第 1 周了" : `查看第 ${currentWeek - 1} 周`;
  next.title = currentWeek >= MAX_WEEK ? `已经是第 ${MAX_WEEK} 周了` : `查看第 ${currentWeek + 1} 周`;
}

function setWeek(w){
  const v = Math.min(MAX_WEEK, Math.max(1, w));
  currentWeek = v;
  sel.value = v;
  render();
}

document.getElementById("weekPrev").addEventListener("click", () => setWeek(currentWeek - 1));
document.getElementById("weekNext").addEventListener("click", () => setWeek(currentWeek + 1));
sel.addEventListener("change", () => { currentWeek = +sel.value; render(); });

/* ================= 关闭弹窗 ================= */
function dismissMask(mask){
  if(mask.id === "termNameMask") finishTermNameDialog();
  if(mask === importMask) importSession++;
  mask.classList.remove("on");
}
document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".mask.on").forEach(dismissMask);
}));
document.querySelectorAll(".mask").forEach(m => m.addEventListener("click", e => {
  if(e.target === m) dismissMask(m);
}));
document.addEventListener("keydown", e => {
  if(e.key === "Escape") document.querySelectorAll(".mask.on").forEach(dismissMask);
  const target = e.target;
  const editable = target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || "");
  const modalOpen = Boolean(document.querySelector(".mask.on"));
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey && !editable && !modalOpen){
    e.preventDefault();
    undoCourseChange();
    return;
  }
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && !editable && !modalOpen){
    e.preventDefault();
    document.getElementById("btnExport")?.click();
    return;
  }
  if(!editable && !modalOpen && e.key === "ArrowLeft"){
    e.preventDefault();
    setWeek(currentWeek - 1);
    return;
  }
  if(!editable && !modalOpen && e.key === "ArrowRight"){
    e.preventDefault();
    setWeek(currentWeek + 1);
    return;
  }
  if(!editable && e.key === "Delete" && editMask.classList.contains("on") && editingId){
    e.preventDefault();
    document.getElementById("btnDelete")?.click();
  }
});

/* ================= 设置：个性化桌面 & 提醒 ================= */
const UI_KEY = "kebiao.ui.v1";
const REM_KEY = "kebiao.reminder.v1";
const ACCENTS = [
  { v: "#c42819", n: "赭红" }, { v: "#1f4e79", n: "墨蓝" },
  { v: "#2f6f4f", n: "松绿" }, { v: "#6b4a8c", n: "紫罗兰" },
  { v: "#c46a19", n: "暖橙" }, { v: "#3a3f4a", n: "石墨" },
];

let uiPrefs = { accent: "#c42819", bg: "", alpha: 70 };
let remPrefs = { enabled: false, ahead: 10 };

const clampNum = (n, a, b) => Math.min(b, Math.max(a, n));

function mixColor(hex, target, ratio){
  const h = String(hex).replace("#", "");
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  const to = c => Math.round(c + (target - c) * ratio);
  return "#" + [to(r), to(g), to(b)].map(x => clampNum(x, 0, 255).toString(16).padStart(2, "0")).join("");
}
const darkenColor = (hex, r) => mixColor(hex, 0, r);
const lightenColor = (hex, r) => mixColor(hex, 255, r);

function loadPrefs(){
  try{
    const ui = JSON.parse(localStorage.getItem(UI_KEY) || "null");
    if(ui && typeof ui === "object") uiPrefs = Object.assign(uiPrefs, ui);
  }catch(e){}
  try{
    const rm = JSON.parse(localStorage.getItem(REM_KEY) || "null");
    if(rm && typeof rm === "object") remPrefs = Object.assign(remPrefs, rm);
  }catch(e){}
}

function savePrefs(){
  try{
    localStorage.setItem(UI_KEY, JSON.stringify(uiPrefs));
    localStorage.setItem(REM_KEY, JSON.stringify(remPrefs));
  }catch(e){
    alert("设置没存下来（背景图可能太大）：" + e.message);
  }
}

/* --- 外观 --- */
function applyLook(){
  const root = document.documentElement.style;
  root.setProperty("--red", uiPrefs.accent);
  root.setProperty("--red-dark", darkenColor(uiPrefs.accent, .18));
  root.setProperty("--red-soft", lightenColor(uiPrefs.accent, .58));
  root.setProperty("--cell-hover", lightenColor(uiPrefs.accent, .93));

  const body = document.body;
  if(uiPrefs.bg){
    const veil = 1 - clampNum(uiPrefs.alpha, 10, 100) / 100;
    body.style.backgroundImage =
      `linear-gradient(rgba(253,251,248,${veil}),rgba(253,251,248,${veil})), url("${uiPrefs.bg}")`;
    body.style.backgroundSize = "cover";
    body.style.backgroundPosition = "center";
    body.style.backgroundRepeat = "no-repeat";
    body.classList.add("has-bg");
  }else{
    body.style.backgroundImage = "";
    body.classList.remove("has-bg");
  }

  const thumb = document.getElementById("bgThumb");
  if(thumb){
    thumb.style.backgroundImage = uiPrefs.bg ? `url("${uiPrefs.bg}")` : "";
    thumb.textContent = uiPrefs.bg ? "" : "未设置";
  }
  const alpha = document.getElementById("bgAlpha");
  if(alpha){
    alpha.value = uiPrefs.alpha;
    document.getElementById("bgAlphaVal").textContent = uiPrefs.alpha + "%";
  }
  document.querySelectorAll(".sw").forEach(el => {
    el.classList.toggle("on", el.dataset.color === uiPrefs.accent);
  });
}

function buildSwatches(){
  const box = document.getElementById("swatches");
  if(!box) return;
  box.innerHTML = "";
  ACCENTS.forEach(a => {
    const b = document.createElement("button");
    b.className = "sw";
    b.dataset.color = a.v;
    b.title = a.n;
    b.style.background = a.v;
    b.addEventListener("click", () => {
      uiPrefs.accent = a.v;
      savePrefs();
      applyLook();
    });
    box.appendChild(b);
  });
}

/* --- 背景图：压到 1400px 内再存，避免撑爆 localStorage --- */
function compressImage(file, cb){
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const max = 1400;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const cv = document.createElement("canvas");
      cv.width = w; cv.height = h;
      cv.getContext("2d").drawImage(img, 0, 0, w, h);
      cb(cv.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => cb("");
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

/* --- 提醒 --- */
let remTimer = null;
const remSent = new Set();

function periodStart(idx){
  const t = PERIOD_TIMES[idx];
  if(!t) return null;
  const hm = t.split("-")[0].split(":");
  return { h: +hm[0], m: +hm[1], text: t.split("-")[0] };
}

function nextReminder(){
  const now = new Date();
  const week = todayWeek();
  const sorted = lessons.slice().sort((a, b) => a.start - b.start);
  for(let d = 0; d < 8; d++){
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
    const day = base.getDay();
    const wk = week === null ? null : week + d;
    for(const l of sorted){
      if(l.day !== day) continue;
      if(wk === null ? !KebiaoImportCore.lessonWeeks(l) : !weekMatches(l, wk)) continue;
      const ps = periodStart(l.start);
      if(!ps) continue;
      const at = new Date(base.getFullYear(), base.getMonth(), base.getDate(), ps.h, ps.m);
      if(at <= now && d === 0) continue;
      return { at, lesson: l, period: l.start };
    }
  }
  return null;
}

function refreshNextLabel(){
  const el = document.getElementById("remNext");
  if(!el) return;
  if(!remPrefs.enabled){ el.textContent = "未开启"; return; }
  const n = nextReminder();
  if(!n){ el.textContent = "近期没有课程"; return; }
  const d = n.at;
  const dayName = DAY_NAME[d.getDay()];
  el.textContent = `${dayName} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} · ${n.lesson.name}`;
}

function sendNotify(title, body){
  try{
    if(!("Notification" in window)) return;
    if(Notification.permission === "granted"){
      new Notification(title, { body });
    }else if(Notification.permission !== "denied"){
      Notification.requestPermission().then(p => {
        if(p === "granted") new Notification(title, { body });
      });
    }
  }catch(e){}
}

function checkReminders(){
  refreshNextLabel();
  if(!remPrefs.enabled) return;
  const week = todayWeek();
  if(week === null) return;
  const now = new Date();
  const ymd = now.getFullYear() + "-" + (now.getMonth() + 1) + "-" + now.getDate();
  lessons.forEach(l => {
    if(l.day !== now.getDay()) return;
    if(!weekMatches(l, week)) return;
    for(let p = l.start; p <= l.end; p++){
      const ps = periodStart(p);
      if(!ps) continue;
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), ps.h, ps.m);
      const diff = (start - now) / 60000;
      if(diff > 0 && diff <= remPrefs.ahead){
        const key = ymd + "|" + l.id + "|" + p;
        if(remSent.has(key)) continue;
        remSent.add(key);
        sendNotify("即将上课 · " + ps.text,
          l.name + (l.place ? " · " + l.place : "") + "（第 " + (p + 1) + " 节）");
      }
    }
  });
}

function startReminders(){
  if(remTimer) clearInterval(remTimer);
  remTimer = setInterval(checkReminders, 30000);
  checkReminders();
}

async function refreshBackupList(){
  const list = document.getElementById("backupList");
  const status = document.getElementById("backupStatus");
  list.replaceChildren();
  if(!window.kebiaoAPI?.listBackups){
    status.textContent = "本机备份列表仅在桌面版提供。";
    return;
  }
  status.textContent = "正在读取备份…";
  const result = await window.kebiaoAPI.listBackups();
  if(!result?.ok){ status.textContent = result?.error || "读取备份失败。"; return; }
  status.textContent = result.backups.length ? `共 ${result.backups.length} 份备份` : "还没有本机备份。保存或导入课表后会自动建立备份。";
  result.backups.forEach(backup => {
    const row = document.createElement("div");
    row.className = "backup-item";
    const label = document.createElement("span");
    const summary = backup.summary;
    const summaryText = backup.valid && summary ? ` · ${summary.termCount} 个学期 · ${summary.lessonCount} 条课程${summary.activeTermName ? ` · 当前：${summary.activeTermName}` : ""}` : "";
    label.textContent = `${new Date(backup.modifiedAt).toLocaleString()} · ${(backup.size / 1024).toFixed(1)} KB${summaryText}${backup.valid ? "" : " · 文件损坏"}`;
    const restore = document.createElement("button");
    restore.className = "plain";
    restore.textContent = "恢复";
    restore.disabled = !backup.valid;
    restore.title = backup.valid ? "先备份当前课表，再恢复此版本" : "此备份无法读取";
    restore.addEventListener("click", async () => {
      if(!confirm(`恢复 ${new Date(backup.modifiedAt).toLocaleString()} 的课表？当前课表会先另存为备份。`)) return;
      const restored = await window.kebiaoAPI.restoreBackup(backup.name);
      if(!restored?.ok){ status.textContent = restored?.error || "恢复失败。"; return; }
      await loadLessons();
      courseHistory.clear();
      syncStorageControls();
      render();
      await refreshBackupList();
      status.textContent = "课表已恢复。恢复前的数据也已备份。";
    });
    const remove = document.createElement("button");
    remove.className = "danger";
    remove.type = "button";
    remove.textContent = "删除";
    remove.title = "删除这份本机备份，不能从软件内撤销";
    remove.addEventListener("click", async () => {
      const when = new Date(backup.modifiedAt).toLocaleString();
      const validWarning = backup.valid ? "此备份可用于恢复。" : "此备份当前无法读取。";
      if(!confirm(`删除 ${when} 的本机备份？\n${validWarning}\n删除后无法从软件内撤销。`)) return;
      remove.disabled = true;
      const deleted = await window.kebiaoAPI.deleteBackup(backup.name);
      if(!deleted?.ok){
        remove.disabled = false;
        status.textContent = deleted?.error || "删除备份失败。";
        return;
      }
      await refreshBackupList();
      document.getElementById("backupStatus").textContent = "备份已删除。当前课表未改变。";
    });
    row.append(label, restore, remove);
    list.appendChild(row);
  });
}

function bindSettings(){
  const mask = document.getElementById("setMask");

  document.querySelectorAll(".set-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".set-tab").forEach(t => t.classList.remove("on"));
      tab.classList.add("on");
      document.querySelectorAll(".set-pane").forEach(pane => {
        pane.style.display = pane.id === `pane-${tab.dataset.tab}` ? "block" : "none";
      });
      if(tab.dataset.tab === "backup") refreshBackupList();
      refreshNextLabel();
    });
  });

  document.getElementById("btnSettings").addEventListener("click", () => {
    openSettings();
    const perm = document.getElementById("btnNotifyPerm");
    if(perm && "Notification" in window && Notification.permission === "default") perm.style.display = "";
  });


  renderSyncFolder();
  renderSyncFileInfo();
  document.getElementById("btnSyncChoose").addEventListener("click", async () => { const result = await window.kebiaoAPI?.chooseSyncFolder?.(); if(result?.ok){ const changed = syncFolder() !== result.path; localStorage.setItem(SYNC_FOLDER_KEY, result.path); if(changed) resetSyncCheck(); renderSyncFolder(); setSyncStatus("已选择同步文件夹。"); } else if(!result?.canceled) setSyncStatus(result?.error || "没有选择同步文件夹。"); });
  document.getElementById("btnSyncClear").addEventListener("click", () => { localStorage.removeItem(SYNC_FOLDER_KEY); resetSyncCheck(); renderSyncFolder(); setSyncStatus("已清除本机同步文件夹设置。"); });
  document.getElementById("btnSyncExport").addEventListener("click", () => writeCurrentSyncPackage(true));
  document.getElementById("btnSyncBackups").addEventListener("click", () => openSettings("backup"));
  async function checkSyncFile(showPreview = false){
    const folder = syncFolder();
    if(!folder){ setSyncStatus("请先选择同步文件夹。"); return; }
    const checkId = ++syncCheckId;
    let result;
    try{ result = await window.kebiaoAPI?.syncRead?.(folder); }
    catch(_){ result = null; }
    if(checkId !== syncCheckId) return;
    storeSyncCheck(result);
    if(!result?.ok || !result.metadata){ setSyncStatus(result?.error || "无法读取同步文件。当前课表未改变。"); return; }
    setSyncStatus("");
    if(showPreview){ try{ showSyncImportPreview(JSON.parse(result.json), "同步文件夹"); }catch(error){ setSyncStatus("同步文件解析失败：" + error.message); } }
  }
  document.getElementById("btnSyncCheck").addEventListener("click", () => checkSyncFile(false));
  document.getElementById("btnSyncRead").addEventListener("click", () => checkSyncFile(true));
  document.getElementById("btnBackupRefresh").addEventListener("click", refreshBackupList);
  document.getElementById("btnBackupNow").addEventListener("click", async () => {
    const result = await window.kebiaoAPI?.backupData?.();
    document.getElementById("backupStatus").textContent = result?.ok
      ? syncBackupDescription(result)
      : result?.error || "创建备份失败。";
    await refreshBackupList();
  });

  const alpha = document.getElementById("bgAlpha");
  alpha.addEventListener("input", () => {
    uiPrefs.alpha = +alpha.value;
    document.getElementById("bgAlphaVal").textContent = uiPrefs.alpha + "%";
    applyLook();
  });
  alpha.addEventListener("change", savePrefs);

  document.getElementById("btnPickBg").addEventListener("click", () => {
    document.getElementById("bgInput").click();
  });
  document.getElementById("bgInput").addEventListener("change", ev => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if(!f) return;
    compressImage(f, data => {
      if(!data){ alert("这张图片读不出来"); return; }
      uiPrefs.bg = data;
      savePrefs();
      applyLook();
    });
  });
  document.getElementById("btnClearBg").addEventListener("click", () => {
    uiPrefs.bg = "";
    savePrefs();
    applyLook();
  });

  document.getElementById("remEnabled").addEventListener("change", ev => {
    remPrefs.enabled = ev.target.checked;
    savePrefs();
    if(remPrefs.enabled){
      if("Notification" in window && Notification.permission === "default") Notification.requestPermission();
      startReminders();
    }else if(remTimer){
      clearInterval(remTimer);
      remTimer = null;
    }
    refreshNextLabel();
  });

  const ahead = document.getElementById("remAhead");
  ahead.value = String(remPrefs.ahead);
  ahead.addEventListener("change", () => {
    remPrefs.ahead = +ahead.value;
    savePrefs();
    refreshNextLabel();
  });
  document.getElementById("remEnabled").checked = remPrefs.enabled;

  document.getElementById("btnTestNotify").addEventListener("click", () => {
    sendNotify("我的课表 · 测试提醒", "通知正常，上课前会像这样提醒你。");
  });
  document.getElementById("btnNotifyPerm").addEventListener("click", () => {
    if("Notification" in window) Notification.requestPermission().then(() => {
      document.getElementById("btnNotifyPerm").style.display = "none";
    });
  });

  document.getElementById("btnSetReset").addEventListener("click", () => {
    if(!confirm("恢复默认：主题色回到赭红、清除背景图、关闭提醒。确定吗？")) return;
    uiPrefs = { accent: "#c42819", bg: "", alpha: 70 };
    remPrefs = { enabled: false, ahead: 10 };
    savePrefs();
    applyLook();
    document.getElementById("remEnabled").checked = false;
    document.getElementById("remAhead").value = "10";
    if(remTimer){ clearInterval(remTimer); remTimer = null; }
    refreshNextLabel();
  });
}

document.getElementById("btnSyncImportConfirm")?.addEventListener("click", confirmSyncImport);

function initSettings(){
  loadPrefs();
  buildSwatches();
  bindSettings();
  applyLook();
  if(remPrefs.enabled) startReminders();
  refreshNextLabel();
}

window.kebiaoAssistantBridge = {
  snapshot(){
    const term = activeTerm();
    return {
      lessons: cloneValue(lessons),
      startDate: currentTermStart(),
      termName: term?.name || "当前学期",
      currentWeek,
    };
  },
  reminderEnabled(){ return Boolean(remPrefs.enabled); },
  reminderAhead(){ return Number(remPrefs.ahead) || 10; },
  notify: sendNotify,
  toast: showToast,
};

/* ================= 启动 ================= */
(async function boot(){
  await loadLessons();
  storageReady = true;
  const autoWeek = todayWeek();
  if(autoWeek !== null){
    currentWeek = autoWeek;
    sel.value = autoWeek;
  }
  render();
  initSettings();
  syncStorageControls();
  if(storageBlocked){
    openSettings("backup");
  }
})();
