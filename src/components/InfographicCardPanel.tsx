import React, { useEffect, useRef, useState } from 'react';
import {
  AiProvider,
  CardKind,
  IncomingImagePayload,
  IncomingVideoScenePayload,
  PersonaConfig,
  QuoteCardData,
  StatsCardData,
  TimelineCardData,
  TokenUsagePayload,
} from '../types/appTypes';
import { callAiGenerate, safeParseAiJsonObject } from '../utils/apiClient';

interface InfographicCardPanelProps {
  newsInput: string;
  newsImagePreviewUrl: string;
  newsImageBase64: string | null;
  newsImageMime: string;
  activePersona: PersonaConfig;
  activeModel: string;
  resetSignal?: number;
  onRecordUsage: (prompts: number, usageOrTokens: number | TokenUsagePayload, providerOverride?: AiProvider) => void;
  onSendCardToImageStudio: (payload: IncomingImagePayload) => void;
  onSendCardToVideoMaker: (scene: IncomingVideoScenePayload) => void;
  onSendCardsBatchToVideoMaker: (scenes: IncomingVideoScenePayload[]) => void;
  onNotify: (msg: string) => void;
}

type CardAspect = '1:1' | '4:5' | '16:9';

interface CardThemePalette {
  id: string;
  label: string;
  bgStart: string;
  bgEnd: string;
  cardBg: string;
  accent: string;
  text: string;
  muted: string;
}

interface CardSnapshot {
  cardKind: CardKind;
  aspect: CardAspect;
  themeId: string;
  fontFamily: string;
  mainFontScale: number;
  subFontScale: number;
  textAlign?: 'right' | 'center';
  hideQuoteMarks?: boolean;
  brandHandle: string;
  bgPhotoUrl: string;
  bgPhotoOpacity: number;
  customBgColor: string | null;
  customTextColor: string | null;
  customAccentColor: string | null;
  quoteData: QuoteCardData;
  statsData: StatsCardData;
  timelineData: TimelineCardData;
}

interface QueuedInfographicCard {
  id: string;
  snapshot: CardSnapshot;
  title: string;
  narration: string;
  imageDataUrl: string;
  hasCustomTitle?: boolean;
}

const CARD_THEMES: CardThemePalette[] = [
  {
    id: 'midnight_gold',
    label: 'سرمه‌ای و طلایی خبری',
    bgStart: '#0b132b',
    bgEnd: '#1c2541',
    cardBg: 'rgba(15, 23, 42, 0.72)',
    accent: '#facc15',
    text: '#f8fafc',
    muted: '#cbd5e1',
  },
  {
    id: 'breaking_crimson',
    label: 'قرمز خبر فوری',
    bgStart: '#1f090e',
    bgEnd: '#450a0a',
    cardBg: 'rgba(20, 8, 12, 0.75)',
    accent: '#ef4444',
    text: '#ffffff',
    muted: '#fecaca',
  },
  {
    id: 'emerald_brief',
    label: 'سبز تحلیلی و اقتصادی',
    bgStart: '#06201a',
    bgEnd: '#0f292e',
    cardBg: 'rgba(6, 26, 22, 0.72)',
    accent: '#10b981',
    text: '#f8fafc',
    muted: '#a7f3d0',
  },
  {
    id: 'editorial_light',
    label: 'سفید و آبی مجله‌ای',
    bgStart: '#f8fafc',
    bgEnd: '#e2e8f0',
    cardBg: 'rgba(255, 255, 255, 0.92)',
    accent: '#1d4ed8',
    text: '#0f172a',
    muted: '#475569',
  },
  {
    id: 'violet_modern',
    label: 'بنفش مدرن شبکه‌های اجتماعی',
    bgStart: '#170f2e',
    bgEnd: '#2e1065',
    cardBg: 'rgba(20, 12, 46, 0.75)',
    accent: '#c084fc',
    text: '#faf5ff',
    muted: '#ddd6fe',
  },
];

const CARD_ASPECT_DIMS: Record<CardAspect, { w: number; h: number; label: string }> = {
  '16:9': { w: 1600, h: 900, label: '۱۶:۹ افقی (پیش‌فرض · X و یوتیوب)' },
  '1:1': { w: 1080, h: 1080, label: '۱:۱ مربعی (X و اینستاگرام)' },
  '4:5': { w: 1080, h: 1350, label: '۴:۵ عمودی (پست اینستاگرام)' },
};

const CARD_FONT_OPTIONS = [
  { value: "'Vazirmatn', Tahoma, sans-serif", label: 'وزیرمتن (استاندارد)' },
  { value: "'IRANYekan', 'Vazirmatn', Tahoma, sans-serif", label: 'ایران یکان' },
  { value: "'B Titr', 'Titr', 'Vazirmatn', sans-serif", label: 'تیتر (B Titr)' },
  { value: "'Lalezar', cursive", label: 'لاله‌زار (تیتر ضخیم)' },
  { value: "'Markazi Text', serif", label: 'مرکزی (رسمی)' },
  { value: "'Amiri', serif", label: 'امیری (تحریری)' },
  { value: "'Lateef', cursive", label: 'لطیف' },
  { value: 'Tahoma, sans-serif', label: 'تاهما' },
];

const DEFAULT_MAIN_FONT_SCALE = 100;
const DEFAULT_SUB_FONT_SCALE = 150;

const FONT_SCALE_PRESETS = [
  { label: 'کوچک', main: 80, sub: 110 },
  { label: 'پیش‌فرض', main: 100, sub: 150 },
  { label: 'بزرگ', main: 130, sub: 185 },
  { label: 'خیلی بزرگ', main: 175, sub: 220 },
  { label: 'فوق‌العاده', main: 230, sub: 250 },
];

type CardEditableField =
  | { kind: 'quote'; key: 'badge' | 'quote' | 'speakerName' | 'speakerRole' | 'sourceNote' }
  | { kind: 'stats'; key: 'badge' | 'headline' | 'footerNote' | 'itemValue' | 'itemLabel' | 'itemNote'; itemIdx?: number }
  | { kind: 'timeline'; key: 'badge' | 'headline' | 'footerNote' | 'stepDate' | 'stepTitle' | 'stepDetail'; stepIdx?: number };

interface CanvasHitBox {
  id: string;
  label: string;
  field: CardEditableField;
  x: number;
  y: number;
  w: number;
  h: number;
  multiline: boolean;
  align: 'right' | 'center' | 'left';
  fontPx: number;
  currentValue: string;
}

const hexToRgba = (hex: string, alpha: number): string => {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(15, 23, 42, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
};

const getContrastFg = (hex: string): string => {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return '#0b132b';
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.58 ? '#0b132b' : '#ffffff';
};

const shiftHexColor = (hex: string, delta: number): string => {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return hex;
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  const r = clamp(((num >> 16) & 255) + delta);
  const g = clamp(((num >> 8) & 255) + delta);
  const b = clamp((num & 255) + delta);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

const INITIAL_QUOTE_DATA: QuoteCardData = {
  badge: 'نقل‌قول کلیدی',
  quote: 'پس از زدن «تحلیل خبر و طراحی خودکار کارت»، مهم‌ترین نقل‌قول خبر به‌صورت آماده روی این قاب قرار می‌گیرد.',
  speakerName: 'نام و نام خانوادگی گوینده',
  speakerRole: 'سمت یا جایگاه رسمی',
  sourceNote: 'منبع: متن خبر ورودی',
};

const INITIAL_STATS_DATA: StatsCardData = {
  badge: 'آمار و داده‌های کلیدی',
  headline: 'تیتر اصلی مقایسه یا گزارش آماری خبر',
  items: [
    { value: '٪۷۴', label: 'شاخص اول از متن خبر', note: 'توضیح کوتاه' },
    { value: '۱۲۰ هزار', label: 'شاخص دوم از متن خبر', note: 'توضیح کوتاه' },
    { value: '۳ برابر', label: 'نسبت یا تغییر کلیدی', note: 'توضیح کوتاه' },
  ],
  footerNote: 'تحلیل داده بر اساس متن خبر',
};

const INITIAL_TIMELINE_DATA: TimelineCardData = {
  badge: 'خط زمانی رویداد',
  headline: 'توالی وقایع و نقاط عطف کلیدی خبر',
  steps: [
    { dateOrStep: 'گام ۱', title: 'آغاز ماجرا یا تاریخ اول', detail: 'توضیح فشرده و دقیق درباره اتفاق مرحله اول' },
    { dateOrStep: 'گام ۲', title: 'نقطه عطف دوم', detail: 'واکنش رسمی یا تحول مهم در مرحله دوم' },
    { dateOrStep: 'گام ۳', title: 'وضعیت فعلی', detail: 'آخرین پیامد و نتیجه گزارش‌شده در خبر' },
  ],
  footerNote: 'مرور زمانی رویداد',
};

const cloneQuoteData = (d: QuoteCardData): QuoteCardData => ({ ...d });
const cloneStatsData = (d: StatsCardData): StatsCardData => ({
  ...d,
  items: d.items.map((it) => ({ ...it })),
});
const cloneTimelineData = (d: TimelineCardData): TimelineCardData => ({
  ...d,
  steps: d.steps.map((st) => ({ ...st })),
});

const stripPartReferences = (val: string, fallback: string): string => {
  let cleaned = String(val || '')
    .replace(/\b(بخش|قسمت|پارت|اسلاید|کارت)\s+(اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|[۰-۹0-9]+)\s*(از\s*[۰-۹0-9]+)?\s*[·:|\-–—]?\s*/gi, '')
    .replace(/^(بخش|قسمت|پارت|اسلاید|کارت)\s*[۰-۹0-9آ-ی]+\s*[·:|\-–—]\s*/gi, '')
    .replace(/متن\s+خبر\s*[·:|\-–—]\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[·:|\-–—\s]+|[·:|\-–—\s]+$/g, '')
    .trim();
  if (!cleaned || /^(بخش|قسمت|پارت|اول|دوم|سوم)$/i.test(cleaned)) {
    return fallback;
  }
  return cleaned;
};

const inferTopicBadgeFallback = (chunkText: string, idx: number): string => {
  const t = chunkText || '';
  if (/٪|درصد|میلیارد|میلیون|دلار|تومان|افزایش|کاهش|نرخ|آمار|بودجه/i.test(t)) return 'گزارش آماری و اقتصادی';
  if (/هشدار|تهدید|حمله|نظامی|امنیت|سپاه|موشک|تحریم/i.test(t)) return 'تحول امنیتی و راهبردی';
  if (/دادگاه|حکم|زندانی|حقوق بشر|اعدام|محکوم|بازداشت/i.test(t)) return 'گزارش حقوقی و دادخواهی';
  if (/بیانیه|اعلام کرد|گفت|تصریح کرد|تاکید کرد|موضع/i.test(t)) return 'موضع و اظهارات رسمی';
  if (/واکنش|اعتراض|تظاهرات|مردم|شهروندان|اعتصاب/i.test(t)) return 'بازتاب و واکنش اجتماعی';
  if (/مذاکره|دیپلماسی|وزیر|دولت|پارلمان|تحلیل|گزارش/i.test(t)) return 'تحلیل و جزئیات سیاسی';
  const fallbacks = ['نکته کلیدی خبر', 'محور اصلی رویداد', 'جزئیات گزارش', 'بازتاب و پیامدها', 'روایت تکمیلی'];
  return fallbacks[idx % fallbacks.length];
};

const inferSpeakerFallback = (chunkText: string, fullText: string): { speakerName: string; speakerRole: string; sourceNote: string } => {
  const source = chunkText || fullText;
  const quoteMatch = source.match(/([آ-یa-zA-Z\u200c\s]{3,35})\s+(?:گفت|اعلام کرد|تاکید کرد|افزود|نوشت|تصریح کرد|مدعی شد)/);
  const dateMatch = fullText.match(/((?:\d{1,2}|[۰-۹]{1,2})\s+(?:فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند|ژانویه|فوریه|مارس|آوریل|می|ژوئن|ژوئیه|اوت|سپتامبر|اکتبر|نوامبر|دسامبر)(?:\s+[۰-۹0-9]{2,4})?)/);
  const speakerName = quoteMatch?.[1]
    ? quoteMatch[1].trim().split(/\s+/).slice(-4).join(' ')
    : 'چکیده گزارش خبری';
  return {
    speakerName,
    speakerRole: 'تحلیل و مستندات متن خبر',
    sourceNote: dateMatch?.[1] ? `مستند به خبر · ${dateMatch[1]}` : 'برگرفته مستقیم از متن خبر',
  };
};

const splitVerbatimNewsChunks = (rawText: string, desiredCount: number): string[] => {
  const clean = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!clean) return [];
  const count = Math.max(1, Math.min(8, Math.round(desiredCount || 1)));
  if (count === 1) return [clean];

  interface VerbatimUnit {
    text: string;
    sepBefore: string;
  }

  const rawParagraphs = clean.split(/\n{2,}/);
  const sentenceUnits: VerbatimUnit[] = [];

  rawParagraphs.forEach((rawPara, pIdx) => {
    const lines = rawPara
      .split('\n')
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean);
    lines.forEach((line, lIdx) => {
      const sents = line
        .split(/(?<=[.!؟?!؛])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parts = sents.length > 0 ? sents : [line];
      parts.forEach((s, sIdx) => {
        let sepBefore = ' ';
        if (sentenceUnits.length === 0) sepBefore = '';
        else if (sIdx === 0 && lIdx === 0 && pIdx > 0) sepBefore = '\n\n';
        else if (sIdx === 0 && lIdx > 0) sepBefore = '\n';
        sentenceUnits.push({ text: s, sepBefore });
      });
    });
  });

  // Fallback to word-level units (keeping line breaks) when there are fewer sentences than cards
  let atomicUnits: VerbatimUnit[] = sentenceUnits;
  if (sentenceUnits.length < count) {
    const wordUnits: VerbatimUnit[] = [];
    rawParagraphs.forEach((rawPara, pIdx) => {
      const lines = rawPara
        .split('\n')
        .map((l) => l.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean);
      lines.forEach((line, lIdx) => {
        const words = line.split(' ').filter(Boolean);
        words.forEach((w, wIdx) => {
          let sepBefore = ' ';
          if (wordUnits.length === 0) sepBefore = '';
          else if (wIdx === 0 && lIdx === 0 && pIdx > 0) sepBefore = '\n\n';
          else if (wIdx === 0 && lIdx > 0) sepBefore = '\n';
          wordUnits.push({ text: w, sepBefore });
        });
      });
    });
    atomicUnits = wordUnits;
  }

  const totalWeight = atomicUnits.reduce((acc, u) => acc + u.text.length + 1, 0);
  const buckets: string[] = [];
  let cursor = 0;

  const joinUnits = (slice: VerbatimUnit[]) =>
    slice.map((u, idx) => (idx === 0 ? u.text : `${u.sepBefore}${u.text}`)).join('').trim();

  for (let i = 0; i < count; i++) {
    const remainingSlots = count - i;
    const remainingUnits = atomicUnits.length - cursor;
    if (remainingUnits <= 0) break;
    if (remainingSlots === 1) {
      buckets.push(joinUnits(atomicUnits.slice(cursor)));
      break;
    }

    const remainingWeight = atomicUnits.slice(cursor).reduce((acc, u) => acc + u.text.length + 1, 0);
    const targetWeight = remainingWeight / remainingSlots;
    const maxTake = Math.max(1, remainingUnits - (remainingSlots - 1));

    let curWeight = 0;
    let take = 0;
    while (take < maxTake) {
      const nextW = atomicUnits[cursor + take].text.length + 1;
      if (take >= 1 && curWeight + nextW * 0.5 > targetWeight && totalWeight > 0) {
        break;
      }
      curWeight += nextW;
      take++;
    }
    buckets.push(joinUnits(atomicUnits.slice(cursor, cursor + Math.max(1, take))));
    cursor += Math.max(1, take);
  }

  return buckets.filter(Boolean);
};

const wrapLinesRtl = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] => {
  const normalized = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return [];
  const safeMaxLines = Math.max(1, maxLines);
  const rawParagraphLines = normalized.split('\n');
  const lines: string[] = [];

  for (const rawLine of rawParagraphLines) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) {
      if (lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('');
      }
      continue;
    }
    const words = trimmedLine.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${cur} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        cur = candidate;
      } else {
        lines.push(cur);
        cur = words[i];
      }
    }
    if (cur) lines.push(cur);
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  if (lines.length > safeMaxLines) {
    const clipped = lines.slice(0, safeMaxLines);
    while (clipped.length > 1 && clipped[clipped.length - 1] === '') {
      clipped.pop();
    }
    const lastIdx = clipped.length - 1;
    clipped[lastIdx] = clipped[lastIdx].replace(/\s+\S*$/, '') + '...';
    return clipped;
  }
  return lines;
};

