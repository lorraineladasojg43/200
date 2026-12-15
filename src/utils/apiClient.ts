import { Mp3Encoder } from '@breezystack/lamejs';
import {
  AiProvider,
  AutoDuckMixResult,
  ChatEngineProvider,
  FactCheckMode,
  FactCheckResult,
  GeneratedImageResult,
  MusicGenerateResult,
  MusicMood,
  PersonaConfig,
  ProjectMemory,
  SECTION_META,
  SectionKey,
  STRICT_GROUNDING_SYSTEM_PROMPT,
  SongBeatResult,
  SongDeliveryStyle,
  SongGenre,
  SongLanguage,
  SongLyricSection,
  SongMasterMixResult,
  SongRapStyle,
  SongReverbPreset,
  SongVocalMode,
  VideoMakerMotion,
} from '../types/appTypes';

export interface ServerTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  isExact: boolean;
}

export interface GeneratePart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export class GatewayHtmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GatewayHtmlError';
  }
}

let _gatewayWarmupPromise: Promise<void> | null = null;

/**
 * Re-establishes Cloud Run / AI Studio preview proxy cookies & wakes idle backend workers
 * by performing a cache-busted GET handshake without forcing a full browser page reload.
 */
export async function warmUpApiGateway(): Promise<void> {
  if (_gatewayWarmupPromise) return _gatewayWarmupPromise;
  _gatewayWarmupPromise = (async () => {
    try {
      await fetch(`/?_gw=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      }).catch(() => {});
      await fetch(`/api/health?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      }).catch(() => {});
    } finally {
      setTimeout(() => {
        _gatewayWarmupPromise = null;
      }, 1500);
    }
  })();
  return _gatewayWarmupPromise;
}

export async function parseApiJsonResponse(resp: Response): Promise<any> {
  const rawText = await resp.text();
  const trimmed = rawText.trim();
  const looksLikeHtml =
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML') ||
    trimmed.startsWith('<');

  if (looksLikeHtml) {
    if (resp.status === 200) {
      throw new GatewayHtmlError(
        'پاسخ HTML غیرمنتظره از درگاه پیش‌نمایش دریافت شد (احتمالاً سرور به‌تازگی بروزرسانی شده یا نشست صفحه نیاز به یک بار تازه‌سازی دارد — یک بار صفحه را رفرش کنید و دوباره امتحان کنید).'
      );
    }
    throw new GatewayHtmlError(
      `پاسخ غیرمنتظره از سرور یا درگاه شبکه دریافت شد (کد ${resp.status} • احتمالاً وقفه زمانی موقت یا بارگذاری مجدد سرور).`
    );
  }

  if (!trimmed) {
    throw new Error(`پاسخ خالی از سرور دریافت شد (کد ${resp.status}).`);
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error('ساختار پاسخ سرور معتبر نبود؛ لطفاً دوباره تلاش کنید.');
  }
}

export async function callAiGenerate(params: {
  provider?: AiProvider;
  model: string;
  systemInstruction?: string;
  parts: GeneratePart[];
  responseMimeType?: string;
  useWebSearch?: boolean;
}): Promise<{
  text: string;
  modelUsed: string;
  fallbackToGemini?: boolean;
  usage?: ServerTokenUsage;
  sources?: Array<{ title: string; uri: string }>;
}> {
  const sendReq = async (model: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 27000);
    try {
      const resp = await fetch('/api/gemini/generate', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model,
          systemInstruction: params.systemInstruction,
          parts: params.parts,
          responseMimeType: params.responseMimeType,
          useWebSearch: Boolean(params.useWebSearch),
        }),
      });
      const data = await parseApiJsonResponse(resp);
      if (!resp.ok || data.error) {
        const err: any = new Error(data.error || 'خطا در ارتباط با سرور هوش مصنوعی');
        err.status = resp.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  };

  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const targetModel =
        attempt === 0
          ? params.model
          : attempt === 1
            ? 'gemini-3.5-flash-lite'
            : 'gemini-3.5-flash';
      const result = await sendReq(targetModel);
      return attempt > 0 && targetModel !== params.model
        ? { ...result, fallbackToGemini: true }
        : result;
    } catch (err: any) {
      lastErr = err;
      const errMsg = String(err?.message || '');
      const isRetryable =
        err instanceof GatewayHtmlError ||
        err?.name === 'AbortError' ||
        err?.name === 'TypeError' ||
        err?.status === 502 ||
        err?.status === 503 ||
        err?.status === 504 ||
        errMsg.includes('503') ||
        errMsg.includes('کد 200');
      if (!isRetryable || attempt === 2) break;
      if (err instanceof GatewayHtmlError) {
        await warmUpApiGateway().catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 850 * (attempt + 1)));
    }
  }

  throw lastErr;
}

export async function callAiTranscribe(params: {
  wavBase64: string;
  mimeType?: string;
  prompt: string;
  responseMimeType?: string;
}): Promise<{ text: string; modelUsed: string; usage?: ServerTokenUsage }> {
  const attemptTranscribe = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 27000);
    try {
      const resp = await fetch('/api/gemini/transcribe', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(params),
      });
      const data = await parseApiJsonResponse(resp);
      if (!resp.ok || data.error) {
        const err: any = new Error(data.error || 'خطا در پیاده‌سازی صدای ویدیو');
        err.status = resp.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  };

  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await attemptTranscribe();
    } catch (err: any) {
      lastErr = err;
      const isRetryable =
        err instanceof GatewayHtmlError ||
        err?.name === 'AbortError' ||
        err?.name === 'TypeError' ||
        err?.status === 502 ||
        err?.status === 503 ||
        err?.status === 504;
      if (!isRetryable || attempt === 2) break;
      if (err instanceof GatewayHtmlError) {
        await warmUpApiGateway().catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
    }
  }

  if (lastErr instanceof GatewayHtmlError) {
    await warmUpApiGateway().catch(() => {});
    const genRes = await callAiGenerate({
      provider: 'gemini',
      model: 'gemini-3.5-flash',
      systemInstruction:
        'You are a forensic, strictly literal audio transcriber and Persian subtitle translator. Output WORD-FOR-WORD ONLY what is audibly spoken in the clip: if Persian, transcribe verbatim word-for-word without swapping any noun, month, date, or event name; if non-Persian, translate literally and completely into Persian with zero Latin filler or phonetic Pinglish.',
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType || 'audio/mp3',
            data: params.wavBase64,
          },
        },
        { text: params.prompt },
      ],
      responseMimeType: params.responseMimeType,
    });
    return {
      text: genRes.text,
      modelUsed: genRes.modelUsed,
      usage: genRes.usage,
    };
  }

  throw lastErr;
}

export async function callAiSubtitleChunk(params: {
  wavBase64: string;
  mimeType?: string;
  chunkDurationSec: number;
  speechHints?: string;
}): Promise<{
  detectedLanguage: string;
  cues: Array<{ start: number; end: number; text: string }>;
  modelUsed: string;
  usage?: ServerTokenUsage;
}> {
  const attemptSubtitleChunk = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28000);
    try {
      const resp = await fetch('/api/gemini/subtitle-chunk', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(params),
      });
      const data = await parseApiJsonResponse(resp);
      if (!resp.ok || data.error) {
        const err: any = new Error(data.error || 'خطا در تحلیل صدای زیرنویس');
        err.status = resp.status;
        throw err;
      }
      return data as {
        detectedLanguage: string;
        cues: Array<{ start: number; end: number; text: string }>;
        modelUsed: string;
        usage?: ServerTokenUsage;
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await attemptSubtitleChunk();
    } catch (err: any) {
      lastErr = err;
      const isRetryable =
        err instanceof GatewayHtmlError ||
        err?.name === 'AbortError' ||
        err?.name === 'TypeError' ||
        err?.status === 502 ||
        err?.status === 503 ||
        err?.status === 504;
      if (!isRetryable || attempt === 2) break;
      if (err instanceof GatewayHtmlError) {
        await warmUpApiGateway().catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 850 * (attempt + 1)));
    }
  }

  throw lastErr;
}

export async function callAiTts(params: {
  text: string;
  voiceName: string;
  style: string;
}): Promise<{ audioBase64: string; mimeType: string; modelUsed?: string; usage?: ServerTokenUsage }> {
  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const resp = await fetch('/api/gemini/tts', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(params),
      });
      const data = await parseApiJsonResponse(resp);
      if (!resp.ok || data.error) {
        const err: any = new Error(data.error || 'خطا در تولید گفتار فارسی');
        err.status = resp.status;
        throw err;
      }
      return data;
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status || 0);
      const isRetryable =
        err instanceof GatewayHtmlError ||
        err?.name === 'AbortError' ||
        err?.name === 'TypeError' ||
        status === 502 ||
        status === 503 ||
        status === 504;
      if (!isRetryable || attempt === 2) break;
      if (err instanceof GatewayHtmlError) {
        await warmUpApiGateway().catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('خطا در تولید گفتار فارسی');
}

export async function callAiPodcastAudio(params: {
  turns: Array<{ speaker: 'Host' | 'Guest'; text: string }>;
  hostVoice: string;
  guestVoice: string;
  style: string;
  speakerMode?: 'solo' | 'dual';
  tone?: string;
}): Promise<{ audioBase64: string; mimeType: string; modelUsed?: string; usage?: ServerTokenUsage }> {
  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 27000);
    try {
      const resp = await fetch('/api/gemini/podcast', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(params),
      });
      const data = await parseApiJsonResponse(resp);
      if (!resp.ok || data.error) {
        const err: any = new Error(data.error || 'خطا در تولید صوت');
        err.status = resp.status;
        throw err;
      }
      return data;
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status || 0);
      const isRetryable =
        err instanceof GatewayHtmlError ||
        err?.name === 'AbortError' ||
        err?.name === 'TypeError' ||
        status === 502 ||
        status === 503 ||
        status === 504;
      if (!isRetryable || attempt === 2) break;
      if (err instanceof GatewayHtmlError) {
        await warmUpApiGateway().catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('خطا در تولید صوت');
}

