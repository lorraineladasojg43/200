import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  EngineGenre,
  EngineRapStyle,
  synthesizeStudioBeatWav,
} from './src/server/songBeatEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function resolveGeminiModelAndConfig(requestedModel?: string) {
  switch (requestedModel) {
    case 'gemini-3.5-flash':
      return { model: 'gemini-3.5-flash', thinkingLevel: undefined, disableThinking: true };
    case 'gemini-flash-lite-latest':
      return { model: 'gemini-flash-lite-latest', thinkingLevel: undefined, disableThinking: false };
    case 'gemini-3.5-flash-lite':
      return { model: 'gemini-3.5-flash-lite', thinkingLevel: undefined, disableThinking: false };
    case 'gemini-4-hydrogen-high':
      return { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MEDIUM, disableThinking: false };
    case 'gemini-4-hydrogen':
    default:
      return { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, disableThinking: false };
  }
}

const modelCooldownUntil = new Map<string, number>();

function isModelOnCooldown(modelName: string): boolean {
  const until = modelCooldownUntil.get(modelName) || 0;
  return Date.now() < until;
}

function markModelCooldown(modelName: string, err: any) {
  const rawMsg = String(err?.message || '');
  if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.toLowerCase().includes('quota')) {
    modelCooldownUntil.set(modelName, Date.now() + 5 * 60 * 1000);
  } else if (rawMsg.includes('404') || rawMsg.includes('NOT_FOUND')) {
    modelCooldownUntil.set(modelName, Date.now() + 60 * 60 * 1000);
  } else if (
    rawMsg.includes('503') ||
    rawMsg.includes('UNAVAILABLE') ||
    rawMsg.toLowerCase().includes('high demand') ||
    rawMsg.includes('مهلت زمانی')
  ) {
    modelCooldownUntil.set(modelName, Date.now() + 12 * 1000);
  }
}

