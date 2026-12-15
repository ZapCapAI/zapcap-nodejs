# ZapCap SDK for Node.js

Typed Node.js client for the [ZapCap API](https://platform.zapcap.ai/docs/). It adds animated burned-in captions to a video in any ZapCap style, makes copies in other languages from one transcript, edits a finished video without transcribing it again, and finds the best short clips in a long video and renders them as captioned 9:16 shorts.

```bash
npm install zapcap
```

Node.js 18 or later.

## Setup

API access comes with ZapCap's Pro, Agency+ and Scale plans. Copy your API key from [platform.zapcap.ai/dashboard/api-key](https://platform.zapcap.ai/dashboard/api-key) and keep it in an environment variable:

```bash
export ZAPCAP_API_KEY=your_api_key
```

Videos are charged to your API credit: a captioned video costs US$0.10 per minute at the default export settings. Prices for languages, dubbing and clips: [Billing](https://platform.zapcap.ai/docs/billing/).

```typescript
import { ZapCap } from "zapcap";

const zapcap = new ZapCap({ apiKey: process.env.ZAPCAP_API_KEY! });
```

## Caption a video

```typescript
import fs from "fs";
import { pipeline } from "stream/promises";

// From a public link (or zapcap.uploadVideo(fs.createReadStream("video.mp4")) for a local file).
// "7d": ZapCap deletes the files after 7 days. Without it they are kept, and billed, for 12 months.
const { data: video } = await zapcap.uploadVideoByUrl("https://example.com/interview.mp4", "7d");

const { data: templates } = await zapcap.getTemplates();
const { data: task } = await zapcap.createTask(video.id, {
  templateId: templates[0].id,
  autoApprove: true, // render as soon as the transcript is ready
  language: "en",
});

// Wait for the render and save it.
const stream = await zapcap.helpers.pollForRender(video.id, task.taskId, {
  retryFrequencyMs: 5000,
  timeoutMs: 600000,
});
await pipeline(stream, fs.createWriteStream("captioned.mp4"));
```

`createTask` takes every option of [POST /videos/{videoId}/task](https://platform.zapcap.ai/docs/guides/tasks/): `translateTo`, `renderOptions` (style, position, colours), `transcribeSettings` (b-roll), `autoCutSettings` (silence removal), `exportSettings` (aspect ratio, resolution, transparent overlays), `notification` (webhooks), `dictionary` and `tag`.

## Several languages from one transcript

```typescript
const { data } = await zapcap.createTranslationTasks(video.id, {
  templateId: templates[0].id,
  transcriptTaskId: task.taskId, // reuse the transcript above instead of paying for it again
  translateTo: ["es", "fr", "de"],
  autoApprove: true,
});

for (const { language, taskId } of data.tasks) {
  const done = await zapcap.helpers.waitForTask(video.id, taskId);
  console.log(language, done.downloadUrl); // presigned link, valid for one hour
}
```

## Change a finished video

```typescript
// Free: read the settings the video renders with now.
const { data: preview } = await zapcap.editTask(video.id, task.taskId, { dryRun: true, changes: {} });

// Render a new copy from the same transcript.
const { data: edit } = await zapcap.editTask(video.id, task.taskId, {
  message: "Move the captions higher and make the highlight yellow",
});
if ("taskId" in edit) {
  const edited = await zapcap.helpers.waitForTask(video.id, edit.taskId);
  console.log(edited.downloadUrl);
}
```

## Short clips from a long video

```typescript
const { data: clipTask } = await zapcap.createClipTask(video.id, {
  clipExtractMode: "clips_metadata",
  maxClips: 3,
  durationRange: "gte_30s_lt_60s",
  transcriptTaskId: task.taskId,
  render: { templateId: templates[0].id }, // leave out for timestamps only
});

const result = await zapcap.helpers.waitForClips(video.id, clipTask.taskId);
for (const clip of result.clips ?? []) {
  console.log(clip.viralityScore, clip.title, clip.segments[0].startSeconds, clip.render?.downloadUrl);
}
```

Clips are ordered best first. With `render`, each clip comes back as a 9:16 short, reframed on the speaker and captioned. Details: [Viral shorts from long-form content](https://platform.zapcap.ai/docs/guides/clipping-tasks/).

## Account

```typescript
const { data: billing } = await zapcap.getBalance(); // { balance: "12.34" } in US dollars, as a string

// Spend by your own tag (set `tag` when you create tasks), at most 31 days per report.
const { data: usage } = await zapcap.getUsage("2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z", "tag");
```

## Webhooks

Instead of polling, set `notification` on a task and ZapCap calls your endpoint when it is done. Check each call with `verifyWebhook`: it checks the `X-Signature` header against your webhook secret (from the [API key page](https://platform.zapcap.ai/dashboard/api-key)) and returns the notification, typed by `notificationFor`.

```typescript
import express from "express";
import { verifyWebhook, WebhookVerificationError } from "zapcap";

const app = express();

// express.raw keeps the exact bytes ZapCap signed.
app.post("/zapcap", express.raw({ type: "application/json" }), (req, res) => {
  let event;
  try {
    event = verifyWebhook(req.body, req.headers, process.env.ZAPCAP_WEBHOOK_SECRET!);
  } catch (err) {
    if (err instanceof WebhookVerificationError) return res.sendStatus(401);
    throw err;
  }
  res.sendStatus(200); // answer within 10 seconds, then do the work

  if (event.notificationFor === "render" && event.event === "completed") {
    console.log(event.taskId, event.renderUrl); // the link works for 60 minutes
  }
});
```

In a Next.js route handler (or Hono, or a Worker), pass the text body and the Fetch headers: `verifyWebhook(await request.text(), request.headers, secret)`.

- Delivery is retried, up to 5 times, so skip an `eventId` you have already handled.
- While you rotate the secret, pass both secrets: `verifyWebhook(body, headers, [newSecret, oldSecret])`. For 24 hours after a rotation, ZapCap also sends `X-Signature-Previous`, signed with the old secret.
- `isValidSignature(body, secret, headers)` returns `true` or `false` instead of throwing. `computeSignature(body, secret)` gives the hex HMAC-SHA256 itself.
- Payloads: [Webhooks guide](https://platform.zapcap.ai/docs/guides/webhooks/).

## Everything else

`zapcap.api` holds the generated clients for every endpoint, for example multipart uploads (`zapcap.api.videos.createUpload` / `completeUpload`), your videos a page at a time (`zapcap.api.videos.listVideos(page, limit)`) and custom fonts (`zapcap.api.fonts`). All request and response types are exported:

```typescript
import type { CreateVideoTaskRequestDto, GetVideoTaskResponseDto } from "zapcap";
```

| Method | Endpoint |
| --- | --- |
| `uploadVideo(file, ttl?)` | `POST /videos` (a `Readable`, `Buffer` or `File`) |
| `uploadVideoByUrl(url, ttl?)` | `POST /videos/url` |
| `createTask(videoId, body, ttl?)` | `POST /videos/{videoId}/task` |
| `createVideoTask(videoId, templateId, autoApprove?, language?)` | the same, with the 1.0 signature |
| `createTranslationTasks(videoId, body, ttl?)` | `POST /videos/{videoId}/tasks/translations` |
| `editTask(videoId, taskId, body, ttl?)` | `POST /videos/{videoId}/tasks/{taskId}/edit` |
| `getVideoTask(videoId, taskId)` | `GET /videos/{videoId}/task/{taskId}` |
| `getTranscript` / `updateTranscript` / `approveTranscript` | `/videos/{videoId}/task/{taskId}/transcript`, `/approve-transcript` |
| `createClipTask(videoId, body, ttl?)` / `getClipTask(videoId, clipTaskId)` | `/videos/{videoId}/clipTask` |
| `renderClip(videoId, clipTaskId, index, body)` | `POST /videos/{videoId}/clipTask/{id}/clips/{index}/render` |
| `getTemplates()` | `GET /templates` |
| `getBalance()` | `GET /user-billing` |
| `getUsage(from?, to?, groupBy?)` | `GET /usage` |
| `helpers.waitForTask` / `pollForRender` / `pollForTranscript` / `waitForClips` | polling helpers |

Polling is fine for scripts. For production, [webhooks](#webhooks) tell you when a task is done.

## Other ways to use ZapCap

- **AI assistants:** the hosted MCP server at `https://platform.zapcap.ai/mcp` works in Claude, ChatGPT, Cursor, VS Code and Claude Code ([guide](https://platform.zapcap.ai/docs/guides/ai-assistants/)).
- **No code:** [n8n workflows](https://platform.zapcap.ai/docs/guides/n8n/) and the [Zapier app](https://platform.zapcap.ai/docs/guides/zapier/).

## Changes in 1.2.0

- Regenerated from the current API spec.
- `zapcap.api.videos.listVideos(page?, limit?)` and `zapcap.api.fonts.listFonts(page?, limit?)` take the page and page size, and return typed pages (`data`, `page`, `limit`, `totalCount`). In 1.1.0, `listVideos` took a string body and returned `void`.
- `zapcap.api.videos.completeUpload` takes a typed body (`CompleteVideoUploadRequestDto`: `uploadId`, `videoId`, `parts` of `{ etag, partNumber }`) and returns `{ videoId }` as `CompleteVideoUploadResponseDto`.
- New exported types: `ListVideos200Response`, `ListVideosResponseDto`, `ListFonts200Response`, `ListFontsResponseDto`, `CompleteVideoUploadRequestDto`, `CompleteUploadPartDTO`, `CompleteVideoUploadResponseDto`.
- New: `renderClip(videoId, clipTaskId, index, body)` renders a clip again with trims, cuts and layouts (`RenderClipRequestDto`, `RenderClipResponseDto`, `SourceRangeDto`, `EditSegmentDto`, `NormRectDto`, `PanPointDto`).
- Every field now carries the API's description in its doc comment. The settings `editTask` returns in `current` are typed (`number | null`, `string | null`, `boolean | null`; they were `object | null`), and its `diff` values are `boolean | number | string`. Error bodies are typed as `ApiError`.
- New: `verifyWebhook`, `isValidSignature` and `computeSignature` check that a webhook came from ZapCap (`X-Signature`, `X-Signature-Previous`, several secrets while you rotate). They take a Buffer, a string or parsed JSON, with Node or Fetch headers. Typed payloads: `WebhookPayload` (`TranscriptNotification`, `RenderNotification`, `RenderProgressNotification`, `ClipNotification`). Unit tests: `npm test`.
- The API spec now documents the webhook payloads, so they are also generated types: `CaptionTaskWebhookNotification` (`WebhookTranscriptNotification`, `WebhookRenderNotification`, `WebhookRenderProgressNotification`) and `ClipTaskWebhookNotification` (`WebhookClipNotification`, `WebhookRenderNotification`).
- Two generated types were renamed: `TemplateDtoPreviews` is now `TemplatePreviewsDto`, and `GetVideoClipTaskResponseDtoStorageIds` is now `VideoClipTaskStorageIdsDto`. The old names are still exported as aliases.
- Types now match what the API returns: `TemplateDto` has `name` (the style's name in the ZapCap app). In `listVideos` results, `metadata` has an optional `id`; `duration`, `height` and `width` are optional, because `metadata` is empty until ZapCap has read the file; and `ttl` can be `null` for a video added without one. Code that reads `metadata.duration` and similar fields directly may now get a TypeScript error: check for `undefined` first.

## Changes in 1.1.0

- Regenerated from the current API: translations, edits, clip tasks with rendered shorts, usage by tag, balance, fonts, multipart uploads, `ttl` on every create call. All types are exported from the package root.
- New: `createTask`, `createTranslationTasks`, `editTask`, `updateTranscript`, `createClipTask`, `getClipTask`, `getBalance`, `getUsage`, `helpers.waitForTask`, `helpers.waitForClips`, `zapcap.api`.
- `uploadVideo` also takes a `Buffer`. `basePath` is now used for every call (1.0.x sent some requests to the default host).
- `pollForRender` now waits through transcription. It throws only when a transcript is waiting for approval, a task fails or the timeout passes.
- axios 1.22 and form-data 4.0.7.

## Support

[Docs](https://platform.zapcap.ai/docs/) · [API reference](https://platform.zapcap.ai/docs/api/) · hi@zapcap.ai · issues welcome on this repository.

MIT licensed.
