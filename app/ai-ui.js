(function () {
  "use strict";
  const API = window.kebiaoAPI || {};
  let config = null;
  const $ = id => document.getElementById(id);
  const setStatus = text => { if ($("aiStatus")) $("aiStatus").textContent = text || ""; };
  const checked = id => Boolean($(id)?.checked);

  function applyConfig(value) {
    config = value?.config || { enabled: false, endpoint: "", model: "", fields: {} };
    $("aiEnabled").checked = config.enabled === true;
    $("aiEndpoint").value = config.endpoint || "";
    $("aiModel").value = config.model || "";
    $("aiApiKey").value = "";
    $("aiFieldDate").checked = config.fields?.date !== false;
    $("aiFieldCourses").checked = config.fields?.courses === true;
    $("aiFieldPlaces").checked = config.fields?.places === true;
    $("aiFieldTodos").checked = config.fields?.todos === true;
    setStatus(config.hasApiKey ? "已保存 API Key（不会在界面回显）。" : "未保存 API Key。使用本机服务时可以留空。");
  }

  async function loadConfig() {
    const result = await API.aiConfigLoad?.();
    if (result?.ok) applyConfig(result);
    else setStatus(result?.error || "AI 设置读取失败。");
  }

  async function saveConfig() {
    const input = {
      enabled: checked("aiEnabled"), endpoint: $("aiEndpoint").value, model: $("aiModel").value,
      fields: { date: checked("aiFieldDate"), courses: checked("aiFieldCourses"), places: checked("aiFieldPlaces"), todos: checked("aiFieldTodos") },
    };
    const key = $("aiApiKey").value.trim();
    if (key) input.apiKey = key;
    $("btnAiSave").disabled = true;
    const result = await API.aiConfigSave?.(input);
    $("btnAiSave").disabled = false;
    if (result?.ok) { applyConfig(result); setStatus("AI 设置已保存。未启用时不会联网。"); }
    else setStatus(result?.error || "AI 设置保存失败。");
  }

  async function clearKey() {
    if (!confirm("删除本机保存的 API Key？AI 设置和课表不会改变。")) return;
    const result = await API.aiConfigClearKey?.();
    if (result?.ok) { applyConfig(result); setStatus("API Key 已删除。"); }
    else setStatus(result?.error || "删除 API Key 失败。");
  }

  function contextInput(question) {
    const snapshot = window.kebiaoAssistantBridge?.snapshot?.() || {};
    return {
      question, date: new Date().toISOString().slice(0, 10), week: snapshot.currentWeek,
      courses: Array.isArray(snapshot.lessons) ? snapshot.lessons : [],
      fields: { date: checked("aiFieldDate"), courses: checked("aiFieldCourses"), places: checked("aiFieldPlaces"), todos: checked("aiFieldTodos") },
      todos: [],
    };
  }

  async function askAi() {
    const question = $("assistantQuery").value.trim();
    if (!question) { $("assistantResult").textContent = "请先输入问题。"; return; }
    const preview = await API.aiPreview?.(contextInput(question));
    if (!preview?.ok) { $("assistantResult").textContent = preview?.error || "AI 预览失败。"; return; }
    const fields = Object.keys(preview.data || {}).filter(key => key !== "question").join("、") || "仅问题文本";
    const target = new URL(preview.destination);
    const ok = confirm(`发送前确认\n接口：${target.origin}${target.pathname}\n模型：${preview.model}\n发送内容：${fields}\n不会发送 API Key。\n\n确认发送？`);
    if (!ok) return;
    $("btnAssistantAi").disabled = true;
    $("assistantResult").textContent = "正在等待 AI 返回……";
    const result = await API.aiChat?.({ token: preview.token });
    $("btnAssistantAi").disabled = false;
    $("assistantResult").textContent = result?.ok ? result.text : (result?.error || "AI 请求失败。");
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("btnAiSave")?.addEventListener("click", saveConfig);
    $("btnAiClearKey")?.addEventListener("click", clearKey);
    $("btnAssistantAi")?.addEventListener("click", askAi);
    $("btnSettings")?.addEventListener("click", loadConfig);
    document.querySelector('.set-tab[data-tab="ai"]')?.addEventListener("click", loadConfig);
    loadConfig();
  });
})();
