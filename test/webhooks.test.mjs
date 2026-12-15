// Unit tests for the webhook helpers. Run with `npm test` (builds first).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHmac } from "node:crypto";

const require = createRequire(import.meta.url);
const {
  computeSignature,
  isValidSignature,
  verifyWebhook,
  WebhookVerificationError,
  SIGNATURE_HEADER,
  PREVIOUS_SIGNATURE_HEADER,
} = require("../dist/index.js");

const SECRET = "whsec_test";
const OLD_SECRET = "whsec_old";
const payload = {
  eventId: "e1",
  event: "completed",
  taskId: "t1",
  notificationFor: "render",
  filename: "a.mp4",
  renderUrl: "https://x.test/r.mp4?a=1&b=é",
};
// Built the way the worker sends it: JSON.stringify of the payload object.
const raw = JSON.stringify(payload);
// Computed independently with Python's hmac module for this body and secret.
const KNOWN = "0c61b132f359d8eb11662d639733003f13efd81abf3c9367eb7183ecf5120d8e";
const sign = (body, secret) => createHmac("sha256", secret).update(body).digest("hex");

test("computeSignature matches an independent HMAC-SHA256", () => {
  assert.equal(computeSignature(raw, SECRET), KNOWN);
  assert.equal(computeSignature(Buffer.from(raw), SECRET), KNOWN);
  assert.equal(computeSignature(new TextEncoder().encode(raw), SECRET), KNOWN);
});

test("verifyWebhook accepts a Buffer body with Node headers and returns the payload", () => {
  const event = verifyWebhook(Buffer.from(raw), { "x-signature": KNOWN, "content-type": "application/json" }, SECRET);
  assert.deepEqual(event, payload);
});

test("verifyWebhook accepts a string body, Fetch Headers and mixed-case names", () => {
  assert.deepEqual(verifyWebhook(raw, new Headers({ "X-Signature": KNOWN }), SECRET), payload);
  assert.deepEqual(verifyWebhook(raw, { "X-Signature": KNOWN }, SECRET), payload);
  assert.deepEqual(verifyWebhook(raw, { "x-signature": [KNOWN] }, SECRET), payload);
  assert.deepEqual(verifyWebhook(raw, { "x-signature": KNOWN.toUpperCase() }, SECRET), payload);
});

test("verifyWebhook accepts the object a JSON body parser made", () => {
  assert.deepEqual(verifyWebhook(JSON.parse(raw), { "x-signature": KNOWN }, SECRET), payload);
});

test("rotation: the old secret's X-Signature-Previous, or a list of secrets", () => {
  const headers = { [SIGNATURE_HEADER]: sign(raw, "whsec_new"), [PREVIOUS_SIGNATURE_HEADER]: sign(raw, OLD_SECRET) };
  // A server that still has only the old secret keeps working.
  assert.equal(isValidSignature(raw, OLD_SECRET, headers), true);
  // A server that has the new one works too.
  assert.equal(isValidSignature(raw, "whsec_new", headers), true);
  // A server that knows both accepts a call signed with either.
  assert.equal(isValidSignature(raw, ["whsec_new", OLD_SECRET], { "x-signature": sign(raw, OLD_SECRET) }), true);
});

test("a signature string can be passed instead of headers", () => {
  assert.equal(isValidSignature(raw, SECRET, KNOWN), true);
  assert.equal(isValidSignature(raw, SECRET, ` ${KNOWN} `), true);
});

test("rejects a changed body, a wrong secret and missing or malformed signatures", () => {
  const tampered = raw.replace('"completed"', '"failed"');
  assert.equal(isValidSignature(tampered, SECRET, { "x-signature": KNOWN }), false);
  assert.equal(isValidSignature(raw, "whsec_other", { "x-signature": KNOWN }), false);
  assert.equal(isValidSignature(raw, SECRET, {}), false);
  assert.equal(isValidSignature(raw, SECRET, undefined), false);
  assert.equal(isValidSignature(raw, SECRET, "not-hex"), false);
  assert.equal(isValidSignature(raw, SECRET, KNOWN.slice(0, 40)), false);
  assert.equal(isValidSignature(raw, "", { "x-signature": sign(raw, "") }), false);
  assert.equal(isValidSignature(raw, [], { "x-signature": KNOWN }), false);
});

test("verifyWebhook throws WebhookVerificationError on a bad signature", () => {
  assert.throws(
    () => verifyWebhook(raw, { "x-signature": "0".repeat(64) }, SECRET),
    (err) => err instanceof WebhookVerificationError && err.name === "WebhookVerificationError" && err instanceof Error
  );
});

test("a body that is not bytes, text or an object is refused with a clear error", () => {
  assert.throws(() => computeSignature(42, SECRET), TypeError);
});