function buildGeminiCandidateList(requestedModel?: string) {
  const primary = resolveGeminiModelAndConfig(requestedModel);
  const all = [
    primary,
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, disableThinking: false },
    { model: 'gemini-3.5-flash', thinkingLevel: undefined, disableThinking: true },
    { model: 'gemini-3.5-flash-lite', thinkingLevel: undefined, disableThinking: false },
  ];

  const deduped: Array<{
    model: string;
    thinkingLevel: ThinkingLevel | undefined;
    disableThinking: boolean;
  }> = [];
  const seen = new Set<string>();
  for (const c of all) {
    const key = `${c.model}:${c.thinkingLevel || 'default'}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(c);
    }
  }

  const healthy = deduped.filter((c) => !isModelOnCooldown(c.model));
  const cooling = deduped.filter((c) => isModelOnCooldown(c.model));
  return [...healthy, ...cooling];
}

function withTimeout<T>(promise: Promise<T>, ms: number, label = 'درخواست'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`مهلت زمانی ${label} به پایان رسید.`));
    }, ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = lower.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

interface ServerTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  isExact: boolean;
}

function extractGeminiUsage(
  response: any,
  fallbackPromptChars = 0,
  fallbackOutputChars = 0
): ServerTokenUsage {
  const meta = response?.usageMetadata;
  const promptTokens = Number(meta?.promptTokenCount || 0);
  const candidatesTokens = Number(meta?.candidatesTokenCount || 0);
  const thoughtsTokens = Number(meta?.thoughtsTokenCount || 0);
  const completionTokens = candidatesTokens + thoughtsTokens;
  const totalTokens = Number(meta?.totalTokenCount || 0) || promptTokens + completionTokens;

  if (totalTokens > 0) {
    return {
      promptTokens,
      completionTokens,
      totalTokens,
      isExact: true,
    };
  }

  const estIn = Math.max(1, Math.ceil(fallbackPromptChars / 4));
  const estOut = Math.max(1, Math.ceil(fallbackOutputChars / 4));
  return {
    promptTokens: estIn,
    completionTokens: estOut,
    totalTokens: estIn + estOut,
    isExact: false,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  let googleSearchToolCooldownUntil = 0;

  app.get('/api/health', (_req, res) => {
    return res.json({ ok: true, ts: Date.now() });
  });

  const formatGeminiUpstreamError = (err: any, defaultMsg: string): string => {
    const rawMsg = String(err?.message || '');
    if (
      rawMsg.includes('503') ||
      rawMsg.includes('UNAVAILABLE') ||
      rawMsg.toLowerCase().includes('high demand')
    ) {
      return 'سرویس مدل هوش مصنوعی جمینای موقتاً با ترافیک بسیار بالا روبه‌روست (کد 503). لطفاً چند لحظه دیگر دوباره تلاش کنید.';
    }
    if (
      rawMsg.includes('429') ||
      rawMsg.includes('RESOURCE_EXHAUSTED') ||
      rawMsg.toLowerCase().includes('quota')
    ) {
      return 'سهمیه درخواست مدل‌های جمینای موقتاً تکمیل شده است (کد 429). لطفاً دقایقی دیگر تلاش کنید یا کلید دارای اعتبار را در Settings > Secrets بررسی نمایید.';
    }
    if (
      rawMsg.includes('API_KEY_INVALID') ||
      rawMsg.includes('PERMISSION_DENIED') ||
      rawMsg.includes('403')
    ) {
      return 'کلید API جمینای معتبر نیست یا دسترسی ندارد. لطفاً Settings > Secrets را بررسی کنید.';
    }
    if (rawMsg.includes('مهلت زمانی')) {
      return `${rawMsg} لطفاً دوباره تلاش کنید یا حجم ورودی را کمتر نمایید.`;
    }
    return rawMsg || defaultMsg;
  };

  app.post('/api/gemini/generate', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است. لطفاً در Settings > Secrets مقدار GEMINI_API_KEY را بررسی کنید.' });
      }

      const { model, systemInstruction, parts, responseMimeType, useWebSearch = false } = req.body || {};
      if (!Array.isArray(parts) || parts.length === 0) {
        return res.status(400).json({ error: 'ورودی پرامپت نامعتبر است.' });
      }

      const normalizedParts = parts.map((p: any) => {
        if (p?.inlineData?.data) {
          return {
            inlineData: {
              mimeType: p.inlineData.mimeType || 'image/jpeg',
              data: p.inlineData.data,
            },
          };
        }
        if (p?.inline_data?.data) {
          return {
            inlineData: {
              mimeType: p.inline_data.mime_type || 'image/jpeg',
              data: p.inline_data.data,
            },
          };
        }
        return { text: String(p?.text ?? '') };
      });

      const promptChars = normalizedParts.reduce(
        (acc: number, p: any) => acc + (typeof p.text === 'string' ? p.text.length : 500),
        0
      );

      const candidates = buildGeminiCandidateList(model);

      let lastErr: any = null;
      const startTimeMs = Date.now();
      const HARD_DEADLINE_MS = 24000;

      for (let idx = 0; idx < candidates.length; idx++) {
        const candidate = candidates[idx];
        const elapsedMs = Date.now() - startTimeMs;
        const remainingMs = HARD_DEADLINE_MS - elapsedMs;
        if (remainingMs < 3500) break;

        const baseConfig: Record<string, any> = {};
        if (systemInstruction) {
          baseConfig.systemInstruction = String(systemInstruction);
        }
        if (responseMimeType) {
          baseConfig.responseMimeType = String(responseMimeType);
        }
        if (candidate.thinkingLevel) {
          baseConfig.thinkingConfig = { thinkingLevel: candidate.thinkingLevel };
        } else if (candidate.disableThinking) {
          baseConfig.thinkingConfig = { thinkingBudget: 0 };
        }

        const allowSearchTool =
          Boolean(useWebSearch) &&
          !responseMimeType &&
          Date.now() >= googleSearchToolCooldownUntil &&
          candidate.model.startsWith('gemini-');

        if (allowSearchTool) {
          try {
            const searchConfig: Record<string, any> = {
              ...baseConfig,
              tools: [{ googleSearch: {} }],
            };
            const searchTimeoutMs = Math.min(12500, remainingMs);
            const searchResponse = await withTimeout(
              ai.models.generateContent({
                model: candidate.model,
                contents: { parts: normalizedParts },
                config: searchConfig,
              }),
              searchTimeoutMs,
              `${candidate.model}-search`
            );
            const searchText = searchResponse.text ?? '';
            if (searchText.trim()) {
              const rawChunks = searchResponse.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
              const seenUri = new Set<string>();
              const sources: Array<{ title: string; uri: string }> = [];
              for (const ch of rawChunks) {
                const uri = ch?.web?.uri;
                if (uri && !seenUri.has(uri)) {
                  seenUri.add(uri);
                  sources.push({ title: String(ch?.web?.title || uri), uri: String(uri) });
                }
              }
              const usage = extractGeminiUsage(searchResponse, promptChars, searchText.length);
              return res.json({ text: searchText, modelUsed: candidate.model, usage, sources });
            }
          } catch (searchErr: any) {
            const sMsg = String(searchErr?.message || '');
            if (
              sMsg.includes('429') ||
              sMsg.includes('RESOURCE_EXHAUSTED') ||
              sMsg.includes('403') ||
              sMsg.includes('PERMISSION_DENIED') ||
              sMsg.toLowerCase().includes('quota')
            ) {
              googleSearchToolCooldownUntil = Date.now() + 5 * 60 * 1000;
            }
            // Fall through smoothly to standard generation without tools on the remaining deadline
          }
        }

        const remAfterSearch = HARD_DEADLINE_MS - (Date.now() - startTimeMs);
        if (remAfterSearch < 3000) break;

        try {
          const stepTimeoutMs = Math.min(13500, remAfterSearch);
          const response = await withTimeout(
            ai.models.generateContent({
              model: candidate.model,
              contents: { parts: normalizedParts },
              config: baseConfig,
            }),
            stepTimeoutMs,
            candidate.model
          );

          const text = response.text ?? '';
          if (!text.trim()) {
            throw new Error('پاسخ خالی از مدل دریافت شد.');
          }
          const usage = extractGeminiUsage(response, promptChars, text.length);
          return res.json({ text, modelUsed: candidate.model, usage });
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(candidate.model, err);
        }
      }

      return res.status(502).json({
        error: formatGeminiUpstreamError(lastErr, 'خطا در ارتباط با سرویس Gemini.'),
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطای داخلی سرور در پردازش Gemini.',
      });
    }
  });

  app.post('/api/gemini/transcribe', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است. لطفاً در Settings > Secrets مقدار GEMINI_API_KEY را بررسی کنید.' });
      }

      const { wavBase64, mimeType, prompt, responseMimeType } = req.body || {};
      if (!wavBase64 || typeof wavBase64 !== 'string') {
        return res.status(400).json({ error: 'داده صوتی ارسال نشده است.' });
      }

      const audioPart = {
        inlineData: {
          mimeType: mimeType || 'audio/wav',
          data: wavBase64,
        },
      };
      const promptText = String(prompt || 'Transcribe this audio accurately in Persian.');
      const isPlainTranscriptMode = !responseMimeType;

      // Fast, verified multimodal models first (avoid multi-minute hangs from gemini-3.1-flash-lite / slow flash)
      const baseModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.5-flash'];
      const modelsToTry = [
        ...baseModels.filter((m) => !isModelOnCooldown(m)),
        ...baseModels.filter((m) => isModelOnCooldown(m)),
      ];

      const strictVerbatimSystemRule =
        'You are a forensic audio transcriber and Iranian Persian translator. Follow these rules WITHOUT EXCEPTION:\n' +
        '1. If the spoken audio is Persian (فارسی): transcribe WORD-FOR-WORD (کلمه به کلمه) EXACTLY what is audibly spoken. NEVER paraphrase, reword, summarize, or replace ANY spoken word, month, date, slogan, name, or historical/political event (e.g., if spoken "قیام دی‌ماه", keep "قیام دی‌ماه" verbatim — NEVER substitute another event name).\n' +
        '2. If the spoken audio is in ANY non-Persian language (English, French, Arabic, German, etc.): extract the exact original spoken words accurately AND translate EVERY spoken sentence into fluent, grammatical Iranian Persian with ZERO Latin/English words and ZERO Pinglish phonetic spellings.\n' +
        '3. Output ONLY speech actually heard in the audio clip.';

      let lastErr: any = null;
      const tStart = Date.now();
      for (const m of modelsToTry) {
        const remaining = 23500 - (Date.now() - tStart);
        if (remaining < 3500) break;
        try {
          const config: Record<string, any> = {
            systemInstruction: strictVerbatimSystemRule,
          };
          if (!m.startsWith('gemini-4-')) {
            config.temperature = 0;
          }

          let stagePrompt = promptText;
          if (isPlainTranscriptMode) {
            config.responseMimeType = 'application/json';
            config.responseSchema = {
              type: Type.OBJECT,
              properties: {
                detectedLanguage: { type: Type.STRING },
                spokenTranscript: { type: Type.STRING },
                persianTranscript: { type: Type.STRING },
              },
              required: ['detectedLanguage', 'spokenTranscript', 'persianTranscript'],
            };
            stagePrompt =
              `Listen strictly to EVERY spoken word in this audio clip from start to finish.\n` +
              `Return valid JSON with:\n` +
              `- "detectedLanguage": "fa" if Persian, "en" if English, or ISO language code ("ar","fr","de","mixed","other").\n` +
              `- "spokenTranscript": the EXACT verbatim transcript in the audio's original spoken language.\n` +
              `- "persianTranscript":\n` +
              `   * If "detectedLanguage" is "fa": exact word-for-word (کلمه به کلمه) verbatim Persian matching "spokenTranscript" without changing any name, month, date, or event.\n` +
              `   * If "detectedLanguage" is non-Persian: pure, fluent, accurate grammatical Iranian Persian translation of EVERY spoken sentence (ZERO Latin/English words, ZERO Pinglish phonetic spellings).`;
          } else {
            config.responseMimeType = String(responseMimeType);
            if (String(responseMimeType).toLowerCase() === 'application/json') {
              config.responseSchema = {
                type: Type.OBJECT,
                properties: {
                  cues: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        start: { type: Type.NUMBER },
                        end: { type: Type.NUMBER },
                        text: { type: Type.STRING },
                      },
                      required: ['start', 'end', 'text'],
                    },
                  },
                },
                required: ['cues'],
              };
            }
          }

          if (m === 'gemini-4-hydrogen') {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const response = await withTimeout(
            ai.models.generateContent({
              model: m,
              contents: { parts: [audioPart, { text: stagePrompt }] },
              config,
            }),
            Math.min(12500, remaining),
            m
          );

          const rawText = (response.text ?? '').trim();
          if (!rawText) continue;

          if (isPlainTranscriptMode) {
            let parsed: any = null;
            try {
              parsed = JSON.parse(
                rawText
                  .replace(/^```(?:json)?\s*/i, '')
                  .replace(/\s*```$/i, '')
                  .trim()
              );
            } catch {
              parsed = null;
            }

            if (parsed && (parsed.spokenTranscript || parsed.persianTranscript)) {
              const lang = String(parsed.detectedLanguage || '').trim().toLowerCase();
              const isPersianAudio = lang === 'fa' || lang === 'fas' || lang === 'persian' || lang === 'farsi';
              const spoken = String(parsed.spokenTranscript || '').trim();
              let persian = String(parsed.persianTranscript || '').trim();

              const needsFullTranslation =
                !isPersianAudio || (/[A-Za-z]{2,}/.test(spoken) && !/[\u0600-\u06FF]/.test(spoken));
              const hasLatinInPersian = /[A-Za-z]{2,}/.test(persian);

              if (needsFullTranslation && spoken) {
                try {
                  const transResp = await withTimeout(
                    ai.models.generateContent({
                      model: 'gemini-3.5-flash-lite',
                      contents:
                        `Translate the entire spoken transcript below accurately, completely, and faithfully into pure, fluent, grammatical Iranian Persian (فارسی).\n` +
                        `STRICT RULES:\n` +
                        `1. Translate EVERY single sentence without omitting or summarizing anything.\n` +
                        `2. Output ZERO English/Latin words ([A-Za-z]).\n` +
                        `3. Output ZERO phonetic Pinglish transliterations (e.g. NEVER write "مدیکال کیر" or "اوور کرود" or "د لارجست شیر"; use natural Persian meaning like "مراقبت‌های پزشکی", "ازدحام بیش از حد", "بیشترین سهم").\n` +
                        `4. Preserve exact numbers, dates, months, and proper names faithfully.\n` +
                        `5. Return ONLY the clean Persian translation text.\n\n` +
                        `Original transcript (${lang || 'non-Persian'}):\n${spoken}`,
                      config: { temperature: 0 },
                    }),
                    8500,
                    'transcript_translate'
                  );
                  const translated = (transResp.text ?? '').trim();
                  if (translated) {
                    persian = translated;
                  }
                } catch {
                  // Keep stage-1 Persian translation if Stage 2 fails
                }
              } else if (hasLatinInPersian) {
                try {
                  const repairResp = await withTimeout(
                    ai.models.generateContent({
                      model: 'gemini-3.5-flash-lite',
                      contents:
                        `Translate ONLY any leftover English/Latin words inside this Persian transcript into standard Persian while keeping ALL original Persian words, names, months, dates, and events 100% verbatim untouched:\n\n${persian}`,
                      config: { temperature: 0 },
                    }),
                    7000,
                    'transcript_repair_latin'
                  );
                  const repaired = (repairResp.text ?? '').trim();
                  if (repaired) persian = repaired;
                } catch {
                  // Keep original
                }
              }

              let finalOut =
                isPersianAudio && spoken && !/[A-Za-z]/.test(spoken) && /[\u0600-\u06FF]/.test(spoken)
                  ? spoken
                  : persian || spoken;

              if (/[A-Za-z]{2,}/.test(finalOut) && /[\u0600-\u06FF]/.test(finalOut)) {
                finalOut = finalOut.replace(/\b[A-Za-z]+\b/g, ' ').replace(/\s{2,}/g, ' ').trim();
              }

              if (finalOut) {
                const usage = extractGeminiUsage(response, stagePrompt.length + 1200, finalOut.length);
                return res.json({ text: finalOut, modelUsed: m, usage });
              }
            }
          }

          const usage = extractGeminiUsage(response, stagePrompt.length + 1200, rawText.length);
          return res.json({ text: rawText, modelUsed: m, usage });
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(m, err);
        }
      }

      const rawMsg = String(lastErr?.message || '');
      let friendlyErr = rawMsg || 'خطا در پیاده‌سازی صدای ویدیو.';
      if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.toLowerCase().includes('quota')) {
        friendlyErr = 'سهمیه درخواست مدل‌های جمینای موقتاً تکمیل شده است (کد 429). لطفاً دقایقی دیگر تلاش کنید یا کلید دارای اعتبار را در Settings > Secrets بررسی کنید.';
      } else if (rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('403')) {
        friendlyErr = 'کلید API جمینای معتبر نیست یا دسترسی ندارد. لطفاً Settings > Secrets را بررسی کنید.';
      }

      return res.status(502).json({
        error: friendlyErr,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطای داخلی در پیاده‌سازی صدا.',
      });
    }
  });

  app.post('/api/gemini/subtitle-chunk', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const { wavBase64, mimeType, chunkDurationSec, speechHints } = req.body || {};
      if (!wavBase64 || typeof wavBase64 !== 'string') {
        return res.status(400).json({ error: 'داده صوتی بخش زیرنویس ارسال نشده است.' });
      }

      const durSec = Math.max(0.5, Number(chunkDurationSec) || 18);
      const audioPart = {
        inlineData: {
          mimeType: mimeType || 'audio/wav',
          data: wavBase64,
        },
      };

      const stage1Prompt =
        `Analyze this ${durSec.toFixed(2)}-second audio clip (from 0.00s to ${durSec.toFixed(2)}s).` +
        (speechHints ? ` Acoustic activity hints: ${String(speechHints)}.` : '') +
        `\nReturn strictly valid JSON with "detectedLanguage" ("fa" for Persian, "en" for English, or ISO code like "ar","fr","de","mixed") and "cues".\n` +
        `Break ALL spoken speech across the entire clip into tight, well-paced subtitle cues (ideally 1.2s–3.5s each, max ~9 words per cue, matching exact voice onset "start" and voice pause/end "end" in seconds).\n` +
        `CRITICAL TIMING RULE: Do NOT start cue 1 at 0.00s if there is silence, pause, music, or room noise before the first spoken word. Start cue 1 strictly at the exact second when the first audible voice/speech actually begins!\n` +
        `For EACH cue return:\n` +
        `- "start": exact start time in seconds when speech begins (number >= 0)\n` +
        `- "end": exact end time in seconds (number <= ${durSec.toFixed(2)})\n` +
        `- "spokenText": exact verbatim words heard in the audio in the ORIGINAL spoken language.\n` +
        `- "persianText":\n` +
        `   * If spoken in Persian ("fa"): 100% verbatim WORD-FOR-WORD Persian ("کلمه به کلمه") matching "spokenText" — NEVER paraphrase or swap any noun, month, date, slogan, name, or historical event (e.g., if spoken "قیام دی‌ماه", write "قیام دی‌ماه", NEVER substitute another event name).\n` +
        `   * If spoken in ANY non-Persian language: pure, fluent, idiomatic Iranian Persian translation with ZERO Latin/English letters and ZERO phonetic Pinglish spellings (never write English words like "medical care" phonetically as "مدیکال کیر" or leave English words like "and" / "subjecting them").`;

      const stage1SystemInstruction =
        'You are a precision audio-to-Persian subtitle engine.\n' +
        '1. Align "start" and "end" tightly to when each spoken clause actually begins and ends in the audio. NEVER anchor cue 1 at 0.00s when an intro pause/silence or non-speech sound precedes the speaker.\n' +
        '2. Never drop opening, soft, or closing spoken sentences.\n' +
        '3. If Persian speech: output strict word-for-word Persian without altering names, months, dates, or events.\n' +
        '4. If non-Persian speech: output ONLY authentic Iranian Persian in "persianText" (zero Latin words, zero Pinglish phonetic transliterations).';

      const baseModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.5-flash'];
      const modelsToTry = [
        ...baseModels.filter((m) => !isModelOnCooldown(m)),
        ...baseModels.filter((m) => isModelOnCooldown(m)),
      ];

      let rawStage1: any = null;
      let modelUsed = 'gemini-3.5-flash-lite';
      let stage1Resp: any = null;
      let lastErr: any = null;
      const tStart = Date.now();

      for (const m of modelsToTry) {
        const remaining = 24000 - (Date.now() - tStart);
        if (remaining < 3500) break;
        try {
          const config: Record<string, any> = {
            systemInstruction: stage1SystemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedLanguage: { type: Type.STRING },
                cues: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      start: { type: Type.NUMBER },
                      end: { type: Type.NUMBER },
                      spokenText: { type: Type.STRING },
                      persianText: { type: Type.STRING },
                    },
                    required: ['start', 'end', 'spokenText', 'persianText'],
                  },
                },
              },
              required: ['detectedLanguage', 'cues'],
            },
          };
          if (!m.startsWith('gemini-4-')) {
            config.temperature = 0;
          } else if (m === 'gemini-4-hydrogen') {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const response = await withTimeout(
            ai.models.generateContent({
              model: m,
              contents: { parts: [audioPart, { text: stage1Prompt }] },
              config,
            }),
            Math.min(12000, remaining),
            m
          );

          const rawTxt = (response.text ?? '').trim();
          if (!rawTxt) continue;
          const cleaned = rawTxt
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const parsed = JSON.parse(cleaned);
          if (parsed && Array.isArray(parsed.cues)) {
            rawStage1 = parsed;
            modelUsed = m;
            stage1Resp = response;
            break;
          }
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(m, err);
        }
      }

      if (!rawStage1) {
        const rawMsg = String(lastErr?.message || '');
        return res.status(502).json({ error: rawMsg || 'خطا در تحلیل صدای زیرنویس.' });
      }

      const detectedLang = String(rawStage1.detectedLanguage || '').trim().toLowerCase();
      const isPersianAudio =
        detectedLang === 'fa' || detectedLang === 'fas' || detectedLang === 'persian' || detectedLang === 'farsi';

      type RawCue = { idx: number; start: number; end: number; spokenText: string; persianText: string };
      const normalizedCues: RawCue[] = (rawStage1.cues || [])
        .map((c: any, idx: number) => {
          const s = Math.max(0, Math.min(durSec - 0.15, Number(c?.start) || 0));
          const eRaw = Number(c?.end);
          const e = Math.min(durSec, Math.max(s + 0.25, Number.isFinite(eRaw) ? eRaw : s + 1.5));
          return {
            idx,
            start: Number(s.toFixed(3)),
            end: Number(e.toFixed(3)),
            spokenText: String(c?.spokenText || '').trim(),
            persianText: String(c?.persianText || '').trim(),
          };
        })
        .filter((c: RawCue) => c.spokenText.length > 0 || c.persianText.length > 0);

      // Stage 2:
      // - For NON-PERSIAN audio: always run a fast full-chunk context translation & anti-Pinglish pass (~400ms)
      //   over spokenText so fragmented clauses translate cleanly into idiomatic Iranian Persian without Latin or Pinglish.
      // - For PERSIAN audio: keep spoken Persian 100% verbatim; only translate stray Latin tokens if any leaked in.
      const hasLatinInPersian = normalizedCues.some((c) => /[A-Za-z]{2,}/.test(c.persianText));
      const hasMissingPersian = normalizedCues.some((c) => !c.persianText && c.spokenText.length > 0);
      const nonPersianNeedsFullPolish =
        normalizedCues.length > 0 && (!isPersianAudio || normalizedCues.some((c) => /[A-Za-z]{2,}/.test(c.spokenText) && !/[\u0600-\u06FF]/.test(c.spokenText)));

      if (nonPersianNeedsFullPolish || hasLatinInPersian || hasMissingPersian) {
        try {
          const repairPrompt = nonPersianNeedsFullPolish
            ? `You are a master English/Foreign-to-Persian subtitle translator.
Below are consecutive timed subtitle cues from ONE continuous audio segment.
Read ALL cues together to understand the full sentence grammar, then produce a pure, fluent, idiomatic Iranian Persian translation for EACH cue "idx" matching its exact spoken meaning.
STRICT RULES:
1. Keep exact 1-to-1 cue count and "idx" alignment so every subtitle line still matches its spoken clause timing.
2. Output ZERO English/Latin letters ([A-Za-z]). Translate every English word (including "and", "or", acronyms, names/titles contextually into Persian script if needed).
3. Output ZERO phonetic Pinglish transliterations (NEVER write phrases like "مدیکال کیر", "اوور کرود", "د لارجست شیر", "سابجکتینگ" — always translate into real Persian meaning like "مراقبت‌های پزشکی", "ازدحام بیش از حد", "بیشترین سهم").
4. Preserve all factual numbers, months, dates, and names accurately without inventing anything.

Input cues JSON:
${JSON.stringify(normalizedCues.map((c) => ({ idx: c.idx, spokenText: c.spokenText, draftPersian: c.persianText })))}`
            : `Repair ONLY cues that contain untranslated Latin letters ([A-Za-z]) by translating just those foreign words into standard Persian while keeping ALL existing spoken Persian words, names, months, dates, and historical events 100% verbatim untouched:
${JSON.stringify(normalizedCues.map((c) => ({ idx: c.idx, persianText: c.persianText })))}`;

          const repairResp = await withTimeout(
            ai.models.generateContent({
              model: 'gemini-3.5-flash-lite',
              contents: repairPrompt,
              config: {
                temperature: 0,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    cues: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          idx: { type: Type.INTEGER },
                          persianText: { type: Type.STRING },
                        },
                        required: ['idx', 'persianText'],
                      },
                    },
                  },
                  required: ['cues'],
                },
              },
            }),
            8000,
            'subtitle_repair'
          );

          const repRaw = (repairResp.text ?? '')
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const repJson = JSON.parse(repRaw);
          if (repJson && Array.isArray(repJson.cues)) {
            const byIdx = new Map<number, string>();
            for (const rc of repJson.cues) {
              const p = String(rc?.persianText || '').trim();
              if (typeof rc?.idx === 'number' && p) {
                byIdx.set(rc.idx, p);
              }
            }
            for (const c of normalizedCues) {
              const fixed = byIdx.get(c.idx);
              if (fixed) {
                c.persianText = fixed;
              }
            }
          }
        } catch {
          // Keep stage 1 cues if optional Stage 2 cleanup times out
        }
      }

      const finalCues = normalizedCues
        .map((c) => {
          // For clean Persian speech without Latin tokens, prefer exact spoken/persian Persian text
          let txt = (c.persianText || c.spokenText || '').trim();
          if (isPersianAudio && c.spokenText && !/[A-Za-z]/.test(c.spokenText) && /[\u0600-\u06FF]/.test(c.spokenText)) {
            txt = c.spokenText;
          }
          // Last-resort guard: remove isolated leftover Latin words if Persian text already exists alongside them
          if (/[A-Za-z]{2,}/.test(txt) && /[\u0600-\u06FF]/.test(txt)) {
            txt = txt.replace(/\b[A-Za-z]+\b/g, ' ').replace(/\s{2,}/g, ' ').trim();
          }
          return {
            start: c.start,
            end: c.end,
            text: txt,
          };
        })
        .filter((c) => c.text.length > 0);

      const usage = extractGeminiUsage(
        stage1Resp,
        stage1Prompt.length + 1200,
        finalCues.map((c) => c.text).join(' ').length
      );

      return res.json({
        detectedLanguage: detectedLang || 'fa',
        cues: finalCues,
        modelUsed,
        usage,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطای داخلی در تولید زیرنویس.',
      });
    }
  });

  app.post('/api/gemini/tts', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const { text, voiceName, style } = req.body || {};
      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'متن گفتار خالی است.' });
      }

      const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Zephyr']);
      const safeVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';

      const styleDescriptions: Record<string, string> = {
        natural: 'Natural, fluent, clear Iranian Persian speaker',
        news: 'Formal, authoritative, clear Iranian Persian broadcast news anchor',
        emotional: 'Warm, empathetic, heartfelt Iranian Persian storyteller',
        epic: 'Strong, determined, inspiring Iranian Persian narrator',
        calm: 'Calm, smooth, articulate Iranian Persian podcast host',
      };
      const speechStyle = styleDescriptions[String(style || 'natural')] || styleDescriptions.natural;

      const stripEmojisAndHashtagsForTts = (raw: string): string => {
        const noEmoji = raw
          .replace(/\r\n/g, '\n')
          .replace(/\r/g, '\n')
          .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
          .replace(/[\[\(]\s*\d{1,2}:\d{2}(?::\d{2})?\s*[\]\)]/g, ' ')
          .replace(/^\s*\d{1,2}:\d{2}(?::\d{2})?\s*[-–—:|]?\s*/gm, '')
          .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '')
          .replace(/\p{Extended_Pictographic}/gu, '')
          .replace(/[\u2600-\u27BF\u2300-\u23FF\u2B00-\u2BFF\uFE0E\uFE0F\u20E3\u200D]/gu, '')
          .replace(/[*`~•▪▫➤➔✓✔✕✖★☆|─═]+/g, ' ');
        const lines = noEmoji.split('\n').map((ln) => ln.replace(/[ \t]{2,}/g, ' ').trim());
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
        return lines
          .map((ln) => {
            if (!ln) return '';
            let s = ln.replace(/(?:\s+(?:#[\p{L}\p{N}_\u200C-]+|@[A-Za-z0-9_.-]+))+\s*$/gu, '').trim();
            const onlyTags = s
              .replace(/#[\p{L}\p{N}_\u200C-]+/gu, '')
              .replace(/@[A-Za-z0-9_.-]+/g, '')
              .replace(/[\s,،؛:.!\-–—|/]+/g, '')
              .trim();
            if (!onlyTags && /#|@/.test(s)) return '';
            s = s.replace(/#([\p{L}\p{N}_\u200C-]+)/gu, (_, b: string) => b.replace(/_/g, ' '));
            return s.replace(/__/g, ' ').replace(/\s{2,}/g, ' ').trim();
          })
          .filter(Boolean)
          .join('\n')
          .trim();
      };

      const trimmedText = stripEmojisAndHashtagsForTts(text.trim()) || text.trim();
      const ttsBaseModels = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
      const ttsCandidates = [
        ...ttsBaseModels.filter((m) => !isModelOnCooldown(m)),
        ...ttsBaseModels.filter((m) => isModelOnCooldown(m)),
      ];

      let lastTtsErr: any = null;
      for (const ttsModel of ttsCandidates) {
        try {
          const response = await withTimeout(
            ttsAi.models.generateContent({
              model: ttsModel,
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: trimmedText,
                      speechMetadata: {
                        style: speechStyle,
                      },
                    } as any,
                  ],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: safeVoice,
                    },
                  },
                },
              },
            }),
            20000,
            ttsModel
          );

          const parts = response.candidates?.[0]?.content?.parts || [];
          const audioPart = parts.find((p: any) => p?.inlineData?.data);
          if (!audioPart?.inlineData?.data) {
            lastTtsErr = new Error('خروجی صوتی از سرویس TTS دریافت نشد.');
            continue;
          }

          const usage = extractGeminiUsage(response, trimmedText.length, trimmedText.length * 3);
          return res.json({
            audioBase64: audioPart.inlineData.data,
            mimeType: audioPart.inlineData.mimeType || 'audio/wav',
            modelUsed: ttsModel,
            usage,
          });
        } catch (err: any) {
          lastTtsErr = err;
          markModelCooldown(ttsModel, err);
        }
      }

      return res.status(502).json({
        error: formatGeminiUpstreamError(lastTtsErr, 'خطا در سرویس تولید گفتار فارسی.'),
      });
    } catch (err: any) {
      return res.status(502).json({
        error: formatGeminiUpstreamError(err, 'خطا در سرویس تولید گفتار فارسی.'),
      });
    }
  });

  app.post('/api/gemini/podcast', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const { turns, hostVoice, guestVoice, style, speakerMode, tone } = req.body || {};
      if (!Array.isArray(turns) || turns.length === 0) {
        return res.status(400).json({ error: 'دیالوگ‌های پادکست خالی است.' });
      }

      const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Zephyr']);
      const safeHostVoice = allowedVoices.has(hostVoice) ? hostVoice : 'Puck';
      const safeGuestVoice = allowedVoices.has(guestVoice) ? guestVoice : 'Kore';

      const roleMap: Record<string, { host: string; guest: string }> = {
        deep_dive: {
          host: 'Iranian Persian podcast co-host unpacking key connections',
          guest: 'Iranian Persian co-host building on ideas conversationally',
        },
        brief: {
          host: 'Iranian Persian audio briefing narrator delivering core takeaways',
          guest: 'Iranian Persian co-briefing commentator',
        },
        critique: {
          host: 'Iranian Persian reviewer evaluating evidence thoughtfully',
          guest: 'Iranian Persian constructive critic offering perspective',
        },
        debate: {
          host: 'Iranian Persian debater presenting Perspective A',
          guest: 'Iranian Persian debater presenting counter-perspective B',
        },
        solo_analysis: {
          host: 'Iranian Persian senior analyst delivering a cohesive solo monologue',
          guest: 'Iranian Persian analyst',
        },
        news_solo: {
          host: 'Iranian Persian TV/radio broadcast news anchor',
          guest: 'Iranian Persian broadcast co-anchor',
        },
        news_duo: {
          host: 'Iranian Persian studio lead news anchor',
          guest: 'Iranian Persian studio co-anchor',
        },
        narrative_doc: {
          host: 'Iranian Persian documentary storyteller',
          guest: 'Iranian Persian documentary co-narrator',
        },
        news_analysis: {
          host: 'Iranian Persian news podcast co-host',
          guest: 'Iranian Persian analytical co-host',
        },
        documentary: {
          host: 'Iranian Persian documentary storyteller',
          guest: 'Iranian Persian narrator',
        },
        short_reel: {
          host: 'Iranian Persian social media host',
          guest: 'Iranian Persian co-host',
        },
      };

      const toneMap: Record<string, string> = {
        natural: 'Natural, fluent, clear and engaging vocal delivery',
        news: 'Formal, authoritative, serious and crisp broadcast vocal delivery',
        emotional: 'Warm, heartfelt, empathetic and expressive emotional vocal delivery',
        epic: 'Strong, dramatic, decisive and inspiring high-impact vocal delivery',
        calm: 'Calm, measured, unhurried and smooth podcast vocal delivery',
      };

      const rolePair = roleMap[String(style || 'deep_dive')] || roleMap.deep_dive;
      const defaultToneForStyle =
        style === 'news_solo' || style === 'news_duo' ? 'news' : 'natural';
      const toneDesc = toneMap[String(tone || defaultToneForStyle)] || toneMap.natural;
      const pairStyle = {
        host: `${toneDesc}, speaking as an ${rolePair.host}`,
        guest: `${toneDesc}, speaking as an ${rolePair.guest}`,
      };

      const cleanTurns = turns
        .filter((t: any) => typeof t?.text === 'string' && t.text.trim())
        .slice(0, 28);

      if (!cleanTurns.length) {
        return res.status(400).json({ error: 'متن معتبری برای ساخت صوت ارسال نشده است.' });
      }

      const totalChars = cleanTurns.reduce((acc: number, t: any) => acc + t.text.trim().length, 0);
      const hasGuestTurn = cleanTurns.some((t: any) => t.speaker === 'Guest');
      const hasHostTurn = cleanTurns.some((t: any) => t.speaker !== 'Guest');
      const useSolo = speakerMode === 'solo' || !(hasHostTurn && hasGuestTurn);

      let response: any;
      if (useSolo) {
        const soloParts = cleanTurns.map((t: any) => ({
          text: t.text.trim(),
          speechMetadata: {
            style: pairStyle.host,
          },
        })) as any[];

        response = await ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-tts',
          contents: [
            {
              role: 'user',
              parts: soloParts,
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: safeHostVoice },
              },
            },
          },
        });
      } else {
        const dualParts = cleanTurns.map((t: any) => {
          const speakerId = t.speaker === 'Guest' ? 'Guest' : 'Host';
          return {
            text: `${speakerId}: ${t.text.trim()}`,
            speechMetadata: {
              speaker: speakerId,
              style: speakerId === 'Host' ? pairStyle.host : pairStyle.guest,
            },
          } as any;
        });

        response = await ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-tts',
          contents: [
            {
              role: 'user',
              parts: dualParts,
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              multiSpeakerVoiceConfig: {
                speakerVoiceConfigs: [
                  {
                    speaker: 'Host',
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: safeHostVoice },
                    },
                  },
                  {
                    speaker: 'Guest',
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: safeGuestVoice },
                    },
                  },
                ],
              },
            },
          },
        });
      }

      const respParts = response.candidates?.[0]?.content?.parts || [];
      const audioPart = respParts.find((p: any) => p?.inlineData?.data);
      if (!audioPart?.inlineData?.data) {
        return res.status(502).json({ error: 'خروجی صوتی پادکست از سرویس جمینای دریافت نشد.' });
      }

      const usage = extractGeminiUsage(response, totalChars, totalChars * 3);
      return res.json({
        audioBase64: audioPart.inlineData.data,
        mimeType: audioPart.inlineData.mimeType || 'audio/wav',
        modelUsed: 'gemini-3.8-flash-tts',
        usage,
      });
    } catch (err: any) {
      return res.status(502).json({
        error: err?.message || 'خطا در تولید صوت با جمینای.',
      });
    }
  });


  const extractRawTextFromUrl = async (rawUrl: string) => {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('پروتکل لینک معتبر نیست.');
    }
    if (isBlockedHostname(parsed.hostname)) {
      throw new Error('دسترسی به این آدرس مجاز نیست.');
    }

    const decodeEntities = (str: string) =>
      str
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&zwnj;/gi, '\u200c')
        .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec) || 32));

    // Special handling for X / Twitter status URLs (since x.com returns JS shell to plain fetch)
    const xMatch = parsed.href.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
    if (xMatch) {
      const [, handle, statusId] = xMatch;
      try {
        const fxResp = await withTimeout(
          fetch(`https://api.fxtwitter.com/${handle}/status/${statusId}`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; XContentStudio/1.0)', Accept: 'application/json' },
          }),
          7000,
          'fxtwitter'
        );
        if (fxResp.ok) {
          const fxJson: any = await fxResp.json();
          const tw = fxJson?.tweet;
          if (tw?.text || tw?.article?.preview_text) {
            const authorLabel = tw.author?.name ? `${tw.author.name} (@${tw.author.screen_name || handle})` : `@${handle}`;
            const quoteText = tw.quote?.text
              ? `\nQuoted Post (${tw.quote.author?.screen_name || ''}):\n${tw.quote.text}`
              : '';
            const articleText = tw.article?.title
              ? `\nArticle: ${tw.article.title}\n${tw.article.preview_text || ''}`
              : '';
            return {
              title: `پست ${authorLabel} در X`,
              description: tw.text || '',
              bodyText: `${authorLabel}:\n${tw.text || ''}${quoteText}${articleText}`.trim(),
            };
          }
        }
      } catch {
        // Fallback to oEmbed below
      }

      try {
        const oembedUrl = `https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(parsed.href)}`;
        const oeResp = await withTimeout(fetch(oembedUrl), 6000, 'oembed');
        if (oeResp.ok) {
          const oeJson: any = await oeResp.json();
          const strippedHtml = decodeEntities(String(oeJson?.html || '').replace(/<[^>]+>/g, ' '))
            .replace(/\s+/g, ' ')
            .trim();
          if (strippedHtml) {
            return {
              title: `پست ${oeJson?.author_name || `@${handle}`} در X`,
              description: strippedHtml,
              bodyText: `${oeJson?.author_name || handle}:\n${strippedHtml}`,
            };
          }
        }
      } catch {
        // Fall through to normal fetch / Gemini urlContext
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const resp = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });
    clearTimeout(timer);

    const html = await resp.text();
    const titleMatch =
      html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

    const descMatch =
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i);
    const description = descMatch ? decodeEntities(descMatch[1]).replace(/\s+/g, ' ').trim() : '';

    const articleBlockMatch =
      html.match(/<article[^>]*>([\s\S]*?)<\/article>/i) ||
      html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    const targetHtml = articleBlockMatch ? articleBlockMatch[1] : html;

    const strippedText = decodeEntities(
      targetHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
        .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
        .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 8500);

    return { title, description, bodyText: strippedText };
  };

  app.post('/api/fetch-url', async (req, res) => {
    try {
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        return res.status(400).json({ error: 'آدرس لینک ارسال نشده است.' });
      }
      const extracted = await extractRawTextFromUrl(rawUrl);
      return res.json(extracted);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('پروتکل')) return res.status(400).json({ error: msg });
      if (msg.includes('مجاز نیست')) return res.status(403).json({ error: msg });
      return res.status(502).json({ error: msg || 'خطا در دریافت محتوای لینک.' });
    }
  });

  app.post('/api/fetch-url-persian', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است. لطفاً Settings > Secrets را بررسی کنید.' });
      }
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        return res.status(400).json({ error: 'آدرس لینک ارسال نشده است.' });
      }

      let extracted = { title: '', description: '', bodyText: '' };
      try {
        extracted = await extractRawTextFromUrl(rawUrl);
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (msg.includes('پروتکل')) return res.status(400).json({ error: msg });
        if (msg.includes('مجاز نیست')) return res.status(403).json({ error: msg });
        // Otherwise allow urlContext fallback below
      }

      const combinedRaw = [
        extracted.title ? `عنوان صفحه: ${extracted.title}` : '',
        extracted.description ? `چکیده: ${extracted.description}` : '',
        extracted.bodyText ? `متن صفحه:\n${extracted.bodyText}` : '',
      ]
        .filter(Boolean)
        .join('\n\n')
        .trim();

      const hasUsableExtractedText =
        combinedRaw.length >= 60 &&
        !/javascript is not available|enable javascript|cloudflare|just a moment/i.test(combinedRaw.slice(0, 350));

      if (hasUsableExtractedText) {
        const extractPrompt = `You are a professional Iranian Persian news editor and translator.
Below is raw text extracted from the webpage (${rawUrl}).
Task:
1. Extract ONLY the main news article, post, or core content (headline + main body/facts/quotes). Ignore website navigation menus, cookie banners, ads, and footers.
2. If the content is already in Persian (فارسی), clean it up and return it accurately in Persian without inventing or omitting facts.
3. If the content is in ANY non-Persian language (English, Arabic, French, German, Turkish, etc.), translate the headline and ALL core content faithfully and fluently into natural Iranian Persian (فارسی).
4. Return ONLY the final clean Persian text ready to paste into a news editor—no intro, no markdown explanations, no commentary.

Raw Extracted Webpage Content:
${combinedRaw}`;

        let lastErr: any = null;
        for (const cand of buildGeminiCandidateList('gemini-3.5-flash')) {
          try {
            const cfg: Record<string, any> =
              cand.thinkingLevel ? { thinkingConfig: { thinkingLevel: cand.thinkingLevel } } : {};
            const response = await withTimeout(
              ai.models.generateContent({
                model: cand.model,
                contents: extractPrompt,
                config: cfg,
              }),
              11000,
              cand.model
            );
            const persianText = (response.text ?? '').trim();
            if (persianText) {
              const usage = extractGeminiUsage(response, extractPrompt.length, persianText.length);
              return res.json({ persianText, title: extracted.title, modelUsed: cand.model, usage });
            }
          } catch (err: any) {
            lastErr = err;
            markModelCooldown(cand.model, err);
          }
        }

        throw lastErr || new Error('خطا در تبدیل متن لینک به فارسی.');
      }

      // Fallback when site requires JS or blocked plain fetch: use Gemini built-in urlContext + googleSearch
      const urlContextPrompt = `Access and read the exact content of this URL: ${rawUrl}
Rules:
1. Extract the real headline and main article/post text from that exact page.
2. If the content is in Persian, return it cleanly formatted in Persian.
3. If the content is in any other language, translate ALL of the main article/post text faithfully into fluent Iranian Persian (فارسی).
4. NEVER fabricate or guess content if you cannot access the page; if completely inaccessible, explain clearly in one Persian sentence starting with "عدم دسترسی:".
5. Return ONLY the clean Persian news/post text without extra commentary.`;

      let urlText = '';
      let urlModelUsed = 'gemini-3.5-flash';
      let urlErr: any = null;
      for (const cand of buildGeminiCandidateList('gemini-3.5-flash')) {
        try {
          const urlResp = await withTimeout(
            ai.models.generateContent({
              model: cand.model,
              contents: urlContextPrompt,
              config: {
                tools: [{ urlContext: {} }, { googleSearch: {} }],
                ...(cand.thinkingLevel ? { thinkingConfig: { thinkingLevel: cand.thinkingLevel } } : {}),
              },
            }),
            13000,
            cand.model
          );
          const candidateTxt = (urlResp.text ?? '').trim();
          if (candidateTxt) {
            urlText = candidateTxt;
            urlModelUsed = cand.model;
            if (!urlText.startsWith('عدم دسترسی:')) {
              const usage = extractGeminiUsage(urlResp, urlContextPrompt.length, urlText.length);
              return res.json({ persianText: urlText, title: extracted.title, modelUsed: urlModelUsed, usage });
            }
            break;
          }
        } catch (err: any) {
          urlErr = err;
          markModelCooldown(cand.model, err);
        }
      }

      return res.status(502).json({
        error:
          urlText ||
          formatGeminiUpstreamError(
            urlErr,
            'محتوای این لینک قابل دریافت نبود (ممکن است سایت دسترسی خودکار را مسدود کرده باشد).'
          ),
      });
    } catch (err: any) {
      return res.status(502).json({
        error: err?.message || 'خطا در استخراج و ترجمه متن لینک به فارسی.',
      });
    }
  });

  const extractDocxTextFromBase64 = (base64Data: string): string => {
    try {
      const buf = Buffer.from(base64Data, 'base64');
      let xmlBuf: Buffer | null = null;

      // Fast path: scan Local File Headers (0x04034b50)
      let offset = 0;
      while (offset + 30 <= buf.length) {
        if (buf.readUInt32LE(offset) !== 0x04034b50) break;
        const flags = buf.readUInt16LE(offset + 6);
        const compressionMethod = buf.readUInt16LE(offset + 8);
        const compressedSize = buf.readUInt32LE(offset + 18);
        const fileNameLen = buf.readUInt16LE(offset + 26);
        const extraLen = buf.readUInt16LE(offset + 28);
        const nameStart = offset + 30;
        const nameEnd = nameStart + fileNameLen;
        const dataStart = nameEnd + extraLen;
        if (nameEnd > buf.length || dataStart > buf.length) break;
        if ((flags & 0x08) !== 0 && compressedSize === 0) break;
        const entryName = buf.subarray(nameStart, nameEnd).toString('utf8');
        if (dataStart + compressedSize > buf.length) break;
        if (entryName === 'word/document.xml') {
          const rawSlice = buf.subarray(dataStart, dataStart + compressedSize);
          xmlBuf = compressionMethod === 0 ? rawSlice : compressionMethod === 8 ? zlib.inflateRawSync(rawSlice) : null;
          break;
        }
        offset = dataStart + compressedSize;
      }

      // Fallback: parse ZIP Central Directory (handles streaming/data-descriptor DOCX files)
      if (!xmlBuf) {
        let eocdOffset = -1;
        const minSearch = Math.max(0, buf.length - 65557);
        for (let pos = buf.length - 22; pos >= minSearch; pos--) {
          if (buf.readUInt32LE(pos) === 0x06054b50) {
            eocdOffset = pos;
            break;
          }
        }
        if (eocdOffset >= 0 && eocdOffset + 20 <= buf.length) {
          const totalEntries = buf.readUInt16LE(eocdOffset + 10);
          let cdOffset = buf.readUInt32LE(eocdOffset + 16);
          for (let i = 0; i < totalEntries && cdOffset + 46 <= buf.length; i++) {
            if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
            const compressionMethod = buf.readUInt16LE(cdOffset + 10);
            const compressedSize = buf.readUInt32LE(cdOffset + 20);
            const fileNameLen = buf.readUInt16LE(cdOffset + 28);
            const extraLen = buf.readUInt16LE(cdOffset + 30);
            const commentLen = buf.readUInt16LE(cdOffset + 32);
            const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
            const nameStart = cdOffset + 46;
            const nameEnd = nameStart + fileNameLen;
            if (nameEnd > buf.length) break;
            const entryName = buf.subarray(nameStart, nameEnd).toString('utf8');
            if (entryName === 'word/document.xml' && localHeaderOffset + 30 <= buf.length) {
              if (buf.readUInt32LE(localHeaderOffset) === 0x04034b50) {
                const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
                const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
                const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
                if (dataStart + compressedSize <= buf.length) {
                  const rawSlice = buf.subarray(dataStart, dataStart + compressedSize);
                  xmlBuf =
                    compressionMethod === 0
                      ? rawSlice
                      : compressionMethod === 8
                        ? zlib.inflateRawSync(rawSlice)
                        : null;
                }
              }
              break;
            }
            cdOffset = nameEnd + extraLen + commentLen;
          }
        }
      }

      if (!xmlBuf) return '';
      const xml = xmlBuf.toString('utf8');
      return xml
        .replace(/<w:tab[^>]*\/>/gi, '\t')
        .replace(/<w:br[^>]*\/>/gi, '\n')
        .replace(/<\/w:tr>/gi, '\n')
        .replace(/<w:tc\b[^>]*>/gi, ' ')
        .replace(/<\/w:p>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch {
      return '';
    }
  };

  const extractHtmlText = (rawHtml: string): string => {
    return rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  const extractRtfText = (rawRtf: string): string => {
    return rawRtf
      .replace(/\{\\\*\\[^}]*\}/g, ' ')
      .replace(/\\(?:fonttbl|colortbl|stylesheet|info|pict)\b[^}]*\}/g, ' ')
      .replace(/\\u(-?\d+)\s*\\?'?[0-9a-f]{0,2}/gi, (_, code) => {
        const n = Number(code);
        return String.fromCharCode(n < 0 ? n + 65536 : n);
      })
      .replace(/\\par\b|\\line\b/gi, '\n')
      .replace(/\\tab\b/gi, '\t')
      .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\[a-z]+-?\d*\s?/gi, '')
      .replace(/[{}]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  app.post('/api/extract-document-text', async (req, res) => {
    try {
      const fileName = String(req.body?.fileName || 'document').trim();
      const mimeType = String(req.body?.mimeType || '').trim().toLowerCase();
      const base64 = typeof req.body?.base64 === 'string' ? req.body.base64.trim() : '';

      if (!base64) {
        return res.status(400).json({ error: 'فایل متنی یا سندی برای استخراج دریافت نشد.' });
      }

      const fileBuf = Buffer.from(base64, 'base64');
      if (!fileBuf.length) {
        return res.status(400).json({ error: 'فایل انتخاب‌شده خالی یا نامعتبر است.' });
      }
      if (fileBuf.length > 20 * 1024 * 1024) {
        return res.status(400).json({ error: 'حجم سند انتخاب‌شده نباید بیشتر از ۲۰ مگابایت باشد.' });
      }

      const lowerName = fileName.toLowerCase();
      const ext = path.extname(lowerName);

      if (ext === '.doc' || mimeType === 'application/msword') {
        return res.status(400).json({
          error: 'فرمت قدیمی .doc پشتیبانی نمی‌شود؛ لطفاً سند را با فرمت .docx یا PDF ذخیره و پیوست کنید.',
        });
      }

      // 1. Word (.docx)
      if (
        ext === '.docx' ||
        mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) {
        const extracted = extractDocxTextFromBase64(base64);
        if (!extracted) {
          return res.status(400).json({
            error: 'متن قابل خواندنی در این فایل Word (.docx) یافت نشد یا سند رمزگذاری شده است.',
          });
        }
        return res.json({ text: extracted, fileName, format: 'docx' });
      }

      // 2. PDF (.pdf) via Gemini native multimodal PDF extraction
      if (ext === '.pdf' || mimeType === 'application/pdf') {
        if (!process.env.GEMINI_API_KEY) {
          return res.status(500).json({ error: 'کلید سرور جمینای برای خواندن فایل PDF تنظیم نشده است.' });
        }

        const extractPrompt = `Extract ALL readable text verbatim from the attached PDF document.
Rules:
1. Preserve the exact original language, wording, numbers, dates, names, quotes, headings, and bullet points without summarizing, paraphrasing, or omitting content.
2. Keep clean paragraph spacing and logical reading order (especially for right-to-left Persian/Arabic pages and multi-column layouts).
3. Return ONLY the extracted document text directly without any introductory remarks or commentary.`;

        const candidates = buildGeminiCandidateList('gemini-3.5-flash-lite');
        let lastErr: any = null;
        for (const cand of candidates) {
          try {
            const pdfResp = await withTimeout(
              ai.models.generateContent({
                model: cand.model,
                contents: [
                  { text: extractPrompt },
                  { inlineData: { mimeType: 'application/pdf', data: base64 } },
                ],
                config: cand.disableThinking
                  ? { thinkingConfig: { thinkingBudget: 0 } }
                  : cand.thinkingLevel
                    ? { thinkingConfig: { thinkingLevel: cand.thinkingLevel } }
                    : undefined,
              }),
              45000,
              cand.model
            );
            const extractedPdfText = (pdfResp.text ?? '').trim();
            if (extractedPdfText) {
              const usage = extractGeminiUsage(pdfResp, 600, extractedPdfText.length);
              return res.json({
                text: extractedPdfText,
                fileName,
                format: 'pdf',
                modelUsed: cand.model,
                usage,
              });
            }
          } catch (err: any) {
            lastErr = err;
            markModelCooldown(cand.model, err);
          }
        }
        return res.status(502).json({
          error: formatGeminiUpstreamError(
            lastErr,
            'استخراج متن از فایل PDF ناموفق بود؛ لطفاً مطمئن شوید فایل سالم و بدون رمز است.'
          ),
        });
      }

      // 3. HTML / RTF / Plain Text formats
      const plainTextExts = new Set([
        '.txt',
        '.md',
        '.markdown',
        '.csv',
        '.tsv',
        '.json',
        '.srt',
        '.vtt',
        '.xml',
        '.yaml',
        '.yml',
        '.log',
        '.html',
        '.htm',
        '.rtf',
      ]);
      if (mimeType.startsWith('text/') || plainTextExts.has(ext) || mimeType === 'application/json') {
        let decoded = fileBuf.toString('utf8').replace(/^\uFEFF/, '');
        if (ext === '.html' || ext === '.htm' || mimeType === 'text/html') {
          decoded = extractHtmlText(decoded);
        } else if (ext === '.rtf' || mimeType === 'application/rtf' || mimeType === 'text/rtf') {
          decoded = extractRtfText(decoded);
        } else {
          decoded = decoded.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        }
        if (!decoded) {
          return res.status(400).json({ error: 'متنی در فایل انتخاب‌شده یافت نشد.' });
        }
        return res.json({ text: decoded, fileName, format: ext.replace('.', '') || 'text' });
      }

      return res.status(400).json({
        error: `فرمت فایل "${ext || mimeType || 'نامشخص'}" برای استخراج متن پشتیبانی نمی‌شود. از فایل‌های Word (.docx)، PDF، TXT، MD، CSV، SRT یا HTML استفاده کنید.`,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در خواندن و استخراج متن سند.',
      });
    }
  });

  app.get('/api/ai/capabilities', (_req, res) => {
    return res.json({
      geminiAvailable: Boolean(process.env.GEMINI_API_KEY),
      openaiAvailable: Boolean(process.env.OPENAI_API_KEY),
      anthropicAvailable: Boolean(process.env.ANTHROPIC_API_KEY),
      xaiAvailable: Boolean(process.env.XAI_API_KEY),
      deepseekAvailable: Boolean(process.env.DEEPSEEK_API_KEY),
    });
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const {
        provider = 'gemini',
        model,
        systemInstruction,
        messages,
        useWebSearch = false,
      } = req.body || {};

      if (!Array.isArray(messages) || messages.length === 0) {
        return res.status(400).json({ error: 'پیامی برای گفت‌وگو ارسال نشده است.' });
      }

      const isGeminiNativeInlineMime = (mime: string): boolean => {
        const lower = (mime || '').toLowerCase();
        return (
          lower.startsWith('image/') ||
          lower.startsWith('audio/') ||
          lower.startsWith('video/') ||
          lower === 'application/pdf'
        );
      };

      const normalizedTurns = messages
        .slice(-24)
        .map((m: any) => {
          const rawAttachments: any[] = Array.isArray(m?.attachments) ? m.attachments : [];
          const normalizedAttachments = rawAttachments
            .slice(0, 6)
            .map((att: any) => {
              const name = String(att?.name || 'file').trim();
              const mimeType = String(att?.mimeType || 'application/octet-stream').trim().toLowerCase();
              const base64 = typeof att?.base64 === 'string' && att.base64 ? att.base64 : undefined;
              let textContent =
                typeof att?.textContent === 'string' && att.textContent ? att.textContent : undefined;

              if (
                !textContent &&
                base64 &&
                (name.toLowerCase().endsWith('.docx') ||
                  mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
              ) {
                const extracted = extractDocxTextFromBase64(base64);
                if (extracted) {
                  textContent = extracted;
                }
              }

              return {
                name,
                mimeType,
                sizeBytes: Number(att?.sizeBytes || 0),
                base64,
                textContent,
              };
            })
            .filter((att) => att.base64 || att.textContent);

          if (normalizedAttachments.length === 0 && typeof m?.imageBase64 === 'string' && m.imageBase64) {
            normalizedAttachments.push({
              name: 'image',
              mimeType: typeof m?.imageMime === 'string' && m.imageMime ? m.imageMime : 'image/jpeg',
              sizeBytes: 0,
              base64: m.imageBase64,
              textContent: undefined,
            });
          }

          return {
            role: m?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
            text: String(m?.text || '').trim(),
            imageBase64: typeof m?.imageBase64 === 'string' && m.imageBase64 ? m.imageBase64 : undefined,
            imageMime: typeof m?.imageMime === 'string' && m.imageMime ? m.imageMime : 'image/jpeg',
            attachments: normalizedAttachments,
          };
        })
        .filter((m: any) => m.text || m.imageBase64 || m.attachments.length > 0);

      if (normalizedTurns.length === 0) {
        return res.status(400).json({ error: 'متن پیام یا فایل پیوست معتبر نیست.' });
      }

      const hasImageTurn = normalizedTurns.some(
        (m: any) =>
          Boolean(m.imageBase64) ||
          m.attachments.some((a: any) => String(a.mimeType || '').startsWith('image/'))
      );
      const totalChars = normalizedTurns.reduce(
        (acc: number, m: any) =>
          acc +
          m.text.length +
          m.attachments.reduce(
            (s: number, a: any) => s + (a.textContent ? a.textContent.length : 500),
            0
          ),
        0
      );

      const runOpenAiCompatibleChat = async (opts: {
        providerId: 'openai' | 'xai' | 'deepseek';
        providerLabel: string;
        secretName: string;
        apiKey?: string;
        endpoint: string;
        defaultModel: string;
        supportsVision: boolean;
      }) => {
        if (!opts.apiKey) {
          const err: any = new Error(
            `کلید سرویس ${opts.providerLabel} (${opts.secretName}) روی سرور تنظیم نشده است. می‌توانید در بخش Settings > Secrets کلید ${opts.secretName} را اضافه کنید، یا از نوار ارسال مستقیم به نسخه وب ${opts.providerLabel} / Copilot در پایین کادر پیام استفاده نمایید.`
          );
          err.statusCode = 400;
          err.missingSecret = opts.secretName;
          throw err;
        }

        if (hasImageTurn && !opts.supportsVision) {
          const err: any = new Error(
            `موتور ${opts.providerLabel} در این بخش از ارسال تصویر پشتیبانی نمی‌کند. برای تحلیل تصویر از Gemini، ChatGPT (OpenAI) یا Claude استفاده کنید.`
          );
          err.statusCode = 400;
          throw err;
        }

        const targetModel = String(model || '').trim() || opts.defaultModel;
        const isReasoningModel =
          targetModel.startsWith('o1') ||
          targetModel.startsWith('o3') ||
          targetModel === 'deepseek-reasoner';

        const formattedMessages: Array<{ role: string; content: any }> = [];
        if (systemInstruction) {
          formattedMessages.push({
            role: isReasoningModel && opts.providerId === 'openai' ? 'developer' : 'system',
            content: String(systemInstruction),
          });
        }

        for (const t of normalizedTurns) {
          if (opts.supportsVision && t.imageBase64 && t.role === 'user') {
            formattedMessages.push({
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: t.text || 'این تصویر را بررسی و تحلیل کن.',
                },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${t.imageMime};base64,${t.imageBase64}`,
                  },
                },
              ],
            });
          } else {
            formattedMessages.push({
              role: t.role,
              content: t.text || 'تصویر پیوست شد.',
            });
          }
        }

        const bodyPayload: Record<string, any> = {
          model: targetModel,
          messages: formattedMessages,
        };
        if (!isReasoningModel) {
          bodyPayload.temperature = 0.7;
        }

        const resp = await withTimeout(
          fetch(opts.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${opts.apiKey}`,
            },
            body: JSON.stringify(bodyPayload),
          }),
          28000,
          `${opts.providerLabel} (${targetModel})`
        );

        const data: any = await resp.json().catch(() => ({}));
        const replyText = String(data?.choices?.[0]?.message?.content || '').trim();
        if (!resp.ok || !replyText) {
          throw new Error(
            data?.error?.message || `خطا در ارتباط با ${opts.providerLabel} (کد ${resp.status})`
          );
        }

        const rawUsage = data?.usage;
        const usage: ServerTokenUsage = rawUsage?.total_tokens
          ? {
              promptTokens: Number(rawUsage.prompt_tokens || 0),
              completionTokens: Number(rawUsage.completion_tokens || 0),
              totalTokens: Number(rawUsage.total_tokens || 0),
              isExact: true,
            }
          : {
              promptTokens: Math.max(1, Math.ceil(totalChars / 4)),
              completionTokens: Math.max(1, Math.ceil(replyText.length / 4)),
              totalTokens: Math.max(2, Math.ceil((totalChars + replyText.length) / 4)),
              isExact: false,
            };

        return {
          text: replyText,
          providerUsed: opts.providerId,
          modelUsed: targetModel,
          usage,
          sources: [] as Array<{ title: string; uri: string }>,
        };
      };

      const runAnthropicChat = async (targetModel?: string) => {
        const anthropicKey = process.env.ANTHROPIC_API_KEY;
        if (!anthropicKey) {
          const err: any = new Error(
            'کلید سرویس Claude / Anthropic (ANTHROPIC_API_KEY) روی سرور تنظیم نشده است. می‌توانید در Settings > Secrets کلید را وارد کنید یا از لینک مستقیم Claude در پایین کادر پیام استفاده نمایید.'
          );
          err.statusCode = 400;
          err.missingSecret = 'ANTHROPIC_API_KEY';
          throw err;
        }

        const claudeModel = String(targetModel || '').trim() || 'claude-sonnet-4-20250514';
        const anthropicMessages = normalizedTurns.map((t) => {
          const blocks: any[] = [];
          if (t.imageBase64 && t.role === 'user') {
            const safeMediaType = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(
              t.imageMime
            )
              ? t.imageMime
              : 'image/jpeg';
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: safeMediaType,
                data: t.imageBase64,
              },
            });
          }
          blocks.push({
            type: 'text',
            text: t.text || 'این تصویر را بررسی و تحلیل کن.',
          });
          return {
            role: t.role,
            content: blocks,
          };
        });

        const bodyPayload: Record<string, any> = {
          model: claudeModel,
          max_tokens: 4096,
          messages: anthropicMessages,
        };
        if (systemInstruction) {
          bodyPayload.system = String(systemInstruction);
        }

        const resp = await withTimeout(
          fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': anthropicKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify(bodyPayload),
          }),
          28000,
          `Claude (${claudeModel})`
        );

        const data: any = await resp.json().catch(() => ({}));
        const replyText = Array.isArray(data?.content)
          ? data.content
              .filter((b: any) => b?.type === 'text' && b?.text)
              .map((b: any) => b.text)
              .join('\n')
              .trim()
          : '';

        if (!resp.ok || !replyText) {
          throw new Error(
            data?.error?.message || `خطا در ارتباط با Claude / Anthropic (کد ${resp.status})`
          );
        }

        const inTok = Number(data?.usage?.input_tokens || 0);
        const outTok = Number(data?.usage?.output_tokens || 0);
        const usage: ServerTokenUsage =
          inTok + outTok > 0
            ? {
                promptTokens: inTok,
                completionTokens: outTok,
                totalTokens: inTok + outTok,
                isExact: true,
              }
            : {
                promptTokens: Math.max(1, Math.ceil(totalChars / 4)),
                completionTokens: Math.max(1, Math.ceil(replyText.length / 4)),
                totalTokens: Math.max(2, Math.ceil((totalChars + replyText.length) / 4)),
                isExact: false,
              };

        return {
          text: replyText,
          providerUsed: 'anthropic' as const,
          modelUsed: claudeModel,
          usage,
          sources: [] as Array<{ title: string; uri: string }>,
        };
      };

      const runGeminiChat = async (targetModel?: string) => {
        if (!process.env.GEMINI_API_KEY) {
          const err: any = new Error(
            'کلید Gemini روی سرور تنظیم نشده است. لطفاً در Settings > Secrets مقدار GEMINI_API_KEY را بررسی کنید.'
          );
          err.statusCode = 400;
          throw err;
        }
        const geminiContents = normalizedTurns.map((t: any) => {
          const parts: any[] = [];
          for (const att of t.attachments || []) {
            if (att.textContent) {
              parts.push({
                text: `📎 [محتوای فایل پیوست‌شده: ${att.name}]\n\`\`\`\n${att.textContent.slice(0, 120000)}\n\`\`\``,
              });
            } else if (att.base64 && isGeminiNativeInlineMime(att.mimeType)) {
              parts.push({
                inlineData: {
                  mimeType: att.mimeType,
                  data: att.base64,
                },
              });
            } else if (att.base64) {
              // Try decoding UTF-8 text from unknown extension; otherwise inform model cleanly
              let decodedText = '';
              try {
                const rawBuf = Buffer.from(att.base64, 'base64');
                const sample = rawBuf.subarray(0, Math.min(rawBuf.length, 4096));
                const hasNullByte = sample.includes(0);
                if (!hasNullByte) {
                  decodedText = rawBuf.toString('utf8').trim();
                }
              } catch {
                decodedText = '';
              }
              if (decodedText) {
                parts.push({
                  text: `📎 [محتوای فایل پیوست‌شده: ${att.name}]\n\`\`\`\n${decodedText.slice(0, 120000)}\n\`\`\``,
                });
              } else {
                parts.push({
                  text: `📎 [فایل پیوست‌شده: ${att.name} | نوع: ${att.mimeType} | حجم: ${Math.round((att.sizeBytes || 0) / 1024)} کیلوبایت — این فرمت باینری به‌صورت مستقیم قابل خواندن نیست]`,
                });
              }
            }
          }
          if (t.text) {
            parts.push({ text: t.text });
          } else if ((t.attachments || []).length > 0) {
            parts.push({ text: 'فایل پیوست‌شده را بررسی، تحلیل و خلاصه کن.' });
          }
          return {
            role: t.role === 'assistant' ? 'model' : 'user',
            parts,
          };
        });

        const candidates = buildGeminiCandidateList(
          targetModel && String(targetModel).startsWith('gemini') ? targetModel : 'gemini-3.5-flash'
        );

        let lastErr: any = null;
        const chatStartMs = Date.now();

        for (const candidate of candidates) {
          const remainingMs = 23000 - (Date.now() - chatStartMs);
          if (remainingMs < 3500) break;

          try {
            const config: Record<string, any> = {};
            if (systemInstruction) {
              config.systemInstruction = String(systemInstruction);
            }
            if (candidate.thinkingLevel) {
              config.thinkingConfig = { thinkingLevel: candidate.thinkingLevel };
            }
            if (useWebSearch && candidate.model.startsWith('gemini-')) {
              config.tools = [{ googleSearch: {} }, { urlContext: {} }];
            }

            const response = await withTimeout(
              ai.models.generateContent({
                model: candidate.model,
                contents: geminiContents,
                config,
              }),
              Math.min(12000, remainingMs),
              candidate.model
            );

            const replyText = (response.text ?? '').trim();
            if (!replyText) {
              throw new Error('پاسخ خالی از مدل دریافت شد.');
            }

            const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
            const seenUri = new Set<string>();
            const sources: Array<{ title: string; uri: string }> = [];
            for (const ch of rawChunks) {
              const uri = ch?.web?.uri;
              if (uri && !seenUri.has(uri)) {
                seenUri.add(uri);
                sources.push({
                  title: String(ch?.web?.title || uri),
                  uri: String(uri),
                });
              }
            }

            const usage = extractGeminiUsage(response, totalChars, replyText.length);
            return {
              text: replyText,
              providerUsed: 'gemini' as const,
              modelUsed: candidate.model,
              usage,
              sources,
            };
          } catch (err: any) {
            lastErr = err;
            markModelCooldown(candidate.model, err);
          }
        }
        throw new Error(formatGeminiUpstreamError(lastErr, 'خطا در ارتباط با سرویس Gemini.'));
      };

      switch (provider) {
        case 'openai': {
          const result = await runOpenAiCompatibleChat({
            providerId: 'openai',
            providerLabel: 'ChatGPT / OpenAI',
            secretName: 'OPENAI_API_KEY',
            apiKey: process.env.OPENAI_API_KEY,
            endpoint: 'https://api.openai.com/v1/chat/completions',
            defaultModel: 'gpt-4o-mini',
            supportsVision: true,
          });
          return res.json(result);
        }
        case 'anthropic': {
          const result = await runAnthropicChat(model);
          return res.json(result);
        }
        case 'xai': {
          const result = await runOpenAiCompatibleChat({
            providerId: 'xai',
            providerLabel: 'Grok / xAI',
            secretName: 'XAI_API_KEY',
            apiKey: process.env.XAI_API_KEY,
            endpoint: 'https://api.x.ai/v1/chat/completions',
            defaultModel: 'grok-3-mini',
            supportsVision: false,
          });
          return res.json(result);
        }
        case 'deepseek': {
          const result = await runOpenAiCompatibleChat({
            providerId: 'deepseek',
            providerLabel: 'DeepSeek',
            secretName: 'DEEPSEEK_API_KEY',
            apiKey: process.env.DEEPSEEK_API_KEY,
            endpoint: 'https://api.deepseek.com/chat/completions',
            defaultModel: 'deepseek-chat',
            supportsVision: false,
          });
          return res.json(result);
        }
        case 'gemini':
        default: {
          const result = await runGeminiChat(model);
          return res.json(result);
        }
      }
    } catch (err: any) {
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 502;
      return res.status(status).json({
        error: err?.message || 'خطا در گفت‌وگو با هوش مصنوعی.',
        missingSecret: err?.missingSecret,
      });
    }
  });

  app.post('/api/slide-web-images', async (req, res) => {
    try {
      const rawSlides = Array.isArray(req.body?.slides) ? req.body.slides : [];
      if (rawSlides.length === 0) {
        return res.status(400).json({ error: 'لیست اسلایدها ارسال نشده است.' });
      }

      const BROWSER_UA =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
      const WIKI_HEADERS = {
        'User-Agent': 'XContentStudio/1.0 (https://aistudio.google.com; editorial-slides)',
        Accept: 'application/json',
      };

      const sanitizeQuery = (raw: string): string => {
        return String(raw || '')
          .replace(
            /\b(photorealistic|ultra realistic|editorial|cinematic|lighting|mood|16:9|widescreen|no text|watermark|high quality|dramatic|studio|4k|8k|photography|photograph|illustration|aesthetic|concept|stylized|graphic|abstract|golden hour|aerial view)\b/gi,
            ' '
          )
          .replace(/[«»"'()[\]{}:؛،!؟?•\-–—|\/\\]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .split(' ')
          .filter(Boolean)
          .slice(0, 6)
          .join(' ');
      };

      const isGoodPhotoUrl = (url: string, mime?: string): boolean => {
        const lower = url.toLowerCase();
        if (
          lower.endsWith('.svg') ||
          lower.includes('.svg/') ||
          lower.endsWith('.pdf') ||
          lower.endsWith('.tif') ||
          lower.endsWith('.gif') ||
          lower.endsWith('.ico')
        ) {
          return false;
        }
        if (mime && mime.includes('svg')) return false;
        if (
          /shutterstock|istockphoto|alamy|gettyimages|123rf|depositphotos|dreamstime|vecteezy|freepik|stock\.adobe|megapixl|canstockphoto|bigstockphoto|dissolve\.com|pond5|clipart|pngtree|cleanpng|kisspng|kindpng/i.test(
            lower
          )
        ) {
          return false;
        }
        if (/flag_of_|coat_of_arms|map_of_|blank_map|locator_map|favicon|sprite|spacer|placeholder|avatar-default|default[-_]?(social|og|share|thumb)|site[-_]?icon|brand[-_]?logo/i.test(lower)) {
          return false;
        }
        return true;
      };

      const isGoodPhotoTitle = (title: string): boolean => {
        const lower = String(title || '').toLowerCase();
        if (
          /premium photo|stock vector|royalty[- ]?free|clipart|free vector|download vector|powerpoint template|presentation template|infographic template|mockup|placeholder|wallpaper hd|meme template/i.test(
            lower
          )
        ) {
          return false;
        }
        return true;
      };

      const STOP_TOKENS = new Set([
        'the', 'and', 'for', 'with', 'from', 'into', 'over', 'about', 'this', 'that', 'slide', 'news',
        'photo', 'image', 'images', 'picture', 'pictures', 'report', 'story', 'article', 'cover',
        'در', 'به', 'از', 'با', 'که', 'برای', 'این', 'آن', 'یک', 'یا', 'را', 'تا', 'بر', 'روی',
        'اسلاید', 'خبر', 'گزارش', 'عکس', 'تصویر', 'تصاویر', 'موضوع', 'بخش', 'صفحه', 'درباره',
      ]);

      const extractQueryTokens = (queries: string[]): string[] => {
        const tokens: string[] = [];
        const seen = new Set<string>();
        for (const q of queries) {
          for (const part of String(q || '').toLowerCase().split(/[\s,._\-/|]+/)) {
            const clean = part.replace(/[^\p{L}\p{N}]/gu, '');
            if (clean.length >= 2 && !STOP_TOKENS.has(clean) && !seen.has(clean)) {
              seen.add(clean);
              tokens.push(clean);
            }
          }
        }
        return tokens;
      };

      interface PhotoCandidate {
        url: string;
        thumbUrl?: string;
        title: string;
        hits: number;
        score: number;
      }

      const evaluateCandidateMatch = (title: string, url: string, tokens: string[]): { hits: number; score: number } => {
        const hay = `${title || ''} ${url || ''}`.toLowerCase();
        if (!tokens.length) return { hits: 0, score: 0 };
        let hits = 0;
        for (const t of tokens) {
          if (hay.includes(t)) hits += 1;
        }
        return { hits, score: hits * 3 };
      };

      const searchBingImages = async (query: string, matchTokens: string[]): Promise<PhotoCandidate[]> => {
        const hasPersian = /[\u0600-\u06FF]/.test(query);
        const mkt = hasPersian ? 'fa-IR' : 'en-US';
        const endpoint = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=18&adlt=moderate&mkt=${mkt}`;
        const resp = await withTimeout(
          fetch(endpoint, {
            headers: {
              'User-Agent': BROWSER_UA,
              'Accept-Language': hasPersian ? 'fa-IR,fa;q=0.9,en;q=0.8' : 'en-US,en;q=0.9',
            },
          }),
          4200,
          'bing-img'
        );
        if (!resp.ok) return [];
        const html = await resp.text();
        const cards: PhotoCandidate[] = [];
        const seen = new Set<string>();

        for (const match of html.matchAll(/\bm="(\{[^"]+\})"/g)) {
          const decoded = match[1]
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>');
          let parsed: any = null;
          try {
            parsed = JSON.parse(decoded);
          } catch {
            continue;
          }
          const murl = String(parsed?.murl || '').trim();
          const turl = String(parsed?.turl || '').trim();
          const title = String(parsed?.t || '').trim();
          if (!murl || !murl.startsWith('http') || seen.has(murl)) continue;
          if (!isGoodPhotoUrl(murl) || !isGoodPhotoTitle(title || query)) continue;
          seen.add(murl);
          const { hits, score } = evaluateCandidateMatch(title, murl, matchTokens);
          cards.push({
            url: murl,
            thumbUrl: turl.startsWith('http') ? turl : undefined,
            title: title || query,
            hits,
            score: hits > 0 ? score + 2 : 0.5,
          });
          if (cards.length >= 12) break;
        }

        cards.sort((a, b) => b.score - a.score);
        return cards;
      };

      const searchDuckDuckGoImages = async (query: string, matchTokens: string[]): Promise<PhotoCandidate[]> => {
        try {
          const pageResp = await withTimeout(
            fetch(`https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`, {
              headers: { 'User-Agent': BROWSER_UA },
            }),
            3200,
            'ddg-init'
          );
          if (!pageResp.ok) return [];
          const html = await pageResp.text();
          const vqd =
            html.match(/vqd=["']?([^"'&]+)["']?/)?.[1] ||
            html.match(/vqd=([0-9-]+)/)?.[1];
          if (!vqd) return [];

          const hasPersian = /[\u0600-\u06FF]/.test(query);
          const apiResp = await withTimeout(
            fetch(
              `https://duckduckgo.com/i.js?l=${hasPersian ? 'ir-fa' : 'us-en'}&o=json&q=${encodeURIComponent(query)}&vqd=${encodeURIComponent(vqd)}&f=,,,,,&p=1`,
              {
                headers: {
                  'User-Agent': BROWSER_UA,
                  Referer: 'https://duckduckgo.com/',
                  Accept: 'application/json',
                },
              }
            ),
            3600,
            'ddg-json'
          );
          if (!apiResp.ok) return [];
          const data: any = await apiResp.json().catch(() => null);
          const results = Array.isArray(data?.results) ? data.results : [];
          const cards: PhotoCandidate[] = [];
          for (const r of results) {
            const imgUrl = String(r?.image || '').trim();
            const thumbUrl = String(r?.thumbnail || '').trim();
            const title = String(r?.title || '').trim();
            const w = Number(r?.width || 0);
            const h = Number(r?.height || 0);
            if (!imgUrl || !imgUrl.startsWith('http') || !isGoodPhotoUrl(imgUrl) || !isGoodPhotoTitle(title || query)) {
              continue;
            }
            if (w > 0 && w < 380) continue;
            if (w > 0 && h > 0 && (w / h > 3.2 || h / w > 2.2)) continue;
            const { hits, score } = evaluateCandidateMatch(title, imgUrl, matchTokens);
            cards.push({
              url: imgUrl,
              thumbUrl: thumbUrl.startsWith('http') ? thumbUrl : undefined,
              title: title || query,
              hits,
              score: hits > 0 ? score + 2 : 0.5,
            });
            if (cards.length >= 10) break;
          }
          cards.sort((a, b) => b.score - a.score);
          return cards;
        } catch {
          return [];
        }
      };

      const searchWikipedia = async (lang: 'en' | 'fa', query: string, matchTokens: string[]): Promise<PhotoCandidate[]> => {
        const endpoint = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
          query
        )}&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=960&format=json`;
        const resp = await withTimeout(fetch(endpoint, { headers: WIKI_HEADERS }), 3200, `wiki-${lang}`);
        if (!resp.ok) return [];
        const data: any = await resp.json().catch(() => null);
        const pages = Object.values(data?.query?.pages || {}) as any[];
        pages.sort((a, b) => (a?.index || 99) - (b?.index || 99));
        return pages
          .filter((p) => p?.thumbnail?.source && isGoodPhotoUrl(p.thumbnail.source))
          .map((p) => {
            const pTitle = String(p.title || '');
            const { hits, score } = evaluateCandidateMatch(pTitle, String(p.thumbnail.source), matchTokens);
            return {
              url: String(p.thumbnail.source),
              title: pTitle || query,
              hits,
              score: hits > 0 ? score + 1.5 : 0,
            };
          });
      };

      const searchCommons = async (query: string, matchTokens: string[]): Promise<PhotoCandidate[]> => {
        const endpoint = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
          query
        )}&gsrlimit=6&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1024&format=json`;
        const resp = await withTimeout(fetch(endpoint, { headers: WIKI_HEADERS }), 3200, 'commons');
        if (!resp.ok) return [];
        const data: any = await resp.json().catch(() => null);
        const pages = Object.values(data?.query?.pages || {}) as any[];
        pages.sort((a, b) => (a?.index || 99) - (b?.index || 99));
        const candidates: PhotoCandidate[] = [];
        for (const p of pages) {
          const info = Array.isArray(p?.imageinfo) ? p.imageinfo[0] : null;
          const imgUrl = info?.thumburl || info?.url;
          const mime = String(info?.mime || '');
          const w = Number(info?.thumbwidth || info?.width || 0);
          const h = Number(info?.thumbheight || info?.height || 0);
          if (!imgUrl || !isGoodPhotoUrl(imgUrl, mime)) continue;
          if (w > 0 && w < 380) continue;
          if (w > 0 && h > 0 && (w / h > 3.2 || h / w > 2.2)) continue;
          const title = String(p?.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, '');
          const { hits, score } = evaluateCandidateMatch(title, String(imgUrl), matchTokens);
          candidates.push({
            url: String(imgUrl),
            title,
            hits,
            score: hits > 0 ? score + 1 : 0,
          });
        }
        return candidates;
      };

      const fetchImageAsDataUrl = async (
        imgUrl: string,
        timeoutMs = 4200,
        referer?: string
      ): Promise<string | null> => {
        try {
          let refOrigin = 'https://www.bing.com/';
          try {
            refOrigin = referer ? new URL(referer).origin + '/' : new URL(imgUrl).origin + '/';
          } catch {
            refOrigin = 'https://www.bing.com/';
          }
          const imgResp = await withTimeout(
            fetch(imgUrl, {
              headers: {
                'User-Agent': BROWSER_UA,
                Referer: refOrigin,
                Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
              },
            }),
            timeoutMs,
            'img-dl'
          );
          if (!imgResp.ok) return null;
          const ctype = (imgResp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
          if (!ctype.startsWith('image/') || ctype.includes('svg')) return null;
          const arrBuf = await imgResp.arrayBuffer();
          if (arrBuf.byteLength < 3000 || arrBuf.byteLength > 5 * 1024 * 1024) return null;
          const b64 = Buffer.from(arrBuf).toString('base64');
          return `data:${ctype};base64,${b64}`;
        } catch {
          return null;
        }
      };

      const slidesQueue = rawSlides.slice(0, 14);
      const startWebMs = Date.now();
      const altLimit = Math.min(6, Math.max(2, Number(req.body?.candidateLimit) || 3));

      // Step 0: Ensure every slide has BOTH a clean Persian query and a clean English query
      const bilingualQueries = new Map<number, { fa: string; en: string }>();
      const slidesNeedingBilingual: Array<{ slideNumber: number; seed: string }> = [];

      for (const item of slidesQueue) {
        const sNum = Number(item?.slideNumber);
        if (!sNum) continue;
        const candidatesRaw = [
          sanitizeQuery(item?.query || ''),
          sanitizeQuery(item?.englishQuery || ''),
          sanitizeQuery(item?.fallbackQuery || ''),
          sanitizeQuery(item?.deckQuery || ''),
        ].filter((q) => q.length >= 2);
        const existingFa = candidatesRaw.find((q) => /[\u0600-\u06FF]/.test(q)) || '';
        const existingEn = candidatesRaw.find((q) => /[a-zA-Z]{2,}/.test(q) && !/[\u0600-\u06FF]/.test(q)) || '';
        bilingualQueries.set(sNum, { fa: existingFa, en: existingEn });
        if (!existingFa || !existingEn) {
          const seed = String(item?.query || item?.englishQuery || item?.slideText || item?.fallbackQuery || '').trim();
          if (seed) slidesNeedingBilingual.push({ slideNumber: sNum, seed: seed.slice(0, 140) });
        }
      }

      if (process.env.GEMINI_API_KEY && slidesNeedingBilingual.length > 0) {
        const translatePrompt = `For each presentation slide topic below, provide BOTH an accurate Persian web image search query (2-5 words) AND an accurate English web image search query (2-5 words) targeting the exact real-world person, organization, place, or event (use official English spellings). Return ONLY JSON: {"queries":{"1":{"fa":"...","en":"..."}}}.

${slidesNeedingBilingual.map((x) => `Slide ${x.slideNumber}: ${x.seed}`).join('\n')}`;
        for (const cand of buildGeminiCandidateList('gemini-3.5-flash-lite').slice(0, 2)) {
          if (Date.now() - startWebMs > 4200) break;
          try {
            const tr = await withTimeout(
              ai.models.generateContent({
                model: cand.model,
                contents: translatePrompt,
                config: { responseMimeType: 'application/json' },
              }),
              3800,
              `bilingual-q-${cand.model}`
            );
            const parsed = JSON.parse(String(tr.text || '{}').replace(/^```json\s*/i, '').replace(/\s*```$/i, ''));
            const mapObj = parsed?.queries || {};
            for (const [k, v] of Object.entries<any>(mapObj)) {
              const sNum = Number(k);
              const cur = bilingualQueries.get(sNum) || { fa: '', en: '' };
              const nextFa = cur.fa || sanitizeQuery(v?.fa || '');
              const nextEn = cur.en || sanitizeQuery(v?.en || '');
              bilingualQueries.set(sNum, { fa: nextFa, en: nextEn });
            }
            break;
          } catch (err: any) {
            markModelCooldown(cand.model, err);
          }
        }
      }

      const poolBySlide = new Map<number, PhotoCandidate[]>();

      // Phase A: Simultaneous Persian + English web photo gathering for every slide
      const gatherForSlide = async (item: any) => {
        if (Date.now() - startWebMs > 12500) return;
        const slideNum = Number(item?.slideNumber);
        if (!slideNum) return;

        const pair = bilingualQueries.get(slideNum) || { fa: '', en: '' };
        const faQ = sanitizeQuery(pair.fa);
        const enQ = sanitizeQuery(pair.en);
        const fallbackTokensSource = [
          faQ,
          enQ,
          sanitizeQuery(item?.query || ''),
          sanitizeQuery(item?.englishQuery || ''),
          sanitizeQuery(item?.fallbackQuery || ''),
        ].filter(Boolean);

        const matchTokens = extractQueryTokens(fallbackTokensSource);
        if (!faQ && !enQ) return;

        const tasks: Array<Promise<PhotoCandidate[]>> = [];
        if (faQ) {
          tasks.push(searchBingImages(faQ, matchTokens).catch(() => []));
          tasks.push(searchDuckDuckGoImages(faQ, matchTokens).catch(() => []));
          tasks.push(searchWikipedia('fa', faQ, matchTokens).catch(() => []));
        }
        if (enQ) {
          tasks.push(searchBingImages(enQ, matchTokens).catch(() => []));
          tasks.push(searchDuckDuckGoImages(enQ, matchTokens).catch(() => []));
          tasks.push(searchWikipedia('en', enQ, matchTokens).catch(() => []));
          tasks.push(searchCommons(enQ, matchTokens).catch(() => []));
        } else if (faQ) {
          tasks.push(searchCommons(faQ, matchTokens).catch(() => []));
        }

        const batches = await Promise.all(tasks);
        const merged = batches.flat();
        const collected: PhotoCandidate[] = [];
        const seenPoolUrls = new Set<string>();

        for (const c of merged) {
          if (!seenPoolUrls.has(c.url)) {
            seenPoolUrls.add(c.url);
            collected.push(c);
          }
        }

        // Prefer keyword-matched candidates; never rely on unmatched items when Gemini isn't available
        const hitMatched = collected.filter((c) => c.hits >= 1);
        const finalPool =
          hitMatched.length >= 2
            ? hitMatched
            : process.env.GEMINI_API_KEY
              ? collected
              : hitMatched;

        finalPool.sort((a, b) => b.score - a.score);
        if (finalPool.length > 0) {
          poolBySlide.set(slideNum, finalPool.slice(0, 9));
        }
      };

      let gatherCursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(4, slidesQueue.length) }, async () => {
          while (gatherCursor < slidesQueue.length && Date.now() - startWebMs < 12500) {
            const item = slidesQueue[gatherCursor++];
            await gatherForSlide(item);
          }
        })
      );

      // Phase B: Strict Gemini Batch Semantic Reranking & Irrelevance Rejection (-1)
      if (process.env.GEMINI_API_KEY && poolBySlide.size > 0 && Date.now() - startWebMs < 16000) {
        const slidesWithPools = slidesQueue
          .filter((item: any) => poolBySlide.has(Number(item?.slideNumber)))
          .map((item: any) => {
            const sNum = Number(item.slideNumber);
            const cands = poolBySlide.get(sNum) || [];
            const pair = bilingualQueries.get(sNum);
            const contextText = String(item?.slideText || item?.fallbackQuery || item?.query || '').slice(0, 200);
            const qLabel = [pair?.fa, pair?.en].filter(Boolean).join(' | ');
            return `Slide ${sNum} (Queries: ${qLabel || '-'}): "${contextText}"\nCandidates:\n${cands
              .map((c, idx) => `  [${idx}] ${c.title.slice(0, 95)} (${c.url.slice(0, 70)})`)
              .join('\n')}`;
          });

        if (slidesWithPools.length > 0) {
          const rerankPrompt = `You are a strict news photo editor. For EACH presentation slide, verify which candidates ACTUALLY depict the real-world person, organization, place, or specific event of that slide.
STRICT RULES:
- Return -1 in "picks" and [] in "keep" if NONE of the candidates clearly match the slide's real subject (NEVER choose an unrelated person, generic template, meme, logo, or off-topic photo).
- In "keep", list ALL candidate indices [0..N] that genuinely match the slide topic (best first).
Return ONLY valid JSON: {"picks":{"1":0,"2":-1},"keep":{"1":[0,2],"2":[]}}.

${slidesWithPools.join('\n\n')}`;

          for (const cand of buildGeminiCandidateList('gemini-3.5-flash-lite').slice(0, 2)) {
            if (Date.now() - startWebMs > 16500) break;
            try {
              const rr = await withTimeout(
                ai.models.generateContent({
                  model: cand.model,
                  contents: rerankPrompt,
                  config: { responseMimeType: 'application/json' },
                }),
                4800,
                `rerank-${cand.model}`
              );
              const parsed = JSON.parse(String(rr.text || '{}').replace(/^```json\s*/i, '').replace(/\s*```$/i, ''));
              const picks = parsed?.picks || {};
              const keepMap = parsed?.keep || {};

              for (const item of slidesQueue) {
                const sNum = Number(item?.slideNumber);
                const list = poolBySlide.get(sNum);
                if (!list) continue;

                const pickVal = picks[String(sNum)];
                const keepArr = Array.isArray(keepMap[String(sNum)])
                  ? keepMap[String(sNum)].map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n) && n >= 0 && n < list.length)
                  : null;

                if (Number(pickVal) === -1 || (keepArr && keepArr.length === 0)) {
                  poolBySlide.delete(sNum);
                  continue;
                }

                if (keepArr && keepArr.length > 0) {
                  const chosenIdx = Number(pickVal);
                  const orderedIndices =
                    Number.isInteger(chosenIdx) && chosenIdx >= 0 && chosenIdx < list.length
                      ? [chosenIdx, ...keepArr.filter((i: number) => i !== chosenIdx)]
                      : keepArr;
                  poolBySlide.set(sNum, orderedIndices.map((i: number) => list[i]));
                } else {
                  const chosenIdx = Number(pickVal);
                  if (Number.isInteger(chosenIdx) && chosenIdx >= 0 && chosenIdx < list.length) {
                    const chosen = list[chosenIdx];
                    const others = list.filter((c, i) => i !== chosenIdx && c.hits >= 1);
                    poolBySlide.set(sNum, [chosen, ...others]);
                  }
                }
              }
              break;
            } catch (err: any) {
              markModelCooldown(cand.model, err);
            }
          }
        }
      }

      // Phase C: Download primary image (unique per slide) + fast thumbnail alternatives
      const usedPrimaryUrls = new Set<string>();
      const images: Record<
        number,
        {
          dataUrl: string;
          sourceTitle: string;
          alternatives: Array<{ dataUrl: string; sourceTitle: string }>;
        }
      > = {};

      const downloadForSlide = async (item: any) => {
        if (Date.now() - startWebMs > 22500) return;
        const slideNum = Number(item?.slideNumber);
        const list = poolBySlide.get(slideNum) || [];
        if (!list.length) return;

        let primaryUrlUsed = '';
        let primaryDataUrl: string | null = null;
        let primaryTitle = '';

        for (const cand of list) {
          if (Date.now() - startWebMs > 22500) break;
          if (usedPrimaryUrls.has(cand.url)) continue;
          usedPrimaryUrls.add(cand.url);
          let dUrl = await fetchImageAsDataUrl(cand.url, 4000);
          if (!dUrl && cand.thumbUrl) {
            dUrl = await fetchImageAsDataUrl(cand.thumbUrl, 3000);
          }
          if (dUrl) {
            primaryUrlUsed = cand.url;
            primaryDataUrl = dUrl;
            primaryTitle = cand.title;
            break;
          }
        }

        if (!primaryDataUrl) return;

        const altCands = list.filter((c) => c.url !== primaryUrlUsed).slice(0, altLimit);
        const altResults = await Promise.all(
          altCands.map(async (c) => {
            if (Date.now() - startWebMs > 23200) return null;
            const fastUrl = c.thumbUrl || c.url;
            const dUrl = await fetchImageAsDataUrl(fastUrl, 2600);
            return dUrl ? { dataUrl: dUrl, sourceTitle: c.title } : null;
          })
        );

        const alternatives = altResults.filter((x): x is { dataUrl: string; sourceTitle: string } => Boolean(x));
        images[slideNum] = {
          dataUrl: primaryDataUrl,
          sourceTitle: primaryTitle,
          alternatives,
        };
      };

      let dlCursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(4, slidesQueue.length) }, async () => {
          while (dlCursor < slidesQueue.length && Date.now() - startWebMs <= 22500) {
            const item = slidesQueue[dlCursor++];
            await downloadForSlide(item);
          }
        })
      );

      return res.json({ images });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در جستجو و دریافت تصاویر وب برای اسلایدها.',
      });
    }
  });

  // ==========================================================================
  // Karaoke Studio FFmpeg Export Engine (Standard Camtasia MP4 + Alpha Overlays)
  // ==========================================================================
  type KaraokeExportMode = 'mp4_burn' | 'mov_alpha' | 'webm_alpha' | 'mp4_chroma';

  interface KaraokeJobState {
    jobId: string;
    dir: string;
    mode: KaraokeExportMode;
    width: number;
    height: number;
    chromaHex: string;
    keptIntervals: Array<{ start: number; end: number }>;
    totalDurationSec: number;
    hasVideoFile: boolean;
    videoPath: string | null;
    framesDir: string;
    outputPath: string | null;
    outputFileName: string;
    outputMimeType: string;
    status: 'uploading' | 'processing' | 'done' | 'error';
    progress: number;
    error?: string;
    createdAt: number;
  }

  const KARAOKE_JOBS_ROOT = path.join(os.tmpdir(), 'karaoke_ffmpeg_jobs');
  const karaokeJobs = new Map<string, KaraokeJobState>();
  const SAFE_KARAOKE_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
  const SAFE_FRAME_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;

  const cleanupOldKaraokeJobs = async () => {
    const cutoff = Date.now() - 25 * 60 * 1000;
    for (const [id, job] of karaokeJobs.entries()) {
      if (job.createdAt < cutoff && job.status !== 'processing') {
        karaokeJobs.delete(id);
        fs.promises.rm(job.dir, { recursive: true, force: true }).catch(() => {});
      }
    }
    try {
      if (fs.existsSync(KARAOKE_JOBS_ROOT)) {
        const entries = await fs.promises.readdir(KARAOKE_JOBS_ROOT, { withFileTypes: true });
        for (const ent of entries) {
          if (!ent.isDirectory()) continue;
          if (!karaokeJobs.has(ent.name)) {
            const fullPath = path.join(KARAOKE_JOBS_ROOT, ent.name);
            const stat = await fs.promises.stat(fullPath).catch(() => null);
            if (stat && stat.mtimeMs < cutoff) {
              await fs.promises.rm(fullPath, { recursive: true, force: true }).catch(() => {});
            }
          }
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  };

  const probeMediaStreams = (filePath: string): Promise<{ hasVideo: boolean; hasAudio: boolean; durationSec: number }> => {
    return new Promise((resolve) => {
      const proc = spawn('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type:format=duration',
        '-of',
        'json',
        filePath,
      ]);
      let out = '';
      proc.stdout.on('data', (d) => {
        out += d.toString();
      });
      proc.on('close', () => {
        try {
          const parsed = JSON.parse(out || '{}');
          const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
          const hasVideo = streams.some((s: any) => s?.codec_type === 'video');
          const hasAudio = streams.some((s: any) => s?.codec_type === 'audio');
          const durationSec = Number(parsed?.format?.duration) || 0;
          resolve({ hasVideo, hasAudio, durationSec });
        } catch {
          resolve({ hasVideo: true, hasAudio: false, durationSec: 0 });
        }
      });
      proc.on('error', () => {
        resolve({ hasVideo: true, hasAudio: false, durationSec: 0 });
      });
    });
  };

  const parseFfmpegTimeSeconds = (line: string): number | null => {
    const m = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  };

  app.post('/api/karaoke/job/start', async (req, res) => {
    try {
      await cleanupOldKaraokeJobs();
      const body = req.body || {};
      const allowedModes: KaraokeExportMode[] = ['mp4_burn', 'mov_alpha', 'webm_alpha', 'mp4_chroma'];
      const mode: KaraokeExportMode = allowedModes.includes(body.mode) ? body.mode : 'mp4_burn';
      const rawW = Math.max(320, Math.min(3840, Number(body.width) || 1280));
      const rawH = Math.max(240, Math.min(3840, Number(body.height) || 720));
      const width = Math.floor(rawW / 2) * 2;
      const height = Math.floor(rawH / 2) * 2;
      const chromaRaw = String(body.chromaHex || '00FF00').replace(/[^a-fA-F0-9]/g, '').slice(0, 6);
      const chromaHex = chromaRaw.length === 6 ? chromaRaw.toUpperCase() : '00FF00';
      const keptIntervals = Array.isArray(body.keptIntervals)
        ? body.keptIntervals
            .map((s: any) => ({
              start: Math.max(0, Number(s?.start) || 0),
              end: Math.max(0.05, Number(s?.end) || 0.05),
            }))
            .filter((s: { start: number; end: number }) => s.end > s.start + 0.03)
        : [];
      const totalDurationSec = Math.max(
        0.5,
        Number(body.totalDurationSec) ||
          keptIntervals.reduce((acc: number, s: { start: number; end: number }) => acc + (s.end - s.start), 0) ||
          5
      );
      const hasVideoFile = Boolean(body.hasVideoFile);
      const safeExt = String(body.videoExt || 'mp4')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 8) || 'mp4';

      const jobId = `kj_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const dir = path.join(KARAOKE_JOBS_ROOT, jobId);
      const framesDir = path.join(dir, 'frames');
      await fs.promises.mkdir(framesDir, { recursive: true });

      const videoPath = hasVideoFile ? path.join(dir, `input_video.${safeExt}`) : null;
      const job: KaraokeJobState = {
        jobId,
        dir,
        mode,
        width,
        height,
        chromaHex,
        keptIntervals,
        totalDurationSec,
        hasVideoFile,
        videoPath,
        framesDir,
        outputPath: null,
        outputFileName: 'export.mp4',
        outputMimeType: 'video/mp4',
        status: 'uploading',
        progress: 0,
        createdAt: Date.now(),
      };
      karaokeJobs.set(jobId, job);
      return res.json({ jobId, width, height });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در آغاز پروژه خروجی ویدیو' });
    }
  });

  app.post(
    '/api/karaoke/job/:jobId/video-chunk',
    express.raw({ type: 'application/octet-stream', limit: '16mb' }),
    async (req, res) => {
      try {
        const { jobId } = req.params;
        if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
          return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
        }
        const job = karaokeJobs.get(jobId);
        if (!job || !job.videoPath) {
          return res.status(404).json({ error: 'پروژه خروجی یافت نشد.' });
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          return res.status(400).json({ error: 'قطعه فایل خالی است.' });
        }
        await fs.promises.appendFile(job.videoPath, req.body);
        return res.json({ ok: true, bytes: req.body.length });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'خطا در ذخیره قطعه ویدیو' });
      }
    }
  );

  app.post('/api/karaoke/job/:jobId/overlay-batch', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = karaokeJobs.get(jobId);
      if (!job) {
        return res.status(404).json({ error: 'پروژه خروجی یافت نشد.' });
      }
      const frames = Array.isArray(req.body?.frames) ? req.body.frames : [];
      for (const fr of frames) {
        const key = String(fr?.key || '');
        if (!SAFE_FRAME_KEY_RE.test(key)) continue;
        const b64 = String(fr?.base64Png || '').replace(/^data:image\/\w+;base64,/, '');
        if (!b64) continue;
        const outFile = path.join(job.framesDir, `${key}.png`);
        await fs.promises.writeFile(outFile, Buffer.from(b64, 'base64'));
      }
      return res.json({ ok: true, saved: frames.length });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در ذخیره فریم‌های زیرنویس' });
    }
  });

  app.post('/api/karaoke/job/:jobId/render', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = karaokeJobs.get(jobId);
      if (!job) {
        return res.status(404).json({ error: 'پروژه خروجی یافت نشد.' });
      }

      const timeline = Array.isArray(req.body?.timeline) ? req.body.timeline : [];
      if (!timeline.length) {
        return res.status(400).json({ error: 'تایم‌لاین فریم‌های زیرنویس خالی است.' });
      }

      const baseFileName = String(req.body?.baseName || 'karaoke_video')
        .replace(/[^\p{L}\p{N}_-]+/gu, '_')
        .slice(0, 60) || 'karaoke_video';

      const concatLines: string[] = ['ffconcat version 1.0'];
      let lastValidFilePath = '';
      for (const item of timeline) {
        const key = String(item?.key || '');
        if (!SAFE_FRAME_KEY_RE.test(key)) continue;
        const pngPath = path.join(job.framesDir, `${key}.png`);
        if (!fs.existsSync(pngPath)) continue;
        const durSec = Math.max(0.01, Number(item?.durationSec) || 0.0333);
        const escapedPath = pngPath.replace(/'/g, "'\\''");
        concatLines.push(`file '${escapedPath}'`);
        concatLines.push(`duration ${durSec.toFixed(4)}`);
        lastValidFilePath = escapedPath;
      }
      if (!lastValidFilePath) {
        return res.status(400).json({ error: 'هیچ تصویر زیرنویسی برای رندر یافت نشد.' });
      }
      concatLines.push(`file '${lastValidFilePath}'`);

      const concatFilePath = path.join(job.dir, 'overlay_concat.txt');
      await fs.promises.writeFile(concatFilePath, concatLines.join('\n') + '\n', 'utf8');

      job.status = 'processing';
      job.progress = 4;

      // Run FFmpeg asynchronously so HTTP response returns immediately (zero proxy timeout)
      (async () => {
        try {
          let ffmpegArgs: string[] = [];
          const totalDur = Math.max(0.5, job.totalDurationSec);

          if (job.mode === 'mov_alpha') {
            job.outputFileName = `${baseFileName}_subtitle_transparent.mov`;
            job.outputMimeType = 'video/quicktime';
            job.outputPath = path.join(job.dir, 'output_overlay.mov');
            ffmpegArgs = [
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              concatFilePath,
              '-vf',
              'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=rgba',
              '-c:v',
              'png',
              '-pix_fmt',
              'rgba',
              '-r',
              '30',
              '-t',
              totalDur.toFixed(3),
              '-an',
              job.outputPath,
            ];
          } else if (job.mode === 'webm_alpha') {
            job.outputFileName = `${baseFileName}_subtitle_transparent.webm`;
            job.outputMimeType = 'video/webm';
            job.outputPath = path.join(job.dir, 'output_overlay.webm');
            ffmpegArgs = [
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              concatFilePath,
              '-vf',
              'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuva420p',
              '-c:v',
              'libvpx-vp9',
              '-pix_fmt',
              'yuva420p',
              '-b:v',
              '2500k',
              '-deadline',
              'realtime',
              '-cpu-used',
              '4',
              '-auto-alt-ref',
              '0',
              '-t',
              totalDur.toFixed(3),
              '-an',
              job.outputPath,
            ];
          } else if (job.mode === 'mp4_chroma') {
            job.outputFileName = `${baseFileName}_subtitle_chromakey.mp4`;
            job.outputMimeType = 'video/mp4';
            job.outputPath = path.join(job.dir, 'output_chroma.mp4');
            ffmpegArgs = [
              '-y',
              '-f',
              'lavfi',
              '-i',
              `color=c=0x${job.chromaHex}:s=${job.width}x${job.height}:r=30:d=${totalDur.toFixed(3)}`,
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              concatFilePath,
              '-filter_complex',
              '[1:v]fps=30[ov_cfr];[ov_cfr][0:v]scale2ref[ov][bg];[bg][ov]overlay=0:0:eof_action=pass,fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vout]',
              '-map',
              '[vout]',
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-crf',
              '15',
              '-profile:v',
              'main',
              '-level',
              '4.0',
              '-bf',
              '0',
              '-pix_fmt',
              'yuv420p',
              '-r',
              '30',
              '-brand',
              'mp42',
              '-movflags',
              '+faststart',
              '-t',
              totalDur.toFixed(3),
              '-an',
              job.outputPath,
            ];
          } else {
            // mp4_burn: Universal H.264 Main@L4.0 (no B-frames) + AAC 44.1kHz MP4 compatible with Camtasia 8+ & all players
            if (!job.videoPath || !fs.existsSync(job.videoPath)) {
              throw new Error('فایل ویدیو یا صوت اصلی به سرور ارسال نشده است.');
            }
            const probe = await probeMediaStreams(job.videoPath);
            if (!probe.hasVideo && !probe.hasAudio) {
              throw new Error('مسیر ویدیویی یا صوتی معتبری در فایل یافت نشد.');
            }

            job.outputFileName = `${baseFileName}_karaoke_standard.mp4`;
            job.outputMimeType = 'video/mp4';
            job.outputPath = path.join(job.dir, 'output_standard.mp4');

            const intervals =
              job.keptIntervals.length > 0
                ? job.keptIntervals
                : [{ start: 0, end: Math.max(0.5, probe.durationSec || totalDur) }];

            const filterParts: string[] = [];
            const vLabels: string[] = [];
            const aLabels: string[] = [];

            if (!probe.hasVideo) {
              // Audio-only source: create clean studio dark canvas [2:v] synced to trimmed audio [0:a] and subtitle overlay [1:v]
              filterParts.push('[2:v]fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]');
              if (intervals.length === 1 && intervals[0].start <= 0.04 && probe.durationSec > 0 && intervals[0].end >= probe.durationSec - 0.08) {
                filterParts.push('[0:a]aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]');
              } else {
                intervals.forEach((seg, idx) => {
                  const s = Math.max(0, seg.start).toFixed(3);
                  const e = Math.max(seg.start + 0.05, seg.end).toFixed(3);
                  filterParts.push(`[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[a${idx}]`);
                  aLabels.push(`[a${idx}]`);
                });
                if (intervals.length === 1) {
                  filterParts.push(`${aLabels[0]}aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                } else {
                  filterParts.push(`${aLabels.join('')}concat=n=${intervals.length}:v=0:a=1,aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                }
              }

              filterParts.push('[1:v]fps=30,setpts=PTS-STARTPTS[ov_cfr]');
              filterParts.push('[ov_cfr][vbase]scale2ref[ov][vref]');
              filterParts.push('[vref][ov]overlay=0:0:eof_action=pass,fps=30,format=yuv420p[vout]');

              ffmpegArgs = [
                '-y',
                '-i',
                job.videoPath,
                '-f',
                'concat',
                '-safe',
                '0',
                '-i',
                concatFilePath,
                '-f',
                'lavfi',
                '-i',
                `color=c=0x0b1120:s=${job.width}x${job.height}:r=30:d=${totalDur.toFixed(3)}`,
                '-filter_complex',
                filterParts.join(';'),
                '-map',
                '[vout]',
                '-map',
                '[abase]',
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '18',
                '-profile:v',
                'main',
                '-level',
                '4.0',
                '-bf',
                '0',
                '-pix_fmt',
                'yuv420p',
                '-r',
                '30',
                '-brand',
                'mp42',
                '-c:a',
                'aac',
                '-b:a',
                '192k',
                '-ar',
                '44100',
                '-ac',
                '2',
                '-t',
                totalDur.toFixed(3),
                '-movflags',
                '+faststart',
                job.outputPath,
              ];
            } else {
              if (intervals.length === 1 && intervals[0].start <= 0.04 && probe.durationSec > 0 && intervals[0].end >= probe.durationSec - 0.08) {
                filterParts.push('[0:v]fps=30,setpts=PTS-STARTPTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]');
                if (probe.hasAudio) {
                  filterParts.push('[0:a]aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]');
                }
              } else {
                intervals.forEach((seg, idx) => {
                  const s = Math.max(0, seg.start).toFixed(3);
                  const e = Math.max(seg.start + 0.05, seg.end).toFixed(3);
                  filterParts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS[v${idx}]`);
                  vLabels.push(`[v${idx}]`);
                  if (probe.hasAudio) {
                    filterParts.push(`[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[a${idx}]`);
                    aLabels.push(`[a${idx}]`);
                  }
                });
                if (intervals.length === 1) {
                  filterParts.push(`${vLabels[0]}fps=30,setpts=PTS-STARTPTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]`);
                  if (probe.hasAudio) {
                    filterParts.push(`${aLabels[0]}aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                  }
                } else {
                  filterParts.push(
                    `${vLabels.join('')}concat=n=${intervals.length}:v=1:a=0,fps=30,setpts=PTS-STARTPTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]`
                  );
                  if (probe.hasAudio) {
                    filterParts.push(`${aLabels.join('')}concat=n=${intervals.length}:v=0:a=1,aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                  }
                }
              }

              filterParts.push('[1:v]fps=30,setpts=PTS-STARTPTS[ov_cfr]');
              filterParts.push('[ov_cfr][vbase]scale2ref[ov][vref]');
              filterParts.push('[vref][ov]overlay=0:0:eof_action=pass,fps=30,format=yuv420p[vout]');

              ffmpegArgs = [
                '-y',
                '-i',
                job.videoPath,
                '-f',
                'concat',
                '-safe',
                '0',
                '-i',
                concatFilePath,
                '-filter_complex',
                filterParts.join(';'),
                '-map',
                '[vout]',
                ...(probe.hasAudio ? ['-map', '[abase]'] : []),
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '18',
                '-profile:v',
                'main',
                '-level',
                '4.0',
                '-bf',
                '0',
                '-pix_fmt',
                'yuv420p',
                '-r',
                '30',
                '-brand',
                'mp42',
                ...(probe.hasAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2'] : ['-an']),
                '-movflags',
                '+faststart',
                job.outputPath,
              ];
            }
          }

          await new Promise<void>((resolve, reject) => {
            const ff = spawn('ffmpeg', ffmpegArgs);
            let stderrTail = '';
            ff.stderr.on('data', (chunk) => {
              const txt = chunk.toString();
              stderrTail = (stderrTail + txt).slice(-1500);
              const t = parseFfmpegTimeSeconds(txt);
              if (t !== null && totalDur > 0) {
                const pct = Math.max(5, Math.min(97, Math.round((t / totalDur) * 95) + 4));
                job.progress = pct;
              }
            });
            ff.on('error', (err) => reject(err));
            ff.on('close', (code) => {
              if (code === 0 && job.outputPath && fs.existsSync(job.outputPath)) {
                resolve();
              } else {
                reject(new Error(`خطای موتور FFmpeg (کد ${code}): ${stderrTail.slice(-260)}`));
              }
            });
          });

          job.progress = 100;
          job.status = 'done';
        } catch (bgErr: any) {
          job.status = 'error';
          job.error = bgErr?.message || 'خطا در تبدیل ویدیو روی سرور';
        }
      })();

      return res.json({ ok: true, jobId });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در شروع رندر ویدیو' });
    }
  });

  app.get('/api/karaoke/job/:jobId/status', (req, res) => {
    const { jobId } = req.params;
    if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
      return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
    }
    const job = karaokeJobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: 'پروژه خروجی یافت نشد یا منقضی شده است.' });
    }
    let fileSize = 0;
    if (job.status === 'done' && job.outputPath && fs.existsSync(job.outputPath)) {
      try {
        fileSize = fs.statSync(job.outputPath).size;
      } catch {
        fileSize = 0;
      }
    }
    return res.json({
      status: job.status,
      progress: job.progress,
      error: job.error,
      fileName: job.outputFileName,
      mimeType: job.outputMimeType,
      fileSize,
    });
  });

  app.get('/api/karaoke/job/:jobId/download', async (req, res) => {
    const { jobId } = req.params;
    if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
      return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
    }
    const job = karaokeJobs.get(jobId);
    if (!job || job.status !== 'done' || !job.outputPath || !fs.existsSync(job.outputPath)) {
      return res.status(404).json({ error: 'فایل آماده دانلود یافت نشد.' });
    }

    res.setHeader('Cache-Control', 'no-store');
    const stat = await fs.promises.stat(job.outputPath);

    // Chunked binary transfer mode via ?offset=&length= (immune to preview gateway HTML interception or response size limits)
    if (req.query.offset !== undefined || req.query.length !== undefined) {
      const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
      const maxChunk = 8 * 1024 * 1024;
      const requestedLen = Math.max(1, Math.min(maxChunk, Math.floor(Number(req.query.length) || maxChunk)));
      if (offset >= stat.size) {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Total-Size', String(stat.size));
        return res.status(200).send(Buffer.alloc(0));
      }
      const readLen = Math.min(requestedLen, stat.size - offset);
      const buf = Buffer.allocUnsafe(readLen);
      const fh = await fs.promises.open(job.outputPath, 'r');
      try {
        await fh.read(buf, 0, readLen, offset);
      } finally {
        await fh.close();
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('X-Total-Size', String(stat.size));
      return res.status(200).send(buf);
    }

    res.setHeader('Content-Type', job.outputMimeType);
    return res.download(job.outputPath, job.outputFileName);
  });

  // ==========================================================================
  // 1. Free-Tier Direct Editorial Image & Artwork Engine (/api/gemini/generate-image)
  // ==========================================================================
  app.post('/api/gemini/generate-image', async (req, res) => {
    const tmpDir = path.join(os.tmpdir(), `gen_img_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    try {
      const {
        prompt,
        detailedReport,
        newsContext,
        aspectRatio = '16:9',
        quality = 'standard',
        referenceImageBase64,
        referenceImageMime,
        useWebSearch = true,
        webSearchOnly = false,
      } = req.body || {};

      const cleanPrompt = String(prompt || '').trim();
      const cleanReport = String(detailedReport || '').trim();
      const cleanNewsContext = String(newsContext || '').trim();
      if (!cleanPrompt && !cleanReport && !cleanNewsContext) {
        return res.status(400).json({ error: 'پرامپت تولید تصویر خالی است.' });
      }

      const aspectDimensions: Record<string, [number, number]> = {
        '16:9': quality === 'high' ? [1600, 900] : [1280, 720],
        '9:16': quality === 'high' ? [900, 1600] : [720, 1280],
        '1:1': quality === 'high' ? [1440, 1440] : [1080, 1080],
        '4:5': quality === 'high' ? [1080, 1350] : [864, 1080],
        '3:4': quality === 'high' ? [1080, 1440] : [810, 1080],
        '4:3': quality === 'high' ? [1440, 1080] : [1080, 810],
        '3:2': quality === 'high' ? [1500, 1000] : [1200, 800],
        '2:3': quality === 'high' ? [1000, 1500] : [800, 1200],
        '5:4': quality === 'high' ? [1350, 1080] : [1080, 864],
        '21:9': quality === 'high' ? [1680, 720] : [1260, 540],
      };
      const safeAspect = Object.prototype.hasOwnProperty.call(aspectDimensions, String(aspectRatio))
        ? String(aspectRatio)
        : '16:9';
      const [targetW, targetH] = aspectDimensions[safeAspect];

      await fs.promises.mkdir(tmpDir, { recursive: true });

      let searchQueries: string[] = [];
      let persianQueries: string[] = [];
      let primarySubject = '';
      let persianSubject = '';
      const groundedPageUrls: string[] = [];
      let svgArtwork = '';
      let usage: ServerTokenUsage | undefined;
      let modelUsed = 'gemini-4-hydrogen';

      const parseLooseJson = (rawText: string): any => {
        const cleaned = String(rawText || '')
          .trim()
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        try {
          return JSON.parse(cleaned);
        } catch {
          const firstBrace = cleaned.indexOf('{');
          const lastBrace = cleaned.lastIndexOf('}');
          if (firstBrace !== -1 && lastBrace > firstBrace) {
            return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
          }
          throw new Error('JSON parse failed');
        }
      };

      const mergeUsage = (next?: ServerTokenUsage) => {
        if (!next) return;
        if (!usage) {
          usage = { ...next };
        } else {
          usage = {
            promptTokens: (usage.promptTokens || 0) + (next.promptTokens || 0),
            completionTokens: (usage.completionTokens || 0) + (next.completionTokens || 0),
            totalTokens: (usage.totalTokens || 0) + (next.totalTokens || 0),
            isExact: Boolean(usage.isExact && next.isExact),
          };
        }
      };

      const directorContextBlock = `${
        cleanNewsContext
          ? `Original News Text & Image/Video Analysis (PRIORITY #1 — extract exact people, organizations, event, city/venue from here):\n${cleanNewsContext.slice(0, 2000)}\n\n`
          : ''
      }${
        cleanReport
          ? `Detailed Visual Director Analysis Report (PRIORITY #2 — use Section 1 subject & key context, IGNORE font/color/layout instructions):\n${cleanReport.slice(0, 1300)}\n\n`
          : ''
      }Visual Prompt (PRIORITY #3 — secondary visual subject hints only, ignore camera/style words):\n${cleanPrompt.slice(0, 750)}`;

      // Step 1: Extract real-world person/organization/event queries in BOTH Persian & English + grounded URLs
      if (useWebSearch && process.env.GEMINI_API_KEY) {
        const queryPrompt = `You are an expert news photojournalism researcher.
Read Priority #1 (Original News Text & Analysis) and Priority #2 (Detailed Report) carefully to identify the EXACT real-world people, organizations, places, and current event.
Return ONLY valid JSON (no markdown fences):
{
  "primarySubject": "Exact 2-4 word English name of the main real-world person, organization, or place (e.g. 'Maryam Rajavi', 'Tehran Azadi Tower', 'European Parliament')",
  "persianSubject": "Exact 2-4 word Persian name of the primary person, organization, or place (e.g. 'مریم رجوی' or 'پارلمان اروپا')",
  "persianQueries": [
    "Exact 2-5 word Persian news photo query combining main person/org + event/location (e.g. 'دیدار مریم رجوی پارلمان اروپا')",
    "Secondary 2-4 word Persian news query for the core subject/event"
  ],
  "searchQueries": [
    "Exact 3-5 word English news photo query with main person/entity + event/location (e.g. 'Maryam Rajavi European Parliament Brussels')",
    "Primary person/organization + meeting/conference/protest context (3-5 English words)",
    "Specific place, institution, or news event photo query (3-5 English words)"
  ]
}
CRITICAL RULES:
- Base queries on the ACTUAL REAL NEWS SUBJECT, PERSON, AND EVENT from Priority #1 and #2 — NEVER output generic decorative words, camera jargon, or AI art terms (4k, cinematic, editorial, photorealistic, studio, dramatic, lighting, bokeh, illustration, shot, wide angle, high contrast, concept, background).
- Always accurately transliterate/translate Persian names and institutions into their standard international news/Wikipedia spellings.

${directorContextBlock}`;

        const parts: any[] = [{ text: queryPrompt }];
        if (referenceImageBase64 && typeof referenceImageBase64 === 'string') {
          parts.push({
            inlineData: {
              mimeType: referenceImageMime || 'image/jpeg',
              data: referenceImageBase64,
            },
          });
        }

        const applyParsedQueries = (parsed: any) => {
          if (typeof parsed?.primarySubject === 'string' && parsed.primarySubject.trim()) {
            primarySubject = parsed.primarySubject.trim();
          }
          if (typeof parsed?.persianSubject === 'string' && parsed.persianSubject.trim()) {
            persianSubject = parsed.persianSubject.trim();
          }
          if (Array.isArray(parsed?.persianQueries) && parsed.persianQueries.length > 0) {
            persianQueries = parsed.persianQueries
              .map((q: any) => String(q || '').trim())
              .filter((q: string) => q.length >= 2)
              .slice(0, 3);
          }
          if (Array.isArray(parsed?.searchQueries) && parsed.searchQueries.length > 0) {
            searchQueries = parsed.searchQueries
              .map((q: any) => String(q || '').trim())
              .filter((q: string) => q.length >= 2)
              .slice(0, 4);
          }
        };

        // 1A: Try Google Search Grounding first to collect grounded editorial URLs & accurate entity names
        for (const cand of buildGeminiCandidateList('gemini-4-hydrogen').slice(0, 2)) {
          try {
            const cfg: Record<string, any> = {
              tools: [{ googleSearch: {} }],
            };
            const aiResp: any = await withTimeout(
              ai.models.generateContent({
                model: cand.model,
                contents: { parts },
                config: cfg,
              }),
              11000,
              `img-ground-${cand.model}`
            );

            const chunks = aiResp?.candidates?.[0]?.groundingMetadata?.groundingChunks;
            if (Array.isArray(chunks)) {
              for (const ch of chunks) {
                const u = String(ch?.web?.uri || '').trim();
                if (u.startsWith('http') && !groundedPageUrls.includes(u)) {
                  groundedPageUrls.push(u);
                }
              }
            }

            const rawText = String(aiResp?.text || '');
            try {
              const parsed = parseLooseJson(rawText);
              applyParsedQueries(parsed);
            } catch {
              // Still keep groundedPageUrls even if JSON formatting varied
            }
            modelUsed = cand.model;
            mergeUsage(extractGeminiUsage(aiResp, queryPrompt.length, rawText.length));
            if (searchQueries.length > 0 || persianQueries.length > 0 || groundedPageUrls.length > 0) break;
          } catch (err: any) {
            markModelCooldown(cand.model, err);
          }
        }

        // 1B: Fast strict-JSON fallback if grounded call didn't return clean searchQueries
        if (searchQueries.length === 0 && persianQueries.length === 0) {
          for (const cand of buildGeminiCandidateList('gemini-4-hydrogen').slice(0, 2)) {
            try {
              const cfg: Record<string, any> = {
                responseMimeType: 'application/json',
              };
              if (cand.thinkingLevel) {
                cfg.thinkingConfig = { thinkingLevel: cand.thinkingLevel };
              }
              const aiResp = await withTimeout(
                ai.models.generateContent({
                  model: cand.model,
                  contents: { parts },
                  config: cfg,
                }),
                9000,
                `img-query-${cand.model}`
              );
              const parsed = parseLooseJson(String(aiResp.text || ''));
              applyParsedQueries(parsed);
              modelUsed = cand.model;
              mergeUsage(extractGeminiUsage(aiResp, queryPrompt.length, String(aiResp.text || '').length));
              if (searchQueries.length > 0 || persianQueries.length > 0) break;
            } catch (err: any) {
              markModelCooldown(cand.model, err);
            }
          }
        }
      }

      if (searchQueries.length === 0 && persianQueries.length === 0) {
        const fallbackSource = `${cleanNewsContext ? cleanNewsContext.slice(0, 450) + ' ' : ''}${cleanReport ? cleanReport.slice(0, 300) + ' ' : ''}${cleanPrompt}`;
        const fallbackClean = fallbackSource
          .replace(
            /\b(photorealistic|ultra realistic|editorial|cinematic|lighting|mood|16:9|9:16|widescreen|no text|watermark|high quality|dramatic|studio|4k|8k|photography|photograph|illustration|no letters|no captions|clean background only|ar)\b/gi,
            ' '
          )
          .replace(/--\w+\s+\S+/g, ' ')
          .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .split(' ')
          .filter(Boolean)
          .slice(0, 5)
          .join(' ');
        if (fallbackClean) {
          if (/[\u0600-\u06FF]/.test(fallbackClean)) persianQueries = [fallbackClean];
          else searchQueries = [fallbackClean];
        }
      }
      // Guarantee bilingual pair when only Persian or only English queries exist
      if (useWebSearch && process.env.GEMINI_API_KEY && (persianQueries.length === 0 || searchQueries.length === 0)) {
        const seedText = persianQueries[0] || searchQueries[0] || cleanNewsContext.slice(0, 180) || cleanPrompt.slice(0, 180);
        if (seedText) {
          for (const cand of buildGeminiCandidateList('gemini-3.5-flash-lite').slice(0, 2)) {
            try {
              const pairResp = await withTimeout(
                ai.models.generateContent({
                  model: cand.model,
                  contents: `Translate/transliterate this news image topic into BOTH a 2-5 word Persian web search query AND a 2-5 word English web search query (exact real-world names/places/events). Return ONLY JSON: {"fa":"...","en":"..."}.\nTopic: ${seedText}`,
                  config: { responseMimeType: 'application/json' },
                }),
                3800,
                `img-bilingual-${cand.model}`
              );
              const pairJson = parseLooseJson(String(pairResp.text || '{}'));
              if (persianQueries.length === 0 && typeof pairJson?.fa === 'string' && pairJson.fa.trim()) {
                persianQueries = [pairJson.fa.trim()];
              }
              if (searchQueries.length === 0 && typeof pairJson?.en === 'string' && pairJson.en.trim()) {
                searchQueries = [pairJson.en.trim()];
              }
              break;
            } catch (err: any) {
              markModelCooldown(cand.model, err);
            }
          }
        }
      }
      if (!primarySubject && searchQueries[0]) {
        primarySubject = searchQueries[0].split(/\s+/).slice(0, 3).join(' ');
      }
      if (!persianSubject && persianQueries[0]) {
        persianSubject = persianQueries[0].split(/\s+/).slice(0, 3).join(' ');
      }

      const runFfmpegCmd = (args: string[]) =>
        new Promise<void>((resolve, reject) => {
          const ff = spawn('ffmpeg', args);
          let tail = '';
          ff.stderr.on('data', (d) => {
            tail = (tail + d.toString()).slice(-700);
          });
          ff.on('error', reject);
          ff.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`FFmpeg (${code}): ${tail.slice(-180)}`));
          });
        });

      // Step 2: Simultaneous Bilingual (FA + EN) Real Web Editorial Photo Retrieval with Strict Relevance Gate
      if (useWebSearch && (searchQueries.length > 0 || persianQueries.length > 0 || groundedPageUrls.length > 0)) {
        const BROWSER_UA =
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
        const isAllowedPhoto = (url: string): boolean => {
          const l = url.toLowerCase();
          if (!l.startsWith('http')) return false;
          if (/\.(svg|pdf|tif|tiff|gif|ico)(\?|$)/i.test(l) || l.includes('.svg/')) return false;
          if (
            /shutterstock|istockphoto|alamy|gettyimages|123rf|depositphotos|dreamstime|vecteezy|freepik|stock\.adobe|megapixl|stablediffusionweb|civitai|prompthero|lexica\.art|midjourney|craiyon|nightcafe|playgroundai|wallpaperaccess|wallpapercave|pinterest|clipart|pngtree|cleanpng|kisspng/i.test(
              l
            )
          ) {
            return false;
          }
          if (/favicon|sprite|spacer|placeholder|avatar-default|default[-_]?(social|og|share|thumb)|site[-_]?icon|apple-touch-icon|brand[-_]?logo|logo[-_]default|header[-_]logo/i.test(l)) {
            return false;
          }
          return true;
        };

        const relevanceKeywords = Array.from(
          new Set(
            [primarySubject, persianSubject, ...persianQueries, ...searchQueries]
              .join(' ')
              .toLowerCase()
              .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
              .split(/\s+/)
              .filter(
                (w) =>
                  w.length >= 2 &&
                  !/^(the|and|for|with|from|into|about|photo|news|image|report|story|در|با|به|از|این|آن|یک|یا|را|برای|عکس|خبر|گزارش|تصویر)$/.test(
                    w
                  )
              )
          )
        );

        const computeCandidateRelevance = (
          titleOrMeta: string,
          imgUrl: string,
          baseScore: number
        ): { hits: number; score: number } => {
          const hay = `${titleOrMeta} ${imgUrl}`.toLowerCase();
          if (/logo|avatar|icon|template|mockup|clipart|banner[-_]?ad|placeholder|wallpaper|meme/i.test(hay)) {
            return { hits: 0, score: -5 };
          }
          let hits = 0;
          for (const kw of relevanceKeywords) {
            if (hay.includes(kw)) hits += 1;
          }
          return { hits, score: hits > 0 ? baseScore + hits * 2.8 : 0 };
        };

        const candidateList: Array<{
          url: string;
          referer?: string;
          queryUsed: string;
          title: string;
          hits: number;
          score: number;
        }> = [];
        const seenUrl = new Set<string>();
        const pushCandidate = (
          url: string,
          queryUsed: string,
          title: string,
          hits: number,
          score: number,
          referer?: string
        ) => {
          const cleanU = String(url || '').replace(/&amp;/g, '&').trim();
          if (!cleanU || !isAllowedPhoto(cleanU) || seenUrl.has(cleanU) || score <= 0 || hits <= 0) return;
          seenUrl.add(cleanU);
          candidateList.push({ url: cleanU, referer, queryUsed, title: title || queryUsed, hits, score });
        };

        // Always assemble BOTH Persian & English queries so neither language starves the other
        const faQueryPool = Array.from(new Set([...persianQueries, persianSubject].map((s) => s.trim()).filter(Boolean))).slice(0, 2);
        const enQueryPool = Array.from(new Set([...searchQueries, primarySubject].map((s) => s.trim()).filter(Boolean))).slice(0, 2);
        const bingQueries = Array.from(new Set([...faQueryPool, ...enQueryPool]));

        const runBingDirect = async () =>
          Promise.all(
            bingQueries.map(async (q, qIdx) => {
              try {
                const hasPersian = /[\u0600-\u06FF]/.test(q);
                const bingUrl = `https://www.bing.com/images/async?q=${encodeURIComponent(q)}&first=1&count=16&adlt=moderate&qft=+filterui:imagesize-large&mkt=${hasPersian ? 'fa-IR' : 'en-US'}`;
                const bResp = await withTimeout(
                  fetch(bingUrl, {
                    headers: {
                      'User-Agent': BROWSER_UA,
                      'Accept-Language': hasPersian ? 'fa-IR,fa;q=0.9,en;q=0.8' : 'en-US,en;q=0.9',
                    },
                  }),
                  4200,
                  'bing-direct-img'
                );
                if (!bResp.ok) return;
                const html = await bResp.text();
                let rank = 0;
                for (const m of html.matchAll(/\bm="(\{[^"]+\})"/g)) {
                  try {
                    const decoded = m[1]
                      .replace(/&quot;/g, '"')
                      .replace(/&amp;/g, '&')
                      .replace(/&lt;/g, '<')
                      .replace(/&gt;/g, '>');
                    const obj = JSON.parse(decoded);
                    const u = String(obj?.murl || '').trim();
                    const purl = String(obj?.purl || '').trim();
                    const imgTitle = String(obj?.t || '').trim();
                    if (u) {
                      const base = (qIdx === 0 ? 3.5 : 2.5) + Math.max(0, 2 - rank * 0.2);
                      const { hits, score } = computeCandidateRelevance(imgTitle, u, base);
                      pushCandidate(u, q, imgTitle, hits, score, purl || 'https://www.bing.com/');
                      rank += 1;
                    }
                  } catch {
                    // skip malformed match
                  }
                  if (rank >= 8) break;
                }
              } catch {
                // ignore query failure
              }
            })
          );

        const ddgQueries = Array.from(new Set([faQueryPool[0], enQueryPool[0]].filter((s): s is string => Boolean(s))));
        const runDdgDirect = async () =>
          Promise.all(
            ddgQueries.map(async (q) => {
              try {
                const pageResp = await withTimeout(
                  fetch(`https://duckduckgo.com/?q=${encodeURIComponent(q)}&iax=images&ia=images`, {
                    headers: { 'User-Agent': BROWSER_UA },
                  }),
                  3200,
                  'ddg-direct-init'
                );
                if (!pageResp.ok) return;
                const html = await pageResp.text();
                const vqd =
                  html.match(/vqd=["']?([^"'&]+)["']?/)?.[1] ||
                  html.match(/vqd=([0-9-]+)/)?.[1];
                if (!vqd) return;
                const hasPersian = /[\u0600-\u06FF]/.test(q);
                const apiResp = await withTimeout(
                  fetch(
                    `https://duckduckgo.com/i.js?l=${hasPersian ? 'ir-fa' : 'us-en'}&o=json&q=${encodeURIComponent(q)}&vqd=${encodeURIComponent(vqd)}&f=,,,,,&p=1`,
                    {
                      headers: {
                        'User-Agent': BROWSER_UA,
                        Referer: 'https://duckduckgo.com/',
                        Accept: 'application/json',
                      },
                    }
                  ),
                  3600,
                  'ddg-direct-json'
                );
                if (!apiResp.ok) return;
                const data: any = await apiResp.json().catch(() => null);
                for (const r of (Array.isArray(data?.results) ? data.results : []).slice(0, 10)) {
                  const u = String(r?.image || '').trim();
                  const title = String(r?.title || '').trim();
                  const w = Number(r?.width || 0);
                  const h = Number(r?.height || 0);
                  if (!u || (w > 0 && w < 380)) continue;
                  if (w > 0 && h > 0 && (w / h > 3.2 || h / w > 2.2)) continue;
                  const { hits, score } = computeCandidateRelevance(title, u, 2.8);
                  pushCandidate(u, q, title, hits, score, String(r?.url || 'https://duckduckgo.com/'));
                }
              } catch {
                // ignore ddg failure
              }
            })
          );

        const wikiQueries: Array<{ lang: 'en' | 'fa'; q: string }> = [];
        if (persianSubject) wikiQueries.push({ lang: 'fa', q: persianSubject });
        if (primarySubject) wikiQueries.push({ lang: 'en', q: primarySubject });
        if (persianQueries[0] && persianQueries[0] !== persianSubject) wikiQueries.push({ lang: 'fa', q: persianQueries[0] });
        if (searchQueries[0] && searchQueries[0] !== primarySubject) wikiQueries.push({ lang: 'en', q: searchQueries[0] });

        const runWikiDirect = async () =>
          Promise.all(
            wikiQueries.map(async ({ lang, q }) => {
              try {
                const ep = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=4&prop=pageimages&piprop=original|thumbnail&pithumbsize=1280&format=json`;
                const wResp = await withTimeout(
                  fetch(ep, { headers: { 'User-Agent': 'XContentStudio/1.0' } }),
                  3500,
                  `wiki-${lang}-img`
                );
                if (!wResp.ok) return;
                const wData: any = await wResp.json().catch(() => null);
                for (const p of Object.values(wData?.query?.pages || {}) as any[]) {
                  const thumbUrl = String(p?.thumbnail?.source || p?.original?.source || '').trim();
                  const pageTitle = String(p?.title || '');
                  if (thumbUrl) {
                    const { hits, score } = computeCandidateRelevance(pageTitle, thumbUrl, 3.2);
                    pushCandidate(thumbUrl, q, pageTitle, hits, score, `https://${lang}.wikipedia.org/`);
                  }
                }
              } catch {
                // ignore wiki error
              }
            })
          );

        const runGroundedOg = async () =>
          Promise.all(
            groundedPageUrls.slice(0, 6).map(async (pageUrl) => {
              try {
                const resp = await withTimeout(
                  fetch(pageUrl, {
                    headers: {
                      'User-Agent': BROWSER_UA,
                      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
                      'Accept-Language': 'en-US,en;q=0.9,fa;q=0.8',
                    },
                  }),
                  3200,
                  'grounded-og'
                );
                if (!resp.ok) return;
                const html = (await resp.text()).slice(0, 90000);
                const pageTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim();
                const ogDesc = (html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1] || '').trim();
                const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
                for (const tag of metaTags) {
                  if (!/(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["']/i.test(tag)) {
                    continue;
                  }
                  const contentMatch = tag.match(/content\s*=\s*["']([^"']+)["']/i);
                  if (contentMatch?.[1]) {
                    try {
                      const resolvedUrl = new URL(contentMatch[1], pageUrl).toString();
                      const { hits, score } = computeCandidateRelevance(`${pageTitle} ${ogDesc}`, resolvedUrl, 2.5);
                      pushCandidate(resolvedUrl, persianQueries[0] || primarySubject || searchQueries[0] || 'خبر مرتبط', pageTitle || ogDesc, hits, score, pageUrl);
                    } catch {
                      // skip invalid url
                    }
                  }
                }
              } catch {
                // skip unreachable page
              }
            })
          );

        const commonsQueries = Array.from(new Set([primarySubject, searchQueries[0], persianSubject].filter(Boolean))).slice(0, 2);
        const runCommonsDirect = async () =>
          Promise.all(
            commonsQueries.map(async (q) => {
              try {
                const wikiEp = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q)}&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=1280&format=json`;
                const wResp = await withTimeout(
                  fetch(wikiEp, { headers: { 'User-Agent': 'XContentStudio/1.0' } }),
                  3500,
                  'commons-direct-img'
                );
                if (!wResp.ok) return;
                const wData: any = await wResp.json().catch(() => null);
                for (const p of Object.values(wData?.query?.pages || {}) as any[]) {
                  const info = Array.isArray(p?.imageinfo) ? p.imageinfo[0] : null;
                  const u = String(info?.thumburl || info?.url || '').trim();
                  const pTitle = String(p?.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, '');
                  if (u) {
                    const { hits, score } = computeCandidateRelevance(pTitle, u, 2);
                    pushCandidate(u, q, pTitle, hits, score, 'https://commons.wikimedia.org/');
                  }
                }
              } catch {
                // ignore
              }
            })
          );

        await Promise.all([runBingDirect(), runDdgDirect(), runWikiDirect(), runGroundedOg(), runCommonsDirect()]);

        // Sort all gathered candidates by subject relevance descending
        candidateList.sort((a, b) => b.score - a.score);

        // Strict Gemini verification: filter out unrelated people, places, templates, or off-topic hits
        let vettedCandidates = candidateList;
        if (process.env.GEMINI_API_KEY && candidateList.length > 0) {
          const topSlice = candidateList.slice(0, 12);
          const filterPrompt = `You are a strict photojournalism editor. Verify which candidate web photos GENUINELY depict the real-world news subject below.
News Subject: "${persianSubject || ''} | ${primarySubject || ''}"
Context: "${(cleanNewsContext || cleanPrompt).slice(0, 320)}"

Candidates:
${topSlice.map((c, idx) => `[${idx}] ${c.title.slice(0, 100)} (${c.url.slice(0, 75)})`).join('\n')}

Return ONLY JSON: {"relevantIndices": [0, 2]}
STRICT RULE: Include ONLY candidates that accurately match this exact subject/event. If NONE of them genuinely match (or they are unrelated people, logos, ads, or generic stock), return {"relevantIndices": []}.`;
          for (const cand of buildGeminiCandidateList('gemini-3.5-flash-lite').slice(0, 2)) {
            try {
              const fResp = await withTimeout(
                ai.models.generateContent({
                  model: cand.model,
                  contents: filterPrompt,
                  config: { responseMimeType: 'application/json' },
                }),
                3800,
                `img-vet-${cand.model}`
              );
              const parsed = parseLooseJson(String(fResp.text || '{}'));
              if (Array.isArray(parsed?.relevantIndices)) {
                const validIndices = parsed.relevantIndices
                  .map((n: any) => Number(n))
                  .filter((n: number) => Number.isInteger(n) && n >= 0 && n < topSlice.length);
                vettedCandidates = validIndices.map((idx: number) => topSlice[idx]);
              }
              break;
            } catch (err: any) {
              markModelCooldown(cand.model, err);
            }
          }
        }

        // Download & FFmpeg-crop up to 3 distinct verified editorial photos
        const collectedPhotos: Array<{
          imageDataUrl: string;
          imageBase64: string;
          mimeType: string;
          queryUsed: string;
        }> = [];
        const seenBufFingerprints = new Set<string>();

        for (let i = 0; i < Math.min(14, vettedCandidates.length) && collectedPhotos.length < 3; i++) {
          const { url, referer, queryUsed } = vettedCandidates[i];
          try {
            let parsedOrigin = 'https://www.bing.com/';
            try {
              parsedOrigin = referer ? new URL(referer).origin + '/' : new URL(url).origin + '/';
            } catch {
              parsedOrigin = 'https://www.bing.com/';
            }

            const imgResp = await withTimeout(
              fetch(url, {
                headers: {
                  'User-Agent': BROWSER_UA,
                  Referer: parsedOrigin,
                  Accept: 'image/jpeg,image/png,image/webp,image/*,*/*;q=0.8',
                },
              }),
              4500,
              'dl-direct-img'
            );
            if (!imgResp.ok) continue;
            const ctype = (imgResp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
            if (!ctype.startsWith('image/') || ctype.includes('svg') || ctype.includes('icon')) continue;
            const buf = Buffer.from(await imgResp.arrayBuffer());
            if (buf.byteLength < 6000 || buf.byteLength > 10 * 1024 * 1024) continue;

            const fp = `${buf.byteLength}_${buf.subarray(0, 24).toString('hex')}`;
            if (seenBufFingerprints.has(fp)) continue;
            seenBufFingerprints.add(fp);

            const ext = ctype.includes('png') ? 'png' : ctype.includes('webp') ? 'webp' : 'jpg';
            const inPath = path.join(tmpDir, `src_${i}.${ext}`);
            const outPath = path.join(tmpDir, `cropped_${i}.jpg`);
            await fs.promises.writeFile(inPath, buf);

            await runFfmpegCmd([
              '-y',
              '-i',
              inPath,
              '-vf',
              `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},eq=contrast=1.04:saturation=1.05`,
              '-frames:v',
              '1',
              '-q:v',
              '3',
              outPath,
            ]);

            if (fs.existsSync(outPath)) {
              const outBuf = await fs.promises.readFile(outPath);
              const imageBase64 = outBuf.toString('base64');
              collectedPhotos.push({
                imageDataUrl: `data:image/jpeg;base64,${imageBase64}`,
                imageBase64,
                mimeType: 'image/jpeg',
                queryUsed,
              });
            }
          } catch {
            // try next candidate
          }
        }

        if (collectedPhotos.length > 0) {
          const primaryPhoto = collectedPhotos[0];
          return res.json({
            imageDataUrl: primaryPhoto.imageDataUrl,
            imageBase64: primaryPhoto.imageBase64,
            mimeType: primaryPhoto.mimeType,
            sourceType: 'web_photo',
            modelUsed: `${modelUsed} + Web Photo (${safeAspect})`,
            note: cleanReport
              ? `عکس واقعی وب بر اساس جستجوی دوزبانه (فارسی و انگلیسی) یافت شد (${primaryPhoto.queryUsed})`
              : `عکس واقعی وب بر اساس جستجوی دوزبانه یافت شد (${primaryPhoto.queryUsed})`,
            alternatives: collectedPhotos.map((p) => ({
              imageDataUrl: p.imageDataUrl,
              imageBase64: p.imageBase64,
              mimeType: p.mimeType,
              queryUsed: p.queryUsed,
            })),
            usage,
          });
        }
      }

      if (useWebSearch && webSearchOnly) {
        return res.status(404).json({
          noRelevantFound: true,
          error: 'عکس واقعی و مرتبطی در وب (فارسی و انگلیسی) برای این موضوع پیدا نشد؛ از آوردن عکس بی‌ربط صرف‌نظر شد.',
        });
      }

      // Step 3: Render AI-crafted Vector Editorial SVG -> crisp PNG via FFmpeg (librsvg)
      if (process.env.GEMINI_API_KEY) {
        const svgPrompt = `You are a visual news SVG art director.
Return STRICT JSON ONLY:
{
  "svgArtwork": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 ${targetW} ${targetH}\\" width=\\"${targetW}\\" height=\\"${targetH}\\">...</svg>"
}
Requirements:
- Rich dramatic multi-layered editorial vector backdrop matching the news mood and theme.
- Use <defs> with multi-stop <linearGradient> and <radialGradient>, layered atmospheric silhouettes, architectural or symbolic geometry, horizon glow, and subtle light beams.
- STRICTLY NO <text>, <tspan>, letters, numbers, scripts, or external URLs inside the SVG.
- Exact viewBox="0 0 ${targetW} ${targetH}".

${directorContextBlock}`;

        const svgParts: any[] = [{ text: svgPrompt }];
        if (referenceImageBase64 && typeof referenceImageBase64 === 'string') {
          svgParts.push({
            inlineData: {
              mimeType: referenceImageMime || 'image/jpeg',
              data: referenceImageBase64,
            },
          });
        }

        for (const cand of buildGeminiCandidateList('gemini-4-hydrogen').slice(0, 2)) {
          try {
            const cfg: Record<string, any> = { responseMimeType: 'application/json' };
            if (cand.thinkingLevel) cfg.thinkingConfig = { thinkingLevel: cand.thinkingLevel };
            const aiResp = await withTimeout(
              ai.models.generateContent({
                model: cand.model,
                contents: { parts: svgParts },
                config: cfg,
              }),
              11000,
              `img-svg-${cand.model}`
            );
            const parsed = parseLooseJson(String(aiResp.text || ''));
            if (typeof parsed?.svgArtwork === 'string' && parsed.svgArtwork.includes('<svg')) {
              svgArtwork = parsed.svgArtwork;
            }
            modelUsed = cand.model;
            mergeUsage(extractGeminiUsage(aiResp, svgPrompt.length, String(aiResp.text || '').length));
            if (svgArtwork) break;
          } catch (err: any) {
            markModelCooldown(cand.model, err);
          }
        }
      }

      const sanitizeSvg = (rawSvg: string): string => {
        let s = String(rawSvg || '').trim();
        const startIdx = s.indexOf('<svg');
        const endIdx = s.lastIndexOf('</svg>');
        if (startIdx === -1 || endIdx === -1) return '';
        s = s.slice(startIdx, endIdx + 6);
        s = s
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
          .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
          .replace(/javascript:/gi, '')
          .replace(/<text[\s\S]*?<\/text>/gi, '');
        if (!/xmlns=/i.test(s)) {
          s = s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
        }
        s = s.replace(/<svg\b([^>]*)>/i, (_full, attrs) => {
          const cleanedAttrs = String(attrs || '')
            .replace(/\s+(width|height|viewBox)\s*=\s*(['"])[^'"]*\2/gi, '');
          return `<svg${cleanedAttrs} width="${targetW}" height="${targetH}" viewBox="0 0 ${targetW} ${targetH}">`;
        });
        return s;
      };

      const buildFallbackEditorialSvg = (): string => {
        const palettes = [
          ['#090d16', '#1e293b', '#38bdf8', '#f59e0b'],
          ['#1a0910', '#4c0519', '#fb7185', '#fbbf24'],
          ['#041c1a', '#0f4c5c', '#34d399', '#38bdf8'],
          ['#0f172a', '#312e81', '#818cf8', '#f472b6'],
        ];
        let hash = 0;
        const seedText = cleanPrompt || cleanReport || cleanNewsContext;
        for (let i = 0; i < seedText.length; i++) hash = (hash * 31 + seedText.charCodeAt(i)) | 0;
        const pal = palettes[Math.abs(hash) % palettes.length];
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}" viewBox="0 0 ${targetW} ${targetH}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${pal[0]}"/>
      <stop offset="55%" stop-color="${pal[1]}"/>
      <stop offset="100%" stop-color="#020617"/>
    </linearGradient>
    <radialGradient id="glow1" cx="0.78" cy="0.22" r="0.55">
      <stop offset="0%" stop-color="${pal[2]}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${pal[2]}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="0.18" cy="0.82" r="0.5">
      <stop offset="0%" stop-color="${pal[3]}" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="${pal[3]}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${targetW}" height="${targetH}" fill="url(#bg)"/>
  <rect width="${targetW}" height="${targetH}" fill="url(#glow1)"/>
  <rect width="${targetW}" height="${targetH}" fill="url(#glow2)"/>
  <polygon points="0,${Math.round(targetH * 0.72)} ${Math.round(targetW * 0.45)},${Math.round(targetH * 0.56)} ${targetW},${Math.round(targetH * 0.78)} ${targetW},${targetH} 0,${targetH}" fill="#020617" fill-opacity="0.55"/>
  <circle cx="${Math.round(targetW * 0.76)}" cy="${Math.round(targetH * 0.28)}" r="${Math.round(Math.min(targetW, targetH) * 0.16)}" fill="none" stroke="${pal[2]}" stroke-opacity="0.25" stroke-width="4"/>
  <circle cx="${Math.round(targetW * 0.76)}" cy="${Math.round(targetH * 0.28)}" r="${Math.round(Math.min(targetW, targetH) * 0.26)}" fill="none" stroke="${pal[3]}" stroke-opacity="0.16" stroke-width="2"/>
  <rect x="${Math.round(targetW * 0.06)}" y="${Math.round(targetH * 0.08)}" width="${Math.round(targetW * 0.14)}" height="8" rx="4" fill="${pal[3]}" fill-opacity="0.85"/>
</svg>`;
      };

      const renderSvgToPng = async (svgText: string, filePrefix: string): Promise<Buffer> => {
        const svgPath = path.join(tmpDir, `${filePrefix}.svg`);
        const pngPath = path.join(tmpDir, `${filePrefix}.png`);
        await fs.promises.writeFile(svgPath, svgText, 'utf8');
        await runFfmpegCmd([
          '-y',
          '-i',
          svgPath,
          '-vf',
          `scale=${targetW}:${targetH}`,
          '-frames:v',
          '1',
          pngPath,
        ]);
        return fs.promises.readFile(pngPath);
      };

      let pngBuf: Buffer | null = null;
      const sanitizedSvg = sanitizeSvg(svgArtwork);
      if (sanitizedSvg) {
        try {
          pngBuf = await renderSvgToPng(sanitizedSvg, 'ai_svg');
        } catch {
          pngBuf = null;
        }
      }
      if (!pngBuf) {
        pngBuf = await renderSvgToPng(buildFallbackEditorialSvg(), 'fallback_svg');
      }

      const imageBase64 = pngBuf.toString('base64');
      return res.json({
        imageDataUrl: `data:image/png;base64,${imageBase64}`,
        imageBase64,
        mimeType: 'image/png',
        sourceType: 'vector_graphic',
        modelUsed: `${modelUsed} + Editorial Vector`,
        note: useWebSearch
          ? `عکس واقعی و مرتبطی در جستجوی دوزبانه وب (فارسی و انگلیسی) پیدا نشد؛ از آوردن عکس بی‌ربط جلوگیری شد و پس‌زمینه گرافیکی خبری ساخته شد (${primarySubject || searchQueries[0] || 'عمومی'}).`
          : 'تصویر گرافیکی اختصاصی بر اساس کارگردانی بصری ساخته شد.',
        usage,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در آماده‌سازی تصویر خبری.',
      });
    } finally {
      fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ==========================================================================
  // 2. Free-Tier Studio Instrumental Music Synthesizer (/api/gemini/music)
  // ==========================================================================
  app.post('/api/gemini/music', async (req, res) => {
    const tmpDir = path.join(os.tmpdir(), `synth_music_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    try {
      const {
        mood = 'news',
        customPrompt = '',
        durationMode = 'clip',
      } = req.body || {};

      await fs.promises.mkdir(tmpDir, { recursive: true });
      const outPath = path.join(tmpDir, 'music_bed.mp3');
      const totalDur = durationMode === 'full' ? 44 : 24;

      // Resolve custom prompt mood hints into our acoustic profiles
      let resolvedMood = String(mood || 'news');
      if (resolvedMood === 'custom') {
        const p = String(customPrompt || '').toLowerCase();
        if (/آرام|پادکست|ملایم|calm|ambient|chill|soft|lounge/.test(p)) resolvedMood = 'calm';
        else if (/حماسی|سینمایی|ارکستر|epic|cinematic|hero|orchestra/.test(p)) resolvedMood = 'epic';
        else if (/احساسی|غم|همدلی|emotional|heart|sad|piano|violin/.test(p)) resolvedMood = 'emotional';
        else if (/مستند|تحلیلی|پژوهش|doc|investigative|cello|minimal/.test(p)) resolvedMood = 'documentary';
        else if (/تنش|سیاسی|افشا|تعلیق|suspense|dark|thriller|mystery/.test(p)) resolvedMood = 'suspense';
        else resolvedMood = 'news';
      }

      // Harmonic 4-chord cycling progressions (100% click-free via per-beat smooth envelopes)
      interface ChordSpec {
        chords: [number[], number[], number[], number[]]; // each chord: [bassHz, rootHz, thirdHz, fifthHz]
        chordDur: number;
        pulseDiv: number;
        decay: number;
        pulseMix: number;
        lowpassHz: number;
        reverb: string;
      }

      const profiles: Record<string, ChordSpec> = {
        // Em -> C -> Am -> B7 (Broadcast Breaking News)
        news: {
          chords: [
            [82.41, 164.81, 196.0, 246.94],
            [65.41, 130.81, 164.81, 196.0],
            [110.0, 220.0, 261.63, 329.63],
            [61.74, 123.47, 155.56, 185.0],
          ],
          chordDur: 2.0,
          pulseDiv: 0.5,
          decay: 0.9,
          pulseMix: 0.24,
          lowpassHz: 1650,
          reverb: 'aecho=0.82:0.74:38|62:0.24|0.16',
        },
        // Dm -> Bb -> F -> C (Epic Orchestral Pad)
        epic: {
          chords: [
            [73.42, 146.83, 174.61, 220.0],
            [58.27, 116.54, 146.83, 174.61],
            [87.31, 174.61, 220.0, 261.63],
            [65.41, 130.81, 164.81, 196.0],
          ],
          chordDur: 2.5,
          pulseDiv: 1.25,
          decay: 0.55,
          pulseMix: 0.28,
          lowpassHz: 1950,
          reverb: 'aecho=0.85:0.82:55|95:0.35|0.25',
        },
        // Am -> F -> Dm -> E (Investigative Documentary)
        documentary: {
          chords: [
            [110.0, 220.0, 261.63, 329.63],
            [87.31, 174.61, 220.0, 261.63],
            [73.42, 146.83, 174.61, 220.0],
            [82.41, 164.81, 207.65, 246.94],
          ],
          chordDur: 2.5,
          pulseDiv: 0.625,
          decay: 0.72,
          pulseMix: 0.16,
          lowpassHz: 1450,
          reverb: 'aecho=0.8:0.78:48|82:0.30|0.22',
        },
        // C -> G -> Am -> F (Emotional Warm Piano)
        emotional: {
          chords: [
            [65.41, 261.63, 329.63, 392.0],
            [98.0, 196.0, 246.94, 293.66],
            [110.0, 220.0, 261.63, 329.63],
            [87.31, 174.61, 220.0, 261.63],
          ],
          chordDur: 2.5,
          pulseDiv: 1.25,
          decay: 0.6,
          pulseMix: 0.12,
          lowpassHz: 1550,
          reverb: 'aecho=0.84:0.8:60|98:0.34|0.24',
        },
        // Fmaj -> G6 -> Em -> Am (Calm Podcast Ambient)
        calm: {
          chords: [
            [87.31, 174.61, 220.0, 261.63],
            [98.0, 196.0, 246.94, 329.66],
            [82.41, 164.81, 196.0, 246.94],
            [110.0, 220.0, 261.63, 329.63],
          ],
          chordDur: 3.0,
          pulseDiv: 1.5,
          decay: 0.45,
          pulseMix: 0.08,
          lowpassHz: 1250,
          reverb: 'aecho=0.85:0.8:65|110:0.32|0.22',
        },
        // C#m -> A -> F#m -> G# (Political Suspense)
        suspense: {
          chords: [
            [69.3, 138.59, 164.81, 207.65],
            [55.0, 110.0, 138.59, 164.81],
            [92.5, 185.0, 220.0, 277.18],
            [103.83, 207.65, 246.94, 311.13],
          ],
          chordDur: 2.0,
          pulseDiv: 0.5,
          decay: 0.85,
          pulseMix: 0.3,
          lowpassHz: 1300,
          reverb: 'aecho=0.8:0.75:45|78:0.28|0.2',
        },
      };

      const spec = profiles[resolvedMood] || profiles.news;
      const cycleLen = spec.chordDur * 4;
      const selectChordNote = (noteIdx: number) => {
        const [c0, c1, c2, c3] = spec.chords;
        const d = spec.chordDur;
        return `if(lt(mod(t,${cycleLen}),${d}),${c0[noteIdx]},if(lt(mod(t,${cycleLen}),${d * 2}),${c1[noteIdx]},if(lt(mod(t,${cycleLen}),${d * 3}),${c2[noteIdx]},${c3[noteIdx]})))`;
      };

      const fBass = selectChordNote(0);
      const fRoot = selectChordNote(1);
      const fThird = selectChordNote(2);
      const fFifth = selectChordNote(3);

      const chordEnv = `(1-exp(-9*mod(t,${spec.chordDur})))*exp(-${spec.decay}*mod(t,${spec.chordDur}))`;
      const pulseEnv = `(1-exp(-18*mod(t,${spec.pulseDiv})))*exp(-3.4*mod(t,${spec.pulseDiv}))`;

      const buildChannelExpr = (detune: number) =>
        `(${chordEnv}*(0.26*sin(2*PI*${fRoot}*t)+0.20*sin(2*PI*(${fThird}+${detune})*t)+0.18*sin(2*PI*(${fFifth}-${detune * 0.5})*t)+0.09*sin(4*PI*${fRoot}*t))+${spec.pulseMix}*${pulseEnv}*sin(2*PI*${fBass}*t)+0.14*(1-exp(-4*mod(t,${spec.chordDur})))*sin(2*PI*${fBass}*t))`;

      const exprL = buildChannelExpr(0.25);
      const exprR = buildChannelExpr(-0.35);
      const fadeOutStart = Math.max(0.5, totalDur - 1.5);

      await new Promise<void>((resolve, reject) => {
        const ff = spawn('ffmpeg', [
          '-y',
          '-f',
          'lavfi',
          '-i',
          `aevalsrc='${exprL}|${exprR}':s=44100:d=${totalDur}`,
          '-af',
          `highpass=f=45,lowpass=f=${spec.lowpassHz},${spec.reverb},afade=t=in:st=0:d=0.65,afade=t=out:st=${fadeOutStart}:d=1.45,dynaudnorm=f=180:g=11:p=0.82`,
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          '-ar',
          '44100',
          '-ac',
          '2',
          outPath,
        ]);
        let tail = '';
        ff.stderr.on('data', (d) => {
          tail = (tail + d.toString()).slice(-600);
        });
        ff.on('error', reject);
        ff.on('close', (code) => {
          if (code === 0 && fs.existsSync(outPath)) resolve();
          else reject(new Error(`خطا در سنتز موسیقی متن (FFmpeg ${code}): ${tail.slice(-180)}`));
        });
      });

      const buf = await fs.promises.readFile(outPath);
      const audioBase64 = buf.toString('base64');
      return res.json({
        audioDataUrl: `data:audio/mpeg;base64,${audioBase64}`,
        audioBase64,
        mimeType: 'audio/mpeg',
        modelUsed: `FFmpeg Studio Synth (${resolvedMood})`,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در ساخت موسیقی متن بی‌کلام.',
      });
    } finally {
      fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ==========================================================================
  // 3. FFmpeg Auto-Ducking Audio Mixer (/api/audio/auto-duck-mix)
  // ==========================================================================
  app.post('/api/audio/auto-duck-mix', async (req, res) => {
    const tmpDir = path.join(os.tmpdir(), `duck_mix_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    try {
      const {
        voiceBase64,
        voiceMime = 'audio/wav',
        musicBase64,
        musicMime = 'audio/mpeg',
        musicVolumePct = 24,
        duckStrength = 'medium',
        outputFormat = 'mp3',
      } = req.body || {};

      if (!voiceBase64 || !musicBase64) {
        return res.status(400).json({ error: 'فایل صدای گوینده و موسیقی پس‌زمینه هر دو الزامی هستند.' });
      }

      await fs.promises.mkdir(tmpDir, { recursive: true });
      const extFromMime = (m: string) => {
        const lower = String(m || '').toLowerCase();
        if (lower.includes('mp3') || lower.includes('mpeg')) return 'mp3';
        if (lower.includes('ogg')) return 'ogg';
        if (lower.includes('webm')) return 'webm';
        if (lower.includes('m4a') || lower.includes('aac') || lower.includes('mp4')) return 'm4a';
        return 'wav';
      };

      const voicePath = path.join(tmpDir, `voice.${extFromMime(voiceMime)}`);
      const musicPath = path.join(tmpDir, `music.${extFromMime(musicMime)}`);
      const outExt = outputFormat === 'wav' ? 'wav' : 'mp3';
      const outPath = path.join(tmpDir, `mixed.${outExt}`);

      await fs.promises.writeFile(
        voicePath,
        Buffer.from(String(voiceBase64).replace(/^data:[^;]+;base64,/, ''), 'base64')
      );
      await fs.promises.writeFile(
        musicPath,
        Buffer.from(String(musicBase64).replace(/^data:[^;]+;base64,/, ''), 'base64')
      );

      const [probe, musicProbe] = await Promise.all([
        probeMediaStreams(voicePath),
        probeMediaStreams(musicPath),
      ]);
      const voiceDur = Math.max(1, probe.durationSec || 10);
      const totalOutDur = voiceDur + 0.8;
      const fadeOutStart = Math.max(0.2, totalOutDur - 1.4);
      const musicDurGuess = musicProbe.durationSec > 0.2 ? musicProbe.durationSec : 120;
      const musicLoopSamples = Math.min(2147483647, Math.max(44100, Math.ceil((musicDurGuess + 4) * 44100)));

      const rawVolPct = Math.max(5, Math.min(160, Number(musicVolumePct) || 30));
      const volFactor = Math.max(0.08, Math.min(2.2, (rawVolPct / 100) * 1.55));
      const duckPresets: Record<string, { threshold: number; ratio: number; attack: number; release: number }> = {
        light: { threshold: 0.045, ratio: 2.5, attack: 90, release: 420 },
        medium: { threshold: 0.028, ratio: 4.0, attack: 60, release: 480 },
        strong: { threshold: 0.014, ratio: 7.0, attack: 35, release: 620 },
      };
      const duck = duckPresets[String(duckStrength)] || duckPresets.medium;

      const filterComplex = [
        `[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=pad_dur=0.8,atrim=0:${totalOutDur.toFixed(3)},asetpts=PTS-STARTPTS,asplit=2[v_main][v_sc]`,
        `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,aloop=loop=-1:size=${musicLoopSamples},atrim=0:${totalOutDur.toFixed(3)},asetpts=PTS-STARTPTS,volume=${volFactor.toFixed(3)},afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=1.3[m_pre]`,
        `[m_pre][v_sc]sidechaincompress=threshold=${duck.threshold}:ratio=${duck.ratio}:attack=${duck.attack}:release=${duck.release}[m_ducked]`,
        `[v_main][m_ducked]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`,
      ].join(';');

      const ffArgs = [
        '-y',
        '-i',
        voicePath,
        '-i',
        musicPath,
        '-filter_complex',
        filterComplex,
        '-map',
        '[aout]',
        '-t',
        totalOutDur.toFixed(3),
        ...(outExt === 'mp3'
          ? ['-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '2']
          : ['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2']),
        outPath,
      ];

      await new Promise<void>((resolve, reject) => {
        const ff = spawn('ffmpeg', ffArgs);
        let tail = '';
        ff.stderr.on('data', (d) => {
          tail = (tail + d.toString()).slice(-900);
        });
        ff.on('error', (err) => reject(err));
        ff.on('close', (code) => {
          if (code === 0 && fs.existsSync(outPath)) resolve();
          else reject(new Error(`خطا در میکس صوت (FFmpeg ${code}): ${tail.slice(-200)}`));
        });
      });

      const outBuf = await fs.promises.readFile(outPath);
      const mimeType = outExt === 'mp3' ? 'audio/mpeg' : 'audio/wav';
      const outBase64 = outBuf.toString('base64');
      return res.json({
        audioDataUrl: `data:${mimeType};base64,${outBase64}`,
        audioBase64: outBase64,
        mimeType,
        durationSec: Number(totalOutDur.toFixed(2)),
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در میکس خودکار موسیقی زیر صدای گوینده.',
      });
    } finally {
      fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ==========================================================================
  // 3b. FFmpeg Pitch-Preserving Voice Speed Adjuster (/api/audio/adjust-speed)
  // ==========================================================================
  app.post('/api/audio/adjust-speed', async (req, res) => {
    const tmpDir = path.join(os.tmpdir(), `speed_adj_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    try {
      const { audioBase64, mimeType = 'audio/mpeg', speed = 1.0 } = req.body || {};
      if (!audioBase64 || typeof audioBase64 !== 'string') {
        return res.status(400).json({ error: 'فایل صوتی ارسال نشده است.' });
      }
      const safeSpeed = Math.max(0.75, Math.min(1.5, Number(speed) || 1.0));
      await fs.promises.mkdir(tmpDir, { recursive: true });
      const lower = String(mimeType).toLowerCase();
      const inExt = lower.includes('wav')
        ? 'wav'
        : lower.includes('ogg')
          ? 'ogg'
          : lower.includes('webm')
            ? 'webm'
            : lower.includes('m4a') || lower.includes('aac')
              ? 'm4a'
              : 'mp3';
      const inPath = path.join(tmpDir, `in.${inExt}`);
      const outPath = path.join(tmpDir, 'out.mp3');

      await fs.promises.writeFile(
        inPath,
        Buffer.from(audioBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
      );

      await new Promise<void>((resolve, reject) => {
        const ff = spawn('ffmpeg', [
          '-y',
          '-i',
          inPath,
          '-filter:a',
          `atempo=${safeSpeed.toFixed(3)}`,
          '-c:a',
          'libmp3lame',
          '-b:a',
          '128k',
          '-ar',
          '24000',
          '-ac',
          '1',
          outPath,
        ]);
        let tail = '';
        ff.stderr.on('data', (d) => {
          tail = (tail + d.toString()).slice(-600);
        });
        ff.on('error', reject);
        ff.on('close', (code) => {
          if (code === 0 && fs.existsSync(outPath)) resolve();
          else reject(new Error(`خطا در تغییر سرعت صدا (${code}): ${tail.slice(-180)}`));
        });
      });

      const [outProbe, outBuf] = await Promise.all([probeMediaStreams(outPath), fs.promises.readFile(outPath)]);
      const outBase64 = outBuf.toString('base64');
      return res.json({
        audioDataUrl: `data:audio/mpeg;base64,${outBase64}`,
        audioBase64: outBase64,
        mimeType: 'audio/mpeg',
        durationSec: Number((outProbe.durationSec || 0).toFixed(3)),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در تغییر سرعت فایل صوتی' });
    } finally {
      fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ==========================================================================
  // 3c. Free Multi-Genre Studio Song Beat Synthesizer (/api/audio/song-beat)
  // ==========================================================================
  app.post('/api/audio/song-beat', async (req, res) => {
    const tmpDir = path.join(os.tmpdir(), `song_beat_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    try {
      const {
        genre = 'hiphop_rap',
        rapStyle = 'modern_trap',
        bpm: rawBpm,
        durationSec: rawDuration,
      } = req.body || {};

      const validGenres = new Set<EngineGenre>([
        'hiphop_rap',
        'epic_orchestral',
        'emotional_ballad',
        'upbeat_pop',
        'persian_traditional',
        'spoken_cinematic',
      ]);
      const genreStr: EngineGenre = validGenres.has(genre as EngineGenre)
        ? (genre as EngineGenre)
        : 'hiphop_rap';

      const validRapStyles = new Set<EngineRapStyle>([
        'modern_trap',
        'boombap_90s',
        'drill_dark',
        'persian_hiphop',
      ]);
      const rapStyleStr: EngineRapStyle = validRapStyles.has(rapStyle as EngineRapStyle)
        ? (rapStyle as EngineRapStyle)
        : 'modern_trap';

      const defaultBpms: Record<EngineGenre, number> = {
        hiphop_rap: rapStyleStr === 'drill_dark' ? 72 : rapStyleStr === 'boombap_90s' ? 90 : 94,
        epic_orchestral: 86,
        emotional_ballad: 74,
        upbeat_pop: 112,
        persian_traditional: 88,
        spoken_cinematic: 76,
      };
      const bpm = Math.max(64, Math.min(138, Number(rawBpm) || defaultBpms[genreStr] || 94));
      const totalDur = Math.max(20, Math.min(110, Number(rawDuration) || 48));

      await fs.promises.mkdir(tmpDir, { recursive: true });
      const rawWavPath = path.join(tmpDir, 'raw_beat.wav');
      const outPath = path.join(tmpDir, 'song_beat.mp3');

      const { wavBuffer, rapStyleUsed } = synthesizeStudioBeatWav({
        genre: genreStr,
        rapStyle: rapStyleStr,
        bpm,
        durationSec: totalDur,
      });
      await fs.promises.writeFile(rawWavPath, wavBuffer);

      const fadeOutStart = Math.max(1.0, totalDur - 1.8);
      const isRap = genreStr === 'hiphop_rap';
      const masteringChain = isRap
        ? `highpass=f=32,equalizer=f=58:t=q:w=1.2:g=2.8,equalizer=f=240:t=q:w=1.4:g=-1.6,equalizer=f=1850:t=q:w=1.3:g=-1.2,equalizer=f=8800:t=q:w=1.4:g=2.2,aecho=0.86:0.78:24|42:0.12|0.08,acompressor=threshold=-14dB:ratio=2.8:attack=10:release=120,afade=t=in:st=0:d=0.18,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=1.75,alimiter=limit=0.95`
        : `highpass=f=34,equalizer=f=65:t=q:w=1.2:g=1.8,equalizer=f=6500:t=q:w=1.5:g=1.5,aecho=0.84:0.80:42|76:0.22|0.14,acompressor=threshold=-16dB:ratio=2.2:attack=14:release=160,afade=t=in:st=0:d=0.35,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=1.75,alimiter=limit=0.94`;

      await new Promise<void>((resolve, reject) => {
        const ff = spawn('ffmpeg', [
          '-y',
          '-i',
          rawWavPath,
          '-af',
          masteringChain,
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          '-ar',
          '44100',
          '-ac',
          '2',
          outPath,
        ]);
        let tail = '';
        ff.stderr.on('data', (d) => {
          tail = (tail + d.toString()).slice(-700);
        });
        ff.on('error', reject);
        ff.on('close', (code) => {
          if (code === 0 && fs.existsSync(outPath)) resolve();
          else reject(new Error(`خطا در مسترینگ بیت آهنگ (FFmpeg ${code}): ${tail.slice(-200)}`));
        });
      });

      const [outProbe, buf] = await Promise.all([probeMediaStreams(outPath), fs.promises.readFile(outPath)]);
      const audioBase64 = buf.toString('base64');
      const rapLabels: Record<EngineRapStyle, string> = {
        modern_trap: 'Modern Trap 808',
        boombap_90s: '90s Boom-Bap',
        drill_dark: 'Dark Drill',
        persian_hiphop: 'Persian Urban Rap',
      };
      const engineTag = rapStyleUsed ? `${genreStr} · ${rapLabels[rapStyleUsed]}` : genreStr;
      return res.json({
        audioDataUrl: `data:audio/mpeg;base64,${audioBase64}`,
        audioBase64,
        mimeType: 'audio/mpeg',
        durationSec: Number((outProbe.durationSec || totalDur).toFixed(2)),
        bpm,
        genre: genreStr,
        rapStyle: rapStyleUsed,
        modelUsed: `Studio Beat Engine (${bpm} BPM · ${engineTag})`,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در ساخت بیت اختصاصی آهنگ.',
      });
    } finally {
      fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ==========================================================================
  // 3d. Free Expressive Song/Rap Vocals (/api/gemini/song-vocals)
  // ==========================================================================
  app.post('/api/gemini/song-vocals', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const {
        sections,
        language = 'fa',
        genre = 'hiphop_rap',
        deliveryStyle = 'rap_flow',
        vocalMode = 'solo_male',
        primaryVoice = 'Puck',
        secondaryVoice = 'Kore',
      } = req.body || {};

      if (!Array.isArray(sections) || sections.length === 0) {
        return res.status(400).json({ error: 'بخش‌های متن ترانه خالی است.' });
      }

      const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Zephyr']);
      const safePrimary = allowedVoices.has(primaryVoice) ? primaryVoice : 'Puck';
      const safeSecondary = allowedVoices.has(secondaryVoice) ? secondaryVoice : 'Kore';

      const langLabel = language === 'en' ? 'English' : 'Iranian Persian';
      const deliveryMap: Record<string, string> = {
        rap_flow: `Rhythmic, punchy, crisp hip-hop rap flow with strong beat cadence, confident attitude, and clear articulation in ${langLabel}`,
        emotional_spoken: `Deeply heartfelt, soulful, intimate poetic spoken-word performance with dramatic pauses in ${langLabel}`,
        epic_anthem: `Powerful, commanding, cinematic anthem recitation with heroic intensity in ${langLabel}`,
        rhythmic_pop: `Bright, upbeat, rhythmic modern lyrical vocal delivery with melodic cadence in ${langLabel}`,
      };
      const genreHintMap: Record<string, string> = {
        hiphop_rap: 'urban rap cadence',
        epic_orchestral: 'dramatic cinematic stage intensity',
        emotional_ballad: 'soft heartfelt ballad intimacy',
        upbeat_pop: 'lively rhythmic pop energy',
        persian_traditional: 'classic poetic Persian ghazal/tarab cadence',
        spoken_cinematic: 'expressive documentary spoken-word tension',
      };
      const deliveryDesc = `${deliveryMap[String(deliveryStyle)] || deliveryMap.rap_flow}; ${genreHintMap[String(genre)] || ''}`;

      const cleanSections = sections
        .map((s: any) => ({
          speaker: s?.speaker === 'Guest' ? 'Guest' : 'Host',
          text: String(s?.text || '')
            .replace(/\[[^\]]+\]/g, '')
            .replace(/\s+\n/g, '\n')
            .trim(),
        }))
        .filter((s: any) => s.text.length > 0)
        .slice(0, 20);

      if (!cleanSections.length) {
        return res.status(400).json({ error: 'متن معتبری برای اجرای صوتی وجود ندارد.' });
      }

      const totalChars = cleanSections.reduce((acc: number, s: any) => acc + s.text.length, 0);
      const isDuetMode =
        (vocalMode === 'duet_male_female' || vocalMode === 'duet_female_male') &&
        cleanSections.some((s: any) => s.speaker === 'Host') &&
        cleanSections.some((s: any) => s.speaker === 'Guest');

      let response: any;
      let modelUsed = 'gemini-3.8-flash-tts';

      if (!isDuetMode) {
        const combinedText = cleanSections.map((s: any) => s.text).join('\n\n');
        const candidates = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
        let lastErr: any = null;
        for (const m of candidates) {
          try {
            response = await withTimeout(
              ttsAi.models.generateContent({
                model: m,
                contents: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text: combinedText,
                        speechMetadata: { style: deliveryDesc },
                      } as any,
                    ],
                  },
                ],
                config: {
                  responseModalities: ['AUDIO'],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: safePrimary },
                    },
                  },
                },
              }),
              27000,
              m
            );
            modelUsed = m;
            break;
          } catch (err: any) {
            lastErr = err;
          }
        }
        if (!response && lastErr) throw lastErr;
      } else {
        const dualParts = cleanSections.map((s: any) => ({
          text: `${s.speaker}: ${s.text}`,
          speechMetadata: {
            speaker: s.speaker,
            style:
              s.speaker === 'Host'
                ? `${deliveryDesc}, lead verse performer`
                : `${deliveryDesc}, featured chorus harmony performer`,
          },
        })) as any[];

        response = await withTimeout(
          ttsAi.models.generateContent({
            model: 'gemini-3.8-flash-tts',
            contents: [{ role: 'user', parts: dualParts }],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: [
                    {
                      speaker: 'Host',
                      voiceConfig: { prebuiltVoiceConfig: { voiceName: safePrimary } },
                    },
                    {
                      speaker: 'Guest',
                      voiceConfig: { prebuiltVoiceConfig: { voiceName: safeSecondary } },
                    },
                  ],
                },
              },
            },
          }),
          29000,
          'gemini-3.8-flash-tts-duet'
        );
      }

      const respParts = response?.candidates?.[0]?.content?.parts || [];
      const audioPart = respParts.find((p: any) => p?.inlineData?.data);
      if (!audioPart?.inlineData?.data) {
        return res.status(502).json({ error: 'خروجی صوتی خواننده از سرویس رایگان دریافت نشد.' });
      }

      const usage = extractGeminiUsage(response, totalChars, totalChars * 3);
      return res.json({
        audioBase64: audioPart.inlineData.data,
        mimeType: audioPart.inlineData.mimeType || 'audio/wav',
        modelUsed,
        usage,
      });
    } catch (err: any) {
      return res.status(502).json({
        error: formatGeminiUpstreamError(err, 'خطا در تولید اجرای صوتی ترانه.'),
      });
    }
  });

  // ==========================================================================
  // 3e. Pro Studio Song Master Mix (/api/audio/song-master-mix)
  // ==========================================================================
  app.post('/api/audio/song-master-mix', async (req, res) => {
    const tmpDir = path.join(os.tmpdir(), `song_mix_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    try {
      const {
        vocalBase64,
        vocalMime = 'audio/wav',
        beatBase64,
        beatMime = 'audio/mpeg',
        beatVolumePct = 52,
        vocalSpeed = 1.0,
        reverbPreset = 'room',
        duckStrength = 'light',
        introPadSec = 1.1,
        outroPadSec = 1.8,
        outputFormat = 'mp3',
      } = req.body || {};

      if (!vocalBase64 || !beatBase64) {
        return res.status(400).json({ error: 'فایل صدای اجرا و بیت موسیقی هر دو برای میکس الزامی هستند.' });
      }

      await fs.promises.mkdir(tmpDir, { recursive: true });
      const extFromMime = (m: string) => {
        const lower = String(m || '').toLowerCase();
        if (lower.includes('mp3') || lower.includes('mpeg')) return 'mp3';
        if (lower.includes('ogg')) return 'ogg';
        if (lower.includes('webm')) return 'webm';
        if (lower.includes('m4a') || lower.includes('aac') || lower.includes('mp4')) return 'm4a';
        return 'wav';
      };

      const vocalPath = path.join(tmpDir, `vocal.${extFromMime(vocalMime)}`);
      const beatPath = path.join(tmpDir, `beat.${extFromMime(beatMime)}`);
      const outExt = outputFormat === 'wav' ? 'wav' : 'mp3';
      const outPath = path.join(tmpDir, `song_master.${outExt}`);

      await Promise.all([
        fs.promises.writeFile(vocalPath, Buffer.from(String(vocalBase64).replace(/^data:[^;]+;base64,/, ''), 'base64')),
        fs.promises.writeFile(beatPath, Buffer.from(String(beatBase64).replace(/^data:[^;]+;base64,/, ''), 'base64')),
      ]);

      const [vocalProbe, beatProbe] = await Promise.all([probeMediaStreams(vocalPath), probeMediaStreams(beatPath)]);
      const safeSpeed = Math.max(0.85, Math.min(1.25, Number(vocalSpeed) || 1.0));
      const rawVocalDur = Math.max(1, vocalProbe.durationSec || 12) / safeSpeed;
      const safeIntro = Math.max(0, Math.min(3.5, Number(introPadSec) ?? 1.1));
      const safeOutro = Math.max(0.5, Math.min(4.0, Number(outroPadSec) ?? 1.8));
      const totalOutDur = safeIntro + rawVocalDur + safeOutro;
      const fadeOutStart = Math.max(0.5, totalOutDur - 1.6);

      const beatDurGuess = beatProbe.durationSec > 0.2 ? beatProbe.durationSec : 60;
      const beatLoopSamples = Math.min(2147483647, Math.max(44100, Math.ceil((beatDurGuess + 4) * 44100)));

      const rawVolPct = Math.max(10, Math.min(130, Number(beatVolumePct) || 52));
      const beatGain = Math.max(0.12, Math.min(1.75, (rawVolPct / 100) * 1.15));

      const reverbMap: Record<string, string> = {
        dry: 'anull',
        room: 'aecho=0.85:0.78:32|56:0.22|0.14',
        concert: 'aecho=0.88:0.84:54|92:0.34|0.24',
      };
      const vocalReverb = reverbMap[String(reverbPreset)] || reverbMap.room;

      const duckPresets: Record<string, { threshold: number; ratio: number; attack: number; release: number }> = {
        light: { threshold: 0.055, ratio: 2.0, attack: 75, release: 360 },
        medium: { threshold: 0.032, ratio: 3.4, attack: 55, release: 430 },
        strong: { threshold: 0.018, ratio: 5.5, attack: 35, release: 540 },
      };
      const duck = duckPresets[String(duckStrength)] || duckPresets.light;

      const introDelayMs = Math.round(safeIntro * 1000);
      const tempoFilter = Math.abs(safeSpeed - 1.0) > 0.01 ? `atempo=${safeSpeed.toFixed(3)},` : '';

      const filterComplex = [
        `[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,${tempoFilter}highpass=f=85,equalizer=f=3200:t=q:w=1.4:g=3.2,acompressor=threshold=-16dB:ratio=3:attack=12:release=140,${vocalReverb},adelay=${introDelayMs}|${introDelayMs},apad=pad_dur=${safeOutro.toFixed(2)},atrim=0:${totalOutDur.toFixed(3)},asetpts=PTS-STARTPTS,asplit=2[v_main][v_sc]`,
        `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,aloop=loop=-1:size=${beatLoopSamples},atrim=0:${totalOutDur.toFixed(3)},asetpts=PTS-STARTPTS,volume=${beatGain.toFixed(3)},afade=t=in:st=0:d=0.35,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=1.55[b_pre]`,
        `[b_pre][v_sc]sidechaincompress=threshold=${duck.threshold}:ratio=${duck.ratio}:attack=${duck.attack}:release=${duck.release}[b_ducked]`,
        `[v_main][b_ducked]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`,
      ].join(';');

      const ffArgs = [
        '-y',
        '-i',
        vocalPath,
        '-i',
        beatPath,
        '-filter_complex',
        filterComplex,
        '-map',
        '[aout]',
        '-t',
        totalOutDur.toFixed(3),
        ...(outExt === 'mp3'
          ? ['-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '2']
          : ['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2']),
        outPath,
      ];

      await new Promise<void>((resolve, reject) => {
        const ff = spawn('ffmpeg', ffArgs);
        let tail = '';
        ff.stderr.on('data', (d) => {
          tail = (tail + d.toString()).slice(-800);
        });
        ff.on('error', reject);
        ff.on('close', (code) => {
          if (code === 0 && fs.existsSync(outPath)) resolve();
          else reject(new Error(`خطا در میکس استودیویی ترانه (FFmpeg ${code}): ${tail.slice(-200)}`));
        });
      });

      const outBuf = await fs.promises.readFile(outPath);
      const mimeType = outExt === 'mp3' ? 'audio/mpeg' : 'audio/wav';
      const outBase64 = outBuf.toString('base64');
      return res.json({
        audioDataUrl: `data:${mimeType};base64,${outBase64}`,
        audioBase64: outBase64,
        mimeType,
        durationSec: Number(totalOutDur.toFixed(2)),
        introPadSec: safeIntro,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در میکس استودیویی ترانه و بیت.',
      });
    } finally {
      fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ==========================================================================
  // 4. Live Web Research & Fact-Check (/api/gemini/fact-check)
  // ==========================================================================

  const decodeXmlEntities = (raw: string): string =>
    String(raw || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
        const code = parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&#(\d+);/g, (_m, dec) => {
        const code = parseInt(dec, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const unwrapSearchResultUrl = (rawUrl: string): string => {
    const clean = decodeXmlEntities(rawUrl);
    try {
      const parsed = new URL(clean);
      if (parsed.hostname.includes('bing.com') && parsed.searchParams.get('url')) {
        return parsed.searchParams.get('url') || clean;
      }
      return clean;
    } catch {
      return clean;
    }
  };

  interface LiveWebEvidenceItem {
    title: string;
    uri: string;
    snippet: string;
    sourceName: string;
    pubDate: string;
  }

  const parseRssItemsFromXml = (xml: string, defaultSource: string): LiveWebEvidenceItem[] => {
    const out: LiveWebEvidenceItem[] = [];
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
      const block = m[1];
      const getTag = (tagRegex: RegExp): string => {
        const tm = block.match(tagRegex);
        return tm ? decodeXmlEntities(tm[1]) : '';
      };
      const title = getTag(/<title>([\s\S]*?)<\/title>/i);
      const rawLink = getTag(/<link>([\s\S]*?)<\/link>/i);
      const uri = unwrapSearchResultUrl(rawLink);
      const snippet = getTag(/<description>([\s\S]*?)<\/description>/i);
      const pubDate = getTag(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const sourceName =
        getTag(/<(?:News:Source|source)(?:\s+[^>]*)?>([\s\S]*?)<\/(?:News:Source|source)>/i) ||
        defaultSource;

      if (title && uri && uri.startsWith('http')) {
        out.push({ title, uri, snippet, sourceName, pubDate });
      }
      if (out.length >= 8) break;
    }
    return out;
  };

  const buildHeuristicSearchQueries = (input: string): string[] => {
    const withoutUrls = input.replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim();
    const lines = input
      .replace(/https?:\/\/\S+/gi, ' ')
      .split(/[\n.!؟?]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 6);
    const primaryLine = (lines[0] || withoutUrls).slice(0, 110).trim();
    const stopWords = new Set([
      'است', 'بود', 'شد', 'می', 'های', 'این', 'آن', 'که', 'به', 'از', 'در', 'با', 'برای', 'بر', 'تا', 'را',
      'هم', 'یا', 'اما', 'اگر', 'وی', 'او', 'آنها', 'ما', 'شما', 'یک', 'دو', 'سه', 'چند', 'همه', 'هر',
      'گزارش', 'خبر', 'فوری', 'اعلام', 'کرد', 'کردند', 'گفت', 'شدند', 'می‌شود', 'دارد', 'نیز', 'پس', 'پیش',
      'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'are', 'was', 'were', 'has', 'been',
    ]);
    const tokens = withoutUrls
      .replace(/[^\p{L}\p{N}\s\u200c]+/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !stopWords.has(w.toLowerCase()));
    const keywordQuery = tokens.slice(0, 8).join(' ').trim();
    const queries: string[] = [];
    if (primaryLine) queries.push(primaryLine);
    if (keywordQuery && keywordQuery !== primaryLine && keywordQuery.length >= 8) {
      queries.push(keywordQuery);
    }
    return queries.slice(0, 2);
  };

  const fetchLiveWebEvidence = async (
    queries: string[],
    hasPersian: boolean
  ): Promise<LiveWebEvidenceItem[]> => {
    const UA =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    const tasks: Array<Promise<LiveWebEvidenceItem[]>> = [];

    for (const q of queries.slice(0, 2)) {
      const enc = encodeURIComponent(q);
      if (hasPersian) {
        tasks.push(
          withTimeout(
            fetch(`https://www.bing.com/news/search?q=${enc}&format=rss&mkt=fa-IR`, {
              headers: { 'User-Agent': UA },
            }).then(async (r) => (r.ok ? parseRssItemsFromXml(await r.text(), 'Bing News') : [])),
            4500,
            'bing-news-fa'
          ).catch(() => [])
        );
        tasks.push(
          withTimeout(
            fetch(`https://news.google.com/rss/search?q=${enc}&hl=fa&gl=IR&ceid=IR:fa`, {
              headers: { 'User-Agent': UA },
            }).then(async (r) => (r.ok ? parseRssItemsFromXml(await r.text(), 'Google News') : [])),
            4500,
            'gnews-fa'
          ).catch(() => [])
        );
      } else {
        tasks.push(
          withTimeout(
            fetch(`https://www.bing.com/news/search?q=${enc}&format=rss&mkt=en-US`, {
              headers: { 'User-Agent': UA },
            }).then(async (r) => (r.ok ? parseRssItemsFromXml(await r.text(), 'Bing News') : [])),
            4500,
            'bing-news-en'
          ).catch(() => [])
        );
        tasks.push(
          withTimeout(
            fetch(`https://news.google.com/rss/search?q=${enc}&hl=en-US&gl=US&ceid=US:en`, {
              headers: { 'User-Agent': UA },
            }).then(async (r) => (r.ok ? parseRssItemsFromXml(await r.text(), 'Google News') : [])),
            4500,
            'gnews-en'
          ).catch(() => [])
        );
      }

      tasks.push(
        withTimeout(
          fetch(`https://www.bing.com/search?q=${enc}&format=rss&mkt=${hasPersian ? 'fa-IR' : 'en-US'}`, {
            headers: { 'User-Agent': UA },
          }).then(async (r) => (r.ok ? parseRssItemsFromXml(await r.text(), 'Bing Web') : [])),
          4500,
          'bing-web'
        ).catch(() => [])
      );
    }

    if (queries[0]) {
      const wikiHost = hasPersian ? 'fa.wikipedia.org' : 'en.wikipedia.org';
      const encWiki = encodeURIComponent(queries[0].slice(0, 80));
      tasks.push(
        withTimeout(
          fetch(
            `https://${wikiHost}/w/api.php?action=query&list=search&srsearch=${encWiki}&srlimit=3&format=json&utf8=1`,
            { headers: { 'User-Agent': 'XContentStudio/1.0' } }
          ).then(async (r) => {
            if (!r.ok) return [];
            const j: any = await r.json().catch(() => null);
            const arr = Array.isArray(j?.query?.search) ? j.query.search : [];
            return arr.map((it: any) => ({
              title: String(it.title || ''),
              uri: `https://${wikiHost}/wiki/${encodeURIComponent(String(it.title || '').replace(/\s+/g, '_'))}`,
              snippet: decodeXmlEntities(String(it.snippet || '')),
              sourceName: hasPersian ? 'ویکی‌پدیا فارسی' : 'Wikipedia',
              pubDate: String(it.timestamp || ''),
            }));
          }),
          3500,
          'wiki-search'
        ).catch(() => [])
      );
    }

    const settled = await Promise.all(tasks);
    const merged: LiveWebEvidenceItem[] = [];
    const seenUri = new Set<string>();
    const seenTitle = new Set<string>();
    for (const list of settled) {
      for (const item of list) {
        const normTitle = item.title.toLowerCase().trim();
        if (!item.uri || seenUri.has(item.uri) || seenTitle.has(normTitle)) continue;
        seenUri.add(item.uri);
        seenTitle.add(normTitle);
        merged.push(item);
        if (merged.length >= 12) return merged;
      }
    }
    return merged;
  };

  app.post('/api/gemini/fact-check', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const { queryOrNews, mode = 'background', model } = req.body || {};
      const cleanInput = String(queryOrNews || '').trim();
      if (!cleanInput) {
        return res.status(400).json({ error: 'متن یا موضوعی برای جستجوی وب و راستی‌آزمایی وارد نشده است.' });
      }

      const modeInstructions: Record<string, string> = {
        background:
          'Perform live web research on this news/topic. Find exact prior context, timeline of earlier related events, complementary verified numbers/statistics, exact dates, and recent official reactions. Present a concise, well-organized Persian research report.',
        factcheck:
          'Fact-check the claims, statistics, quotes, and dates in this text against live web sources. Clearly state which claims are verified, which need context, or if any detail conflicts with reliable public sources. Output in Persian.',
        stats:
          'Gather official statistics, comparative figures, economic/social/human-rights data, and verified metrics related to this news/topic. Output in clean Persian bullet points.',
      };

      const taskInstruction = modeInstructions[String(mode)] || modeInstructions.background;
      const structureRules = `Rules:
1. Write strictly in clear, fluent Iranian Persian (فارسی).
2. Cite exact dates, figures, names, and official positions found in the live web evidence — never invent data.
3. Structure the output cleanly with these sections:
   - ### 📌 خلاصه یافته‌های کلیدی (۳ تا ۵ نکته کوتاه و قابل استناد)
   - ### 📚 پیشینه و سوابق مرتبط
   - ### 📊 آمار، تاریخ‌های دقیق و واکنش‌های رسمی
   - ### ✅ جمع‌بندی راستی‌آزمایی
4. Keep the tone objective, journalistic, and concise.`;

      const startedAt = Date.now();
      const HARD_DEADLINE_MS = 22000;
      const candidates = buildGeminiCandidateList(model || 'gemini-4-hydrogen');
      let lastErr: any = null;

      // Phase 1: Try native Gemini Google Search grounding if not on tool-quota cooldown
      if (Date.now() >= googleSearchToolCooldownUntil) {
        const groundingPrompt = `${taskInstruction}

${structureRules}

Topic / News Text:
${cleanInput.slice(0, 6000)}`;

        const primaryCand = candidates[0] || {
          model: 'gemini-4-hydrogen',
          thinkingLevel: ThinkingLevel.LOW,
          disableThinking: false,
        };
        try {
          const config: Record<string, any> = {
            tools: [{ googleSearch: {} }],
          };
          if (primaryCand.thinkingLevel) {
            config.thinkingConfig = { thinkingLevel: primaryCand.thinkingLevel };
          }

          const response = await withTimeout(
            ai.models.generateContent({
              model: primaryCand.model,
              contents: groundingPrompt,
              config,
            }),
            9000,
            `research-${primaryCand.model}`
          );

          const reportText = (response.text ?? '').trim();
          if (reportText) {
            const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
            const seenUri = new Set<string>();
            const sources: Array<{ title: string; uri: string }> = [];
            for (const ch of rawChunks) {
              const uri = ch?.web?.uri;
              if (uri && !seenUri.has(uri)) {
                seenUri.add(uri);
                sources.push({
                  title: String(ch?.web?.title || uri),
                  uri: String(uri),
                });
              }
            }

            const webSearchQueries: string[] = Array.isArray(
              response.candidates?.[0]?.groundingMetadata?.webSearchQueries
            )
              ? response.candidates![0].groundingMetadata!.webSearchQueries
              : [];

            const usage = extractGeminiUsage(response, groundingPrompt.length, reportText.length);
            return res.json({
              report: reportText,
              sources,
              searchQueries: webSearchQueries,
              modelUsed: primaryCand.model,
              usage,
            });
          }
        } catch (err: any) {
          lastErr = err;
          const msg = String(err?.message || '');
          // If the googleSearch tool quota itself is exhausted/restricted, cool down only the googleSearch tool
          // rather than poisoning the base text models across the rest of the app.
          if (
            msg.includes('429') ||
            msg.includes('RESOURCE_EXHAUSTED') ||
            msg.includes('403') ||
            msg.includes('PERMISSION_DENIED') ||
            msg.toLowerCase().includes('quota')
          ) {
            googleSearchToolCooldownUntil = Date.now() + 5 * 60 * 1000;
          }
        }
      }

      // Phase 2: Live multi-engine web search (Bing News/Web RSS + Google News RSS + Wikipedia) + Gemini synthesis
      const hasPersian = /[\u0600-\u06FF]/.test(cleanInput);
      let searchQueries = buildHeuristicSearchQueries(cleanInput);

      if (cleanInput.length > 120 && Date.now() - startedAt < 11000) {
        try {
          const qResp = await withTimeout(
            ai.models.generateContent({
              model: 'gemini-3.5-flash',
              contents: `Extract 2 concise web search queries (maximum 7 words each) to fact-check and research the main claim/topic in this text. Return strictly JSON {"queries":["...","..."]}.\n\nText:\n${cleanInput.slice(0, 1800)}`,
              config: {
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingBudget: 0 },
              },
            }),
            4000,
            'extract-search-queries'
          );
          const parsedQ = JSON.parse(
            (qResp.text ?? '{}')
              .replace(/^```(?:json)?\s*/i, '')
              .replace(/\s*```$/i, '')
              .trim()
          );
          if (Array.isArray(parsedQ?.queries)) {
            const cleanedQ = parsedQ.queries
              .map((q: any) => String(q || '').trim())
              .filter((q: string) => q.length >= 3)
              .slice(0, 2);
            if (cleanedQ.length > 0) searchQueries = cleanedQ;
          }
        } catch {
          // Keep heuristic search queries
        }
      }

      const webEvidence = await fetchLiveWebEvidence(searchQueries, hasPersian);
      const todayIso = new Date().toISOString().slice(0, 10);
      const evidenceBlock =
        webEvidence.length > 0
          ? webEvidence
              .map(
                (item, idx) =>
                  `[${idx + 1}] Title: ${item.title}\nSource: ${item.sourceName}${item.pubDate ? ` | Date: ${item.pubDate}` : ''}\nURL: ${item.uri}${item.snippet ? `\nSnippet: ${item.snippet}` : ''}`
              )
              .join('\n\n')
          : 'No live web search hits were returned for the generated queries; rely strictly on verifiable established facts and explicitly state which recent or live claims require independent primary-source verification without fabricating numbers or dates.';

      const synthesisPrompt = `${taskInstruction}

Today's date (UTC): ${todayIso}

Live Web Search Evidence Retrieved (${webEvidence.length} sources):
${evidenceBlock}

${structureRules}
5. Base your verification and citations strictly on the Live Web Search Evidence above plus verified facts; if a specific claim in the user text is not confirmed by the retrieved sources, state clearly that it remains unconfirmed or requires primary-source verification.

Topic / News Text:
${cleanInput.slice(0, 5500)}`;

      const synthesisCands = candidates.filter((c) => c.model !== 'gemini-3.5-flash-lite' || candidates.length === 1);
      for (const cand of synthesisCands) {
        const remainingMs = HARD_DEADLINE_MS - (Date.now() - startedAt);
        if (remainingMs < 3500) break;
        try {
          const cfg: Record<string, any> = {};
          if (cand.thinkingLevel) {
            cfg.thinkingConfig = { thinkingLevel: cand.thinkingLevel };
          } else if (cand.disableThinking) {
            cfg.thinkingConfig = { thinkingBudget: 0 };
          }
          const resp = await withTimeout(
            ai.models.generateContent({
              model: cand.model,
              contents: synthesisPrompt,
              config: cfg,
            }),
            Math.min(11500, remainingMs),
            `factcheck-synth-${cand.model}`
          );
          const reportText = (resp.text ?? '').trim();
          if (!reportText) {
            throw new Error('پاسخی از مدل تحلیل راستی‌آزمایی دریافت نشد.');
          }
          const usage = extractGeminiUsage(resp, synthesisPrompt.length, reportText.length);
          const sources = webEvidence.map((item) => ({
            title: item.sourceName ? `${item.title} — ${item.sourceName}` : item.title,
            uri: item.uri,
          }));
          return res.json({
            report: reportText,
            sources,
            searchQueries,
            modelUsed: `${cand.model} + Live Web`,
            usage,
          });
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(cand.model, err);
        }
      }

      const rawErr = String(lastErr?.message || '');
      const statusCode =
        rawErr.includes('429') || rawErr.includes('RESOURCE_EXHAUSTED')
          ? 429
          : rawErr.includes('403') || rawErr.includes('PERMISSION_DENIED')
            ? 403
            : 503;

      return res.status(statusCode).json({
        error: formatGeminiUpstreamError(lastErr, 'خطا در جستجوی زنده وب و راستی‌آزمایی خبر.'),
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطای داخلی سرور در جستجوی وب.',
      });
    }
  });

  // ==========================================================================
  // 5. Auto News Video Maker FFmpeg Engine (/api/video-maker/*)
  // ==========================================================================
  interface VideoMakerSceneInput {
    index: number;
    imagePath: string;
    durationSec: number;
    motion: 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'static';
  }

  interface VideoMakerJobState {
    jobId: string;
    dir: string;
    width: number;
    height: number;
    fps: number;
    baseName: string;
    scenes: VideoMakerSceneInput[];
    voicePath: string | null;
    musicPath: string | null;
    musicVolumePct: number;
    duckStrength: string;
    framesDir: string;
    subtitleConcatPath: string | null;
    outputPath: string | null;
    outputFileName: string;
    totalDurationSec: number;
    status: 'uploading' | 'processing' | 'done' | 'error';
    progress: number;
    error?: string;
    createdAt: number;
  }

  const VIDEO_MAKER_ROOT = path.join(os.tmpdir(), 'videomaker_ffmpeg_jobs');
  const videoMakerJobs = new Map<string, VideoMakerJobState>();

  const cleanupOldVideoMakerJobs = async () => {
    const cutoff = Date.now() - 25 * 60 * 1000;
    for (const [id, job] of videoMakerJobs.entries()) {
      if (job.createdAt < cutoff && job.status !== 'processing') {
        videoMakerJobs.delete(id);
        fs.promises.rm(job.dir, { recursive: true, force: true }).catch(() => {});
      }
    }
  };

  app.post('/api/video-maker/job/start', async (req, res) => {
    try {
      await cleanupOldVideoMakerJobs();
      const body = req.body || {};
      const width = Math.floor(Math.max(360, Math.min(1920, Number(body.width) || 1080)) / 2) * 2;
      const height = Math.floor(Math.max(360, Math.min(1920, Number(body.height) || 1920)) / 2) * 2;
      const fps = Math.max(24, Math.min(30, Number(body.fps) || 30));
      const baseName =
        String(body.baseName || 'news_reel')
          .replace(/[^\p{L}\p{N}_-]+/gu, '_')
          .slice(0, 50) || 'news_reel';

      const jobId = `vm_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const dir = path.join(VIDEO_MAKER_ROOT, jobId);
      const framesDir = path.join(dir, 'sub_frames');
      await fs.promises.mkdir(framesDir, { recursive: true });

      const job: VideoMakerJobState = {
        jobId,
        dir,
        width,
        height,
        fps,
        baseName,
        scenes: [],
        voicePath: null,
        musicPath: null,
        musicVolumePct: 20,
        duckStrength: 'medium',
        framesDir,
        subtitleConcatPath: null,
        outputPath: null,
        outputFileName: `${baseName}.mp4`,
        totalDurationSec: 5,
        status: 'uploading',
        progress: 0,
        createdAt: Date.now(),
      };
      videoMakerJobs.set(jobId, job);
      return res.json({ jobId, width, height });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در ایجاد پروژه ویدیوساز' });
    }
  });

  app.post('/api/video-maker/job/:jobId/scene', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = videoMakerJobs.get(jobId);
      if (!job) return res.status(404).json({ error: 'پروژه ویدیوساز یافت نشد.' });

      const { index, imageDataUrl, durationSec, motion = 'zoom_in' } = req.body || {};
      const sceneIdx = Math.max(0, Math.floor(Number(index) || 0));
      const rawUrl = String(imageDataUrl || '');
      const match = rawUrl.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
      if (!match) {
        return res.status(400).json({ error: 'فرمت تصویر صحنه نامعتبر است.' });
      }
      const ext = match[1].includes('png') ? 'png' : 'jpg';
      const imgPath = path.join(job.dir, `scene_${sceneIdx}.${ext}`);
      await fs.promises.writeFile(imgPath, Buffer.from(match[2], 'base64'));

      const validMotions = new Set(['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'static']);
      const safeMotion = validMotions.has(String(motion))
        ? (String(motion) as VideoMakerSceneInput['motion'])
        : 'zoom_in';

      const existingIdx = job.scenes.findIndex((s) => s.index === sceneIdx);
      const entry: VideoMakerSceneInput = {
        index: sceneIdx,
        imagePath: imgPath,
        durationSec: Math.max(1.0, Math.min(120, Number(durationSec) || 4)),
        motion: safeMotion,
      };
      if (existingIdx >= 0) job.scenes[existingIdx] = entry;
      else job.scenes.push(entry);

      return res.json({ ok: true, index: sceneIdx });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در ذخیره تصویر صحنه' });
    }
  });

  app.post('/api/video-maker/job/:jobId/audio', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = videoMakerJobs.get(jobId);
      if (!job) return res.status(404).json({ error: 'پروژه ویدیوساز یافت نشد.' });

      const {
        voiceBase64,
        voiceMime = 'audio/wav',
        musicBase64,
        musicMime = 'audio/mpeg',
        musicVolumePct = 20,
        duckStrength = 'medium',
      } = req.body || {};

      const extFromMime = (m: string) => {
        const lower = String(m || '').toLowerCase();
        if (lower.includes('mp3') || lower.includes('mpeg')) return 'mp3';
        if (lower.includes('ogg')) return 'ogg';
        if (lower.includes('webm')) return 'webm';
        if (lower.includes('m4a') || lower.includes('aac')) return 'm4a';
        return 'wav';
      };

      if (voiceBase64 && typeof voiceBase64 === 'string') {
        const cleanVoice = voiceBase64.replace(/^data:[^;]+;base64,/, '');
        const vp = path.join(job.dir, `voice.${extFromMime(voiceMime)}`);
        await fs.promises.writeFile(vp, Buffer.from(cleanVoice, 'base64'));
        job.voicePath = vp;
      }

      if (musicBase64 && typeof musicBase64 === 'string') {
        const cleanMusic = musicBase64.replace(/^data:[^;]+;base64,/, '');
        const mp = path.join(job.dir, `music.${extFromMime(musicMime)}`);
        await fs.promises.writeFile(mp, Buffer.from(cleanMusic, 'base64'));
        job.musicPath = mp;
      }

      job.musicVolumePct = Math.max(5, Math.min(160, Number(musicVolumePct) || 30));
      job.duckStrength = String(duckStrength || 'medium');
      return res.json({
        ok: true,
        hasVoice: Boolean(job.voicePath && fs.existsSync(job.voicePath)),
        hasMusic: Boolean(job.musicPath && fs.existsSync(job.musicPath)),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در ذخیره فایل صوتی ویدیو' });
    }
  });

  app.post('/api/video-maker/job/:jobId/subtitles', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = videoMakerJobs.get(jobId);
      if (!job) return res.status(404).json({ error: 'پروژه ویدیوساز یافت نشد.' });

      const frames = Array.isArray(req.body?.frames) ? req.body.frames : [];
      for (const fr of frames) {
        const key = String(fr?.key || '');
        if (!SAFE_FRAME_KEY_RE.test(key)) continue;
        const b64 = String(fr?.base64Png || '').replace(/^data:image\/\w+;base64,/, '');
        if (!b64) continue;
        await fs.promises.writeFile(path.join(job.framesDir, `${key}.png`), Buffer.from(b64, 'base64'));
      }

      const timeline = Array.isArray(req.body?.timeline) ? req.body.timeline : [];
      if (timeline.length > 0) {
        const concatLines: string[] = ['ffconcat version 1.0'];
        let lastValidPath = '';
        for (const item of timeline) {
          const key = String(item?.key || '');
          if (!SAFE_FRAME_KEY_RE.test(key)) continue;
          const pngPath = path.join(job.framesDir, `${key}.png`);
          if (!fs.existsSync(pngPath)) continue;
          const durSec = Math.max(0.02, Number(item?.durationSec) || 0.2);
          const escaped = pngPath.replace(/'/g, "'\\''");
          concatLines.push(`file '${escaped}'`);
          concatLines.push(`duration ${durSec.toFixed(4)}`);
          lastValidPath = escaped;
        }
        if (lastValidPath) {
          concatLines.push(`file '${lastValidPath}'`);
          const cPath = path.join(job.dir, 'sub_concat.txt');
          await fs.promises.writeFile(cPath, concatLines.join('\n') + '\n', 'utf8');
          job.subtitleConcatPath = cPath;
        }
      }

      return res.json({ ok: true, saved: frames.length });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در ذخیره زیرنویس ویدیو' });
    }
  });

  app.post('/api/video-maker/job/:jobId/render', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = videoMakerJobs.get(jobId);
      if (!job) return res.status(404).json({ error: 'پروژه ویدیوساز یافت نشد.' });
      if (!job.scenes.length) {
        return res.status(400).json({ error: 'حداقل یک اسلاید یا تصویر برای ساخت ویدیو لازم است.' });
      }

      job.scenes.sort((a, b) => a.index - b.index);
      const totalSceneDur = job.scenes.reduce((acc, s) => acc + s.durationSec, 0);
      let totalDur = totalSceneDur;
      if (job.voicePath && fs.existsSync(job.voicePath)) {
        const vProbe = await probeMediaStreams(job.voicePath);
        if (vProbe.durationSec > 0.5) {
          const voiceEndTarget = vProbe.durationSec + 0.3;
          // Preserve exact per-scene timing when scenes are already closely aligned with voiceover
          if (totalSceneDur >= vProbe.durationSec - 0.15 && totalSceneDur <= vProbe.durationSec + 1.2) {
            if (voiceEndTarget > totalSceneDur && job.scenes.length > 0) {
              const lastIdx = job.scenes.length - 1;
              job.scenes[lastIdx] = {
                ...job.scenes[lastIdx],
                durationSec: Number((job.scenes[lastIdx].durationSec + (voiceEndTarget - totalSceneDur)).toFixed(3)),
              };
            }
            totalDur = job.scenes.reduce((acc, s) => acc + s.durationSec, 0);
          } else {
            totalDur = Math.max(totalSceneDur, voiceEndTarget);
            const scaleFactor = totalDur / Math.max(0.5, totalSceneDur);
            job.scenes = job.scenes.map((s) => ({
              ...s,
              durationSec: Math.max(1.0, Number((s.durationSec * scaleFactor).toFixed(3))),
            }));
            totalDur = job.scenes.reduce((acc, s) => acc + s.durationSec, 0);
          }
        }
      }

      const reqBody = req.body || {};
      const requestedFade = Number(reqBody.crossfadeSec);
      const progressBarEnabled = Boolean(reqBody.progressBarEnabled);
      const rawBarColor = String(reqBody.progressBarColor || '#facc15').trim();
      const progressBarColor = /^#[0-9a-fA-F]{6}$/.test(rawBarColor) ? rawBarColor : '#facc15';
      const progressBarHeightPx = Math.max(4, Math.min(16, Math.round(Number(reqBody.progressBarHeightPx) || 7)));
      const watermarkPngBase64 =
        typeof reqBody.watermarkPngBase64 === 'string' && reqBody.watermarkPngBase64.trim()
          ? reqBody.watermarkPngBase64.replace(/^data:image\/\w+;base64,/, '')
          : '';

      let watermarkPath: string | null = null;
      if (watermarkPngBase64) {
        watermarkPath = path.join(job.dir, 'watermark.png');
        await fs.promises.writeFile(watermarkPath, Buffer.from(watermarkPngBase64, 'base64'));
      }

      const minSceneDur = Math.min(...job.scenes.map((s) => s.durationSec));
      const safeFade =
        Number.isFinite(requestedFade) && requestedFade > 0.05 && job.scenes.length > 1
          ? Number(Math.min(requestedFade, Math.max(0.12, minSceneDur * 0.42)).toFixed(3))
          : 0;

      let musicLoopSamples = 44100 * 120;
      if (job.musicPath && fs.existsSync(job.musicPath)) {
        const mProbe = await probeMediaStreams(job.musicPath);
        const mDur = mProbe.durationSec > 0.2 ? mProbe.durationSec : 120;
        musicLoopSamples = Math.min(2147483647, Math.max(44100, Math.ceil((mDur + 4) * 44100)));
      }

      job.totalDurationSec = Math.max(1, totalDur);
      job.outputPath = path.join(job.dir, `${job.baseName}.mp4`);
      job.status = 'processing';
      job.progress = 5;

      (async () => {
        try {
          const ffInputs: string[] = ['-y'];
          for (const sc of job.scenes) {
            ffInputs.push('-i', sc.imagePath);
          }

          let subtitleInputIdx = -1;
          let watermarkInputIdx = -1;
          let voiceInputIdx = -1;
          let musicInputIdx = -1;
          let nextIdx = job.scenes.length;

          if (job.subtitleConcatPath && fs.existsSync(job.subtitleConcatPath)) {
            subtitleInputIdx = nextIdx++;
            ffInputs.push('-f', 'concat', '-safe', '0', '-i', job.subtitleConcatPath);
          }
          if (watermarkPath && fs.existsSync(watermarkPath)) {
            watermarkInputIdx = nextIdx++;
            ffInputs.push('-i', watermarkPath);
          }
          if (job.voicePath && fs.existsSync(job.voicePath)) {
            voiceInputIdx = nextIdx++;
            ffInputs.push('-i', job.voicePath);
          }
          if (job.musicPath && fs.existsSync(job.musicPath)) {
            musicInputIdx = nextIdx++;
            ffInputs.push('-i', job.musicPath);
          }

          const W = job.width;
          const H = job.height;
          const FPS = job.fps;
          const filterParts: string[] = [];
          const vLabels: string[] = [];
          const clipDurationsSec: number[] = [];

          job.scenes.forEach((sc, idx) => {
            const halfFade = safeFade * 0.5;
            const paddedDur =
              safeFade > 0
                ? idx === 0 || idx === job.scenes.length - 1
                  ? sc.durationSec + halfFade
                  : sc.durationSec + safeFade
                : sc.durationSec;
            const frames = Math.max(FPS, Math.round(paddedDur * FPS));
            clipDurationsSec.push(frames / FPS);
            const denom = Math.max(1, frames - 1);
            const upW = W * 2;
            const upH = H * 2;
            let zp = '';
            if (sc.motion === 'zoom_out') {
              zp = `zoompan=z='max(1.14-0.14*(on/${denom}),1.0)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}`;
            } else if (sc.motion === 'pan_right') {
              zp = `zoompan=z='1.12':x='(iw-iw/zoom)*(on/${denom})':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}`;
            } else if (sc.motion === 'pan_left') {
              zp = `zoompan=z='1.12':x='(iw-iw/zoom)*(1-on/${denom})':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}`;
            } else if (sc.motion === 'static') {
              zp = `zoompan=z='1.0':x='0':y='0':d=${frames}:s=${W}x${H}:fps=${FPS}`;
            } else {
              zp = `zoompan=z='min(1.0+0.14*(on/${denom}),1.14)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}`;
            }
            filterParts.push(
              `[${idx}:v]scale=${upW}:${upH}:force_original_aspect_ratio=increase,crop=${upW}:${upH},setsar=1,${zp},fps=${FPS},format=yuv420p,setpts=PTS-STARTPTS[v${idx}]`
            );
            vLabels.push(`[v${idx}]`);
          });

          if (job.scenes.length === 1) {
            filterParts.push(`${vLabels[0]}format=yuv420p[vbase]`);
          } else if (safeFade > 0) {
            let prevLabel = vLabels[0];
            let runningDur = clipDurationsSec[0];
            let desiredBoundary = 0;
            for (let k = 1; k < job.scenes.length; k++) {
              desiredBoundary += job.scenes[k - 1].durationSec;
              const offset = Math.max(0.08, Math.min(runningDur - safeFade - 0.02, desiredBoundary - safeFade * 0.5));
              const outLbl = k === job.scenes.length - 1 ? '[vxf_end]' : `[xf${k}]`;
              filterParts.push(
                `${prevLabel}${vLabels[k]}xfade=transition=fade:duration=${safeFade.toFixed(3)}:offset=${offset.toFixed(3)}${outLbl}`
              );
              prevLabel = outLbl;
              runningDur = offset + clipDurationsSec[k];
            }
            filterParts.push(`[vxf_end]format=yuv420p[vbase]`);
            job.totalDurationSec = Math.max(job.totalDurationSec, runningDur);
          } else {
            filterParts.push(`${vLabels.join('')}concat=n=${job.scenes.length}:v=1:a=0,format=yuv420p[vbase]`);
          }

          let curVideoLabel = '[vbase]';
          let stageIdx = 0;

          if (watermarkInputIdx >= 0) {
            const nextLbl = `[vst${stageIdx++}]`;
            filterParts.push(`[${watermarkInputIdx}:v]scale=${W}:${H},format=rgba[wm_ov]`);
            filterParts.push(`${curVideoLabel}[wm_ov]overlay=0:0:repeatlast=1${nextLbl}`);
            curVideoLabel = nextLbl;
          }

          if (subtitleInputIdx >= 0) {
            const nextLbl = `[vst${stageIdx++}]`;
            filterParts.push(`[${subtitleInputIdx}:v]fps=${FPS},scale=${W}:${H},setpts=PTS-STARTPTS[sub_ov]`);
            filterParts.push(`${curVideoLabel}[sub_ov]overlay=0:0:eof_action=pass${nextLbl}`);
            curVideoLabel = nextLbl;
          }

          const totalDurStr = job.totalDurationSec.toFixed(3);
          if (progressBarEnabled) {
            const nextLbl = `[vst${stageIdx++}]`;
            const hexRgb = `0x${progressBarColor.slice(1)}`;
            filterParts.push(`color=c=0x0f172a@0.55:s=${W}x${progressBarHeightPx}:r=${FPS}[pbar_bg]`);
            filterParts.push(`color=c=${hexRgb}:s=${W}x${progressBarHeightPx}:r=${FPS}[pbar_fg]`);
            const bgStage = `[vst_pbg_${stageIdx}]`;
            filterParts.push(`${curVideoLabel}[pbar_bg]overlay=0:0:shortest=1${bgStage}`);
            filterParts.push(
              `${bgStage}[pbar_fg]overlay=x='min(0,-W+W*t/${totalDurStr})':y=0:shortest=1${nextLbl}`
            );
            curVideoLabel = nextLbl;
          }

          filterParts.push(`${curVideoLabel}format=yuv420p[vout]`);
          const finalVideoLabel = '[vout]';

          let finalAudioLabel = '';
          const fadeOutStart = Math.max(0.2, job.totalDurationSec - 1.2).toFixed(3);

          if (voiceInputIdx >= 0 && musicInputIdx >= 0) {
            const volFactor = Math.max(0.08, Math.min(2.2, (job.musicVolumePct / 100) * 1.6));
            const duckMap: Record<string, { thr: number; ratio: number }> = {
              light: { thr: 0.045, ratio: 2.5 },
              medium: { thr: 0.028, ratio: 4.0 },
              strong: { thr: 0.014, ratio: 7.0 },
            };
            const d = duckMap[job.duckStrength] || duckMap.medium;
            filterParts.push(
              `[${voiceInputIdx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${totalDurStr},asetpts=PTS-STARTPTS,asplit=2[v_main][v_sc]`
            );
            filterParts.push(
              `[${musicInputIdx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,aloop=loop=-1:size=${musicLoopSamples},atrim=0:${totalDurStr},asetpts=PTS-STARTPTS,volume=${volFactor.toFixed(3)},afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutStart}:d=1.1[m_pre]`
            );
            filterParts.push(
              `[m_pre][v_sc]sidechaincompress=threshold=${d.thr}:ratio=${d.ratio}:attack=55:release=480[m_ducked]`
            );
            filterParts.push(
              `[v_main][m_ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[aout]`
            );
            finalAudioLabel = '[aout]';
          } else if (voiceInputIdx >= 0) {
            filterParts.push(
              `[${voiceInputIdx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${totalDurStr},asetpts=PTS-STARTPTS[aout]`
            );
            finalAudioLabel = '[aout]';
          } else if (musicInputIdx >= 0) {
            const volFactor = Math.max(0.2, Math.min(2.2, (job.musicVolumePct / 100) * 1.6 + 0.2));
            filterParts.push(
              `[${musicInputIdx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,aloop=loop=-1:size=${musicLoopSamples},atrim=0:${totalDurStr},asetpts=PTS-STARTPTS,volume=${volFactor.toFixed(3)},afade=t=in:st=0:d=0.4,afade=t=out:st=${fadeOutStart}:d=1.1,alimiter=limit=0.96[aout]`
            );
            finalAudioLabel = '[aout]';
          }

          const ffmpegArgs = [
            ...ffInputs,
            '-filter_complex',
            filterParts.join(';'),
            '-map',
            finalVideoLabel,
            ...(finalAudioLabel ? ['-map', finalAudioLabel] : ['-an']),
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '19',
            '-profile:v',
            'main',
            '-level',
            '4.0',
            '-bf',
            '0',
            '-pix_fmt',
            'yuv420p',
            '-r',
            String(FPS),
            ...(finalAudioLabel ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2'] : []),
            '-t',
            totalDurStr,
            '-movflags',
            '+faststart',
            job.outputPath!,
          ];

          await new Promise<void>((resolve, reject) => {
            const ff = spawn('ffmpeg', ffmpegArgs);
            let stderrTail = '';
            ff.stderr.on('data', (chunk) => {
              const txt = chunk.toString();
              stderrTail = (stderrTail + txt).slice(-1400);
              const t = parseFfmpegTimeSeconds(txt);
              if (t !== null && job.totalDurationSec > 0) {
                job.progress = Math.max(6, Math.min(97, Math.round((t / job.totalDurationSec) * 94) + 5));
              }
            });
            ff.on('error', (err) => reject(err));
            ff.on('close', (code) => {
              if (code === 0 && job.outputPath && fs.existsSync(job.outputPath)) {
                resolve();
              } else {
                reject(new Error(`خطای موتور FFmpeg (${code}): ${stderrTail.slice(-260)}`));
              }
            });
          });

          job.progress = 100;
          job.status = 'done';
        } catch (bgErr: any) {
          job.status = 'error';
          job.error = bgErr?.message || 'خطا در ساخت ویدیوی خبر روی سرور';
        }
      })();

      return res.json({ ok: true, jobId });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در شروع ساخت ویدیو' });
    }
  });

  app.get('/api/video-maker/job/:jobId/status', (req, res) => {
    const { jobId } = req.params;
    if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
      return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
    }
    const job = videoMakerJobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: 'پروژه ویدیوساز یافت نشد.' });
    }
    let fileSize = 0;
    if (job.status === 'done' && job.outputPath && fs.existsSync(job.outputPath)) {
      try {
        fileSize = fs.statSync(job.outputPath).size;
      } catch {
        fileSize = 0;
      }
    }
    return res.json({
      status: job.status,
      progress: job.progress,
      error: job.error,
      fileName: job.outputFileName,
      fileSize,
      hasVoice: Boolean(job.voicePath && fs.existsSync(job.voicePath)),
      hasMusic: Boolean(job.musicPath && fs.existsSync(job.musicPath)),
    });
  });

  app.get('/api/video-maker/job/:jobId/download', async (req, res) => {
    const { jobId } = req.params;
    if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
      return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
    }
    const job = videoMakerJobs.get(jobId);
    if (!job || job.status !== 'done' || !job.outputPath || !fs.existsSync(job.outputPath)) {
      return res.status(404).json({ error: 'فایل ویدیو آماده دانلود یافت نشد.' });
    }

    res.setHeader('Cache-Control', 'no-store');
    const stat = await fs.promises.stat(job.outputPath);
    if (req.query.offset !== undefined || req.query.length !== undefined) {
      const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
      const maxChunk = 8 * 1024 * 1024;
      const requestedLen = Math.max(1, Math.min(maxChunk, Math.floor(Number(req.query.length) || maxChunk)));
      if (offset >= stat.size) {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Total-Size', String(stat.size));
        return res.status(200).send(Buffer.alloc(0));
      }
      const readLen = Math.min(requestedLen, stat.size - offset);
      const buf = Buffer.allocUnsafe(readLen);
      const fh = await fs.promises.open(job.outputPath, 'r');
      try {
        await fh.read(buf, 0, readLen, offset);
      } finally {
        await fh.close();
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('X-Total-Size', String(stat.size));
      return res.status(200).send(buf);
    }

    res.setHeader('Content-Type', 'video/mp4');
    return res.download(job.outputPath, job.outputFileName);
  });

  app.all('/api/*', (_req, res) => {
    return res.status(404).json({ error: 'آدرس سرویس درخواستی یافت نشد.' });
  });

  app.use('/api/*', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      error: err?.message || 'خطای داخلی سرور در پردازش درخواست.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
