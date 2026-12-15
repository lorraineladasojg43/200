import React, { useEffect, useRef, useState } from 'react';
import {
  AiProvider,
  DeckThemeName,
  PersonaConfig,
  PowerPointDeckData,
  PowerPointSlideItem,
  ProjectMemory,
  SlideDeckFormat,
  SlideDeckLength,
  SlideGraphicDraft,
  SlideLayoutMode,
  SlideOutlineItem,
  SlideTextAlign,
  SlideTextStyle,
  TokenUsagePayload,
} from '../types/appTypes';
import {
  GeneratePart,
  callAiGenerate,
  downloadVideoMakerMp4Blob,
  fetchSlideWebImages,
  pollVideoMakerStatus,
  renderVideoMakerJob,
  resolveInputContent,
  safeParseAiJsonObject,
  startVideoMakerJob,
  uploadVideoMakerScene,
} from '../utils/apiClient';
import {
  DECK_THEMES,
  SLIDE_FONT_CHOICES,
  exportDeckToDocxForCopilot,
  exportDeckToPdf,
  exportDeckToPptx,
  exportDeckToVisualPptx,
  getSlidePhotoFramePct,
  renderSlideGraphicCardDataUrl,
} from '../utils/powerpointExport';
import { useSnapshotHistory } from '../utils/useUndoRedoState';
import { UndoRedoControls } from './UndoRedoControls';

interface SlideDeckStudioProps {
  newsInput: string;
  newsImageBase64: string | null;
  newsImageMime: string;
  newsVideoFrames: string[];
  activePersona: PersonaConfig;
  projectMemory: ProjectMemory;
  activeGeminiModel: string;
  todayEstimatedTokens?: number;
  dailyTokenLimit?: number;
  resetSignal?: number;
  embedded?: boolean;
  onSendToTts: (text: string) => void;
  onSendSlideToImageTools?: (draft: SlideGraphicDraft) => void;
  attachedSlideImages?: Record<number, string>;
  onAttachSlideImage?: (slideNumber: number, dataUrl: string) => void;
  onClearSlideImage?: (slideNumber: number) => void;
  onRecordUsage: (
    prompts: number,
    usageOrTokens: number | TokenUsagePayload,
    providerOverride?: AiProvider
  ) => void;
  onNotify: (msg: string) => void;
}

const SLIDE_DECK_LANGUAGES = [
  { value: 'Persian (فارسی)', label: 'فارسی (Persian)' },
  { value: 'English', label: 'English (انگلیسی)' },
  { value: 'Deutsch', label: 'Deutsch (آلمانی)' },
  { value: 'العربية', label: 'العربية (عربی)' },
  { value: 'Français', label: 'Français (فرانسوی)' },
  { value: 'Español', label: 'Español (اسپانیایی)' },
];

const SLIDE_LAYOUT_CHOICES = [
  'Cover Hero',
  'Split Standard',
  'Split Flipped',
  'Split Banner',
  'Stat Cards',
  'Timeline',
  'Comparison',
  'Quote',
  'Closing',
];

interface UniformTemplateDef {
  id: string;
  title: string;
  desc: string;
}

const UNIFORM_TEMPLATE_OPTIONS: UniformTemplateDef[] = [
  {
    id: 'Split Standard',
    title: 'متن + تصویر (چپ)',
    desc: 'کادر متن ثابت در سمت راست و قاب تصویر ثابت در سمت چپ',
  },
  {
    id: 'Split Flipped',
    title: 'تصویر (راست) + متن',
    desc: 'قاب تصویر در سمت راست و ستون نکات در سمت چپ برای همه صفحات',
  },
  {
    id: 'Split Banner',
    title: 'بنر تصویر بالا + کارت‌ها',
    desc: 'تصویر عریض در بالا و ستون‌های متنی منظم در پایین',
  },
  {
    id: 'Stat Cards',
    title: 'کارت‌های آماری و شاخص',
    desc: 'چیدمان چندکارتی برای اعداد، شاخص‌ها و نکات کلیدی هم‌تراز',
  },
  {
    id: 'Timeline',
    title: 'خط زمانی مرحله‌ای',
    desc: 'نمایش افقی گام‌ها یا توالی زمانی رویدادها در هر صفحه',
  },
  {
    id: 'Comparison',
    title: 'مقایسه دو ستونه',
    desc: 'دو ستون متقارن برای مقایسه قبل/بعد یا دو زاویه خبر',
  },
  {
    id: 'Quote',
    title: 'کارت نقل‌قول شاخص',
    desc: 'عبارت محوری برجسته در مرکز کادر + تصویر کناری',
  },
  {
    id: 'Cover Hero',
    title: 'قالب کاور / پوستری',
    desc: 'تیتر درشت و تصویر عمودی تمام‌قد در کل مجموعه اسلاید',
  },
];

function cleanIncomingNewsText(raw: string): string {
  const trimmed = raw.trim();
  const marker = '📝 متن پیاده‌شده از ویدیو:';
  const idx = trimmed.indexOf(marker);
  const pure = idx !== -1 ? trimmed.slice(idx + marker.length).trim() : trimmed;
  return pure.replace(/\[بخش\s+\d+\s*•[^\]]+\]\s*/g, ' ').trim();
}

const renderTemplateWireframeSvg = (templateId: string) => {
  switch (templateId) {
    case 'Split Flipped':
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <rect x="6" y="7" width="30" height="22" rx="2" fill="currentColor" fillOpacity="0.16" />
          <rect x="40" y="7" width="18" height="22" rx="2" fill="currentColor" fillOpacity="0.48" />
        </svg>
      );
    case 'Split Banner':
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <rect x="6" y="6" width="52" height="11" rx="2" fill="currentColor" fillOpacity="0.48" />
          <rect x="6" y="20" width="15" height="10" rx="1.5" fill="currentColor" fillOpacity="0.2" />
          <rect x="24.5" y="20" width="15" height="10" rx="1.5" fill="currentColor" fillOpacity="0.2" />
          <rect x="43" y="20" width="15" height="10" rx="1.5" fill="currentColor" fillOpacity="0.2" />
        </svg>
      );
    case 'Stat Cards':
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <rect x="6" y="8" width="15" height="21" rx="2" fill="currentColor" fillOpacity="0.24" />
          <rect x="24.5" y="8" width="15" height="21" rx="2" fill="currentColor" fillOpacity="0.24" />
          <rect x="43" y="8" width="15" height="21" rx="2" fill="currentColor" fillOpacity="0.45" />
        </svg>
      );
    case 'Timeline':
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <line x1="10" y1="11" x2="54" y2="11" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.6" />
          <circle cx="15" cy="11" r="2.3" fill="currentColor" />
          <circle cx="32" cy="11" r="2.3" fill="currentColor" />
          <circle cx="49" cy="11" r="2.3" fill="currentColor" />
          <rect x="7" y="16" width="15" height="14" rx="1.5" fill="currentColor" fillOpacity="0.2" />
          <rect x="24.5" y="16" width="15" height="14" rx="1.5" fill="currentColor" fillOpacity="0.2" />
          <rect x="42" y="16" width="15" height="14" rx="1.5" fill="currentColor" fillOpacity="0.2" />
        </svg>
      );
    case 'Comparison':
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <rect x="6" y="7" width="24" height="22" rx="2" fill="currentColor" fillOpacity="0.2" />
          <rect x="34" y="7" width="24" height="22" rx="2" fill="currentColor" fillOpacity="0.36" />
          <circle cx="32" cy="18" r="3" fill="currentColor" />
        </svg>
      );
    case 'Quote':
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <rect x="6" y="7" width="16" height="22" rx="2" fill="currentColor" fillOpacity="0.42" />
          <rect x="25" y="7" width="33" height="22" rx="2" fill="currentColor" fillOpacity="0.18" />
          <line x1="30" y1="15" x2="53" y2="15" stroke="currentColor" strokeWidth="1.8" strokeOpacity="0.7" />
          <line x1="33" y1="21" x2="50" y2="21" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.45" />
        </svg>
      );
    case 'Cover Hero':
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <rect x="6" y="6" width="20" height="24" rx="2" fill="currentColor" fillOpacity="0.5" />
          <line x1="31" y1="10" x2="57" y2="10" stroke="currentColor" strokeWidth="2.4" strokeOpacity="0.85" />
          <line x1="35" y1="16" x2="57" y2="16" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.45" />
          <rect x="30" y="20" width="28" height="10" rx="1.5" fill="currentColor" fillOpacity="0.18" />
        </svg>
      );
    case 'Split Standard':
    default:
      return (
        <svg viewBox="0 0 64 36" className="nb-tpl-wireframe" aria-hidden="true">
          <rect x="2" y="2" width="60" height="32" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <rect x="6" y="7" width="18" height="22" rx="2" fill="currentColor" fillOpacity="0.48" />
          <rect x="28" y="7" width="30" height="22" rx="2" fill="currentColor" fillOpacity="0.16" />
        </svg>
      );
  }
};

