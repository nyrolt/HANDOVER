/**
 * Handover — Staging Load & Scale Validation Suite (k6)
 *
 * SAFETY GUARDRAILS:
 * - Staging / local infrastructure ONLY. Never target production.
 * - Requires ALLOW_STAGING_LOAD_TEST=true and rejects non-staging URLs.
 * - Uses synthetic staging test accounts & small synthetic fixtures only.
 *
 * Usage:
 *   ALLOW_STAGING_LOAD_TEST=true \
 *   BASE_URL=http://127.0.0.1:8080 \
 *   ORIGIN=http://localhost:8080 \
 *   TEACHER_EMAIL=staging.teacher@example.edu \
 *   TEACHER_PASSWORD=... \
 *   STUDENT_EMAIL=staging.student@example.edu \
 *   STUDENT_PASSWORD=... \
 *   k6 run infrastructure/load-tests/handover-staging.k6.js
 */
import http from "k6/http";
import { check, group, sleep } from "k6";
import { Trend, Rate, Counter } from "k6/metrics";
import encoding from "k6/encoding";

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
const ORIGIN = __ENV.ORIGIN || BASE_URL;
const ALLOW_LOAD_TEST = __ENV.ALLOW_STAGING_LOAD_TEST === "true";

// Hard safety guard preventing accidental production execution
if (!ALLOW_LOAD_TEST) {
  throw new Error(
    "Refusing to run load test: set ALLOW_STAGING_LOAD_TEST=true explicitly for staging/local environments only.",
  );
}
if (!/localhost|127\.0\.0\.1|staging/i.test(BASE_URL)) {
  throw new Error(
    `Refusing to target non-staging URL "${BASE_URL}". Load tests are restricted to local/staging infrastructure.`,
  );
}

// Separate latency tracking for ordinary API reads vs expensive document/forensics operations
const ordinaryApiDuration = new Trend("ordinary_api_duration", true);
const authDuration = new Trend("auth_flow_duration", true);
const fileTransferDuration = new Trend("file_transfer_duration", true);
const forensicsDuration = new Trend("document_forensics_duration", true);
const apiErrorRate = new Rate("api_error_rate");
const lbUpstreams = new Counter("lb_upstream_hits");

export const options = {
  scenarios: {
    faculty_and_student_mix: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: [
        { duration: __ENV.STAGE_WARMUP || "20s", target: Number(__ENV.VUS_WARMUP || 2) },
        { duration: __ENV.STAGE_RAMP || "40s", target: Number(__ENV.VUS_PEAK || 8) },
        { duration: __ENV.STAGE_STEADY || "60s", target: Number(__ENV.VUS_PEAK || 8) },
        { duration: __ENV.STAGE_COOLDOWN || "15s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    // Ordinary API reads & lightweight JSON responses target p95 < 350ms on co-located staging
    ordinary_api_duration: ["p(95)<350", "p(99)<800"],
    // Inherently expensive document uploads, conversions, and Python Forensics scans
    file_transfer_duration: ["p(95)<1500"],
    document_forensics_duration: ["p(95)<2500"],
    // Strict reliability bar
    api_error_rate: ["rate<0.01"],
    http_req_failed: ["rate<0.01"],
  },
};

const SYNTHETIC_TXT_BASE64 =
  "data:text/plain;base64," +
  encoding.b64encode("Handover synthetic staging coursework sample — not real student data.\n");

function extractCookie(res, name) {
  const cookies = res.cookies && res.cookies[name];
  if (cookies && cookies.length > 0) return cookies[0].value;
  return "";
}

function recordLb(res) {
  const upstream = res.headers["X-LB-Upstream"] || res.headers["x-lb-upstream"];
  if (upstream) {
    lbUpstreams.add(1, { upstream });
  }
}

function authenticate(email, password, role) {
  const csrfRes = http.get(`${BASE_URL}/api/auth/csrf`, {
    headers: { Origin: ORIGIN },
    tags: { scenario: "auth_csrf" },
  });
  authDuration.add(csrfRes.timings.duration);
  recordLb(csrfRes);

  const csrfToken =
    (csrfRes.json && csrfRes.json("data.csrfToken")) || extractCookie(csrfRes, "handover_csrf");

  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email, password, role }),
    {
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        "X-CSRF-Token": csrfToken,
      },
      tags: { scenario: "auth_login" },
    },
  );
  authDuration.add(loginRes.timings.duration);
  recordLb(loginRes);

  const ok = check(loginRes, { "login returns 200": (r) => r.status === 200 });
  apiErrorRate.add(!ok);
  if (!ok) return null;

  const nextCsrf =
    (loginRes.json && loginRes.json("data.csrfToken")) ||
    extractCookie(loginRes, "handover_csrf") ||
    csrfToken;
  return { csrfToken: nextCsrf };
}