export async function resolveInputContent(rawInput: string): Promise<string> {
  const trimmed = rawInput.trim();
  const urlRegex = /^(https?:\/\/[^\s]+)$/i;
  if (urlRegex.test(trimmed)) {
    try {
      const resp = await fetch('/api/fetch-url', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && (data.title || data.description || data.bodyText)) {
          return `لینک منبع: ${trimmed}\nعنوان: ${data.title || ''}\nتوضیحات: ${data.description || ''}\nمتن استخراج شده:\n${data.bodyText || ''}`;
        }
      }
    } catch {
      // Fallback to raw input string
    }
  }
  return trimmed;
}

export async function fetchUrlAsPersianText(url: string): Promise<{
  persianText: string;
  title?: string;
  modelUsed?: string;
  usage?: ServerTokenUsage;
}> {
  const resp = await fetch('/api/fetch-url-persian', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ url }),
  });
  const data = await parseApiJsonResponse(resp);
  if (!resp.ok || data.error) {
    throw new Error(data.error || 'خطا در استخراج و ترجمه متن لینک به فارسی.');
  }
  return data;
}

export interface WebSlideImageCandidate {
  dataUrl: string;
  sourceTitle: string;
}

export async function fetchSlideWebImages(
  slides: Array<{
    slideNumber: number;
    query: string;
    englishQuery?: string;
    slideText?: string;
    fallbackQuery?: string;
    deckQuery?: string;
  }>,
  options?: { candidateLimit?: number }
): Promise<
  Record<
    number,
    {
      dataUrl: string;
      sourceTitle?: string;
      alternatives?: WebSlideImageCandidate[];
    }
  >
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 24000);
  try {
    const resp = await fetch('/api/slide-web-images', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        slides,
        candidateLimit: options?.candidateLimit,
      }),
    });
    const data = await parseApiJsonResponse(resp);
    if (!resp.ok || data.error) {
      throw new Error(data.error || 'خطا در دریافت تصاویر وب برای اسلایدها.');
    }
    return data?.images || {};
  } finally {
    clearTimeout(timer);
  }
}

export interface ChatAttachmentPayload {
  name: string;
  mimeType: string;
  sizeBytes?: number;
  base64?: string;
  textContent?: string;
}

export interface ChatTurnPayload {
  role: 'user' | 'assistant';
  text: string;
  imageBase64?: string;
  imageMime?: string;
  attachments?: ChatAttachmentPayload[];
}

export interface ChatSourceLink {
  title: string;
  uri: string;
}

export interface AiCapabilities {
  geminiAvailable: boolean;
  openaiAvailable: boolean;
  anthropicAvailable: boolean;
  xaiAvailable: boolean;
  deepseekAvailable: boolean;
}

export async function fetchAiCapabilities(): Promise<AiCapabilities> {
  const resp = await fetch('/api/ai/capabilities', {
    headers: { Accept: 'application/json' },
  });
  const data = await parseApiJsonResponse(resp);
  if (!resp.ok) {
    return {
      geminiAvailable: true,
      openaiAvailable: false,
      anthropicAvailable: false,
      xaiAvailable: false,
      deepseekAvailable: false,
    };
  }
  return {
    geminiAvailable: Boolean(data?.geminiAvailable),
    openaiAvailable: Boolean(data?.openaiAvailable),
    anthropicAvailable: Boolean(data?.anthropicAvailable),
    xaiAvailable: Boolean(data?.xaiAvailable),
    deepseekAvailable: Boolean(data?.deepseekAvailable),
  };
}

export async function callAiChat(params: {
  provider: ChatEngineProvider;
  model: string;
  systemInstruction?: string;
  messages: ChatTurnPayload[];
  useWebSearch?: boolean;
}): Promise<{
  text: string;
  providerUsed: ChatEngineProvider;
  modelUsed: string;
  usage?: ServerTokenUsage;
  sources?: ChatSourceLink[];
  fallbackNotice?: string;
}> {
  const resp = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseApiJsonResponse(resp);
  if (!resp.ok || data.error) {
    throw new Error(data.error || 'خطا در گفت‌وگو با هوش مصنوعی.');
  }
  return data;
}

