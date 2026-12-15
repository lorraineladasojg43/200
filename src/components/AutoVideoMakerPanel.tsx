import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AiProvider,
  IncomingVideoScenePayload,
  IncomingVideoScenesBatch,
  MusicMood,
  PersonaConfig,
  SharedAudioTrack,
  TokenUsagePayload,
  VideoMakerAspect,
  VideoMakerMotion,
  VideoMakerScene,
} from '../types/appTypes';
import {
  GeneratePart,
  adjustAudioSpeedViaServer,
  blobToBase64,
  callAiGenerate,
  callAiGenerateImage,
  callAiGenerateMusic,
  callAiTts,
  cleanTextForTtsReading,
  decodeBase64AudioToBuffer,
  detectSpeechSegmentsFromAudioBuffer,
  downloadVideoMakerMp4Blob,
  encodeMp3FromAudioBuffer,
  renderVideoMakerJob,
  pollVideoMakerStatus,
  safeParseAiJsonObject,
  splitSubtitleCuesPreservingSentences,
  startVideoMakerJob,
  uploadVideoMakerAudio,
  uploadVideoMakerScene,
  uploadVideoMakerSubtitles,
} from '../utils/apiClient';

interface AutoVideoMakerPanelProps {
  newsInput: string;
  newsImageBase64: string | null;
  newsImageMime: string;
  newsImagePreviewUrl: string;
  activePersona: PersonaConfig;
  activeModel: string;
  attachedSlideImages?: Record<number, string>;
  incomingScene?: IncomingVideoScenePayload | null;
  incomingScenesBatch?: IncomingVideoScenesBatch | null;
  incomingVoiceTrack?: SharedAudioTrack | null;
  incomingMusicTrack?: SharedAudioTrack | null;
  availableVoiceTrack?: SharedAudioTrack | null;
  availableMusicTrack?: SharedAudioTrack | null;
  resetSignal?: number;
  onRecordUsage: (prompts: number, usageOrTokens: number | TokenUsagePayload, providerOverride?: AiProvider) => void;
  onNotify: (msg: string) => void;
}

const ASPECT_PRESETS: Array<{
  value: VideoMakerAspect;
  label: string;
  width: number;
  height: number;
}> = [
  { value: '16:9', label: '📺 افقی ۱۶:۹ (پیش‌فرض · یوتیوب / X)', width: 1280, height: 720 },
  { value: '9:16', label: '📱 عمودی ۹:۱۶ (ریلز / شورتس / X)', width: 720, height: 1280 },
  { value: '1:1', label: '🟩 مربعی ۱:۱ (پست کلاسیک)', width: 1080, height: 1080 },
  { value: '4:5', label: '🖼️ پرتره ۴:۵ (اینستاگرام)', width: 864, height: 1080 },
];

const MOTION_OPTIONS: Array<{ value: VideoMakerMotion; label: string }> = [
  { value: 'zoom_in', label: '🔍 زوم آرام به داخل' },
  { value: 'zoom_out', label: '🔎 زوم آرام به بیرون' },
  { value: 'pan_left', label: '⬅️ حرکت نرم به چپ' },
  { value: 'pan_right', label: '➡️ حرکت نرم به راست' },
  { value: 'static', label: '⏸️ تصویر ثابت' },
];

const TTS_VOICE_CHOICES = [
  { id: 'Kore', label: '👩 سارا (Kore • خبری رسمی)' },
  { id: 'Puck', label: '👨 آرش (Puck • پرانرژی)' },
  { id: 'Charon', label: '🧔 کیان (Charon • بم و مستند)' },
  { id: 'Aoede', label: '👩‍💼 نگار (Aoede • گرم و روایی)' },
  { id: 'Fenrir', label: '🎙️ سپهر (Fenrir • قاطع)' },
  { id: 'Leda', label: '🌸 ترانه (Leda • مدرن)' },
];

const MUSIC_MOOD_OPTIONS: Array<{ value: MusicMood; label: string }> = [
  { value: 'news', label: '📺 خبر فوری و استودیویی' },
  { value: 'epic', label: '🎬 حماسی و سینمایی' },
  { value: 'documentary', label: '🕵️ مستند و تحلیلی' },
  { value: 'emotional', label: '💙 احساسی و روایی' },
  { value: 'calm', label: '🎧 آرام و پادکستی' },
  { value: 'suspense', label: '⚡ تعلیق و افشاگری' },
];

type SubtitlePos = 'bottom' | 'center' | 'top';
type SubtitleStyle = 'dark_bar' | 'yellow_box' | 'clean_outline';
type WatermarkCorner = 'top_right' | 'top_left' | 'bottom_right' | 'bottom_left';

const PROGRESS_BAR_COLOR_PRESETS = ['#facc15', '#38bdf8', '#ef4444', '#10b981', '#a855f7'];
const VOICE_SPEED_PRESETS = [0.9, 1.0, 1.1, 1.2];

