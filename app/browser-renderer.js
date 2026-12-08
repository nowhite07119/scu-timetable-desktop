"use strict";
const view = document.getElementById("school");
const status = document.getElementById("status");
const address = document.getElementById("address");
const back = document.getElementById("back");
const forward = document.getElementById("forward");
const reload = document.getElementById("reload");
const read = document.getElementById("read");
const navButtons = ["go", "httpLogin", "timetable"].map(id => document.getElementById(id));
let navigating = false;
let blocked = false;
const say = (text, bad = false) => { status.textContent = text; status.classList.toggle("bad", bad); };
async function navigate(action) {
  if (navigating) return;
  navigating = true;
  blocked = false;
  for (const button of navButtons) button.disabled = true;
  try {
    const result = await window.schoolAPI.navigate(action, action === "address" ? address.value.trim() : undefined);
    if (result.cancelled) say("已取消 HTTP 访问。可改用已导出的 PDF。");
    else if (!result.ok && !blocked) say(result.error, true);
  } catch (_) { say("教务页打开失败，请重试。", true); }
  finally {
    navigating = false;
    for (const button of navButtons) button.disabled = false;
  }
}
function refreshToolbar(url, report) {
  const loaded = /^https?:\/\//.test(url);
  if (!loaded) return;
  address.value = url;
  reload.disabled = false;
  read.disabled = !/^https?:\/\/zhjw\.scu\.edu\.cn\/student\/courseSelect\/thisSemesterCurriculum\/index(?:[?#]|$)/.test(url);
  if (report) say(url.startsWith("http:") ? "当前连接使用未加密的 HTTP。" : "川大教务网页已加载。", url.startsWith("http:"));
}
view.addEventListener("did-navigate", event => refreshToolbar(event.url, true));
view.addEventListener("did-navigate-in-page", event => { if (event.isMainFrame) refreshToolbar(event.url, true); });
view.addEventListener("did-fail-load", event => {
  if (event.isMainFrame && event.errorCode !== -3 && !blocked) say("教务网页加载失败。请检查网络，或改用已导出的 PDF。", true);
});
view.addEventListener("dom-ready", () => {
  refreshToolbar(view.getURL(), false);
  back.disabled = !view.canGoBack();
  forward.disabled = !view.canGoForward();
});
back.addEventListener("click", () => { if (view.canGoBack()) view.goBack(); });
forward.addEventListener("click", () => { if (view.canGoForward()) view.goForward(); });
reload.addEventListener("click", () => { blocked = false; view.reload(); });
navButtons[0].addEventListener("click", () => navigate("address"));
navButtons[1].addEventListener("click", () => navigate("login"));
navButtons[2].addEventListener("click", () => navigate("timetable"));
address.addEventListener("keydown", event => { if (event.key === "Enter") navigate("address"); });
read.addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  say("正在读取当前页上可见的课表…");
  try {
    const result = await window.schoolAPI.read();
    say(result.ok ? `已读取 ${result.count} 条安排，返回主窗口核对。` : result.error, !result.ok);
  } catch (_) { say("读取失败。请刷新教务课表后重试。", true); }
  finally { if (address.value) refreshToolbar(view.getURL(), false); }
});
window.schoolAPI.onBlocked(() => {
  blocked = true;
  say("已拦截跳转：只允许川大 HTTPS 网页，以及经确认的 zhjw.scu.edu.cn HTTP 网页。", true);
});
