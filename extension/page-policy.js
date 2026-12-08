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
