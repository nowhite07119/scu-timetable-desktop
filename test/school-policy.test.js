"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isSchoolUrl, navigationUrl, TEACHING_LOGIN, TEACHING_TIMETABLE } = require("../app/school-policy");

test("school webview only permits credential-free HTTPS SCU hosts", () => {
  for (const url of ["https://zhjw.scu.edu.cn/login", "https://sso.scu.edu.cn/auth"]) assert.equal(isSchoolUrl(url), true);
  for (const url of ["http://zhjw.scu.edu.cn/login", "https://scu.edu.cn.evil.test/", "https://outside.test/",
    "https://user:pass@zhjw.scu.edu.cn/", "https://zhjw.scu.edu.cn:8443/"]) assert.equal(isSchoolUrl(url), false);
});

test("HTTP exception permits only the exact teaching host after consent", () => {
  assert.equal(TEACHING_LOGIN, "http://zhjw.scu.edu.cn/login");
  assert.equal(TEACHING_TIMETABLE, "http://zhjw.scu.edu.cn/student/courseSelect/thisSemesterCurriculum/index");
  for (const url of [TEACHING_LOGIN, TEACHING_TIMETABLE]) {
    assert.equal(isSchoolUrl(url), false);
    assert.equal(isSchoolUrl(url, true), true);
  }
  for (const url of ["http://scu.edu.cn/", "http://sso.scu.edu.cn/", "http://zhjw.scu.edu.cn.evil.test/",
    "http://zhjw.scu.edu.cn:8080/", "http://user:pass@zhjw.scu.edu.cn/", "file:///C:/Windows/", "about:blank"]) {
    assert.equal(isSchoolUrl(url, true), false, url);
  }
});

test("navigation guard extracts URLs from supported Electron callback shapes", () => {
  assert.equal(navigationUrl({}, "https://zhjw.scu.edu.cn/"), "https://zhjw.scu.edu.cn/");
  assert.equal(navigationUrl({ url: "https://sso.scu.edu.cn/" }), "https://sso.scu.edu.cn/");
  assert.equal(navigationUrl({ details: { url: "https://scu.edu.cn/" } }), "https://scu.edu.cn/");
  assert.equal(navigationUrl({}, undefined), "");
});