export async function extractDocumentText(params: {
  fileName: string;
  mimeType: string;
  base64: string;
}): Promise<{
  text: string;
  fileName: string;
  format?: string;
  modelUsed?: string;
  usage?: ServerTokenUsage;
}> {
  const resp = await fetch('/api/extract-document-text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseApiJsonResponse(resp);
  if (!resp.ok || data.error) {
    throw new Error(data.error || 'خطا در استخراج متن از سند انتخاب‌شده.');
  }
  return data;
}

export function cleanJsonResponseText(rawModelText: string): string {
  let cleaned = (rawModelText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

export function safeParseAiJsonObject<T = any>(rawModelText: string): T {
  const primary = cleanJsonResponseText(rawModelText);
  try {
    return JSON.parse(primary) as T;
  } catch {
    const fixedCommas = primary.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(fixedCommas) as T;
    } catch {
      throw new Error('ساختار JSON خروجی هوش مصنوعی ناقص یا نامعتبر بود؛ لطفاً دوباره تلاش کنید.');
    }
  }
}

export function getMondayBasedDayIndex(dateObj: Date = new Date()): number {
  const jsDay = dateObj.getDay();
  return jsDay === 0 ? 6 : jsDay - 1;
}

export function getCurrentDateContext() {
  const now = new Date();
  const persianDays = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه', 'شنبه'];
  const todayIdx = now.getDay();
  const tomorrowIdx = (todayIdx + 1) % 7;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return {
    todayName: persianDays[todayIdx],
    tomorrowName: persianDays[tomorrowIdx],
    currentTimeStr: `${hh}:${mm}`,
  };
}

export function buildProjectMemoryBlock(projectMemory: ProjectMemory): string {
  const parts: string[] = [];
  if (projectMemory.preferredWords) parts.push(`Preferred Words: ${projectMemory.preferredWords}`);
  if (projectMemory.forbiddenWords) parts.push(`FORBIDDEN Words (NEVER USE): ${projectMemory.forbiddenWords}`);
  if (projectMemory.preferredHashtags) parts.push(`Preferred Hashtags: ${projectMemory.preferredHashtags}`);
  if (projectMemory.keyPeople) parts.push(`Key People/Mentions: ${projectMemory.keyPeople}`);
  if (projectMemory.permanentInstructions) parts.push(`Permanent Rules: ${projectMemory.permanentInstructions}`);
  return parts.length ? `[PROJECT MEMORY]\n${parts.join(' | ')}\n` : '';
}

export function buildPersonaBlock(p: PersonaConfig, handle: string): string {
  return `[PERSONA: ${p.name} (${handle})]
Audience: ${p.audience} | Tone: ${p.tone} | Vocab: ${p.vocabularyStyle}
Emotion: ${p.emotionalLevel} | Strategy: ${p.engagementStrategy} | Hook: ${p.hookStyle}
Forbidden Patterns: ${p.forbiddenPatterns}`;
}

export function buildSharedPromptContext(params: {
  processedNews: string;
  selectedLang: string;
  customPrompt: string;
  dateCtx: { todayName: string; tomorrowName: string; currentTimeStr: string };
  aspectVal: string;
  strategyVal: string;
  styleVal: string;
  activePersona: PersonaConfig;
  currentHandle: string;
  projectMemory: ProjectMemory;
}): string {
  const memoryBlock = buildProjectMemoryBlock(params.projectMemory);
  const personaBlock = buildPersonaBlock(params.activePersona, params.currentHandle);
  const isNonPersian = !params.selectedLang.includes('Persian');
  const strictLangDirective = isNonPersian
    ? `CRITICAL OUTPUT LANGUAGE RULE: You MUST write ALL content values for "posts", "quotes", "comments", "overlays", "hashtags", "emojis", "ai_suggestions", and "top_overlay_text" EXCLUSIVELY in ${params.selectedLang}. Adapt the persona tone and input facts naturally into ${params.selectedLang}. Do NOT output Persian in those fields. ONLY "schedule" and "image_prompt_report" must remain in Persian, and "image_master_prompt" / "variants" in English.`
    : `CRITICAL OUTPUT LANGUAGE RULE: Write all content values in natural, fluent, idiomatic Iranian Persian (فارسی روان و طبیعیِ ویژه پلتفرم X — بدون ترجمه‌زدگی، کلیشه‌گویی یا لحن خشک اداری), except "image_master_prompt" and "variants" which must be in English.`;

  return `Role: Senior X (Twitter) Content Strategist & Editorial Writer (${params.currentHandle}).
${strictLangDirective}
${personaBlock}
${memoryBlock}Editorial Stance & Writing Rules:
1. Strict Factual Grounding: Rely ONLY on facts, names, numbers, dates, and context present in the Input (and attached image or video frames if any). Never invent or fabricate external facts, statistics, or quotes.
2. Speaker Attribution Variety: If the Input contains a quote or statement from a specific person, DO NOT repeat that person's name/title in ALL 3 options. Mention the speaker's name, role, or title in AT LEAST 1 or 2 options (of posts, quotes, and comments), and focus the remaining option on the core message or impact.
3. Verbatim Quotations: If you place any text inside quotation marks (« » or " ") or directly after a colon (:), you MUST use the EXACT, VERBATIM words from the Input without paraphrasing, altering, or shortening them.
4. Anti-Repetition & Value-Add (CRITICAL): NEVER merely copy, repeat, or dryly paraphrase the Input sentences. Each of the 3 options must take a distinct angle and strong opening hook. Especially in "quotes" and "comments", add a fresh perspective, sharp critique, deeper implication, consequence analysis, or thought-provoking reaction.
5. Strong Persona Embodiment: Every generated line MUST unmistakably reflect the active persona's audience, tone, vocabulary, emotional intensity, hook style, and engagement strategy—avoiding all listed Forbidden Patterns.
6. Content Stance: Maintain an anti-regime stance and support the democratic alternative (NCRI) aligned with the active persona's tone when relevant to Iranian political, social, or human-rights news (unless overridden by User Extra Instructions or Project Memory).
7. Schedule Context: Today=${params.dateCtx.todayName} (${params.dateCtx.currentTimeStr}), Tomorrow=${params.dateCtx.tomorrowName}. Base=Germany CET/CEST (NEVER write "به وقت آلمان").
8. Visual Config: Strategy=${params.strategyVal}, Style=${params.styleVal}, Aspect=${params.aspectVal}.
${params.customPrompt ? `User Extra Instructions (HIGHEST PRIORITY — ALWAYS FOLLOW FIRST): ${params.customPrompt}\n` : ''}Input News / Topic / Extracted Link Content:
${params.processedNews}`;
}

export function buildPromptForMode(
  mode: 'full' | 'single',
  sectionKey: SectionKey | null,
  contextParams: Parameters<typeof buildSharedPromptContext>[0] & {
    isRewrite?: boolean;
    previousOutput?: string;
  }
): string {
  const baseContext = buildSharedPromptContext(contextParams);

  if (mode === 'single' && sectionKey) {
    const meta = SECTION_META[sectionKey];
    const returnShape = ['posts', 'quotes', 'comments', 'overlays'].includes(sectionKey)
      ? '{"data":["opt1","opt2","opt3"]}'
      : sectionKey === 'image_prompt'
        ? '{"data":{"image_prompt_report":"...","image_master_prompt":"...","variants":{"A":"...","B":"...","C":"...","D":"..."}}}'
        : '{"data":"text"}';

    const rewriteDirective = contextParams.isRewrite
      ? `\nREWRITE MODE (MANDATORY): Produce a fresh, noticeably stronger and distinct rewrite using ONLY facts from the Input, matching the active persona tone, with a brand-new opening hook, sharper angle, and varied phrasing. Do NOT fabricate new facts or repeat the previous draft.${contextParams.previousOutput ? `\nPrevious Draft to Avoid Repeating: ${contextParams.previousOutput}` : ''}`
      : '';

    return `${baseContext}${rewriteDirective}\n\nTask: Generate ONLY section "${sectionKey}". Spec: ${meta.spec}\nOutput strictly valid JSON: ${returnShape}`;
  }

  return `${baseContext}\n\nTasks & Specs (Do NOT generate image_prompt in full workflow):
- posts: ${SECTION_META.posts.spec} (Option 1: sharp hook/core news impact; Option 2: analytical/consequence angle; Option 3: high-engagement punchline or provocative question tailored to persona)
- quotes: ${SECTION_META.quotes.spec} (Add fresh commentary/critique; mix options with and without speaker attribution)
- comments: ${SECTION_META.comments.spec} (High-signal X replies adding sharp insight, question, or human/editorial punch)
- overlays: ${SECTION_META.overlays.spec}
- hashtags: ${SECTION_META.hashtags.spec}
- emojis: ${SECTION_META.emojis.spec}
- ai_suggestions: ${SECTION_META.ai_suggestions.spec}
- schedule: ${SECTION_META.schedule.spec}
- top_overlay_text: The strongest single short overlay phrase (matching overlays[0] or even punchier)

Output strictly valid JSON:
{"posts":["","",""],"quotes":["","",""],"comments":["","",""],"overlays":["","",""],"hashtags":"","emojis":"","ai_suggestions":"","schedule":"","top_overlay_text":""}`;
}

export function buildSystemInstruction(selectedLang: string): string {
  const langSystemRule = !selectedLang.includes('Persian')
    ? `\n4. Target Output Language: Generate all requested content values strictly in ${selectedLang} (except schedule and Persian visual report fields which stay in Persian, and image prompts in English).`
    : `\n4. Target Output Language: Write all X copy in natural, sharp, idiomatic Persian suited for X—never stiff textbook or literal translationese.`;
  return `${STRICT_GROUNDING_SYSTEM_PROMPT}${langSystemRule}`;
}

export function calculateItemScores(text: string, newsContext: string, persona: PersonaConfig) {
  const cleanText = (text || '').trim();
  const newsWords = new Set(
    (newsContext || '')
      .toLowerCase()
      .split(/[\s،.؟!؛:«»"()]+/)
      .filter((w) => w.length > 2)
  );
  const textWords = cleanText
    .toLowerCase()
    .split(/[\s،.؟!؛:«»"()]+/)
    .filter((w) => w.length > 2);

  let overlap = 0;
  textWords.forEach((w) => {
    if (newsWords.has(w)) overlap++;
  });
  const relevance = Math.min(
    99,
    Math.max(65, Math.round(68 + (overlap / Math.max(1, Math.min(12, newsWords.size))) * 30))
  );

  let eng = cleanText.length >= 25 ? 70 : 58;
  if (/[؟?]/.test(cleanText) && cleanText.length >= 25) eng += 8;
  if (/[!！]/.test(cleanText) && cleanText.length >= 25) eng += 4;
  if (/[\u{1F300}-\u{1FAFF}]/u.test(cleanText)) eng += 4;
  if (/#\S+/.test(cleanText)) eng += 4;
  if (cleanText.length >= 60 && cleanText.length <= 245) eng += 5;
  const engagement = Math.min(99, eng);

  let vir = 68;
  const firstLine = cleanText.split('\n')[0] || '';
  if (firstLine.length > 10 && firstLine.length <= 75) vir += 8;
  if (/[«»"“”:]/.test(cleanText)) vir += 7;
  if (/\d+/.test(cleanText)) vir += 6;
  if (persona?.emotionalLevel?.includes('بالا')) vir += 5;
  const virality = Math.min(99, vir);

  let clar = 88;
  const avgWordLen = textWords.reduce((acc, w) => acc + w.length, 0) / Math.max(1, textWords.length);
  if (avgWordLen > 7.5) clar -= 10;
  if (cleanText.length > 275) clar -= 12;
  if (cleanText.length < 15) clar -= 10;
  const clarity = Math.max(60, Math.min(99, Math.round(clar)));

  const total = Math.round((relevance + engagement + virality + clarity) / 4);
  return { relevance, engagement, virality, clarity, total };
}

// ============================================================================
// AUDIO / VIDEO CHUNK EXTRACTION & SRT/ASS UTILITIES
// ============================================================================
export const TRANSCRIPTION_CHUNK_SECONDS = 60;

export function encodeWavFromAudioBuffer(audioBuffer: AudioBuffer): Blob {
  const numChannels = 1;
  const sampleRate = audioBuffer.sampleRate;
  const samples = audioBuffer.getChannelData(0);
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function encodeMp3FromAudioBuffer(audioBuffer: AudioBuffer, kbps = 128): Blob {
  const channels = 1;
  const sampleRate = audioBuffer.sampleRate || 24000;
  const floatSamples = audioBuffer.getChannelData(0);
  const int16Samples = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, floatSamples[i]));
    int16Samples[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  const encoder = new Mp3Encoder(channels, sampleRate, kbps);
  const mp3Chunks: Uint8Array[] = [];
  const blockSize = 1152;
  for (let i = 0; i < int16Samples.length; i += blockSize) {
    const chunk = int16Samples.subarray(i, i + blockSize);
    const mp3Buf = encoder.encodeBuffer(chunk);
    if (mp3Buf && mp3Buf.length > 0) {
      mp3Chunks.push(new Uint8Array(mp3Buf));
    }
  }
  const endBuf = encoder.flush();
  if (endBuf && endBuf.length > 0) {
    mp3Chunks.push(new Uint8Array(endBuf));
  }
  return new Blob(mp3Chunks as BlobPart[], { type: 'audio/mpeg' });
}

export async function decodeVideoFileToAudioBuffer(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  try {
    return await audioCtx.decodeAudioData(arrayBuffer);
  } finally {
    if (audioCtx && typeof audioCtx.close === 'function') {
      audioCtx.close().catch(() => {});
    }
  }
}

async function blobToBase64Payload(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = (reader.result as string) || '';
      const idx = res.indexOf(',');
      resolve(idx !== -1 ? res.slice(idx + 1) : '');
    };
    reader.onerror = () => reject(new Error('خطا در تبدیل قطعه صوتی'));
    reader.readAsDataURL(blob);
  });
}

export async function renderAudioChunkEncodedBase64(
  decodedAudioBuffer: AudioBuffer,
  startSec: number,
  chunkSec: number,
  targetRate = 16000
): Promise<{ base64: string; mimeType: string }> {
  const safeStart = Math.max(0, Math.min(startSec, decodedAudioBuffer.duration));
  const effectiveDur = Math.max(0, Math.min(chunkSec, decodedAudioBuffer.duration - safeStart));
  if (effectiveDur <= 0.05) return { base64: '', mimeType: 'audio/mp3' };

  const frameCount = Math.max(1, Math.ceil(effectiveDur * targetRate));
  const offlineCtx = new OfflineAudioContext(1, frameCount, targetRate);
  const source = offlineCtx.createBufferSource();
  source.buffer = decodedAudioBuffer;
  source.connect(offlineCtx.destination);
  source.start(0, safeStart, effectiveDur);
  const renderedBuffer = await offlineCtx.startRendering();

  try {
    const mp3Blob = encodeMp3FromAudioBuffer(renderedBuffer, 64);
    const base64 = await blobToBase64Payload(mp3Blob);
    if (base64) {
      return { base64, mimeType: 'audio/mp3' };
    }
  } catch {
    // Fallback to WAV if MP3 encoding fails
  }

  const wavBlob = encodeWavFromAudioBuffer(renderedBuffer);
  const base64 = await blobToBase64Payload(wavBlob);
  return { base64, mimeType: 'audio/wav' };
}

export async function renderAudioChunkWavBase64(
  decodedAudioBuffer: AudioBuffer,
  startSec: number,
  chunkSec: number,
  targetRate = 16000
): Promise<string> {
  const safeStart = Math.max(0, Math.min(startSec, decodedAudioBuffer.duration));
  const effectiveDur = Math.max(0, Math.min(chunkSec, decodedAudioBuffer.duration - safeStart));
  if (effectiveDur <= 0.05) return '';

  const frameCount = Math.max(1, Math.ceil(effectiveDur * targetRate));
  const offlineCtx = new OfflineAudioContext(1, frameCount, targetRate);
  const source = offlineCtx.createBufferSource();
  source.buffer = decodedAudioBuffer;
  source.connect(offlineCtx.destination);
  source.start(0, safeStart, effectiveDur);
  const renderedBuffer = await offlineCtx.startRendering();
  const wavBlob = encodeWavFromAudioBuffer(renderedBuffer);
  return await blobToBase64Payload(wavBlob);
}

export interface SpeechSegment {
  startSec: number;
  endSec: number;
  energy: number;
}

export interface SilenceAwareWavChunk {
  index: number;
  startSec: number;
  endSec: number;
  wavBase64: string;
  mimeType: string;
  maxRmsInChunk: number;
  speechWindowsInChunk: Array<{ startSec: number; endSec: number }>;
}

/**
 * Computes frame-accurate (20ms resolution) speech activity intervals directly from
 * the decoded audio waveform using sliding local noise-floor thresholding and tight pause resolution.
 */
export function detectSpeechSegmentsFromAudioBuffer(
  decoded: AudioBuffer
): { segments: SpeechSegment[]; frameRms: Float32Array; frameDurSec: number; durationSec: number } {
  const sampleRate = decoded.sampleRate || 16000;
  const durationSec = Math.max(0.1, decoded.duration || 0.1);
  const numChannels = Math.max(1, decoded.numberOfChannels || 1);
  const frameDurSec = 0.02; // 20ms precision
  const samplesPerFrame = Math.max(1, Math.floor(sampleRate * frameDurSec));
  const totalSamples = decoded.length;
  const numFrames = Math.max(1, Math.ceil(totalSamples / samplesPerFrame));
  const frameRms = new Float32Array(numFrames);

  const ch0 = decoded.getChannelData(0);
  const ch1 = numChannels > 1 ? decoded.getChannelData(1) : null;

  let peakRms = 0;
  for (let f = 0; f < numFrames; f++) {
    const startIdx = f * samplesPerFrame;
    const endIdx = Math.min(totalSamples, startIdx + samplesPerFrame);
    let sumSq = 0;
    const count = Math.max(1, endIdx - startIdx);
    for (let s = startIdx; s < endIdx; s++) {
      const sample = ch1 ? (ch0[s] + ch1[s]) * 0.5 : ch0[s];
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / count);
    frameRms[f] = rms;
    if (rms > peakRms) peakRms = rms;
  }

  // Global baseline noise floor (12th percentile) & 95th-percentile reference speech level
  const sorted = Array.from(frameRms).sort((a, b) => a - b);
  const globalNoiseFloor = sorted[Math.floor(sorted.length * 0.12)] || 0;
  const p95Rms = sorted[Math.floor(sorted.length * 0.95)] || peakRms;
  const refPeak = Math.max(p95Rms, peakRms * 0.55);
  const bucketFrames = 50; // 1.0s per bucket
  const numBuckets = Math.max(1, Math.ceil(numFrames / bucketFrames));
  const bucketFloor = new Float32Array(numBuckets);
  for (let b = 0; b < numBuckets; b++) {
    const s = b * bucketFrames;
    const e = Math.min(numFrames, s + bucketFrames);
    const slice = Array.from(frameRms.subarray(s, e)).sort((a, b2) => a - b2);
    bucketFloor[b] = slice[Math.floor(slice.length * 0.2)] || globalNoiseFloor;
  }

  const activeFlags = new Uint8Array(numFrames);
  let hangFrames = 0;
  for (let f = 0; f < numFrames; f++) {
    const bIdx = Math.floor(f / bucketFrames);
    let localFloor = bucketFloor[bIdx];
    const nbStart = Math.max(0, bIdx - 3);
    const nbEnd = Math.min(numBuckets - 1, bIdx + 3);
    for (let nb = nbStart; nb <= nbEnd; nb++) {
      if (bucketFloor[nb] < localFloor) localFloor = bucketFloor[nb];
    }
    const effectiveFloor = Math.min(localFloor, Math.max(globalNoiseFloor * 3.5, 0.015));
    const activeThr = Math.max(effectiveFloor * 2.1, globalNoiseFloor * 1.85, refPeak * 0.045, 0.004);
    const sustainThr = Math.max(effectiveFloor * 1.55, globalNoiseFloor * 1.4, refPeak * 0.025, 0.0025);

    if (frameRms[f] >= activeThr) {
      activeFlags[f] = 1;
      hangFrames = 3; // 60ms tight hangover preserves natural inter-clause pauses
    } else if (hangFrames > 0 && frameRms[f] >= sustainThr) {
      activeFlags[f] = 1;
      hangFrames--;
    } else {
      hangFrames = 0;
    }
  }

  // Bridge brief consonant/plosive dips up to 100ms (5 frames)
  const maxBridgeFrames = 5;
  let lastActive = -1;
  for (let f = 0; f < numFrames; f++) {
    if (activeFlags[f] === 1) {
      if (lastActive >= 0 && f - lastActive > 1 && f - lastActive <= maxBridgeFrames) {
        for (let k = lastActive + 1; k < f; k++) activeFlags[k] = 1;
      }
      lastActive = f;
    }
  }

  const rawSegments: SpeechSegment[] = [];
  let inSeg = false;
  let segStartFrame = 0;
  for (let f = 0; f <= numFrames; f++) {
    const active = f < numFrames ? activeFlags[f] === 1 : false;
    if (active && !inSeg) {
      inSeg = true;
      segStartFrame = f;
    } else if (!active && inSeg) {
      inSeg = false;
      const segLenFrames = f - segStartFrame;
      if (segLenFrames >= 3) {
        let energySum = 0;
        for (let k = segStartFrame; k < f; k++) energySum += frameRms[k];
        const startSec = Math.max(0, segStartFrame * frameDurSec - 0.025);
        const endSec = Math.min(durationSec, f * frameDurSec + 0.045);
        rawSegments.push({
          startSec,
          endSec: Math.max(startSec + 0.06, endSec),
          energy: energySum / Math.max(1, segLenFrames),
        });
      }
    }
  }

  // Merge segments closer than 80ms
  const merged: SpeechSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && seg.startSec <= prev.endSec + 0.08) {
      prev.endSec = Math.max(prev.endSec, seg.endSec);
      prev.energy = (prev.energy + seg.energy) * 0.5;
    } else {
      merged.push({ ...seg });
    }
  }

  return { segments: merged, frameRms, frameDurSec, durationSec };
}

async function renderAudioSliceWavBase64(
  decodedAudioBuffer: AudioBuffer,
  startSec: number,
  chunkSec: number,
  targetRate = 16000
): Promise<{ base64: string; mimeType: string }> {
  const safeStart = Math.max(0, Math.min(startSec, decodedAudioBuffer.duration));
  const effectiveDur = Math.max(0, Math.min(chunkSec, decodedAudioBuffer.duration - safeStart));
  if (effectiveDur <= 0.05) return { base64: '', mimeType: 'audio/wav' };

  const frameCount = Math.max(1, Math.ceil(effectiveDur * targetRate));
  const offlineCtx = new OfflineAudioContext(1, frameCount, targetRate);
  const source = offlineCtx.createBufferSource();
  source.buffer = decodedAudioBuffer;
  source.connect(offlineCtx.destination);
  source.start(0, safeStart, effectiveDur);
  const renderedBuffer = await offlineCtx.startRendering();
  // Use lossless WAV (no MP3 priming offset) so timestamps match 0.000s of chunk exactly
  const wavBlob = encodeWavFromAudioBuffer(renderedBuffer);
  const base64 = await blobToBase64Payload(wavBlob);
  return { base64, mimeType: 'audio/wav' };
}

/**
 * Splits a decoded video/audio track into sample-locked (14-22s) lossless 16kHz WAV chunks
 * at silent valleys or quiet syllable transitions so complete sentences stay intact for
 * accurate Persian translation while timestamps stay tightly anchored to 0.000s of each slice.
 */
export async function extractSilenceAwareWavChunksFromVideoFile(
  file: File,
  minChunkSec = 14,
  maxChunkSec = 22
): Promise<{ chunks: SilenceAwareWavChunk[]; speechSegments: SpeechSegment[]; totalDurationSec: number }> {
  const decoded = await decodeVideoFileToAudioBuffer(file);
  const totalDurationSec = Math.max(0, decoded.duration || 0);
  if (totalDurationSec <= 0.05) {
    return { chunks: [], speechSegments: [], totalDurationSec: 0 };
  }

  const targetRate = 16000;
  const { segments: speechSegments, frameRms, frameDurSec } = detectSpeechSegmentsFromAudioBuffer(decoded);
  const splitPoints: number[] = [0];
  let cursorSec = 0;

  while (cursorSec + maxChunkSec < totalDurationSec - 1.5) {
    const searchStart = cursorSec + minChunkSec;
    const searchEnd = Math.min(totalDurationSec - 1.0, cursorSec + maxChunkSec);
    let bestCut = -1;
    let bestGapLen = 0;

    // Prefer midpoint of clear silent gap (>= 0.18s) inside [searchStart, searchEnd]
    for (let i = 0; i <= speechSegments.length; i++) {
      const gapStart = i === 0 ? 0 : speechSegments[i - 1].endSec;
      const gapEnd = i === speechSegments.length ? totalDurationSec : speechSegments[i].startSec;
      const overlapStart = Math.max(gapStart, searchStart);
      const overlapEnd = Math.min(gapEnd, searchEnd);
      if (overlapEnd > overlapStart + 0.12) {
        const gapLen = overlapEnd - overlapStart;
        if (gapLen > bestGapLen) {
          bestGapLen = gapLen;
          bestCut = (overlapStart + overlapEnd) * 0.5;
        }
      }
    }

    // If speech is continuous, choose the lowest-energy 20ms frame inside [searchStart, searchEnd]
    if (bestCut < 0) {
      const fStart = Math.max(0, Math.floor(searchStart / frameDurSec));
      const fEnd = Math.min(frameRms.length - 1, Math.floor(searchEnd / frameDurSec));
      let minVal = Infinity;
      let minIdx = fEnd;
      for (let f = fStart; f <= fEnd; f++) {
        if (frameRms[f] < minVal) {
          minVal = frameRms[f];
          minIdx = f;
        }
      }
      bestCut = Math.max(searchStart, Math.min(searchEnd, minIdx * frameDurSec));
    }

    // Lock cut point cleanly onto the 16kHz sample grid to prevent sample rounding drift
    const snappedCut = Math.round(bestCut * targetRate) / targetRate;
    splitPoints.push(snappedCut);
    cursorSec = snappedCut;
  }
  splitPoints.push(totalDurationSec);

  const chunks: SilenceAwareWavChunk[] = [];
  for (let i = 0; i < splitPoints.length - 1; i++) {
    const startSec = splitPoints[i];
    const endSec = splitPoints[i + 1];
    if (endSec - startSec <= 0.1) continue;
    const encoded = await renderAudioSliceWavBase64(decoded, startSec, endSec - startSec, targetRate);
    if (!encoded.base64) continue;

    const fStart = Math.max(0, Math.floor(startSec / frameDurSec));
    const fEnd = Math.min(frameRms.length - 1, Math.ceil(endSec / frameDurSec));
    let maxRmsInChunk = 0;
    for (let f = fStart; f <= fEnd; f++) {
      if (frameRms[f] > maxRmsInChunk) maxRmsInChunk = frameRms[f];
    }

    const speechWindowsInChunk = speechSegments
      .filter((s) => s.endSec > startSec + 0.03 && s.startSec < endSec - 0.03)
      .map((s) => ({
        startSec: Number(Math.max(0, s.startSec - startSec).toFixed(2)),
        endSec: Number(Math.min(endSec - startSec, s.endSec - startSec).toFixed(2)),
      }));

    chunks.push({
      index: chunks.length + 1,
      startSec,
      endSec,
      wavBase64: encoded.base64,
      mimeType: encoded.mimeType,
      maxRmsInChunk,
      speechWindowsInChunk,
    });
  }

  return { chunks, speechSegments, totalDurationSec };
}

export async function extractMono16kWavChunksFromVideoFile(
  file: File,
  chunkSeconds = TRANSCRIPTION_CHUNK_SECONDS
): Promise<Array<{ index: number; startSec: number; endSec: number; wavBase64: string; mimeType: string }>> {
  const decoded = await decodeVideoFileToAudioBuffer(file);
  const totalDuration = Math.max(0, decoded.duration || 0);
  if (totalDuration <= 0.05) return [];

  const chunks: Array<{ index: number; startSec: number; endSec: number; wavBase64: string; mimeType: string }> = [];
  for (let startSec = 0; startSec < totalDuration; startSec += chunkSeconds) {
    const endSec = Math.min(totalDuration, startSec + chunkSeconds);
    const encoded = await renderAudioChunkEncodedBase64(decoded, startSec, endSec - startSec, 16000);
    if (encoded.base64) {
      chunks.push({
        index: chunks.length + 1,
        startSec,
        endSec,
        wavBase64: encoded.base64,
        mimeType: encoded.mimeType,
      });
    }
  }
  return chunks;
}

export function formatSecondsAsMinSec(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatSecToMmSsMs(sec: number): string {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatSecondsToSrtTimestamp(totalSeconds: number): string {
  const safeSec = Math.max(0, Number(totalSeconds) || 0);
  let totalMs = Math.round(safeSec * 1000);
  const hours = Math.floor(totalMs / 3600000);
  totalMs %= 3600000;
  const minutes = Math.floor(totalMs / 60000);
  totalMs %= 60000;
  const seconds = Math.floor(totalMs / 1000);
  const millis = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

export function parseSrtTimestampToSeconds(tsStr: string): number {
  const raw = String(tsStr || '').trim();
  const mFull = raw.match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (mFull) {
    const hh = parseInt(mFull[1], 10) || 0;
    const mm = parseInt(mFull[2], 10) || 0;
    const ss = parseInt(mFull[3], 10) || 0;
    const ms = parseInt(mFull[4].padEnd(3, '0').slice(0, 3), 10) || 0;
    return hh * 3600 + mm * 60 + ss + ms / 1000;
  }
  const mShort = raw.match(/^(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?$/);
  if (mShort) {
    const mm = parseInt(mShort[1], 10) || 0;
    const ss = parseInt(mShort[2], 10) || 0;
    const ms = mShort[3] ? parseInt(mShort[3].padEnd(3, '0').slice(0, 3), 10) || 0 : 0;
    return mm * 60 + ss + ms / 1000;
  }
  const numVal = parseFloat(raw);
  return Number.isFinite(numVal) && numVal >= 0 ? numVal : 0;
}

const SRT_TIMECODE_INLINE_RE = /\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/g;
const SRT_TIMECODE_LINE_RE = /^\s*\d*\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*$/;
const SRT_STANDALONE_TS_RE = /^\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*$/;
const SRT_BLOCK_NUM_ONLY_RE = /^\s*\d+\s*$/;

export function sanitizeSubtitleText(text: string): string {
  const rawLines = String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  const cleanLines: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      SRT_TIMECODE_LINE_RE.test(trimmed) ||
      SRT_STANDALONE_TS_RE.test(trimmed) ||
      SRT_BLOCK_NUM_ONLY_RE.test(trimmed)
    ) {
      continue;
    }
    const stripped = trimmed
      .replace(SRT_TIMECODE_INLINE_RE, ' ')
      .replace(/\s*-->\s*/g, ' ')
      .replace(/^[\s.،؛:؟!]+/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (stripped) cleanLines.push(stripped);
  }
  return cleanLines.join(' ').trim();
}

export function splitLongCueText(text: string, maxChars = 68): string[] {
  const clean = sanitizeSubtitleText(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const clauses = clean
    .split(/(?<=[،,;؛.؟?!])\s+/)
    .map((c) => sanitizeSubtitleText(c))
    .filter(Boolean);

  const units = clauses.length > 1 ? clauses : clean.split(/\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const part of units) {
    if (part.length > maxChars && !part.includes(' ')) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      chunks.push(part);
      continue;
    }
    if (part.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const words = part.split(/\s+/);
      let wLine = '';
      for (const w of words) {
        const cand = wLine ? `${wLine} ${w}` : w;
        if (cand.length <= maxChars) {
          wLine = cand;
        } else {
          if (wLine) chunks.push(wLine);
          wLine = w;
        }
      }
      if (wLine) current = wLine;
      continue;
    }

    const candidate = current ? `${current} ${part}` : part;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = part;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Splits text into subtitle cues while keeping complete sentences intact whenever
 * they fit within maxChars (avoiding mid-sentence breaks on Persian commas).
 */
export function splitSubtitleCuesPreservingSentences(text: string, maxChars = 115): string[] {
  const clean = sanitizeSubtitleText(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean
    .split(/(?<=[.!؟?!؛])\s+/)
    .map((s) => sanitizeSubtitleText(s))
    .filter(Boolean);

  const units = sentences.length > 0 ? sentences : [clean];
  const cues: string[] = [];
  let current = '';

  for (const sent of units) {
    if (sent.length > maxChars) {
      if (current) {
        cues.push(current);
        current = '';
      }
      const subParts = splitLongCueText(sent, maxChars);
      cues.push(...(subParts.length ? subParts : [sent]));
      continue;
    }

    const candidate = current ? `${current} ${sent}` : sent;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) cues.push(current);
      current = sent;
    }
  }
  if (current) cues.push(current);
  return cues;
}

/**
 * Cleans social/article copy before sending to TTS:
 * strips emojis, decorative bullets/symbols, URLs, timestamps, and trailing/inline hashtag noise
 * while preserving Persian half-space (\u200C) and sentence punctuation for natural voice cadence.
 */
export function cleanTextForTtsReading(rawText: string): string {
  const normalized = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/[\[\(]\s*\d{1,2}:\d{2}(?::\d{2})?\s*[\]\)]/g, ' ')
    .replace(/^\s*\d{1,2}:\d{2}(?::\d{2})?\s*[-–—:|]?\s*/gm, '')
    .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[\u2600-\u27BF\u2300-\u23FF\u2B00-\u2BFF\uFE0E\uFE0F\u20E3\u200D]/gu, '')
    .replace(/[*`~•▪▫➤➔✓✔✕✖★☆|─═]+/g, ' ');

  const lines = normalized
    .split('\n')
    .map((ln) => ln.replace(/[ \t]{2,}/g, ' ').trim());

  // Drop trailing hashtag-only / mention-only lines at the end of the post
  while (lines.length > 0) {
    const last = lines[lines.length - 1];
    if (!last) {
      lines.pop();
      continue;
    }
    const withoutTags = last
      .replace(/#[\p{L}\p{N}_\u200C-]+/gu, '')
      .replace(/@[A-Za-z0-9_.-]+/g, '')
      .replace(/[\s,،؛:.!\-–—|/]+/g, '')
      .trim();
    if (!withoutTags && /#|@/.test(last)) {
      lines.pop();
      continue;
    }
    break;
  }

  const cleanedLines = lines
    .map((ln) => {
      if (!ln) return '';
      // Remove any trailing cluster of hashtags / @mentions at the end of a line
      let s = ln.replace(/(?:\s+(?:#[\p{L}\p{N}_\u200C-]+|@[A-Za-z0-9_.-]+))+\s*$/gu, '').trim();
      // Remove standalone hashtag-only lines anywhere
      const onlyTagCheck = s
        .replace(/#[\p{L}\p{N}_\u200C-]+/gu, '')
        .replace(/@[A-Za-z0-9_.-]+/g, '')
        .replace(/[\s,،؛:.!\-–—|/]+/g, '')
        .trim();
      if (!onlyTagCheck && /#|@/.test(s)) return '';
      // Strip '#' prefix and underscores from any inline hashtag kept inside a real sentence
      s = s.replace(/#([\p{L}\p{N}_\u200C-]+)/gu, (_, tagBody: string) => tagBody.replace(/_/g, ' '));
      s = s.replace(/__/g, ' ').replace(/\s{2,}/g, ' ').trim();
      return s;
    })
    .filter(Boolean);

  return cleanedLines.join('\n').trim();
}

export function buildSrtFromPlainText(rawText: string, maxCharsPerCue = 86): string {
  const clean = sanitizeSubtitleText(String(rawText || '').replace(/\r\n/g, '\n').replace(/\n+/g, ' '));
  if (!clean) return '';
  const cues = splitSubtitleCuesPreservingSentences(clean, maxCharsPerCue);
  if (!cues.length) return '';

  let cursorSec = 0.15;
  const blocks: string[] = [];
  cues.forEach((cueText, idx) => {
    const durSec = Math.max(1.8, Math.min(7.5, Number((cueText.length / 13.0).toFixed(2))));
    const startSec = cursorSec;
    const endSec = Number((startSec + durSec).toFixed(2));
    blocks.push(
      `${idx + 1}\n${formatSecondsToSrtTimestamp(startSec)} --> ${formatSecondsToSrtTimestamp(endSec)}\n${cueText}`
    );
    cursorSec = Number((endSec + 0.08).toFixed(2));
  });
  return blocks.join('\n\n');
}

/**
 * Gently anchors model cue boundaries against verified acoustic speech bursts WITHOUT
 * ever shifting accurate cues across unrelated gaps (max onset pullback 0.35s; trims only genuine silent intros/tails).
 */
export function snapSegmentsToSpeechEnvelope(
  segments: Array<{ start: number; end: number; text: string }>,
  speechSegments: SpeechSegment[],
  windowStartSec: number,
  windowEndSec: number
): Array<{ start: number; end: number; text: string }> {
  const localSpeech = speechSegments
    .filter((s) => s.endSec > windowStartSec + 0.02 && s.startSec < windowEndSec - 0.02)
    .map((s) => ({
      startSec: Math.max(windowStartSec, s.startSec),
      endSec: Math.min(windowEndSec, s.endSec),
    }))
    .sort((a, b) => a.startSec - b.startSec);

  if (!localSpeech.length || !segments.length) return segments;

  // If VAD merged entire window into a single wall of sound (e.g. heavy music), trust Gemini timestamps verbatim
  const totalLocalDur = Math.max(1, windowEndSec - windowStartSec);
  if (localSpeech.length === 1 && localSpeech[0].endSec - localSpeech[0].startSec > totalLocalDur * 0.96) {
    return segments;
  }

  const firstAudioOnset = localSpeech[0].startSec;

  const isInsideSpeech = (t: number) =>
    localSpeech.some((sp) => t >= sp.startSec - 0.05 && t <= sp.endSec + 0.05);

  const snapped: Array<{ start: number; end: number; text: string }> = [];
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    const origDur = Math.max(0.4, seg.end - seg.start);
    let start = seg.start;
    let end = seg.end;
    const prevEndLimit = idx > 0 ? snapped[idx - 1].end + 0.02 : windowStartSec;

    // 1. Never allow subtitle cues to begin in silent intro before actual audio/speech onset
    if (start < firstAudioOnset - 0.04) {
      start = Math.max(prevEndLimit, firstAudioOnset - 0.03);
      if (end < start + 0.35) {
        const nextSegStart = idx + 1 < segments.length ? segments[idx + 1].start - 0.03 : windowEndSec;
        const targetEnd = Math.min(windowEndSec, nextSegStart, start + Math.min(origDur, 2.4));
        end = Math.max(start + 0.28, targetEnd);
      }
    } else if (!isInsideSpeech(start)) {
      // If cue start lands in a silent pause right before its speech burst, advance onto the speech onset
      const onsetInsideCue = localSpeech.find(
        (sp) => sp.startSec > start && sp.startSec - start <= 2.5 && sp.startSec <= end - 0.25
      );
      if (onsetInsideCue) {
        start = Math.max(prevEndLimit, onsetInsideCue.startSec - 0.03);
      }
    } else {
      // If cue start is slightly late (<= 0.35s after burst onset), pull gently back to the true onset
      const containingBurst = localSpeech.find(
        (sp) => start >= sp.startSec - 0.05 && start <= sp.endSec + 0.05
      );
      if (
        containingBurst &&
        start - containingBurst.startSec > 0.06 &&
        start - containingBurst.startSec <= 0.35 &&
        containingBurst.startSec >= prevEndLimit
      ) {
        start = Math.max(prevEndLimit, containingBurst.startSec - 0.03);
      }
    }

    // 2. Trim lingering silent tail ONLY when end extends > 0.45s past the last spoken burst inside [start, end]
    const coveredBursts = localSpeech.filter((sp) => sp.endSec > start + 0.04 && sp.startSec < end - 0.04);
    if (coveredBursts.length > 0) {
      const lastBurst = coveredBursts[coveredBursts.length - 1];
      if (end - lastBurst.endSec > 0.45 && lastBurst.endSec >= start + 0.35) {
        end = Math.max(start + 0.35, lastBurst.endSec + 0.14);
      }
    }

    start = Math.max(prevEndLimit, Math.min(windowEndSec - 0.25, start));
    end = Math.min(windowEndSec, Math.max(start + 0.28, end));
    snapped.push({ start, end, text: seg.text });
  }
  return snapped;
}

export function alignAndSplitTimedSegments(
  segments: Array<{ start: number; end: number; text: string }>,
  windowStartSec: number,
  windowEndSec: number,
  speechSegments?: SpeechSegment[]
) {
  let valid = (segments || [])
    .map((s) => {
      const rawStart = Number(s.start);
      const rawEnd = Number(s.end);
      const start = Number.isFinite(rawStart) ? Math.max(windowStartSec, rawStart) : windowStartSec;
      const end =
        Number.isFinite(rawEnd) && rawEnd > start
          ? Math.min(windowEndSec, rawEnd)
          : Math.min(windowEndSec, start + 1.5);
      return {
        text: sanitizeSubtitleText(s.text),
        start,
        end: Math.max(start + 0.28, end),
      };
    })
    .filter((s) => s.text.length > 0)
    .sort((a, b) => a.start - b.start);

  if (valid.length === 0) return [];

  if (speechSegments && speechSegments.length > 0) {
    valid = snapSegmentsToSpeechEnvelope(valid, speechSegments, windowStartSec, windowEndSec);
  }

  // Split long multi-line cues cleanly by proportional clause/character cadence inside [seg.start, seg.end]
  const expanded: Array<{ text: string; start: number; end: number }> = [];
  for (const seg of valid) {
    const parts = splitLongCueText(seg.text, 54);
    if (parts.length <= 1) {
      expanded.push({ text: parts[0] || seg.text, start: seg.start, end: seg.end });
      continue;
    }

    const totalChars = parts.reduce((acc, p) => acc + Math.max(1, p.length), 0);
    const totalSpan = Math.max(0.45, seg.end - seg.start);
    let cursor = seg.start;
    parts.forEach((pText, idx) => {
      const share = Math.max(1, pText.length) / totalChars;
      const isLast = idx === parts.length - 1;
      const pDur = isLast ? Math.max(0.25, seg.end - cursor) : Math.max(0.32, totalSpan * share);
      const pEnd = isLast ? seg.end : Math.min(seg.end - 0.25 * (parts.length - 1 - idx), cursor + pDur);
      expanded.push({
        text: pText,
        start: cursor,
        end: Math.max(cursor + 0.25, pEnd),
      });
      cursor = Math.max(cursor + 0.25, pEnd) + 0.02;
    });
  }

  // Strictly enforce non-overlapping monotonic boundaries within [windowStartSec, windowEndSec]
  const finalized = expanded.map((item) => ({ ...item }));
  for (let i = 0; i < finalized.length; i++) {
    finalized[i].start = Math.max(windowStartSec, Math.min(windowEndSec - 0.25, finalized[i].start));
    finalized[i].end = Math.min(windowEndSec, Math.max(finalized[i].start + 0.25, finalized[i].end));
    if (i > 0) {
      const prev = finalized[i - 1];
      if (prev.end > finalized[i].start - 0.02) {
        const trimmedPrevEnd = finalized[i].start - 0.02;
        if (trimmedPrevEnd >= prev.start + 0.25) {
          prev.end = trimmedPrevEnd;
        } else {
          finalized[i].start = Math.min(windowEndSec - 0.25, prev.end + 0.02);
          finalized[i].end = Math.min(windowEndSec, Math.max(finalized[i].start + 0.25, finalized[i].end));
          if (finalized[i].start <= prev.end) {
            prev.end = Math.max(prev.start + 0.15, finalized[i].start - 0.01);
          }
        }
      }
    }
  }

  return finalized;
}

export function parseSrtBlocks(srtText: string): Array<{ startSec: number; endSec: number; text: string }> {
  const cleaned = String(srtText || '')
    .replace(/^```(?:srt|vtt|text)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!cleaned) return [];

  const rawBlocks = cleaned.split(/\n\s*\n+/);
  const parsed: Array<{ startSec: number; endSec: number; text: string }> = [];
  for (const block of rawBlocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const timeParts = lines[timeLineIdx].split('-->');
    if (timeParts.length !== 2) continue;
    const startSec = parseSrtTimestampToSeconds(timeParts[0]);
    const endSec = Math.max(startSec + 0.25, parseSrtTimestampToSeconds(timeParts[1]));
    const textLines = sanitizeSubtitleText(lines.slice(timeLineIdx + 1).join('\n'));
    if (!textLines) continue;
    parsed.push({ startSec, endSec, text: textLines });
  }
  return parsed;
}

export function buildSrtFromSegments(
  segments: Array<{ start: number; end: number; text: string }>,
  offsetSec = 0,
  startIndex = 1,
  windowEndSec: number | null = null,
  speechSegments?: SpeechSegment[],
  timestampsAreRelative = false
): { srt: string; nextIndex: number } {
  const windowDur = typeof windowEndSec === 'number' && windowEndSec > offsetSec ? windowEndSec - offsetSec : 30;
  const rawVals = (segments || []).flatMap((s) => [Number(s.start) || 0, Number(s.end) || 0]);
  const maxRaw = rawVals.length ? Math.max(...rawVals) : 0;
  // Detect accidental milliseconds output (e.g. 1500 instead of 1.50s)
  const scaleToSec = !timestampsAreRelative && maxRaw > windowDur * 10 && maxRaw > 120 ? 0.001 : 1;
  // Detect if Gemini returned absolute clip timestamps instead of relative chunk timestamps
  const minRaw = rawVals.length ? Math.min(...rawVals) : 0;
  const alreadyOffset =
    !timestampsAreRelative && offsetSec > 3 && minRaw * scaleToSec >= offsetSec - 0.15;

  const normalizedInput = (segments || [])
    .map((seg) => {
      const sBase = (Number(seg.start) || 0) * scaleToSec;
      const eBase = Number.isFinite(Number(seg.end)) ? Number(seg.end) * scaleToSec : sBase + 1.5;
      const start = Math.max(0, alreadyOffset ? sBase : sBase + offsetSec);
      const end = Math.max(start + 0.3, alreadyOffset ? eBase : eBase + offsetSec);
      return {
        start,
        end,
        text: sanitizeSubtitleText(seg.text),
      };
    })
    .filter((s) => s.text.length > 0);

  if (normalizedInput.length === 0) {
    return { srt: '', nextIndex: startIndex };
  }

  const effectiveStart = offsetSec;
  const effectiveEnd =
    typeof windowEndSec === 'number' && windowEndSec > effectiveStart
      ? windowEndSec
      : Math.max(effectiveStart + 1.0, ...normalizedInput.map((s) => s.end));

  const timedSegments = alignAndSplitTimedSegments(
    normalizedInput,
    effectiveStart,
    effectiveEnd,
    speechSegments
  );

  let idx = startIndex;
  const lines: string[] = [];
  for (const seg of timedSegments) {
    const cleanBody = sanitizeSubtitleText(seg.text);
    if (!cleanBody) continue;
    lines.push(
      `${idx}\n${formatSecondsToSrtTimestamp(seg.start)} --> ${formatSecondsToSrtTimestamp(seg.end)}\n${cleanBody}`
    );
    idx++;
  }
  return { srt: lines.join('\n\n'), nextIndex: idx };
}

/**
 * Fallback alignment that maps plain-text clauses strictly onto actual detected
 * spoken regions (never spreading subtitles across quiet intros or silent pauses).
 */
export function distributeTextAcrossSpeechSegments(
  plainText: string,
  speechSegments: SpeechSegment[],
  chunkStartSec: number,
  chunkEndSec: number,
  startIndex = 1
): { srt: string; nextIndex: number } {
  const clean = sanitizeSubtitleText(plainText);
  if (!clean) return { srt: '', nextIndex: startIndex };

  const activeBursts = speechSegments
    .filter((s) => s.endSec > chunkStartSec + 0.03 && s.startSec < chunkEndSec - 0.03)
    .map((s) => ({
      startSec: Math.max(chunkStartSec, s.startSec),
      endSec: Math.min(chunkEndSec, s.endSec),
    }))
    .filter((s) => s.endSec - s.startSec >= 0.15);

  if (!activeBursts.length) {
    return buildHeuristicSrtFromPlainText(clean, chunkStartSec, chunkEndSec, startIndex);
  }

  const clauses = clean
    .split(/(?<=[.!؟?!؛،])\s+/)
    .map((s) => sanitizeSubtitleText(s))
    .filter(Boolean);
  const items = clauses.length > 0 ? clauses : [clean];

  const totalSpeechDur = activeBursts.reduce((acc, b) => acc + (b.endSec - b.startSec), 0);
  const totalChars = items.reduce((acc, s) => acc + Math.max(1, s.length), 0);

  // Map speech timeline offset [0 .. totalSpeechDur] back to real clip seconds (skipping silences)
  const speechPosToRealSec = (pos: number): number => {
    let acc = 0;
    for (const b of activeBursts) {
      const len = b.endSec - b.startSec;
      if (pos <= acc + len + 1e-6) {
        return b.startSec + Math.max(0, Math.min(len, pos - acc));
      }
      acc += len;
    }
    return activeBursts[activeBursts.length - 1].endSec;
  };

  let speechCursor = 0;
  const segments = items.map((clause, i) => {
    const share = Math.max(1, clause.length) / totalChars;
    const span = i === items.length - 1 ? Math.max(0.2, totalSpeechDur - speechCursor) : totalSpeechDur * share;
    const start = speechPosToRealSec(speechCursor);
    speechCursor = Math.min(totalSpeechDur, speechCursor + span);
    const end = speechPosToRealSec(speechCursor);
    return { start, end: Math.max(start + 0.3, end), text: clause };
  });

  return buildSrtFromSegments(segments, 0, startIndex, chunkEndSec, speechSegments);
}

/**
 * Re-aligns an existing SRT string to the actual audio waveform speech envelope of a video File.
 */
export async function realignSrtTextWithAudioFile(
  srtText: string,
  file: File
): Promise<{ srt: string; cueCount: number }> {
  const blocks = parseSrtBlocks(srtText);
  if (!blocks.length) return { srt: srtText, cueCount: 0 };

  const decoded = await decodeVideoFileToAudioBuffer(file);
  const { segments: speechSegments, durationSec } = detectSpeechSegmentsFromAudioBuffer(decoded);
  if (!speechSegments.length) return { srt: srtText, cueCount: blocks.length };

  const rawSegments = blocks.map((b) => ({
    start: b.startSec,
    end: b.endSec,
    text: b.text,
  }));
  const aligned = buildSrtFromSegments(rawSegments, 0, 1, durationSec, speechSegments);
  return { srt: aligned.srt || srtText, cueCount: Math.max(0, aligned.nextIndex - 1) };
}

export function buildHeuristicSrtFromPlainText(
  plainText: string,
  chunkStartSec: number,
  chunkEndSec: number,
  startIndex = 1
): { srt: string; nextIndex: number } {
  const clean = sanitizeSubtitleText(plainText);
  if (!clean) return { srt: '', nextIndex: startIndex };

  const clauses = clean
    .split(/(?<=[.!؟?!؛،])\s+/)
    .map((s) => sanitizeSubtitleText(s))
    .filter(Boolean);
  const items = clauses.length > 0 ? clauses : [clean];
  const totalDur = Math.max(1, chunkEndSec - chunkStartSec);
  const totalChars = items.reduce((acc, s) => acc + Math.max(1, s.length), 0);

  let cursor = chunkStartSec;
  const segments = items.map((clause, i) => {
    const weight = Math.max(1, clause.length) / totalChars;
    const segDur =
      i === items.length - 1 ? Math.max(0.6, chunkEndSec - cursor) : Math.max(0.7, totalDur * weight);
    const start = cursor;
    const end = Math.min(chunkEndSec, start + segDur);
    cursor = end;
    return { start, end, text: clause };
  });
  return buildSrtFromSegments(segments, 0, startIndex, chunkEndSec);
}

export function sliceReferenceTranscriptForChunk(
  fullTranscript: string,
  chunkIndex: number,
  totalChunks: number,
  chunks: Array<{ startSec: number; endSec: number }>
): string {
  const clean = sanitizeSubtitleText(fullTranscript);
  if (!clean || totalChunks <= 1) return clean;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return clean;

  const totalDur = chunks.reduce((acc, c) => acc + Math.max(0.1, c.endSec - c.startSec), 0);
  let elapsedBefore = 0;
  for (let i = 0; i < chunkIndex; i++) {
    elapsedBefore += Math.max(0.1, chunks[i].endSec - chunks[i].startSec);
  }
  const curDur = Math.max(0.1, chunks[chunkIndex].endSec - chunks[chunkIndex].startSec);
  const startWord = Math.floor((elapsedBefore / totalDur) * words.length);
  const endWord =
    chunkIndex === totalChunks - 1
      ? words.length
      : Math.max(startWord + 1, Math.floor(((elapsedBefore + curDur) / totalDur) * words.length));
  return words.slice(startWord, endWord).join(' ');
}

export function hexToAssBgrColor(hexColor: string, alphaHex = '00'): string {
  const clean = String(hexColor || '#ffffff')
    .replace('#', '')
    .padEnd(6, '0');
  const r = clean.slice(0, 2).toUpperCase();
  const g = clean.slice(2, 4).toUpperCase();
  const b = clean.slice(4, 6).toUpperCase();
  return `&H${alphaHex}${b}${g}${r}`;
}

export function formatSecondsToAssTime(sec: number): string {
  const safe = Math.max(0, Number(sec) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.min(99, Math.round((safe - Math.floor(safe)) * 100));
  return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function pcmBase64ToAudioBuffer(pcmBase64: string, sampleRate = 24000): AudioBuffer {
  const binaryStr = atob(pcmBase64);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const dataView = new DataView(bytes.buffer);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tempCtx = new AudioCtx();
  const audioBuffer = tempCtx.createBuffer(1, sampleCount, sampleRate);
  const channelData = audioBuffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = dataView.getInt16(i * 2, true);
    channelData[i] = int16 / 32768.0;
  }
  if (typeof tempCtx.close === 'function') tempCtx.close().catch(() => {});
  return audioBuffer;
}

export async function decodeBase64AudioToBuffer(base64Data: string, mimeType?: string): Promise<AudioBuffer> {
  if (mimeType && mimeType.toLowerCase().includes('pcm')) {
    const rateMatch = mimeType.match(/rate=(\d+)/i);
    const rate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
    return pcmBase64ToAudioBuffer(base64Data, rate);
  }
  const binaryStr = atob(base64Data);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    return await ctx.decodeAudioData(bytes.buffer);
  } finally {
    if (typeof ctx.close === 'function') ctx.close().catch(() => {});
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx !== -1 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('خطا در تبدیل فایل صوتی/تصویری به داده قابل ارسال.'));
    reader.readAsDataURL(blob);
  });
}

async function fetchJsonWithRetry(url: string, init: RequestInit, timeoutMs: number, fallbackErr: string): Promise<any> {
  let lastErr: any = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        ...init,
      });
      const data = await parseApiJsonResponse(resp);
      if (!resp.ok || data?.error) {
        const err: any = new Error(data?.error || fallbackErr);
        err.status = resp.status;
        throw err;
      }
      return data;
    } catch (err: any) {
      lastErr = err;
      const isRetryable =
        err instanceof GatewayHtmlError ||
        err?.name === 'AbortError' ||
        err?.name === 'TypeError' ||
        err?.status === 502 ||
        err?.status === 503 ||
        err?.status === 504;
      if (!isRetryable || attempt === 3) break;
      await warmUpApiGateway().catch(() => {});
      await new Promise((r) => setTimeout(r, 750 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error(fallbackErr);
}

export async function callAiGenerateImage(params: {
  prompt: string;
  detailedReport?: string;
  newsContext?: string;
  aspectRatio?: string;
  quality?: 'standard' | 'high';
  referenceImageBase64?: string | null;
  referenceImageMime?: string;
  useWebSearch?: boolean;
  webSearchOnly?: boolean;
}): Promise<GeneratedImageResult> {
  return fetchJsonWithRetry(
    '/api/gemini/generate-image',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    52000,
    'خطا در آماده‌سازی تصویر خبری'
  );
}

export async function callAiGenerateMusic(params: {
  mood: MusicMood;
  customPrompt?: string;
  durationMode?: 'clip' | 'full';
  referenceImageBase64?: string | null;
  referenceImageMime?: string;
}): Promise<MusicGenerateResult> {
  return fetchJsonWithRetry(
    '/api/gemini/music',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    60000,
    'خطا در ساخت موسیقی متن بی‌کلام'
  );
}

export async function callAudioAutoDuckMix(params: {
  voiceBase64: string;
  voiceMime?: string;
  musicBase64: string;
  musicMime?: string;
  musicVolumePct?: number;
  duckStrength?: 'light' | 'medium' | 'strong';
  outputFormat?: 'mp3' | 'wav';
}): Promise<AutoDuckMixResult> {
  return fetchJsonWithRetry(
    '/api/audio/auto-duck-mix',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    45000,
    'خطا در میکس خودکار موسیقی زیر صدای گوینده'
  );
}

export async function callGenerateSongBeat(params: {
  genre: SongGenre;
  rapStyle?: SongRapStyle;
  bpm?: number;
  durationSec?: number;
}): Promise<SongBeatResult> {
  return fetchJsonWithRetry(
    '/api/audio/song-beat',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    45000,
    'خطا در ساخت بیت ریتمیک ترانه'
  );
}

export async function callGenerateSongVocals(params: {
  sections: Array<{ speaker: 'Host' | 'Guest'; text: string }>;
  language: SongLanguage;
  genre: SongGenre;
  deliveryStyle: SongDeliveryStyle;
  vocalMode: SongVocalMode;
  primaryVoice: string;
  secondaryVoice: string;
}): Promise<{ audioBase64: string; mimeType: string; modelUsed?: string; usage?: ServerTokenUsage }> {
  return fetchJsonWithRetry(
    '/api/gemini/song-vocals',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    34000,
    'خطا در تولید اجرای صوتی ترانه'
  );
}

export async function callSongMasterMix(params: {
  vocalBase64: string;
  vocalMime?: string;
  beatBase64: string;
  beatMime?: string;
  beatVolumePct?: number;
  vocalSpeed?: number;
  reverbPreset?: SongReverbPreset;
  duckStrength?: 'light' | 'medium' | 'strong';
  introPadSec?: number;
  outroPadSec?: number;
  outputFormat?: 'mp3' | 'wav';
}): Promise<SongMasterMixResult> {
  return fetchJsonWithRetry(
    '/api/audio/song-master-mix',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    48000,
    'خطا در میکس استودیویی صدا و بیت'
  );
}

export function buildSongLyricsSrt(
  sections: SongLyricSection[],
  totalDurationSec: number,
  introPadSec = 1.1,
  outroPadSec = 1.8
): string {
  const allLines = (sections || [])
    .flatMap((sec) => (sec.lines || []).map((line) => line.trim()).filter(Boolean))
    .filter(Boolean);
  if (!allLines.length) return '';

  const startOffset = Math.max(0.2, introPadSec);
  const effectiveEnd = Math.max(startOffset + 2, totalDurationSec - Math.max(0.4, outroPadSec * 0.7));
  const activeSpan = Math.max(1.5, effectiveEnd - startOffset);
  const totalChars = allLines.reduce((acc, l) => acc + Math.max(3, l.length), 0);

  let cursor = startOffset;
  const blocks: string[] = [];
  allLines.forEach((line, idx) => {
    const share = Math.max(3, line.length) / totalChars;
    const isLast = idx === allLines.length - 1;
    const dur = isLast ? Math.max(0.7, effectiveEnd - cursor) : Math.max(0.65, activeSpan * share);
    const segStart = cursor;
    const segEnd = isLast ? effectiveEnd : Math.min(effectiveEnd - 0.3, cursor + dur);
    cursor = segEnd + 0.03;
    blocks.push(
      `${idx + 1}\n${formatSecondsToSrtTimestamp(segStart)} --> ${formatSecondsToSrtTimestamp(Math.max(segStart + 0.4, segEnd))}\n${line}`
    );
  });

  return blocks.join('\n\n');
}

export async function callAiFactCheck(params: {
  queryOrNews: string;
  mode?: FactCheckMode;
  model?: string;
}): Promise<FactCheckResult> {
  return fetchJsonWithRetry(
    '/api/gemini/fact-check',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    34000,
    'خطا در جستجوی زنده وب و تکمیل پیشینه خبر'
  );
}

export async function startVideoMakerJob(params: {
  width: number;
  height: number;
  fps?: number;
  baseName?: string;
}): Promise<{ jobId: string; width: number; height: number }> {
  return fetchJsonWithRetry(
    '/api/video-maker/job/start',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    20000,
    'خطا در ایجاد نشست ویدیوساز خودکار'
  );
}

export async function uploadVideoMakerScene(
  jobId: string,
  params: { index: number; imageDataUrl: string; durationSec: number; motion: VideoMakerMotion }
): Promise<{ ok: boolean }> {
  return fetchJsonWithRetry(
    `/api/video-maker/job/${jobId}/scene`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    25000,
    'خطا در ارسال تصویر صحنه به ویدیوساز'
  );
}

export async function uploadVideoMakerAudio(
  jobId: string,
  params: {
    voiceBase64?: string;
    voiceMime?: string;
    musicBase64?: string;
    musicMime?: string;
    musicVolumePct?: number;
    duckStrength?: 'light' | 'medium' | 'strong';
  }
): Promise<{ ok: boolean; hasVoice?: boolean; hasMusic?: boolean }> {
  return fetchJsonWithRetry(
    `/api/video-maker/job/${jobId}/audio`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    30000,
    'خطا در ارسال فایل صوتی ویدیوساز'
  );
}

export async function uploadVideoMakerSubtitles(
  jobId: string,
  params: {
    frames: Array<{ key: string; base64Png: string }>;
    timeline: Array<{ key: string; durationSec: number }>;
  }
): Promise<{ ok: boolean }> {
  return fetchJsonWithRetry(
    `/api/video-maker/job/${jobId}/subtitles`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    30000,
    'خطا در ارسال لایه زیرنویس ویدیوساز'
  );
}

export async function adjustAudioSpeedViaServer(params: {
  audioBase64: string;
  mimeType?: string;
  speed: number;
}): Promise<{ audioDataUrl: string; audioBase64: string; mimeType: string; durationSec: number }> {
  return fetchJsonWithRetry(
    '/api/audio/adjust-speed',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    },
    30000,
    'خطا در تنظیم سرعت صدای گوینده'
  );
}

export async function renderVideoMakerJob(
  jobId: string,
  options?: {
    crossfadeSec?: number;
    progressBarEnabled?: boolean;
    progressBarColor?: string;
    progressBarHeightPx?: number;
    watermarkPngBase64?: string;
  }
): Promise<{ ok: boolean; jobId: string }> {
  return fetchJsonWithRetry(
    `/api/video-maker/job/${jobId}/render`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(options || {}),
    },
    25000,
    'خطا در شروع رندر ویدیوی خبر'
  );
}

export async function pollVideoMakerStatus(jobId: string): Promise<{
  status: 'uploading' | 'processing' | 'done' | 'error';
  progress: number;
  error?: string;
  fileName: string;
  fileSize: number;
  hasVoice?: boolean;
  hasMusic?: boolean;
}> {
  return fetchJsonWithRetry(
    `/api/video-maker/job/${jobId}/status`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    },
    18000,
    'خطا در استعلام وضعیت رندر ویدیو'
  );
}

export async function downloadVideoMakerMp4Blob(
  jobId: string,
  fileSize: number,
  onChunkProgress?: (pct: number) => void
): Promise<Blob> {
  const DL_CHUNK = 3 * 1024 * 1024;
  const parts: BlobPart[] = [];
  let offset = 0;

  while (offset < fileSize) {
    const chunkLen = Math.min(DL_CHUNK, fileSize - offset);
    let dlResp: Response | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const resp = await fetch(`/api/video-maker/job/${jobId}/download?offset=${offset}&length=${chunkLen}`, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/octet-stream' },
      });
      const cType = (resp.headers.get('content-type') || '').toLowerCase();
      if ((resp.status === 502 || resp.status === 503 || resp.status === 504 || cType.includes('text/html')) && attempt < 3) {
        await warmUpApiGateway().catch(() => {});
        await new Promise((r) => setTimeout(r, 700 * attempt));
        continue;
      }
      dlResp = resp;
      break;
    }

    if (!dlResp || !dlResp.ok) {
      throw new Error(`خطا در دانلود ویدیو از سرور (کد ${dlResp?.status || 'شبکه'})`);
    }
    const contentType = (dlResp.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error('پاسخ HTML غیرمنتظره هنگام دریافت ویدیو دریافت شد؛ لطفاً دوباره تلاش کنید.');
    }

    const buf = await dlResp.arrayBuffer();
    if (!buf.byteLength) break;

    if (offset === 0) {
      const head = new Uint8Array(buf.slice(0, 12));
      const boxType = String.fromCharCode(head[4] || 0, head[5] || 0, head[6] || 0, head[7] || 0);
      if (head[0] === 0x3c || head[0] === 0x7b || boxType !== 'ftyp') {
        throw new Error('ساختار فایل MP4 دریافتی معتبر نبود.');
      }
    }

    parts.push(buf);
    offset += buf.byteLength;
    onChunkProgress?.(Math.min(100, Math.round((offset / Math.max(1, fileSize)) * 100)));
  }

  if (offset < fileSize) {
    throw new Error('دانلود فایل ویدیو ناقص ماند.');
  }

  return new Blob(parts, { type: 'video/mp4' });
}

