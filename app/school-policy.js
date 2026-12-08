"use strict";

const TEACHING_ORIGIN = "http://zhjw.scu.edu.cn";
const TEACHING_LOGIN = `${TEACHING_ORIGIN}/login`;
const TEACHING_TIMETABLE = `${TEACHING_ORIGIN}/student/courseSelect/thisSemesterCurriculum/index`;

function isSchoolUrl(raw, allowTeachingHttp = false) {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port) return false;
    if (url.protocol === "https:") return url.hostname === "scu.edu.cn" || url.hostname.endsWith(".scu.edu.cn");
    return allowTeachingHttp && url.protocol === "http:" && url.hostname === "zhjw.scu.edu.cn";
  } catch (_) { return false; }
}

function navigationUrl(event, url) {
  if (typeof url === "string") return url;
  if (typeof event?.url === "string") return event.url;
  if (typeof event?.details?.url === "string") return event.details.url;
  return "";
}

module.exports = { isSchoolUrl, navigationUrl, TEACHING_LOGIN, TEACHING_TIMETABLE };
