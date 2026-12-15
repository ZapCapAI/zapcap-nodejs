/* tslint:disable */
/* eslint-disable */
/**
 * ZapCap API client for Node.js.
 * The ZapCap class (./zapcap) and the webhook helpers (./webhooks) are handwritten; ./api, ./base, ./common and ./configuration
 * are generated from https://api.zapcap.ai/api-json (npm run generateClient).
 */

export * from "./zapcap";
export * from "./webhooks";
export * from "./api";
export { Configuration } from "./configuration";
export type { ConfigurationParameters } from "./configuration";
// Names of two generated types in 1.1.0, kept so existing imports still compile.
export type {
  TemplatePreviewsDto as TemplateDtoPreviews,
  VideoClipTaskStorageIdsDto as GetVideoClipTaskResponseDtoStorageIds,
} from "./api";