function stripForbiddenPartLabels(text: string): string {
  return String(text || '')
    .replace(/(?:بخش|قسمت|پارت|اسلاید|صفحه)\s*(?:اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|\d+|[۰-۹]+)(?:\s*از\s*(?:\d+|[۰-۹]+))?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function deriveCleanTopicLabel(chunkText: string, idx: number): string {
  const firstLine = String(chunkText || '')
    .split(/\n+/)
    .map((l) => l.trim())
    .find(Boolean) || '';
  const cleaned = stripForbiddenPartLabels(
    firstLine.replace(/[«»"'()[\]{}:؛،.؟!]/g, ' ')
  );
  const words = cleaned.split(/\s+/).filter((w) => w.length > 1).slice(0, 4);
  if (words.length >= 2) {
    return words.join(' ');
  }
  const fallbackPool = ['گزارش خبری', 'جزئیات ماجرا', 'روایت تازه', 'نکته کلیدی', 'جمع‌بندی خبر'];
  return fallbackPool[idx % fallbackPool.length];
}

function createFallbackSceneGraphic(
  title: string,
  subtitle: string,
  width: number,
  height: number,
  sceneIdx: number
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const palettes = [
    ['#0b132b', '#1d3557', '#facc15'],
    ['#1e0b16', '#581c38', '#f43f5e'],
    ['#041f1e', '#0f4c5c', '#34d399'],
    ['#111827', '#1e293b', '#38bdf8'],
  ];
  const pal = palettes[sceneIdx % palettes.length];

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, pal[0]);
  grad.addColorStop(1, pal[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle geometric editorial glow
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = pal[2];
  ctx.beginPath();
  ctx.arc(width * 0.85, height * 0.18, Math.min(width, height) * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(width * 0.14, height * 0.82, Math.min(width, height) * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Accent bar
  ctx.fillStyle = pal[2];
  ctx.fillRect(width * 0.08, height * 0.12, width * 0.18, 8);

  // Wrapped title
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  const fontSize = Math.round(Math.min(width, height) * 0.055);
  ctx.font = `900 ${fontSize}px 'Vazirmatn', Tahoma, sans-serif`;
  ctx.fillStyle = '#f8fafc';

  const maxW = width * 0.84;
  const words = (title || `صحنه ${sceneIdx + 1}`).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const cand = line ? `${line} ${w}` : w;
    if (ctx.measureText(cand).width <= maxW) {
      line = cand;
    } else {
      if (line) lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);

  let y = height * 0.24;
  const lh = Math.round(fontSize * 1.45);
  for (const ln of lines.slice(0, 4)) {
    ctx.fillText(ln, width * 0.92, y);
    y += lh;
  }

  if (subtitle) {
    const subSize = Math.round(fontSize * 0.62);
    ctx.font = `600 ${subSize}px 'Vazirmatn', Tahoma, sans-serif`;
    ctx.fillStyle = '#cbd5e1';
    const subWords = subtitle.split(/\s+/).filter(Boolean);
    const subLines: string[] = [];
    let sLine = '';
    for (const w of subWords) {
      const cand = sLine ? `${sLine} ${w}` : w;
      if (ctx.measureText(cand).width <= maxW) {
        sLine = cand;
      } else {
        if (sLine) subLines.push(sLine);
        sLine = w;
      }
    }
    if (sLine) subLines.push(sLine);

    y += 16;
    for (const ln of subLines.slice(0, 3)) {
      ctx.fillText(ln, width * 0.92, y);
      y += Math.round(subSize * 1.5);
    }
  }

  return canvas.toDataURL('image/png');
}

function wrapCanvasRtlText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const normalized = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return [];

  const rawLines = normalized.split('\n');
  const lines: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('');
      }
      continue;
    }
    const words = trimmed.split(/\s+/).filter(Boolean);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function splitNewsVerbatimIntoCards(rawText: string, maxCharsPerCard = 240): string[] {
  const clean = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!clean) return [];
  if (clean.length <= maxCharsPerCard) return [clean];

  const blocks = clean
    .split(/\n{2,}/)
    .map((b) =>
      b
        .split('\n')
        .map((ln) => ln.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean)
        .join('\n')
    )
    .filter(Boolean);

  const units: Array<{ text: string; isNewPara: boolean }> = [];
  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const lineParts = blocks[bIdx].split('\n').filter(Boolean);
    lineParts.forEach((p, lineIdx) => {
      const sents = p
        .split(/(?<=[.!؟?!؛])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      sents.forEach((s, sIdx) => {
        const startsBreak = sIdx === 0 && (lineIdx > 0 || bIdx > 0);
        if (s.length <= maxCharsPerCard) {
          units.push({ text: s, isNewPara: startsBreak });
        } else {
          const words = s.split(/\s+/);
          let cur = '';
          let firstChunk = true;
          for (const w of words) {
            const cand = cur ? `${cur} ${w}` : w;
            if (cand.length <= maxCharsPerCard || !cur) {
              cur = cand;
            } else {
              units.push({ text: cur, isNewPara: firstChunk ? startsBreak : false });
              cur = w;
              firstChunk = false;
            }
          }
          if (cur) units.push({ text: cur, isNewPara: firstChunk ? startsBreak : false });
        }
      });
    });
  }

  const cards: string[] = [];
  let bucket = '';
  for (const u of units) {
    const sep = u.isNewPara ? '\n\n' : ' ';
    const cand = bucket ? `${bucket}${sep}${u.text}` : u.text;
    if (cand.length <= maxCharsPerCard || !bucket) {
      bucket = cand;
    } else {
      cards.push(bucket);
      bucket = u.text;
    }
  }
  if (bucket) cards.push(bucket);
  return cards.length ? cards : [clean];
}

function loadHtmlImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function createCenteredNewsSceneGraphic(
  bodyText: string,
  width: number,
  height: number,
  sceneIdx: number,
  badgeLabel: string,
  bgImg?: HTMLImageElement | null,
  textScalePct = 100
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const palettes = [
    ['#091024', '#162447', '#facc15'],
    ['#150a18', '#331238', '#38bdf8'],
    ['#061c1d', '#0f3640', '#34d399'],
    ['#111827', '#1e293b', '#f59e0b'],
  ];
  const pal = palettes[sceneIdx % palettes.length];

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, pal[0]);
  grad.addColorStop(1, pal[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  if (bgImg) {
    ctx.save();
    ctx.globalAlpha = 0.24;
    const iw = bgImg.naturalWidth || bgImg.width || width;
    const ih = bgImg.naturalHeight || bgImg.height || height;
    const sc = Math.max(width / iw, height / ih);
    ctx.drawImage(bgImg, (width - iw * sc) / 2, (height - ih * sc) / 2, iw * sc, ih * sc);
    ctx.restore();
  }

  // Editorial frame & top accent
  ctx.fillStyle = pal[2];
  ctx.fillRect(0, 0, width, 10);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, width - 48, height - 48);

  const boxPadX = Math.round(width * 0.06);
  const boxTop = Math.round(height * 0.13);
  const boxBottom = Math.round(height * 0.9);
  const boxW = width - boxPadX * 2;
  const boxH = boxBottom - boxTop;

  // Translucent card surface behind centered news text
  ctx.save();
  ctx.fillStyle = 'rgba(8, 13, 28, 0.8)';
  ctx.strokeStyle = pal[2];
  ctx.globalAlpha = 0.94;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(boxPadX, boxTop, boxW, boxH, 20);
  ctx.fill();
  ctx.globalAlpha = 0.38;
  ctx.stroke();
  ctx.restore();

  // Top-right contextual topic badge (never uses section numbering)
  ctx.save();
  ctx.direction = 'rtl';
  const safeBadge = stripForbiddenPartLabels(badgeLabel) || deriveCleanTopicLabel(bodyText, sceneIdx);
  const badgeFontPx = Math.max(18, Math.round(Math.min(width, height) * 0.032));
  ctx.font = `800 ${badgeFontPx}px 'Vazirmatn', Tahoma, sans-serif`;
  const badgeW = Math.min(boxW * 0.78, ctx.measureText(safeBadge).width + 42);
  const badgeH = Math.round(badgeFontPx * 1.82);
  const badgeX = width - boxPadX - badgeW;
  const badgeY = Math.max(30, Math.round((boxTop - badgeH) / 2) + 8);
  ctx.fillStyle = pal[2];
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 9);
  ctx.fill();
  ctx.fillStyle = '#0b132b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(safeBadge, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);
  ctx.restore();

  // Main verbatim news body auto-fitted to maximize frame coverage (~88% of box)
  const cleanBody = String(bodyText || '').trim();
  const maxTextW = boxW - Math.round(width * 0.065);
  const maxTextH = boxH - Math.round(boxH * 0.12);
  const scaleFactor = Math.max(0.65, Math.min(2.2, (textScalePct || 100) / 100));

  ctx.save();
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';

  const measureBlockHeight = (wrapped: string[], tryPx: number) => {
    const lh = Math.round(tryPx * (tryPx > 56 ? 1.32 : 1.44));
    const gapH = Math.round(lh * 0.5);
    let totalH = 0;
    for (const ln of wrapped) {
      totalH += ln === '' ? gapH : lh;
    }
    return { totalH, lh, gapH };
  };

  let bestPx = 24;
  for (let tryPx = Math.min(132, Math.round(Math.min(width, height) * 0.14)); tryPx >= 22; tryPx -= 2) {
    ctx.font = `800 ${tryPx}px 'Vazirmatn', Tahoma, sans-serif`;
    const wrapped = wrapCanvasRtlText(ctx, cleanBody, maxTextW);
    const { totalH } = measureBlockHeight(wrapped, tryPx);
    if (totalH <= maxTextH * 0.88) {
      bestPx = tryPx;
      break;
    }
  }

  let finalPx = Math.max(20, Math.min(148, Math.round(bestPx * scaleFactor)));
  let finalLines: string[] = [];
  let finalLh = Math.round(finalPx * 1.42);
  let finalGapH = Math.round(finalLh * 0.5);

  for (let tryPx = finalPx; tryPx >= 18; tryPx -= 2) {
    ctx.font = `800 ${tryPx}px 'Vazirmatn', Tahoma, sans-serif`;
    const wrapped = wrapCanvasRtlText(ctx, cleanBody, maxTextW);
    const { totalH, lh, gapH } = measureBlockHeight(wrapped, tryPx);
    if (totalH <= maxTextH || tryPx <= 20) {
      finalPx = tryPx;
      finalLines = wrapped;
      finalLh = lh;
      finalGapH = gapH;
      break;
    }
  }

  let blockH = 0;
  for (const ln of finalLines) {
    blockH += ln === '' ? finalGapH : finalLh;
  }

  ctx.font = `800 ${finalPx}px 'Vazirmatn', Tahoma, sans-serif`;
  let cursorY = boxTop + Math.max(24, (boxH - blockH) / 2);
  for (const ln of finalLines) {
    if (ln === '') {
      cursorY += finalGapH;
      continue;
    }
    if (cursorY + finalLh * 0.5 <= boxBottom - 14) {
      ctx.fillText(ln, width / 2, cursorY + finalLh * 0.5);
    }
    cursorY += finalLh;
  }
  ctx.restore();

  return canvas.toDataURL('image/png');
}

function renderWatermarkPngBase64(
  width: number,
  height: number,
  text: string,
  corner: WatermarkCorner,
  logoImg: HTMLImageElement | null,
  hasTopProgressBar = true
): string {
  const cleanText = String(text || '').trim();
  if (!cleanText && !logoImg) return '';

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, width, height);
  const minSide = Math.min(width, height);
  const marginX = Math.max(20, Math.round(width * 0.025));
  const topMargin = Math.max(hasTopProgressBar ? 26 : 18, Math.round(height * 0.028));
  const bottomMargin = Math.max(22, Math.round(height * 0.032));

  const fontSize = Math.max(16, Math.round(minSide * 0.025));
  ctx.font = `800 ${fontSize}px 'Vazirmatn', Tahoma, sans-serif`;
  const textW = cleanText ? Math.min(width * 0.42, ctx.measureText(cleanText).width) : 0;
  const logoSize = logoImg ? Math.round(fontSize * 1.55) : 0;
  const padX = Math.round(fontSize * 0.72);
  const padY = Math.round(fontSize * 0.42);
  const gap = logoImg && cleanText ? Math.round(fontSize * 0.48) : 0;
  const boxW = Math.max(logoSize + padX * 2, textW + logoSize + gap + padX * 2);
  const boxH = Math.max(logoSize, Math.round(fontSize * 1.45)) + padY * 2;

  const isRight = corner === 'top_right' || corner === 'bottom_right';
  const isTop = corner === 'top_right' || corner === 'top_left';
  const boxX = isRight ? width - marginX - boxW : marginX;
  const boxY = isTop ? topMargin : height - bottomMargin - boxH;

  ctx.save();
  ctx.fillStyle = 'rgba(2, 6, 23, 0.66)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, Math.min(12, Math.round(boxH * 0.3)));
  ctx.fill();
  ctx.stroke();

  if (logoImg) {
    const lx = cleanText ? boxX + boxW - padX - logoSize : boxX + (boxW - logoSize) / 2;
    const ly = boxY + (boxH - logoSize) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(lx, ly, logoSize, logoSize, 6);
    ctx.clip();
    ctx.drawImage(logoImg, lx, ly, logoSize, logoSize);
    ctx.restore();
  }

  if (cleanText) {
    ctx.direction = 'rtl';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
    ctx.font = `800 ${fontSize}px 'Vazirmatn', Tahoma, sans-serif`;
    ctx.fillText(cleanText, boxX + padX, boxY + boxH / 2 + 1, textW + 4);
  }
  ctx.restore();

  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

function trimBufferSilenceAndResample(
  buf: AudioBuffer,
  targetSampleRate: number
): Promise<AudioBuffer> {
  const ch0 = buf.getChannelData(0);
  const sr = buf.sampleRate || 24000;
  const thr = 0.008;
  let startIdx = 0;
  let endIdx = ch0.length - 1;
  while (startIdx < ch0.length - 1 && Math.abs(ch0[startIdx]) < thr) startIdx++;
  while (endIdx > startIdx && Math.abs(ch0[endIdx]) < thr) endIdx--;

  const padStart = Math.max(0, startIdx - Math.round(sr * 0.05));
  const padEnd = Math.min(ch0.length, endIdx + Math.round(sr * 0.08));
  const slicedLen = Math.max(1, padEnd - padStart);
  const slicedDur = slicedLen / sr;

  if (sr === targetSampleRate && buf.numberOfChannels === 1 && padStart === 0 && padEnd === ch0.length) {
    return Promise.resolve(buf);
  }

  const outSamples = Math.max(1, Math.round(slicedDur * targetSampleRate));
  const offCtx = new OfflineAudioContext(1, outSamples, targetSampleRate);
  const src = offCtx.createBufferSource();
  src.buffer = buf;
  src.connect(offCtx.destination);
  src.start(0, padStart / sr, slicedDur);
  return offCtx.startRendering();
}

function stitchNormalizedBuffers(
  items: Array<{ buffer: AudioBuffer | null; gapOrDurationSec: number }>,
  sampleRate = 24000
): { stitched: AudioBuffer; perItemDurationSec: number[] } {
  const perItemDurationSec = items.map((it) =>
    it.buffer
      ? Math.max(0.6, it.buffer.duration + Math.max(0, it.gapOrDurationSec))
      : Math.max(1.5, it.gapOrDurationSec)
  );
  const totalSamples = Math.max(
    Math.round(sampleRate * 0.5),
    perItemDurationSec.reduce((acc, d) => acc + Math.round(d * sampleRate), 0)
  );
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tempCtx = new AudioCtx();
  const out = tempCtx.createBuffer(1, totalSamples, sampleRate);
  const dst = out.getChannelData(0);

  let cursorSample = 0;
  items.forEach((it, idx) => {
    const slotSamples = Math.round(perItemDurationSec[idx] * sampleRate);
    if (it.buffer) {
      const src = it.buffer.getChannelData(0);
      const copyLen = Math.min(src.length, totalSamples - cursorSample);
      for (let i = 0; i < copyLen; i++) {
        dst[cursorSample + i] = src[i];
      }
    }
    cursorSample += slotSamples;
  });

  if (typeof tempCtx.close === 'function') tempCtx.close().catch(() => {});
  return { stitched: out, perItemDurationSec };
}

function computeSpeechSyncedSceneDurations(
  audioBuf: AudioBuffer,
  sceneList: VideoMakerScene[]
): number[] {
  if (!sceneList.length) return [];
  const { segments, durationSec } = detectSpeechSegmentsFromAudioBuffer(audioBuf);
  const totalDur = Math.max(1.5, durationSec || audioBuf.duration || sceneList.length * 4);
  if (sceneList.length === 1) {
    return [Number(Math.max(1.5, totalDur + 0.25).toFixed(2))];
  }

  const weights = sceneList.map((sc) => {
    const txt = (sc.narration.trim() || sc.subtitleText.trim() || sc.title.trim()).replace(/\s+/g, ' ');
    return Math.max(12, txt.length);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  // Build candidate pause midpoints between consecutive detected speech bursts
  const pauseCuts: number[] = [];
  for (let i = 0; i < segments.length - 1; i++) {
    const gap = segments[i + 1].startSec - segments[i].endSec;
    if (gap >= 0.08) {
      pauseCuts.push((segments[i].endSec + segments[i + 1].startSec) * 0.5);
    }
  }

  const boundaries: number[] = [0];
  let cumWeight = 0;
  for (let i = 0; i < sceneList.length - 1; i++) {
    cumWeight += weights[i];
    const idealCut = (cumWeight / totalWeight) * totalDur;
    const minAllowed = boundaries[i] + 1.2;
    const maxAllowed = totalDur - 1.2 * (sceneList.length - 1 - i);

    let bestCut = Math.max(minAllowed, Math.min(maxAllowed, idealCut));
    let bestDist = Infinity;
    for (const p of pauseCuts) {
      if (p >= minAllowed && p <= maxAllowed) {
        const dist = Math.abs(p - idealCut);
        if (dist <= 2.2 && dist < bestDist) {
          bestDist = dist;
          bestCut = p;
        }
      }
    }
    boundaries.push(bestCut);
  }
  boundaries.push(totalDur + 0.25);

  return sceneList.map((_, i) => Number(Math.max(1.2, boundaries[i + 1] - boundaries[i]).toFixed(2)));
}

function renderSubtitlePngBase64(
  text: string,
  width: number,
  height: number,
  position: SubtitlePos,
  style: SubtitleStyle,
  fontSize: number
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, width, height);
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  }

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxTextW = Math.round(width * 0.84);
  let activeFontSize = fontSize;
  ctx.font = `900 ${activeFontSize}px 'Vazirmatn', Tahoma, sans-serif`;
  let lines = wrapCanvasRtlText(ctx, cleanText, maxTextW).filter(Boolean);
  while (lines.length > 3 && activeFontSize > Math.max(24, Math.round(fontSize * 0.7))) {
    activeFontSize = Math.max(24, activeFontSize - 3);
    ctx.font = `900 ${activeFontSize}px 'Vazirmatn', Tahoma, sans-serif`;
    lines = wrapCanvasRtlText(ctx, cleanText, maxTextW).filter(Boolean);
  }
  lines = lines.slice(0, 4);
  if (!lines.length) {
    return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  }

  const lineHeight = Math.round(activeFontSize * 1.4);
  const padX = Math.round(activeFontSize * 0.75);
  const padY = Math.round(activeFontSize * 0.42);
  let maxLineW = 0;
  for (const ln of lines) {
    maxLineW = Math.max(maxLineW, ctx.measureText(ln).width);
  }

  const boxW = Math.min(width - 36, maxLineW + padX * 2);
  const boxH = lines.length * lineHeight + padY * 2;
  const boxX = (width - boxW) / 2;

  let centerY = height * 0.84;
  if (position === 'center') centerY = height * 0.5;
  else if (position === 'top') centerY = height * 0.16;

  const boxY = Math.max(16, Math.min(height - boxH - 16, centerY - boxH / 2));

  if (style === 'dark_bar' || style === 'yellow_box') {
    const r = Math.min(20, Math.round(fontSize * 0.42));
    ctx.save();
    ctx.fillStyle = style === 'yellow_box' ? 'rgba(250, 204, 21, 0.94)' : 'rgba(2, 6, 23, 0.82)';
    ctx.beginPath();
    ctx.moveTo(boxX + r, boxY);
    ctx.lineTo(boxX + boxW - r, boxY);
    ctx.quadraticCurveTo(boxX + boxW, boxY, boxX + boxW, boxY + r);
    ctx.lineTo(boxX + boxW, boxY + boxH - r);
    ctx.quadraticCurveTo(boxX + boxW, boxY + boxH, boxX + boxW - r, boxY + boxH);
    ctx.lineTo(boxX + r, boxY + boxH);
    ctx.quadraticCurveTo(boxX, boxY + boxH, boxX, boxY + boxH - r);
    ctx.lineTo(boxX, boxY + r);
    ctx.quadraticCurveTo(boxX, boxY, boxX + r, boxY);
    ctx.closePath();
    ctx.fill();

    if (style === 'dark_bar') {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  const firstLineY = boxY + padY + lineHeight / 2;
  lines.forEach((ln, idx) => {
    const ly = firstLineY + idx * lineHeight;
    if (style === 'clean_outline') {
      ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.18));
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
      ctx.lineJoin = 'round';
      ctx.strokeText(ln, width / 2, ly);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ln, width / 2, ly);
    } else if (style === 'yellow_box') {
      ctx.fillStyle = '#0f172a';
      ctx.fillText(ln, width / 2, ly);
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ln, width / 2, ly);
    }
  });

  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

export const AutoVideoMakerPanel: React.FC<AutoVideoMakerPanelProps> = ({
  newsInput,
  newsImageBase64,
  newsImageMime,
  newsImagePreviewUrl,
  activePersona,
  activeModel,
  attachedSlideImages = {},
  incomingScene = null,
  incomingScenesBatch = null,
  incomingVoiceTrack = null,
  incomingMusicTrack = null,
  availableVoiceTrack = null,
  availableMusicTrack = null,
  resetSignal = 0,
  onRecordUsage,
  onNotify,
}) => {
  const [aspect, setAspect] = useState<VideoMakerAspect>('16:9');
  const [scenes, setScenes] = useState<VideoMakerScene[]>([
    {
      id: 'scene_init_1',
      title: 'تیتر اصلی خبر',
      narration: '',
      subtitleText: '',
      imagePrompt: '',
      imageDataUrl: '',
      durationSec: 5,
      motion: 'zoom_in',
    },
  ]);

  const [isDesigningScenes, setIsDesigningScenes] = useState<boolean>(false);
  const [generatingSceneImgId, setGeneratingSceneImgId] = useState<string | null>(null);
  const [isBatchGeneratingImages, setIsBatchGeneratingImages] = useState<boolean>(false);
  const [cardTextScalePct, setCardTextScalePct] = useState<number>(110);

  // Voiceover & speed
  const [voiceId, setVoiceId] = useState<string>('Kore');
  const [voiceTone, setVoiceTone] = useState<string>('news');
  const [voiceSpeed, setVoiceSpeed] = useState<number>(1.0);
  const [isAdjustingVoiceSpeed, setIsAdjustingVoiceSpeed] = useState<boolean>(false);
  const [isGeneratingVoice, setIsGeneratingVoice] = useState<boolean>(false);
  const [voiceGenProgressMsg, setVoiceGenProgressMsg] = useState<string>('');
  const [voiceTrack, setVoiceTrack] = useState<SharedAudioTrack | null>(null);

  // Music bed
  const [useMusic, setUseMusic] = useState<boolean>(false);
  const [musicMood, setMusicMood] = useState<MusicMood>('news');
  const [isGeneratingMusic, setIsGeneratingMusic] = useState<boolean>(false);
  const [musicTrack, setMusicTrack] = useState<SharedAudioTrack | null>(null);
  const [musicVolumePct, setMusicVolumePct] = useState<number>(35);
  const [duckStrength, setDuckStrength] = useState<'light' | 'medium' | 'strong'>('medium');

  // Subtitles & Broadcast Polish (Crossfade, Progress Bar, Watermark)
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(true);
  const [subtitlePosition, setSubtitlePosition] = useState<SubtitlePos>('bottom');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>('dark_bar');
  const [subtitleFontSize, setSubtitleFontSize] = useState<number>(46);
  const [crossfadeEnabled, setCrossfadeEnabled] = useState<boolean>(true);
  const [progressBarEnabled, setProgressBarEnabled] = useState<boolean>(true);
  const [progressBarColor, setProgressBarColor] = useState<string>('#facc15');
  const [watermarkEnabled, setWatermarkEnabled] = useState<boolean>(false);
  const [watermarkText, setWatermarkText] = useState<string>('');
  const [watermarkCorner, setWatermarkCorner] = useState<WatermarkCorner>('top_left');
  const [watermarkLogoDataUrl, setWatermarkLogoDataUrl] = useState<string>('');
  const [watermarkPreviewUrl, setWatermarkPreviewUrl] = useState<string>('');

  // Live Interactive Preview Player & Unified Render Output Mode
  const [showLivePreview, setShowLivePreview] = useState<boolean>(false);
  const [playerViewMode, setPlayerViewMode] = useState<'live' | 'rendered'>('live');
  const [isPreviewPlaying, setIsPreviewPlaying] = useState<boolean>(false);
  const [previewTimeSec, setPreviewTimeSec] = useState<number>(0);

  // Undo / Redo history for timeline edits
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);

  // Render & output
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [renderProgress, setRenderProgress] = useState<number>(0);
  const [renderStatusMsg, setRenderStatusMsg] = useState<string>('');
  const [videoObjectUrl, setVideoObjectUrl] = useState<string>('');
  const [videoFileName, setVideoFileName] = useState<string>('news_video.mp4');
  const [renderedAudioInfo, setRenderedAudioInfo] = useState<{ hasVoice: boolean; hasMusic: boolean } | null>(null);
  const renderedVideoRef = useRef<HTMLVideoElement | null>(null);

  const sceneFileUploadRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetSceneIdRef = useRef<string | null>(null);
  const voiceFileInputRef = useRef<HTMLInputElement | null>(null);
  const musicFileInputRef = useRef<HTMLInputElement | null>(null);
  const watermarkLogoInputRef = useRef<HTMLInputElement | null>(null);
  const lastIncomingSceneIdRef = useRef<number>(0);
  const lastIncomingBatchIdRef = useRef<number>(0);
  const lastIncomingVoiceIdRef = useRef<number>(0);
  const lastIncomingMusicIdRef = useRef<number>(0);
  const lastAutoVoiceIdRef = useRef<number>(0);
  const lastAutoMusicIdRef = useRef<number>(0);
  const voiceClearedByUserRef = useRef<boolean>(false);
  const musicClearedByUserRef = useRef<boolean>(false);
  const baseVoiceTrackRef = useRef<SharedAudioTrack | null>(null);
  const voiceAppliedSpeedRef = useRef<number>(1.0);
  const previewVoiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewMusicAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewPlayTimeRef = useRef<number>(0);
  const previewRafRef = useRef<number | null>(null);
  const previewLastTickRef = useRef<number>(0);

  const undoStackRef = useRef<Array<{ scenes: VideoMakerScene[]; aspect: VideoMakerAspect }>>([]);
  const redoStackRef = useRef<Array<{ scenes: VideoMakerScene[]; aspect: VideoMakerAspect }>>([]);
  const committedSnapRef = useRef<{ scenes: VideoMakerScene[]; aspect: VideoMakerAspect }>({ scenes, aspect });
  const latestSnapRef = useRef<{ scenes: VideoMakerScene[]; aspect: VideoMakerAspect }>({ scenes, aspect });
  latestSnapRef.current = { scenes, aspect };
  const isApplyingHistoryRef = useRef<boolean>(false);
  const isAutoScaleRefreshRef = useRef<boolean>(false);
  const historyTextTimerRef = useRef<number | null>(null);

  const syncHistoryFlags = () => {
    setCanUndo(undoStackRef.current.length > 0 || historyTextTimerRef.current !== null);
    setCanRedo(redoStackRef.current.length > 0);
  };

  useEffect(() => {
    if (isApplyingHistoryRef.current) {
      isApplyingHistoryRef.current = false;
      committedSnapRef.current = { scenes, aspect };
      syncHistoryFlags();
      return;
    }
    if (isAutoScaleRefreshRef.current) {
      isAutoScaleRefreshRef.current = false;
      committedSnapRef.current = { scenes, aspect };
      return;
    }

    const prev = committedSnapRef.current;
    if (prev.scenes === scenes && prev.aspect === aspect) return;

    const isStructuralChange =
      prev.aspect !== aspect ||
      prev.scenes.length !== scenes.length ||
      scenes.some(
        (s, i) =>
          s.id !== prev.scenes[i].id ||
          s.imageDataUrl !== prev.scenes[i].imageDataUrl ||
          s.motion !== prev.scenes[i].motion
      );

    if (isStructuralChange) {
      if (historyTextTimerRef.current !== null) {
        window.clearTimeout(historyTextTimerRef.current);
        historyTextTimerRef.current = null;
      }
      undoStackRef.current.push(prev);
      if (undoStackRef.current.length > 35) undoStackRef.current.shift();
      redoStackRef.current = [];
      committedSnapRef.current = { scenes, aspect };
      syncHistoryFlags();
    } else {
      if (historyTextTimerRef.current !== null) {
        window.clearTimeout(historyTextTimerRef.current);
      }
      historyTextTimerRef.current = window.setTimeout(() => {
        historyTextTimerRef.current = null;
        undoStackRef.current.push(committedSnapRef.current);
        if (undoStackRef.current.length > 35) undoStackRef.current.shift();
        redoStackRef.current = [];
        committedSnapRef.current = {
          scenes: latestSnapRef.current.scenes,
          aspect: latestSnapRef.current.aspect,
        };
        syncHistoryFlags();
      }, 500);
      setCanUndo(true);
    }
  }, [scenes, aspect]);

  const handleUndo = () => {
    if (historyTextTimerRef.current !== null) {
      window.clearTimeout(historyTextTimerRef.current);
      historyTextTimerRef.current = null;
      redoStackRef.current.push(latestSnapRef.current);
      const target = committedSnapRef.current;
      isApplyingHistoryRef.current = true;
      setAspect(target.aspect);
      setScenes(target.scenes);
      return;
    }
    if (!undoStackRef.current.length) return;
    const prevSnap = undoStackRef.current.pop()!;
    redoStackRef.current.push(latestSnapRef.current);
    isApplyingHistoryRef.current = true;
    setAspect(prevSnap.aspect);
    setScenes(prevSnap.scenes);
  };

  const handleRedo = () => {
    if (historyTextTimerRef.current !== null) {
      window.clearTimeout(historyTextTimerRef.current);
      historyTextTimerRef.current = null;
    }
    if (!redoStackRef.current.length) return;
    const nextSnap = redoStackRef.current.pop()!;
    undoStackRef.current.push(latestSnapRef.current);
    if (undoStackRef.current.length > 35) undoStackRef.current.shift();
    isApplyingHistoryRef.current = true;
    setAspect(nextSnap.aspect);
    setScenes(nextSnap.scenes);
  };

  useEffect(() => {
    return () => {
      if (historyTextTimerRef.current !== null) {
        window.clearTimeout(historyTextTimerRef.current);
      }
      if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    };
  }, [videoObjectUrl]);

  const resetVideoMakerPanel = (showNotice = true) => {
    setAspect('16:9');
    setScenes([
      {
        id: `scene_${Date.now()}`,
        title: 'تیتر اصلی خبر',
        narration: '',
        subtitleText: '',
        imagePrompt: '',
        imageDataUrl: '',
        durationSec: 5,
        motion: 'zoom_in',
      },
    ]);
    setVoiceId('Kore');
    setVoiceTone('news');
    setVoiceSpeed(1.0);
    setCardTextScalePct(110);
    setVoiceGenProgressMsg('');
    setVoiceTrack(null);
    baseVoiceTrackRef.current = null;
    voiceAppliedSpeedRef.current = 1.0;
    setMusicTrack(null);
    setUseMusic(false);
    setMusicMood('news');
    setMusicVolumePct(35);
    setDuckStrength('medium');
    setBurnSubtitles(true);
    setSubtitlePosition('bottom');
    setSubtitleStyle('dark_bar');
    setSubtitleFontSize(46);
    setCrossfadeEnabled(true);
    setProgressBarEnabled(true);
    setProgressBarColor('#facc15');
    setWatermarkEnabled(false);
    setWatermarkText('');
    setWatermarkCorner('top_left');
    setWatermarkLogoDataUrl('');
    setWatermarkPreviewUrl('');
    setShowLivePreview(false);
    setPlayerViewMode('live');
    setIsPreviewPlaying(false);
    setPreviewTimeSec(0);
    setRenderProgress(0);
    setRenderStatusMsg('');
    setRenderedAudioInfo(null);
    voiceClearedByUserRef.current = false;
    musicClearedByUserRef.current = false;
    if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    setVideoObjectUrl('');
    if (showNotice) {
      onNotify('🧹 پنل ویدیوساز خودکار خبر با موفقیت ریست شد.');
    }
  };

  useEffect(() => {
    if (resetSignal > 0) {
      resetVideoMakerPanel(false);
    }
  }, [resetSignal]);

  // Accept scene sent from Visual Director / Infographic / Image Studio
  useEffect(() => {
    if (!incomingScene || incomingScene.id === lastIncomingSceneIdRef.current) return;
    lastIncomingSceneIdRef.current = incomingScene.id;
    setScenes((prev) => {
      const emptyPlaceholder =
        prev.length === 1 && !prev[0].imageDataUrl && !prev[0].narration.trim();
      const newScene: VideoMakerScene = {
        id: `scene_imp_${incomingScene.id}`,
        title: incomingScene.title || `صحنه واردشده`,
        narration: incomingScene.narration || '',
        subtitleText: incomingScene.narration || incomingScene.title || '',
        imagePrompt: '',
        imageDataUrl: incomingScene.imageDataUrl,
        durationSec: 5,
        motion: 'zoom_in',
      };
      return emptyPlaceholder ? [newScene] : [...prev, newScene];
    });
    onNotify('🎞️ تصویر جدید به تایم‌لاین ویدیوساز خبر اضافه شد.');
  }, [incomingScene, onNotify]);

  // Accept batch of cards/scenes sent from Infographic Card Queue
  useEffect(() => {
    if (!incomingScenesBatch || incomingScenesBatch.id === lastIncomingBatchIdRef.current) return;
    if (!incomingScenesBatch.scenes?.length) return;
    lastIncomingBatchIdRef.current = incomingScenesBatch.id;
    const motionsCycle: VideoMakerMotion[] = ['zoom_in', 'pan_left', 'zoom_out', 'pan_right'];

    setScenes((prev) => {
      const emptyPlaceholder =
        prev.length === 1 && !prev[0].imageDataUrl && !prev[0].narration.trim();
      const batchScenes: VideoMakerScene[] = incomingScenesBatch.scenes.map((sc, idx) => {
        const nar = (sc.narration || '').trim();
        const wordsCount = nar ? nar.split(/\s+/).filter(Boolean).length : 0;
        const estDuration = wordsCount > 0 ? Math.max(4, Math.min(14, Math.round(wordsCount / 2.2))) : 5;
        return {
          id: `scene_batch_${incomingScenesBatch.id}_${idx}_${sc.id}`,
          title: sc.title || `کارت ${idx + 1}`,
          narration: nar,
          subtitleText: nar || sc.title || '',
          imagePrompt: '',
          imageDataUrl: sc.imageDataUrl,
          durationSec: estDuration,
          motion: motionsCycle[idx % motionsCycle.length],
        };
      });
      return emptyPlaceholder ? batchScenes : [...prev, ...batchScenes];
    });
    onNotify(`🎞️ ${incomingScenesBatch.scenes.length.toLocaleString('fa-IR')} کارت به صورت پشت‌سرهم به تایم‌لاین ویدیوساز خبر منتقل شد.`);
  }, [incomingScenesBatch, onNotify]);

  // Accept explicit voice track sent from Persian TTS or Podcast
  useEffect(() => {
    if (!incomingVoiceTrack || incomingVoiceTrack.id === lastIncomingVoiceIdRef.current) return;
    lastIncomingVoiceIdRef.current = incomingVoiceTrack.id;
    voiceClearedByUserRef.current = false;
    baseVoiceTrackRef.current = incomingVoiceTrack;
    voiceAppliedSpeedRef.current = 1.0;
    setVoiceSpeed(1.0);
    setVoiceTrack(incomingVoiceTrack);
    if (incomingVoiceTrack.isMixed) {
      setUseMusic(false);
    }
  }, [incomingVoiceTrack]);

  // Accept explicit music track sent from MusicBedMixerCard
  useEffect(() => {
    if (!incomingMusicTrack || incomingMusicTrack.id === lastIncomingMusicIdRef.current) return;
    lastIncomingMusicIdRef.current = incomingMusicTrack.id;
    musicClearedByUserRef.current = false;
    setMusicTrack(incomingMusicTrack);
    setUseMusic(true);
  }, [incomingMusicTrack]);

  // Auto-sync latest generated voiceover from TTS / Podcast studio when not manually removed
  useEffect(() => {
    if (!availableVoiceTrack || availableVoiceTrack.id === lastAutoVoiceIdRef.current) return;
    lastAutoVoiceIdRef.current = availableVoiceTrack.id;
    voiceClearedByUserRef.current = false;
    baseVoiceTrackRef.current = availableVoiceTrack;
    voiceAppliedSpeedRef.current = 1.0;
    setVoiceSpeed(1.0);
    setVoiceTrack(availableVoiceTrack);
  }, [availableVoiceTrack]);

  // Auto-sync latest generated music bed when not manually removed
  useEffect(() => {
    if (!availableMusicTrack || availableMusicTrack.id === lastAutoMusicIdRef.current) return;
    lastAutoMusicIdRef.current = availableMusicTrack.id;
    musicClearedByUserRef.current = false;
    setMusicTrack(availableMusicTrack);
    setUseMusic(true);
  }, [availableMusicTrack]);

  const currentAspectMeta = useMemo(
    () => ASPECT_PRESETS.find((p) => p.value === aspect) || ASPECT_PRESETS[0],
    [aspect]
  );

  const totalScenesDuration = useMemo(
    () => scenes.reduce((acc, s) => acc + Math.max(1, Number(s.durationSec) || 4), 0),
    [scenes]
  );

  // Live re-render existing verbatim centered news cards immediately when cardTextScalePct, aspect, or news image changes
  const hasVerbatimScenes = useMemo(() => scenes.some((s) => Boolean(s.verbatimBody)), [scenes]);
  useEffect(() => {
    if (!hasVerbatimScenes) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const bgImg = newsImagePreviewUrl ? await loadHtmlImageElement(newsImagePreviewUrl) : null;
      if (cancelled) return;
      const { width, height } = currentAspectMeta;
      isAutoScaleRefreshRef.current = true;
      setScenes((prev) =>
        prev.map((sc, idx) => {
          if (!sc.verbatimBody) return sc;
          const nextImg = createCenteredNewsSceneGraphic(
            sc.verbatimBody,
            width,
            height,
            idx,
            sc.verbatimBadge || sc.title || deriveCleanTopicLabel(sc.verbatimBody, idx),
            bgImg,
            cardTextScalePct
          );
          return { ...sc, imageDataUrl: nextImg };
        })
      );
    }, 65);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cardTextScalePct, aspect, newsImagePreviewUrl, hasVerbatimScenes, currentAspectMeta]);

  // Generate transparent PNG watermark overlay for both Live Preview and FFmpeg MP4 render
  useEffect(() => {
    if (!watermarkEnabled || (!watermarkText.trim() && !watermarkLogoDataUrl)) {
      setWatermarkPreviewUrl('');
      return;
    }
    let cancelled = false;
    (async () => {
      const logoImg = watermarkLogoDataUrl ? await loadHtmlImageElement(watermarkLogoDataUrl) : null;
      if (cancelled) return;
      const { width, height } = currentAspectMeta;
      const b64 = renderWatermarkPngBase64(
        width,
        height,
        watermarkText,
        watermarkCorner,
        logoImg,
        progressBarEnabled
      );
      setWatermarkPreviewUrl(b64 ? `data:image/png;base64,${b64}` : '');
    })();
    return () => {
      cancelled = true;
    };
  }, [watermarkEnabled, watermarkText, watermarkCorner, watermarkLogoDataUrl, currentAspectMeta, progressBarEnabled]);

  const handleDesignStoryboardFromNews = async () => {
    if (!newsInput.trim()) {
      onNotify('لطفاً ابتدا متن خبر یا سوژه را در «ورودی خبر» وارد کنید.');
      return;
    }

    setIsDesigningScenes(true);
    try {
      const prompt = `You are a viral social video director & Persian news editor (Tone: ${activePersona.name} - ${activePersona.tone}).
Break down the following Persian news into 3 to 5 tightly-paced visual video scenes for a ${aspect} reel/video.

Return STRICT JSON ONLY in this exact format:
{
  "scenes": [
    {
      "title": "Short Persian scene title (2-5 words)",
      "narration": "Natural spoken Iranian Persian voiceover sentence for this scene (1-2 crisp sentences)",
      "subtitleText": "Concise Persian on-screen subtitle matching the narration",
      "imagePrompt": "Vivid detailed English editorial photojournalism or cinematic visual prompt describing this exact scene without any text on image",
      "durationSec": 5,
      "motion": "zoom_in"
    }
  ]
}

Rules:
- Strictly use facts present in the news below; never invent unstated names or numbers.
- Vary "motion" across scenes using ONLY: "zoom_in", "zoom_out", "pan_left", "pan_right".
- Keep each scene durationSec between 3.5 and 8 seconds.

News text:
${newsInput.trim()}`;

      const parts: GeneratePart[] = [{ text: prompt }];
      if (newsImageBase64) {
        parts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
      }
      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeModel,
        parts,
        responseMimeType: 'application/json',
      });

      if (res.usage) onRecordUsage(1, res.usage, 'gemini');
      const parsed = safeParseAiJsonObject<{
        scenes?: Array<{
          title?: string;
          narration?: string;
          subtitleText?: string;
          imagePrompt?: string;
          durationSec?: number;
          motion?: string;
        }>;
      }>(res.text);

      const rawScenes = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
      if (!rawScenes.length) {
        throw new Error('مدل نتوانست صحنه‌های ویدیو را ساختاردهی کند.');
      }

      const validMotions = new Set<VideoMakerMotion>(['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'static']);
      const motionsCycle: VideoMakerMotion[] = ['zoom_in', 'pan_left', 'zoom_out', 'pan_right'];

      const slideImgs = Object.keys(attachedSlideImages)
        .sort((a, b) => Number(a) - Number(b))
        .map((k) => attachedSlideImages[Number(k)])
        .filter(Boolean);

      const nextScenes: VideoMakerScene[] = rawScenes.slice(0, 7).map((sc, idx) => {
        const m = validMotions.has(sc.motion as VideoMakerMotion)
          ? (sc.motion as VideoMakerMotion)
          : motionsCycle[idx % motionsCycle.length];
        let initialImg = '';
        if (slideImgs[idx]) initialImg = slideImgs[idx];
        else if (idx === 0 && newsImagePreviewUrl) initialImg = newsImagePreviewUrl;

        const nar = String(sc.narration || '').trim();
        return {
          id: `scene_ai_${Date.now()}_${idx}`,
          title: String(sc.title || `صحنه ${idx + 1}`).trim(),
          narration: nar,
          subtitleText: String(sc.subtitleText || nar).trim(),
          imagePrompt: String(sc.imagePrompt || '').trim(),
          imageDataUrl: initialImg,
          durationSec: Math.max(2, Math.min(20, Number(sc.durationSec) || 5)),
          motion: m,
        };
      });

      setScenes(nextScenes);
      onNotify(`✨ ${nextScenes.length} صحنه ویدیو با سناریو، زیرنویس و پرامپت تصویر طراحی شد!`);
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در طراحی خودکار صحنه‌های ویدیو.'}`);
    } finally {
      setIsDesigningScenes(false);
    }
  };

  const handleTransferVerbatimNewsToScenes = async () => {
    const clean = newsInput.trim();
    if (!clean) {
      onNotify('لطفاً ابتدا متن خبر را در «ورودی خبر» وارد کنید.');
      return;
    }
    setIsDesigningScenes(true);
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      const chunks = splitNewsVerbatimIntoCards(clean, aspect === '9:16' ? 200 : 260);
      const bgImg = newsImagePreviewUrl ? await loadHtmlImageElement(newsImagePreviewUrl) : null;
      const { width, height } = currentAspectMeta;
      const motionsCycle: VideoMakerMotion[] = ['zoom_in', 'static', 'pan_left', 'zoom_out'];

      const builtScenes: VideoMakerScene[] = chunks.map((chunkText, idx) => {
        const words = chunkText.split(/\s+/).filter(Boolean).length;
        const estDur = Math.max(3.5, Math.min(28, Number((words / 2.25 + 0.6).toFixed(1))));
        const topicLabel = deriveCleanTopicLabel(chunkText, idx);
        const imgUrl = createCenteredNewsSceneGraphic(
          chunkText,
          width,
          height,
          idx,
          topicLabel,
          bgImg,
          cardTextScalePct
        );
        return {
          id: `scene_verbatim_${Date.now()}_${idx}`,
          title: topicLabel,
          narration: chunkText,
          subtitleText: chunkText,
          imagePrompt: '',
          imageDataUrl: imgUrl,
          durationSec: estDur,
          motion: motionsCycle[idx % motionsCycle.length],
          verbatimBody: chunkText,
          verbatimBadge: topicLabel,
          verbatimTotal: chunks.length,
        };
      });

      setScenes(builtScenes);
      onNotify(
        `📋 متن کامل خبر بدون تغییر به ${builtScenes.length.toLocaleString('fa-IR')} کارت وسط‌چین تبدیل شد (تغییر سایز متن به‌صورت لحظه‌ای روی همه کارت‌ها اعمال می‌شود).`
      );
    } finally {
      setIsDesigningScenes(false);
    }
  };

  const handleImportAttachedSlides = () => {
    const keys = Object.keys(attachedSlideImages)
      .map(Number)
      .filter((n) => Boolean(attachedSlideImages[n]))
      .sort((a, b) => a - b);
    if (!keys.length) {
      onNotify('ابتدا در بخش «نوت‌بوک و پاورپوینت» اسلاید تصویری بسازید یا تصویری ضمیمه کنید.');
      return;
    }

    const imported: VideoMakerScene[] = keys.map((slideNum, idx) => ({
      id: `scene_slide_${Date.now()}_${slideNum}`,
      title: `اسلاید ${slideNum}`,
      narration: scenes[idx]?.narration || '',
      subtitleText: scenes[idx]?.subtitleText || `اسلاید ${slideNum}`,
      imagePrompt: '',
      imageDataUrl: attachedSlideImages[slideNum],
      durationSec: 5,
      motion: (['zoom_in', 'pan_left', 'zoom_out', 'pan_right'][idx % 4] as VideoMakerMotion),
    }));
    setScenes(imported);
    onNotify(`✅ ${imported.length} اسلاید از نوت‌بوک وارد تایم‌لاین ویدیوساز شد.`);
  };

  const handleImportNewsImage = () => {
    if (!newsImagePreviewUrl) {
      onNotify('تصویری در «ورودی خبر» ضمیمه نشده است.');
      return;
    }
    setScenes((prev) => {
      const idx = prev.findIndex((s) => !s.imageDataUrl);
      if (idx >= 0) {
        return prev.map((s, i) => (i === idx ? { ...s, imageDataUrl: newsImagePreviewUrl } : s));
      }
      return [
        ...prev,
        {
          id: `scene_newsimg_${Date.now()}`,
          title: 'تصویر منبع خبر',
          narration: '',
          subtitleText: '',
          imagePrompt: '',
          imageDataUrl: newsImagePreviewUrl,
          durationSec: 5,
          motion: 'zoom_in',
        },
      ];
    });
    onNotify('🖼️ تصویر خبر به صحنه اضافه شد.');
  };

  const handleAddScene = () => {
    setScenes((prev) => [
      ...prev,
      {
        id: `scene_${Date.now()}_${prev.length}`,
        title: `صحنه ${prev.length + 1}`,
        narration: '',
        subtitleText: '',
        imagePrompt: '',
        imageDataUrl: '',
        durationSec: 5,
        motion: 'zoom_in',
      },
    ]);
  };

  const updateScene = (id: string, patch: Partial<VideoMakerScene>) => {
    setScenes((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeScene = (id: string) => {
    setScenes((prev) => (prev.length <= 1 ? prev : prev.filter((s) => s.id !== id)));
  };

  const handleGenerateImageForScene = async (scene: VideoMakerScene) => {
    const promptText =
      scene.imagePrompt.trim() ||
      `Editorial news photojournalism visual representing: ${scene.title} ${scene.narration}. Cinematic lighting, ultra sharp, clean background, no text, no watermark`;
    setGeneratingSceneImgId(scene.id);
    try {
      const res = await callAiGenerateImage({
        prompt: promptText,
        aspectRatio: aspect,
        quality: 'standard',
        useWebSearch: true,
      });
      if (res.usage) onRecordUsage(1, res.usage, 'gemini');
      updateScene(scene.id, { imageDataUrl: res.imageDataUrl });
      onNotify(`🎨 تصویر صحنه «${scene.title}» ساخته شد.`);
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در تولید تصویر صحنه'}`);
    } finally {
      setGeneratingSceneImgId(null);
    }
  };

  const handleBatchGenerateMissingImages = async () => {
    const missing = scenes.filter((s) => !s.imageDataUrl);
    if (!missing.length) {
      onNotify('همه صحنه‌ها همین الان تصویر دارند.');
      return;
    }
    setIsBatchGeneratingImages(true);
    let okCount = 0;
    try {
      for (const sc of missing) {
        setGeneratingSceneImgId(sc.id);
        const promptText =
          sc.imagePrompt.trim() ||
          `Editorial news photojournalism visual for: ${sc.title} ${sc.narration}. Ultra realistic, dramatic lighting, no text, no letters`;
        try {
          const res = await callAiGenerateImage({
            prompt: promptText,
            aspectRatio: aspect,
            quality: 'standard',
            useWebSearch: true,
          });
          if (res.usage) onRecordUsage(1, res.usage, 'gemini');
          setScenes((prev) => prev.map((item) => (item.id === sc.id ? { ...item, imageDataUrl: res.imageDataUrl } : item)));
          okCount++;
        } catch {
          // Continue generating remaining scenes even if one fails
        }
      }
      onNotify(`🎨 تصویر هوشمند برای ${okCount} از ${missing.length} صحنه ساخته شد.`);
    } finally {
      setGeneratingSceneImgId(null);
      setIsBatchGeneratingImages(false);
    }
  };

  const handleSceneImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = uploadTargetSceneIdRef.current;
    if (!file || !targetId) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl) updateScene(targetId, { imageDataUrl: dataUrl });
    };
    reader.readAsDataURL(file);
  };

  const applyVoiceSpeedChange = async (
    targetSpeed: number,
    explicitBaseTrack?: SharedAudioTrack | null,
    explicitBaseDurs?: number[] | null
  ) => {
    const safeSpeed = Math.max(0.85, Math.min(1.25, Number(targetSpeed.toFixed(2))));
    setVoiceSpeed(safeSpeed);

    const baseTrack = explicitBaseTrack || baseVoiceTrackRef.current || voiceTrack;
    if (!baseTrack) return;
    if (!baseVoiceTrackRef.current) {
      baseVoiceTrackRef.current = baseTrack;
      voiceAppliedSpeedRef.current = 1.0;
    }

    const prevApplied = voiceAppliedSpeedRef.current || 1.0;
    const baseB64 = baseTrack.base64 || (baseTrack.dataUrl ? baseTrack.dataUrl.split(',')[1] || '' : '');
    if (!baseB64) return;

    const applyDursScale = (ratio: number) => {
      if (explicitBaseDurs && explicitBaseDurs.length) {
        setScenes((prev) =>
          prev.map((sc, i) => ({
            ...sc,
            durationSec: Number(Math.max(1.2, (explicitBaseDurs[i] ?? sc.durationSec) / safeSpeed).toFixed(2)),
          }))
        );
      } else if (Math.abs(ratio - 1) > 0.005) {
        setScenes((prev) =>
          prev.map((sc) => ({
            ...sc,
            durationSec: Number(Math.max(1.2, (Number(sc.durationSec) || 4) * ratio).toFixed(2)),
          }))
        );
      }
    };

    if (Math.abs(safeSpeed - 1.0) < 0.005) {
      const ratio = prevApplied / 1.0;
      voiceAppliedSpeedRef.current = 1.0;
      setVoiceTrack(baseTrack);
      applyDursScale(ratio);
      return;
    }

    setIsAdjustingVoiceSpeed(true);
    try {
      const resp = await adjustAudioSpeedViaServer({
        audioBase64: baseB64,
        mimeType: baseTrack.mimeType || 'audio/mpeg',
        speed: safeSpeed,
      });
      const ratio = prevApplied / safeSpeed;
      voiceAppliedSpeedRef.current = safeSpeed;
      setVoiceTrack({
        id: Date.now(),
        label: `${baseTrack.label.replace(/\s*\([0-9.]+×\)\s*$/, '')} (${safeSpeed.toFixed(2).replace(/0$/, '')}×)`,
        dataUrl: resp.audioDataUrl,
        base64: resp.audioBase64,
        mimeType: resp.mimeType || 'audio/mpeg',
        durationSec: resp.durationSec,
      });
      applyDursScale(ratio);
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در تغییر سرعت صدای گوینده'}`);
    } finally {
      setIsAdjustingVoiceSpeed(false);
    }
  };

  const syncScenesWithTrack = async (track: SharedAudioTrack | null, targetScenes?: VideoMakerScene[]) => {
    const activeTrack = track;
    if (!activeTrack) {
      onNotify('ابتدا صدای گوینده بسازید یا یک فایل صوتی بارگذاری کنید.');
      return;
    }
    const b64 = activeTrack.base64 || (activeTrack.dataUrl ? activeTrack.dataUrl.split(',')[1] || '' : '');
    if (!b64) return;
    try {
      const decoded = await decodeBase64AudioToBuffer(b64, activeTrack.mimeType);
      const list = targetScenes || scenes;
      const syncedDurs = computeSpeechSyncedSceneDurations(decoded, list);
      setScenes((prev) =>
        prev.map((sc, i) => ({
          ...sc,
          durationSec: syncedDurs[i] ?? sc.durationSec,
        }))
      );
      setVoiceTrack((prev) => (prev ? { ...prev, durationSec: decoded.duration } : activeTrack));
      onNotify(`⏱️ زمان نمایش تمام ${list.length.toLocaleString('fa-IR')} اسلاید با مکث‌ها و طول صدا (${decoded.duration.toFixed(1)} ثانیه) همگام‌سازی شد.`);
    } catch {
      onNotify('نشد موج صدا برای همگام‌سازی خودکار رمزگشایی شود.');
    }
  };

  const handleGenerateVoiceFromScenes = async () => {
    const spokenEntries = scenes
      .map((s, idx) => ({
        idx,
        text: cleanTextForTtsReading(s.narration.trim() || s.subtitleText.trim()),
        fallbackDur: Math.max(1.5, Number(s.durationSec) || 4),
      }));

    const nonEmptyCount = spokenEntries.filter((e) => Boolean(e.text)).length;
    const cleanedNews = cleanTextForTtsReading(newsInput);
    if (nonEmptyCount === 0 && !cleanedNews) {
      onNotify('ابتدا متن روایت صحنه‌ها یا خبر را وارد کنید تا صدای گوینده ساخته شود.');
      return;
    }

    setIsGeneratingVoice(true);
    setVoiceGenProgressMsg('');
    try {
      // If no per-scene narration exists yet, synthesize from newsInput and sync to speech envelope
      if (nonEmptyCount === 0) {
        setVoiceGenProgressMsg('در حال ساخت صدای گوینده از متن خبر...');
        const res = await callAiTts({
          text: cleanedNews.slice(0, 3500),
          voiceName: voiceId,
          style: voiceTone,
        });
        if (res.usage) onRecordUsage(1, res.usage, 'gemini');
        const decoded = await decodeBase64AudioToBuffer(res.audioBase64, res.mimeType);
        const mp3Blob = encodeMp3FromAudioBuffer(decoded, 128);
        const mp3Base64 = await blobToBase64(mp3Blob);
        const track: SharedAudioTrack = {
          id: Date.now(),
          label: `گوینده (${voiceId})`,
          dataUrl: `data:audio/mpeg;base64,${mp3Base64}`,
          base64: mp3Base64,
          mimeType: 'audio/mpeg',
          durationSec: decoded.duration,
        };
        const syncedDurs = computeSpeechSyncedSceneDurations(decoded, scenes);
        baseVoiceTrackRef.current = track;
        voiceAppliedSpeedRef.current = 1.0;
        if (Math.abs(voiceSpeed - 1.0) > 0.005) {
          await applyVoiceSpeedChange(voiceSpeed, track, syncedDurs);
        } else {
          setScenes((prev) => prev.map((sc, i) => ({ ...sc, durationSec: syncedDurs[i] ?? sc.durationSec })));
          setVoiceTrack(track);
        }
        onNotify(`🎙️ صدای گوینده فارسی (${decoded.duration.toFixed(1)} ثانیه) آماده و با اسلایدها همگام شد.`);
        return;
      }

      // Per-scene synthesis & sample-accurate stitching for 1..10 scenes
      if (scenes.length <= 10) {
        const targetSr = 24000;
        const stitchedInputs: Array<{ buffer: AudioBuffer | null; gapOrDurationSec: number }> = [];
        let spokenDone = 0;

        for (let i = 0; i < scenes.length; i++) {
          const entry = spokenEntries[i];
          if (!entry.text) {
            stitchedInputs.push({ buffer: null, gapOrDurationSec: entry.fallbackDur });
            continue;
          }
          spokenDone++;
          setVoiceGenProgressMsg(`در حال ساخت صدای کارت ${spokenDone} از ${nonEmptyCount}...`);
          const res = await callAiTts({
            text: entry.text.slice(0, 1500),
            voiceName: voiceId,
            style: voiceTone,
          });
          if (res.usage) onRecordUsage(1, res.usage, 'gemini');
          const rawDecoded = await decodeBase64AudioToBuffer(res.audioBase64, res.mimeType);
          const normBuf = await trimBufferSilenceAndResample(rawDecoded, targetSr);
          const pauseAfter = i === scenes.length - 1 ? 0.3 : 0.24;
          stitchedInputs.push({ buffer: normBuf, gapOrDurationSec: pauseAfter });
          if (spokenDone < nonEmptyCount) {
            await new Promise((r) => setTimeout(r, 120));
          }
        }

        setVoiceGenProgressMsg('در حال یکپارچه‌سازی صدا و قفل زمان اسلایدها...');
        const { stitched, perItemDurationSec } = stitchNormalizedBuffers(stitchedInputs, targetSr);
        const mp3Blob = encodeMp3FromAudioBuffer(stitched, 128);
        const mp3Base64 = await blobToBase64(mp3Blob);

        const baseDurs = perItemDurationSec.map((d) => Number(Math.max(1.2, d).toFixed(2)));
        const track: SharedAudioTrack = {
          id: Date.now(),
          label: `گوینده هماهنگ (${voiceId} · ${scenes.length} صحنه)`,
          dataUrl: `data:audio/mpeg;base64,${mp3Base64}`,
          base64: mp3Base64,
          mimeType: 'audio/mpeg',
          durationSec: stitched.duration,
        };
        baseVoiceTrackRef.current = track;
        voiceAppliedSpeedRef.current = 1.0;

        if (Math.abs(voiceSpeed - 1.0) > 0.005) {
          await applyVoiceSpeedChange(voiceSpeed, track, baseDurs);
        } else {
          setScenes((prev) =>
            prev.map((sc, idx) => ({
              ...sc,
              durationSec: baseDurs[idx] ?? sc.durationSec,
            }))
          );
          setVoiceTrack(track);
        }
        onNotify(
          `🎙️ صدای هر ${nonEmptyCount} کارت جداگانه ساخته و به هم متصل شد؛ زمان نمایش هر اسلاید دقیقاً با صدای همان کارت قفل شد!`
        );
        return;
      }

      // Fallback for >10 scenes: single combined call + acoustic pause sync
      const combinedScript = spokenEntries.map((e) => e.text).filter(Boolean).join(' . ');
      setVoiceGenProgressMsg('در حال ساخت صدای یکپارچه گوینده...');
      const res = await callAiTts({
        text: combinedScript.slice(0, 3500),
        voiceName: voiceId,
        style: voiceTone,
      });
      if (res.usage) onRecordUsage(1, res.usage, 'gemini');
      const decoded = await decodeBase64AudioToBuffer(res.audioBase64, res.mimeType);
      const mp3Blob = encodeMp3FromAudioBuffer(decoded, 128);
      const mp3Base64 = await blobToBase64(mp3Blob);
      const syncedDurs = computeSpeechSyncedSceneDurations(decoded, scenes);
      const track: SharedAudioTrack = {
        id: Date.now(),
        label: `گوینده (${voiceId})`,
        dataUrl: `data:audio/mpeg;base64,${mp3Base64}`,
        base64: mp3Base64,
        mimeType: 'audio/mpeg',
        durationSec: decoded.duration,
      };
      baseVoiceTrackRef.current = track;
      voiceAppliedSpeedRef.current = 1.0;
      if (Math.abs(voiceSpeed - 1.0) > 0.005) {
        await applyVoiceSpeedChange(voiceSpeed, track, syncedDurs);
      } else {
        setScenes((prev) => prev.map((sc, i) => ({ ...sc, durationSec: syncedDurs[i] ?? sc.durationSec })));
        setVoiceTrack(track);
      }
      onNotify(`🎙️ صدای گوینده فارسی (${decoded.duration.toFixed(1)} ثانیه) آماده و با اسلایدها همگام شد.`);
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در تولید صدای گوینده'}`);
    } finally {
      setIsGeneratingVoice(false);
      setVoiceGenProgressMsg('');
    }
  };

  const handleVoiceFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const b64 = await blobToBase64(file);
      const mime = file.type || 'audio/mpeg';
      let durSec: number | undefined;
      let decodedBuf: AudioBuffer | null = null;
      try {
        decodedBuf = await decodeBase64AudioToBuffer(b64, mime);
        durSec = decodedBuf.duration;
      } catch {
        durSec = undefined;
      }
      const nextTrack: SharedAudioTrack = {
        id: Date.now(),
        label: file.name,
        dataUrl: `data:${mime};base64,${b64}`,
        base64: b64,
        mimeType: mime,
        durationSec: durSec,
      };
      baseVoiceTrackRef.current = nextTrack;
      voiceAppliedSpeedRef.current = 1.0;
      setVoiceSpeed(1.0);
      setVoiceTrack(nextTrack);
      if (decodedBuf && scenes.length > 0) {
        const synced = computeSpeechSyncedSceneDurations(decodedBuf, scenes);
        setScenes((prev) => prev.map((sc, i) => ({ ...sc, durationSec: synced[i] ?? sc.durationSec })));
        onNotify(`🎙️ فایل صدا «${file.name}» بارگذاری و زمان اسلایدها با آن همگام شد.`);
      } else {
        onNotify(`🎙️ فایل صدا «${file.name}» بارگذاری شد.`);
      }
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در خواندن فایل صوتی'}`);
    }
  };

  const handleWatermarkLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const b64 = await blobToBase64(file);
      const mime = file.type || 'image/png';
      setWatermarkLogoDataUrl(`data:${mime};base64,${b64}`);
      setWatermarkEnabled(true);
      onNotify('🏷️ لوگو برای نمایش ثابت روی تمام اسلایدها بارگذاری شد.');
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در بارگذاری تصویر لوگو'}`);
    }
  };

  const handleGenerateMusicBed = async () => {
    setIsGeneratingMusic(true);
    try {
      const res = await callAiGenerateMusic({
        mood: musicMood,
        durationMode: 'clip',
      });
      setMusicTrack({
        id: Date.now(),
        label: `موسیقی ${musicMood}`,
        dataUrl: res.audioDataUrl,
        base64: res.audioBase64,
        mimeType: res.mimeType || 'audio/mpeg',
      });
      setUseMusic(true);
      onNotify('🎵 موسیقی پس‌زمینه آماده شد و زیر صدا میکس می‌شود.');
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در ساخت موسیقی متن'}`);
    } finally {
      setIsGeneratingMusic(false);
    }
  };

  const handleMusicFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const b64 = await blobToBase64(file);
      const mime = file.type || 'audio/mpeg';
      setMusicTrack({
        id: Date.now(),
        label: file.name,
        dataUrl: `data:${mime};base64,${b64}`,
        base64: b64,
        mimeType: mime,
      });
      setUseMusic(true);
      onNotify(`🎵 فایل موسیقی «${file.name}» بارگذاری شد.`);
    } catch (err: any) {
      onNotify(`❌ ${err?.message || 'خطا در خواندن فایل موسیقی'}`);
    }
  };

  const handleRenderFinalVideo = async () => {
    if (!scenes.length) {
      onNotify('حداقل یک صحنه برای ساخت ویدیو لازم است.');
      return;
    }

    setIsRendering(true);
    setRenderProgress(2);
    setRenderStatusMsg('در حال آماده‌سازی ابعاد و صحنه‌های ویدیو...');

    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      const { width, height } = currentAspectMeta;
      const baseSlug = (scenes[0]?.title || 'news_reel').slice(0, 32);

      // 1. Start job
      const started = await startVideoMakerJob({
        width,
        height,
        fps: 30,
        baseName: baseSlug,
      });
      const jobId = started.jobId;

      // 2. Upload each scene (generate editorial fallback graphic if user skipped AI image)
      setRenderProgress(10);
      setRenderStatusMsg(`در حال ارسال ${scenes.length} صحنه به موتور رندر...`);
      for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i];
        let imgUrl = sc.imageDataUrl;
        if (!imgUrl) {
          imgUrl = createFallbackSceneGraphic(
            sc.title || `صحنه ${i + 1}`,
            sc.subtitleText || sc.narration,
            width,
            height,
            i
          );
        }
        await uploadVideoMakerScene(jobId, {
          index: i,
          imageDataUrl: imgUrl,
          durationSec: Math.max(1.5, Number(sc.durationSec) || 4),
          motion: sc.motion || 'zoom_in',
        });
        setRenderProgress(10 + Math.round(((i + 1) / scenes.length) * 18));
      }

      // 3. Upload audio (voice + optional auto-ducked music)
      const resolvedVoice = voiceTrack || (!voiceClearedByUserRef.current ? availableVoiceTrack : null);
      const resolvedMusic = musicTrack || (!musicClearedByUserRef.current ? availableMusicTrack : null);
      const voiceB64 =
        resolvedVoice?.base64 || (resolvedVoice?.dataUrl ? resolvedVoice.dataUrl.split(',')[1] || '' : '');
      const shouldAttachMusic = Boolean(
        resolvedMusic && (useMusic || (!voiceB64 && !resolvedMusic.isMixed) || resolvedMusic.id === availableMusicTrack?.id && !musicClearedByUserRef.current && useMusic)
      );
      const musicB64 = shouldAttachMusic
        ? resolvedMusic?.base64 || (resolvedMusic?.dataUrl ? resolvedMusic.dataUrl.split(',')[1] || '' : '')
        : '';

      let uploadedVoiceOk = false;
      let uploadedMusicOk = false;
      if (voiceB64 || musicB64) {
        setRenderStatusMsg('در حال ارسال صدای گوینده و موسیقی متن به موتور میکس...');
        const audioUploadRes = await uploadVideoMakerAudio(jobId, {
          voiceBase64: voiceB64 || undefined,
          voiceMime: resolvedVoice?.mimeType || 'audio/mpeg',
          musicBase64: musicB64 || undefined,
          musicMime: resolvedMusic?.mimeType || 'audio/mpeg',
          musicVolumePct,
          duckStrength,
        });
        uploadedVoiceOk = Boolean(audioUploadRes?.hasVoice ?? Boolean(voiceB64));
        uploadedMusicOk = Boolean(audioUploadRes?.hasMusic ?? Boolean(musicB64));
      }
      setRenderedAudioInfo({ hasVoice: uploadedVoiceOk, hasMusic: uploadedMusicOk });
      setRenderProgress(34);

      // 4. Render & upload synced transparent RTL Persian subtitle PNG frames
      let resolvedVoiceDurSec = resolvedVoice?.durationSec || 0;
      if (!resolvedVoiceDurSec && voiceB64) {
        try {
          const decodedV = await decodeBase64AudioToBuffer(voiceB64, resolvedVoice?.mimeType);
          resolvedVoiceDurSec = decodedV.duration;
        } catch {
          resolvedVoiceDurSec = 0;
        }
      }

      if (burnSubtitles) {
        setRenderStatusMsg('در حال طراحی لایه گرافیکی زیرنویس فارسی...');
        const sceneDurs = scenes.map((s) => Math.max(1.2, Number(s.durationSec) || 4));
        const rawTotal = sceneDurs.reduce((a, b) => a + b, 0);
        let syncedDurs = [...sceneDurs];

        if (resolvedVoiceDurSec > 0.5) {
          const voiceEndTarget = resolvedVoiceDurSec + 0.3;
          if (rawTotal >= resolvedVoiceDurSec - 0.15 && rawTotal <= resolvedVoiceDurSec + 1.2) {
            if (voiceEndTarget > rawTotal && syncedDurs.length > 0) {
              syncedDurs[syncedDurs.length - 1] += voiceEndTarget - rawTotal;
            }
          } else {
            const effectiveTotal = Math.max(rawTotal, voiceEndTarget);
            const scale = effectiveTotal / Math.max(0.5, rawTotal);
            syncedDurs = sceneDurs.map((d) => Math.max(1.0, d * scale));
          }
        }

        const frames: Array<{ key: string; base64Png: string }> = [];
        const timeline: Array<{ key: string; durationSec: number }> = [];
        const blankPng = renderSubtitlePngBase64('', width, height, subtitlePosition, subtitleStyle, subtitleFontSize);
        let subIdx = 0;
        let hasAnyText = false;

        scenes.forEach((sc, idx) => {
          const scDur = syncedDurs[idx];
          const rawSub = (sc.subtitleText || sc.narration || '').trim();
          if (!rawSub) {
            if (!frames.some((f) => f.key === 'blank')) {
              frames.push({ key: 'blank', base64Png: blankPng });
            }
            timeline.push({ key: 'blank', durationSec: scDur });
            return;
          }

          hasAnyText = true;
          const clauses = splitSubtitleCuesPreservingSentences(rawSub, aspect === '9:16' ? 105 : 150);
          const parts = clauses.length > 0 ? clauses : [rawSub];
          const totalChars = parts.reduce((acc, p) => acc + Math.max(1, p.length), 0);

          parts.forEach((pText) => {
            const share = Math.max(1, pText.length) / totalChars;
            const partDur = Math.max(0.4, scDur * share);
            const key = `sub_${subIdx++}`;
            const b64 = renderSubtitlePngBase64(
              pText,
              width,
              height,
              subtitlePosition,
              subtitleStyle,
              subtitleFontSize
            );
            frames.push({ key, base64Png: b64 });
            timeline.push({ key, durationSec: partDur });
          });
        });

        if (hasAnyText && frames.length > 0) {
          await uploadVideoMakerSubtitles(jobId, { frames, timeline });
        }
      }
      setRenderProgress(42);

      // 5. Render optional corner watermark PNG & start FFmpeg job with crossfade + progress bar
      let watermarkPngBase64 = '';
      if (watermarkEnabled && (watermarkText.trim() || watermarkLogoDataUrl)) {
        const logoImg = watermarkLogoDataUrl ? await loadHtmlImageElement(watermarkLogoDataUrl) : null;
        watermarkPngBase64 = renderWatermarkPngBase64(
          width,
          height,
          watermarkText,
          watermarkCorner,
          logoImg,
          progressBarEnabled
        );
      }

      setRenderStatusMsg('موتور FFmpeg در حال ترکیب صحنه‌ها، افکت گذار نرم، حرکت دوربین و زیرنویس...');
      await renderVideoMakerJob(jobId, {
        crossfadeSec: crossfadeEnabled && scenes.length > 1 ? 0.3 : 0,
        progressBarEnabled,
        progressBarColor,
        progressBarHeightPx: 7,
        watermarkPngBase64: watermarkPngBase64 || undefined,
      });

      let finalFileName = `${baseSlug}.mp4`;
      let finalFileSize = 0;
      let serverHasVoice = uploadedVoiceOk;
      let serverHasMusic = uploadedMusicOk;

      for (let poll = 0; poll < 180; poll++) {
        await new Promise((r) => setTimeout(r, 1100));
        const st = await pollVideoMakerStatus(jobId);
        if (st.status === 'error') {
          throw new Error(st.error || 'خطا در رندر ویدیوی نهایی روی سرور.');
        }
        const pct = 42 + Math.round((st.progress / 100) * 48);
        setRenderProgress(Math.min(92, pct));
        if (st.status === 'done') {
          finalFileName = st.fileName || finalFileName;
          finalFileSize = st.fileSize || 0;
          if (typeof st.hasVoice === 'boolean') serverHasVoice = st.hasVoice;
          if (typeof st.hasMusic === 'boolean') serverHasMusic = st.hasMusic;
          break;
        }
      }

      if (!finalFileSize) {
        throw new Error('زمان رندر ویدیو بیش از حد طولانی شد؛ لطفاً دوباره تلاش کنید.');
      }

      // 6. Download MP4 in safe chunks
      setRenderStatusMsg('در حال دریافت فایل ویدیوی MP4 نهایی...');
      const mp4Blob = await downloadVideoMakerMp4Blob(jobId, finalFileSize, (dlPct) => {
        setRenderProgress(92 + Math.round((dlPct / 100) * 8));
      });

      if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
      const objUrl = URL.createObjectURL(mp4Blob);
      setVideoObjectUrl(objUrl);
      setIsPreviewPlaying(false);
      stopPreviewAudio();
      setShowLivePreview(true);
      setPlayerViewMode('rendered');
      setRenderedAudioInfo({ hasVoice: serverHasVoice, hasMusic: serverHasMusic });
      setVideoFileName(finalFileName.endsWith('.mp4') ? finalFileName : `${finalFileName}.mp4`);
      setRenderProgress(100);
      setRenderStatusMsg('✅ ویدیوی MP4 آماده پخش و دانلود است!');
      onNotify('🎬 ویدیوی خبری MP4 با موفقیت ساخته شد!');
    } catch (err: any) {
      setRenderStatusMsg(`❌ ${err?.message || 'خطا در ساخت ویدیو'}`);
      onNotify(`❌ ${err?.message || 'خطا در ساخت ویدیو'}`);
    } finally {
      setIsRendering(false);
    }
  };

  // --- Synchronized In-Browser Live Preview Timeline Logic ---
  const previewTimeline = useMemo(() => {
    const segments: Array<{ scene: VideoMakerScene; index: number; startSec: number; endSec: number; durationSec: number }> = [];
    let cursor = 0;
    scenes.forEach((sc, idx) => {
      const dur = Math.max(1.2, Number(sc.durationSec) || 4);
      segments.push({ scene: sc, index: idx, startSec: cursor, endSec: cursor + dur, durationSec: dur });
      cursor += dur;
    });
    const totalDur = Math.max(1.2, voiceTrack?.durationSec ? Math.max(cursor, voiceTrack.durationSec + 0.25) : cursor);
    if (segments.length > 0) {
      segments[segments.length - 1].endSec = totalDur;
      segments[segments.length - 1].durationSec = totalDur - segments[segments.length - 1].startSec;
    }

    const subtitleCues: Array<{ startSec: number; endSec: number; text: string }> = [];
    if (burnSubtitles) {
      segments.forEach((seg) => {
        const rawSub = (seg.scene.subtitleText || seg.scene.narration || '').trim();
        if (!rawSub) return;
        const clauses = splitSubtitleCuesPreservingSentences(rawSub, aspect === '9:16' ? 105 : 150);
        const parts = clauses.length > 0 ? clauses : [rawSub];
        const totalChars = parts.reduce((acc, p) => acc + Math.max(1, p.length), 0);
        let cCursor = seg.startSec;
        parts.forEach((pText) => {
          const share = Math.max(1, pText.length) / totalChars;
          const partDur = Math.max(0.4, seg.durationSec * share);
          subtitleCues.push({ startSec: cCursor, endSec: cCursor + partDur, text: pText });
          cCursor += partDur;
        });
      });
    }

    return { segments, subtitleCues, totalDur };
  }, [scenes, voiceTrack?.durationSec, burnSubtitles, aspect]);

  const stopPreviewAudio = () => {
    if (previewVoiceAudioRef.current) previewVoiceAudioRef.current.pause();
    if (previewMusicAudioRef.current) previewMusicAudioRef.current.pause();
  };

  const seekPreviewTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(previewTimeline.totalDur, sec));
    previewPlayTimeRef.current = clamped;
    setPreviewTimeSec(clamped);
    if (previewVoiceAudioRef.current) {
      previewVoiceAudioRef.current.currentTime = Math.min(clamped, previewVoiceAudioRef.current.duration || clamped);
    }
    if (previewMusicAudioRef.current && previewMusicAudioRef.current.duration) {
      previewMusicAudioRef.current.currentTime = clamped % previewMusicAudioRef.current.duration;
    }
  };

  const toggleLivePreviewPlay = async () => {
    if (isPreviewPlaying) {
      setIsPreviewPlaying(false);
      stopPreviewAudio();
      return;
    }
    let startAt = previewPlayTimeRef.current;
    if (startAt >= previewTimeline.totalDur - 0.08) {
      startAt = 0;
      seekPreviewTo(0);
    }
    setIsPreviewPlaying(true);

    if (voiceTrack && previewVoiceAudioRef.current) {
      try {
        previewVoiceAudioRef.current.currentTime = startAt;
        previewVoiceAudioRef.current.volume = 1;
        await previewVoiceAudioRef.current.play();
      } catch {
        // Ignore browser autoplay block if any
      }
    }
    if (useMusic && musicTrack && previewMusicAudioRef.current) {
      try {
        const mDur = previewMusicAudioRef.current.duration || 60;
        previewMusicAudioRef.current.currentTime = startAt % mDur;
        const baseVol = Math.max(0.08, Math.min(1.0, (musicVolumePct / 100) * 0.95));
        previewMusicAudioRef.current.volume = voiceTrack ? Math.min(1.0, baseVol * 0.85) : Math.min(1.0, baseVol);
        await previewMusicAudioRef.current.play();
      } catch {
        // Ignore
      }
    }
  };

  useEffect(() => {
    if (!previewMusicAudioRef.current) return;
    const baseVol = Math.max(0.08, Math.min(1.0, (musicVolumePct / 100) * 0.95));
    previewMusicAudioRef.current.volume = voiceTrack ? Math.min(1.0, baseVol * 0.85) : Math.min(1.0, baseVol);
  }, [musicVolumePct, voiceTrack, useMusic, isPreviewPlaying]);

  useEffect(() => {
    if (!isPreviewPlaying) {
      if (previewRafRef.current) cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
      return;
    }
    previewLastTickRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.15, Math.max(0, (now - previewLastTickRef.current) / 1000));
      previewLastTickRef.current = now;

      let nextTime = previewPlayTimeRef.current + dt;
      if (previewVoiceAudioRef.current && !previewVoiceAudioRef.current.paused && !previewVoiceAudioRef.current.ended) {
        nextTime = previewVoiceAudioRef.current.currentTime;
      }

      if (nextTime >= previewTimeline.totalDur) {
        previewPlayTimeRef.current = previewTimeline.totalDur;
        setPreviewTimeSec(previewTimeline.totalDur);
        setIsPreviewPlaying(false);
        stopPreviewAudio();
        return;
      }
      previewPlayTimeRef.current = nextTime;
      setPreviewTimeSec(nextTime);
      previewRafRef.current = requestAnimationFrame(tick);
    };
    previewRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (previewRafRef.current) cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    };
  }, [isPreviewPlaying, previewTimeline.totalDur]);

  useEffect(() => {
    if ((!showLivePreview || playerViewMode !== 'live') && isPreviewPlaying) {
      setIsPreviewPlaying(false);
      stopPreviewAudio();
    }
  }, [showLivePreview, playerViewMode, isPreviewPlaying]);

  const computeMotionTransform = (motion: VideoMakerMotion, progress01: number): string => {
    const p = Math.max(0, Math.min(1, progress01));
    if (motion === 'zoom_out') return `scale(${(1.06 - 0.06 * p).toFixed(4)})`;
    if (motion === 'pan_left') return `scale(1.04) translateX(${(1.5 - 3.0 * p).toFixed(2)}%)`;
    if (motion === 'pan_right') return `scale(1.04) translateX(${(-1.5 + 3.0 * p).toFixed(2)}%)`;
    if (motion === 'static') return 'scale(1)';
    return `scale(${(1.0 + 0.06 * p).toFixed(4)})`;
  };

  const previewTargetH = aspect === '9:16' || aspect === '4:5' ? 320 : 270;
  const previewTargetW = Math.round(previewTargetH * (currentAspectMeta.width / currentAspectMeta.height));

  const activePreviewState = useMemo(() => {
    const t = previewTimeSec;
    const segs = previewTimeline.segments;
    if (!segs.length) return { primary: null, secondary: null, primaryOpacity: 1, secondaryOpacity: 0, activeSubtitle: '' };

    let primaryIdx = segs.findIndex((s) => t >= s.startSec && t < s.endSec);
    if (primaryIdx < 0) primaryIdx = segs.length - 1;
    const primarySeg = segs[primaryIdx];

    let secondarySeg: typeof primarySeg | null = null;
    let primaryOpacity = 1;
    let secondaryOpacity = 0;

    if (crossfadeEnabled && segs.length > 1) {
      const fade = 0.3;
      const half = fade * 0.5;
      if (primaryIdx < segs.length - 1 && t >= primarySeg.endSec - half) {
        secondarySeg = segs[primaryIdx + 1];
        const ratio = Math.max(0, Math.min(1, (t - (primarySeg.endSec - half)) / fade));
        primaryOpacity = 1 - ratio;
        secondaryOpacity = ratio;
      } else if (primaryIdx > 0 && t < primarySeg.startSec + half) {
        secondarySeg = segs[primaryIdx - 1];
        const ratio = Math.max(0, Math.min(1, (t - (primarySeg.startSec - half)) / fade));
        secondaryOpacity = 1 - ratio;
        primaryOpacity = ratio;
      }
    }

    const activeCue = previewTimeline.subtitleCues.find((c) => t >= c.startSec && t <= c.endSec);
    return {
      primary: primarySeg,
      secondary: secondarySeg,
      primaryOpacity,
      secondaryOpacity,
      activeSubtitle: activeCue?.text || '',
    };
  }, [previewTimeSec, previewTimeline, crossfadeEnabled]);

  const handleDownloadMp4 = () => {
    if (!videoObjectUrl) return;
    const a = document.createElement('a');
    a.href = videoObjectUrl;
    a.download = videoFileName || 'news_video.mp4';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const formatMmSs = (sec: number): string => {
    const safe = Math.max(0, Math.floor(sec));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div
      className="video-maker-wrap"
      onKeyDown={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleRedo();
        }
      }}
    >
      <input
        ref={sceneFileUploadRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleSceneImageUpload}
      />
      <input
        ref={voiceFileInputRef}
        type="file"
        accept="audio/*"
        style={{ display: 'none' }}
        onChange={handleVoiceFileUpload}
      />
      <input
        ref={musicFileInputRef}
        type="file"
        accept="audio/*"
        style={{ display: 'none' }}
        onChange={handleMusicFileUpload}
      />
      <input
        ref={watermarkLogoInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleWatermarkLogoUpload}
      />

      {/* Step 1: Aspect & Auto Storyboard Toolbar */}
      <div className="vm-top-bar">
        <div className="vm-toolbar-group">
          <label className="vm-label">📐 نسبت تصویر ویدیو:</label>
          <select
            className="select-style"
            value={aspect}
            onChange={(e) => setAspect(e.target.value as VideoMakerAspect)}
          >
            {ASPECT_PRESETS.map((ap) => (
              <option key={ap.value} value={ap.value}>
                {ap.label} ({ap.width}×{ap.height})
              </option>
            ))}
          </select>
        </div>

        <div className="vm-toolbar-actions">
          <button
            type="button"
            className="btn-run vm-compact-btn"
            disabled={isDesigningScenes || isRendering}
            onClick={handleDesignStoryboardFromNews}
            title="طراحی خودکار صحنه‌ها و سناریو از متن خبر"
          >
            {isDesigningScenes ? '⏳ طراحی صحنه‌ها...' : '✨ طراحی خودکار صحنه‌ها'}
          </button>
          <button
            type="button"
            className="btn-single-run vm-compact-btn"
            disabled={isDesigningScenes || isRendering}
            style={{ borderColor: '#34d399', color: '#6ee7b7', fontWeight: 700 }}
            onClick={handleTransferVerbatimNewsToScenes}
            title="انتقال مستقیم عین متن کامل خبر ورودی بدون تغییر به مرکز کارت‌های ویدیو"
          >
            📋 انتقال متن خبر به کارت‌ها
          </button>
          <label
            className="vm-compact-scale"
            title="سایز فونت متن وسط کارت‌های متنی مستقیم"
          >
            <span>سایز متن ({cardTextScalePct}%):</span>
            <input
              dir="ltr"
              type="range"
              min={75}
              max={240}
              step={5}
              value={cardTextScalePct}
              onChange={(e) => setCardTextScalePct(Number(e.target.value))}
              style={{ width: 64 }}
            />
          </label>
          <button
            type="button"
            className="btn-single-run vm-compact-btn"
            disabled={isBatchGeneratingImages || isRendering}
            style={{ borderColor: '#f472b6', color: '#fbcfe8' }}
            onClick={handleBatchGenerateMissingImages}
            title="تولید تصویر با هوش مصنوعی برای همه صحنه‌هایی که هنوز عکس ندارند"
          >
            {isBatchGeneratingImages ? '⏳ ساخت تصاویر...' : '🎨 تصویر صحنه‌های بدون عکس'}
          </button>
          <button type="button" className="btn-copy vm-compact-btn" onClick={handleImportAttachedSlides}>
            🗂️ اسلایدهای نوت‌بوک
          </button>
          {newsImagePreviewUrl && (
            <button type="button" className="btn-copy vm-compact-btn" onClick={handleImportNewsImage}>
              🖼️ افزودن عکس خبر
            </button>
          )}
          <button type="button" className="btn-copy vm-compact-btn" onClick={handleAddScene}>
            ➕ صحنه جدید
          </button>
          <button
            type="button"
            className="btn-copy vm-compact-btn"
            disabled={!canUndo || isRendering}
            onClick={handleUndo}
            title="برگشت به حرکت قبلی (Undo)"
          >
            ↩️ بازگشت
          </button>
          <button
            type="button"
            className="btn-copy vm-compact-btn"
            disabled={!canRedo || isRendering}
            onClick={handleRedo}
            title="رفتن به حرکت بعدی (Redo)"
          >
            ↪️ جلو
          </button>
          <button
            type="button"
            className="btn-reset-prominent is-compact vm-compact-btn"
            disabled={isRendering}
            onClick={() => resetVideoMakerPanel(true)}
            title="پاک‌سازی صحنه‌ها، صداها، موسیقی و ویدیوی خروجی"
          >
            🧹 ریست پنل
          </button>
        </div>
      </div>

      {/* Step 2: Scenes Storyboard List */}
      <div className="vm-scenes-list">
        {scenes.map((sc, idx) => (
          <div key={sc.id} className="vm-scene-card">
            <div className="vm-scene-media">
              {sc.imageDataUrl ? (
                <img src={sc.imageDataUrl} alt={sc.title} className="vm-scene-thumb" />
              ) : (
                <div className="vm-scene-placeholder">
                  <span>🖼️ صحنه {idx + 1}</span>
                  <small>عکس بسازید یا آپلود کنید (یا کارت گرافیکی خودکار می‌سازد)</small>
                </div>
              )}
              <div className="vm-scene-media-btns">
                <button
                  type="button"
                  className="btn-single-run"
                  style={{ fontSize: '0.72rem', borderColor: '#f472b6', color: '#fbcfe8', flex: 1 }}
                  disabled={generatingSceneImgId === sc.id || isBatchGeneratingImages}
                  onClick={() => handleGenerateImageForScene(sc)}
                >
                  {generatingSceneImgId === sc.id ? '⏳...' : '🎨 تصویر AI'}
                </button>
                <button
                  type="button"
                  className="btn-copy"
                  style={{ fontSize: '0.72rem', flex: 1 }}
                  onClick={() => {
                    uploadTargetSceneIdRef.current = sc.id;
                    sceneFileUploadRef.current?.click();
                  }}
                >
                  📁 آپلود عکس
                </button>
                {sc.imageDataUrl && (
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ fontSize: '0.7rem', borderColor: '#ef4444', color: '#fca5a5', width: '100%' }}
                    title="پاک کردن تصویر این اسلاید"
                    onClick={() => {
                      updateScene(sc.id, { imageDataUrl: '', verbatimBody: undefined });
                      onNotify(`🗑️ تصویر اسلاید «${sc.title || idx + 1}» پاک شد.`);
                    }}
                  >
                    🗑️ حذف تصویر اسلاید
                  </button>
                )}
              </div>
            </div>

            <div className="vm-scene-fields">
              <div className="vm-scene-head-row">
                <span className="vm-scene-badge">صحنه {idx + 1}</span>
                <input
                  type="text"
                  className="vm-input"
                  value={sc.title}
                  placeholder="تیتر کوتاه صحنه"
                  onChange={(e) => updateScene(sc.id, { title: e.target.value })}
                />
                <select
                  className="select-style"
                  style={{ fontSize: '0.76rem' }}
                  value={sc.motion}
                  onChange={(e) => updateScene(sc.id, { motion: e.target.value as VideoMakerMotion })}
                >
                  {MOTION_OPTIONS.map((mo) => (
                    <option key={mo.value} value={mo.value}>
                      {mo.label}
                    </option>
                  ))}
                </select>
                <label className="vm-dur-label">
                  <span>مدت (ثانیه):</span>
                  <input
                    type="number"
                    min={1.2}
                    max={120}
                    step={0.1}
                    className="vm-dur-input"
                    value={sc.durationSec}
                    onChange={(e) => updateScene(sc.id, { durationSec: Math.max(1.2, Number(e.target.value) || 4) })}
                  />
                </label>
                {scenes.length > 1 && (
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ background: '#dc2626', color: '#fff', fontSize: '0.72rem' }}
                    onClick={() => removeScene(sc.id)}
                  >
                    🗑️
                  </button>
                )}
              </div>

              <div className="vm-scene-text-grid">
                <div>
                  <label className="vm-sub-label">🎙️ متن گفتار گوینده برای این صحنه:</label>
                  <textarea
                    rows={2}
                    className="vm-textarea"
                    value={sc.narration}
                    placeholder="متنی که گوینده فارسی در این صحنه می‌خواند..."
                    onChange={(e) => updateScene(sc.id, { narration: e.target.value })}
                  />
                </div>
                <div>
                  <label className="vm-sub-label">💬 زیرنویس روی تصویر:</label>
                  <textarea
                    rows={2}
                    className="vm-textarea"
                    value={sc.subtitleText}
                    placeholder="متن زیرنویس فارسی (در صورت خالی بودن از متن گفتار استفاده می‌شود)..."
                    onChange={(e) => updateScene(sc.id, { subtitleText: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Step 3: Audio (Voice + Auto-Duck Music) & Subtitle Styling */}
      <div className="vm-config-grid">
        {/* Voiceover Card */}
        <div className="vm-sub-card">
          <div className="vm-sub-card-title">🎙️ صدای گوینده فارسی (Voiceover)</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <select className="select-style" value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
              {TTS_VOICE_CHOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <select className="select-style" value={voiceTone} onChange={(e) => setVoiceTone(e.target.value)}>
              <option value="news">لحن خبری جدی</option>
              <option value="natural">طبیعی و روان</option>
              <option value="epic">حماسی و پرقدرت</option>
              <option value="emotional">احساسی و همدلانه</option>
              <option value="calm">آرام و مستند</option>
            </select>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
              disabled={isGeneratingVoice}
              onClick={handleGenerateVoiceFromScenes}
              title="صدای هر کارت را جداگانه می‌سازد و زمان نمایش هر اسلاید را دقیقاً با صدای همان کارت قفل می‌کند"
            >
              {isGeneratingVoice ? voiceGenProgressMsg || '⏳ در حال ساخت صدا...' : '✨ ساخت صدای هماهنگ هر کارت'}
            </button>
            <button type="button" className="btn-copy" onClick={() => voiceFileInputRef.current?.click()}>
              📁 آپلود فایل صدا
            </button>
            {voiceTrack && scenes.length > 1 && (
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#a78bfa', color: '#ddd6fe', fontSize: '0.73rem' }}
                onClick={() => syncScenesWithTrack(voiceTrack)}
                title="تنظیم هوشمند مدت نمایش هر اسلاید متناسب با مکث‌ها و گفتار فایل صدای فعلی"
              >
                ⏱️ همگام‌سازی زمان اسلایدها با صدا
              </button>
            )}
            {availableVoiceTrack && (
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#34d399', color: '#6ee7b7', fontSize: '0.74rem' }}
                onClick={() => {
                  voiceClearedByUserRef.current = false;
                  baseVoiceTrackRef.current = availableVoiceTrack;
                  voiceAppliedSpeedRef.current = 1.0;
                  setVoiceSpeed(1.0);
                  setVoiceTrack(availableVoiceTrack);
                  if (availableVoiceTrack.isMixed) setUseMusic(false);
                  syncScenesWithTrack(availableVoiceTrack);
                }}
              >
                📥 انتقال صدای گوینده تولیدشده
              </button>
            )}
          </div>

          {/* Voiceover Speed Control (0.85x - 1.25x) */}
          <div className="vm-speed-row">
            <span style={{ fontSize: '0.73rem', color: '#cbd5e1', fontWeight: 700 }}>
              ⏩ سرعت خوانش گوینده ({voiceSpeed.toFixed(2).replace(/0$/, '')}×):
            </span>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
              {VOICE_SPEED_PRESETS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  disabled={isAdjustingVoiceSpeed || isGeneratingVoice}
                  className={`btn-copy ${Math.abs(voiceSpeed - sp) < 0.01 ? 'active-speed-btn' : ''}`}
                  style={{
                    fontSize: '0.7rem',
                    padding: '2px 7px',
                    borderColor: Math.abs(voiceSpeed - sp) < 0.01 ? '#38bdf8' : undefined,
                    background: Math.abs(voiceSpeed - sp) < 0.01 ? 'rgba(56, 189, 248, 0.2)' : undefined,
                    color: Math.abs(voiceSpeed - sp) < 0.01 ? '#bae6fd' : undefined,
                  }}
                  onClick={() => applyVoiceSpeedChange(sp)}
                >
                  {sp.toFixed(1)}×
                </button>
              ))}
              <input
                type="range"
                min={0.85}
                max={1.25}
                step={0.05}
                disabled={isAdjustingVoiceSpeed || isGeneratingVoice}
                value={voiceSpeed}
                onChange={(e) => applyVoiceSpeedChange(Number(e.target.value))}
                style={{ width: 76 }}
                title="تنظیم دقیق سرعت گوینده بدون تغییر زیر و بم صدا"
              />
              {isAdjustingVoiceSpeed && <span style={{ fontSize: '0.7rem', color: '#38bdf8' }}>⏳</span>}
            </div>
          </div>

          {voiceTrack ? (
            <div style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.74rem', marginBottom: 4 }}>
                <span style={{ color: '#34d399' }}>
                  ✅ {voiceTrack.label} {voiceTrack.durationSec ? `(${voiceTrack.durationSec.toFixed(1)} ثانیه)` : ''}
                </span>
                <button
                  type="button"
                  className="btn-copy"
                  style={{ fontSize: '0.68rem' }}
                  onClick={() => {
                    voiceClearedByUserRef.current = true;
                    baseVoiceTrackRef.current = null;
                    voiceAppliedSpeedRef.current = 1.0;
                    setVoiceTrack(null);
                  }}
                >
                  ❌ حذف صدا
                </button>
              </div>
              <audio src={voiceTrack.dataUrl} controls style={{ width: '100%', height: 32 }} />
            </div>
          ) : (
            <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginTop: 6 }}>
              با زدن «✨ ساخت صدای هماهنگ هر کارت»، صدای هر اسلاید به‌صورت جداگانه ساخته شده و زمان نمایش اسلاید دقیقاً روی طول صدای همان اسلاید قفل می‌شود.
            </div>
          )}
        </div>

        {/* Music & Auto-Duck Card */}
        <div className="vm-sub-card">
          <div className="vm-sub-card-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>🎵 موسیقی متن و میکس خودکار (Auto-Duck)</span>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.76rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={useMusic} onChange={(e) => setUseMusic(e.target.checked)} />
              <span>فعال زیر ویدیو</span>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              className="select-style"
              value={musicMood}
              onChange={(e) => setMusicMood(e.target.value as MusicMood)}
            >
              {MUSIC_MOOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
              disabled={isGeneratingMusic}
              onClick={handleGenerateMusicBed}
            >
              {isGeneratingMusic ? '⏳ در حال آهنگسازی...' : '✨ ساخت موسیقی AI'}
            </button>
            <button type="button" className="btn-copy" onClick={() => musicFileInputRef.current?.click()}>
              📁 آپلود موسیقی
            </button>
            {availableMusicTrack && (
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#fbbf24', color: '#fde68a', fontSize: '0.74rem' }}
                onClick={() => {
                  musicClearedByUserRef.current = false;
                  setMusicTrack(availableMusicTrack);
                  setUseMusic(true);
                  onNotify(`📥 موسیقی «${availableMusicTrack.label}» به ویدیوساز منتقل شد.`);
                }}
              >
                📥 انتقال موسیقی متن تولیدشده
              </button>
            )}
          </div>
          {useMusic && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 8, fontSize: '0.75rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>ولوم موسیقی ({musicVolumePct}%):</span>
                <input
                  type="range"
                  min={10}
                  max={120}
                  step={2}
                  value={musicVolumePct}
                  onChange={(e) => setMusicVolumePct(Number(e.target.value))}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>میزان کاهش خودکار زیر کلام:</span>
                <select
                  className="select-style"
                  style={{ fontSize: '0.74rem' }}
                  value={duckStrength}
                  onChange={(e) => setDuckStrength(e.target.value as 'light' | 'medium' | 'strong')}
                >
                  <option value="light">ملایم</option>
                  <option value="medium">استاندارد (پیشنهادی)</option>
                  <option value="strong">قوی</option>
                </select>
              </label>
            </div>
          )}
          {musicTrack && (
            <div style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.74rem', marginBottom: 4 }}>
                <span style={{ color: '#fcd34d' }}>
                  🎵 {musicTrack.label} {useMusic ? '(فعال در رندر)' : '(غیرفعال — تیک بالا را بزنید)'}
                </span>
                <button
                  type="button"
                  className="btn-copy"
                  style={{ fontSize: '0.68rem' }}
                  onClick={() => {
                    musicClearedByUserRef.current = true;
                    setMusicTrack(null);
                    setUseMusic(false);
                  }}
                >
                  ❌ حذف
                </button>
              </div>
              <audio src={musicTrack.dataUrl} controls style={{ width: '100%', height: 32 }} />
            </div>
          )}
        </div>

        {/* Subtitle Controls Card */}
        <div className="vm-sub-card">
          <div className="vm-sub-card-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>💬 زیرنویس سوخته هماهنگ روی ویدیو</span>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.76rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={burnSubtitles} onChange={(e) => setBurnSubtitles(e.target.checked)} />
              <span>سوزاندن زیرنویس</span>
            </label>
          </div>
          {burnSubtitles && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
              <select
                className="select-style"
                style={{ fontSize: '0.76rem' }}
                value={subtitleStyle}
                onChange={(e) => setSubtitleStyle(e.target.value as SubtitleStyle)}
              >
                <option value="dark_bar">نوار تیره شیشه‌ای + متن سفید</option>
                <option value="yellow_box">باکس زرد خبری + متن مشکی</option>
                <option value="clean_outline">متن سفید با حاشیه مشکی</option>
              </select>
              <select
                className="select-style"
                style={{ fontSize: '0.76rem' }}
                value={subtitlePosition}
                onChange={(e) => setSubtitlePosition(e.target.value as SubtitlePos)}
              >
                <option value="bottom">پایین تصویر</option>
                <option value="center">وسط تصویر</option>
                <option value="top">بالای تصویر</option>
              </select>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem' }}>
                <span>سایز ({subtitleFontSize}px):</span>
                <input
                  type="range"
                  min={24}
                  max={96}
                  step={2}
                  value={subtitleFontSize}
                  onChange={(e) => setSubtitleFontSize(Number(e.target.value))}
                />
              </label>
            </div>
          )}
        </div>
        {/* Visual Polish Card: Crossfade, Progress Bar & Fixed Watermark */}
        <div className="vm-sub-card">
          <div className="vm-sub-card-title">✨ جلوه‌های حرفه‌ای پخش (گذار نرم، نوار پیشرفت و لوگو)</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.75rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={crossfadeEnabled}
                onChange={(e) => setCrossfadeEnabled(e.target.checked)}
              />
              <span>🔄 افکت تغییر نرم بین اسلایدها (Crossfade ۰.۳ ثانیه)</span>
            </label>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.75rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={progressBarEnabled}
                  onChange={(e) => setProgressBarEnabled(e.target.checked)}
                />
                <span>📏 نوار پیشرفت خطی بالای ویدیو</span>
              </label>
              {progressBarEnabled && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {PROGRESS_BAR_COLOR_PRESETS.map((clr) => (
                    <button
                      key={clr}
                      type="button"
                      onClick={() => setProgressBarColor(clr)}
                      title={`رنگ نوار ${clr}`}
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: 4,
                        background: clr,
                        border: progressBarColor === clr ? '2px solid #ffffff' : '1px solid #475569',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    />
                  ))}
                  <input
                    type="color"
                    value={progressBarColor}
                    onChange={(e) => setProgressBarColor(e.target.value)}
                    style={{ width: 22, height: 18, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }}
                    title="انتخاب رنگ دلخواه نوار پیشرفت"
                  />
                </div>
              )}
            </div>

            <div style={{ borderTop: '1px solid rgba(148, 163, 184, 0.2)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.75rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={watermarkEnabled}
                    onChange={(e) => setWatermarkEnabled(e.target.checked)}
                  />
                  <span>🏷️ لوگوی ثابت و واترمارک گوشه تصویر</span>
                </label>
                {watermarkEnabled && (
                  <select
                    className="select-style"
                    style={{ fontSize: '0.72rem' }}
                    value={watermarkCorner}
                    onChange={(e) => setWatermarkCorner(e.target.value as WatermarkCorner)}
                  >
                    <option value="top_left">گوشه بالا چپ</option>
                    <option value="top_right">گوشه بالا راست</option>
                    <option value="bottom_left">گوشه پایین چپ</option>
                    <option value="bottom_right">گوشه پایین راست</option>
                  </select>
                )}
              </div>
              {watermarkEnabled && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    type="text"
                    className="vm-input"
                    style={{ fontSize: '0.74rem', minWidth: 120 }}
                    value={watermarkText}
                    placeholder="آیدی یا نام کانال (مثلاً @NewsChannel)"
                    onChange={(e) => setWatermarkText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ fontSize: '0.7rem' }}
                    onClick={() => watermarkLogoInputRef.current?.click()}
                  >
                    {watermarkLogoDataUrl ? '🖼️ تغییر لوگو' : '📁 آپلود لوگو'}
                  </button>
                  {watermarkLogoDataUrl && (
                    <button
                      type="button"
                      className="btn-copy"
                      style={{ fontSize: '0.68rem' }}
                      onClick={() => setWatermarkLogoDataUrl('')}
                    >
                      ❌ حذف لوگو
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Step 4: Live Interactive Preview + Render Action Bar & Video Player */}
      <div className="vm-render-footer">
        {/* Hidden audio elements used by synchronized Live Timeline Preview */}
        {voiceTrack && <audio ref={previewVoiceAudioRef} src={voiceTrack.dataUrl} preload="auto" style={{ display: 'none' }} />}
        {useMusic && musicTrack && <audio ref={previewMusicAudioRef} src={musicTrack.dataUrl} loop preload="auto" style={{ display: 'none' }} />}

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
            📊 تعداد صحنه‌ها: <b style={{ color: '#e2e8f0' }}>{scenes.length}</b> · زمان کل:{' '}
            <b style={{ color: '#38bdf8' }}>{previewTimeline.totalDur.toFixed(1)} ثانیه</b>{' '}
            · خروجی: <b style={{ color: '#facc15' }}>{currentAspectMeta.width}×{currentAspectMeta.height} MP4</b> ·{' '}
            <b style={{ color: voiceTrack ? '#34d399' : '#94a3b8' }}>
              {voiceTrack ? `🎙️ صدا متصل (${voiceSpeed.toFixed(2).replace(/0$/, '')}×)` : 'بدون گوینده'}
            </b>{' '}
            ·{' '}
            <b style={{ color: useMusic && musicTrack ? '#fbbf24' : '#94a3b8' }}>
              {useMusic && musicTrack ? '🎵 موسیقی فعال' : 'بدون موسیقی'}
            </b>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#38bdf8', color: '#7dd3fc', padding: '6px 12px', fontSize: '0.78rem', fontWeight: 700 }}
              onClick={() => {
                if (showLivePreview && playerViewMode === 'live') {
                  setShowLivePreview(false);
                } else {
                  if (renderedVideoRef.current && !renderedVideoRef.current.paused) {
                    renderedVideoRef.current.pause();
                  }
                  setPlayerViewMode('live');
                  setShowLivePreview(true);
                }
              }}
            >
              {showLivePreview && playerViewMode === 'live'
                ? '🔽 بستن پیش‌نمایش زنده'
                : '👁️ پیش‌نمایش زنده اسلایدها و صدا'}
            </button>
            <button
              type="button"
              className="btn-run"
              style={{ padding: '7px 16px', fontSize: '0.82rem' }}
              disabled={isRendering}
              onClick={handleRenderFinalVideo}
            >
              {isRendering ? `⏳ در حال ساخت ویدیو (${renderProgress}%)...` : '🎬 ساخت و رندر ویدیوی MP4 نهایی'}
            </button>
          </div>
        </div>

        {(isRendering || renderStatusMsg) && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: '0.78rem', color: '#bae6fd', marginBottom: 5 }}>{renderStatusMsg}</div>
            {isRendering && (
              <div className="vm-progress-track">
                <div className="vm-progress-fill" style={{ width: `${renderProgress}%` }} />
              </div>
            )}
          </div>
        )}

        {/* Unified Live Preview + Publish-Ready MP4 Player Box */}
        {(showLivePreview || Boolean(videoObjectUrl)) && (
          <div className={`vm-live-preview-box ${playerViewMode === 'rendered' && videoObjectUrl ? 'is-rendered' : ''}`}>
            <div className="vm-live-preview-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>
                  {playerViewMode === 'rendered' && videoObjectUrl
                    ? '✅ ویدیوی آماده انتشار برای X، ریلز و یوتیوب'
                    : '🎬 پیش‌نمایش لحظه‌ای تایم‌لاین (پیش از رندر MP4)'}
                </span>
                {playerViewMode === 'live' && activePreviewState.primary && (
                  <small style={{ color: '#94a3b8', fontWeight: 'normal' }}>
                    {`صحنه ${(activePreviewState.primary.index + 1).toLocaleString('fa-IR')} از ${scenes.length.toLocaleString('fa-IR')}: ${activePreviewState.primary.scene.title}`}
                  </small>
                )}
                {playerViewMode === 'rendered' && videoObjectUrl && renderedAudioInfo && (
                  <small style={{ color: '#cbd5e1', fontWeight: 'normal' }}>
                    (
                    {[
                      renderedAudioInfo.hasVoice ? '🎙️ صدای گوینده' : '',
                      renderedAudioInfo.hasMusic ? '🎵 موسیقی متن' : '',
                    ]
                      .filter(Boolean)
                      .join(' + ') || 'بدون صدا'}
                    )
                  </small>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {videoObjectUrl && (
                  <>
                    <button
                      type="button"
                      className={`btn-copy ${playerViewMode === 'live' ? 'active' : ''}`}
                      style={{
                        fontSize: '0.73rem',
                        borderColor: playerViewMode === 'live' ? '#38bdf8' : undefined,
                        color: playerViewMode === 'live' ? '#7dd3fc' : undefined,
                      }}
                      onClick={() => {
                        if (renderedVideoRef.current && !renderedVideoRef.current.paused) {
                          renderedVideoRef.current.pause();
                        }
                        setShowLivePreview(true);
                        setPlayerViewMode('live');
                      }}
                    >
                      👁️ پیش‌نمایش تایم‌لاین
                    </button>
                    <button
                      type="button"
                      className={`btn-copy ${playerViewMode === 'rendered' ? 'active' : ''}`}
                      style={{
                        fontSize: '0.73rem',
                        borderColor: playerViewMode === 'rendered' ? '#10b981' : undefined,
                        color: playerViewMode === 'rendered' ? '#6ee7b7' : undefined,
                      }}
                      onClick={() => {
                        setIsPreviewPlaying(false);
                        stopPreviewAudio();
                        setPlayerViewMode('rendered');
                      }}
                    >
                      🎬 ویدیوی نهایی MP4
                    </button>
                    <button type="button" className="btn-download" style={{ fontSize: '0.75rem', padding: '5px 11px' }} onClick={handleDownloadMp4}>
                      📥 دانلود MP4 نهایی
                    </button>
                  </>
                )}
              </div>
            </div>

            {playerViewMode === 'rendered' && videoObjectUrl ? (
              <video
                ref={renderedVideoRef}
                key={videoObjectUrl}
                src={videoObjectUrl}
                controls
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) => {
                  e.currentTarget.muted = false;
                  if (e.currentTarget.volume === 0) e.currentTarget.volume = 1;
                }}
                style={{
                  width: '100%',
                  maxHeight: aspect === '9:16' ? 400 : 340,
                  borderRadius: 8,
                  background: '#000',
                }}
              />
            ) : (
              <>
                <div
                  className="vm-live-stage"
                  style={{
                    aspectRatio: `${currentAspectMeta.width} / ${currentAspectMeta.height}`,
                    width: `min(100%, ${previewTargetW}px)`,
                    maxHeight: `${previewTargetH}px`,
                  }}
                >
                  {/* Primary Active Scene Layer */}
                  {activePreviewState.primary && (
                    <div
                      className="vm-live-layer"
                      style={{ opacity: activePreviewState.primaryOpacity }}
                    >
                      {activePreviewState.primary.scene.imageDataUrl ? (
                        <img
                          src={activePreviewState.primary.scene.imageDataUrl}
                          alt={activePreviewState.primary.scene.title}
                          className="vm-live-img"
                          style={{
                            transform: computeMotionTransform(
                              activePreviewState.primary.scene.motion || 'zoom_in',
                              (previewTimeSec - activePreviewState.primary.startSec) /
                                Math.max(0.1, activePreviewState.primary.durationSec)
                            ),
                          }}
                        />
                      ) : (
                        <div className="vm-live-fallback">
                          <strong>{activePreviewState.primary.scene.title}</strong>
                          <span>{activePreviewState.primary.scene.subtitleText || activePreviewState.primary.scene.narration}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Crossfade Neighbor Scene Layer */}
                  {activePreviewState.secondary && (
                    <div
                      className="vm-live-layer"
                      style={{ opacity: activePreviewState.secondaryOpacity }}
                    >
                      {activePreviewState.secondary.scene.imageDataUrl ? (
                        <img
                          src={activePreviewState.secondary.scene.imageDataUrl}
                          alt={activePreviewState.secondary.scene.title}
                          className="vm-live-img"
                          style={{
                            transform: computeMotionTransform(
                              activePreviewState.secondary.scene.motion || 'zoom_in',
                              (previewTimeSec - activePreviewState.secondary.startSec) /
                                Math.max(0.1, activePreviewState.secondary.durationSec)
                            ),
                          }}
                        />
                      ) : (
                        <div className="vm-live-fallback">
                          <strong>{activePreviewState.secondary.scene.title}</strong>
                          <span>{activePreviewState.secondary.scene.subtitleText || activePreviewState.secondary.scene.narration}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Watermark Overlay */}
                  {watermarkPreviewUrl && (
                    <img
                      src={watermarkPreviewUrl}
                      alt="watermark"
                      className="vm-live-watermark"
                    />
                  )}

                  {/* Synced Subtitle Overlay */}
                  {burnSubtitles && activePreviewState.activeSubtitle && (
                    <div
                      className={`vm-live-subtitle pos-${subtitlePosition} style-${subtitleStyle}`}
                      style={{
                        fontSize: `${Math.max(11, Math.round((subtitleFontSize / currentAspectMeta.height) * previewTargetH))}px`,
                      }}
                    >
                      {activePreviewState.activeSubtitle}
                    </div>
                  )}

                  {/* Top Linear Progress Bar */}
                  {progressBarEnabled && (
                    <div className="vm-live-top-bar-bg">
                      <div
                        className="vm-live-top-bar-fill"
                        style={{
                          width: `${Math.min(100, (previewTimeSec / Math.max(0.1, previewTimeline.totalDur)) * 100)}%`,
                          background: progressBarColor,
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="vm-live-controls">
                  <button type="button" className="btn-run" style={{ padding: '4px 10px', fontSize: '0.76rem' }} onClick={toggleLivePreviewPlay}>
                    {isPreviewPlaying ? '⏸️ توقف' : '▶️ پخش'}
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ fontSize: '0.73rem' }}
                    onClick={() => {
                      seekPreviewTo(0);
                      if (!isPreviewPlaying) toggleLivePreviewPlay();
                    }}
                  >
                    🔁 از ابتدا
                  </button>
                  <div dir="ltr" style={{ flex: 1, minWidth: 150, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span dir="ltr" style={{ fontSize: '0.73rem', fontFamily: 'monospace', color: '#bae6fd', whiteSpace: 'nowrap' }}>
                      {formatMmSs(previewTimeSec)}
                    </span>
                    <input
                      dir="ltr"
                      type="range"
                      min={0}
                      max={previewTimeline.totalDur}
                      step={0.05}
                      value={previewTimeSec}
                      onChange={(e) => seekPreviewTo(Number(e.target.value))}
                      style={{ flex: 1, minWidth: 100 }}
                    />
                    <span dir="ltr" style={{ fontSize: '0.73rem', fontFamily: 'monospace', color: '#94a3b8', whiteSpace: 'nowrap' }}>
                      {formatMmSs(previewTimeline.totalDur)}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
