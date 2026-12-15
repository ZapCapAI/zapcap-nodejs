import axios, { AxiosInstance, AxiosPromise, AxiosResponse } from "axios";
import FormData from "form-data";
import { Readable } from "stream";
import {
  BillingApi,
  CreateVideoClipTaskRequestDto,
  CreateVideoResponseDto,
  CreateVideoTaskRequestDto,
  CreateVideoTaskResponseDto,
  CreateVideoTranslationTasksRequestDto,
  CreateVideoTranslationTasksResponseDto,
  EditTaskDryRunResponseDto,
  EditTaskRequestBodyDto,
  EditTaskResponseDto,
  FontsApi,
  GetUsageGroupByEnum,
  GetVideoClipTaskResponseDto,
  GetVideoTaskResponseDto,
  RenderClipRequestDto,
  RenderClipResponseDto,
  TemplateDto,
  TemplatesApi,
  UpdateWordEntryDto,
  UsageApi,
  UsageReportResponseDto,
  UserBillingResponseDto,
  VideoClipTaskStatusEnum,
  VideosApi,
  VideoTaskStatusEnum,
  WordEntryDto,
} from "./api";
import { Configuration } from "./configuration";

export const SDK_VERSION = "1.2.0";
const BASE_PATH = "https://api.zapcap.ai";

/** How long ZapCap keeps the files of a video or task. Without it, files are kept (and billed) for 12 months. */
export type Ttl = "1d" | "7d" | "30d";

export type ZapCapOptions = {
  apiKey: string;
  axios?: AxiosInstance;
  basePath?: string;
};

export type PollForTranscriptOptions = {
  retryFrequencyMs: number; // in milliseconds
  timeoutMs: number; // in milliseconds
};

export type PollOptions = PollForTranscriptOptions;

export type ProcessedWords = {
  words: ProcessedWord[];
};
export type ProcessedWord = {
  end: number;
  text: string;
  type: string;
  start: number;
  end_time: number;
  confidence: number;
  start_time: number;
  emoji?: string;
  important?: boolean;
  id: string;
};

/** A rendered short of a clip, present when the clip task was created with `render`. */
export type ClipRender = {
  videoId?: string;
  taskId?: string;
  status?: "pending" | "transcribing" | "transcriptionCompleted" | "rendering" | "completed" | "failed";
  layout?: "crop" | "split";
  downloadUrl?: string | null;
  error?: string;
};

export type ClipSegment = {
  id: string;
  startTime: string;
  endTime: string;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  text: string;
};

/** One clip picked by a clip task, best first. */
export type Clip = {
  title: string;
  theme?: string;
  viralityScore: number;
  totalDurationSeconds: number;
  segments: ClipSegment[];
  render?: ClipRender;
};

export type ClipTask = Omit<GetVideoClipTaskResponseDto, "clips"> & {
  clips: Clip[] | null;
};

export type UploadInput = Readable | Buffer | File;

