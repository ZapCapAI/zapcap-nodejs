/**
 * Check that a webhook call really came from ZapCap.
 *
 * ZapCap signs each notification with HMAC-SHA256 of the request body, keyed with your
 * webhook secret (https://platform.zapcap.ai/dashboard/api-key), and sends the hex digest
 * in the `X-Signature` header. For 24 hours after you rotate the secret, calls also carry
 * `X-Signature-Previous`, made with the old secret.
 */
import { createHmac, timingSafeEqual } from "crypto";

export const SIGNATURE_HEADER = "x-signature";
export const PREVIOUS_SIGNATURE_HEADER = "x-signature-previous";

/** Thrown by `verifyWebhook` when no signature matches the body. */
export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
    Object.setPrototypeOf(this, WebhookVerificationError.prototype);
  }
}

/**
 * The request body: the raw bytes or text as received (best), or the object a JSON body
 * parser made of it. ZapCap builds the body with `JSON.stringify`, so stringifying the
 * parsed object again gives the same text.
 */
export type WebhookBody = string | Buffer | Uint8Array | Record<string, unknown>;

/** Node/Express `req.headers`, a plain object, or Fetch `Headers` (Next.js, Hono, Workers). */
export type WebhookHeaders =
  | Record<string, string | string[] | undefined>
  | { get(name: string): string | null };

/** One secret, or several while you rotate it (the new one and the old one). */
export type WebhookSecret = string | string[];

interface NotificationBase {
  /** The same for every delivery of one notification: use it to skip repeats. */
  eventId: string;
  /** The caption task, or the clip task for `clip`. */
  taskId: string;
}

export interface TranscriptNotification extends NotificationBase {
  notificationFor: "transcript";
  event: "transcriptionCompleted" | "failed";
  /** The source video's file name. */
  filename: string;
  /** The transcript JSON; the link works for 60 minutes. */
  transcriptUrl?: string;
}

export interface RenderNotification extends NotificationBase {
  notificationFor: "render";
  event: "completed" | "failed";
  filename: string;
  transcriptUrl?: string;
  /** The rendered video; the link works for 60 minutes. Not set when the render failed. */
  renderUrl?: string;
}

export interface RenderProgressNotification extends NotificationBase {
  notificationFor: "renderProgress";
  event: "rendering";
  filename: string;
  /** From 0 to 1. */
  progress: number;
}

export interface ClipNotification extends NotificationBase {
  notificationFor: "clip";
  event: "completed" | "failed";
  /** The source video. */
  videoId: string;
  /** The picked clips, as `getClipTask` returns them. */
  clips?: Array<Record<string, any>>;
  /** Set when the clip task failed. */
  failureReason?: string;
}

/** Every notification ZapCap sends; switch on `notificationFor`. */
export type WebhookPayload =
  | TranscriptNotification
  | RenderNotification
  | RenderProgressNotification
  | ClipNotification;

function bodyBytes(body: WebhookBody): Buffer {
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body !== null && typeof body === "object") return Buffer.from(JSON.stringify(body), "utf8");
  throw new TypeError("The webhook body must be the raw body (Buffer or string) or its parsed JSON object");
}

function headerValue(headers: WebhookHeaders, name: string): string | undefined {
  if (typeof (headers as { get?: unknown }).get === "function") {
    return (headers as { get(name: string): string | null }).get(name) ?? undefined;
  }
  const record = headers as Record<string, string | string[] | undefined>;
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === name) {
      const value = record[key];
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

/** The hex HMAC-SHA256 of `body` keyed with `secret`, as ZapCap computes it. */
export function computeSignature(body: WebhookBody, secret: string): string {
  return createHmac("sha256", secret).update(bodyBytes(body)).digest("hex");
}

/**
 * True when the body was signed with `secret` (or one of several secrets).
 *
 * Pass the request headers (both `X-Signature` and `X-Signature-Previous` are checked),
 * or a signature string.
 */
export function isValidSignature(
  body: WebhookBody,
  secret: WebhookSecret,
  headersOrSignature: WebhookHeaders | string | undefined | null
): boolean {
  const received: string[] = [];
  if (typeof headersOrSignature === "string") {
    received.push(headersOrSignature);
  } else if (headersOrSignature) {
    for (const name of [SIGNATURE_HEADER, PREVIOUS_SIGNATURE_HEADER]) {
      const value = headerValue(headersOrSignature, name);
      if (value) received.push(value);
    }
  }
  const candidates = received
    .map((value) => value.trim().toLowerCase())
    .filter((value) => /^[0-9a-f]{64}$/.test(value))
    .map((value) => Buffer.from(value, "hex"));
  if (candidates.length === 0) return false;
  const bytes = bodyBytes(body);
  const secrets = (Array.isArray(secret) ? secret : [secret]).filter((key) => key);
  for (const key of secrets) {
    const expected = createHmac("sha256", key).update(bytes).digest();
    if (candidates.some((candidate) => timingSafeEqual(candidate, expected))) return true;
  }
  return false;
}

/**
 * Check the signature and return the notification.
 *
 * Throws `WebhookVerificationError` when no signature matches. `secret` may be a list,
 * to accept both the new and the old secret while you rotate it.
 *
 * Express: `app.post("/zapcap", express.raw({ type: "application/json" }), (req, res) => {
 * const event = verifyWebhook(req.body, req.headers, SECRET); ... })`
 *
 * Next.js route handler: `const event = verifyWebhook(await request.text(), request.headers, SECRET);`
 */
export function verifyWebhook<T = WebhookPayload>(
  body: WebhookBody,
  headers: WebhookHeaders,
  secret: WebhookSecret
): T {
  if (!isValidSignature(body, secret, headers)) {
    throw new WebhookVerificationError("The webhook signature does not match the body for this secret");
  }
  if (typeof body === "string") return JSON.parse(body) as T;
  if (body instanceof Uint8Array) return JSON.parse(bodyBytes(body).toString("utf8")) as T;
  return body as unknown as T;
}