export function setup() {
  const teacherAccountsRaw = __ENV.TEACHER_ACCOUNTS_JSON;
  let teacherAccounts = [];
  if (teacherAccountsRaw) {
    teacherAccounts = JSON.parse(teacherAccountsRaw);
  }
  const teacherEmail = __ENV.TEACHER_EMAIL;
  const teacherPassword = __ENV.TEACHER_PASSWORD;
  if (teacherAccounts.length === 0) {
    if (!teacherEmail || !teacherPassword) {
      throw new Error(
        "Set TEACHER_EMAIL and TEACHER_PASSWORD (or TEACHER_ACCOUNTS_JSON) for staging load tests.",
      );
    }
    teacherAccounts = [{ email: teacherEmail, password: teacherPassword }];
  }
  const studentEmail = __ENV.STUDENT_EMAIL;
  const studentPassword = __ENV.STUDENT_PASSWORD;
  return { teacherAccounts, studentEmail, studentPassword };
}

export default function (data) {
  const account = data.teacherAccounts[(__VU - 1) % data.teacherAccounts.length];
  const auth = authenticate(account.email, account.password, "teacher");
  if (!auth) {
    sleep(1);
    return;
  }

  const headers = {
    Origin: ORIGIN,
    "X-CSRF-Token": auth.csrfToken,
    "Content-Type": "application/json",
  };

  let sectionId = "";
  let firstFileId = "";

  // 1. Session restoration & active sessions metadata
  group("session_restoration", () => {
    const meRes = http.get(`${BASE_URL}/api/auth/me`, { headers, tags: { op: "auth_me" } });
    ordinaryApiDuration.add(meRes.timings.duration);
    recordLb(meRes);
    apiErrorRate.add(meRes.status !== 200);
    check(meRes, { "GET /api/auth/me 200": (r) => r.status === 200 });

    const sessRes = http.get(`${BASE_URL}/api/auth/sessions`, {
      headers,
      tags: { op: "auth_sessions" },
    });
    ordinaryApiDuration.add(sessRes.timings.duration);
    recordLb(sessRes);
    apiErrorRate.add(sessRes.status !== 200);
    check(sessRes, { "GET /api/auth/sessions 200": (r) => r.status === 200 });
  });
  sleep(0.5);

  // 2. Dashboard loading & sections
  group("dashboard_and_sections", () => {
    const dashRes = http.get(`${BASE_URL}/api/teacher/dashboard`, {
      headers,
      tags: { op: "teacher_dashboard" },
    });
    ordinaryApiDuration.add(dashRes.timings.duration);
    recordLb(dashRes);
    apiErrorRate.add(dashRes.status !== 200);

    const secRes = http.get(`${BASE_URL}/api/teacher/sections?limit=25&offset=0`, {
      headers,
      tags: { op: "teacher_sections" },
    });
    ordinaryApiDuration.add(secRes.timings.duration);
    recordLb(secRes);
    apiErrorRate.add(secRes.status !== 200);

    const sections = secRes.status === 200 ? secRes.json("data") : [];
    if (Array.isArray(sections) && sections.length > 0) {
      sectionId = sections[0].id;
    }
  });
  sleep(0.6);

  // 3. Marks & spreadsheet retrieval
  if (sectionId) {
    group("marks_and_spreadsheet", () => {
      const sheetRes = http.get(
        `${BASE_URL}/api/teacher/sections/${encodeURIComponent(sectionId)}/students?limit=50`,
        { headers, tags: { op: "section_spreadsheet" } },
      );
      ordinaryApiDuration.add(sheetRes.timings.duration);
      recordLb(sheetRes);
      apiErrorRate.add(sheetRes.status !== 200);

      const marksRes = http.get(
        `${BASE_URL}/api/marks/section/${encodeURIComponent(sectionId)}?limit=50`,
        { headers, tags: { op: "section_marks" } },
      );
      ordinaryApiDuration.add(marksRes.timings.duration);
      recordLb(marksRes);
      apiErrorRate.add(marksRes.status !== 200);
    });
  }
  sleep(0.6);

  // 4. Assignments, submissions listing & notifications
  group("assignments_submissions_notifications", () => {
    const asgRes = http.get(`${BASE_URL}/api/teacher/assignments?limit=25`, {
      headers,
      tags: { op: "teacher_assignments" },
    });
    ordinaryApiDuration.add(asgRes.timings.duration);
    recordLb(asgRes);
    apiErrorRate.add(asgRes.status !== 200);

    const subRes = http.get(`${BASE_URL}/api/submissions?limit=25&offset=0`, {
      headers,
      tags: { op: "submissions_list" },
    });
    ordinaryApiDuration.add(subRes.timings.duration);
    recordLb(subRes);
    apiErrorRate.add(subRes.status !== 200);

    const subs = subRes.status === 200 ? subRes.json("data") : [];
    if (Array.isArray(subs) && subs.length > 0 && subs[0].id) {
      const detailRes = http.get(`${BASE_URL}/api/submissions/${encodeURIComponent(subs[0].id)}`, {
        headers,
        tags: { op: "submission_detail" },
      });
      ordinaryApiDuration.add(detailRes.timings.duration);
      const files = detailRes.status === 200 ? detailRes.json("data.files") : [];
      if (Array.isArray(files) && files.length > 0 && files[0].id) {
        firstFileId = files[0].id;
      }
    }

    const notifRes = http.get(`${BASE_URL}/api/notifications?limit=25`, {
      headers,
      tags: { op: "notifications" },
    });
    ordinaryApiDuration.add(notifRes.timings.duration);
    recordLb(notifRes);
    apiErrorRate.add(notifRes.status !== 200);
  });
  sleep(0.7);

  // 5. File download (if synthetic submission file exists)
  if (firstFileId) {
    group("file_download", () => {
      const dlRes = http.get(
        `${BASE_URL}/api/submissions/files/${encodeURIComponent(firstFileId)}/download`,
        { headers, tags: { op: "file_download" } },
      );
      fileTransferDuration.add(dlRes.timings.duration);
      recordLb(dlRes);
      apiErrorRate.add(dlRes.status !== 200 && dlRes.status !== 302);
    });
  }

  // 6. Document Forensics preflight scan (inherently CPU/Python heavy — tracked separately)
  group("document_forensics", () => {
    const scanRes = http.post(
      `${BASE_URL}/api/submissions/preflight-scan`,
      JSON.stringify({
        filename: "synthetic-staging-sample.txt",
        fileBase64: SYNTHETIC_TXT_BASE64,
      }),
      { headers, tags: { op: "forensics_preflight" } },
    );
    forensicsDuration.add(scanRes.timings.duration);
    recordLb(scanRes);
    const ok = check(scanRes, { "preflight scan 200": (r) => r.status === 200 });
    apiErrorRate.add(!ok);
  });

  // Cleanly revoke synthetic session at end of VU iteration
  http.post(`${BASE_URL}/api/auth/logout`, "{}", { headers, tags: { op: "auth_logout" } });
  sleep(1.0);
}