function isWebFile(value: unknown): value is File {
  return typeof File !== "undefined" && value instanceof File;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ZapCap {
  private _axios: AxiosInstance;
  private _videos: VideosApi;
  /** The generated API classes, for endpoints the helpers below don't wrap (multipart uploads, fonts). */
  public readonly api: {
    videos: VideosApi;
    templates: TemplatesApi;
    billing: BillingApi;
    usage: UsageApi;
    fonts: FontsApi;
  };
  public helpers: ZapCapHelpers;

  constructor(options: ZapCapOptions) {
    const basePath = (options.basePath ?? BASE_PATH).replace(/\/+$/, "");
    const apiKey = options.apiKey;
    if (!apiKey) throw new Error("ZapCap: apiKey is required");

    const config = new Configuration({ apiKey, basePath });
    this._axios =
      options.axios ??
      axios.create({
        baseURL: basePath,
        headers: { "User-Agent": `zapcap-nodejs/${SDK_VERSION}`, "x-api-key": apiKey },
      });

    this._videos = new VideosApi(config, basePath, this._axios);
    this.api = {
      videos: this._videos,
      templates: new TemplatesApi(config, basePath, this._axios),
      billing: new BillingApi(config, basePath, this._axios),
      usage: new UsageApi(config, basePath, this._axios),
      fonts: new FontsApi(config, basePath, this._axios),
    };
    this.helpers = new ZapCapHelpers(this, this._axios);
  }

  // ---- Templates, account ----

  async getTemplates(): AxiosPromise<Array<TemplateDto>> {
    return await this.api.templates.getTemplates();
  }

  /** Remaining API credit in US dollars, as a string (parse it before doing arithmetic). */
  async getBalance(): AxiosPromise<UserBillingResponseDto> {
    return await this.api.billing.getUserBilling();
  }

  /** Spend for tasks created between `from` (inclusive) and `to` (exclusive), at most 31 days apart, optionally split by tag. */
  async getUsage(
    from?: string,
    to?: string,
    groupBy?: GetUsageGroupByEnum
  ): AxiosPromise<UsageReportResponseDto> {
    return await this.api.usage.getUsage(from, to, groupBy);
  }

  // ---- Videos ----

  async uploadVideo(file: File, ttl?: Ttl): AxiosPromise<CreateVideoResponseDto>;
  async uploadVideo(file: Readable, ttl?: Ttl): AxiosPromise<CreateVideoResponseDto>;
  async uploadVideo(file: Buffer, ttl?: Ttl): AxiosPromise<CreateVideoResponseDto>;
  async uploadVideo(file: UploadInput, ttl?: Ttl): AxiosPromise<CreateVideoResponseDto> {
    const form = new FormData();
    if (isWebFile(file)) {
      // @ts-ignore Readable.fromWeb accepts the web stream of a File
      form.append("file", Readable.fromWeb(file.stream()), {
        filename: file.name,
        contentType: file.type,
      });
    } else if (file instanceof Readable) {
      form.append("file", file);
    } else if (Buffer.isBuffer(file)) {
      form.append("file", file, { filename: "video.mp4" });
    } else {
      throw new Error("Invalid arguments provided to uploadVideo");
    }
    return await this._axios.post("videos", form, {
      headers: form.getHeaders(),
      params: ttl ? { ttl } : undefined,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
  }

  /** Adds a video from a public link (a direct MP4 or MOV file, or a supported page such as YouTube). */
  async uploadVideoByUrl(url: string, ttl?: Ttl): AxiosPromise<CreateVideoResponseDto> {
    return await this._videos.uploadVideoByUrl({ url }, ttl);
  }

  // ---- Caption tasks ----

  /** Kept from 1.0.x: caption a video with a template. Use `createTask` for every other option. */
  async createVideoTask(
    videoId: string,
    templateId: string,
    autoApprove = false,
    language?: string
  ): AxiosPromise<CreateVideoTaskResponseDto> {
    return await this._videos.createTask(videoId, {
      templateId,
      autoApprove,
      language,
    });
  }

  /** Create a caption task with any option of POST /videos/{videoId}/task (translation, b-roll, export settings, webhooks, tag...). */
  async createTask(
    videoId: string,
    body: CreateVideoTaskRequestDto,
    ttl?: Ttl
  ): AxiosPromise<CreateVideoTaskResponseDto> {
    return await this._videos.createTask(videoId, body, ttl);
  }

  /** One captioned video per language (1-20), transcribed once. Pass `transcriptTaskId` to reuse a finished task's transcript. */
  async createTranslationTasks(
    videoId: string,
    body: CreateVideoTranslationTasksRequestDto,
    ttl?: Ttl
  ): AxiosPromise<CreateVideoTranslationTasksResponseDto> {
    return await this._videos.createTranslationTasks(videoId, body, ttl);
  }

  /**
   * Change a finished task (style, position, b-roll, language, aspect ratio...) in plain words (`message`)
   * or exact `changes`: send exactly one of the two. With `dryRun: true` nothing renders and nothing is
   * charged; `{ dryRun: true, changes: {} }` returns the current settings.
   */
  async editTask(
    videoId: string,
    taskId: string,
    body: EditTaskRequestBodyDto,
    ttl?: Ttl
  ): AxiosPromise<EditTaskResponseDto | EditTaskDryRunResponseDto> {
    return await this._videos.editTask(videoId, taskId, body, ttl);
  }

  async getVideoTask(videoId: string, taskId: string): AxiosPromise<GetVideoTaskResponseDto> {
    return await this._videos.getVideoTask(videoId, taskId);
  }

  async getTranscript(videoId: string, taskId: string): AxiosPromise<WordEntryDto[]> {
    return await this._videos.getTranscript(videoId, taskId);
  }

  /** Replace the transcript of a task before it is approved (spelling fixes, emoji). Keep each word's timings. */
  async updateTranscript(
    videoId: string,
    taskId: string,
    words: UpdateWordEntryDto[]
  ): AxiosPromise<WordEntryDto[]> {
    return await this._videos.updateTranscript(videoId, taskId, words);
  }

  async approveTranscript(videoId: string, taskId: string): AxiosPromise<void> {
    return await this._videos.approveTranscript(videoId, taskId);
  }

  // ---- Clip tasks ----

  /** Find the best clips in a long video (`clipExtractMode: "clips_metadata"`); add `render` to get captioned 9:16 shorts. */
  async createClipTask(
    videoId: string,
    body: CreateVideoClipTaskRequestDto,
    ttl?: Ttl
  ): AxiosPromise<CreateVideoTaskResponseDto> {
    return (await this._videos.createClipTask(videoId, body, ttl)) as AxiosResponse<CreateVideoTaskResponseDto>;
  }

  async getClipTask(videoId: string, clipTaskId: string): AxiosPromise<ClipTask> {
    return (await this._videos.getVideoClipTask(videoId, clipTaskId)) as AxiosResponse<ClipTask>;
  }

  /**
   * Render one clip of a completed `clips_metadata` task again with edits: trims and cuts
   * (`ranges`) and per-part layouts (`segments`). `index` is the clip's 0-based place in
   * `clips`. Poll the returned `videoId` and `taskId` with `getVideoTask` or `helpers.waitForTask`.
   */
  async renderClip(
    videoId: string,
    clipTaskId: string,
    index: number,
    body: RenderClipRequestDto
  ): AxiosPromise<RenderClipResponseDto> {
    return this._videos.renderClip(videoId, clipTaskId, index, body);
  }
}

class ZapCapHelpers {
  private _zapCap: ZapCap;
  private _axios: AxiosInstance;

  constructor(zapCap: ZapCap, axios: AxiosInstance) {
    this._zapCap = zapCap;
    this._axios = axios;
  }

  async pollForTranscript(
    videoId: string,
    taskId: string,
    options: PollForTranscriptOptions = {
      retryFrequencyMs: 5000,
      timeoutMs: 60000,
    },
    verboseLogging: boolean = true
  ): Promise<ProcessedWords> {
    const { retryFrequencyMs, timeoutMs } = options;
    const startTime = Date.now();
    let pollCount = 0;

    while (true) {
      pollCount++;
      if (verboseLogging) console.log(`Transcript polling attempt #${pollCount}`);
      const { data } = await this._zapCap.getVideoTask(videoId, taskId);
      if (data.status === VideoTaskStatusEnum.Failed) {
        throw new Error(`ZapCap: Video task failed${data.error ? `: ${data.error}` : ""}`);
      }
      if (data.transcript) {
        if (verboseLogging) console.log("Transcript ready for download.");
        // The transcript link is presigned storage: no API key header on it.
        const download = await axios.get<ProcessedWords>(data.transcript);
        return download.data;
      }
      if (Date.now() - startTime > timeoutMs) {
        throw new Error("ZapCap: Timeout reached while waiting for transcription to complete");
      }
      if (verboseLogging) console.log(`Transcript not ready yet, retrying in ${retryFrequencyMs}ms...`);
      await sleep(retryFrequencyMs);
    }
  }

  /** Wait until a caption task is completed and return it (with `downloadUrl`). Throws if it fails or the timeout passes. */
  async waitForTask(
    videoId: string,
    taskId: string,
    options: PollOptions = { retryFrequencyMs: 5000, timeoutMs: 600000 },
    verboseLogging: boolean = false
  ): Promise<GetVideoTaskResponseDto> {
    const { retryFrequencyMs, timeoutMs } = options;
    const startTime = Date.now();
    while (true) {
      const { data } = await this._zapCap.getVideoTask(videoId, taskId);
      if (data.status === VideoTaskStatusEnum.Failed) {
        throw new Error(`ZapCap: Video task failed${data.error ? `: ${data.error}` : ""}`);
      }
      if (data.status === VideoTaskStatusEnum.Completed && data.downloadUrl) return data;
      if (
        data.status === VideoTaskStatusEnum.TranscriptionCompleted &&
        data.transcriptApproved === false
      ) {
        throw new Error(
          "ZapCap: the transcript is waiting for approval (create the task with autoApprove: true, or call approveTranscript)"
        );
      }
      if (Date.now() - startTime > timeoutMs) {
        throw new Error(`ZapCap: Timeout reached while waiting for task ${taskId} (status ${data.status})`);
      }
      if (verboseLogging) console.log(`Task ${taskId}: ${data.status}, retrying in ${retryFrequencyMs}ms...`);
      await sleep(retryFrequencyMs);
    }
  }

  /** Wait for a caption task and return the finished video as a stream. */
  async pollForRender(
    videoId: string,
    taskId: string,
    options: PollForTranscriptOptions = {
      retryFrequencyMs: 5000,
      timeoutMs: 120000,
    },
    verboseLogging: boolean = true
  ): Promise<Readable> {
    const task = await this.waitForTask(videoId, taskId, options, verboseLogging);
    if (verboseLogging) console.log("Downloading render...");
    // The download link is presigned storage: no API key header on it.
    const download: AxiosResponse<Readable> = await axios.get(task.downloadUrl as string, {
      responseType: "stream",
    });
    return download.data;
  }

  /**
   * Wait until a clip task is completed and, when it was created with `render`, until every short
   * has finished rendering (or failed). Returns the clip task with its clips.
   */
  async waitForClips(
    videoId: string,
    clipTaskId: string,
    options: PollOptions = { retryFrequencyMs: 10000, timeoutMs: 1800000 },
    verboseLogging: boolean = false
  ): Promise<ClipTask> {
    const { retryFrequencyMs, timeoutMs } = options;
    const startTime = Date.now();
    while (true) {
      const { data } = await this._zapCap.getClipTask(videoId, clipTaskId);
      if (data.status === VideoClipTaskStatusEnum.Failed) {
        throw new Error(`ZapCap: Clip task failed${data.error ? `: ${data.error}` : ""}`);
      }
      if (data.status === VideoClipTaskStatusEnum.Completed) {
        const pendingRenders = (data.clips ?? []).filter(
          (clip) =>
            clip.render &&
            !clip.render.error &&
            clip.render.status !== "completed" &&
            clip.render.status !== "failed"
        );
        if (pendingRenders.length === 0) return data;
        if (verboseLogging) console.log(`Clip task ${clipTaskId}: ${pendingRenders.length} short(s) still rendering`);
      } else if (verboseLogging) {
        console.log(`Clip task ${clipTaskId}: ${data.status}`);
      }
      if (Date.now() - startTime > timeoutMs) {
        throw new Error(`ZapCap: Timeout reached while waiting for clip task ${clipTaskId}`);
      }
      await sleep(retryFrequencyMs);
    }
  }
}