export const SlideDeckStudio: React.FC<SlideDeckStudioProps> = ({
  newsInput,
  newsImageBase64,
  newsImageMime,
  newsVideoFrames,
  activePersona,
  projectMemory,
  activeGeminiModel,
  todayEstimatedTokens = 0,
  dailyTokenLimit = 1000000,
  resetSignal = 0,
  embedded = false,
  onSendToTts,
  onSendSlideToImageTools,
  attachedSlideImages = {},
  onAttachSlideImage,
  onClearSlideImage,
  onRecordUsage,
  onNotify,
}) => {
  const [slideSourceText, setSlideSourceText] = useState<string>('');
  const [deckStatusBanner, setDeckStatusBanner] = useState<string>('');
  const [isRunningDeck, setIsRunningDeck] = useState<boolean>(false);
  const [powerpointDeck, setPowerpointDeck] = useState<PowerPointDeckData | null>(null);
  const [isExportingDeck, setIsExportingDeck] = useState<boolean>(false);
  const [isExportingMp4, setIsExportingMp4] = useState<boolean>(false);
  const [mp4RenderPct, setMp4RenderPct] = useState<number>(0);
  const [copiedCopilotPrompt, setCopiedCopilotPrompt] = useState<boolean>(false);
  const [copiedSlidePromptNum, setCopiedSlidePromptNum] = useState<number | null>(null);

  // Customize Slide Deck states
  const [deckFormat, setDeckFormat] = useState<SlideDeckFormat>('presenter');
  const [deckLanguage, setDeckLanguage] = useState<string>('Persian (فارسی)');
  const [deckLength, setDeckLength] = useState<SlideDeckLength>('default');
  const [deckTheme, setDeckTheme] = useState<DeckThemeName>('navy_gold');
  const [layoutMode, setLayoutMode] = useState<SlideLayoutMode>('uniform');
  const [uniformTemplate, setUniformTemplate] = useState<string>('Split Standard');
  const [deckCustomPrompt, setDeckCustomPrompt] = useState<string>('');
  const [reviewOutlineFirst, setReviewOutlineFirst] = useState<boolean>(false);
  const [showSourcesDrawer, setShowSourcesDrawer] = useState<boolean>(false);
  const [deckSourcesSelection, setDeckSourcesSelection] = useState({
    newsInput: true,
    customText: true,
    newsImage: true,
    videoFrames: true,
    memoryAndPersona: true,
  });
  const [slideOutlineDraft, setSlideOutlineDraft] = useState<{
    deckTitle: string;
    deckSubtitle: string;
    slides: SlideOutlineItem[];
  } | null>(null);
  const [autoFetchWebImages, setAutoFetchWebImages] = useState<boolean>(true);
  const [isFetchingWebImages, setIsFetchingWebImages] = useState<boolean>(false);
  const [isGeneratingGraphics, setIsGeneratingGraphics] = useState<boolean>(false);

  // Interactive Sequential Slideshow Player & Live Slide Editor states
  const [deckViewMode, setDeckViewMode] = useState<'slideshow' | 'grid'>('slideshow');
  const [activeSlideIdx, setActiveSlideIdx] = useState<number>(0);
  const [isSlideshowPlaying, setIsSlideshowPlaying] = useState<boolean>(false);
  const [slideshowIntervalSec, setSlideshowIntervalSec] = useState<number>(5);
  const [slideTransition, setSlideTransition] = useState<'fade' | 'slide' | 'zoom' | 'flip' | 'none'>('slide');
  const [slideNavDir, setSlideNavDir] = useState<'next' | 'prev'>('next');
  const [slideCustomSearchQuery, setSlideCustomSearchQuery] = useState<string>('');
  const [isSearchingSingleSlideImg, setIsSearchingSingleSlideImg] = useState<boolean>(false);
  const [isFullscreenSlideshow, setIsFullscreenSlideshow] = useState<boolean>(false);

  const slideshowStageRef = useRef<HTMLDivElement | null>(null);
  const liveRenderTokenRef = useRef<number>(0);
  const liveRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRenderThrottleRef = useRef<number>(0);
  const photoRatioMapRef = useRef<Record<string, number>>({});
  const [isDraggingStagePhoto, setIsDraggingStagePhoto] = useState<boolean>(false);

  const isPersianDeck = /persian|فارسی/i.test(deckLanguage);

  const resolveDefaultSlideSearchQuery = (slide?: PowerPointSlideItem | null): string => {
    if (!slide) return '';
    const faQ = String(slide.imageSearchQuery || '').trim();
    const enQ = String(slide.imageSearchQueryEn || '').trim();
    if (isPersianDeck) {
      if (faQ && /[\u0600-\u06FF]/.test(faQ)) return faQ;
      return String(slide.title || faQ || enQ).trim();
    }
    return enQ || faQ || String(slide.title || '').trim();
  };

  const resetSlideStudio = () => {
    if (liveRenderTimerRef.current) {
      clearTimeout(liveRenderTimerRef.current);
      liveRenderTimerRef.current = null;
    }
    liveRenderTokenRef.current += 1;
    if (powerpointDeck?.slides.length && onClearSlideImage) {
      powerpointDeck.slides.forEach((s) => onClearSlideImage(s.slideNumber));
    }
    setSlideSourceText('');
    setDeckStatusBanner('');
    setPowerpointDeck(null);
    setIsExportingDeck(false);
    setIsExportingMp4(false);
    setMp4RenderPct(0);
    setCopiedCopilotPrompt(false);
    setCopiedSlidePromptNum(null);
    setDeckFormat('presenter');
    setDeckLanguage('Persian (فارسی)');
    setDeckLength('default');
    setDeckTheme('navy_gold');
    setLayoutMode('uniform');
    setUniformTemplate('Split Standard');
    setDeckCustomPrompt('');
    setReviewOutlineFirst(false);
    setAutoFetchWebImages(true);
    setIsFetchingWebImages(false);
    setShowSourcesDrawer(false);
    setSlideOutlineDraft(null);
    setIsGeneratingGraphics(false);
    setDeckViewMode('slideshow');
    setActiveSlideIdx(0);
    setIsSlideshowPlaying(false);
    setSlideshowIntervalSec(5);
    setSlideTransition('slide');
    setSlideNavDir('next');
    setSlideCustomSearchQuery('');
    setIsSearchingSingleSlideImg(false);
  };

  useEffect(() => {
    if (resetSignal > 0) {
      resetSlideStudio();
    }
  }, [resetSignal]);

  useEffect(() => {
    const slides = powerpointDeck?.slides || [];
    if (!slides.length) {
      if (isSlideshowPlaying) setIsSlideshowPlaying(false);
      return;
    }
    const safeIdx = Math.min(activeSlideIdx, slides.length - 1);
    if (safeIdx !== activeSlideIdx) {
      setActiveSlideIdx(safeIdx);
    }
    const current = slides[safeIdx];
    setSlideCustomSearchQuery(resolveDefaultSlideSearchQuery(current));
  }, [activeSlideIdx, powerpointDeck?.deckTitle, powerpointDeck?.slides.length, deckLanguage]);

  useEffect(() => {
    const total = powerpointDeck?.slides.length || 0;
    if (!isSlideshowPlaying || deckViewMode !== 'slideshow' || total <= 1) return;
    const ms = Math.max(2000, slideshowIntervalSec * 1000);
    const id = setInterval(() => {
      setSlideNavDir('next');
      setActiveSlideIdx((prev) => (prev + 1) % total);
    }, ms);
    return () => clearInterval(id);
  }, [isSlideshowPlaying, deckViewMode, slideshowIntervalSec, powerpointDeck?.slides.length]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreenSlideshow(document.fullscreenElement === slideshowStageRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const total = powerpointDeck?.slides.length || 0;
    if (!powerpointDeck || deckViewMode !== 'slideshow' || total <= 1) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsSlideshowPlaying(false);
        setSlideNavDir('prev');
        setActiveSlideIdx((prev) => (prev - 1 + total) % total);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsSlideshowPlaying(false);
        setSlideNavDir('next');
        setActiveSlideIdx((prev) => (prev + 1) % total);
      } else if (e.key === ' ' && isFullscreenSlideshow) {
        e.preventDefault();
        setIsSlideshowPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [powerpointDeck?.slides.length, deckViewMode, isFullscreenSlideshow]);

  const handleImportNewsInput = () => {
    const cleaned = cleanIncomingNewsText(newsInput);
    if (!cleaned) {
      onNotify('«ورودی خبر» خالی است.');
      return;
    }
    setSlideSourceText(cleaned);
    setDeckSourcesSelection((prev) => ({ ...prev, customText: true }));
    onNotify('متن از «ورودی خبر» به استودیوی ساخت اسلاید منتقل شد.');
  };

  const currentSlidePhotoUrl = (() => {
    const slides = powerpointDeck?.slides || [];
    const cur = slides[Math.min(activeSlideIdx, Math.max(0, slides.length - 1))];
    if (!cur) return '';
    return attachedSlideImages[cur.slideNumber] || cur.imageDataUrl || '';
  })();

  useEffect(() => {
    if (!currentSlidePhotoUrl || photoRatioMapRef.current[currentSlidePhotoUrl]) return;
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        photoRatioMapRef.current[currentSlidePhotoUrl] = probe.naturalWidth / probe.naturalHeight;
      }
    };
    probe.src = currentSlidePhotoUrl;
  }, [currentSlidePhotoUrl]);

  const availableSourceItems = [
    {
      key: 'newsInput' as const,
      label: '📰 متن «ورودی خبر»',
      available: Boolean(newsInput.trim()),
      detail: newsInput.trim() ? `${newsInput.trim().length.toLocaleString('fa-IR')} کاراکتر` : 'خالی',
    },
    {
      key: 'customText' as const,
      label: '✍️ متن اختصاصی بالای استودیو',
      available: Boolean(slideSourceText.trim()),
      detail: slideSourceText.trim()
        ? `${slideSourceText.trim().length.toLocaleString('fa-IR')} کاراکتر`
        : 'خالی',
    },
    {
      key: 'newsImage' as const,
      label: '🖼️ تصویر منبع خبر',
      available: Boolean(newsImageBase64),
      detail: newsImageBase64 ? 'پیوست شده' : 'ندارد',
    },
    {
      key: 'videoFrames' as const,
      label: '🎬 فریم‌های ویدیوی خبر',
      available: newsVideoFrames.length > 0,
      detail: newsVideoFrames.length > 0 ? `${newsVideoFrames.length} فریم` : 'ندارد',
    },
    {
      key: 'memoryAndPersona' as const,
      label: '🧠 پرسونای فعال و حافظه دائمی پروژه',
      available: true,
      detail: activePersona.name,
    },
  ];

  const activeSourcesCount = availableSourceItems.filter(
    (item) => item.available && deckSourcesSelection[item.key]
  ).length;

  const estimatedDeckTokens = (() => {
    const textChars =
      (deckSourcesSelection.newsInput ? newsInput.trim().length : 0) +
      (deckSourcesSelection.customText ? slideSourceText.trim().length : 0) +
      deckCustomPrompt.trim().length;
    const baseInputTok = Math.max(250, Math.ceil(textChars / 4));
    const slideFactor = deckLength === 'short' ? 650 : deckLength === 'long' ? 1750 : 1150;
    const formatMultiplier = deckFormat === 'detailed' ? 1.25 : 1.0;
    const outlineExtra = reviewOutlineFirst && !slideOutlineDraft ? 380 : 0;
    return Math.round(baseInputTok + slideFactor * formatMultiplier + outlineExtra);
  })();

  const buildSlideDeckSourcePayload = async () => {
    const textBlocks: string[] = [];
    if (deckSourcesSelection.newsInput && newsInput.trim()) {
      const resolvedNews = await resolveInputContent(newsInput.trim());
      textBlocks.push(`[منبع ۱: ورودی اصلی خبر]\n${resolvedNews}`);
    }
    if (deckSourcesSelection.customText && slideSourceText.trim()) {
      const resolvedCustom = await resolveInputContent(slideSourceText.trim());
      textBlocks.push(`[منبع ۲: متن اختصاصی استودیوی اسلاید]\n${resolvedCustom}`);
    }

    const mediaParts: GeneratePart[] = [];
    if (deckSourcesSelection.newsImage && newsImageBase64) {
      mediaParts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
    }
    if (deckSourcesSelection.videoFrames && newsVideoFrames.length > 0) {
      newsVideoFrames.slice(0, 2).forEach((b64) => {
        mediaParts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
      });
    }

    if (textBlocks.length === 0 && mediaParts.length === 0) {
      throw new Error(
        'حداقل یک منبع دارای محتوا (متن «ورودی خبر»، متن اختصاصی بالا، عکس یا فریم ویدیو) وارد یا انتخاب کنید.'
      );
    }

    const resolvedText =
      textBlocks.join('\n\n') || 'تصویر یا فریم‌های ویدیوی ضمیمه‌شده به عنوان منبع ارائه';

    const memoryHint = deckSourcesSelection.memoryAndPersona
      ? [
          `Persona: ${activePersona.name} (${activePersona.tone}, Vocab: ${activePersona.vocabularyStyle})`,
          projectMemory.preferredWords ? `واژگان پیشنهادی: ${projectMemory.preferredWords}` : '',
          projectMemory.forbiddenWords ? `واژگان ممنوعه: ${projectMemory.forbiddenWords}` : '',
          projectMemory.keyPeople ? `افراد کلیدی: ${projectMemory.keyPeople}` : '',
          projectMemory.permanentInstructions
            ? `دستورالعمل ثابت: ${projectMemory.permanentInstructions}`
            : '',
        ]
          .filter(Boolean)
          .join(' | ')
      : '';

    return { resolvedText, mediaParts, memoryHint };
  };

  const targetSlideCount = deckLength === 'short' ? 5 : deckLength === 'long' ? 12 : 8;

  const handleGenerateSlideOutline = async () => {
    setIsRunningDeck(true);
    setPowerpointDeck(null);
    setDeckStatusBanner('⏳ در حال طراحی طرح کلی (Outline) اسلایدها با جمینای برای بازبینی شما...');
    try {
      const { resolvedText, mediaParts, memoryHint } = await buildSlideDeckSourcePayload();
      const formatDirective =
        deckFormat === 'detailed'
          ? 'Detailed Deck (comprehensive, self-readable slides with rich factual detail and explanatory bullets)'
          : 'Presenter Slides (clean visual slides with concise talking points and strong presenter notes)';

      const layoutDirective =
        layoutMode === 'uniform'
          ? `CRITICAL UNIFORM TEMPLATE RULE (MANDATORY):
- The user explicitly chose UNIFORM / SIMILAR PAGES ("صفحات مشابه و همسان") across all slides of this multi-slide deck.
- EVERY slide (from Slide 1 to Slide ${targetSlideCount}) MUST use the exact same layout "${uniformTemplate}".
- Keep parallel structure, density, and visual rhythm consistent across every slide.`
          : `CRITICAL LAYOUT DIVERSITY RULES:
- Allowed layout values: "Cover Hero", "Split Standard", "Split Flipped", "Split Banner", "Stat Cards", "Timeline", "Comparison", "Quote", "Closing".
- Slide 1 MUST be "Cover Hero". The LAST slide MUST be "Closing".
- Middle slides MUST vary continuously across "Stat Cards", "Timeline", "Comparison", "Quote", "Split Standard", "Split Flipped", and "Split Banner". NEVER assign the same layout to two consecutive slides!`;

      const outlinePrompt = `You are an expert Presentation Architect powered by Gemini (Slide Deck Studio).
Create a structured ${targetSlideCount}-slide outline strictly grounded in the provided sources.

Settings:
- Format Style: ${formatDirective}
- Page Layout Mode: ${layoutMode === 'uniform' ? `UNIFORM PAGES ("${uniformTemplate}" for all slides)` : 'VARIED LAYOUTS'}
- Target Output Language: ${deckLanguage} (ALL titles, subtitle, and slide summaries MUST be written naturally in ${deckLanguage})
- Target Slide Count: ${targetSlideCount} slides
${deckCustomPrompt.trim() ? `- User Guidance (audience, style, focus): ${deckCustomPrompt.trim()}` : ''}
${memoryHint ? `- Context & Memory: ${memoryHint}` : ''}

Return STRICTLY valid JSON:
{
  "deckTitle": "عنوان جذاب و دقیق ارائه",
  "deckSubtitle": "زیرعنوان کوتاه توضیحی",
  "outline": [
    {
      "slideNumber": 1,
      "title": "عنوان اسلاید ۱",
      "summary": "خلاصه نکات کلیدی، داده‌ها و هدف این اسلاید در ۲ جمله",
      "layout": "${layoutMode === 'uniform' ? uniformTemplate : 'Cover Hero'}"
    }
  ]
}

${layoutDirective}
Never invent facts not present in the sources.

Sources:
${resolvedText}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        responseMimeType: 'application/json',
        parts: [{ text: outlinePrompt }, ...mediaParts],
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 650,
        'gemini'
      );

      const parsed = safeParseAiJsonObject(res.text);
      const rawOutline = Array.isArray(parsed?.outline) ? parsed.outline : [];
      if (!rawOutline.length) {
        throw new Error('طرح کلی معتبری دریافت نشد؛ لطفاً دوباره تلاش کنید.');
      }

      const middleRotation = [
        'Split Standard',
        'Stat Cards',
        'Split Flipped',
        'Comparison',
        'Timeline',
        'Split Banner',
        'Quote',
      ];
      const cleanSlides: SlideOutlineItem[] = rawOutline.map((item: any, idx: number) => {
        if (layoutMode === 'uniform') {
          return {
            slideNumber: idx + 1,
            title: String(item?.title || `اسلاید ${idx + 1}`).trim(),
            summary: String(item?.summary || '').trim(),
            layout: uniformTemplate,
          };
        }
        const rawLayout = String(item?.layout || '').trim();
        let resolvedLayout = SLIDE_LAYOUT_CHOICES.includes(rawLayout)
          ? rawLayout
          : middleRotation[idx % middleRotation.length];
        if (idx === 0) resolvedLayout = 'Cover Hero';
        else if (idx === rawOutline.length - 1 && rawOutline.length >= 3) resolvedLayout = 'Closing';
        return {
          slideNumber: idx + 1,
          title: String(item?.title || `اسلاید ${idx + 1}`).trim(),
          summary: String(item?.summary || '').trim(),
          layout: resolvedLayout,
        };
      });

      if (layoutMode === 'varied') {
        for (let i = 1; i < cleanSlides.length - 1; i++) {
          if (cleanSlides[i].layout === cleanSlides[i - 1].layout) {
            cleanSlides[i].layout =
              middleRotation.find(
                (lay) => lay !== cleanSlides[i - 1].layout && lay !== cleanSlides[i + 1]?.layout
              ) || middleRotation[i % middleRotation.length];
          }
        }
      }

      setSlideOutlineDraft({
        deckTitle: String(parsed?.deckTitle || 'ارائه اسلایدی').trim(),
        deckSubtitle: String(parsed?.deckSubtitle || '').trim(),
        slides: cleanSlides,
      });
      setDeckStatusBanner('');
      onNotify(`✅ طرح کلی (${cleanSlides.length} اسلاید) آماده شد! ساختار اسلایدها را بررسی و تایید کنید.`);
    } catch (err: any) {
      const msg = `❌ خطا در ساخت طرح کلی: ${err?.message || 'نامشخص'}`;
      setDeckStatusBanner(msg);
      onNotify(msg);
    } finally {
      setIsRunningDeck(false);
    }
  };

  const getDeckWithAttachedImages = (): PowerPointDeckData | null => {
    if (!powerpointDeck) return null;
    return {
      ...powerpointDeck,
      slides: powerpointDeck.slides.map((s) => ({
        ...s,
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      })),
    };
  };

  const enrichDeckWithImagesAndRenderCards = async (
    baseDeck: PowerPointDeckData,
    shouldFetchWeb: boolean,
    forceWebRefresh = false
  ): Promise<{ finalDeck: PowerPointDeckData; webFoundCount: number }> => {
    let workingSlides = baseDeck.slides.map((s) => ({
      ...s,
      imageDataUrl: forceWebRefresh ? undefined : attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      imageSourceTitle: forceWebRefresh ? undefined : s.imageSourceTitle,
      imageCandidates: forceWebRefresh ? undefined : s.imageCandidates,
    }));

    if (!forceWebRefresh && deckSourcesSelection.newsImage && newsImageBase64 && workingSlides.length > 0) {
      if (!workingSlides[0].imageDataUrl) {
        const mime = newsImageMime || 'image/jpeg';
        const newsDataUrl = `data:${mime};base64,${newsImageBase64}`;
        workingSlides[0] = {
          ...workingSlides[0],
          imageDataUrl: newsDataUrl,
          imageSourceTitle: 'تصویر پیوست خبر',
          imageCandidates: [{ dataUrl: newsDataUrl, sourceTitle: 'تصویر پیوست خبر' }],
        };
        if (onAttachSlideImage) onAttachSlideImage(workingSlides[0].slideNumber, newsDataUrl);
      }
    }

    let webFoundCount = 0;
    if (shouldFetchWeb) {
      setIsFetchingWebImages(true);
      try {
        const slidesNeedingWeb = workingSlides.filter((s) => !s.imageDataUrl);
        if (slidesNeedingWeb.length > 0) {
          const payload = slidesNeedingWeb.map((s) => {
            const preferredQ = resolveDefaultSlideSearchQuery(s);
            return {
              slideNumber: s.slideNumber,
              query: preferredQ,
              englishQuery: String(s.imageSearchQueryEn || '').trim() || undefined,
              slideText: `${s.title} — ${s.bullets.slice(0, 2).join(' / ')}`,
              fallbackQuery: s.title,
              deckQuery: baseDeck.deckTitle,
            };
          });
          const webMap = await fetchSlideWebImages(payload, { candidateLimit: 4 });
          workingSlides = workingSlides.map((s) => {
            const hit = webMap[s.slideNumber];
            if (hit?.dataUrl) {
              webFoundCount += 1;
              if (onAttachSlideImage) onAttachSlideImage(s.slideNumber, hit.dataUrl);
              const candidateList = [
                { dataUrl: hit.dataUrl, sourceTitle: hit.sourceTitle || 'تصویر پیشنهادی' },
                ...(Array.isArray(hit.alternatives) ? hit.alternatives : []),
              ];
              return {
                ...s,
                imageDataUrl: hit.dataUrl,
                imageSourceTitle: hit.sourceTitle || 'تصویر مرتبط از وب',
                imageCandidates: candidateList,
              };
            }
            return s;
          });
        }
      } catch {
        // Keep existing images if search hits transient network issue
      } finally {
        setIsFetchingWebImages(false);
      }
    }

    if (!forceWebRefresh && deckSourcesSelection.videoFrames && newsVideoFrames.length > 0) {
      let frameIdx = 0;
      workingSlides = workingSlides.map((s) => {
        if (!s.imageDataUrl && frameIdx < newsVideoFrames.length) {
          const frameDataUrl = `data:image/jpeg;base64,${newsVideoFrames[frameIdx]}`;
          frameIdx += 1;
          if (onAttachSlideImage) onAttachSlideImage(s.slideNumber, frameDataUrl);
          return {
            ...s,
            imageDataUrl: frameDataUrl,
            imageSourceTitle: `فریم ویدیوی منبع ${frameIdx}`,
          };
        }
        return s;
      });
    }

    const deckWithPhotos: PowerPointDeckData = {
      ...baseDeck,
      slides: workingSlides,
    };

    setIsGeneratingGraphics(true);
    try {
      const renderedSlides = await Promise.all(
        deckWithPhotos.slides.map(async (slide) => {
          const visualCardDataUrl = await renderSlideGraphicCardDataUrl(
            slide,
            deckWithPhotos,
            deckLanguage
          );
          return {
            ...slide,
            visualCardDataUrl,
          };
        })
      );
      return {
        finalDeck: { ...deckWithPhotos, slides: renderedSlides },
        webFoundCount,
      };
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleGenerateFinalSlideDeck = async (confirmedOutline?: {
    deckTitle: string;
    deckSubtitle: string;
    slides: SlideOutlineItem[];
  }) => {
    setIsRunningDeck(true);
    setDeckStatusBanner('⏳ در حال ساخت اسلایدهای نهایی، پرامپت تصاویر و یادداشت‌های گوینده...');
    try {
      const { resolvedText, mediaParts, memoryHint } = await buildSlideDeckSourcePayload();
      const slideCount = confirmedOutline ? confirmedOutline.slides.length : targetSlideCount;

      const formatSpec =
        deckFormat === 'detailed'
          ? `Format: DETAILED DECK (Self-readable presentation).
For EACH slide, write 3 to 4 crisp, informative bullet points (10–20 words each) containing specific facts, numbers, and clear context.`
          : `Format: PRESENTER SLIDES (Clean visual presentation).
For EACH slide, write 2 to 3 ultra-crisp, scannable key bullets (max 10 words each) plus concise "speakerNotes" (1 to 2 spoken sentences).`;

      const outlineSection = confirmedOutline
        ? `\nMANDATORY APPROVED OUTLINE (FOLLOW THIS EXACT SLIDE LIST & ORDER):\nDeck Title: ${confirmedOutline.deckTitle}\nDeck Subtitle: ${confirmedOutline.deckSubtitle}\n${confirmedOutline.slides
            .map((s, i) => `Slide ${i + 1}: Title="${s.title}" | Layout="${s.layout}" | Focus="${s.summary}"`)
            .join('\n')}\n`
        : '';

      const isUniformMode = layoutMode === 'uniform';
      const layoutDesignRules = isUniformMode
        ? `3. UNIFORM MULTI-SLIDE PAGES (MANDATORY):
   - ALL ${slideCount} slides MUST use the EXACT same layout "${uniformTemplate}".
   - Keep the bullet count, phrasing length, and structure uniform and parallel across every slide so the whole multi-slide series shares an identical visual template.${
     uniformTemplate === 'Stat Cards'
       ? '\n   - Since layout is "Stat Cards", start each bullet with a concrete number/metric token or key figure.'
       : uniformTemplate === 'Comparison'
         ? '\n   - Since layout is "Comparison", structure bullets cleanly in balanced pairs for side-by-side comparison.'
         : uniformTemplate === 'Quote'
           ? '\n   - Since layout is "Quote", put a strong central quote or highlight statement in bullet 1 and supporting context in bullets 2-3.'
           : ''
   }`
        : `3. NON-UNIFORM LAYOUT DIVERSITY (MANDATORY):
   - Slide 1 MUST use "Cover Hero".
   - The last slide MUST use "Closing".
   - Middle slides MUST rotate across "Stat Cards" (include concrete numbers/metrics in bullets), "Timeline" (chronological steps/dates), "Comparison" (contrasting two sides/pros-cons), "Quote" (a strong key quote/insight in the first bullet), "Split Standard", "Split Flipped", and "Split Banner".
   - NEVER use the same "layout" on two consecutive slides!`;

      const deckPrompt = `You are a master Presentation Designer & Visual Strategist powered by Gemini (Slide Deck Studio).
${formatSpec}

Configuration:
- Target Output Language: ${deckLanguage} (Write "deckTitle", "deckSubtitle", every slide's "title", "bullets", and "speakerNotes" strictly in natural ${deckLanguage})
- Exact Number of Slides: ${slideCount}
- Selected Theme: ${deckTheme}
- Page Layout Mode: ${isUniformMode ? `UNIFORM SIMILAR PAGES ("${uniformTemplate}")` : 'VARIED LAYOUTS'}
${deckCustomPrompt.trim() ? `- Custom User Guidance: ${deckCustomPrompt.trim()}` : ''}
${memoryHint ? `- Context & Project Memory: ${memoryHint}` : ''}
${outlineSection}

Return STRICTLY valid JSON matching this exact structure:
{
  "deckTitle": "عنوان دقیق و جذاب ارائه",
  "deckSubtitle": "زیرعنوان کوتاه توضیحی",
  "themeName": "${deckTheme}",
  "copilotPrompt": "ONE concise prompt (max 900 chars) for PowerPoint Copilot to build this ${slideCount}-slide deck in ${deckLanguage}.",
  "slides": [
    {
      "slideNumber": 1,
      "title": "عنوان اسلاید",
      "layout": "${isUniformMode ? uniformTemplate : 'Cover Hero / Split Standard / Split Flipped / Split Banner / Stat Cards / Timeline / Comparison / Quote / Closing'}",
      "bullets": ["نکته ۱", "نکته ۲", "نکته ۳"],
      "visualIdeaFa": "توضیح کوتاه فارسی درباره تصویر یا نمودار مناسب این اسلاید (حداکثر ۱۲ کلمه)",
      "imageSearchQuery": "Exact 2-5 PERSIAN word Web Image Search query matching THIS slide specific person, organization, place, or event (e.g. مریم رجوی پارلمان اروپا)",
      "imageSearchQueryEn": "Exact 2-5 ENGLISH word Web Image Search query for THIS EXACT SAME slide subject (e.g. Maryam Rajavi European Parliament Brussels)",
      "imagePrompt": "Concise 8-12 word English editorial photo prompt, widescreen 16:9",
      "speakerNotes": "متن کوتاه و روان گوینده (۱ تا ۲ جمله)"
    }
  ]
}

CRITICAL DESIGN & PHOTO RULES:
1. Ground ALL facts, numbers, dates, and names strictly in the source input. Never invent unverified claims.
2. Produce EXACTLY ${slideCount} slides numbered 1 to ${slideCount}.
${layoutDesignRules}
4. BILINGUAL IMAGE SEARCH QUERIES (CRITICAL FOR PHOTO RELEVANCE): For EVERY slide, write BOTH a highly specific 2–5 word Persian query ("imageSearchQuery") AND an accurate 2–5 word English query ("imageSearchQueryEn") matching THAT exact slide topic (use exact international English names of people, cities, organizations, or events; never repeat queries across slides; never include camera/style fluff).
5. "visualIdeaFa" MUST be written in Persian; "imagePrompt" MUST be in English.

Sources:
${resolvedText}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        systemInstruction:
          'You are a structured Presentation JSON API. Output ONLY valid, complete JSON matching the requested schema without markdown fences or extra prose.',
        responseMimeType: 'application/json',
        parts: [{ text: deckPrompt }, ...mediaParts],
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 1200,
        'gemini'
      );

      const parsed = safeParseAiJsonObject(res.text);
      const rawSlides = Array.isArray(parsed?.slides) ? parsed.slides : [];
      if (!rawSlides.length) {
        throw new Error('اسلایدی در خروجی دریافت نشد؛ لطفاً دوباره تلاش کنید.');
      }

      const middlePool = [
        'Split Standard',
        'Stat Cards',
        'Split Flipped',
        'Comparison',
        'Timeline',
        'Split Banner',
        'Quote',
      ];
      const slides: PowerPointSlideItem[] = rawSlides.map((s: any, idx: number) => {
        const rawLay = String(s?.layout || '').trim();
        let layoutVal = isUniformMode
          ? uniformTemplate
          : SLIDE_LAYOUT_CHOICES.includes(rawLay)
            ? rawLay
            : middlePool[idx % middlePool.length];
        if (!isUniformMode && !confirmedOutline) {
          if (idx === 0) layoutVal = 'Cover Hero';
          else if (idx === rawSlides.length - 1 && rawSlides.length >= 3) layoutVal = 'Closing';
        }
        if (confirmedOutline?.slides[idx]?.layout) {
          layoutVal = isUniformMode ? uniformTemplate : confirmedOutline.slides[idx].layout;
        }
        return {
          slideNumber: Number(s?.slideNumber) || idx + 1,
          title: String(s?.title || `اسلاید ${idx + 1}`).trim(),
          layout: layoutVal,
          bullets: Array.isArray(s?.bullets)
            ? s.bullets.map((b: any) => String(b).trim()).filter(Boolean)
            : typeof s?.bullets === 'string' && s.bullets.trim()
              ? s.bullets
                  .split('\n')
                  .map((b: string) => b.replace(/^[•\-*]\s*/, '').trim())
                  .filter(Boolean)
              : [],
          visualIdeaFa: String(s?.visualIdeaFa || '').trim(),
          imagePrompt: String(s?.imagePrompt || '').trim(),
          imageSearchQuery:
            isPersianDeck && s?.imageSearchQuery && !/[\u0600-\u06FF]/.test(String(s.imageSearchQuery))
              ? String(s?.title || s.imageSearchQuery || '').trim()
              : String(s?.imageSearchQuery || s?.title || '').trim(),
          imageSearchQueryEn: String(s?.imageSearchQueryEn || '').trim() || undefined,
          speakerNotes: String(s?.speakerNotes || '').trim(),
        };
      });

      if (!isUniformMode && !confirmedOutline && slides.length >= 3) {
        for (let i = 1; i < slides.length - 1; i++) {
          if (slides[i].layout === slides[i - 1].layout) {
            slides[i].layout =
              middlePool.find((lay) => lay !== slides[i - 1].layout && lay !== slides[i + 1]?.layout) ||
              middlePool[i % middlePool.length];
          }
        }
      }

      const fallbackCopilotPrompt = `Create a ${slides.length}-slide ${deckFormat === 'detailed' ? 'comprehensive' : 'clean visual presenter'} PowerPoint deck in ${deckLanguage} titled "${String(parsed?.deckTitle || confirmedOutline?.deckTitle || 'ارائه اسلایدی').trim()}". Use ${deckTheme} visual styling${isUniformMode ? ` with uniform ${uniformTemplate} layout across all slides` : ''} and summarize: ${slides.map((s) => `${s.slideNumber}. ${s.title}`).join(' | ')}`;

      const deckData: PowerPointDeckData = {
        deckTitle: String(parsed?.deckTitle || confirmedOutline?.deckTitle || 'ارائه اسلایدی').trim(),
        deckSubtitle: String(parsed?.deckSubtitle || confirmedOutline?.deckSubtitle || '').trim(),
        themeName: deckTheme,
        layoutMode,
        uniformLayout: isUniformMode ? uniformTemplate : undefined,
        copilotPrompt: String(parsed?.copilotPrompt || fallbackCopilotPrompt).trim(),
        slides,
      };

      setPowerpointDeck(deckData);
      setSlideOutlineDraft(null);
      setDeckStatusBanner(
        autoFetchWebImages
          ? '⏳ اسلایدها ساخته شدند؛ در حال دریافت عکس‌های مرتبط از وب و رندر نسخه گرافیکی ۱۶:۹...'
          : '⏳ اسلایدها ساخته شدند؛ در حال رندر نسخه گرافیکی ۱۶:۹...'
      );

      const { finalDeck, webFoundCount } = await enrichDeckWithImagesAndRenderCards(
        deckData,
        autoFetchWebImages,
        false
      );
      setActiveSlideIdx(0);
      setIsSlideshowPlaying(false);
      setDeckViewMode('slideshow');
      setPowerpointDeck(finalDeck);
      setDeckStatusBanner('');
      onNotify(
        isUniformMode
          ? `ارائه ${finalDeck.slides.length} اسلایدی با قالب همسان «${uniformTemplate}»${autoFetchWebImages ? ` و ${webFoundCount} عکس مرتبط` : ''} آماده شد!`
          : autoFetchWebImages
            ? `ارائه ${finalDeck.slides.length} اسلایدی با ${webFoundCount} عکس مرتبط از وب آماده شد!`
            : `ارائه ${finalDeck.slides.length} اسلایدی با چیدمان‌های متنوع آماده شد!`
      );
    } catch (err: any) {
      const msg = `❌ خطا در ساخت اسلایدها: ${err?.message || 'نامشخص'}`;
      setDeckStatusBanner(msg);
      onNotify(msg);
    } finally {
      setIsRunningDeck(false);
    }
  };

  const handleFetchWebImagesForDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    try {
      const { finalDeck, webFoundCount } = await enrichDeckWithImagesAndRenderCards(merged, true, true);
      setPowerpointDeck(finalDeck);
      onNotify(
        webFoundCount > 0
          ? `${webFoundCount} عکس مرتبط و غیرتکراری از جستجوی دوزبانه وب (فارسی و انگلیسی) برای اسلایدها جایگزین و رندر شد.`
          : 'عکس واقعی و مرتبطی در وب (فارسی و انگلیسی) یافت نشد؛ از آوردن عکس بی‌ربط جلوگیری شد و چیدمان گرافیکی به‌روزرسانی شد.'
      );
    } catch (err: any) {
      onNotify(`خطا در دریافت عکس وب: ${err?.message || 'نامشخص'}`);
    }
  };

  const handleBatchRenderGraphicSlides = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsGeneratingGraphics(true);
    try {
      const updatedSlides = await Promise.all(
        merged.slides.map(async (slide) => {
          const visualCardDataUrl = await renderSlideGraphicCardDataUrl(
            slide,
            merged,
            deckLanguage
          );
          return {
            ...slide,
            visualCardDataUrl,
          };
        })
      );
      setPowerpointDeck({
        ...merged,
        slides: updatedSlides,
      });
      onNotify(`نسخه گرافیکی ۱۶:۹ تمام ${updatedSlides.length} اسلاید آماده نمایش و دانلود PDF/PPTX شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت نسخه گرافیکی اسلایدها: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const renderFreshSlidesForExport = async (deckData: PowerPointDeckData): Promise<PowerPointDeckData> => {
    if (liveRenderTimerRef.current) {
      clearTimeout(liveRenderTimerRef.current);
      liveRenderTimerRef.current = null;
    }
    const freshSlides = await Promise.all(
      deckData.slides.map(async (slide) => ({
        ...slide,
        visualCardDataUrl: await renderSlideGraphicCardDataUrl(slide, deckData, deckLanguage),
      }))
    );
    return { ...deckData, slides: freshSlides };
  };

  const handleExportPdfDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const freshDeck = await renderFreshSlidesForExport(merged);
      const fileName = await exportDeckToPdf(freshDeck, deckLanguage);
      onNotify(`فایل یکجای PDF گرافیکی "${fileName}" آماده و دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت فایل PDF: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleExportVisualPptxDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const freshDeck = await renderFreshSlidesForExport(merged);
      const fileName = await exportDeckToVisualPptx(freshDeck, deckLanguage);
      onNotify(`فایل پاورپوینت تصویری "${fileName}" با یادداشت گوینده دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت پاورپوینت تصویری: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleExportPptxDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const fileName = await exportDeckToPptx(merged, deckLanguage);
      onNotify(`فایل پاورپوینت قابل ویرایش "${fileName}" آماده و دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت فایل پاورپوینت: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleExportDocxDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const fileName = await exportDeckToDocxForCopilot(merged, deckLanguage);
      onNotify(`فایل Word آماده Copilot ("${fileName}") دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت فایل Word: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleExportMp4Deck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged || !merged.slides.length || isExportingMp4) return;
    if (liveRenderTimerRef.current) {
      clearTimeout(liveRenderTimerRef.current);
      liveRenderTimerRef.current = null;
    }
    setIsExportingMp4(true);
    setMp4RenderPct(5);
    try {
      const cardUrls: string[] = [];
      for (let i = 0; i < merged.slides.length; i++) {
        const s = merged.slides[i];
        const cardUrl = await renderSlideGraphicCardDataUrl(s, merged, deckLanguage);
        cardUrls.push(cardUrl);
        setMp4RenderPct(5 + Math.round(((i + 1) / merged.slides.length) * 20));
      }

      const safeTitle =
        (merged.deckTitle || 'slides_video')
          .replace(/[\\/:*?"<>|]/g, ' ')
          .replace(/\s+/g, '_')
          .trim()
          .slice(0, 40) || 'slides_video';

      const { jobId } = await startVideoMakerJob({
        width: 1280,
        height: 720,
        fps: 30,
        baseName: safeTitle,
      });

      const perSlideDuration = Math.max(2, slideshowIntervalSec || 5);
      for (let i = 0; i < cardUrls.length; i++) {
        await uploadVideoMakerScene(jobId, {
          index: i,
          imageDataUrl: cardUrls[i],
          durationSec: perSlideDuration,
          motion: 'static',
        });
        setMp4RenderPct(25 + Math.round(((i + 1) / cardUrls.length) * 30));
      }

      await renderVideoMakerJob(jobId, {
        crossfadeSec: slideTransition === 'fade' ? 0.35 : 0,
        progressBarEnabled: false,
      });

      let finalMeta: { fileName: string; fileSize: number } | null = null;
      const startedAt = Date.now();
      while (Date.now() - startedAt < 5 * 60 * 1000) {
        await new Promise((r) => setTimeout(r, 500));
        const st = await pollVideoMakerStatus(jobId);
        if (st.status === 'error') {
          throw new Error(st.error || 'خطا در رندر ویدیوی اسلایدها');
        }
        setMp4RenderPct(Math.min(92, Math.max(55, Math.round(55 + (Number(st.progress || 0) * 0.37)))));
        if (st.status === 'done') {
          finalMeta = { fileName: st.fileName || `${safeTitle}.mp4`, fileSize: Number(st.fileSize || 0) };
          break;
        }
      }
      if (!finalMeta || !finalMeta.fileSize) {
        throw new Error('رندر ویدیو تکمیل نشد.');
      }

      const blob = await downloadVideoMakerMp4Blob(jobId, finalMeta.fileSize, (dlPct) => {
        setMp4RenderPct(92 + Math.round(dlPct * 0.08));
      });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = finalMeta.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
      onNotify(`🎬 ویدیوی اسلایدها "${finalMeta.fileName}" آماده و دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت ویدیوی MP4 اسلایدها: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingMp4(false);
      setMp4RenderPct(0);
    }
  };

  const handleSendDeckNotesToTts = () => {
    if (!powerpointDeck?.slides?.length) return;
    const combinedNotes = powerpointDeck.slides
      .map((s) => s.speakerNotes.trim() || `${s.title}. ${s.bullets.join('، ')}`)
      .filter(Boolean)
      .join('\n\n');
    if (!combinedNotes) {
      onNotify('یادداشت گوینده‌ای در اسلایدها یافت نشد.');
      return;
    }
    onSendToTts(combinedNotes);
    onNotify('متن کامل گویندگی تمام اسلایدها به استودیوی گفتار فارسی ارسال شد.');
  };

  const scheduleSingleSlideRender = (
    nextDeck: PowerPointDeckData,
    targetSlideNumber: number,
    immediate = false
  ) => {
    if (liveRenderTimerRef.current) {
      clearTimeout(liveRenderTimerRef.current);
      liveRenderTimerRef.current = null;
    }
    const token = ++liveRenderTokenRef.current;
    const executeRender = async () => {
      const target = nextDeck.slides.find((s) => s.slideNumber === targetSlideNumber);
      if (!target) return;
      const hydratedTarget: PowerPointSlideItem = {
        ...target,
        imageDataUrl: attachedSlideImages[target.slideNumber] || target.imageDataUrl,
      };
      try {
        const cardUrl = await renderSlideGraphicCardDataUrl(hydratedTarget, nextDeck, deckLanguage);
        if (liveRenderTokenRef.current !== token) return;
        setPowerpointDeck((prev) =>
          prev
            ? {
                ...prev,
                slides: prev.slides.map((s) =>
                  s.slideNumber === targetSlideNumber ? { ...s, visualCardDataUrl: cardUrl } : s
                ),
              }
            : prev
        );
      } catch {
        // Preserve text edits even if canvas render hits transient issue
      }
    };

    if (immediate) {
      void executeRender();
    } else {
      liveRenderTimerRef.current = setTimeout(() => {
        void executeRender();
      }, 210);
    }
  };

  const updateSlideLive = (
    slideIdx: number,
    updater: (s: PowerPointSlideItem) => PowerPointSlideItem,
    immediateRender = false
  ) => {
    if (!powerpointDeck || !powerpointDeck.slides[slideIdx]) return;
    const nextSlides = powerpointDeck.slides.map((s, idx) => (idx === slideIdx ? updater(s) : s));
    const nextDeckTitle = slideIdx === 0 ? nextSlides[0].title : powerpointDeck.deckTitle;
    const nextDeck: PowerPointDeckData = {
      ...powerpointDeck,
      deckTitle: nextDeckTitle,
      slides: nextSlides,
    };
    setPowerpointDeck(nextDeck);
    const targetSlideNumber = nextSlides[slideIdx].slideNumber;
    scheduleSingleSlideRender(nextDeck, targetSlideNumber, immediateRender);
  };

  const handleApplyLayoutToAllSlides = async (targetLayout: string) => {
    if (!powerpointDeck) return;
    setLayoutMode('uniform');
    setUniformTemplate(targetLayout);
    const updatedDeck: PowerPointDeckData = {
      ...powerpointDeck,
      layoutMode: 'uniform',
      uniformLayout: targetLayout,
      slides: powerpointDeck.slides.map((s) => ({
        ...s,
        layout: targetLayout,
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      })),
    };
    setPowerpointDeck(updatedDeck);
    setIsGeneratingGraphics(true);
    try {
      const reRendered = await Promise.all(
        updatedDeck.slides.map(async (s) => ({
          ...s,
          visualCardDataUrl: await renderSlideGraphicCardDataUrl(s, updatedDeck, deckLanguage),
        }))
      );
      setPowerpointDeck({ ...updatedDeck, slides: reRendered });
      onNotify(
        `قالب «${targetLayout}» روی تمام ${reRendered.length.toLocaleString('fa-IR')} اسلاید اعمال و یکسان‌سازی شد.`
      );
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleToggleDeckLayoutModeLive = async (nextMode: SlideLayoutMode) => {
    if (!powerpointDeck) return;
    setLayoutMode(nextMode);
    const activeLay =
      powerpointDeck.slides[activeSlideIdx]?.layout || powerpointDeck.uniformLayout || uniformTemplate;
    if (nextMode === 'uniform') {
      await handleApplyLayoutToAllSlides(activeLay);
      return;
    }
    const middlePool = [
      'Split Standard',
      'Stat Cards',
      'Split Flipped',
      'Comparison',
      'Timeline',
      'Split Banner',
      'Quote',
    ];
    const uniqueLayouts = new Set(powerpointDeck.slides.map((s) => s.layout));
    const shouldDiversify = powerpointDeck.layoutMode === 'uniform' || uniqueLayouts.size <= 1;
    const total = powerpointDeck.slides.length;
    const updatedDeck: PowerPointDeckData = {
      ...powerpointDeck,
      layoutMode: 'varied',
      uniformLayout: undefined,
      slides: powerpointDeck.slides.map((s, idx) => {
        let nextLayout = s.layout;
        if (shouldDiversify && total > 1) {
          if (idx === 0) nextLayout = 'Cover Hero';
          else if (idx === total - 1 && total >= 3) nextLayout = 'Closing';
          else nextLayout = middlePool[(idx - 1) % middlePool.length];
        }
        return {
          ...s,
          layout: nextLayout,
          imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
        };
      }),
    };
    setPowerpointDeck(updatedDeck);
    setIsGeneratingGraphics(true);
    try {
      const reRendered = await Promise.all(
        updatedDeck.slides.map(async (s) => ({
          ...s,
          visualCardDataUrl: await renderSlideGraphicCardDataUrl(s, updatedDeck, deckLanguage),
        }))
      );
      setPowerpointDeck({ ...updatedDeck, slides: reRendered });
      onNotify(
        shouldDiversify
          ? 'حالت چیدمان به «تنوع مستقل هر اسلاید» تغییر یافت و صفحات متنوع‌سازی شدند.'
          : 'حالت چیدمان به «تنوع مستقل هر اسلاید» تغییر یافت.'
      );
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleApplyPhotoToAllSlides = async (sourceSlide: PowerPointSlideItem, photoUrl: string) => {
    if (!powerpointDeck || !photoUrl) return;
    const updatedSlides = powerpointDeck.slides.map((s) => {
      if (onAttachSlideImage) onAttachSlideImage(s.slideNumber, photoUrl);
      return {
        ...s,
        imageDataUrl: photoUrl,
        imageSourceTitle: sourceSlide.imageSourceTitle || 'تصویر همسان مجموعه اسلاید',
        imagePosX: sourceSlide.imagePosX ?? 50,
        imagePosY: sourceSlide.imagePosY ?? 50,
        imageFit: sourceSlide.imageFit || 'cover',
        imageZoom: sourceSlide.imageZoom ?? 1,
      };
    });
    const updatedDeck: PowerPointDeckData = { ...powerpointDeck, slides: updatedSlides };
    setPowerpointDeck(updatedDeck);
    setIsGeneratingGraphics(true);
    try {
      const reRendered = await Promise.all(
        updatedDeck.slides.map(async (s) => ({
          ...s,
          visualCardDataUrl: await renderSlideGraphicCardDataUrl(s, updatedDeck, deckLanguage),
        }))
      );
      setPowerpointDeck({ ...updatedDeck, slides: reRendered });
      onNotify(
        `تصویر و کادربندی این صفحه روی تمام ${reRendered.length.toLocaleString('fa-IR')} اسلاید اعمال شد.`
      );
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const updateSlideTypography = (
    slideIdx: number,
    patch: Partial<SlideTextStyle>,
    immediateRender = true
  ) => {
    updateSlideLive(
      slideIdx,
      (s) => ({
        ...s,
        textStyle: {
          ...(powerpointDeck?.defaultTextStyle || {}),
          ...(s.textStyle || {}),
          ...patch,
        },
      }),
      immediateRender
    );
  };

  const handleApplyTypographyToAllSlides = async (styleToApply: SlideTextStyle) => {
    if (!powerpointDeck) return;
    const cleanStyle: SlideTextStyle = { ...styleToApply };
    const updatedDeck: PowerPointDeckData = {
      ...powerpointDeck,
      defaultTextStyle: cleanStyle,
      slides: powerpointDeck.slides.map((s) => ({
        ...s,
        textStyle: { ...cleanStyle },
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      })),
    };
    setPowerpointDeck(updatedDeck);
    setIsGeneratingGraphics(true);
    try {
      const reRendered = await Promise.all(
        updatedDeck.slides.map(async (s) => ({
          ...s,
          visualCardDataUrl: await renderSlideGraphicCardDataUrl(s, updatedDeck, deckLanguage),
        }))
      );
      setPowerpointDeck({ ...updatedDeck, slides: reRendered });
      onNotify('تنظیمات فونت، اندازه و رنگ متن روی تمام اسلایدها اعمال شد.');
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleResetSlideTypography = (slideIdx: number) => {
    updateSlideLive(
      slideIdx,
      (s) => ({
        ...s,
        textStyle: undefined,
      }),
      true
    );
  };

  const handleChangeDeckThemeLive = async (newTheme: DeckThemeName) => {
    setDeckTheme(newTheme);
    if (!powerpointDeck) return;
    const updatedDeck: PowerPointDeckData = {
      ...powerpointDeck,
      themeName: newTheme,
      slides: powerpointDeck.slides.map((s) => ({
        ...s,
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      })),
    };
    setPowerpointDeck(updatedDeck);
    setIsGeneratingGraphics(true);
    try {
      const reRendered = await Promise.all(
        updatedDeck.slides.map(async (s) => ({
          ...s,
          visualCardDataUrl: await renderSlideGraphicCardDataUrl(s, updatedDeck, deckLanguage),
        }))
      );
      setPowerpointDeck({ ...updatedDeck, slides: reRendered });
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleSelectCandidatePhoto = (
    slideNumber: number,
    cand: { dataUrl: string; sourceTitle: string }
  ) => {
    if (!powerpointDeck) return;
    if (onAttachSlideImage) onAttachSlideImage(slideNumber, cand.dataUrl);
    const nextSlides = powerpointDeck.slides.map((s) =>
      s.slideNumber === slideNumber
        ? {
            ...s,
            imageDataUrl: cand.dataUrl,
            imageSourceTitle: cand.sourceTitle,
            imagePosX: 50,
            imagePosY: 50,
            imageFit: 'cover' as const,
            imageZoom: 1,
          }
        : s
    );
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: nextSlides };
    setPowerpointDeck(nextDeck);
    const target = nextSlides.find((s) => s.slideNumber === slideNumber);
    if (target) {
      const token = ++liveRenderTokenRef.current;
      void renderSlideGraphicCardDataUrl(
        { ...target, imageDataUrl: cand.dataUrl },
        nextDeck,
        deckLanguage
      ).then((cardUrl) => {
        if (liveRenderTokenRef.current !== token) return;
        setPowerpointDeck((prev) =>
          prev
            ? {
                ...prev,
                slides: prev.slides.map((s) =>
                  s.slideNumber === slideNumber ? { ...s, visualCardDataUrl: cardUrl } : s
                ),
              }
            : prev
        );
      });
    }
  };

  const handleSearchSingleSlideWebImages = async (slideIdx: number, rawQuery: string) => {
    if (!powerpointDeck || !powerpointDeck.slides[slideIdx]) return;
    const targetSlide = powerpointDeck.slides[slideIdx];
    const customTrimmed = rawQuery.trim();
    const cleanQ = customTrimmed || resolveDefaultSlideSearchQuery(targetSlide);
    const hasPersianInCustom = /[\u0600-\u06FF]/.test(cleanQ);
    const hasLatinInCustom = /[A-Za-z]/.test(cleanQ);
    const englishQueryToSend = customTrimmed
      ? hasLatinInCustom && !hasPersianInCustom
        ? customTrimmed
        : undefined
      : String(targetSlide.imageSearchQueryEn || '').trim() || undefined;
    setIsSearchingSingleSlideImg(true);
    try {
      const webMap = await fetchSlideWebImages(
        [
          {
            slideNumber: targetSlide.slideNumber,
            query: cleanQ,
            englishQuery: englishQueryToSend,
            slideText: `${targetSlide.title} — ${targetSlide.bullets.slice(0, 2).join(' / ')}`,
            fallbackQuery: targetSlide.title,
            deckQuery: powerpointDeck.deckTitle,
          },
        ],
        { candidateLimit: 6 }
      );
      const hit = webMap[targetSlide.slideNumber];
      if (!hit?.dataUrl) {
        onNotify(
          `عکس واقعی و مرتبطی برای «${cleanQ}» در جستجوی دوزبانه وب یافت نشد؛ از آوردن عکس بی‌ربط جلوگیری شد.`
        );
        return;
      }
      const candidateList = [
        { dataUrl: hit.dataUrl, sourceTitle: hit.sourceTitle || 'تصویر پیشنهادی' },
        ...(Array.isArray(hit.alternatives) ? hit.alternatives : []),
      ];
      if (onAttachSlideImage) onAttachSlideImage(targetSlide.slideNumber, hit.dataUrl);
      const nextSlides = powerpointDeck.slides.map((s, idx) =>
        idx === slideIdx
          ? {
              ...s,
              imageSearchQuery: hasPersianInCustom ? cleanQ : s.imageSearchQuery,
              imageSearchQueryEn:
                hasLatinInCustom && !hasPersianInCustom ? cleanQ : s.imageSearchQueryEn,
              imageDataUrl: hit.dataUrl,
              imageSourceTitle: hit.sourceTitle || 'تصویر مرتبط از وب',
              imageCandidates: candidateList,
              imagePosX: 50,
              imagePosY: 50,
              imageFit: 'cover' as const,
              imageZoom: 1,
            }
          : s
      );
      const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: nextSlides };
      setPowerpointDeck(nextDeck);
      const renderedUrl = await renderSlideGraphicCardDataUrl(
        { ...nextSlides[slideIdx], imageDataUrl: hit.dataUrl },
        nextDeck,
        deckLanguage
      );
      setPowerpointDeck((prev) =>
        prev
          ? {
              ...prev,
              slides: prev.slides.map((s, idx) =>
                idx === slideIdx ? { ...s, visualCardDataUrl: renderedUrl } : s
              ),
            }
          : prev
      );
      onNotify(`${candidateList.length} عکس مرتبط برای اسلاید ${targetSlide.slideNumber} یافت شد!`);
    } catch (err: any) {
      onNotify(`خطا در جستجوی تصویر اسلاید: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsSearchingSingleSlideImg(false);
    }
  };

  const syncRenumberedSlideAttachments = (slidesList: PowerPointSlideItem[]) => {
    slidesList.forEach((s) => {
      if (s.imageDataUrl && onAttachSlideImage) {
        onAttachSlideImage(s.slideNumber, s.imageDataUrl);
      } else if (!s.imageDataUrl && onClearSlideImage) {
        onClearSlideImage(s.slideNumber);
      }
    });
  };

  const handleMoveSlideInDeck = (idx: number, direction: -1 | 1) => {
    if (!powerpointDeck) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= powerpointDeck.slides.length) return;
    setIsSlideshowPlaying(false);
    const hydrated = powerpointDeck.slides.map((s) => ({
      ...s,
      imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
    }));
    [hydrated[idx], hydrated[targetIdx]] = [hydrated[targetIdx], hydrated[idx]];
    const renumbered = hydrated.map((s, n) => ({ ...s, slideNumber: n + 1 }));
    syncRenumberedSlideAttachments(renumbered);
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: renumbered };
    setPowerpointDeck(nextDeck);
    setActiveSlideIdx(targetIdx);
  };

  const handleAddSlideInDeck = async () => {
    if (!powerpointDeck) return;
    setIsSlideshowPlaying(false);
    const insertAt = Math.min(powerpointDeck.slides.length, activeSlideIdx + 1);
    const hydrated: PowerPointSlideItem[] = powerpointDeck.slides.map((s) => ({
      ...s,
      imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
    }));
    const inheritedLayout =
      powerpointDeck.layoutMode === 'uniform'
        ? powerpointDeck.uniformLayout || powerpointDeck.slides[activeSlideIdx]?.layout || uniformTemplate
        : 'Split Standard';
    const newBlank: PowerPointSlideItem = {
      slideNumber: insertAt + 1,
      title: `اسلاید جدید ${insertAt + 1}`,
      layout: inheritedLayout,
      bullets: ['نکته کلیدی اول را اینجا بنویسید', 'نکته کلیدی دوم را اضافه کنید'],
      imagePrompt: 'clean modern editorial infographic background widescreen',
      imageSearchQuery: powerpointDeck.deckTitle,
      visualIdeaFa: 'اسلاید افزوده‌شده توسط کاربر',
      speakerNotes: '',
    };
    hydrated.splice(insertAt, 0, newBlank);
    const renumbered = hydrated.map((s, n) => ({ ...s, slideNumber: n + 1 }));
    syncRenumberedSlideAttachments(renumbered);
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: renumbered };
    setPowerpointDeck(nextDeck);
    setActiveSlideIdx(insertAt);
    scheduleSingleSlideRender(nextDeck, insertAt + 1, true);
  };

  const handleDeleteSlideInDeck = (idx: number) => {
    if (!powerpointDeck || powerpointDeck.slides.length <= 1) return;
    setIsSlideshowPlaying(false);
    const lastOldNum = powerpointDeck.slides.length;
    const filtered = powerpointDeck.slides
      .filter((_, sIdx) => sIdx !== idx)
      .map((s, n) => ({
        ...s,
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
        slideNumber: n + 1,
      }));
    syncRenumberedSlideAttachments(filtered);
    if (onClearSlideImage) onClearSlideImage(lastOldNum);
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: filtered };
    setPowerpointDeck(nextDeck);
    setActiveSlideIdx(Math.min(idx, filtered.length - 1));
  };

  const handleStartStagePhotoDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    slideIdx: number,
    slide: PowerPointSlideItem,
    photoUrl: string
  ) => {
    if (e.button !== 0 || !powerpointDeck) return;
    e.preventDefault();
    e.stopPropagation();
    const zoneEl = e.currentTarget;
    const rect = zoneEl.getBoundingClientRect();
    const boxW = Math.max(40, rect.width);
    const boxH = Math.max(40, rect.height);
    const imgRatio = photoRatioMapRef.current[photoUrl] || 16 / 9;
    const boxRatio = boxW / boxH;
    const fit = slide.imageFit === 'contain' ? 'contain' : 'cover';
    const zoom = Math.min(2.5, Math.max(1, Number(slide.imageZoom ?? 1)));

    let dw = boxW;
    let dh = boxH;
    if (fit === 'contain') {
      const scale = Math.min(boxW / imgRatio, boxH) * zoom;
      dw = imgRatio * scale;
      dh = scale;
    } else if (imgRatio > boxRatio) {
      dh = boxH * zoom;
      dw = dh * imgRatio;
    } else {
      dw = boxW * zoom;
      dh = dw / imgRatio;
    }

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startPosX = Number.isFinite(Number(slide.imagePosX)) ? Number(slide.imagePosX) : 50;
    const startPosY = Number.isFinite(Number(slide.imagePosY)) ? Number(slide.imagePosY) : 50;
    let latestPosX = startPosX;
    let latestPosY = startPosY;

    setIsDraggingStagePhoto(true);
    setIsSlideshowPlaying(false);

    const computeNextCoords = (clientX: number, clientY: number) => {
      const dx = clientX - startClientX;
      const dy = clientY - startClientY;
      const diffX = boxW - dw; // negative when image overflows box width
      const diffY = boxH - dh; // negative when image overflows box height

      const stepX =
        Math.abs(diffX) > 2
          ? diffX < 0
            ? -(dx / Math.abs(diffX)) * 100
            : (dx / diffX) * 100
          : -(dx / boxW) * 100;
      const stepY =
        Math.abs(diffY) > 2
          ? diffY < 0
            ? -(dy / Math.abs(diffY)) * 100
            : (dy / diffY) * 100
          : -(dy / boxH) * 100;

      latestPosX = Math.max(0, Math.min(100, Math.round(startPosX + stepX)));
      latestPosY = Math.max(0, Math.min(100, Math.round(startPosY + stepY)));
    };

    const onMove = (ev: PointerEvent) => {
      computeNextCoords(ev.clientX, ev.clientY);
      const now = Date.now();
      const shouldRenderNow = now - dragRenderThrottleRef.current >= 55;
      if (shouldRenderNow) {
        dragRenderThrottleRef.current = now;
      }
      updateSlideLive(
        slideIdx,
        (s) => ({ ...s, imagePosX: latestPosX, imagePosY: latestPosY }),
        shouldRenderNow
      );
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsDraggingStagePhoto(false);
      computeNextCoords(ev.clientX, ev.clientY);
      updateSlideLive(
        slideIdx,
        (s) => ({ ...s, imagePosX: latestPosX, imagePosY: latestPosY }),
        true
      );
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  interface SlideStudioHistorySnap {
    slideSourceText: string;
    deckFormat: SlideDeckFormat;
    deckLanguage: string;
    deckLength: SlideDeckLength;
    deckTheme: DeckThemeName;
    layoutMode: SlideLayoutMode;
    uniformTemplate: string;
    deckCustomPrompt: string;
    slideOutlineDraft: { deckTitle: string; deckSubtitle: string; slides: SlideOutlineItem[] } | null;
    powerpointDeck: PowerPointDeckData | null;
  }

  const getDeckSemanticKey = (deck: PowerPointDeckData | null) =>
    !deck
      ? ''
      : JSON.stringify({
          deckTitle: deck.deckTitle,
          deckSubtitle: deck.deckSubtitle,
          themeName: deck.themeName,
          layoutMode: deck.layoutMode,
          uniformLayout: deck.uniformLayout,
          defaultTextStyle: deck.defaultTextStyle,
          slides: deck.slides.map((s) => ({
            slideNumber: s.slideNumber,
            title: s.title,
            layout: s.layout,
            bullets: s.bullets,
            visualIdeaFa: s.visualIdeaFa,
            imagePrompt: s.imagePrompt,
            imageSearchQuery: s.imageSearchQuery,
            imageSearchQueryEn: s.imageSearchQueryEn,
            speakerNotes: s.speakerNotes,
            imageDataUrl: s.imageDataUrl,
            imagePosX: s.imagePosX,
            imagePosY: s.imagePosY,
            imageFit: s.imageFit,
            imageZoom: s.imageZoom,
            textStyle: s.textStyle,
          })),
        });

  const slideHistory = useSnapshotHistory<SlideStudioHistorySnap>({
    snapshot: {
      slideSourceText,
      deckFormat,
      deckLanguage,
      deckLength,
      deckTheme,
      layoutMode,
      uniformTemplate,
      deckCustomPrompt,
      slideOutlineDraft,
      powerpointDeck,
    },
    isEqual: (a, b) =>
      a.slideSourceText === b.slideSourceText &&
      a.deckFormat === b.deckFormat &&
      a.deckLanguage === b.deckLanguage &&
      a.deckLength === b.deckLength &&
      a.deckTheme === b.deckTheme &&
      a.layoutMode === b.layoutMode &&
      a.uniformTemplate === b.uniformTemplate &&
      a.deckCustomPrompt === b.deckCustomPrompt &&
      JSON.stringify(a.slideOutlineDraft) === JSON.stringify(b.slideOutlineDraft) &&
      getDeckSemanticKey(a.powerpointDeck) === getDeckSemanticKey(b.powerpointDeck),
    isImmediateChange: (a, b) =>
      Boolean(a.powerpointDeck) !== Boolean(b.powerpointDeck) ||
      (a.powerpointDeck?.slides.length ?? 0) !== (b.powerpointDeck?.slides.length ?? 0) ||
      Boolean(a.slideOutlineDraft) !== Boolean(b.slideOutlineDraft) ||
      a.deckFormat !== b.deckFormat ||
      a.deckLanguage !== b.deckLanguage ||
      a.deckLength !== b.deckLength ||
      a.deckTheme !== b.deckTheme ||
      a.layoutMode !== b.layoutMode ||
      a.uniformTemplate !== b.uniformTemplate,
    applySnapshot: (snap) => {
      setIsSlideshowPlaying(false);
      setSlideSourceText(snap.slideSourceText);
      setDeckFormat(snap.deckFormat);
      setDeckLanguage(snap.deckLanguage);
      setDeckLength(snap.deckLength);
      setDeckTheme(snap.deckTheme);
      setLayoutMode(snap.layoutMode);
      setUniformTemplate(snap.uniformTemplate);
      setDeckCustomPrompt(snap.deckCustomPrompt);
      setSlideOutlineDraft(snap.slideOutlineDraft);
      setPowerpointDeck(snap.powerpointDeck);
      const snapSlides = snap.powerpointDeck?.slides || [];
      syncRenumberedSlideAttachments(snapSlides);
      if (onClearSlideImage) {
        const validNums = new Set(snapSlides.map((s) => s.slideNumber));
        Object.keys(attachedSlideImages).forEach((k) => {
          const num = Number(k);
          if (Number.isFinite(num) && !validNums.has(num)) {
            onClearSlideImage(num);
          }
        });
      }
      if (snapSlides.length) {
        const safeTargetIdx = Math.min(activeSlideIdx, snapSlides.length - 1);
        setActiveSlideIdx(safeTargetIdx);
        const curNum = snapSlides[safeTargetIdx]?.slideNumber;
        if (snap.powerpointDeck && curNum) scheduleSingleSlideRender(snap.powerpointDeck, curNum, true);
      } else {
        setActiveSlideIdx(0);
      }
    },
  });

  const handleToggleFullscreenStage = async () => {
    const el = slideshowStageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      onNotify('مرورگر اجازه حالت تمام‌صفحه را مسدود کرد.');
    }
  };

  const handleClearPhotoOnSlide = (slideNumber: number) => {
    if (!powerpointDeck) return;
    if (onClearSlideImage) onClearSlideImage(slideNumber);
    const nextSlides = powerpointDeck.slides.map((s) =>
      s.slideNumber === slideNumber
        ? {
            ...s,
            imageDataUrl: undefined,
            imageSourceTitle: undefined,
            imagePosX: 50,
            imagePosY: 50,
            imageFit: 'cover' as const,
            imageZoom: 1,
          }
        : s
    );
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: nextSlides };
    setPowerpointDeck(nextDeck);
    const target = nextSlides.find((s) => s.slideNumber === slideNumber);
    if (target) {
      void renderSlideGraphicCardDataUrl(target, nextDeck, deckLanguage).then((cardUrl) => {
        setPowerpointDeck((prev) =>
          prev
            ? {
                ...prev,
                slides: prev.slides.map((s) =>
                  s.slideNumber === slideNumber ? { ...s, visualCardDataUrl: cardUrl } : s
                ),
              }
            : prev
        );
      });
    }
  };

  const handleSlideImageUpload = (slideNumber: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result;
      if (typeof dataUrl === 'string' && onAttachSlideImage) {
        onAttachSlideImage(slideNumber, dataUrl);
        const uploadedCand = { dataUrl, sourceTitle: 'تصویر آپلودشده' };
        setPowerpointDeck((prev) => {
          if (!prev) return prev;
          const nextSlides = prev.slides.map((s) =>
            s.slideNumber === slideNumber
              ? {
                  ...s,
                  imageDataUrl: dataUrl,
                  imageSourceTitle: 'تصویر آپلودشده',
                  imageCandidates: [uploadedCand, ...(s.imageCandidates || []).slice(0, 4)],
                  imagePosX: 50,
                  imagePosY: 50,
                  imageFit: 'cover' as const,
                  imageZoom: 1,
                }
              : s
          );
          const nextDeck: PowerPointDeckData = { ...prev, slides: nextSlides };
          const target = nextSlides.find((s) => s.slideNumber === slideNumber);
          if (target) {
            void renderSlideGraphicCardDataUrl(target, nextDeck, deckLanguage).then((cardUrl) => {
              setPowerpointDeck((cur) =>
                cur
                  ? {
                      ...cur,
                      slides: cur.slides.map((sl) =>
                        sl.slideNumber === slideNumber ? { ...sl, visualCardDataUrl: cardUrl } : sl
                      ),
                    }
                  : cur
              );
            });
          }
          return nextDeck;
        });
        onNotify(`تصویر روی اسلاید ${slideNumber} قرار گرفت و پیش‌نمایش و خروجی PDF/PPTX به‌روز شد.`);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className={embedded ? 'embedded-studio-inner' : 'card slide-studio-card'} id="slideDeckStudioCard">
      {/* نوار منبع سریع استودیوی ساخت اسلاید */}
      <div className="card-header-flex">
        <span style={{ fontSize: '0.78rem', color: '#94a3b8', fontWeight: 'bold' }}>
          ✍️ منبع متن اسلایدها (متصل به «ورودی خبر» یا متن اختصاصی):
        </span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn-single-run"
            style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
            title="متن فعلی «ورودی خبر» را داخل کادر اختصاصی زیر وارد می‌کند"
            onClick={handleImportNewsInput}
          >
            📥 دریافت از ورودی خبر
          </button>
          <UndoRedoControls
            canUndo={slideHistory.canUndo}
            canRedo={slideHistory.canRedo}
            onUndo={slideHistory.undo}
            onRedo={slideHistory.redo}
            compact
          />
          <button type="button" className="btn-reset-prominent is-compact" onClick={resetSlideStudio}>
            🧹 ریست پنل
          </button>
        </div>
      </div>

      <textarea
        style={{ height: 60, fontSize: '0.84rem', lineHeight: 1.55, marginBottom: 10 }}
        placeholder="اختیاری: اگر متنی جز «ورودی خبر» برای ساخت اسلایدها دارید اینجا بنویسید یا دکمه «دریافت از ورودی خبر» را بزنید..."
        value={slideSourceText}
        onChange={(e) => setSlideSourceText(e.target.value)}
      />

      {/* پنل تنظیمات و سفارشی‌سازی ارائه اسلایدی */}
      <div className="nb-deck-customizer">
        <div className="nb-deck-header">
          <div className="nb-deck-title-group">
            <span style={{ fontSize: '1.05rem' }} aria-hidden="true">📊</span>
            <div>
              <div className="nb-deck-heading">تنظیمات استودیوی ساخت اسلاید</div>
              <div className="nb-deck-sub">
                تعیین قالب متن، تنوع یا یکسان‌سازی صفحات مشابه هم، زبان، تعداد اسلاید، منابع و بازبینی ساختار
              </div>
            </div>
          </div>
        </div>

        {/* ۱. قالب ارائه (Format) */}
        <div className="nb-field-label">قالب محتوا (Format)</div>
        <div className="nb-format-grid">
          <button
            type="button"
            className={`nb-format-card ${deckFormat === 'detailed' ? 'active' : ''}`}
            onClick={() => setDeckFormat('detailed')}
          >
            <div className="nb-format-card-top">
              <span className="nb-format-title">ارائه کامل و خودخوان (Detailed Deck)</span>
              <span className="nb-format-radio">{deckFormat === 'detailed' ? '✓' : ''}</span>
            </div>
            <div className="nb-format-desc">
              ارائه‌ای جامع با متن کامل، جزئیات و داده‌های دقیق؛ مناسب برای ارسال و مطالعه مستقل.
            </div>
          </button>

          <button
            type="button"
            className={`nb-format-card ${deckFormat === 'presenter' ? 'active' : ''}`}
            onClick={() => setDeckFormat('presenter')}
          >
            <div className="nb-format-card-top">
              <span className="nb-format-title">اسلایدهای سخنرانی (Presenter Slides) (پیش‌فرض)</span>
              <span className="nb-format-radio">{deckFormat === 'presenter' ? '✓' : ''}</span>
            </div>
            <div className="nb-format-desc">
              اسلایدهای خلوت و دیداری با تیتر و نکات کوتاه به همراه یادداشت گوینده برای ارائه زنده یا ویدیو.
            </div>
          </button>
        </div>

        {/* ۲. چیدمان صفحات در ارائه چنداسلایده: متنوع یا صفحات مشابه هم */}
        <div className="nb-field-label" style={{ marginTop: 4 }}>
          ساختار و چیدمان صفحات در مجموعه چنداسلایده (Page Consistency)
        </div>
        <div className="nb-format-grid">
          <button
            type="button"
            className={`nb-format-card ${layoutMode === 'varied' ? 'active' : ''}`}
            onClick={() => setLayoutMode('varied')}
          >
            <div className="nb-format-card-top">
              <span className="nb-format-title">🎨 چیدمان متنوع و ترکیبی</span>
              <span className="nb-format-radio">{layoutMode === 'varied' ? '✓' : ''}</span>
            </div>
            <div className="nb-format-desc">
              هر اسلاید متناسب با موضوع، چیدمان متفاوتی می‌گیرد (کاور، کارت آمار، خط زمانی، مقایسه، نقل‌قول و پایانی).
            </div>
          </button>

          <button
            type="button"
            className={`nb-format-card ${layoutMode === 'uniform' ? 'active' : ''}`}
            onClick={() => setLayoutMode('uniform')}
          >
            <div className="nb-format-card-top">
              <span className="nb-format-title">📑 صفحات مشابه و همسان (قالب واحد) (پیش‌فرض)</span>
              <span className="nb-format-radio">{layoutMode === 'uniform' ? '✓' : ''}</span>
            </div>
            <div className="nb-format-desc">
              تمام صفحات این کار چنداسلایده دقیقاً با یک قالب ثابت و چیدمان یکسان ساخته می‌شوند (مناسب سری و کاروسل یکدست).
            </div>
          </button>
        </div>

        {layoutMode === 'uniform' && (
          <div className="nb-uniform-picker-box">
            <div className="nb-field-label" style={{ marginBottom: 6 }}>
              انتخاب قالب یکسان برای تمام {targetSlideCount.toLocaleString('fa-IR')} صفحه:
            </div>
            <div className="nb-uniform-template-grid">
              {UNIFORM_TEMPLATE_OPTIONS.map((tpl) => {
                const isSelected = uniformTemplate === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`nb-uniform-tpl-card ${isSelected ? 'active' : ''}`}
                    onClick={() => setUniformTemplate(tpl.id)}
                  >
                    <div className="nb-uniform-tpl-top">
                      {renderTemplateWireframeSvg(tpl.id)}
                      <span className="nb-format-radio">{isSelected ? '✓' : ''}</span>
                    </div>
                    <div className="nb-uniform-tpl-title">{tpl.title}</div>
                    <div className="nb-uniform-tpl-desc">{tpl.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ۳. ردیف زبان، طول ارائه، تم و منابع */}
        <div className="nb-options-row">
          <div className="nb-option-col">
            <label className="nb-field-label" htmlFor="nbDeckLangSelect">
              انتخاب زبان (Language)
            </label>
            <select
              id="nbDeckLangSelect"
              className="select-style nb-select"
              value={deckLanguage}
              onChange={(e) => setDeckLanguage(e.target.value)}
            >
              {SLIDE_DECK_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <div className="nb-option-col">
            <label className="nb-field-label" htmlFor="nbDeckLengthSelect">
              تعداد اسلاید / طول ارائه (Length)
            </label>
            <select
              id="nbDeckLengthSelect"
              className="select-style nb-select"
              value={deckLength}
              onChange={(e) => setDeckLength(e.target.value as SlideDeckLength)}
            >
              <option value="short">کوتاه (۵ اسلاید)</option>
              <option value="default">پیش‌فرض / متعادل (۸ اسلاید)</option>
              <option value="long">جامع و مفصل (۱۲ اسلاید)</option>
            </select>
          </div>

          <div className="nb-option-col">
            <label className="nb-field-label" htmlFor="nbDeckThemeSelect">
              تم رنگی و بصری (Theme)
            </label>
            <select
              id="nbDeckThemeSelect"
              className="select-style nb-select"
              value={deckTheme}
              onChange={(e) => setDeckTheme(e.target.value as DeckThemeName)}
            >
              <option value="navy_gold">سرمه‌ای و طلایی (Navy Gold)</option>
              <option value="editorial_dark">تاریک تحریریه (Editorial Dark)</option>
              <option value="clean_sky">روشن آسمان (Clean Sky)</option>
              <option value="crimson_news">سرخ خبری (Crimson News)</option>
            </select>
          </div>

          <div className="nb-option-col">
            <span className="nb-field-label">منابع ساخت ارائه (Sources)</span>
            <button
              type="button"
              className={`nb-sources-trigger ${showSourcesDrawer ? 'is-open' : ''}`}
              onClick={() => setShowSourcesDrawer((v) => !v)}
            >
              <span>{activeSourcesCount.toLocaleString('fa-IR')} منبع فعال</span>
              <span>{showSourcesDrawer ? '▴' : '▾'}</span>
            </button>
          </div>
        </div>

        {showSourcesDrawer && (
          <div className="nb-sources-drawer">
            <div className="nb-sources-grid">
              {availableSourceItems.map((srcItem) => (
                <label
                  key={srcItem.key}
                  className={`nb-source-check ${!srcItem.available ? 'is-empty' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={deckSourcesSelection[srcItem.key]}
                    disabled={!srcItem.available}
                    onChange={(e) =>
                      setDeckSourcesSelection((prev) => ({
                        ...prev,
                        [srcItem.key]: e.target.checked,
                      }))
                    }
                  />
                  <span className="nb-source-name">{srcItem.label}</span>
                  <span className="nb-source-meta">{srcItem.detail}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* ۴. توضیح هدف، مخاطب و سبک */}
        <div className="nb-prompt-block">
          <label className="nb-field-label" htmlFor="nbDeckCustomPrompt">
            توصیف ارائه دلخواه شما (مخاطب، سبک و تمرکز کلیدی)
          </label>
          <textarea
            id="nbDeckCustomPrompt"
            className="nb-prompt-textarea"
            rows={2}
            placeholder="مثلاً: یک ارائه گام‌به‌گام برای مخاطب عمومی با لحن شفاف، نمودارهای آماری و نتیجه‌گیری اجرایی بساز..."
            value={deckCustomPrompt}
            onChange={(e) => setDeckCustomPrompt(e.target.value)}
          />
        </div>

        {/* ۵. کلید دریافت خودکار عکس وب + بازبینی طرح کلی */}
        <div className="nb-outline-toggle-row">
          <div className="nb-outline-toggle-text">
            <div className="nb-outline-toggle-title">
              یافتن خودکار عکس مرتبط از جستجوی وب برای هر اسلاید (رایگان و هماهنگ با جمینای)
            </div>
            <div className="nb-outline-toggle-sub">
              بدون نیاز به کلید پولی؛ جمینای عبارت جستجوی دقیق هر اسلاید را می‌سازد و تصویر مرتبط از جستجوی وب روی اسلاید قرار می‌گیرد.
            </div>
          </div>
          <label className="nb-switch" aria-label="دریافت خودکار عکس از وب">
            <input
              type="checkbox"
              checked={autoFetchWebImages}
              onChange={(e) => setAutoFetchWebImages(e.target.checked)}
            />
            <span className="nb-switch-slider" />
          </label>
        </div>

        <div className="nb-outline-toggle-row">
          <div className="nb-outline-toggle-text">
            <div className="nb-outline-toggle-title">
              بازبینی و ویرایش طرح کلی اسلایدها پیش از ساخت نهایی (Review slide outline)
            </div>
            <div className="nb-outline-toggle-sub">
              اگر روشن باشد، ابتدا ساختار و تیتر اسلایدها ساخته می‌شود تا قبل از تولید متن کامل و خروجی گرافیکی، آن‌ها را ویرایش کنید.
            </div>
          </div>
          <label className="nb-switch" aria-label="بازبینی طرح کلی اسلایدها">
            <input
              type="checkbox"
              checked={reviewOutlineFirst}
              onChange={(e) => setReviewOutlineFirst(e.target.checked)}
            />
            <span className="nb-switch-slider" />
          </label>
        </div>

        {/* ۶. نوار مصرف هوش مصنوعی + دکمه تولید */}
        <div className="nb-footer-bar">
          <div className="nb-usage-box">
            <div className="nb-usage-head">
              <span>مصرف هوش مصنوعی (AI Usage)</span>
              <span className="nb-usage-nums">
                مصرف امروز: {todayEstimatedTokens.toLocaleString('fa-IR')} · تخمین این ارائه: ~
                {estimatedDeckTokens.toLocaleString('fa-IR')} توکن
              </span>
            </div>
            <div className="nb-usage-track">
              <div
                className="nb-usage-used"
                style={{
                  width: `${Math.min(100, (todayEstimatedTokens / Math.max(10000, dailyTokenLimit)) * 100)}%`,
                }}
              />
              <div
                className="nb-usage-est"
                style={{
                  width: `${Math.min(
                    100 - Math.min(100, (todayEstimatedTokens / Math.max(10000, dailyTokenLimit)) * 100),
                    Math.max(3, (estimatedDeckTokens / Math.max(10000, dailyTokenLimit)) * 100)
                  )}%`,
                }}
              />
            </div>
            <div className="nb-usage-legend">
              <span>
                <span className="nb-dot-used" aria-hidden="true" /> استفاده‌شده امروز
              </span>
              <span>
                <span className="nb-dot-est" aria-hidden="true" /> تخمین این درخواست
              </span>
            </div>
          </div>

          <div className="nb-action-btns">
            {reviewOutlineFirst ? (
              <button
                type="button"
                className="nb-btn-primary"
                disabled={isRunningDeck}
                onClick={handleGenerateSlideOutline}
              >
                {isRunningDeck ? '⏳ در حال طراحی طرح کلی...' : '📋 تولید طرح کلی برای بازبینی'}
              </button>
            ) : (
              <button
                type="button"
                className="nb-btn-primary"
                disabled={isRunningDeck}
                onClick={() => handleGenerateFinalSlideDeck()}
              >
                {isRunningDeck ? '⏳ در حال ساخت اسلایدها...' : '🚀 تولید فوری اسلایدها'}
              </button>
            )}
          </div>
        </div>
      </div>

      {deckStatusBanner && (
        <div
          style={{
            marginTop: 10,
            padding: '8px 12px',
            borderRadius: 8,
            border: deckStatusBanner.startsWith('❌') ? '1px solid #ef4444' : '1px solid #38bdf8',
            background: deckStatusBanner.startsWith('❌') ? 'rgba(239,68,68,0.1)' : 'rgba(56,189,248,0.1)',
            color: deckStatusBanner.startsWith('❌') ? '#fca5a5' : '#7dd3fc',
            fontSize: '0.8rem',
            fontWeight: 600,
          }}
        >
          {deckStatusBanner}
        </div>
      )}

      {/* مرحله بازبینی و ویرایش طرح کلی (Outline Editor) */}
      {slideOutlineDraft && (
        <div className="nb-outline-editor" style={{ marginTop: 12 }}>
          <div className="card-header-flex" style={{ marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: '0.92rem', fontWeight: 800, color: '#38bdf8' }}>
                ✏️ بازبینی و ویرایش طرح کلی اسلایدها ({slideOutlineDraft.slides.length.toLocaleString('fa-IR')} اسلاید)
              </div>
              <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
                تیترها، چیدمان و محور محتوای هر اسلاید را دلخواه ویرایش، جابه‌جا یا اضافه کنید و سپس اسلایدهای نهایی را بسازید.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
                title="تنظیم چیدمان تمام اسلایدهای طرح کلی مشابه قالب اسلاید اول"
                onClick={() => {
                  const rawFirst = slideOutlineDraft.slides[0]?.layout || uniformTemplate;
                  const firstLayout = UNIFORM_TEMPLATE_OPTIONS.some((opt) => opt.id === rawFirst)
                    ? rawFirst
                    : 'Split Standard';
                  setLayoutMode('uniform');
                  setUniformTemplate(firstLayout);
                  setSlideOutlineDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          slides: prev.slides.map((s) => ({ ...s, layout: firstLayout })),
                        }
                      : prev
                  );
                  onNotify(`همه اسلایدهای طرح کلی روی قالب «${firstLayout}» یکسان شدند.`);
                }}
              >
                📑 یکسان‌سازی همه با اسلاید ۱
              </button>
              <button
                type="button"
                className="btn-single-run"
                onClick={() =>
                  setSlideOutlineDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          slides: [
                            ...prev.slides,
                            {
                              slideNumber: prev.slides.length + 1,
                              title: `اسلاید جدید ${prev.slides.length + 1}`,
                              summary: 'محور و نکات کلیدی این اسلاید...',
                              layout:
                                layoutMode === 'uniform'
                                  ? prev.slides[0]?.layout || uniformTemplate
                                  : 'Split Standard',
                            },
                          ],
                        }
                      : prev
                  )
                }
              >
                ➕ افزودن اسلاید
              </button>
              <button
                type="button"
                className="btn-copy"
                onClick={() => setSlideOutlineDraft(null)}
              >
                ↩️ بازگشت
              </button>
              <button
                type="button"
                className="nb-btn-primary"
                disabled={isRunningDeck || slideOutlineDraft.slides.length === 0}
                onClick={() => handleGenerateFinalSlideDeck(slideOutlineDraft)}
              >
                {isRunningDeck ? '⏳ در حال ساخت نهایی...' : '✨ تایید ساختار و ساخت اسلایدهای نهایی'}
              </button>
            </div>
          </div>

          <div className="nb-outline-meta-inputs">
            <input
              type="text"
              className="nb-outline-input"
              value={slideOutlineDraft.deckTitle}
              placeholder="عنوان اصلی ارائه..."
              onChange={(e) =>
                setSlideOutlineDraft((prev) => (prev ? { ...prev, deckTitle: e.target.value } : prev))
              }
            />
            <input
              type="text"
              className="nb-outline-input"
              value={slideOutlineDraft.deckSubtitle}
              placeholder="زیرعنوان توضیحی..."
              onChange={(e) =>
                setSlideOutlineDraft((prev) =>
                  prev ? { ...prev, deckSubtitle: e.target.value } : prev
                )
              }
            />
          </div>

          <div className="nb-outline-list">
            {slideOutlineDraft.slides.map((item, idx) => (
              <div key={`outline_${idx}`} className="nb-outline-row">
                <div className="nb-outline-row-head">
                  <span className="pptx-slide-num-badge">اسلاید {idx + 1}</span>
                  <select
                    className="select-mini"
                    value={item.layout}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSlideOutlineDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              slides: prev.slides.map((s, sIdx) =>
                                sIdx === idx ? { ...s, layout: val } : s
                              ),
                            }
                          : prev
                      );
                    }}
                  >
                    {SLIDE_LAYOUT_CHOICES.map((lay) => (
                      <option key={lay} value={lay}>
                        {lay}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: 'flex', gap: 4, marginRight: 'auto' }}>
                    <button
                      type="button"
                      className="btn-copy"
                      disabled={idx === 0}
                      onClick={() =>
                        setSlideOutlineDraft((prev) => {
                          if (!prev || idx === 0) return prev;
                          const next = [...prev.slides];
                          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                          return {
                            ...prev,
                            slides: next.map((s, n) => ({ ...s, slideNumber: n + 1 })),
                          };
                        })
                      }
                    >
                      ⬆️
                    </button>
                    <button
                      type="button"
                      className="btn-copy"
                      disabled={idx === slideOutlineDraft.slides.length - 1}
                      onClick={() =>
                        setSlideOutlineDraft((prev) => {
                          if (!prev || idx === prev.slides.length - 1) return prev;
                          const next = [...prev.slides];
                          [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                          return {
                            ...prev,
                            slides: next.map((s, n) => ({ ...s, slideNumber: n + 1 })),
                          };
                        })
                      }
                    >
                      ⬇️
                    </button>
                    <button
                      type="button"
                      className="btn-copy"
                      style={{ background: '#dc2626', color: '#fff' }}
                      disabled={slideOutlineDraft.slides.length <= 1}
                      onClick={() =>
                        setSlideOutlineDraft((prev) => {
                          if (!prev || prev.slides.length <= 1) return prev;
                          const next = prev.slides
                            .filter((_, sIdx) => sIdx !== idx)
                            .map((s, n) => ({ ...s, slideNumber: n + 1 }));
                          return { ...prev, slides: next };
                        })
                      }
                    >
                      🗑️
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  className="nb-outline-input"
                  value={item.title}
                  placeholder="تیتر اسلاید..."
                  onChange={(e) => {
                    const val = e.target.value;
                    setSlideOutlineDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            slides: prev.slides.map((s, sIdx) =>
                              sIdx === idx ? { ...s, title: val } : s
                            ),
                          }
                        : prev
                    );
                  }}
                />
                <textarea
                  className="nb-outline-textarea"
                  rows={2}
                  value={item.summary}
                  placeholder="خلاصه محورها و داده‌های این اسلاید..."
                  onChange={(e) => {
                    const val = e.target.value;
                    setSlideOutlineDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            slides: prev.slides.map((s, sIdx) =>
                              sIdx === idx ? { ...s, summary: val } : s
                            ),
                          }
                        : prev
                    );
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* نمایش خروجی کامل ارائه + پیش‌نمایش پشت‌سرهم + خروجی PDF و PPTX */}
      {powerpointDeck && (
        <div className="pptx-deck-studio-box">
          <div className="card-header-flex" style={{ marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 'bold', color: '#facc15' }}>
                📊 {powerpointDeck.deckTitle}
              </div>
              {powerpointDeck.deckSubtitle && (
                <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginTop: 2 }}>
                  {powerpointDeck.deckSubtitle}
                </div>
              )}
              <div style={{ fontSize: '0.72rem', color: '#7dd3fc', marginTop: 3 }}>
                {powerpointDeck.layoutMode === 'uniform'
                  ? `حالت: صفحات مشابه و همسان (${powerpointDeck.uniformLayout || powerpointDeck.slides[0]?.layout || 'Split Standard'})`
                  : 'حالت: چیدمان متنوع هر صفحه'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-single-run"
                disabled={isFetchingWebImages || isGeneratingGraphics}
                style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                onClick={handleFetchWebImagesForDeck}
                title="جستجو و جایگزینی عکس مرتبط از موتورهای جستجوی وب برای همه اسلایدها"
              >
                {isFetchingWebImages ? '⏳ در حال جستجوی عکس از وب...' : '🌐 دریافت/نوسازی عکس وب'}
              </button>
              <button
                type="button"
                className="btn-single-run"
                disabled={isGeneratingGraphics || isFetchingWebImages}
                style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
                onClick={handleBatchRenderGraphicSlides}
                title="رندر کارت‌های گرافیکی ۱۶:۹ آماده برای تمام اسلایدها"
              >
                {isGeneratingGraphics ? '⏳ در حال رندر کارت‌های گرافیکی...' : '🎨 رندر مجدد نسخه گرافیکی'}
              </button>
              <button
                type="button"
                className="btn-download"
                disabled={isExportingDeck}
                style={{ background: '#dc2626', borderColor: '#ef4444' }}
                onClick={handleExportPdfDeck}
                title="دانلود یکجای تمام اسلایدهای گرافیکی در یک فایل PDF با نسبت ۱۶:۹"
              >
                {isExportingDeck ? '⏳ در حال ساخت...' : '📕 دانلود PDF گرافیکی (.pdf)'}
              </button>
              <button
                type="button"
                className="btn-download"
                disabled={isExportingDeck}
                style={{ background: '#0284c7', borderColor: '#38bdf8' }}
                onClick={handleExportVisualPptxDeck}
                title="دانلود پاورپوینت تصویری تمام‌صفحه با کیفیت ۱۶:۹ و یادداشت گوینده"
              >
                {isExportingDeck ? '⏳ در حال ساخت...' : '🖼️ پاورپوینت تصویری (.pptx)'}
              </button>
              <button
                type="button"
                className="btn-download"
                disabled={isExportingDeck || isExportingMp4}
                onClick={handleExportPptxDeck}
                title="دانلود پاورپوینت با متن و کادرهای قابل ویرایش (.pptx)"
              >
                {isExportingDeck ? '⏳ در حال ساخت...' : '📥 پاورپوینت قابل ویرایش (.pptx)'}
              </button>
              <button
                type="button"
                className="btn-download"
                disabled={isExportingMp4 || isExportingDeck}
                style={{ background: '#059669', borderColor: '#34d399' }}
                onClick={handleExportMp4Deck}
                title="خروجی ویدیوی اسلایدها با فرمت استاندارد MP4"
              >
                {isExportingMp4 ? `⏳ ساخت MP4 (${mp4RenderPct}٪)...` : '🎬 دانلود ویدیو (MP4)'}
              </button>
              <button
                type="button"
                className="btn-single-run"
                disabled={isExportingDeck}
                style={{ borderColor: '#60a5fa', color: '#93c5fd' }}
                onClick={handleExportDocxDeck}
                title="دانلود فایل Word ساختاریافته برای Copilot پاورپوینت"
              >
                📄 Word برای Copilot (.docx)
              </button>
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
                onClick={() => {
                  navigator.clipboard.writeText(powerpointDeck.copilotPrompt).then(() => {
                    setCopiedCopilotPrompt(true);
                    setTimeout(() => setCopiedCopilotPrompt(false), 1600);
                    onNotify('پرامپت آماده Copilot در حافظه کپی شد.');
                  });
                }}
              >
                {copiedCopilotPrompt ? '✅ کپی شد' : '📋 کپی پرامپت Copilot'}
              </button>
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
                onClick={handleSendDeckNotesToTts}
                title="ارسال یادداشت‌های سخنران همه اسلایدها به استودیوی تبدیل متن به گفتار فارسی"
              >
                🎙️ تبدیل یادداشت اسلایدها به صوت
              </button>
              <button
                type="button"
                className="btn-copy"
                style={{ background: '#dc2626', color: '#fff' }}
                onClick={() => setPowerpointDeck(null)}
              >
                ✖️ بستن نمای اسلایدها
              </button>
            </div>
          </div>

          <div className="pptx-copilot-prompt-box">
            <div style={{ fontSize: '0.73rem', fontWeight: 'bold', color: '#38bdf8', marginBottom: 4 }}>
              🤖 پرامپت آماده برای چسباندن در Microsoft PowerPoint Copilot:
            </div>
            <div style={{ fontSize: '0.78rem', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
              {powerpointDeck.copilotPrompt}
            </div>
          </div>

          <div className="nb-view-switcher">
            <button
              type="button"
              className={`nb-view-tab ${deckViewMode === 'slideshow' ? 'active' : ''}`}
              onClick={() => setDeckViewMode('slideshow')}
            >
              🎬 پیش‌نمایش پشت‌سرهم و ویرایش زنده (Slideshow Editor)
            </button>
            <button
              type="button"
              className={`nb-view-tab ${deckViewMode === 'grid' ? 'active' : ''}`}
              onClick={() => {
                setIsSlideshowPlaying(false);
                setDeckViewMode('grid');
              }}
            >
              🗂️ نمای شبکه‌ای تمام اسلایدها ({powerpointDeck.slides.length.toLocaleString('fa-IR')})
            </button>
          </div>

          {deckViewMode === 'slideshow' ? (
            (() => {
              const totalSlides = powerpointDeck.slides.length;
              const safeIdx = Math.min(activeSlideIdx, Math.max(0, totalSlides - 1));
              const curSlide = powerpointDeck.slides[safeIdx];
              if (!curSlide) return null;
              const activePhotoUrl = attachedSlideImages[curSlide.slideNumber] || curSlide.imageDataUrl;
              const themePalette = DECK_THEMES[powerpointDeck.themeName] || DECK_THEMES.navy_gold;
              const candidates =
                curSlide.imageCandidates && curSlide.imageCandidates.length > 0
                  ? curSlide.imageCandidates
                  : activePhotoUrl
                    ? [{ dataUrl: activePhotoUrl, sourceTitle: curSlide.imageSourceTitle || 'تصویر اسلاید' }]
                    : [];
              const layoutSelectOptions = SLIDE_LAYOUT_CHOICES.includes(curSlide.layout)
                ? SLIDE_LAYOUT_CHOICES
                : [curSlide.layout, ...SLIDE_LAYOUT_CHOICES];

              return (
                <div className={`nb-slideshow-workspace ${isFullscreenSlideshow ? 'is-fullscreen' : ''}`}>
                  {/* ستون اصلی نمایشگر اسلاید و نوار پخش */}
                  <div className="nb-slideshow-stage-col" ref={slideshowStageRef}>
                    <div className="nb-slideshow-stage-topbar">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="pptx-slide-num-badge">
                          اسلاید {(safeIdx + 1).toLocaleString('fa-IR')} از{' '}
                          {totalSlides.toLocaleString('fa-IR')}
                        </span>
                        <span className="pptx-slide-layout-pill">{curSlide.layout}</span>
                        {isSlideshowPlaying && (
                          <span className="nb-live-play-badge">● در حال پخش خودکار</span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <UndoRedoControls
                          canUndo={slideHistory.canUndo}
                          canRedo={slideHistory.canRedo}
                          onUndo={slideHistory.undo}
                          onRedo={slideHistory.redo}
                          compact
                        />
                        <button
                          type="button"
                          className="btn-copy"
                          onClick={handleToggleFullscreenStage}
                          title="نمایش تمام‌صفحه یا خروج (Esc)"
                        >
                          {isFullscreenSlideshow ? '🗗 خروج از تمام‌صفحه' : '⛶ تمام‌صفحه'}
                        </button>
                      </div>
                    </div>

                    {/* قاب ۱۶:۹ اسلاید */}
                    <div className="nb-slideshow-canvas-box">
                      {curSlide.visualCardDataUrl ? (
                        <img
                          key={`slide_stage_${curSlide.slideNumber}_${safeIdx}`}
                          src={curSlide.visualCardDataUrl}
                          alt={curSlide.title}
                          draggable={false}
                          className={`nb-slideshow-stage-img transition-${slideTransition} dir-${slideNavDir}`}
                        />
                      ) : (
                        <div className="nb-slideshow-html-fallback">
                          <div className="nb-fallback-title">{curSlide.title}</div>
                          <ul>
                            {curSlide.bullets.map((b, bi) => (
                              <li key={bi}>{b}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {activePhotoUrl && (() => {
                        const framePct = getSlidePhotoFramePct(curSlide, powerpointDeck, deckLanguage);
                        if (!framePct) return null;
                        const curZoom = Number(curSlide.imageZoom ?? 1);
                        return (
                          <div
                            className={`nb-photo-drag-zone ${isDraggingStagePhoto ? 'is-dragging' : ''}`}
                            style={{
                              left: `${framePct.leftPct}%`,
                              top: `${framePct.topPct}%`,
                              width: `${framePct.widthPct}%`,
                              height: `${framePct.heightPct}%`,
                            }}
                            onPointerDown={(e) => handleStartStagePhotoDrag(e, safeIdx, curSlide, activePhotoUrl)}
                            title="بکشید تا عکس داخل کادر جابجا و کادربندی شود"
                          >
                            <div
                              className="nb-photo-drag-tools"
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="nb-photo-zoom-mini"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const nextZ = Math.min(2.5, Number((curZoom + 0.15).toFixed(2)));
                                  updateSlideLive(safeIdx, (s) => ({ ...s, imageZoom: nextZ }), true);
                                }}
                                title="بزرگ‌نمایی عکس برای جابه‌جایی راحت‌تر داخل کادر"
                              >
                                +
                              </button>
                              <button
                                type="button"
                                className="nb-photo-zoom-mini"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const nextZ = Math.max(1, Number((curZoom - 0.15).toFixed(2)));
                                  updateSlideLive(safeIdx, (s) => ({ ...s, imageZoom: nextZ }), true);
                                }}
                                title="کوچک‌نمایی عکس داخل کادر"
                              >
                                −
                              </button>
                            </div>
                            <span className="nb-photo-drag-badge">
                              ✋ بکشید و تصویر را جابجا کنید
                            </span>
                          </div>
                        );
                      })()}

                      {totalSlides > 1 && (
                        <>
                          <button
                            type="button"
                            className="nb-stage-arrow is-prev"
                            title="اسلاید قبلی (عقب)"
                            aria-label="اسلاید قبلی"
                            onClick={() => {
                              setIsSlideshowPlaying(false);
                              setSlideNavDir('prev');
                              setActiveSlideIdx((prev) => (prev - 1 + totalSlides) % totalSlides);
                            }}
                          >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <polyline points="15 18 9 12 15 6" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="nb-stage-arrow is-next"
                            title="اسلاید بعدی (جلو)"
                            aria-label="اسلاید بعدی"
                            onClick={() => {
                              setIsSlideshowPlaying(false);
                              setSlideNavDir('next');
                              setActiveSlideIdx((prev) => (prev + 1) % totalSlides);
                            }}
                          >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <polyline points="9 18 15 12 9 6" />
                            </svg>
                          </button>
                        </>
                      )}
                    </div>

                    {/* کنترلرهای پخش خودکار و دکمه‌های اسلاید */}
                    <div className="nb-slideshow-controls">
                      <div className="nb-slideshow-ctrl-group" style={{ direction: 'ltr' }}>
                        <button
                          type="button"
                          className="btn-copy"
                          disabled={totalSlides <= 1}
                          onClick={() => {
                            setIsSlideshowPlaying(false);
                            setSlideNavDir('prev');
                            setActiveSlideIdx((prev) => (prev - 1 + totalSlides) % totalSlides);
                          }}
                        >
                          ⏮️ قبلی
                        </button>
                        <button
                          type="button"
                          className={`nb-play-toggle-btn ${isSlideshowPlaying ? 'is-playing' : ''}`}
                          disabled={totalSlides <= 1}
                          onClick={() => setIsSlideshowPlaying((p) => !p)}
                        >
                          {isSlideshowPlaying ? '⏸️ توقف پخش' : '▶️ پخش پشت‌سرهم'}
                        </button>
                        <button
                          type="button"
                          className="btn-copy"
                          disabled={totalSlides <= 1}
                          onClick={() => {
                            setIsSlideshowPlaying(false);
                            setSlideNavDir('next');
                            setActiveSlideIdx((prev) => (prev + 1) % totalSlides);
                          }}
                        >
                          بعدی ⏭️
                        </button>
                      </div>

                      <div className="nb-slideshow-ctrl-group">
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: '0.73rem',
                            color: '#94a3b8',
                          }}
                        >
                          <span>✨ ترانزیشن:</span>
                          <select
                            className="select-mini"
                            value={slideTransition}
                            onChange={(e) =>
                              setSlideTransition(
                                e.target.value as 'fade' | 'slide' | 'zoom' | 'flip' | 'none'
                              )
                            }
                          >
                            <option value="slide">اسلاید لغزشی</option>
                            <option value="fade">محو نرم (Fade)</option>
                            <option value="zoom">بزرگ‌نمایی (Zoom)</option>
                            <option value="flip">ورق زدن (Flip)</option>
                            <option value="none">بدون افکت</option>
                          </select>
                        </label>
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: '0.73rem',
                            color: '#94a3b8',
                          }}
                        >
                          <span>⏱️ مکث:</span>
                          <select
                            className="select-mini"
                            value={slideshowIntervalSec}
                            onChange={(e) => setSlideshowIntervalSec(Number(e.target.value) || 5)}
                          >
                            <option value={3}>۳ ثانیه</option>
                            <option value={5}>۵ ثانیه</option>
                            <option value={8}>۸ ثانیه</option>
                            <option value={12}>۱۲ ثانیه</option>
                          </select>
                        </label>
                        <button
                          type="button"
                          className="btn-single-run"
                          style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
                          onClick={() => {
                            const note =
                              (curSlide.speakerNotes || '').trim() ||
                              `${curSlide.title}. ${curSlide.bullets.join('، ')}`;
                            onSendToTts(note);
                            onNotify(`متن اسلاید ${curSlide.slideNumber} به استودیوی گویندگی ارسال شد.`);
                          }}
                        >
                          🔊 خوانش این اسلاید
                        </button>
                        <button
                          type="button"
                          className="btn-download"
                          disabled={isExportingDeck || isExportingMp4}
                          onClick={handleExportPptxDeck}
                          title="دانلود پاورپوینت با متن و کادرهای قابل ویرایش (.pptx)"
                        >
                          {isExportingDeck ? '⏳...' : '📥 پاورپوینت قابل ویرایش (.pptx)'}
                        </button>
                        <button
                          type="button"
                          className="btn-download"
                          disabled={isExportingMp4 || isExportingDeck}
                          style={{ background: '#059669', borderColor: '#34d399' }}
                          onClick={handleExportMp4Deck}
                          title="خروجی ویدیوی اسلایدها با فرمت استاندارد MP4"
                        >
                          {isExportingMp4 ? `⏳ MP4 (${mp4RenderPct}٪)...` : '🎬 دانلود ویدیو (MP4)'}
                        </button>
                      </div>
                    </div>

                    {/* نوار فیلم‌استریپ پایین اسلایدها */}
                    <div className="nb-slideshow-filmstrip-bar">
                      <div className="nb-filmstrip-scroll">
                        {powerpointDeck.slides.map((sl, idx) => (
                          <button
                            key={`strip_${sl.slideNumber}_${idx}`}
                            type="button"
                            className={`nb-filmstrip-item ${idx === safeIdx ? 'active' : ''}`}
                            onClick={() => {
                              setIsSlideshowPlaying(false);
                              setSlideNavDir(idx < safeIdx ? 'prev' : 'next');
                              setActiveSlideIdx(idx);
                            }}
                            title={sl.title}
                          >
                            <div className="nb-filmstrip-thumb">
                              {sl.visualCardDataUrl ? (
                                <img src={sl.visualCardDataUrl} alt={sl.title} />
                              ) : (
                                <span>{sl.title}</span>
                              )}
                              <span className="nb-filmstrip-num">{idx + 1}</span>
                            </div>
                            <div className="nb-filmstrip-label">{sl.title}</div>
                          </button>
                        ))}
                      </div>
                      <div className="nb-filmstrip-manage">
                        <button
                          type="button"
                          className="btn-copy"
                          disabled={safeIdx === 0}
                          title="جابه‌جایی این اسلاید به قبل"
                          onClick={() => handleMoveSlideInDeck(safeIdx, -1)}
                        >
                          ◀ انتقال به قبل
                        </button>
                        <button
                          type="button"
                          className="btn-copy"
                          disabled={safeIdx === totalSlides - 1}
                          title="جابه‌جایی این اسلاید به بعد"
                          onClick={() => handleMoveSlideInDeck(safeIdx, 1)}
                        >
                          انتقال به بعد ▶
                        </button>
                        <button
                          type="button"
                          className="btn-single-run"
                          style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                          onClick={handleAddSlideInDeck}
                        >
                          ➕ اسلاید جدید
                        </button>
                        <button
                          type="button"
                          className="btn-copy"
                          style={{ background: '#dc2626', color: '#fff' }}
                          disabled={totalSlides <= 1}
                          onClick={() => handleDeleteSlideInDeck(safeIdx)}
                        >
                          🗑️ حذف این اسلاید
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* ستون ویرایشگر زنده اسلاید فعال */}
                  {!isFullscreenSlideshow && (
                    <div className="nb-slideshow-editor-col">
                      <div className="nb-editor-header">
                        ✏️ ویرایش زنده اسلاید {(safeIdx + 1).toLocaleString('fa-IR')}
                      </div>

                      <div className="nb-editor-row-2col">
                        <label className="nb-editor-field">
                          <span>📐 چیدمان اسلاید:</span>
                          <select
                            className="select-style"
                            value={curSlide.layout}
                            onChange={(e) => {
                              const newLay = e.target.value;
                              updateSlideLive(safeIdx, (s) => ({ ...s, layout: newLay }), true);
                            }}
                          >
                            {layoutSelectOptions.map((lay) => (
                              <option key={lay} value={lay}>
                                {lay}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="nb-editor-field">
                          <span>🎨 تم کل ارائه:</span>
                          <select
                            className="select-style"
                            value={powerpointDeck.themeName}
                            onChange={(e) =>
                              void handleChangeDeckThemeLive(e.target.value as DeckThemeName)
                            }
                          >
                            <option value="navy_gold">سرمه‌ای طلایی (Navy Gold)</option>
                            <option value="editorial_dark">تاریک تحریریه (Editorial Dark)</option>
                            <option value="clean_sky">روشن آسمان (Clean Sky)</option>
                            <option value="crimson_news">سرخ خبری (Crimson News)</option>
                          </select>
                        </label>
                      </div>

                      {/* یکسان‌سازی قالب تمام صفحات یا بازگشت به حالت متنوع */}
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-single-run"
                          disabled={isGeneratingGraphics}
                          style={{
                            flex: 1,
                            borderColor: '#f59e0b',
                            color: '#fcd34d',
                            fontSize: '0.72rem',
                          }}
                          title="قالب همین صفحه را روی تمام اسلایدهای این ارائه اعمال می‌کند تا همه صفحات مشابه هم شوند"
                          onClick={() => void handleApplyLayoutToAllSlides(curSlide.layout)}
                        >
                          📑 همسان‌سازی همه صفحات با این قالب ({curSlide.layout})
                        </button>
                        {powerpointDeck.layoutMode === 'uniform' && (
                          <button
                            type="button"
                            className="btn-copy"
                            disabled={isGeneratingGraphics}
                            style={{ fontSize: '0.71rem' }}
                            title="تغییر از حالت صفحات مشابه هم به چیدمان مستقل برای هر اسلاید"
                            onClick={() => void handleToggleDeckLayoutModeLive('varied')}
                          >
                            🎨 حالت متنوع
                          </button>
                        )}
                      </div>

                      <label className="nb-editor-field">
                        <span>📝 تیتر اسلاید:</span>
                        <input
                          type="text"
                          className="nb-outline-input"
                          value={curSlide.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateSlideLive(safeIdx, (s) => ({ ...s, title: val }), false);
                          }}
                        />
                      </label>

                      <div className="nb-editor-field">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span>📌 نکات اسلاید:</span>
                          <button
                            type="button"
                            className="btn-copy"
                            style={{ fontSize: '0.68rem', padding: '2px 7px' }}
                            onClick={() =>
                              updateSlideLive(
                                safeIdx,
                                (s) => ({ ...s, bullets: [...s.bullets, 'نکته جدید'] }),
                                true
                              )
                            }
                          >
                            ➕ افزودن نکته
                          </button>
                        </div>
                        <div className="nb-editor-bullets-list">
                          {curSlide.bullets.map((bul, bIdx) => (
                            <div key={`eb_${safeIdx}_${bIdx}`} className="nb-editor-bullet-row">
                              <input
                                type="text"
                                className="nb-outline-input"
                                value={bul}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  updateSlideLive(
                                    safeIdx,
                                    (s) => ({
                                      ...s,
                                      bullets: s.bullets.map((old, i) => (i === bIdx ? val : old)),
                                    }),
                                    false
                                  );
                                }}
                              />
                              <button
                                type="button"
                                className="btn-copy"
                                style={{ background: '#dc2626', color: '#fff', padding: '3px 7px' }}
                                disabled={curSlide.bullets.length <= 1}
                                onClick={() =>
                                  updateSlideLive(
                                    safeIdx,
                                    (s) => ({
                                      ...s,
                                      bullets: s.bullets.filter((_, i) => i !== bIdx),
                                    }),
                                    true
                                  )
                                }
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* تنظیمات تایپوگرافی */}
                      {(() => {
                        const activeTypo: SlideTextStyle = {
                          ...(powerpointDeck.defaultTextStyle || {}),
                          ...(curSlide.textStyle || {}),
                        };
                        const curFont = activeTypo.fontFamily || 'Vazirmatn';
                        const curTitleScale = Number(activeTypo.titleScale || 1);
                        const curBodyScale = Number(activeTypo.bodyScale || 1);
                        const curAlign: SlideTextAlign = activeTypo.textAlign || 'auto';
                        const isTitleBold = activeTypo.titleBold !== false;
                        const isBodyBold = Boolean(activeTypo.bodyBold);
                        const titleColorVal =
                          activeTypo.titleColor || `#${themePalette.titleColor}`;
                        const bodyColorVal =
                          activeTypo.bodyColor || `#${themePalette.bodyColor}`;

                        return (
                          <div className="nb-editor-typo-box">
                            <div className="nb-typo-header-row">
                              <span>🔤 فونت، اندازه، رنگ و تراز متن:</span>
                              <button
                                type="button"
                                className="btn-copy"
                                style={{ fontSize: '0.67rem', padding: '2px 7px' }}
                                onClick={() => handleResetSlideTypography(safeIdx)}
                              >
                                ↺ پیش‌فرض تم
                              </button>
                            </div>

                            <div className="nb-editor-row-2col">
                              <label className="nb-editor-field">
                                <span>نوع خط (Font):</span>
                                <select
                                  className="select-style"
                                  value={curFont}
                                  onChange={(e) =>
                                    updateSlideTypography(
                                      safeIdx,
                                      { fontFamily: e.target.value },
                                      true
                                    )
                                  }
                                >
                                  {SLIDE_FONT_CHOICES.map((f) => (
                                    <option key={f.value} value={f.value}>
                                      {f.label}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              <div className="nb-editor-field">
                                <span>تراز متن:</span>
                                <div className="nb-align-btn-group">
                                  {(
                                    [
                                      { id: 'auto', label: 'خودکار' },
                                      { id: 'right', label: 'راست' },
                                      { id: 'center', label: 'وسط' },
                                      { id: 'left', label: 'چپ' },
                                    ] as Array<{ id: SlideTextAlign; label: string }>
                                  ).map((al) => (
                                    <button
                                      key={al.id}
                                      type="button"
                                      className={`nb-align-btn ${curAlign === al.id ? 'active' : ''}`}
                                      onClick={() =>
                                        updateSlideTypography(
                                          safeIdx,
                                          { textAlign: al.id },
                                          true
                                        )
                                      }
                                    >
                                      {al.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>

                            <div className="nb-typo-slider-row">
                              <span className="nb-typo-row-label">
                                اندازه تیتر ({Math.round(curTitleScale * 100).toLocaleString('fa-IR')}٪):
                              </span>
                              <input
                                type="range"
                                min={0.6}
                                max={2.2}
                                step={0.05}
                                value={curTitleScale}
                                onChange={(e) =>
                                  updateSlideTypography(
                                    safeIdx,
                                    { titleScale: Number(e.target.value) },
                                    false
                                  )
                                }
                              />
                              <button
                                type="button"
                                className={`nb-bold-toggle ${isTitleBold ? 'active' : ''}`}
                                title="ضخامت تیتر (Bold)"
                                onClick={() =>
                                  updateSlideTypography(
                                    safeIdx,
                                    { titleBold: !isTitleBold },
                                    true
                                  )
                                }
                              >
                                B
                              </button>
                              <input
                                type="color"
                                className="nb-color-swatch"
                                title="رنگ تیتر"
                                value={titleColorVal}
                                onChange={(e) =>
                                  updateSlideTypography(
                                    safeIdx,
                                    { titleColor: e.target.value },
                                    false
                                  )
                                }
                              />
                            </div>

                            <div className="nb-typo-slider-row">
                              <span className="nb-typo-row-label">
                                اندازه متن ({Math.round(curBodyScale * 100).toLocaleString('fa-IR')}٪):
                              </span>
                              <input
                                type="range"
                                min={0.6}
                                max={2.2}
                                step={0.05}
                                value={curBodyScale}
                                onChange={(e) =>
                                  updateSlideTypography(
                                    safeIdx,
                                    { bodyScale: Number(e.target.value) },
                                    false
                                  )
                                }
                              />
                              <button
                                type="button"
                                className={`nb-bold-toggle ${isBodyBold ? 'active' : ''}`}
                                title="ضخامت متن نکات (Bold)"
                                onClick={() =>
                                  updateSlideTypography(
                                    safeIdx,
                                    { bodyBold: !isBodyBold },
                                    true
                                  )
                                }
                              >
                                B
                              </button>
                              <input
                                type="color"
                                className="nb-color-swatch"
                                title="رنگ متن نکات"
                                value={bodyColorVal}
                                onChange={(e) =>
                                  updateSlideTypography(
                                    safeIdx,
                                    { bodyColor: e.target.value },
                                    false
                                  )
                                }
                              />
                            </div>

                            <button
                              type="button"
                              className="btn-single-run"
                              disabled={isGeneratingGraphics}
                              style={{
                                borderColor: '#38bdf8',
                                color: '#7dd3fc',
                                fontSize: '0.72rem',
                                width: '100%',
                              }}
                              onClick={() => void handleApplyTypographyToAllSlides(activeTypo)}
                            >
                              📋 اعمال همین فونت و استایل روی تمام {totalSlides.toLocaleString('fa-IR')} اسلاید
                            </button>
                          </div>
                        );
                      })()}

                      <label className="nb-editor-field">
                        <span>🎙️ یادداشت گوینده (Speaker Notes):</span>
                        <textarea
                          rows={2}
                          className="nb-outline-textarea"
                          value={curSlide.speakerNotes || ''}
                          placeholder="متن خوانش یا یادداشت سخنران برای این اسلاید..."
                          onChange={(e) => {
                            const val = e.target.value;
                            setPowerpointDeck((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    slides: prev.slides.map((s, idx) =>
                                      idx === safeIdx ? { ...s, speakerNotes: val } : s
                                    ),
                                  }
                                : prev
                            );
                          }}
                        />
                      </label>

                      {/* انتخاب‌گر عکس و کادربندی */}
                      <div className="nb-editor-photo-box">
                        <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#38bdf8' }}>
                          🖼️ تصویر اسلاید و گزینه‌های جایگزین وب:
                        </div>
                        <div className="nb-photo-search-bar">
                          <input
                            type="text"
                            className="nb-outline-input"
                            value={slideCustomSearchQuery}
                            placeholder="عبارت جستجوی دقیق‌تر (فارسی یا انگلیسی)..."
                            onChange={(e) => setSlideCustomSearchQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSearchSingleSlideWebImages(safeIdx, slideCustomSearchQuery);
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="btn-single-run"
                            disabled={isSearchingSingleSlideImg}
                            style={{ borderColor: '#10b981', color: '#6ee7b7', whiteSpace: 'nowrap' }}
                            onClick={() =>
                              void handleSearchSingleSlideWebImages(safeIdx, slideCustomSearchQuery)
                            }
                          >
                            {isSearchingSingleSlideImg ? '⏳...' : '🔍 جستجوی عکس'}
                          </button>
                        </div>

                        {candidates.length > 0 && (
                          <div className="nb-photo-picker-grid">
                            {candidates.map((cand, cIdx) => {
                              const isPicked = activePhotoUrl === cand.dataUrl;
                              return (
                                <button
                                  key={`cand_${curSlide.slideNumber}_${cIdx}`}
                                  type="button"
                                  className={`nb-photo-pick-btn ${isPicked ? 'active' : ''}`}
                                  title={cand.sourceTitle}
                                  onClick={() =>
                                    handleSelectCandidatePhoto(curSlide.slideNumber, cand)
                                  }
                                >
                                  <img src={cand.dataUrl} alt={cand.sourceTitle} />
                                  {isPicked && <span className="nb-photo-pick-check">✓</span>}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {activePhotoUrl && (
                          <div className="nb-photo-frame-controls">
                            <div className="nb-photo-frame-head">
                              <span>🎯 کادربندی و جابه‌جایی افقی و عمودی عکس در اسلاید:</span>
                              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className={`nb-align-btn ${(curSlide.imageFit || 'cover') === 'cover' ? 'active' : ''}`}
                                  onClick={() =>
                                    updateSlideLive(
                                      safeIdx,
                                      (s) => ({ ...s, imageFit: 'cover' }),
                                      true
                                    )
                                  }
                                >
                                  🖼️ پرکردن کادر
                                </button>
                                <button
                                  type="button"
                                  className={`nb-align-btn ${curSlide.imageFit === 'contain' ? 'active' : ''}`}
                                  onClick={() =>
                                    updateSlideLive(
                                      safeIdx,
                                      (s) => ({ ...s, imageFit: 'contain' }),
                                      true
                                    )
                                  }
                                >
                                  ⬜ نمایش کامل
                                </button>
                                <button
                                  type="button"
                                  className="btn-copy"
                                  style={{ fontSize: '0.66rem', padding: '2px 7px' }}
                                  title="بازنشانی جایگاه و بزرگنمایی عکس به حالت وسط و پیش‌فرض"
                                  onClick={() =>
                                    updateSlideLive(
                                      safeIdx,
                                      (s) => ({
                                        ...s,
                                        imageFit: 'cover',
                                        imagePosX: 50,
                                        imagePosY: 50,
                                        imageZoom: 1,
                                      }),
                                      true
                                    )
                                  }
                                >
                                  ↺ بازنشانی کادر
                                </button>
                              </div>
                            </div>

                            <div className="nb-photo-frame-row">
                              <span>بزرگنمایی ({Math.round((curSlide.imageZoom ?? 1) * 100)}٪):</span>
                              <input
                                type="range"
                                min={1}
                                max={2.5}
                                step={0.05}
                                value={curSlide.imageZoom ?? 1}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  updateSlideLive(
                                    safeIdx,
                                    (s) => ({ ...s, imageZoom: val }),
                                    false
                                  );
                                }}
                              />
                            </div>

                            <div className="nb-photo-frame-row">
                              <span>جابه‌جایی عمودی ({Math.round(curSlide.imagePosY ?? 50)}٪):</span>
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={1}
                                value={curSlide.imagePosY ?? 50}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  updateSlideLive(
                                    safeIdx,
                                    (s) => ({ ...s, imagePosY: val }),
                                    false
                                  );
                                }}
                              />
                            </div>

                            <div className="nb-photo-frame-row">
                              <span>جابه‌جایی افقی ({Math.round(curSlide.imagePosX ?? 50)}٪):</span>
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={1}
                                value={curSlide.imagePosX ?? 50}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  updateSlideLive(
                                    safeIdx,
                                    (s) => ({ ...s, imagePosX: val }),
                                    false
                                  );
                                }}
                              />
                            </div>
                          </div>
                        )}

                        <div className="pptx-slide-actions" style={{ marginTop: 4 }}>
                          {onAttachSlideImage && (
                            <label
                              className="btn-copy"
                              style={{
                                cursor: 'pointer',
                                fontSize: '0.71rem',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              📎 آپلود عکس دلخواه
                              <input
                                type="file"
                                accept="image/*"
                                style={{ display: 'none' }}
                                onChange={(e) => handleSlideImageUpload(curSlide.slideNumber, e)}
                              />
                            </label>
                          )}
                          {activePhotoUrl && totalSlides > 1 && (
                            <button
                              type="button"
                              className="btn-single-run"
                              disabled={isGeneratingGraphics}
                              style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontSize: '0.71rem' }}
                              title="استفاده از همین تصویر و کادربندی به‌صورت یکسان در تمام اسلایدهای این ارائه"
                              onClick={() => void handleApplyPhotoToAllSlides(curSlide, activePhotoUrl)}
                            >
                              🖼️ اعمال عکس روی همه اسلایدها
                            </button>
                          )}
                          {onSendSlideToImageTools && (
                            <button
                              type="button"
                              className="btn-single-run"
                              style={{ borderColor: '#facc15', color: '#fde047', fontSize: '0.71rem' }}
                              onClick={() =>
                                onSendSlideToImageTools({
                                  id: Date.now(),
                                  slideNumber: curSlide.slideNumber,
                                  title: curSlide.title,
                                  subtitle: curSlide.bullets.slice(0, 2).join(' • '),
                                  visualIdeaFa: curSlide.visualIdeaFa,
                                  imagePrompt: curSlide.imagePrompt,
                                  accentColor: `#${themePalette.accent}`,
                                  bgStartColor: `#${themePalette.bg}`,
                                  bgEndColor: `#${themePalette.bgEnd}`,
                                })
                              }
                            >
                              🎨 ساخت در استودیوی تصویر
                            </button>
                          )}
                          {activePhotoUrl && (
                            <button
                              type="button"
                              className="btn-copy"
                              style={{ background: '#dc2626', color: '#fff', fontSize: '0.71rem' }}
                              onClick={() => handleClearPhotoOnSlide(curSlide.slideNumber)}
                            >
                              🗑️ حذف عکس
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="pptx-slides-grid">
              {powerpointDeck.slides.map((slide, sIdx) => {
                const themePalette = DECK_THEMES[powerpointDeck.themeName] || DECK_THEMES.navy_gold;
                const slideImg = attachedSlideImages[slide.slideNumber] || slide.imageDataUrl;
                const gridCandidates = slide.imageCandidates || [];
                return (
                  <div key={slide.slideNumber} className="pptx-slide-card">
                    <div className="pptx-slide-card-head">
                      <span className="pptx-slide-num-badge">اسلاید {slide.slideNumber}</span>
                      <span className="pptx-slide-layout-pill">{slide.layout}</span>
                    </div>
                    {slide.visualCardDataUrl && (
                      <div className="pptx-slide-thumb-wrap" style={{ borderColor: '#f59e0b' }}>
                        <img
                          src={slide.visualCardDataUrl}
                          alt={`کارت گرافیکی اسلاید ${slide.slideNumber}`}
                          className="pptx-slide-thumb-img"
                        />
                      </div>
                    )}
                    <div className="pptx-slide-title">{slide.title}</div>
                    <ul className="pptx-slide-bullets">
                      {slide.bullets.map((b, bIdx) => (
                        <li key={bIdx}>{b}</li>
                      ))}
                    </ul>
                    <div className="pptx-slide-visual-cue">
                      <div>
                        <b>🖼️ ایده تصویر:</b> {slide.visualIdeaFa}
                      </div>
                      {slide.speakerNotes && (
                        <div style={{ marginTop: 4, color: '#cbd5e1' }}>
                          <b>🎙️ متن گوینده:</b> {slide.speakerNotes}
                        </div>
                      )}
                    </div>

                    {slideImg && (
                      <div className="pptx-slide-thumb-wrap">
                        <img src={slideImg} alt={slide.title} className="pptx-slide-thumb-img" />
                        {slide.imageSourceTitle && (
                          <div style={{ fontSize: '0.66rem', color: '#94a3b8', padding: '2px 6px' }}>
                            📷 منبع تصویر: {slide.imageSourceTitle}
                          </div>
                        )}
                        {gridCandidates.length > 1 && (
                          <div className="nb-photo-picker-grid" style={{ width: '100%' }}>
                            {gridCandidates.map((cand, cIdx) => (
                              <button
                                key={`gc_${slide.slideNumber}_${cIdx}`}
                                type="button"
                                className={`nb-photo-pick-btn ${slideImg === cand.dataUrl ? 'active' : ''}`}
                                title={cand.sourceTitle}
                                onClick={() => handleSelectCandidatePhoto(slide.slideNumber, cand)}
                              >
                                <img src={cand.dataUrl} alt={cand.sourceTitle} />
                                {slideImg === cand.dataUrl && (
                                  <span className="nb-photo-pick-check">✓</span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                        {onClearSlideImage && (
                          <button
                            type="button"
                            className="btn-copy"
                            style={{ background: '#dc2626', color: '#fff', fontSize: '0.66rem', padding: '2px 6px' }}
                            onClick={() => handleClearPhotoOnSlide(slide.slideNumber)}
                          >
                            🗑️ حذف عکس اسلاید
                          </button>
                        )}
                      </div>
                    )}

                    <div className="pptx-slide-actions">
                      <button
                        type="button"
                        className="btn-single-run"
                        style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontSize: '0.71rem' }}
                        onClick={() => {
                          setActiveSlideIdx(sIdx);
                          setDeckViewMode('slideshow');
                        }}
                      >
                        {slideImg ? '🎯 ویرایش و کادربندی عکس' : '✏️ ویرایش در پخش زنده'}
                      </button>
                      {onSendSlideToImageTools && (
                        <button
                          type="button"
                          className="btn-single-run"
                          style={{ borderColor: '#facc15', color: '#fde047', fontSize: '0.71rem' }}
                          onClick={() =>
                            onSendSlideToImageTools({
                              id: Date.now(),
                              slideNumber: slide.slideNumber,
                              title: slide.title,
                              subtitle: slide.bullets.slice(0, 2).join(' • '),
                              visualIdeaFa: slide.visualIdeaFa,
                              imagePrompt: slide.imagePrompt,
                              accentColor: `#${themePalette.accent}`,
                              bgStartColor: `#${themePalette.bg}`,
                              bgEndColor: `#${themePalette.bgEnd}`,
                            })
                          }
                        >
                          🎨 طراحی عکس
                        </button>
                      )}
                      {onAttachSlideImage && (
                        <label
                          className="btn-copy"
                          style={{
                            cursor: 'pointer',
                            fontSize: '0.71rem',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          📎 آپلود عکس
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={(e) => handleSlideImageUpload(slide.slideNumber, e)}
                          />
                        </label>
                      )}
                      {slide.imagePrompt && (
                        <button
                          type="button"
                          className="btn-copy"
                          style={{ fontSize: '0.71rem' }}
                          onClick={() => {
                            navigator.clipboard.writeText(slide.imagePrompt).then(() => {
                              setCopiedSlidePromptNum(slide.slideNumber);
                              setTimeout(() => setCopiedSlidePromptNum(null), 1500);
                            });
                          }}
                        >
                          {copiedSlidePromptNum === slide.slideNumber ? '✅ پرامپت کپی شد' : '📋 پرامپت عکس'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
