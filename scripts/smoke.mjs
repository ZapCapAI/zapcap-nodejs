// End-to-end check of the built SDK against the real API. It spends a little API credit
// (about US$0.50) on the account of ZAPCAP_API_KEY, and every file it creates expires after 1 day.
//
//   ZAPCAP_API_KEY=... SMOKE_URL=https://.../short.mp4 SMOKE_FILE=./long.mp4 npm run smoke
//
// SMOKE_URL: a public video of 10-30 s. SMOKE_FILE: a local video of 1-3 minutes, for the clip task.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";

const require = createRequire(import.meta.url);
const { ZapCap, SDK_VERSION } = require("../dist");

const { ZAPCAP_API_KEY, SMOKE_URL, SMOKE_FILE, ZAPCAP_BASE_PATH } = process.env;
if (!ZAPCAP_API_KEY || !SMOKE_URL || !SMOKE_FILE) {
  console.error("Set ZAPCAP_API_KEY, SMOKE_URL and SMOKE_FILE");
  process.exit(2);
}

const zapcap = new ZapCap({ apiKey: ZAPCAP_API_KEY, basePath: ZAPCAP_BASE_PATH });
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` - ${detail}` : ""}`);
};
const t0 = Date.now();
const elapsed = () => `${Math.round((Date.now() - t0) / 1000)}s`;

console.log(`zapcap-nodejs ${SDK_VERSION}`);

try {

const { data: billing } = await zapcap.getBalance();
check("getBalance", typeof billing.balance === "string" && !Number.isNaN(parseFloat(billing.balance)));

const { data: templates } = await zapcap.getTemplates();
check("getTemplates", Array.isArray(templates) && templates.length > 0, `${templates.length} templates`);
const templateId = templates[0].id;

const { data: videoPage } = await zapcap.api.videos.listVideos(1, 5);
check(
  "listVideos (page 1, limit 5)",
  Array.isArray(videoPage.data) && videoPage.data.length <= 5 && videoPage.page === 1 && typeof videoPage.totalCount === "number",
  `${videoPage.totalCount} videos`
);
const { data: fontPage } = await zapcap.api.fonts.listFonts(1, 5);
check("listFonts (page 1, limit 5)", Array.isArray(fontPage.data) && typeof fontPage.totalCount === "number");

// 1.0.x path: upload by URL, legacy createVideoTask signature, pollForRender stream.
const { data: urlVideo } = await zapcap.uploadVideoByUrl(SMOKE_URL, "1d");
check("uploadVideoByUrl", typeof urlVideo.id === "string");
const { data: taskA } = await zapcap.createVideoTask(urlVideo.id, templateId, true, "en");
check("createVideoTask (1.0.x signature)", typeof taskA.taskId === "string");
let bytes = 0;
const stream = await zapcap.helpers.pollForRender(urlVideo.id, taskA.taskId, { retryFrequencyMs: 5000, timeoutMs: 600000 }, false);
await pipeline(stream, new Writable({ write(chunk, _e, cb) { bytes += chunk.length; cb(); } }));
check("pollForRender stream", bytes > 100000, `${bytes} bytes at ${elapsed()}`);

const { data: words } = await zapcap.getTranscript(urlVideo.id, taskA.taskId);
check("getTranscript", Array.isArray(words) && words.length > 0, `${words.length} words`);

// New in 1.1.0: one more language from the same transcript.
const { data: translations } = await zapcap.createTranslationTasks(
  urlVideo.id,
  { templateId, translateTo: ["es"], transcriptTaskId: taskA.taskId, autoApprove: true, tag: "sdk-smoke" },
  "1d"
);
check("createTranslationTasks", translations.tasks.length === 1, JSON.stringify(translations.notCreated));
const esTask = await zapcap.helpers.waitForTask(urlVideo.id, translations.tasks[0].taskId, { retryFrequencyMs: 5000, timeoutMs: 600000 });
check("waitForTask (es)", !!esTask.downloadUrl && esTask.tag === "sdk-smoke", `${elapsed()}`);

const { data: dry } = await zapcap.editTask(urlVideo.id, taskA.taskId, { dryRun: true, changes: {} });
check("editTask dryRun", !!dry.current && !("taskId" in dry && dry.taskId), Object.keys(dry).join(","));

// Buffer upload, createTask with options, clip task with rendered shorts.
const { data: fileVideo } = await zapcap.uploadVideo(readFileSync(SMOKE_FILE), "1d");
check("uploadVideo (Buffer)", typeof fileVideo.id === "string");

// Multipart upload in one part: completeUpload returns the new video's id.
const fileBytes = readFileSync(SMOKE_FILE);
const { data: session } = await zapcap.api.videos.createUpload(
  { filename: "sdk-smoke.mp4", uploadParts: [{ contentLength: fileBytes.length }] },
  "1d"
);
const put = await fetch(session.urls[0], { method: "PUT", body: fileBytes });
const etag = (put.headers.get("etag") ?? "").replaceAll('"', "");
const { data: completed } = await zapcap.api.videos.completeUpload({
  uploadId: session.uploadId,
  videoId: session.videoId,
  parts: [{ etag, partNumber: 1 }],
});
check("createUpload + completeUpload", put.ok && completed.videoId === session.videoId, completed.videoId);
const { data: taskB } = await zapcap.createTask(fileVideo.id, { templateId, autoApprove: true, language: "en", tag: "sdk-smoke" }, "1d");
check("createTask (options)", typeof taskB.taskId === "string");
const longTask = await zapcap.helpers.waitForTask(fileVideo.id, taskB.taskId, { retryFrequencyMs: 5000, timeoutMs: 900000 });
check("waitForTask (long)", !!longTask.downloadUrl, `${elapsed()}`);

const { data: clipTask } = await zapcap.createClipTask(
  fileVideo.id,
  { clipExtractMode: "clips_metadata", maxClips: 1, durationRange: "lt_30s", transcriptTaskId: taskB.taskId, render: { templateId } },
  "1d"
);
check("createClipTask", typeof clipTask.taskId === "string");
const clips = await zapcap.helpers.waitForClips(fileVideo.id, clipTask.taskId, { retryFrequencyMs: 10000, timeoutMs: 1200000 });
const first = clips.clips?.[0];
check(
  "waitForClips (with render)",
  clips.status === "completed" && (clips.clips?.length ?? 0) >= 1,
  first ? `"${first.title}" ${first.segments?.[0]?.startSeconds}-${first.segments?.[0]?.endSeconds}s, render ${first.render?.status}${first.render?.downloadUrl ? " with downloadUrl" : ""} at ${elapsed()}` : "no clips"
);
check("clip render finished", !first?.render || first.render.status === "completed" || first.render.status === "failed" || !!first.render.error);

const from = new Date(Date.now() - 3600_000).toISOString();
const to = new Date(Date.now() + 60_000).toISOString();
const { data: usage } = await zapcap.getUsage(from, to, "tag");
const row = usage.data.find((r) => r.tag === "sdk-smoke");
check("getUsage by tag", !!row && row.taskCount >= 2, row ? `${row.taskCount} tasks, US$${row.amount}` : "no sdk-smoke row");

} catch (e) {
  // Print the API's answer, not the whole axios error.
  console.error(`ERROR ${e.config?.method?.toUpperCase() ?? ""} ${e.config?.url ?? ""} -> ${e.response?.status ?? ""} ${JSON.stringify(e.response?.data ?? e.message)}`);
  results.push({ name: "uncaught error", ok: false });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed in ${elapsed()}`);
process.exit(failed.length ? 1 : 0);