const loadImageElement = (url: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });

const renderCardToCanvas = (
  canvas: HTMLCanvasElement,
  snap: CardSnapshot,
  bgImg: HTMLImageElement | null
): CanvasHitBox[] => {
  const dims = CARD_ASPECT_DIMS[snap.aspect];
  canvas.width = dims.w;
  canvas.height = dims.h;
  const ctx = canvas.getContext('2d');
  const hitBoxes: CanvasHitBox[] = [];
  if (!ctx) return hitBoxes;

  const W = dims.w;
  const H = dims.h;
  const pal = CARD_THEMES.find((t) => t.id === snap.themeId) || CARD_THEMES[0];
  const effectiveBgStart = snap.customBgColor || pal.bgStart;
  const effectiveBgEnd = snap.customBgColor ? shiftHexColor(snap.customBgColor, -22) : pal.bgEnd;
  const effectiveAccent = snap.customAccentColor || pal.accent;
  const effectiveText = snap.customTextColor || pal.text;
  const effectiveMuted = snap.customTextColor ? hexToRgba(snap.customTextColor, 0.78) : pal.muted;
  const hasPhoto = Boolean(bgImg && snap.bgPhotoUrl);
  const photoRatio = hasPhoto ? Math.max(0.1, Math.min(1.0, snap.bgPhotoOpacity / 100)) : 0;
  const boxAlpha = hasPhoto ? Math.max(0.32, 0.78 * (1 - photoRatio * 0.56)) : 0.78;
  const effectiveCardBg = snap.customBgColor
    ? hexToRgba(snap.customBgColor, boxAlpha)
    : pal.id === 'editorial_light'
      ? hexToRgba('#ffffff', hasPhoto ? Math.max(0.45, 0.9 - photoRatio * 0.45) : 0.92)
      : hexToRgba(pal.bgStart, boxAlpha);

  const isWide = snap.aspect === '16:9';
  const mainScale = Math.max(0.65, Math.min(3.1, (snap.mainFontScale || 100) / 100));
  const subScale = Math.max(0.65, Math.min(2.6, (snap.subFontScale || 150) / 100));
  const fontFamily = snap.fontFamily || "'Vazirmatn', Tahoma, sans-serif";
  const isCenterBody = snap.textAlign === 'center';
  const hideQuotes = Boolean(snap.hideQuoteMarks);

  // 1. Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, effectiveBgStart);
  bgGrad.addColorStop(1, effectiveBgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Optional background photo
  if (bgImg && snap.bgPhotoUrl) {
    ctx.save();
    ctx.globalAlpha = photoRatio;
    const iw = bgImg.naturalWidth || bgImg.width || W;
    const ih = bgImg.naturalHeight || bgImg.height || H;
    const scale = Math.max(W / iw, H / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();

    const veilTop = Math.max(0.02, 0.54 * (1 - photoRatio * 0.92));
    const veilBot = Math.max(0.06, 0.72 * (1 - photoRatio * 0.84));
    const veilBase = pal.id === 'editorial_light' && !snap.customBgColor ? '#f8fafc' : effectiveBgStart;
    const overlay = ctx.createLinearGradient(0, 0, 0, H);
    overlay.addColorStop(0, hexToRgba(veilBase, veilTop));
    overlay.addColorStop(1, hexToRgba(veilBase, veilBot));
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, W, H);
  }

  // 3. Outer editorial frame
  ctx.save();
  ctx.fillStyle = effectiveAccent;
  ctx.fillRect(0, 0, W, 14);
  ctx.strokeStyle = hexToRgba(effectiveAccent, 0.36);
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 36, W - 72, H - 72);
  ctx.restore();

  const padX = isWide ? 86 : 72;
  const contentW = W - padX * 2;
  ctx.direction = 'rtl';

  // Top badge & handle bar
  const activeBadge =
    snap.cardKind === 'quote'
      ? snap.quoteData.badge
      : snap.cardKind === 'stats'
        ? snap.statsData.badge
        : snap.timelineData.badge;

  const badgeFontSize = Math.min(62, Math.round((isWide ? 24 : 26) * subScale));
  const badgeH = Math.max(46, Math.min(112, Math.round(badgeFontSize * 1.72)));
  const badgeY = 58;

  ctx.save();
  ctx.font = `800 ${badgeFontSize}px ${fontFamily}`;
  const badgeW = Math.min(contentW * 0.78, Math.max(180, ctx.measureText(activeBadge || 'گزارش').width + 52));
  const badgeX = W - padX - badgeW;
  ctx.fillStyle = effectiveAccent;
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 10);
  ctx.fill();
  ctx.fillStyle = getContrastFg(effectiveAccent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(activeBadge || 'گزارش', badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);

  hitBoxes.push({
    id: `${snap.cardKind}_badge`,
    label: 'برچسب بالای کارت',
    field: { kind: snap.cardKind, key: 'badge' } as CardEditableField,
    x: badgeX,
    y: badgeY,
    w: badgeW,
    h: badgeH,
    multiline: false,
    align: 'center',
    fontPx: badgeFontSize,
    currentValue: activeBadge || '',
  });

  if (snap.brandHandle.trim()) {
    const handleFontSize = Math.min(54, Math.round(24 * subScale));
    ctx.fillStyle = effectiveMuted;
    ctx.font = `700 ${handleFontSize}px ${fontFamily}`;
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    if (hasPhoto) {
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 8;
    }
    ctx.fillText(snap.brandHandle.trim(), padX, badgeY + badgeH / 2 + 1);
    ctx.direction = 'rtl';
  }
  ctx.restore();

  const computeBlockHeight = (lines: string[], lh: number) =>
    lines.reduce((acc, ln) => acc + (ln === '' ? lh * 0.52 : lh), 0);

  if (snap.cardKind === 'quote') {
    const speakerNameText = (snap.quoteData.speakerName || '').trim();
    const speakerRoleText = (snap.quoteData.speakerRole || '').trim();
    const sourceNoteText = (snap.quoteData.sourceNote || '').trim();
    const hasFooter = Boolean(speakerNameText || speakerRoleText || sourceNoteText);

    const speakerNameSize = Math.min(84, Math.round((isWide ? 34 : 36) * subScale));
    const speakerRoleSize = Math.min(64, Math.round((isWide ? 24 : 26) * subScale));
    const sourceSize = Math.min(50, Math.round(20 * subScale));
    const footerTextMaxW = contentW - 44;

    ctx.save();
    ctx.font = `900 ${speakerNameSize}px ${fontFamily}`;
    const spNameLines = speakerNameText ? wrapLinesRtl(ctx, speakerNameText, footerTextMaxW, 2) : [];
    ctx.font = `600 ${speakerRoleSize}px ${fontFamily}`;
    const spRoleLines = speakerRoleText ? wrapLinesRtl(ctx, speakerRoleText, footerTextMaxW, 2) : [];
    ctx.font = `500 ${sourceSize}px ${fontFamily}`;
    const spSourceLines = sourceNoteText ? wrapLinesRtl(ctx, sourceNoteText, footerTextMaxW, 2) : [];
    ctx.restore();

    const footerBlockH = hasFooter
      ? spNameLines.length * Math.round(speakerNameSize * 1.24) +
        spRoleLines.length * Math.round(speakerRoleSize * 1.28) +
        spSourceLines.length * Math.round(sourceSize * 1.32)
      : 0;

    const footerY = hasFooter ? Math.max(Math.round(H * 0.56), H - Math.max(105, footerBlockH + 54)) : H - 52;
    const cardY = badgeY + badgeH + 20;
    const cardH = Math.max(220, footerY - cardY - (hasFooter ? 20 : 0));

    if (!hideQuotes) {
      ctx.save();
      ctx.fillStyle = hexToRgba(effectiveAccent, 0.24);
      ctx.font = `900 ${isWide ? 175 : 200}px Georgia, serif`;
      ctx.textAlign = 'right';
      ctx.fillText('«', W - padX + 10, cardY + 95);
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = effectiveCardBg;
    ctx.strokeStyle = hexToRgba(effectiveAccent, 0.34);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(padX - 18, cardY, contentW + 36, cardH, 20);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Auto-fit main quote/news text to fill ~86% of the box maximally (minus comfortable padding), then apply mainScale
    ctx.save();
    const cleanedQuote = snap.quoteData.quote.replace(/^[«"]|[»"]$/g, '').trim();
    const textDisplay = hideQuotes ? cleanedQuote : `«${cleanedQuote}»`;
    const bodyMaxW = contentW - 36;
    const bodyMaxH = cardH - 36;
    const maxOptimalPx = Math.min(200, Math.round(bodyMaxH * 0.42));

    let optimalPx = 22;
    for (let tryPx = maxOptimalPx; tryPx >= 20; tryPx -= 3) {
      ctx.font = `800 ${tryPx}px ${fontFamily}`;
      const lhTry = tryPx * (tryPx > 72 ? 1.26 : 1.38);
      const wrapped = wrapLinesRtl(ctx, textDisplay, bodyMaxW, 999);
      const blkH = computeBlockHeight(wrapped, lhTry);
      const maxLinePxW = wrapped.reduce((m, ln) => Math.max(m, ln ? ctx.measureText(ln).width : 0), 0);
      if (blkH <= bodyMaxH * 0.87 && maxLinePxW <= bodyMaxW) {
        optimalPx = tryPx;
        break;
      }
    }

    let qFontSize = Math.max(20, Math.min(235, Math.round(optimalPx * mainScale)));
    let lines: string[] = [];
    let lineH = qFontSize * 1.36;
    const minAllowPx = mainScale > 1.05 ? Math.max(22, Math.round(optimalPx * Math.min(1.45, mainScale * 0.72))) : 20;

    for (let tryPx = qFontSize; tryPx >= minAllowPx; tryPx -= 3) {
      ctx.font = `800 ${tryPx}px ${fontFamily}`;
      lineH = tryPx * (tryPx > 72 ? 1.24 : 1.38);
      const wrapped = wrapLinesRtl(ctx, textDisplay, bodyMaxW, 999);
      const blkH = computeBlockHeight(wrapped, lineH);
      if (blkH <= bodyMaxH || tryPx <= minAllowPx) {
        qFontSize = tryPx;
        if (blkH <= bodyMaxH) {
          lines = wrapped;
        } else {
          const maxFitLines = Math.max(1, Math.floor(bodyMaxH / lineH));
          lines = wrapLinesRtl(ctx, textDisplay, bodyMaxW, maxFitLines);
        }
        break;
      }
    }

    ctx.font = `800 ${qFontSize}px ${fontFamily}`;
    ctx.fillStyle = effectiveText;
    ctx.textAlign = isCenterBody ? 'center' : 'right';
    ctx.textBaseline = 'middle';
    if (hasPhoto) {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 10;
    }
    const blockH = computeBlockHeight(lines, lineH);
    let curDrawY = cardY + Math.max(lineH * 0.54, (cardH - blockH) / 2 + lineH * 0.48);
    const drawX = isCenterBody ? W / 2 : W - padX - 10;
    lines.forEach((line) => {
      if (line === '') {
        curDrawY += lineH * 0.52;
      } else {
        ctx.fillText(line, drawX, curDrawY);
        curDrawY += lineH;
      }
    });
    ctx.restore();

    hitBoxes.push({
      id: 'quote_main',
      label: 'متن اصلی کارت',
      field: { kind: 'quote', key: 'quote' },
      x: padX - 10,
      y: cardY + 8,
      w: contentW + 20,
      h: cardH - 16,
      multiline: true,
      align: isCenterBody ? 'center' : 'right',
      fontPx: qFontSize,
      currentValue: snap.quoteData.quote,
    });

    if (hasFooter) {
      ctx.save();
      if (hasPhoto) {
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 8;
      }
      const barH = Math.max(64, footerBlockH - 4);
      ctx.fillStyle = effectiveAccent;
      ctx.fillRect(W - padX - 10, footerY, 10, barH);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      let curY = footerY + 2;

      if (spNameLines.length) {
        const yStart = curY;
        ctx.fillStyle = effectiveAccent;
        ctx.font = `900 ${speakerNameSize}px ${fontFamily}`;
        const lh = Math.round(speakerNameSize * 1.24);
        spNameLines.forEach((ln) => {
          if (ln) ctx.fillText(ln, W - padX - 28, curY);
          curY += ln ? lh : lh * 0.5;
        });
        hitBoxes.push({
          id: 'quote_speakerName',
          label: 'نام گوینده / سوژه',
          field: { kind: 'quote', key: 'speakerName' },
          x: padX,
          y: yStart,
          w: footerTextMaxW,
          h: Math.max(36, curY - yStart),
          multiline: false,
          align: 'right',
          fontPx: speakerNameSize,
          currentValue: snap.quoteData.speakerName,
        });
      }

      if (spRoleLines.length) {
        const yStart = curY;
        ctx.fillStyle = effectiveText;
        ctx.font = `600 ${speakerRoleSize}px ${fontFamily}`;
        const lh = Math.round(speakerRoleSize * 1.28);
        spRoleLines.forEach((ln) => {
          if (ln) ctx.fillText(ln, W - padX - 28, curY);
          curY += ln ? lh : lh * 0.5;
        });
        hitBoxes.push({
          id: 'quote_speakerRole',
          label: 'سمت / جایگاه',
          field: { kind: 'quote', key: 'speakerRole' },
          x: padX,
          y: yStart,
          w: footerTextMaxW,
          h: Math.max(32, curY - yStart),
          multiline: false,
          align: 'right',
          fontPx: speakerRoleSize,
          currentValue: snap.quoteData.speakerRole,
        });
      }

      if (spSourceLines.length) {
        const yStart = curY;
        ctx.fillStyle = effectiveMuted;
        ctx.font = `500 ${sourceSize}px ${fontFamily}`;
        const lh = Math.round(sourceSize * 1.32);
        spSourceLines.forEach((ln) => {
          if (ln) ctx.fillText(ln, W - padX - 28, curY);
          curY += ln ? lh : lh * 0.5;
        });
        hitBoxes.push({
          id: 'quote_sourceNote',
          label: 'یادداشت منبع / تاریخ',
          field: { kind: 'quote', key: 'sourceNote' },
          x: padX,
          y: yStart,
          w: footerTextMaxW,
          h: Math.max(28, curY - yStart),
          multiline: false,
          align: 'right',
          fontPx: sourceSize,
          currentValue: snap.quoteData.sourceNote,
        });
      }
      ctx.restore();
    }
  } else if (snap.cardKind === 'stats') {
    ctx.save();
    ctx.fillStyle = effectiveText;
    ctx.textAlign = isCenterBody ? 'center' : 'right';
    ctx.textBaseline = 'top';
    if (hasPhoto) {
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 8;
    }

    // Auto-fit headline cleanly across contentW (max 2 lines)
    let optHeadPx = isWide ? 68 : 76;
    for (let tryPx = optHeadPx; tryPx >= 28; tryPx -= 3) {
      ctx.font = `900 ${tryPx}px ${fontFamily}`;
      const testLines = wrapLinesRtl(ctx, snap.statsData.headline, contentW, 99);
      const maxW = testLines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
      if (testLines.length <= 2 && maxW <= contentW * 0.94) {
        optHeadPx = tryPx;
        break;
      }
    }
    const headlineSize = Math.max(24, Math.min(160, Math.round(optHeadPx * mainScale)));
    const headlineLineH = Math.round(headlineSize * 1.28);
    const headStartY = badgeY + badgeH + 20;
    ctx.font = `900 ${headlineSize}px ${fontFamily}`;
    const hLines = wrapLinesRtl(ctx, snap.statsData.headline, contentW, 2);
    const headDrawX = isCenterBody ? W / 2 : W - padX;
    hLines.forEach((l, i) => ctx.fillText(l, headDrawX, headStartY + i * headlineLineH));

    hitBoxes.push({
      id: 'stats_headline',
      label: 'تیتر اصلی کارت',
      field: { kind: 'stats', key: 'headline' },
      x: padX,
      y: headStartY,
      w: contentW,
      h: Math.max(headlineLineH, hLines.length * headlineLineH),
      multiline: true,
      align: isCenterBody ? 'center' : 'right',
      fontPx: headlineSize,
      currentValue: snap.statsData.headline,
    });

    const footerSize = Math.max(16, Math.min(58, Math.round(22 * subScale)));
    const footerLines = snap.statsData.footerNote
      ? wrapLinesRtl(ctx, snap.statsData.footerNote, contentW, 2)
      : [];
    const footerReserve = footerLines.length ? Math.round(footerLines.length * footerSize * 1.45 + 52) : 60;
    const startY = headStartY + Math.max(1, hLines.length) * headlineLineH + 18;
    const availH = Math.max(210, H - footerReserve - startY);

    const items = snap.statsData.items.slice(0, 4);
    const lblSize = Math.max(16, Math.min(78, Math.round(24 * subScale)));
    const noteSize = Math.max(14, Math.min(56, Math.round(19 * subScale)));

    if (isWide) {
      const gap = 22;
      const colW = (contentW - gap * Math.max(0, items.length - 1)) / Math.max(1, items.length);
      items.forEach((it, idx) => {
        const x = W - padX - (idx + 1) * colW - idx * gap;
        ctx.shadowBlur = 0;
        ctx.fillStyle = effectiveCardBg;
        ctx.strokeStyle = hexToRgba(effectiveAccent, 0.38);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x, startY, colW, availH, 18);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = effectiveAccent;
        ctx.fillRect(x, startY, colW, 8);
        ctx.textAlign = 'center';

        // Auto-fit metric value maximally inside colW - 36 & top 42% of colH
        let optValPx = Math.min(115, Math.round(availH * 0.32));
        for (let tryPx = optValPx; tryPx >= 28; tryPx -= 3) {
          ctx.font = `900 ${tryPx}px ${fontFamily}`;
          if (ctx.measureText(it.value || '—').width <= (colW - 32) * 0.9) {
            optValPx = tryPx;
            break;
          }
        }
        const valSize = Math.max(26, Math.min(175, Math.round(optValPx * mainScale)));
        ctx.font = `900 ${valSize}px ${fontFamily}`;
        const valY = startY + 22;
        ctx.fillText(it.value, x + colW / 2, valY);
        hitBoxes.push({
          id: `stats_val_${idx}`,
          label: `عدد/شاخص ${idx + 1}`,
          field: { kind: 'stats', key: 'itemValue', itemIdx: idx },
          x: x + 12,
          y: valY,
          w: colW - 24,
          h: Math.round(valSize * 1.25),
          multiline: false,
          align: 'center',
          fontPx: valSize,
          currentValue: it.value,
        });

        const lblStartY = valY + Math.round(valSize * 1.24);
        const lblLineH = Math.round(lblSize * 1.3);
        ctx.fillStyle = effectiveText;
        ctx.font = `700 ${lblSize}px ${fontFamily}`;
        const lblLines = wrapLinesRtl(ctx, it.label, colW - 24, 3);
        lblLines.forEach((l, li) => ctx.fillText(l, x + colW / 2, lblStartY + li * lblLineH));
        hitBoxes.push({
          id: `stats_lbl_${idx}`,
          label: `عنوان شاخص ${idx + 1}`,
          field: { kind: 'stats', key: 'itemLabel', itemIdx: idx },
          x: x + 12,
          y: lblStartY,
          w: colW - 24,
          h: Math.max(lblLineH, lblLines.length * lblLineH),
          multiline: false,
          align: 'center',
          fontPx: lblSize,
          currentValue: it.label,
        });

        if (it.note) {
          ctx.fillStyle = effectiveMuted;
          ctx.font = `500 ${noteSize}px ${fontFamily}`;
          const noteLineH = Math.round(noteSize * 1.28);
          const noteLines = wrapLinesRtl(ctx, it.note, colW - 24, 2);
          const noteStartY = Math.max(
            lblStartY + lblLines.length * lblLineH + 8,
            startY + availH - (noteLines.length * noteLineH + 14)
          );
          noteLines.forEach((l, li) => ctx.fillText(l, x + colW / 2, noteStartY + li * noteLineH));
          hitBoxes.push({
            id: `stats_note_${idx}`,
            label: `توضیح شاخص ${idx + 1}`,
            field: { kind: 'stats', key: 'itemNote', itemIdx: idx },
            x: x + 12,
            y: noteStartY,
            w: colW - 24,
            h: Math.max(noteLineH, noteLines.length * noteLineH),
            multiline: false,
            align: 'center',
            fontPx: noteSize,
            currentValue: it.note,
          });
        }
      });
    } else {
      const gap = 18;
      const rowH = Math.min(250, (availH - gap * Math.max(0, items.length - 1)) / Math.max(1, items.length));
      items.forEach((it, idx) => {
        const y = startY + idx * (rowH + gap);
        ctx.shadowBlur = 0;
        ctx.fillStyle = effectiveCardBg;
        ctx.strokeStyle = hexToRgba(effectiveAccent, 0.38);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(padX, y, contentW, rowH, 18);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = effectiveAccent;
        ctx.fillRect(W - padX - 10, y + 18, 10, rowH - 36);

        ctx.textAlign = 'right';
        let optValPx = Math.min(105, Math.round(rowH * 0.56));
        for (let tryPx = optValPx; tryPx >= 28; tryPx -= 3) {
          ctx.font = `900 ${tryPx}px ${fontFamily}`;
          if (ctx.measureText(it.value || '—').width <= contentW * 0.42) {
            optValPx = tryPx;
            break;
          }
        }
        const valSize = Math.max(26, Math.min(165, Math.round(optValPx * mainScale)));
        ctx.font = `900 ${valSize}px ${fontFamily}`;
        const valDrawY = y + Math.max(14, (rowH - valSize) / 2 - 4);
        ctx.fillText(it.value, W - padX - 32, valDrawY);

        const measuredValW = ctx.measureText(it.value).width;
        const textRightOffset = Math.min(contentW * 0.56, Math.max(280, measuredValW + 64));
        const textAvailW = Math.max(180, contentW - textRightOffset - 24);
        const textX = W - padX - textRightOffset;

        hitBoxes.push({
          id: `stats_val_${idx}`,
          label: `عدد/شاخص ${idx + 1}`,
          field: { kind: 'stats', key: 'itemValue', itemIdx: idx },
          x: W - padX - Math.min(contentW * 0.52, measuredValW + 50),
          y: y + 8,
          w: Math.min(contentW * 0.52, measuredValW + 40),
          h: rowH - 16,
          multiline: false,
          align: 'right',
          fontPx: valSize,
          currentValue: it.value,
        });

        ctx.fillStyle = effectiveText;
        ctx.font = `700 ${Math.min(72, Math.round(lblSize * 1.06))}px ${fontFamily}`;
        const rowLblLineH = Math.round(Math.min(72, lblSize * 1.06) * 1.3);
        const lblLines = wrapLinesRtl(ctx, it.label, textAvailW, 2);
        lblLines.forEach((l, li) => ctx.fillText(l, textX, y + 18 + li * rowLblLineH));
        hitBoxes.push({
          id: `stats_lbl_${idx}`,
          label: `عنوان شاخص ${idx + 1}`,
          field: { kind: 'stats', key: 'itemLabel', itemIdx: idx },
          x: padX + 16,
          y: y + 14,
          w: textAvailW,
          h: Math.max(rowLblLineH, lblLines.length * rowLblLineH),
          multiline: false,
          align: 'right',
          fontPx: lblSize,
          currentValue: it.label,
        });

        if (it.note) {
          ctx.fillStyle = effectiveMuted;
          ctx.font = `500 ${Math.min(54, Math.round(noteSize * 1.04))}px ${fontFamily}`;
          const noteY = Math.max(y + 22 + lblLines.length * rowLblLineH, y + rowH - noteSize - 20);
          ctx.fillText(it.note, textX, noteY);
          hitBoxes.push({
            id: `stats_note_${idx}`,
            label: `توضیح شاخص ${idx + 1}`,
            field: { kind: 'stats', key: 'itemNote', itemIdx: idx },
            x: padX + 16,
            y: noteY - 4,
            w: textAvailW,
            h: noteSize + 14,
            multiline: false,
            align: 'right',
            fontPx: noteSize,
            currentValue: it.note,
          });
        }
      });
    }

    if (footerLines.length) {
      ctx.fillStyle = effectiveMuted;
      ctx.textAlign = 'right';
      ctx.font = `600 ${footerSize}px ${fontFamily}`;
      const fLineH = Math.round(footerSize * 1.35);
      const fStart = H - footerLines.length * fLineH - 48;
      footerLines.forEach((ln, li) => ctx.fillText(ln, W - padX, fStart + li * fLineH));
      hitBoxes.push({
        id: 'stats_footer',
        label: 'پاورقی کارت',
        field: { kind: 'stats', key: 'footerNote' },
        x: padX,
        y: fStart - 4,
        w: contentW,
        h: footerLines.length * fLineH + 10,
        multiline: false,
        align: 'right',
        fontPx: footerSize,
        currentValue: snap.statsData.footerNote,
      });
    }
    ctx.restore();
  } else {
    // Timeline card
    ctx.save();
    ctx.fillStyle = effectiveText;
    ctx.textAlign = isCenterBody ? 'center' : 'right';
    ctx.textBaseline = 'top';
    if (hasPhoto) {
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 8;
    }

    let optHeadPx = isWide ? 64 : 72;
    for (let tryPx = optHeadPx; tryPx >= 26; tryPx -= 3) {
      ctx.font = `900 ${tryPx}px ${fontFamily}`;
      const testLines = wrapLinesRtl(ctx, snap.timelineData.headline, contentW, 99);
      const maxW = testLines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
      if (testLines.length <= 2 && maxW <= contentW * 0.94) {
        optHeadPx = tryPx;
        break;
      }
    }
    const headlineSize = Math.max(24, Math.min(155, Math.round(optHeadPx * mainScale)));
    const headlineLineH = Math.round(headlineSize * 1.28);
    const headStartY = badgeY + badgeH + 20;
    ctx.font = `900 ${headlineSize}px ${fontFamily}`;
    const hLines = wrapLinesRtl(ctx, snap.timelineData.headline, contentW, 2);
    const headDrawX = isCenterBody ? W / 2 : W - padX;
    hLines.forEach((l, i) => ctx.fillText(l, headDrawX, headStartY + i * headlineLineH));

    hitBoxes.push({
      id: 'timeline_headline',
      label: 'تیتر خط زمانی',
      field: { kind: 'timeline', key: 'headline' },
      x: padX,
      y: headStartY,
      w: contentW,
      h: Math.max(headlineLineH, hLines.length * headlineLineH),
      multiline: true,
      align: isCenterBody ? 'center' : 'right',
      fontPx: headlineSize,
      currentValue: snap.timelineData.headline,
    });

    const footerSize = Math.max(16, Math.min(56, Math.round(22 * subScale)));
    const footerLines = snap.timelineData.footerNote
      ? wrapLinesRtl(ctx, snap.timelineData.footerNote, contentW, 2)
      : [];
    const footerReserve = footerLines.length ? Math.round(footerLines.length * footerSize * 1.4 + 50) : 56;
    const startY = headStartY + Math.max(1, hLines.length) * headlineLineH + 18;
    const availH = Math.max(230, H - footerReserve - startY);

    const steps = snap.timelineData.steps.slice(0, 5);
    const stepGap = 14;
    const rowH = Math.min(220, (availH - stepGap * Math.max(0, steps.length - 1)) / Math.max(1, steps.length));
    const railX = W - padX - 24;

    if (steps.length > 1) {
      ctx.strokeStyle = hexToRgba(effectiveAccent, 0.55);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(railX, startY + 26);
      ctx.lineTo(railX, startY + (steps.length - 1) * (rowH + stepGap) + 26);
      ctx.stroke();
    }

    const stepBadgeSize = Math.max(15, Math.min(58, Math.round(21 * subScale)));
    const optStepTitle = Math.max(22, Math.min(52, Math.round(rowH * 0.28)));
    const stepTitleSize = Math.max(18, Math.min(96, Math.round(optStepTitle * mainScale)));
    const stepDetailSize = Math.max(14, Math.min(54, Math.round(20 * subScale)));

    steps.forEach((st, idx) => {
      const y = startY + idx * (rowH + stepGap);
      ctx.shadowBlur = 0;
      ctx.fillStyle = effectiveAccent;
      ctx.beginPath();
      ctx.arc(railX, y + 26, 13, 0, Math.PI * 2);
      ctx.fill();

      const boxX = padX;
      const boxW = contentW - 56;
      ctx.fillStyle = effectiveCardBg;
      ctx.strokeStyle = hexToRgba(effectiveAccent, 0.34);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(boxX, y, boxW, rowH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = effectiveAccent;
      ctx.textAlign = 'right';
      ctx.font = `800 ${stepBadgeSize}px ${fontFamily}`;
      const badgeLineY = y + 10;
      ctx.fillText(st.dateOrStep, boxX + boxW - 22, badgeLineY);
      hitBoxes.push({
        id: `tl_date_${idx}`,
        label: `تاریخ/گام ${idx + 1}`,
        field: { kind: 'timeline', key: 'stepDate', stepIdx: idx },
        x: boxX + 16,
        y: badgeLineY,
        w: boxW - 36,
        h: Math.round(stepBadgeSize * 1.3),
        multiline: false,
        align: 'right',
        fontPx: stepBadgeSize,
        currentValue: st.dateOrStep,
      });

      const titleY = badgeLineY + Math.round(stepBadgeSize * 1.24);
      ctx.fillStyle = effectiveText;
      ctx.font = `800 ${stepTitleSize}px ${fontFamily}`;
      const titleLines = wrapLinesRtl(ctx, st.title, boxW - 44, 1);
      if (titleLines[0]) ctx.fillText(titleLines[0], boxX + boxW - 22, titleY);
      hitBoxes.push({
        id: `tl_title_${idx}`,
        label: `عنوان مرحله ${idx + 1}`,
        field: { kind: 'timeline', key: 'stepTitle', stepIdx: idx },
        x: boxX + 16,
        y: titleY,
        w: boxW - 36,
        h: Math.round(stepTitleSize * 1.28),
        multiline: false,
        align: 'right',
        fontPx: stepTitleSize,
        currentValue: st.title,
      });

      const detailY = titleY + Math.round(stepTitleSize * 1.24);
      const detailLineH = Math.round(stepDetailSize * 1.28);
      const remH = y + rowH - detailY - 6;
      if (remH >= stepDetailSize) {
        const maxDLines = remH >= detailLineH * 2 ? 2 : 1;
        ctx.fillStyle = effectiveMuted;
        ctx.font = `500 ${stepDetailSize}px ${fontFamily}`;
        wrapLinesRtl(ctx, st.detail, boxW - 44, maxDLines).forEach((l, li) =>
          ctx.fillText(l, boxX + boxW - 22, detailY + li * detailLineH)
        );
        hitBoxes.push({
          id: `tl_detail_${idx}`,
          label: `توضیح مرحله ${idx + 1}`,
          field: { kind: 'timeline', key: 'stepDetail', stepIdx: idx },
          x: boxX + 16,
          y: detailY,
          w: boxW - 36,
          h: Math.max(detailLineH, remH),
          multiline: true,
          align: 'right',
          fontPx: stepDetailSize,
          currentValue: st.detail,
        });
      }
    });

    if (footerLines.length) {
      ctx.fillStyle = effectiveMuted;
      ctx.textAlign = 'right';
      ctx.font = `600 ${footerSize}px ${fontFamily}`;
      const fLineH = Math.round(footerSize * 1.35);
      const fStart = H - footerLines.length * fLineH - 48;
      footerLines.forEach((ln, li) => ctx.fillText(ln, W - padX, fStart + li * fLineH));
      hitBoxes.push({
        id: 'timeline_footer',
        label: 'پاورقی کارت',
        field: { kind: 'timeline', key: 'footerNote' },
        x: padX,
        y: fStart - 4,
        w: contentW,
        h: footerLines.length * fLineH + 10,
        multiline: false,
        align: 'right',
        fontPx: footerSize,
        currentValue: snap.timelineData.footerNote,
      });
    }
    ctx.restore();
  }

  return hitBoxes;
};

const renderSnapshotToDataUrl = async (
  snap: CardSnapshot,
  cachedUrl?: string,
  cachedImg?: HTMLImageElement | null
): Promise<string> => {
  let img: HTMLImageElement | null = null;
  if (snap.bgPhotoUrl) {
    if (cachedUrl === snap.bgPhotoUrl && cachedImg) {
      img = cachedImg;
    } else {
      img = await loadImageElement(snap.bgPhotoUrl);
    }
  }
  const offCanvas = document.createElement('canvas');
  renderCardToCanvas(offCanvas, snap, img);
  return offCanvas.toDataURL('image/png', 0.96);
};

const deriveDefaultTitleAndNarration = (snap: CardSnapshot): { title: string; narration: string } => {
  if (snap.cardKind === 'quote') {
    return {
      title: snap.quoteData.speakerName?.trim() || snap.quoteData.badge || 'کارت نقل‌قول',
      narration: snap.quoteData.quote?.trim() || '',
    };
  }
  if (snap.cardKind === 'stats') {
    const itemsText = snap.statsData.items
      .filter((it) => it.value || it.label)
      .map((it) => `${it.label}: ${it.value}`)
      .join('، ');
    return {
      title: snap.statsData.headline?.trim() || snap.statsData.badge || 'کارت آمار',
      narration: `${snap.statsData.headline?.trim() || ''}${itemsText ? `. ${itemsText}` : ''}`.trim(),
    };
  }
  const stepsText = snap.timelineData.steps
    .filter((st) => st.title)
    .map((st) => `${st.dateOrStep}؛ ${st.title}${st.detail ? `: ${st.detail}` : ''}`)
    .join('. ');
  return {
    title: snap.timelineData.headline?.trim() || snap.timelineData.badge || 'کارت خط زمانی',
    narration: `${snap.timelineData.headline?.trim() || ''}${stepsText ? `. ${stepsText}` : ''}`.trim(),
  };
};

export const InfographicCardPanel: React.FC<InfographicCardPanelProps> = ({
  newsInput,
  newsImagePreviewUrl,
  newsImageBase64,
  newsImageMime,
  activePersona,
  activeModel,
  resetSignal = 0,
  onRecordUsage,
  onSendCardToImageStudio,
  onSendCardToVideoMaker,
  onSendCardsBatchToVideoMaker,
  onNotify,
}) => {
  const [cardKind, setCardKind] = useState<CardKind>('quote');
  const [aspect, setAspect] = useState<CardAspect>('16:9');
  const [themeId, setThemeId] = useState<string>('midnight_gold');
  const [fontFamily, setFontFamily] = useState<string>("'Vazirmatn', Tahoma, sans-serif");
  const [mainFontScale, setMainFontScale] = useState<number>(DEFAULT_MAIN_FONT_SCALE);
  const [subFontScale, setSubFontScale] = useState<number>(DEFAULT_SUB_FONT_SCALE);
  const [textAlign, setTextAlign] = useState<'right' | 'center'>('right');
  const [hideQuoteMarks, setHideQuoteMarks] = useState<boolean>(false);
  const [brandHandle, setBrandHandle] = useState<string>('');
  const [bgPhotoUrl, setBgPhotoUrl] = useState<string>('');
  const [bgPhotoOpacity, setBgPhotoOpacity] = useState<number>(75);
  const [customBgColor, setCustomBgColor] = useState<string | null>(null);
  const [customTextColor, setCustomTextColor] = useState<string | null>(null);
  const [customAccentColor, setCustomAccentColor] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);

  // Direct on-canvas editing state
  const [canvasEditMode, setCanvasEditMode] = useState<boolean>(true);
  const [canvasHitBoxes, setCanvasHitBoxes] = useState<CanvasHitBox[]>([]);
  const [activeCanvasEdit, setActiveCanvasEdit] = useState<CanvasHitBox | null>(null);
  const [hoveredBoxId, setHoveredBoxId] = useState<string | null>(null);

  // Sequential Multi-Card Deck State
  const [seriesCount, setSeriesCount] = useState<number>(3);
  const [isGeneratingSeries, setIsGeneratingSeries] = useState<boolean>(false);
  const [isUpdatingQueueStyles, setIsUpdatingQueueStyles] = useState<boolean>(false);
  const [cardQueue, setCardQueue] = useState<QueuedInfographicCard[]>([]);
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);

  const [quoteData, setQuoteData] = useState<QuoteCardData>(() => cloneQuoteData(INITIAL_QUOTE_DATA));
  const [statsData, setStatsData] = useState<StatsCardData>(() => cloneStatsData(INITIAL_STATS_DATA));
  const [timelineData, setTimelineData] = useState<TimelineCardData>(() =>
    cloneTimelineData(INITIAL_TIMELINE_DATA)
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgUploadRef = useRef<HTMLInputElement | null>(null);
  const bgImgElementRef = useRef<HTMLImageElement | null>(null);
  const splitWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const isApplyingSnapshotRef = useRef<boolean>(false);

  const [canUndoCard, setCanUndoCard] = useState<boolean>(false);
  const [canRedoCard, setCanRedoCard] = useState<boolean>(false);
  const cardUndoStackRef = useRef<CardSnapshot[]>([]);
  const cardRedoStackRef = useRef<CardSnapshot[]>([]);
  const cardCommittedSnapRef = useRef<CardSnapshot | null>(null);
  const cardLatestSnapRef = useRef<CardSnapshot | null>(null);
  const cardHistoryTimerRef = useRef<number | null>(null);
  const isCardHistoryNavRef = useRef<boolean>(false);

  const getCurrentSnapshot = (): CardSnapshot => ({
    cardKind,
    aspect,
    themeId,
    fontFamily,
    mainFontScale,
    subFontScale,
    textAlign,
    hideQuoteMarks,
    brandHandle,
    bgPhotoUrl,
    bgPhotoOpacity,
    customBgColor,
    customTextColor,
    customAccentColor,
    quoteData: cloneQuoteData(quoteData),
    statsData: cloneStatsData(statsData),
    timelineData: cloneTimelineData(timelineData),
  });

  const currentSnapVal = getCurrentSnapshot();
  cardLatestSnapRef.current = currentSnapVal;
  if (!cardCommittedSnapRef.current) {
    cardCommittedSnapRef.current = currentSnapVal;
  }

  const syncCardHistoryFlags = () => {
    setCanUndoCard(cardUndoStackRef.current.length > 0 || cardHistoryTimerRef.current !== null);
    setCanRedoCard(cardRedoStackRef.current.length > 0);
  };

  useEffect(() => {
    const snap = cardLatestSnapRef.current;
    const prev = cardCommittedSnapRef.current;
    if (!snap || !prev) return;

    if (isCardHistoryNavRef.current) {
      isCardHistoryNavRef.current = false;
      cardCommittedSnapRef.current = snap;
      syncCardHistoryFlags();
      return;
    }

    const structural =
      prev.cardKind !== snap.cardKind ||
      prev.aspect !== snap.aspect ||
      prev.themeId !== snap.themeId ||
      prev.bgPhotoUrl !== snap.bgPhotoUrl;

    if (structural) {
      if (cardHistoryTimerRef.current !== null) {
        window.clearTimeout(cardHistoryTimerRef.current);
        cardHistoryTimerRef.current = null;
      }
      cardUndoStackRef.current.push(prev);
      if (cardUndoStackRef.current.length > 35) cardUndoStackRef.current.shift();
      cardRedoStackRef.current = [];
      cardCommittedSnapRef.current = snap;
      syncCardHistoryFlags();
      return;
    }

    const changed = JSON.stringify(prev) !== JSON.stringify(snap);
    if (!changed) return;

    if (cardHistoryTimerRef.current !== null) {
      window.clearTimeout(cardHistoryTimerRef.current);
    }
    cardHistoryTimerRef.current = window.setTimeout(() => {
      cardHistoryTimerRef.current = null;
      if (cardCommittedSnapRef.current && cardLatestSnapRef.current) {
        cardUndoStackRef.current.push(cardCommittedSnapRef.current);
        if (cardUndoStackRef.current.length > 35) cardUndoStackRef.current.shift();
        cardRedoStackRef.current = [];
        cardCommittedSnapRef.current = cardLatestSnapRef.current;
        syncCardHistoryFlags();
      }
    }, 550);
    setCanUndoCard(true);
  }, [
    cardKind,
    aspect,
    themeId,
    fontFamily,
    mainFontScale,
    subFontScale,
    textAlign,
    hideQuoteMarks,
    brandHandle,
    bgPhotoUrl,
    bgPhotoOpacity,
    customBgColor,
    customTextColor,
    customAccentColor,
    quoteData,
    statsData,
    timelineData,
  ]);

  const applySnapshotToEditor = (snap: CardSnapshot) => {
    isApplyingSnapshotRef.current = true;
    setCardKind(snap.cardKind);
    setAspect(snap.aspect);
    setThemeId(snap.themeId);
    setFontFamily(snap.fontFamily);
    setMainFontScale(snap.mainFontScale);
    setSubFontScale(snap.subFontScale);
    setTextAlign(snap.textAlign || 'right');
    setHideQuoteMarks(Boolean(snap.hideQuoteMarks));
    setBrandHandle(snap.brandHandle);
    setBgPhotoUrl(snap.bgPhotoUrl);
    setBgPhotoOpacity(snap.bgPhotoOpacity);
    setCustomBgColor(snap.customBgColor);
    setCustomTextColor(snap.customTextColor);
    setCustomAccentColor(snap.customAccentColor);
    setQuoteData(cloneQuoteData(snap.quoteData));
    setStatsData(cloneStatsData(snap.statsData));
    setTimelineData(cloneTimelineData(snap.timelineData));
  };

  const handleCardUndo = () => {
    if (cardHistoryTimerRef.current !== null) {
      window.clearTimeout(cardHistoryTimerRef.current);
      cardHistoryTimerRef.current = null;
      if (cardLatestSnapRef.current && cardCommittedSnapRef.current) {
        cardRedoStackRef.current.push(cardLatestSnapRef.current);
        isCardHistoryNavRef.current = true;
        applySnapshotToEditor(cardCommittedSnapRef.current);
      }
      return;
    }
    if (!cardUndoStackRef.current.length || !cardLatestSnapRef.current) return;
    const prevSnap = cardUndoStackRef.current.pop()!;
    cardRedoStackRef.current.push(cardLatestSnapRef.current);
    isCardHistoryNavRef.current = true;
    applySnapshotToEditor(prevSnap);
  };

  const handleCardRedo = () => {
    if (cardHistoryTimerRef.current !== null) {
      window.clearTimeout(cardHistoryTimerRef.current);
      cardHistoryTimerRef.current = null;
    }
    if (!cardRedoStackRef.current.length || !cardLatestSnapRef.current) return;
    const nextSnap = cardRedoStackRef.current.pop()!;
    cardUndoStackRef.current.push(cardLatestSnapRef.current);
    if (cardUndoStackRef.current.length > 35) cardUndoStackRef.current.shift();
    isCardHistoryNavRef.current = true;
    applySnapshotToEditor(nextSnap);
  };

  const resetCardPanel = (showNotice = true) => {
    setCardKind('quote');
    setAspect('16:9');
    setThemeId('midnight_gold');
    setFontFamily("'Vazirmatn', Tahoma, sans-serif");
    setMainFontScale(DEFAULT_MAIN_FONT_SCALE);
    setSubFontScale(DEFAULT_SUB_FONT_SCALE);
    setTextAlign('right');
    setHideQuoteMarks(false);
    setBrandHandle('');
    setBgPhotoUrl('');
    bgImgElementRef.current = null;
    setBgPhotoOpacity(75);
    setCustomBgColor(null);
    setCustomTextColor(null);
    setCustomAccentColor(null);
    setQuoteData(cloneQuoteData(INITIAL_QUOTE_DATA));
    setStatsData(cloneStatsData(INITIAL_STATS_DATA));
    setTimelineData(cloneTimelineData(INITIAL_TIMELINE_DATA));
    setCardQueue([]);
    setEditingQueueId(null);
    setActiveCanvasEdit(null);
    if (showNotice) {
      onNotify('🧹 پنل کارت‌ساز فوری و صف کارت‌ها با موفقیت ریست شد.');
    }
  };

  useEffect(() => {
    if (resetSignal > 0) {
      resetCardPanel(false);
    }
  }, [resetSignal]);

  const drawCardCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const boxes = renderCardToCanvas(canvas, getCurrentSnapshot(), bgImgElementRef.current);
    setCanvasHitBoxes(boxes);
  };

  useEffect(() => {
    document.fonts?.ready?.then(() => {
      drawCardCanvas();
    });
  }, []);

  useEffect(() => {
    if (!bgPhotoUrl) {
      bgImgElementRef.current = null;
      drawCardCanvas();
      return;
    }
    const img = new Image();
    img.onload = () => {
      bgImgElementRef.current = img;
      drawCardCanvas();
    };
    img.src = bgPhotoUrl;
  }, [bgPhotoUrl]);

  useEffect(() => {
    drawCardCanvas();

    if (isApplyingSnapshotRef.current) {
      isApplyingSnapshotRef.current = false;
      return;
    }

    if (!editingQueueId) return;

    const timer = window.setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const snap = getCurrentSnapshot();
      renderCardToCanvas(canvas, snap, bgImgElementRef.current);
      const dataUrl = canvas.toDataURL('image/png', 0.96);
      const derived = deriveDefaultTitleAndNarration(snap);

      setCardQueue((prev) =>
        prev.map((item) =>
          item.id === editingQueueId
            ? {
                ...item,
                snapshot: snap,
                title: item.hasCustomTitle ? item.title : derived.title,
                imageDataUrl: dataUrl,
              }
            : item
        )
      );
    }, 180);

    return () => window.clearTimeout(timer);
  }, [
    editingQueueId,
    cardKind,
    aspect,
    themeId,
    fontFamily,
    mainFontScale,
    subFontScale,
    textAlign,
    hideQuoteMarks,
    brandHandle,
    bgPhotoOpacity,
    customBgColor,
    customTextColor,
    customAccentColor,
    quoteData,
    statsData,
    timelineData,
  ]);

  const handleAutoDesignCard = async () => {
    if (!newsInput.trim() && !newsImageBase64) {
      onNotify('لطفاً ابتدا متن یا تصویر خبر را در «ورودی خبر» وارد کنید.');
      return;
    }
    setIsGenerating(true);
    try {
      const schemaByKind =
        cardKind === 'quote'
          ? '{"badge":"برچسب کوتاه ۲-۳ کلمه‌ای مثل نقل‌قول ویژه یا موضع رسمی","quote":"دقیق‌ترین جمله کلیدی یا نقل‌قول برگرفته از خبر (حداکثر ۲۲۰ کاراکتر، بدون تحریف)","speakerName":"نام کامل گوینده یا نهاد","speakerRole":"سمت یا توضیح کوتاه گوینده","sourceNote":"منبع و تاریخ کوتاه برگرفته از خبر"}'
          : cardKind === 'stats'
            ? '{"badge":"برچسب آمار/مقایسه","headline":"تیتر جذاب و کوتاه گزارش آماری (حداکثر ۱۰ کلمه)","items":[{"value":"عدد یا درصد برجسته","label":"تیتر شاخص","note":"توضیح ۱ خطی"},{"value":"عدد دوم","label":"شاخص دوم","note":"توضیح"},{"value":"عدد سوم","label":"شاخص سوم","note":"توضیح"}],"footerNote":"جمع‌بندی یا منبع داده در ۱ جمله کوتاه"}'
            : '{"badge":"خط زمانی خبر","headline":"تیتر اصلی خط زمانی (حداکثر ۱۰ کلمه)","steps":[{"dateOrStep":"تاریخ یا مرحله ۱","title":"عنوان کوتاه مرحله","detail":"شرح دقیق و مستند ۱ جمله‌ای"}],"footerNote":"توضیح پایانی کوتاه"}';

      const prompt = `You are a senior Persian Infographics & Editorial Designer (${activePersona.name} / ${activePersona.tone}).
Analyze the news text/image below and design a high-impact, 100% factual Persian "${cardKind}" graphic card strictly grounded in the facts provided (NEVER fabricate statistics, quotes, or dates).
If it is a quote card, use exact wording from the input when quoting directly.
Return STRICTLY valid JSON matching this schema:
${schemaByKind}

Input News:
${newsInput.trim() || 'تصویر خبر ضمیمه شده است.'}`;

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [{ text: prompt }];
      if (newsImageBase64) {
        parts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
      }

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeModel,
        responseMimeType: 'application/json',
        parts,
      });

      onRecordUsage(1, res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 600, 'gemini');
      const parsed = safeParseAiJsonObject(res.text);

      if (cardKind === 'quote') {
        setQuoteData({
          badge: String(parsed?.badge || 'نقل‌قول کلیدی'),
          quote: String(parsed?.quote || '').trim(),
          speakerName: String(parsed?.speakerName || 'منبع خبر').trim(),
          speakerRole: String(parsed?.speakerRole || '').trim(),
          sourceNote: String(parsed?.sourceNote || '').trim(),
        });
      } else if (cardKind === 'stats') {
        const items =
          Array.isArray(parsed?.items) && parsed.items.length
            ? parsed.items.slice(0, 4).map((it: any) => ({
                value: String(it?.value || '—'),
                label: String(it?.label || ''),
                note: String(it?.note || ''),
              }))
            : statsData.items;
        setStatsData({
          badge: String(parsed?.badge || 'آمار و مقایسه'),
          headline: String(parsed?.headline || 'آمار کلیدی خبر'),
          items,
          footerNote: String(parsed?.footerNote || ''),
        });
      } else {
        const steps =
          Array.isArray(parsed?.steps) && parsed.steps.length
            ? parsed.steps.slice(0, 5).map((st: any) => ({
                dateOrStep: String(st?.dateOrStep || 'مرحله'),
                title: String(st?.title || ''),
                detail: String(st?.detail || ''),
              }))
            : timelineData.steps;
        setTimelineData({
          badge: String(parsed?.badge || 'خط زمانی رویداد'),
          headline: String(parsed?.headline || 'روند رویداد'),
          steps,
          footerNote: String(parsed?.footerNote || ''),
        });
      }
      onNotify('✅ کارت گرافیکی از متن خبر طراحی و رندر شد — می‌توانید سایز فونت را تغییر دهید یا آن را به صف ویدیو اضافه کنید.');
    } catch (err: any) {
      onNotify(`خطا در طراحی خودکار کارت: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateMultiCardSeries = async () => {
    if (!newsInput.trim() && !newsImageBase64) {
      onNotify('لطفاً ابتدا متن یا تصویر خبر را در «ورودی خبر» وارد کنید.');
      return;
    }
    const targetKind: CardKind = cardKind;
    const kindNameFa =
      targetKind === 'quote'
        ? 'نقل‌قول رسمی (quote)'
        : targetKind === 'stats'
          ? 'آمار و مقایسه (stats)'
          : 'خط زمانی رویداد (timeline)';

    const schemaItemForKind =
      targetKind === 'quote'
        ? `{
      "cardKind": "quote",
      "title": "Short distinct Persian topic title (3-6 words, NEVER write بخش/قسمت/پارت)",
      "narration": "Natural spoken Iranian Persian voiceover for THIS specific segment only (1-2 crisp sentences)",
      "quoteData": {
        "badge": "Short 2-3 word Persian topic badge (e.g. موضع رسمی / گزارش میدانی — NEVER write بخش یا شماره)",
        "quote": "Distinct key statement, fact, or quote extracted ONLY from this card's assigned segment of the news (max 210 chars)",
        "speakerName": "Speaker / Institution / Section subject name",
        "speakerRole": "Official role or short context",
        "sourceNote": "Source or section context"
      }
    }`
        : targetKind === 'stats'
          ? `{
      "cardKind": "stats",
      "title": "Short distinct Persian card title (3-6 words)",
      "narration": "Natural spoken Iranian Persian voiceover for THIS specific segment only (1-2 crisp sentences)",
      "statsData": {
        "badge": "Short 2-3 word Persian badge for this specific section",
        "headline": "Distinct Persian headline summarizing ONLY this section's figures or facts (max 10 words)",
        "items": [
          { "value": "Number/Metric/Keyword", "label": "Short metric label", "note": "1-line context" },
          { "value": "Number/Metric/Keyword 2", "label": "Short metric label 2", "note": "1-line context" }
        ],
        "footerNote": "Short 1-sentence takeaway or source note for this section"
      }
    }`
          : `{
      "cardKind": "timeline",
      "title": "Short distinct Persian card title (3-6 words)",
      "narration": "Natural spoken Iranian Persian voiceover for THIS specific segment only (1-2 crisp sentences)",
      "timelineData": {
        "badge": "Short 2-3 word Persian badge for this stage/part",
        "headline": "Distinct Persian headline for THIS chronological stage or section (max 10 words)",
        "steps": [
          { "dateOrStep": "Date or step", "title": "Short event title", "detail": "Concise 1-sentence factual detail" },
          { "dateOrStep": "Date or step 2", "title": "Short event title 2", "detail": "Concise 1-sentence factual detail" }
        ],
        "footerNote": "Short closing note for this section"
      }
    }`;

    setIsGeneratingSeries(true);
    try {
      const prompt = `You are a senior Persian Infographics & Social Video Storyboard Designer (${activePersona.name} / ${activePersona.tone}).
Read the ENTIRE news text below from the VERY FIRST word to the VERY LAST word.
Your task is to divide the full news text into EXACTLY ${seriesCount} SEQUENTIAL, NON-OVERLAPPING chapters/cards for a multi-slide video.

CRITICAL RULES (MUST OBEY ALL):
1. STRICT CARD MODEL LOCK: ALL ${seriesCount} cards MUST strictly be of type "${kindNameFa}" ("cardKind": "${targetKind}"). NEVER generate any other cardKind!
2. FULL TEXT COVERAGE & ZERO REPETITION:
   - Partition the entire news text from beginning to end across the ${seriesCount} cards:
     * Card 1 covers the opening part / first main points of the text.
     * Middle cards (Card 2 .. ${Math.max(2, seriesCount - 1)}) each cover a SUBSEQUENT, completely different paragraph, aspect, comparison, reaction, or detail from the body of the text.
     * Card ${seriesCount} covers the later developments, consequences, reactions, or closing points at the end of the text.
   - NEVER repeat the same sentence, quote, statistic, headline, or event across two cards! Every single card MUST present fresh, non-overlapping information from its own part of the input news.
3. Strictly ground EVERY number, quote, name, and date in the input news — NEVER invent facts.
4. Write all text strictly in fluent Iranian Persian (فارسی).

Return STRICTLY valid JSON matching:
{
  "cards": [
    ${schemaItemForKind}
  ]
}
Include EXACTLY ${seriesCount} items in "cards", each strictly using "${targetKind}".

Full Input News:
${newsInput.trim().slice(0, 8000) || 'تصویر خبر ضمیمه شده است.'}`;

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [{ text: prompt }];
      if (newsImageBase64) {
        parts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
      }

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeModel,
        responseMimeType: 'application/json',
        parts,
      });

      onRecordUsage(1, res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 1100, 'gemini');
      const parsed = safeParseAiJsonObject<{ cards?: any[] }>(res.text);
      const rawCards = Array.isArray(parsed?.cards) ? parsed.cards.slice(0, 6) : [];
      if (!rawCards.length) {
        throw new Error('هوش مصنوعی نتوانست سری کارت‌ها را ساختاردهی کند.');
      }

      const baseStyle = getCurrentSnapshot();
      const builtCards: QueuedInfographicCard[] = [];

      for (let i = 0; i < rawCards.length; i++) {
        const rc = rawCards[i];
        const kind: CardKind = targetKind;
        const topicFb = inferTopicBadgeFallback(String(rc?.quoteData?.quote || rc?.narration || ''), i);

        const snap: CardSnapshot = {
          ...baseStyle,
          cardKind: kind,
          quoteData:
            kind === 'quote'
              ? {
                  badge: stripPartReferences(String(rc?.quoteData?.badge || ''), topicFb),
                  quote: String(rc?.quoteData?.quote || rc?.narration || rc?.title || '').trim(),
                  speakerName: stripPartReferences(String(rc?.quoteData?.speakerName || rc?.title || ''), 'چکیده خبر'),
                  speakerRole: String(rc?.quoteData?.speakerRole || '').trim(),
                  sourceNote: String(rc?.quoteData?.sourceNote || '').trim(),
                }
              : cloneQuoteData(INITIAL_QUOTE_DATA),
          statsData:
            kind === 'stats'
              ? {
                  badge: stripPartReferences(String(rc?.statsData?.badge || ''), topicFb),
                  headline: String(rc?.statsData?.headline || rc?.title || 'شاخص‌های کلیدی خبر').trim(),
                  items:
                    Array.isArray(rc?.statsData?.items) && rc.statsData.items.length
                      ? rc.statsData.items.slice(0, 4).map((it: any) => ({
                          value: String(it?.value || '—'),
                          label: String(it?.label || ''),
                          note: String(it?.note || ''),
                        }))
                      : cloneStatsData(INITIAL_STATS_DATA).items,
                  footerNote: String(rc?.statsData?.footerNote || '').trim(),
                }
              : cloneStatsData(INITIAL_STATS_DATA),
          timelineData:
            kind === 'timeline'
              ? {
                  badge: stripPartReferences(String(rc?.timelineData?.badge || ''), topicFb),
                  headline: String(rc?.timelineData?.headline || rc?.title || 'روند تحولات رویداد').trim(),
                  steps:
                    Array.isArray(rc?.timelineData?.steps) && rc.timelineData.steps.length
                      ? rc.timelineData.steps.slice(0, 5).map((st: any) => ({
                          dateOrStep: String(st?.dateOrStep || 'مرحله'),
                          title: String(st?.title || ''),
                          detail: String(st?.detail || ''),
                        }))
                      : cloneTimelineData(INITIAL_TIMELINE_DATA).steps,
                  footerNote: String(rc?.timelineData?.footerNote || '').trim(),
                }
              : cloneTimelineData(INITIAL_TIMELINE_DATA),
        };

        const defaults = deriveDefaultTitleAndNarration(snap);
        const imageDataUrl = await renderSnapshotToDataUrl(snap, bgPhotoUrl, bgImgElementRef.current);

        builtCards.push({
          id: `card_q_${Date.now()}_${i}`,
          snapshot: snap,
          title: stripPartReferences(String(rc?.title || ''), defaults.title),
          narration: String(rc?.narration || defaults.narration).trim(),
          imageDataUrl,
          hasCustomTitle: Boolean(rc?.title),
        });
      }

      setCardQueue((prev) => [...prev, ...builtCards]);
      if (builtCards[0]) {
        applySnapshotToEditor(builtCards[0].snapshot);
        setEditingQueueId(builtCards[0].id);
      }
      const kindBadgeFa =
        targetKind === 'quote' ? 'نقل‌قول رسمی' : targetKind === 'stats' ? 'آمار و مقایسه' : 'خط زمانی';
      onNotify(`🪄 ${builtCards.length} کارت متوالی (همه از نوع «${kindBadgeFa}») از کل خبر ساخته شد و زیر بوم آماده ویرایش است!`);
    } catch (err: any) {
      onNotify(`❌ خطا در تولید سری کارت‌ها: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingSeries(false);
    }
  };

  const extractMetadataForVerbatimChunks = async (
    fullNews: string,
    chunks: string[]
  ): Promise<
    Array<{ title: string; badge: string; speakerName: string; speakerRole: string; sourceNote: string }>
  > => {
    const heuristics = chunks.map((chunk, idx) => {
      const sp = inferSpeakerFallback(chunk, fullNews);
      const badge = inferTopicBadgeFallback(chunk, idx);
      return {
        title: badge,
        badge,
        speakerName: sp.speakerName,
        speakerRole: sp.speakerRole,
        sourceNote: sp.sourceNote,
      };
    });

    try {
      const prompt = `You are a Persian news desk editor (${activePersona.name} / ${activePersona.tone}).
Below is a news article split into ${chunks.length} verbatim text chunks.
For EACH chunk, fill concise, accurate Persian metadata strictly grounded in that chunk and the overall news context.

CRITICAL STRICT RULES:
1. NEVER use words like "بخش", "بخش اول", "بخش دوم", "قسمت", "پارت", "کارت", "اسلاید", or section/card numbers ANYWHERE in badge, title, speakerName, speakerRole, or sourceNote!
2. Choose a natural, news-relevant topic label for "badge" (2-4 Persian words reflecting what that specific chunk is about, e.g., "موضع رسمی", "جزئیات اقتصادی", "واکنش منطقه‌ای", "گزارش حقوقی", "آمار رسمی").
3. For "speakerName": extract the actual person, official, institution, or central entity/subject discussed in that chunk.
4. For "speakerRole": extract the official title, position, or concise editorial context of that entity/topic.
5. For "sourceNote": extract the news source, agency, date, city, or documentary note mentioned in the news (concise, 3-7 words).
6. Return STRICTLY valid JSON:
{
  "cards": [
    {
      "title": "Short 3-5 word topic title in Persian (NO part words)",
      "badge": "2-4 word topic badge in Persian (NO part words)",
      "speakerName": "Speaker, entity, or topic subject",
      "speakerRole": "Official title or concise role/context",
      "sourceNote": "Source, date, or brief documentary note"
    }
  ]
}
Include EXACTLY ${chunks.length} items matching indices 0..${chunks.length - 1}.

Full News Context:
${fullNews.slice(0, 4500)}

Chunks:
${chunks.map((c, idx) => `[${idx}]: ${c}`).join('\n---\n')}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeModel,
        responseMimeType: 'application/json',
        parts: [{ text: prompt }],
      });
      onRecordUsage(1, res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 500, 'gemini');
      const parsed = safeParseAiJsonObject<{ cards?: any[] }>(res.text);
      const aiCards = Array.isArray(parsed?.cards) ? parsed.cards : [];

      return chunks.map((_, idx) => {
        const aiItem = aiCards[idx] || {};
        const fb = heuristics[idx];
        const cleanBadge = stripPartReferences(String(aiItem?.badge || ''), fb.badge);
        const cleanTitle = stripPartReferences(String(aiItem?.title || ''), cleanBadge);
        const cleanSpeaker = stripPartReferences(String(aiItem?.speakerName || ''), fb.speakerName);
        const cleanRole = stripPartReferences(String(aiItem?.speakerRole || ''), fb.speakerRole);
        const cleanNote = stripPartReferences(String(aiItem?.sourceNote || ''), fb.sourceNote);
        return {
          title: cleanTitle,
          badge: cleanBadge,
          speakerName: cleanSpeaker,
          speakerRole: cleanRole,
          sourceNote: cleanNote,
        };
      });
    } catch {
      return heuristics;
    }
  };

  const handleApplyVerbatimNewsToSingleCard = async () => {
    const clean = newsInput.trim();
    if (!clean) {
      onNotify('لطفاً ابتدا متن خبر را در «ورودی خبر» وارد کنید.');
      return;
    }
    setCardKind('quote');
    setTextAlign('center');
    setHideQuoteMarks(true);
    const fb = inferSpeakerFallback(clean, clean);
    const fbBadge = inferTopicBadgeFallback(clean, 0);
    setQuoteData({
      badge: fbBadge,
      quote: clean,
      speakerName: fb.speakerName,
      speakerRole: fb.speakerRole,
      sourceNote: fb.sourceNote,
    });

    setIsGenerating(true);
    try {
      const [meta] = await extractMetadataForVerbatimChunks(clean, [clean]);
      if (meta) {
        setQuoteData((prev) => ({
          ...prev,
          badge: meta.badge,
          speakerName: meta.speakerName,
          speakerRole: meta.speakerRole,
          sourceNote: meta.sourceNote,
        }));
      }
      onNotify('📋 متن کامل خبر بدون تغییر در مرکز کارت قرار گرفت و برچسب و مشخصات گوینده/منبع پر شد.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateVerbatimSeriesFromNews = async () => {
    const clean = newsInput.trim();
    if (!clean) {
      onNotify('لطفاً ابتدا متن خبر را در «ورودی خبر» وارد کنید.');
      return;
    }
    const chunks = splitVerbatimNewsChunks(clean, seriesCount);
    if (!chunks.length) return;

    setIsGeneratingSeries(true);
    try {
      const metadataList = await extractMetadataForVerbatimChunks(clean, chunks);
      const baseStyle = getCurrentSnapshot();
      const builtCards: QueuedInfographicCard[] = [];

      for (let i = 0; i < chunks.length; i++) {
        const chunkText = chunks[i];
        const meta = metadataList[i];
        const snap: CardSnapshot = {
          ...baseStyle,
          cardKind: 'quote',
          textAlign: 'center',
          hideQuoteMarks: true,
          quoteData: {
            badge: meta.badge,
            quote: chunkText,
            speakerName: meta.speakerName,
            speakerRole: meta.speakerRole,
            sourceNote: meta.sourceNote,
          },
        };
        const imageDataUrl = await renderSnapshotToDataUrl(snap, bgPhotoUrl, bgImgElementRef.current);
        builtCards.push({
          id: `card_v_${Date.now()}_${i}`,
          snapshot: snap,
          title: meta.title || meta.badge,
          narration: chunkText,
          imageDataUrl,
          hasCustomTitle: true,
        });
      }

      setCardQueue((prev) => [...prev, ...builtCards]);
      if (builtCards[0]) {
        applySnapshotToEditor(builtCards[0].snapshot);
        setEditingQueueId(builtCards[0].id);
      }
      onNotify(`📋 عین متن خبر بدون تغییر به ${builtCards.length.toLocaleString('fa-IR')} کارت با برچسب، گوینده، سمت و یادداشت خودکار تبدیل شد!`);
    } finally {
      setIsGeneratingSeries(false);
    }
  };

  const commitActiveEditedCardNow = () => {
    if (!editingQueueId) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const snap = getCurrentSnapshot();
    renderCardToCanvas(canvas, snap, bgImgElementRef.current);
    const dataUrl = canvas.toDataURL('image/png', 0.96);
    const defaults = deriveDefaultTitleAndNarration(snap);
    setCardQueue((prev) =>
      prev.map((item) =>
        item.id === editingQueueId
          ? {
              ...item,
              snapshot: snap,
              title: item.hasCustomTitle ? item.title : defaults.title,
              narration: item.narration.trim() || defaults.narration,
              imageDataUrl: dataUrl,
            }
          : item
      )
    );
  };

  const handleSelectQueueCardForEdit = (item: QueuedInfographicCard, index: number, scrollIntoView = false) => {
    if (editingQueueId && editingQueueId !== item.id) {
      commitActiveEditedCardNow();
    }
    applySnapshotToEditor(item.snapshot);
    setEditingQueueId(item.id);
    if (scrollIntoView) {
      splitWorkspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    onNotify(`✏️ کارت ${(index + 1).toLocaleString('fa-IR')} روی بوم اصلی بارگذاری شد (تغییرات خودکار ذخیره می‌شوند).`);
  };

  const handlePushQueueTextToCardVisual = async (item: QueuedInfographicCard) => {
    const nextSnap: CardSnapshot = {
      ...item.snapshot,
      quoteData: cloneQuoteData(item.snapshot.quoteData),
      statsData: cloneStatsData(item.snapshot.statsData),
      timelineData: cloneTimelineData(item.snapshot.timelineData),
    };
    const newMainText = item.narration.trim();
    const newTitleText = item.title.trim();

    if (nextSnap.cardKind === 'quote') {
      if (newMainText) nextSnap.quoteData.quote = newMainText;
      if (newTitleText) nextSnap.quoteData.speakerName = newTitleText;
    } else if (nextSnap.cardKind === 'stats') {
      if (newTitleText) nextSnap.statsData.headline = newTitleText;
      else if (newMainText) nextSnap.statsData.headline = newMainText;
      if (newMainText && newTitleText) nextSnap.statsData.footerNote = newMainText.slice(0, 95);
    } else {
      if (newTitleText) nextSnap.timelineData.headline = newTitleText;
      else if (newMainText) nextSnap.timelineData.headline = newMainText;
      if (newMainText && newTitleText) nextSnap.timelineData.footerNote = newMainText.slice(0, 95);
    }

    const updatedUrl = await renderSnapshotToDataUrl(nextSnap, bgPhotoUrl, bgImgElementRef.current);
    setCardQueue((prev) =>
      prev.map((c) => (c.id === item.id ? { ...c, snapshot: nextSnap, imageDataUrl: updatedUrl } : c))
    );
    if (editingQueueId === item.id) {
      applySnapshotToEditor(nextSnap);
    }
    onNotify('✅ نوشته این کارت روی تصویر و پیش‌نمایش بوم اعمال شد.');
  };

  const handleAddCurrentCardToQueue = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawCardCanvas();
    const snap = getCurrentSnapshot();
    const defaults = deriveDefaultTitleAndNarration(snap);
    const dataUrl = canvas.toDataURL('image/png', 0.96);

    const newItem: QueuedInfographicCard = {
      id: `card_q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      snapshot: snap,
      title: defaults.title,
      narration: defaults.narration,
      imageDataUrl: dataUrl,
    };

    setCardQueue((prev) => [...prev, newItem]);
    setEditingQueueId(newItem.id);
    onNotify(`➕ کارت شماره ${(cardQueue.length + 1).toLocaleString('fa-IR')} به صف اضافه و روی بوم فعال شد.`);
  };

  const handleSaveEditedQueueCard = () => {
    if (!editingQueueId) return;
    commitActiveEditedCardNow();
    setEditingQueueId(null);
    onNotify('💾 تغییرات کارت با موفقیت در صف ثبت شد.');
  };

  const handleClearTextsForNextCard = () => {
    setEditingQueueId(null);
    if (cardKind === 'quote') {
      setQuoteData({
        badge: quoteData.badge || 'نقل‌قول بعدی',
        quote: '',
        speakerName: '',
        speakerRole: '',
        sourceNote: quoteData.sourceNote || '',
      });
    } else if (cardKind === 'stats') {
      setStatsData({
        badge: statsData.badge || 'آمار بعدی',
        headline: '',
        items: [
          { value: '', label: '', note: '' },
          { value: '', label: '', note: '' },
          { value: '', label: '', note: '' },
        ],
        footerNote: statsData.footerNote || '',
      });
    } else {
      setTimelineData({
        badge: timelineData.badge || 'گام‌های بعدی',
        headline: '',
        steps: [
          { dateOrStep: 'گام ۱', title: '', detail: '' },
          { dateOrStep: 'گام ۲', title: '', detail: '' },
          { dateOrStep: 'گام ۳', title: '', detail: '' },
        ],
        footerNote: timelineData.footerNote || '',
      });
    }
    onNotify('🆕 فیلدهای متنی برای کارت جدید آماده شدند (تم، فونت و سایز فعلی حفظ شد).');
  };

  const handleApplyCurrentStyleToQueue = async () => {
    if (!cardQueue.length) return;
    setIsUpdatingQueueStyles(true);
    try {
      const updated: QueuedInfographicCard[] = [];
      for (const item of cardQueue) {
        const mergedSnap: CardSnapshot = {
          ...item.snapshot,
          aspect,
          themeId,
          fontFamily,
          mainFontScale,
          subFontScale,
          textAlign,
          hideQuoteMarks,
          brandHandle,
          bgPhotoUrl,
          bgPhotoOpacity,
          customBgColor,
          customTextColor,
          customAccentColor,
        };
        const imageDataUrl = await renderSnapshotToDataUrl(mergedSnap, bgPhotoUrl, bgImgElementRef.current);
        updated.push({ ...item, snapshot: mergedSnap, imageDataUrl });
      }
      setCardQueue(updated);
      onNotify(`🎨 استایل و سایز فونت فعلی روی تمام ${updated.length} کارت داخل صف اعمال شد.`);
    } finally {
      setIsUpdatingQueueStyles(false);
    }
  };

  const handleMoveQueueItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= cardQueue.length) return;
    setCardQueue((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleRemoveQueueItem = (id: string) => {
    setCardQueue((prev) => prev.filter((c) => c.id !== id));
    if (editingQueueId === id) setEditingQueueId(null);
  };

  const handleDuplicateQueueItem = (item: QueuedInfographicCard) => {
    const copy: QueuedInfographicCard = {
      ...item,
      id: `card_q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      snapshot: {
        ...item.snapshot,
        quoteData: cloneQuoteData(item.snapshot.quoteData),
        statsData: cloneStatsData(item.snapshot.statsData),
        timelineData: cloneTimelineData(item.snapshot.timelineData),
      },
    };
    setCardQueue((prev) => [...prev, copy]);
    onNotify('📑 یک نسخه کپی از کارت به انتهای صف اضافه شد.');
  };

  const handleDownloadAllQueuedCards = () => {
    if (!cardQueue.length) return;
    cardQueue.forEach((item, idx) => {
      setTimeout(() => {
        const a = document.createElement('a');
        a.href = item.imageDataUrl;
        a.download = `infographic_card_${idx + 1}_${item.snapshot.cardKind}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }, idx * 180);
    });
    onNotify(`📥 دانلود ${cardQueue.length} کارت آغاز شد.`);
  };

  const handleSendQueueToVideoMaker = () => {
    if (!cardQueue.length) {
      onNotify('صف کارت‌ها خالی است! ابتدا یک یا چند کارت را به صف اضافه کنید یا سری خودکار بسازید.');
      return;
    }
    const baseTs = Date.now();
    const scenes: IncomingVideoScenePayload[] = cardQueue.map((c, idx) => ({
      id: baseTs + idx,
      imageDataUrl: c.imageDataUrl,
      title: c.title || `کارت ${idx + 1}`,
      narration: c.narration || c.title,
    }));
    onSendCardsBatchToVideoMaker(scenes);
  };

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawCardCanvas();
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png', 1.0);
    a.download = `infographic_${cardKind}_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleUploadBgPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setBgPhotoUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const approxQuotePx = Math.round((aspect === '16:9' ? 44 : 50) * (mainFontScale / 100));
  const activeQueueIndex = editingQueueId ? cardQueue.findIndex((c) => c.id === editingQueueId) : -1;
  const activeQueueItem = activeQueueIndex >= 0 ? cardQueue[activeQueueIndex] : null;
  const selectedKindLabel =
    cardKind === 'quote' ? 'نقل‌قول رسمی' : cardKind === 'stats' ? 'آمار و مقایسه' : 'خط زمانی';

  return (
    <div className="infographic-panel-wrap">
      <div className="card-header-flex" style={{ marginBottom: 4 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn-card-action is-ai"
            disabled={isGenerating || isGeneratingSeries}
            onClick={handleAutoDesignCard}
          >
            {isGenerating ? '⏳ در حال طراحی تک‌کارت...' : '✨ تحلیل خبر و طراحی تک‌کارت'}
          </button>

          <button
            type="button"
            className="btn-single-run"
            disabled={isGenerating || isGeneratingSeries}
            style={{ borderColor: '#34d399', color: '#6ee7b7', fontWeight: 700 }}
            onClick={handleApplyVerbatimNewsToSingleCard}
            title="انتقال مستقیم و بدون تغییر متن کامل خبر ورودی به مرکز کارت فعلی"
          >
            📋 عین متن خبر (وسط کارت)
          </button>

          <div className="infographic-series-trigger">
            <select
              className="select-mini"
              value={seriesCount}
              onChange={(e) => setSeriesCount(Number(e.target.value) || 3)}
              title="تعداد کارت‌های سری"
            >
              <option value={2}>۲ کارت</option>
              <option value={3}>۳ کارت</option>
              <option value={4}>۴ کارت</option>
              <option value={5}>۵ کارت</option>
            </select>
            <button
              type="button"
              className="btn-single-run"
              disabled={isGeneratingSeries || isGenerating}
              style={{ borderColor: '#f59e0b', color: '#fcd34d', fontWeight: 700 }}
              onClick={handleGenerateMultiCardSeries}
              title={`تمام ${seriesCount} کارت سری از نوع انتخاب‌شده (${selectedKindLabel}) و از بخش‌های مختلف کل خبر ساخته می‌شوند`}
            >
              {isGeneratingSeries ? '⏳ در حال ساخت سری کارت‌ها...' : `🪄 سری AI (${selectedKindLabel})`}
            </button>
            <button
              type="button"
              className="btn-single-run"
              disabled={isGeneratingSeries || isGenerating}
              style={{ borderColor: '#22d3ee', color: '#67e8f9', fontWeight: 700 }}
              onClick={handleGenerateVerbatimSeriesFromNews}
              title={`تقسیم مستقیم عین متن کامل خبر بین ${seriesCount} کارت وسط‌چین بدون حذف یا بازنویسی`}
            >
              📋 سری عین متن خبر
            </button>
          </div>

          <select className="select-style" value={cardKind} onChange={(e) => setCardKind(e.target.value as CardKind)}>
            <option value="quote">💬 کارت نقل‌قول رسمی</option>
            <option value="stats">📊 کارت آمار و مقایسه</option>
            <option value="timeline">⏳ کارت خط زمانی رویداد</option>
          </select>
          <select className="select-style" value={aspect} onChange={(e) => setAspect(e.target.value as CardAspect)}>
            {Object.entries(CARD_ASPECT_DIMS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <select className="select-style" value={themeId} onChange={(e) => setThemeId(e.target.value)}>
            {CARD_THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                🎨 {t.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input ref={bgUploadRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleUploadBgPhoto} />
          {newsImagePreviewUrl && (
            <button type="button" className="btn-single-run" onClick={() => setBgPhotoUrl(newsImagePreviewUrl)}>
              🖼️ پس‌زمینه از عکس خبر
            </button>
          )}
          <button type="button" className="btn-copy" onClick={() => bgUploadRef.current?.click()}>
            📁 پس‌زمینه دلخواه
          </button>
          {bgPhotoUrl && (
            <button type="button" className="btn-copy" onClick={() => setBgPhotoUrl('')}>
              ✕ حذف عکس پس‌زمینه
            </button>
          )}
          <button
            type="button"
            className="btn-copy"
            disabled={!canUndoCard}
            onClick={handleCardUndo}
            title="برگشت به حرکت قبلی (Undo)"
          >
            ↩️ بازگشت
          </button>
          <button
            type="button"
            className="btn-copy"
            disabled={!canRedoCard}
            onClick={handleCardRedo}
            title="رفتن به حرکت بعدی (Redo)"
          >
            ↪️ جلو
          </button>
          <button
            type="button"
            className="btn-reset-prominent is-compact"
            onClick={() => resetCardPanel(true)}
            title="پاک‌سازی و بازگرداندن تنظیمات اولیه کارت‌ساز"
          >
            🧹 ریست پنل
          </button>
        </div>
      </div>

      <div ref={splitWorkspaceRef} className="infographic-split-layout">
        {/* Editable Fields Column */}
        <div className="infographic-editor-col">
          {activeQueueItem && (
            <div className="infographic-editing-banner">
              <span>
                ✏️ در حال ویرایش کارت {(activeQueueIndex + 1).toLocaleString('fa-IR')} از{' '}
                {cardQueue.length.toLocaleString('fa-IR')} (همگام‌سازی زنده فعال)
              </span>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-copy"
                  disabled={activeQueueIndex <= 0}
                  onClick={() => handleSelectQueueCardForEdit(cardQueue[activeQueueIndex - 1], activeQueueIndex - 1)}
                  title="ویرایش کارت قبلی"
                >
                  ◀ قبلی
                </button>
                <button
                  type="button"
                  className="btn-copy"
                  disabled={activeQueueIndex >= cardQueue.length - 1}
                  onClick={() => handleSelectQueueCardForEdit(cardQueue[activeQueueIndex + 1], activeQueueIndex + 1)}
                  title="ویرایش کارت بعدی"
                >
                  بعدی ▶
                </button>
              </div>
            </div>
          )}

          <div className="tts-controls-grid" style={{ marginTop: 0 }}>
            <label>
              <span>🔤 فونت کارت:</span>
              <select className="select-style" value={fontFamily} onChange={(e) => setFontFamily(e.target.value)}>
                {CARD_FONT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>🏷️ آیدی یا برند شما (اختیاری):</span>
              <input
                type="text"
                dir="ltr"
                className="select-style"
                placeholder="@MediaHandle"
                value={brandHandle}
                onChange={(e) => setBrandHandle(e.target.value)}
              />
            </label>
            {bgPhotoUrl && (
              <label>
                <span>🖼️ وضوح عکس پس‌زمینه ({bgPhotoOpacity}%)</span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={bgPhotoOpacity}
                  onChange={(e) => setBgPhotoOpacity(parseInt(e.target.value, 10))}
                />
              </label>
            )}
          </div>

          {/* Font Size Controls Box */}
          <div className="infographic-font-size-box">
            <div className="infographic-font-size-header">
              <span>📏 تنظیم سایز فونت و چیدمان متن (تا فوق‌العاده بزرگ)</span>
              <div className="infographic-font-presets">
                {FONT_SCALE_PRESETS.map((preset) => {
                  const isActive = mainFontScale === preset.main && subFontScale === preset.sub;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`infographic-preset-btn ${isActive ? 'is-active' : ''}`}
                      onClick={() => {
                        setMainFontScale(preset.main);
                        setSubFontScale(preset.sub);
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="infographic-font-sliders-grid">
              <div className="infographic-font-slider-row">
                <div className="infographic-font-slider-label">
                  <span>متن اصلی / تیتر و اعداد:</span>
                  <span className="infographic-font-val" dir="ltr">
                    {mainFontScale}% (~{approxQuotePx}px)
                  </span>
                </div>
                <div className="infographic-stepper-row">
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => setMainFontScale((v) => Math.max(70, v - 10))}
                    title="کوچک‌تر کردن فونت اصلی"
                  >
                    A-
                  </button>
                  <input
                    type="range"
                    min={70}
                    max={300}
                    step={5}
                    value={mainFontScale}
                    onChange={(e) => setMainFontScale(parseInt(e.target.value, 10))}
                  />
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => setMainFontScale((v) => Math.min(300, v + 10))}
                    title="بزرگ‌تر کردن فونت اصلی"
                  >
                    A+
                  </button>
                </div>
              </div>

              <div className="infographic-font-slider-row">
                <div className="infographic-font-slider-label">
                  <span>جزئیات، گوینده و برچسب:</span>
                  <span className="infographic-font-val" dir="ltr">
                    {subFontScale}%
                  </span>
                </div>
                <div className="infographic-stepper-row">
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => setSubFontScale((v) => Math.max(70, v - 10))}
                    title="کوچک‌تر کردن فونت جزئیات"
                  >
                    A-
                  </button>
                  <input
                    type="range"
                    min={70}
                    max={250}
                    step={5}
                    value={subFontScale}
                    onChange={(e) => setSubFontScale(parseInt(e.target.value, 10))}
                  />
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => setSubFontScale((v) => Math.min(250, v + 10))}
                    title="بزرگ‌تر کردن فونت جزئیات"
                  >
                    A+
                  </button>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: '0.72rem' }}>
              <span style={{ color: '#94a3b8', fontWeight: 700 }}>چیدمان متن وسط کارت:</span>
              <button
                type="button"
                className={`infographic-preset-btn ${textAlign === 'right' ? 'is-active' : ''}`}
                onClick={() => setTextAlign('right')}
              >
                راست‌چین خبری
              </button>
              <button
                type="button"
                className={`infographic-preset-btn ${textAlign === 'center' ? 'is-active' : ''}`}
                onClick={() => setTextAlign('center')}
              >
                وسط‌چین (متن وسط کارت)
              </button>
              {cardKind === 'quote' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: '#cbd5e1', marginRight: 6 }}>
                  <input
                    type="checkbox"
                    checked={!hideQuoteMarks}
                    onChange={(e) => setHideQuoteMarks(!e.target.checked)}
                  />
                  <span>نشان گیومه «»</span>
                </label>
              )}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 10,
              flexWrap: 'wrap',
              alignItems: 'center',
              padding: '6px 8px',
              background: 'rgba(15, 23, 42, 0.45)',
              borderRadius: 6,
              border: '1px solid rgba(148, 163, 184, 0.2)',
              fontSize: '0.75rem',
            }}
          >
            {(() => {
              const activeTheme = CARD_THEMES.find((t) => t.id === themeId) || CARD_THEMES[0];
              return (
                <>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                    <span>🎨 پس‌زمینه:</span>
                    <input
                      type="color"
                      value={customBgColor || activeTheme.bgStart}
                      onChange={(e) => setCustomBgColor(e.target.value)}
                      style={{ width: 28, height: 24, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                    />
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                    <span>🔤 رنگ فونت:</span>
                    <input
                      type="color"
                      value={customTextColor || activeTheme.text}
                      onChange={(e) => setCustomTextColor(e.target.value)}
                      style={{ width: 28, height: 24, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                    />
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                    <span>✨ رنگ کادر/برچسب:</span>
                    <input
                      type="color"
                      value={customAccentColor || activeTheme.accent}
                      onChange={(e) => setCustomAccentColor(e.target.value)}
                      style={{ width: 28, height: 24, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                    />
                  </label>
                  {(customBgColor || customTextColor || customAccentColor) && (
                    <button
                      type="button"
                      className="btn-copy"
                      style={{ fontSize: '0.7rem', padding: '3px 8px' }}
                      onClick={() => {
                        setCustomBgColor(null);
                        setCustomTextColor(null);
                        setCustomAccentColor(null);
                      }}
                    >
                      🔄 رنگ قالب
                    </button>
                  )}
                </>
              );
            })()}
          </div>

          {cardKind === 'quote' && (
            <div className="infographic-fields-stack">
              <label>
                <span>برچسب بالای کارت:</span>
                <input
                  type="text"
                  className="select-style"
                  value={quoteData.badge}
                  onChange={(e) => setQuoteData((p) => ({ ...p, badge: e.target.value }))}
                />
              </label>
              <label>
                <span>متن نقل‌قول:</span>
                <textarea
                  rows={3}
                  value={quoteData.quote}
                  onChange={(e) => setQuoteData((p) => ({ ...p, quote: e.target.value }))}
                />
              </label>
              <div className="tts-controls-grid">
                <label>
                  <span>نام گوینده / منبع:</span>
                  <input
                    type="text"
                    className="select-style"
                    value={quoteData.speakerName}
                    onChange={(e) => setQuoteData((p) => ({ ...p, speakerName: e.target.value }))}
                  />
                </label>
                <label>
                  <span>سمت / جایگاه:</span>
                  <input
                    type="text"
                    className="select-style"
                    value={quoteData.speakerRole}
                    onChange={(e) => setQuoteData((p) => ({ ...p, speakerRole: e.target.value }))}
                  />
                </label>
              </div>
              <label>
                <span>یادداشت منبع / تاریخ:</span>
                <input
                  type="text"
                  className="select-style"
                  value={quoteData.sourceNote}
                  onChange={(e) => setQuoteData((p) => ({ ...p, sourceNote: e.target.value }))}
                />
              </label>
            </div>
          )}

          {cardKind === 'stats' && (
            <div className="infographic-fields-stack">
              <div className="tts-controls-grid">
                <label>
                  <span>برچسب:</span>
                  <input
                    type="text"
                    className="select-style"
                    value={statsData.badge}
                    onChange={(e) => setStatsData((p) => ({ ...p, badge: e.target.value }))}
                  />
                </label>
                <label>
                  <span>تیتر اصلی کارت:</span>
                  <input
                    type="text"
                    className="select-style"
                    value={statsData.headline}
                    onChange={(e) => setStatsData((p) => ({ ...p, headline: e.target.value }))}
                  />
                </label>
              </div>
              {statsData.items.map((item, idx) => (
                <div key={idx} className="infographic-item-edit-row">
                  <input
                    type="text"
                    className="select-style"
                    style={{ width: 110, fontWeight: 'bold' }}
                    value={item.value}
                    placeholder="عدد/درصد"
                    onChange={(e) =>
                      setStatsData((p) => ({
                        ...p,
                        items: p.items.map((it, i) => (i === idx ? { ...it, value: e.target.value } : it)),
                      }))
                    }
                  />
                  <input
                    type="text"
                    className="select-style"
                    style={{ flex: 1 }}
                    value={item.label}
                    placeholder="عنوان شاخص"
                    onChange={(e) =>
                      setStatsData((p) => ({
                        ...p,
                        items: p.items.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it)),
                      }))
                    }
                  />
                  <input
                    type="text"
                    className="select-style"
                    style={{ flex: 1 }}
                    value={item.note || ''}
                    placeholder="توضیح کوتاه"
                    onChange={(e) =>
                      setStatsData((p) => ({
                        ...p,
                        items: p.items.map((it, i) => (i === idx ? { ...it, note: e.target.value } : it)),
                      }))
                    }
                  />
                </div>
              ))}
              <label>
                <span>پاورقی کارت:</span>
                <input
                  type="text"
                  className="select-style"
                  value={statsData.footerNote}
                  onChange={(e) => setStatsData((p) => ({ ...p, footerNote: e.target.value }))}
                />
              </label>
            </div>
          )}

          {cardKind === 'timeline' && (
            <div className="infographic-fields-stack">
              <div className="tts-controls-grid">
                <label>
                  <span>برچسب:</span>
                  <input
                    type="text"
                    className="select-style"
                    value={timelineData.badge}
                    onChange={(e) => setTimelineData((p) => ({ ...p, badge: e.target.value }))}
                  />
                </label>
                <label>
                  <span>تیتر خط زمانی:</span>
                  <input
                    type="text"
                    className="select-style"
                    value={timelineData.headline}
                    onChange={(e) => setTimelineData((p) => ({ ...p, headline: e.target.value }))}
                  />
                </label>
              </div>
              {timelineData.steps.map((st, idx) => (
                <div key={idx} className="infographic-item-edit-row">
                  <input
                    type="text"
                    className="select-style"
                    style={{ width: 105, fontWeight: 'bold' }}
                    value={st.dateOrStep}
                    placeholder="تاریخ/گام"
                    onChange={(e) =>
                      setTimelineData((p) => ({
                        ...p,
                        steps: p.steps.map((s, i) => (i === idx ? { ...s, dateOrStep: e.target.value } : s)),
                      }))
                    }
                  />
                  <input
                    type="text"
                    className="select-style"
                    style={{ flex: 1 }}
                    value={st.title}
                    placeholder="عنوان"
                    onChange={(e) =>
                      setTimelineData((p) => ({
                        ...p,
                        steps: p.steps.map((s, i) => (i === idx ? { ...s, title: e.target.value } : s)),
                      }))
                    }
                  />
                  <input
                    type="text"
                    className="select-style"
                    style={{ flex: 1.4 }}
                    value={st.detail}
                    placeholder="توضیح"
                    onChange={(e) =>
                      setTimelineData((p) => ({
                        ...p,
                        steps: p.steps.map((s, i) => (i === idx ? { ...s, detail: e.target.value } : s)),
                      }))
                    }
                  />
                </div>
              ))}
              <label>
                <span>پاورقی:</span>
                <input
                  type="text"
                  className="select-style"
                  value={timelineData.footerNote}
                  onChange={(e) => setTimelineData((p) => ({ ...p, footerNote: e.target.value }))}
                />
              </label>
            </div>
          )}

          {activeQueueItem && (
            <div className="infographic-fields-stack" style={{ marginTop: 2 }}>
              <div className="tts-controls-grid" style={{ marginTop: 0 }}>
                <label>
                  <span>🎬 عنوان صحنه در ویدیوساز (کارت {(activeQueueIndex + 1).toLocaleString('fa-IR')}):</span>
                  <input
                    type="text"
                    className="select-style"
                    value={activeQueueItem.title}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCardQueue((prev) =>
                        prev.map((c) =>
                          c.id === activeQueueItem.id ? { ...c, title: val, hasCustomTitle: true } : c
                        )
                      );
                    }}
                  />
                </label>
                <label>
                  <span>🎙️ متن نریشن/گفتار این کارت:</span>
                  <input
                    type="text"
                    className="select-style"
                    value={activeQueueItem.narration}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCardQueue((prev) =>
                        prev.map((c) => (c.id === activeQueueItem.id ? { ...c, narration: val } : c))
                      );
                    }}
                  />
                </label>
              </div>
            </div>
          )}

          {/* Compact Uniform Action Buttons Row */}
          <div className="infographic-actions-row">
            {editingQueueId ? (
              <>
                <button
                  type="button"
                  className="btn-card-action is-success"
                  onClick={handleSaveEditedQueueCard}
                >
                  ✅ ثبت و اتمام ویرایش
                </button>
                <button
                  type="button"
                  className="btn-single-run"
                  style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
                  onClick={handleAddCurrentCardToQueue}
                >
                  ➕ ذخیره به عنوان کارت جدید
                </button>
                <button
                  type="button"
                  className="btn-copy"
                  onClick={() => setEditingQueueId(null)}
                >
                  انصراف از حالت ویرایش
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-card-action is-primary"
                onClick={handleAddCurrentCardToQueue}
              >
                ➕ افزودن این کارت به صف ({cardQueue.length.toLocaleString('fa-IR')})
              </button>
            )}

            <button
              type="button"
              className="btn-copy"
              onClick={handleClearTextsForNextCard}
              title="پاک کردن متن‌ها برای تایپ کارت بعدی با حفظ رنگ و سایز فونت فعلی"
            >
              🆕 کارت بعدی (متن خالی)
            </button>
            <button type="button" className="btn-card-action is-success" onClick={handleDownloadPng}>
              📥 دانلود PNG
            </button>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#fb7185', color: '#fda4af' }}
              onClick={() => {
                const canvas = canvasRef.current;
                if (!canvas) return;
                drawCardCanvas();
                onSendCardToImageStudio({
                  id: Date.now(),
                  dataUrl: canvas.toDataURL('image/png', 1.0),
                  title: 'کارت اینفوگرافیک',
                  overlayHeadline: '',
                  subtitle: '',
                });
              }}
            >
              🖼️ استودیو تصویر
            </button>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
              onClick={() => {
                const canvas = canvasRef.current;
                if (!canvas) return;
                drawCardCanvas();
                onSendCardToVideoMaker({
                  id: Date.now(),
                  imageDataUrl: canvas.toDataURL('image/png', 0.95),
                  title: cardKind === 'quote' ? quoteData.speakerName : cardKind === 'stats' ? statsData.headline : timelineData.headline,
                  narration: cardKind === 'quote' ? quoteData.quote : cardKind === 'stats' ? statsData.headline : timelineData.headline,
                });
              }}
            >
              🎞️ ارسال تکی به ویدیوساز
            </button>
          </div>
        </div>

        {/* Live Canvas Preview + Direct On-Canvas Text Editor + Miniature Multi-Card Deck */}
        <div className="infographic-preview-col">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`infographic-preset-btn ${canvasEditMode ? 'is-active' : ''}`}
              onClick={() => {
                setCanvasEditMode((v) => !v);
                setActiveCanvasEdit(null);
              }}
              title="با فعال بودن این گزینه، می‌توانید مستقیماً روی هر متن روی تصویر کلیک و همانجا تایپ کنید"
            >
              {canvasEditMode ? '✏️ ویرایش مستقیم روی بوم: فعال' : '✏️ ویرایش مستقیم روی بوم: خاموش'}
            </button>
            {canvasEditMode && (
              <span style={{ fontSize: '0.68rem', color: '#94a3b8' }}>
                برای ویرایش یا سرخط (Enter)، روی هر نوشته داخل کارت کلیک کنید
              </span>
            )}
          </div>

          {(() => {
            const dims = CARD_ASPECT_DIMS[aspect];
            const applyCanvasFieldValue = (field: CardEditableField, newVal: string) => {
              if (field.kind === 'quote') {
                setQuoteData((p) => ({ ...p, [field.key]: newVal }));
              } else if (field.kind === 'stats') {
                if (field.key === 'badge' || field.key === 'headline' || field.key === 'footerNote') {
                  setStatsData((p) => ({ ...p, [field.key]: newVal }));
                } else if (typeof field.itemIdx === 'number') {
                  const prop = field.key === 'itemValue' ? 'value' : field.key === 'itemLabel' ? 'label' : 'note';
                  setStatsData((p) => ({
                    ...p,
                    items: p.items.map((it, i) => (i === field.itemIdx ? { ...it, [prop]: newVal } : it)),
                  }));
                }
              } else {
                if (field.key === 'badge' || field.key === 'headline' || field.key === 'footerNote') {
                  setTimelineData((p) => ({ ...p, [field.key]: newVal }));
                } else if (typeof field.stepIdx === 'number') {
                  const prop = field.key === 'stepDate' ? 'dateOrStep' : field.key === 'stepTitle' ? 'title' : 'detail';
                  setTimelineData((p) => ({
                    ...p,
                    steps: p.steps.map((st, i) => (i === field.stepIdx ? { ...st, [prop]: newVal } : st)),
                  }));
                }
              }
            };

            const getLiveFieldValue = (field: CardEditableField): string => {
              if (field.kind === 'quote') return quoteData[field.key] || '';
              if (field.kind === 'stats') {
                if (field.key === 'badge' || field.key === 'headline' || field.key === 'footerNote') {
                  return statsData[field.key] || '';
                }
                const it = typeof field.itemIdx === 'number' ? statsData.items[field.itemIdx] : undefined;
                if (!it) return '';
                return field.key === 'itemValue' ? it.value : field.key === 'itemLabel' ? it.label : it.note || '';
              }
              if (field.key === 'badge' || field.key === 'headline' || field.key === 'footerNote') {
                return timelineData[field.key] || '';
              }
              const st = typeof field.stepIdx === 'number' ? timelineData.steps[field.stepIdx] : undefined;
              if (!st) return '';
              return field.key === 'stepDate' ? st.dateOrStep : field.key === 'stepTitle' ? st.title : st.detail;
            };

            return (
              <div
                className="infographic-canvas-stage"
                style={{
                  position: 'relative',
                  width: '100%',
                  maxWidth: aspect === '4:5' ? 370 : aspect === '1:1' ? 460 : '100%',
                  aspectRatio: `${dims.w} / ${dims.h}`,
                  margin: '0 auto',
                }}
              >
                <canvas
                  ref={canvasRef}
                  className="infographic-canvas-preview"
                  style={{ width: '100%', height: '100%', maxHeight: 'none', display: 'block' }}
                />

                {canvasEditMode &&
                  canvasHitBoxes.map((box) => {
                    const isEditingBox = activeCanvasEdit?.id === box.id;
                    const isHovered = hoveredBoxId === box.id;
                    const leftPct = (box.x / dims.w) * 100;
                    const topPct = (box.y / dims.h) * 100;
                    const wPct = (box.w / dims.w) * 100;
                    const hPct = (box.h / dims.h) * 100;

                    if (isEditingBox) {
                      const val = getLiveFieldValue(box.field);
                      return (
                        <div
                          key={box.id}
                          style={{
                            position: 'absolute',
                            left: `${Math.max(1, leftPct)}%`,
                            top: `${Math.max(1, topPct)}%`,
                            width: `${Math.min(98 - Math.max(1, leftPct), Math.max(18, wPct))}%`,
                            minHeight: `${Math.max(7, hPct)}%`,
                            zIndex: 30,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 4,
                            background: 'rgba(2, 6, 23, 0.92)',
                            border: '2px solid #38bdf8',
                            borderRadius: 8,
                            padding: 5,
                            boxShadow: '0 8px 26px rgba(0, 0, 0, 0.65)',
                          }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.66rem', color: '#7dd3fc' }}>
                            <span>✏️ {box.label}</span>
                            <button
                              type="button"
                              className="btn-copy"
                              style={{ padding: '1px 7px', fontSize: '0.65rem', background: '#059669', color: '#fff', borderColor: '#34d399' }}
                              onClick={() => setActiveCanvasEdit(null)}
                            >
                              ✓ ثبت
                            </button>
                          </div>
                          {box.multiline ? (
                            <textarea
                              autoFocus
                              rows={Math.min(7, Math.max(3, val.split('\n').length + 1))}
                              dir="rtl"
                              value={val}
                              onChange={(e) => applyCanvasFieldValue(box.field, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                                  e.preventDefault();
                                  setActiveCanvasEdit(null);
                                }
                              }}
                              style={{
                                width: '100%',
                                boxSizing: 'border-box',
                                background: '#0f172a',
                                color: '#f8fafc',
                                border: '1px solid #475569',
                                borderRadius: 5,
                                padding: '5px 7px',
                                fontFamily,
                                fontSize: '0.82rem',
                                lineHeight: 1.45,
                                textAlign: box.align,
                                resize: 'vertical',
                              }}
                            />
                          ) : (
                            <input
                              autoFocus
                              type="text"
                              dir="rtl"
                              value={val}
                              onChange={(e) => applyCanvasFieldValue(box.field, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'Escape') {
                                  e.preventDefault();
                                  setActiveCanvasEdit(null);
                                }
                              }}
                              style={{
                                width: '100%',
                                boxSizing: 'border-box',
                                background: '#0f172a',
                                color: '#f8fafc',
                                border: '1px solid #475569',
                                borderRadius: 5,
                                padding: '5px 7px',
                                fontFamily,
                                fontSize: '0.82rem',
                                textAlign: box.align,
                              }}
                            />
                          )}
                        </div>
                      );
                    }

                    return (
                      <button
                        key={box.id}
                        type="button"
                        onMouseEnter={() => setHoveredBoxId(box.id)}
                        onMouseLeave={() => setHoveredBoxId((cur) => (cur === box.id ? null : cur))}
                        onClick={() => setActiveCanvasEdit(box)}
                        title={`کلیک برای ویرایش مستقیم «${box.label}» روی بوم`}
                        style={{
                          position: 'absolute',
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${wPct}%`,
                          height: `${hPct}%`,
                          zIndex: 10,
                          background: isHovered ? 'rgba(56, 189, 248, 0.14)' : 'transparent',
                          border: isHovered ? '1.5px dashed rgba(56, 189, 248, 0.9)' : '1px dashed transparent',
                          borderRadius: 6,
                          padding: 0,
                          cursor: 'text',
                          transition: 'background 0.12s ease, border-color 0.12s ease',
                        }}
                      />
                    );
                  })}
              </div>
            );
          })()}

          <div className="infographic-mini-deck-box">
            <div className="infographic-mini-deck-header">
              <span>
                🗂️ کارت‌های آماده در همین پنل ({cardQueue.length.toLocaleString('fa-IR')} کارت)
              </span>
              <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-copy"
                  onClick={handleAddCurrentCardToQueue}
                  title="افزودن کارت فعلی بوم به صف"
                >
                  ➕ ثبت کارت فعلی
                </button>
                {cardQueue.length > 0 && (
                  <button
                    type="button"
                    className="btn-card-action is-amber"
                    onClick={handleSendQueueToVideoMaker}
                    title="ارسال تمام کارت‌های کوچک زیر بوم به تایم‌لاین ویدیوساز"
                  >
                    🎞️ ارسال همه به ویدیوساز
                  </button>
                )}
              </div>
            </div>

            {cardQueue.length === 0 ? (
              <div style={{ fontSize: '0.72rem', color: '#94a3b8', padding: '4px 2px' }}>
                با زدن «🪄 تولید سری» یا «➕ ثبت کارت فعلی»، تمام کارت‌ها با اندازه کوچک اینجا دیده می‌شوند و با کلیک قابل ویرایش هستند.
              </div>
            ) : (
              <div className="infographic-mini-deck-grid">
                {cardQueue.map((item, idx) => {
                  const isEditingThis = editingQueueId === item.id;
                  const kindShort =
                    item.snapshot.cardKind === 'quote'
                      ? 'نقل‌قول'
                      : item.snapshot.cardKind === 'stats'
                        ? 'آمار'
                        : 'خط زمانی';
                  return (
                    <div
                      key={item.id}
                      className={`infographic-mini-card ${isEditingThis ? 'is-editing' : ''}`}
                    >
                      <div className="infographic-mini-card-top">
                        <span>
                          #{(idx + 1).toLocaleString('fa-IR')} · {kindShort}
                        </span>
                        <button
                          type="button"
                          className="btn-copy"
                          style={{ padding: '0 4px', fontSize: '0.65rem', color: '#f87171' }}
                          onClick={() => handleRemoveQueueItem(item.id)}
                          title="حذف این کارت"
                        >
                          ✕
                        </button>
                      </div>
                      <button
                        type="button"
                        className="infographic-mini-thumb"
                        onClick={() => handleSelectQueueCardForEdit(item, idx)}
                        title="کلیک برای نمایش و ویرایش در بوم اصلی"
                      >
                        <img src={item.imageDataUrl} alt={item.title || `کارت ${idx + 1}`} />
                      </button>
                      <div className="infographic-mini-title" title={item.title}>
                        {item.title || `کارت ${(idx + 1).toLocaleString('fa-IR')}`}
                      </div>
                      <div className="infographic-mini-actions">
                        <button
                          type="button"
                          className="infographic-mini-edit-btn"
                          onClick={() => handleSelectQueueCardForEdit(item, idx)}
                        >
                          {isEditingThis ? '✓ در حال ویرایش' : '✏️ ویرایش'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sequential Multi-Card Deck Narration & Batch Management */}
      <div className="infographic-queue-box">
        <div className="infographic-queue-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="infographic-queue-title">
              📚 تنظیم نریشن، ترتیب و خروجی صف کارت‌ها ({cardQueue.length.toLocaleString('fa-IR')} کارت)
            </span>
            <span className="infographic-queue-hint">
              می‌توانید نریشن هر کارت را تنظیم کنید، متن نوشته‌شده در باکس زیر کارت را به تصویر کارت اعمال کنید یا کل صف را یکجا بفرستید
            </span>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {cardQueue.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn-copy"
                  disabled={isUpdatingQueueStyles}
                  onClick={handleApplyCurrentStyleToQueue}
                  title="اعمال فونت، سایز فونت، تم و نسبت تصویر فعلی روی همه کارت‌های صف"
                >
                  {isUpdatingQueueStyles ? '⏳ در حال اعمال...' : '🎨 اعمال استایل و فونت به کل صف'}
                </button>
                <button type="button" className="btn-copy" onClick={handleDownloadAllQueuedCards}>
                  📥 دانلود همه PNG
                </button>
                <button
                  type="button"
                  className="btn-copy"
                  style={{ borderColor: '#ef4444', color: '#fca5a5' }}
                  onClick={() => {
                    setCardQueue([]);
                    setEditingQueueId(null);
                    onNotify('🗑️ صف کارت‌ها خالی شد.');
                  }}
                >
                  🗑️ خالی کردن صف
                </button>
                <button
                  type="button"
                  className="btn-card-action is-amber"
                  onClick={handleSendQueueToVideoMaker}
                >
                  🎞️ انتقال یکجای همه ({cardQueue.length.toLocaleString('fa-IR')} کارت) به ویدیوساز خبر
                </button>
              </>
            )}
          </div>
        </div>

        {cardQueue.length === 0 ? (
          <div className="infographic-queue-empty">
            هنوز کارتی به صف اضافه نشده است. می‌توانید کارت فعلی را با دکمه «➕ افزودن این کارت به صف ویدیو» اضافه کنید یا با «🪄 تولید سری کارت از خبر» چند کارت پشت‌سرهم بسازید.
          </div>
        ) : (
          <div className="infographic-queue-grid">
            {cardQueue.map((item, idx) => {
              const isEditingThis = editingQueueId === item.id;
              const kindLabel =
                item.snapshot.cardKind === 'quote'
                  ? 'نقل‌قول'
                  : item.snapshot.cardKind === 'stats'
                    ? 'آمار'
                    : 'خط زمانی';
              return (
                <div
                  key={item.id}
                  className={`infographic-queue-card ${isEditingThis ? 'is-editing' : ''}`}
                >
                  <div className="infographic-queue-card-top">
                    <span className="infographic-queue-card-index">
                      کارت {(idx + 1).toLocaleString('fa-IR')} · {kindLabel}
                    </span>
                    <div className="infographic-queue-card-actions">
                      <button
                        type="button"
                        className="btn-copy"
                        disabled={idx === 0}
                        onClick={() => handleMoveQueueItem(idx, -1)}
                        title="انتقال به قبل"
                      >
                        ▲
                      </button>
                      <button
                        type="button"
                        className="btn-copy"
                        disabled={idx === cardQueue.length - 1}
                        onClick={() => handleMoveQueueItem(idx, 1)}
                        title="انتقال به بعد"
                      >
                        ▼
                      </button>
                      <button
                        type="button"
                        className="btn-copy"
                        onClick={() => handleDuplicateQueueItem(item)}
                        title="تکثیر کارت"
                      >
                        📑
                      </button>
                      <button
                        type="button"
                        className="btn-copy"
                        style={{ color: '#f87171' }}
                        onClick={() => handleRemoveQueueItem(item.id)}
                        title="حذف از صف"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="infographic-queue-thumb-btn"
                    onClick={() => handleSelectQueueCardForEdit(item, idx, true)}
                    title="کلیک برای ویرایش متن و سایز فونت این کارت روی بوم بالا"
                  >
                    <img src={item.imageDataUrl} alt={item.title || `کارت ${idx + 1}`} />
                  </button>

                  <label className="infographic-queue-field-label">
                    <span>عنوان صحنه:</span>
                    <input
                      type="text"
                      className="infographic-queue-input"
                      value={item.title}
                      placeholder="عنوان صحنه در ویدیوساز..."
                      onChange={(e) =>
                        setCardQueue((prev) =>
                          prev.map((c) =>
                            c.id === item.id ? { ...c, title: e.target.value, hasCustomTitle: true } : c
                          )
                        )
                      }
                    />
                  </label>
                  <label className="infographic-queue-field-label">
                    <span>متن کارت / نریشن گفتار:</span>
                    <textarea
                      rows={2}
                      className="infographic-queue-textarea"
                      value={item.narration}
                      placeholder="متن گفتار/زیرنویس برای ویدیوساز..."
                      onChange={(e) =>
                        setCardQueue((prev) =>
                          prev.map((c) => (c.id === item.id ? { ...c, narration: e.target.value } : c))
                        )
                      }
                    />
                  </label>

                  <div className="infographic-queue-card-footer">
                    <button
                      type="button"
                      className="btn-single-run"
                      style={{ flex: 1, fontSize: '0.7rem' }}
                      onClick={() => handlePushQueueTextToCardVisual(item)}
                      title="اگر متن بالا را تغییر داده‌اید، با این دکمه مستقیماً روی تصویر گرافیکی همین کارت اعمال می‌شود"
                    >
                      🔄 اعمال متن به کارت
                    </button>
                    <button
                      type="button"
                      className={isEditingThis ? 'btn-card-action is-success' : 'btn-single-run'}
                      style={{ flex: 1, fontSize: '0.7rem' }}
                      onClick={() => {
                        if (isEditingThis) {
                          handleSaveEditedQueueCard();
                        } else {
                          handleSelectQueueCardForEdit(item, idx, true);
                        }
                      }}
                    >
                      {isEditingThis ? '✅ ثبت تغییرات' : '✏️ ویرایش روی بوم'}
                    </button>
                    <button
                      type="button"
                      className="btn-copy"
                      onClick={() => {
                        const a = document.createElement('a');
                        a.href = item.imageDataUrl;
                        a.download = `infographic_card_${idx + 1}.png`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                      }}
                      title="دانلود تکی این کارت"
                    >
                      📥
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
