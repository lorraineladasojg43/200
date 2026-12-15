import React, { useEffect, useRef, useState } from 'react';
import {
  GeneratedImageAlternative,
  GeneratedImageResult,
  IncomingImagePayload,
  IncomingVideoScenePayload,
  SlideGraphicDraft,
} from '../types/appTypes';
import { ImageStudioStylePicker } from './ImageStudioStylePicker';

interface StickerItem {
  id: string;
  name: string;
  img: HTMLImageElement;
  xPct: number;
  yPct: number;
  scalePct: number;
  cropTop: number;
  cropBottom: number;
  cropLeft: number;
  cropRight: number;
  borderWidth: number;
  borderColor: string;
}

interface ShapeItem {
  id: string;
  type: string;
  color: string;
  opacity: number;
  aboveStickers: boolean;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

interface ExtraTextItem {
  id: string;
  text: string;
  color: string;
  size: number;
  font: string;
  boxStyle?: string;
  xPct: number;
  yPct: number;
}

type InlineEditTarget =
  | { type: 'mainText' }
  | { type: 'subtitle' }
  | { type: 'extraText'; id: string }
  | null;

interface CanvasSnapshot {
  loadedImage: HTMLImageElement | null;
  imageStatusText: string;
  isOverlayEnabled: boolean;
  mainText: string;
  subtitleText: string;
  textStyle: string;
  textColor: string;
  textFont: string;
  textPos: string;
  maxLines: number;
  fontSize: number;
  subtitleStyle: string;
  subtitleColor: string;
  subtitleFont: string;
  subtitleSize: number;
  gradientMode: string;
  gradientColor: string;
  gradientOpacity: number;
  mainTextOffset: { x: number; y: number };
  subtitleOffset: { x: number; y: number };
  shapes: ShapeItem[];
  selectedShapeId: string | null;
  extraTexts: ExtraTextItem[];
  selectedExtraTextId: string | null;
  stickers: StickerItem[];
  selectedStickerId: string | null;
}

interface BoxRect {
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ImageStudioProps {
  overlayText: string;
  onOverlayTextChange: (val: string) => void;
  sidebarHidden: boolean;
  onToggleSidebar: () => void;
  resetSignal: number;
  embedded?: boolean;
  panelOpen?: boolean;
  incomingSlideDraft?: SlideGraphicDraft | null;
  incomingBackgroundImage?: IncomingImagePayload | null;
  suggestedOverlays?: string[];
  onQuickFetchBackground?: (mode: 'web_photo' | 'graphic') => void;
  isFetchingQuickBg?: boolean;
  quickBgResult?: GeneratedImageResult | null;
  onSelectQuickBgAlternative?: (alt: GeneratedImageAlternative) => void;
  onExportCanvasToSlide?: (slideNumber: number, dataUrl: string) => void;
  onSendCanvasToVideoMaker?: (scene: IncomingVideoScenePayload) => void;
  onNotify: (msg: string) => void;
  onConfirm: (msg: string, onYes: () => void) => void;
}

const FONT_OPTIONS = [
  { value: "'IRANYekan', 'Vazirmatn', Tahoma, sans-serif", label: 'ایران یکان' },
  { value: "'Vazirmatn', Tahoma, sans-serif", label: 'وزیرمتن' },
  { value: "'Lalezar', cursive", label: 'لاله‌زار' },
  { value: "'B Titr', 'Titr', 'Vazirmatn', sans-serif", label: 'تیتر' },
  { value: "'Markazi Text', serif", label: 'مرکزی' },
  { value: "'Amiri', serif", label: 'امیری' },
  { value: "'Lateef', cursive", label: 'لطیف' },
  { value: 'Tahoma, sans-serif', label: 'تاهما' },
];

export const ImageStudio: React.FC<ImageStudioProps> = ({
  overlayText,
  onOverlayTextChange,
  sidebarHidden,
  onToggleSidebar,
  resetSignal,
  embedded = false,
  panelOpen = true,
  incomingSlideDraft = null,
  incomingBackgroundImage = null,
  suggestedOverlays = [],
  onQuickFetchBackground,
  isFetchingQuickBg = false,
  quickBgResult = null,
  onSelectQuickBgAlternative,
  onExportCanvasToSlide,
  onSendCanvasToVideoMaker,
  onNotify,
  onConfirm,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stickerInputRef = useRef<HTMLInputElement | null>(null);

  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [imageStatusText, setImageStatusText] = useState<string>(
    'بوم نمایش فعال است — می‌توانید تصویر بارگیری کنید یا مستقیماً روی بوم طراحی کنید:'
  );
  const [isOverlayEnabled, setIsOverlayEnabled] = useState<boolean>(false);
  const [activeSlideNumber, setActiveSlideNumber] = useState<number | null>(null);

  // Main Headline controls
  const [textStyle, setTextStyle] = useState<string>('shadow');
  const [textColor, setTextColor] = useState<string>('#ffffff');
  const [textFont, setTextFont] = useState<string>("'Vazirmatn', Tahoma, sans-serif");
  const [textPos, setTextPos] = useState<string>('bottom');
  const [maxLines, setMaxLines] = useState<number>(1);
  const [fontSize, setFontSize] = useState<number>(45);
  const [mainTextOffset, setMainTextOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Subtitle controls
  const [subtitleText, setSubtitleText] = useState<string>('');
  const [subtitleStyle, setSubtitleStyle] = useState<string>('none');
  const [subtitleColor, setSubtitleColor] = useState<string>('#ffffff');
  const [subtitleFont, setSubtitleFont] = useState<string>("'Vazirmatn', Tahoma, sans-serif");
  const [subtitleSize, setSubtitleSize] = useState<number>(28);
  const [subtitleOffset, setSubtitleOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Extra Texts
  const [newExtraText, setNewExtraText] = useState<string>('');
  const [newExtraColor, setNewExtraColor] = useState<string>('#facc15');
  const [newExtraSize, setNewExtraSize] = useState<number>(32);
  const [newExtraFont, setNewExtraFont] = useState<string>("'IRANYekan', 'Vazirmatn', Tahoma, sans-serif");
  const [newExtraBoxStyle, setNewExtraBoxStyle] = useState<string>('none');
  const [extraTexts, setExtraTexts] = useState<ExtraTextItem[]>([]);
  const [selectedExtraTextId, setSelectedExtraTextId] = useState<string | null>(null);
  const [selectedTextLayer, setSelectedTextLayer] = useState<'mainText' | 'subtitle' | null>(null);
  const [inlineEditTarget, setInlineEditTarget] = useState<InlineEditTarget>(null);
  const [inlineEditorPos, setInlineEditorPos] = useState<{ leftPct: number; topPct: number }>({ leftPct: 50, topPct: 50 });
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Shapes
  const [shapeType, setShapeType] = useState<string>('double_slant');
  const [shapeColor, setShapeColor] = useState<string>('#dc2626');
  const [shapeOpacity, setShapeOpacity] = useState<number>(95);
  const [shapes, setShapes] = useState<ShapeItem[]>([]);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);

  // Stickers
  const [stickers, setStickers] = useState<StickerItem[]>([]);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);

  // Gradient
  const [gradientMode, setGradientMode] = useState<string>('none');
  const [gradientColor, setGradientColor] = useState<string>('#000000');
  const [gradientOpacity, setGradientOpacity] = useState<number>(75);
  const [customGradColors, setCustomGradColors] = useState<Array<{ value: string; label: string }>>([]);

  // Eyedropper & Auto Match
  const [eyedropperTarget, setEyedropperTarget] = useState<'main' | 'subtitle' | null>(null);
  const [autoMatched, setAutoMatched] = useState<boolean>(false);
  const preAutoMatchRef = useRef<CanvasSnapshot | null>(null);

  // History Undo/Redo
  const undoStackRef = useRef<CanvasSnapshot[]>([]);
  const redoStackRef = useRef<CanvasSnapshot[]>([]);
  const isRestoringHistoryRef = useRef<boolean>(false);
  const lastRecordedKeyRef = useRef<string>('');
  const lastPushTimeRef = useRef<number>(0);
  const lastContinuousFieldRef = useRef<string>('');
  const [historySyncNonce, setHistorySyncNonce] = useState<number>(0);
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);

  // Drag state
  const dragTargetRef = useRef<{ type: 'mainText' | 'subtitle' | 'extraText' | 'shape' | 'sticker'; id?: string } | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hitBoxesRef = useRef<{
    mainText: BoxRect | null;
    subtitle: BoxRect | null;
    stickers: BoxRect[];
    shapes: BoxRect[];
    extraTexts: BoxRect[];
  }>({ mainText: null, subtitle: null, stickers: [], shapes: [], extraTexts: [] });

  const makeSnapshot = (): CanvasSnapshot => ({
    loadedImage,
    imageStatusText,
    isOverlayEnabled,
    mainText: overlayText,
    subtitleText,
    textStyle,
    textColor,
    textFont,
    textPos,
    maxLines,
    fontSize,
    subtitleStyle,
    subtitleColor,
    subtitleFont,
    subtitleSize,
    gradientMode,
    gradientColor,
    gradientOpacity,
    mainTextOffset: { ...mainTextOffset },
    subtitleOffset: { ...subtitleOffset },
    shapes: JSON.parse(JSON.stringify(shapes)),
    selectedShapeId,
    extraTexts: JSON.parse(JSON.stringify(extraTexts)),
    selectedExtraTextId,
    stickers: stickers.map((s) => ({ ...s })),
    selectedStickerId,
  });

  const makeSnapshotKey = (snap: CanvasSnapshot): string => {
    const imgSig = snap.loadedImage
      ? `${snap.loadedImage.src.slice(0, 48)}#${snap.loadedImage.src.length}`
      : 'none';
    const stkSig = snap.stickers
      .map(
        (s) =>
          `${s.id}:${s.xPct.toFixed(4)},${s.yPct.toFixed(4)},${s.scalePct.toFixed(3)},${s.cropTop},${s.cropBottom},${s.cropLeft},${s.cropRight},${s.borderWidth},${s.borderColor}`
      )
      .join('|');
    return JSON.stringify({
      imgSig,
      isOverlayEnabled: snap.isOverlayEnabled,
      mainText: snap.mainText,
      subtitleText: snap.subtitleText,
      textStyle: snap.textStyle,
      textColor: snap.textColor,
      textFont: snap.textFont,
      textPos: snap.textPos,
      maxLines: snap.maxLines,
      fontSize: snap.fontSize,
      subtitleStyle: snap.subtitleStyle,
      subtitleColor: snap.subtitleColor,
      subtitleFont: snap.subtitleFont,
      subtitleSize: snap.subtitleSize,
      gradientMode: snap.gradientMode,
      gradientColor: snap.gradientColor,
      gradientOpacity: snap.gradientOpacity,
      mainTextOffset: snap.mainTextOffset,
      subtitleOffset: snap.subtitleOffset,
      shapes: snap.shapes,
      extraTexts: snap.extraTexts,
      stkSig,
    });
  };

  const getContinuousDiffTag = (a: CanvasSnapshot, b: CanvasSnapshot): string | null => {
    const diffs: string[] = [];
    if (a.mainText !== b.mainText) diffs.push('mainText');
    if (a.subtitleText !== b.subtitleText) diffs.push('subtitleText');
    if (a.fontSize !== b.fontSize) diffs.push('fontSize');
    if (a.subtitleSize !== b.subtitleSize) diffs.push('subtitleSize');
    if (a.gradientOpacity !== b.gradientOpacity) diffs.push('gradientOpacity');
    if (a.textColor !== b.textColor) diffs.push('textColor');
    if (a.subtitleColor !== b.subtitleColor) diffs.push('subtitleColor');
    if (
      a.isOverlayEnabled !== b.isOverlayEnabled ||
      a.textStyle !== b.textStyle ||
      a.textFont !== b.textFont ||
      a.textPos !== b.textPos ||
      a.maxLines !== b.maxLines ||
      a.subtitleStyle !== b.subtitleStyle ||
      a.subtitleFont !== b.subtitleFont ||
      a.gradientMode !== b.gradientMode ||
      a.gradientColor !== b.gradientColor ||
      a.loadedImage !== b.loadedImage ||
      a.mainTextOffset.x !== b.mainTextOffset.x ||
      a.mainTextOffset.y !== b.mainTextOffset.y ||
      a.subtitleOffset.x !== b.subtitleOffset.x ||
      a.subtitleOffset.y !== b.subtitleOffset.y ||
      a.shapes.length !== b.shapes.length ||
      a.extraTexts.length !== b.extraTexts.length ||
      a.stickers.length !== b.stickers.length
    ) {
      return null;
    }
    if (JSON.stringify(a.shapes) !== JSON.stringify(b.shapes)) diffs.push('shapesEdit');
    if (JSON.stringify(a.extraTexts) !== JSON.stringify(b.extraTexts)) diffs.push('extraTextsEdit');
    const stkA = a.stickers.map((s) => `${s.id}:${s.scalePct}:${s.cropTop}:${s.cropBottom}:${s.cropLeft}:${s.cropRight}:${s.borderWidth}:${s.borderColor}`).join('|');
    const stkB = b.stickers.map((s) => `${s.id}:${s.scalePct}:${s.cropTop}:${s.cropBottom}:${s.cropLeft}:${s.cropRight}:${s.borderWidth}:${s.borderColor}`).join('|');
    if (stkA !== stkB) diffs.push('stickersEdit');
    return diffs.length === 1 ? diffs[0] : null;
  };

  const syncHistoryFlags = () => {
    setCanUndo(undoStackRef.current.length > 1);
    setCanRedo(redoStackRef.current.length > 0);
  };

  const pushHistory = (_customSnap?: CanvasSnapshot) => {
    setHistorySyncNonce((n) => n + 1);
  };

  const applySnapshot = (snap: CanvasSnapshot, asHistoryRestore = true) => {
    if (asHistoryRestore) {
      isRestoringHistoryRef.current = true;
    }
    if (snap.loadedImage && snap.loadedImage !== loadedImage) {
      setLoadedImage(snap.loadedImage);
      syncCanvasDisplayAspect(
        snap.loadedImage.naturalWidth || snap.loadedImage.width || 1200,
        snap.loadedImage.naturalHeight || snap.loadedImage.height || 675
      );
    }
    if (snap.imageStatusText) {
      setImageStatusText(snap.imageStatusText);
    }
    setIsOverlayEnabled(snap.isOverlayEnabled);
    onOverlayTextChange(snap.mainText);
    setSubtitleText(snap.subtitleText);
    setTextStyle(snap.textStyle);
    setTextColor(snap.textColor);
    setTextFont(snap.textFont);
    setTextPos(snap.textPos);
    setMaxLines(snap.maxLines);
    setFontSize(snap.fontSize);
    setSubtitleStyle(snap.subtitleStyle);
    setSubtitleColor(snap.subtitleColor);
    setSubtitleFont(snap.subtitleFont);
    setSubtitleSize(snap.subtitleSize);
    setGradientMode(snap.gradientMode);
    setGradientColor(snap.gradientColor);
    setGradientOpacity(snap.gradientOpacity);
    setMainTextOffset({ ...snap.mainTextOffset });
    setSubtitleOffset({ ...snap.subtitleOffset });
    setShapes(JSON.parse(JSON.stringify(snap.shapes)));
    setSelectedShapeId(snap.selectedShapeId);
    setExtraTexts(JSON.parse(JSON.stringify(snap.extraTexts)));
    setSelectedExtraTextId(snap.selectedExtraTextId);
    setStickers(snap.stickers.map((s) => ({ ...s })));
    setSelectedStickerId(snap.selectedStickerId);
    setHistorySyncNonce((n) => n + 1);
    syncHistoryFlags();
  };

  const handleUndo = () => {
    if (undoStackRef.current.length <= 1) return;
    setInlineEditTarget(null);
    const cur = undoStackRef.current.pop();
    if (cur) redoStackRef.current.push(cur);
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    if (prev) applySnapshot(prev, true);
  };

  const handleRedo = () => {
    if (redoStackRef.current.length === 0) return;
    setInlineEditTarget(null);
    const next = redoStackRef.current.pop();
    if (next) {
      undoStackRef.current.push(next);
      applySnapshot(next, true);
    }
  };

  const loadBlankStudioCanvas = (preserveOverlayText = false) => {
    const w = 1200;
    const h = 675;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#070c18');
    grad.addColorStop(1, '#111a2e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 60) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const rad = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.45, 520);
    rad.addColorStop(0, 'rgba(56, 189, 248, 0.08)');
    rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    const img = new Image();
    img.onload = () => {
      setLoadedImage(img);
      if (!preserveOverlayText) {
        setIsOverlayEnabled(false);
      }
      setImageStatusText(
        'بوم نمایش فعال است — می‌توانید تصویر بارگیری کنید یا مستقیماً روی بوم طراحی کنید:'
      );
      requestAnimationFrame(() => {
        syncCanvasDisplayAspect(w, h);
        redrawCanvas();
      });
    };
    img.src = off.toDataURL('image/png');
  };

  useEffect(() => {
    if (!loadedImage && !incomingBackgroundImage && !incomingSlideDraft) {
      loadBlankStudioCanvas(true);
    }
  }, []);

  const performFullStudioReset = () => {
    setLoadedImage(null);
    setIsOverlayEnabled(false);
    setTextStyle('shadow');
    setTextColor('#ffffff');
    setTextFont("'Vazirmatn', Tahoma, sans-serif");
    setTextPos('bottom');
    setMaxLines(1);
    setFontSize(45);
    setSubtitleStyle('none');
    setSubtitleColor('#ffffff');
    setSubtitleFont("'Vazirmatn', Tahoma, sans-serif");
    setSubtitleSize(28);
    setNewExtraText('');
    setNewExtraColor('#facc15');
    setNewExtraSize(32);
    setNewExtraFont("'IRANYekan', 'Vazirmatn', Tahoma, sans-serif");
    setNewExtraBoxStyle('none');
    setShapeType('double_slant');
    setShapeColor('#dc2626');
    setShapeOpacity(95);
    setStickers([]);
    setSelectedStickerId(null);
    setShapes([]);
    setSelectedShapeId(null);
    setExtraTexts([]);
    setSelectedExtraTextId(null);
    setSelectedTextLayer(null);
    setInlineEditTarget(null);
    setMainTextOffset({ x: 0, y: 0 });
    setSubtitleOffset({ x: 0, y: 0 });
    setSubtitleText('');
    setGradientMode('none');
    setGradientColor('#000000');
    setGradientOpacity(75);
    setCustomGradColors([]);
    setEyedropperTarget(null);
    setAutoMatched(false);
    setActiveSlideNumber(null);
    preAutoMatchRef.current = null;
    undoStackRef.current = [];
    redoStackRef.current = [];
    lastRecordedKeyRef.current = '';
    lastContinuousFieldRef.current = '';
    syncHistoryFlags();
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (stickerInputRef.current) stickerInputRef.current.value = '';
    loadBlankStudioCanvas(false);
  };

  useEffect(() => {
    if (resetSignal > 0) {
      performFullStudioReset();
    }
  }, [resetSignal]);

  const loadSlideGraphicBackdrop = (
    bgStart: string,
    bgEnd: string,
    accent: string,
    slideNum: number | null,
    titleText?: string,
    subText?: string,
    visualIdea?: string
  ) => {
    const w = 1600;
    const h = 900;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, bgStart);
    grad.addColorStop(1, bgEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle editorial grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 80) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Accent radial glow
    const rad = ctx.createRadialGradient(w * 0.2, h * 0.25, 30, w * 0.2, h * 0.25, 520);
    rad.addColorStop(0, `${accent}33`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    // Top accent bar & corner frame
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, w, 12);
    ctx.strokeStyle = `${accent}66`;
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 36, w - 72, h - 72);

    if (slideNum !== null) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(w - 190, 62, 126, 48, 12);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = "900 22px 'Vazirmatn', Tahoma, sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`اسلاید ${slideNum}`, w - 127, 87);
    }

    const img = new Image();
    img.onload = () => {
      setLoadedImage(img);
      if (titleText !== undefined) onOverlayTextChange(titleText);
      if (subText !== undefined) setSubtitleText(subText);
      setIsOverlayEnabled(Boolean(titleText || subText));
      setTextPos('center');
      setMaxLines(2);
      setFontSize(52);
      setTextStyle('shadow');
      setTextColor('#ffffff');
      setSubtitleSize(28);
      setSubtitleStyle('shadow');
      setSubtitleColor('#e2e8f0');
      setMainTextOffset({ x: 0, y: -35 });
      setSubtitleOffset({ x: 0, y: 15 });
      setActiveSlideNumber(slideNum);
      setImageStatusText(
        slideNum !== null
          ? `📊 بوم ۱۶:۹ اسلاید ${slideNum} آماده شد${visualIdea ? ` — ایده تصویر: ${visualIdea}` : ''} (می‌توانید عکس دلخواه روی آن بارگیری یا همین طرح را مستقیماً به اسلاید برگردانید).`
          : '✅ بوم گرافیکی ۱۶:۹ ساخته شد — می‌توانید تیتر، عکس اضافه یا لایه‌ها را روی آن تنظیم کنید.'
      );
      requestAnimationFrame(() => {
        syncCanvasDisplayAspect(w, h);
        redrawCanvas();
      });
    };
    img.src = off.toDataURL('image/png');
  };

  useEffect(() => {
    if (!incomingSlideDraft) return;
    loadSlideGraphicBackdrop(
      incomingSlideDraft.bgStartColor || '#0b132b',
      incomingSlideDraft.bgEndColor || '#1c2541',
      incomingSlideDraft.accentColor || '#facc15',
      incomingSlideDraft.slideNumber,
      incomingSlideDraft.title,
      incomingSlideDraft.subtitle,
      incomingSlideDraft.visualIdeaFa
    );
  }, [incomingSlideDraft]);

  useEffect(() => {
    if (!incomingBackgroundImage?.dataUrl) return;
    const img = new Image();
    img.onload = () => {
      const origW = img.naturalWidth || img.width || 1200;
      const origH = img.naturalHeight || img.height || 675;
      const nextHeadline =
        incomingBackgroundImage.overlayHeadline !== undefined
          ? incomingBackgroundImage.overlayHeadline
          : overlayText;
      const nextSub =
        incomingBackgroundImage.subtitle !== undefined ? incomingBackgroundImage.subtitle : '';
      const enableOv = Boolean((nextHeadline || '').trim() || nextSub.trim());

      setLoadedImage(img);
      if (incomingBackgroundImage.overlayHeadline !== undefined) {
        onOverlayTextChange(incomingBackgroundImage.overlayHeadline);
      }
      if (incomingBackgroundImage.subtitle !== undefined) {
        setSubtitleText(incomingBackgroundImage.subtitle);
      }
      setIsOverlayEnabled(enableOv);
      setMainTextOffset({ x: 0, y: 0 });
      setSubtitleOffset({ x: 0, y: 0 });
      setActiveSlideNumber(null);
      setImageStatusText(
        `✅ ${incomingBackgroundImage.title || 'تصویر تولیدشده'} بارگیری شد (${origW}×${origH}) — متنواره و لایه‌ها آماده ویرایش هستند.`
      );
      requestAnimationFrame(() => {
        syncCanvasDisplayAspect(origW, origH);
        redrawCanvas();
      });
    };
    img.src = incomingBackgroundImage.dataUrl;
  }, [incomingBackgroundImage]);

  const syncCanvasDisplayAspect = (imgW: number, imgH: number) => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const w = Math.max(1, imgW || 1200);
    const h = Math.max(1, imgH || 675);
    canvas.width = w;
    canvas.height = h;
    const maxStageW = Math.max(260, stage.clientWidth || 720);
    const maxStageH = Math.max(320, Math.round(window.innerHeight * 0.72));
    const scale = Math.min(maxStageW / w, maxStageH / h);
    canvas.style.width = `${Math.round(w * scale)}px`;
    canvas.style.height = `${Math.round(h * scale)}px`;
  };

  useEffect(() => {
    const handleResize = () => {
      if (loadedImage) {
        syncCanvasDisplayAspect(
          loadedImage.naturalWidth || loadedImage.width || 1200,
          loadedImage.naturalHeight || loadedImage.height || 675
        );
        redrawCanvas();
      }
    };
    let timerId: number | null = null;
    if (panelOpen && loadedImage) {
      requestAnimationFrame(handleResize);
      timerId = window.setTimeout(handleResize, 60);
    }
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [loadedImage, sidebarHidden, panelOpen]);

  const wrapTextToLines = (
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    linesLimit: number,
    balanceRows = false
  ): string[] => {
    const clean = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!clean) return [];
    const safeLimit = Math.max(1, linesLimit || 1);

    // Greedy single-paragraph wrapper constrained by maxWidth
    const greedyWrap = (para: string): string[] => {
      const ws = para.trim().split(/\s+/).filter(Boolean);
      if (!ws.length) return [];
      const out: string[] = [];
      let cur = ws[0];
      for (let i = 1; i < ws.length; i++) {
        const cand = `${cur} ${ws[i]}`;
        if (ctx.measureText(cand).width <= maxWidth) {
          cur = cand;
        } else {
          out.push(cur);
          cur = ws[i];
        }
      }
      if (cur) out.push(cur);
      return out;
    };

    // Respect explicit user line breaks
    if (safeLimit > 1 && clean.includes('\n')) {
      const paras = clean
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (paras.length > 1) {
        const manualLines: string[] = [];
        paras.forEach((p) => {
          manualLines.push(...greedyWrap(p));
        });
        if (manualLines.length > safeLimit) {
          const trimmed = manualLines.slice(0, safeLimit);
          trimmed[safeLimit - 1] = trimmed[safeLimit - 1].replace(/\s+\S*$/, '') + '...';
          return trimmed;
        }
        return manualLines;
      }
    }

    const words = clean.split(/\s+/).filter(Boolean);
    if (!words.length) return [];

    // When 1 line is selected, keep text in a single row (truncating only if wider than maxWidth)
    const naturalLines = greedyWrap(words.join(' '));
    if (naturalLines.length > safeLimit) {
      const trimmed = naturalLines.slice(0, safeLimit);
      trimmed[safeLimit - 1] = trimmed[safeLimit - 1].replace(/\s+\S*$/, '') + '...';
      return trimmed;
    }

    // If user chose > 1 rows for the main headline and text fits in fewer lines,
    // distribute words into K balanced rows so selecting 2/3/4/5 rows visibly splits the headline.
    if (balanceRows && safeLimit > 1 && naturalLines.length < safeLimit && words.length >= 2) {
      const targetRows = Math.min(safeLimit, words.length);
      const n = words.length;
      const segW: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
      for (let i = 0; i < n; i++) {
        for (let j = i; j < n; j++) {
          segW[i][j] = ctx.measureText(words.slice(i, j + 1).join(' ')).width;
        }
      }
      const idealW = segW[0][n - 1] / targetRows;
      const penalty = (lw: number) => {
        const diff = lw - idealW;
        const overflow = lw > maxWidth ? (lw - maxWidth) * 10000 : 0;
        return diff * diff + overflow;
      };

      const dp: number[][] = Array.from({ length: targetRows + 1 }, () => Array(n + 1).fill(Infinity));
      const splitIdx: number[][] = Array.from({ length: targetRows + 1 }, () => Array(n + 1).fill(0));
      for (let j = 1; j <= n; j++) {
        dp[1][j] = penalty(segW[0][j - 1]);
      }
      for (let k = 2; k <= targetRows; k++) {
        for (let j = k; j <= n; j++) {
          for (let s = k - 1; s < j; s++) {
            const cost = dp[k - 1][s] + penalty(segW[s][j - 1]);
            if (cost < dp[k][j]) {
              dp[k][j] = cost;
              splitIdx[k][j] = s;
            }
          }
        }
      }

      const balanced: string[] = [];
      let end = n;
      for (let k = targetRows; k >= 1; k--) {
        const start = k === 1 ? 0 : splitIdx[k][end];
        balanced.unshift(words.slice(start, end).join(' '));
        end = start;
      }
      return balanced;
    }

    return naturalLines;
  };

  const redrawCanvas = (hideSelectionOutline = false) => {
    const canvas = canvasRef.current;
    if (!canvas || !loadedImage) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    hitBoxesRef.current = { mainText: null, subtitle: null, stickers: [], shapes: [], extraTexts: [] };

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(loadedImage, 0, 0, w, h);

    // 1. Gradient
    if (gradientMode !== 'none') {
      const hex = gradientColor || '#000000';
      const opacityVal = gradientOpacity / 100;
      const r = parseInt(hex.slice(1, 3), 16) || 0;
      const g = parseInt(hex.slice(3, 5), 16) || 0;
      const b = parseInt(hex.slice(5, 7), 16) || 0;
      const solid = `rgba(${r}, ${g}, ${b}, ${opacityVal})`;
      const mid = `rgba(${r}, ${g}, ${b}, ${opacityVal * 0.45})`;
      const clear = `rgba(${r}, ${g}, ${b}, 0)`;

      ctx.save();
      let grad: CanvasGradient | null = null;
      if (gradientMode === 'bottom_up') {
        grad = ctx.createLinearGradient(0, h, 0, h * 0.25);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'top_down') {
        grad = ctx.createLinearGradient(0, 0, 0, h * 0.75);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'left_right') {
        grad = ctx.createLinearGradient(0, 0, w * 0.75, 0);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'right_left') {
        grad = ctx.createLinearGradient(w, 0, w * 0.25, 0);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'radial_vignette') {
        const radius = Math.max(w, h) * 0.72;
        grad = ctx.createRadialGradient(w / 2, h / 2, radius * 0.35, w / 2, h / 2, radius);
        grad.addColorStop(0, clear);
        grad.addColorStop(0.65, mid);
        grad.addColorStop(1, solid);
      } else if (gradientMode === 'center_glow') {
        const radius = Math.max(w, h) * 0.65;
        grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, radius);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'diagonal') {
        grad = ctx.createLinearGradient(0, h, w, 0);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.5, mid);
        grad.addColorStop(1, clear);
      }
      if (grad) {
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }

    const drawShape = (sh: ShapeItem) => {
      const cx = sh.xPct * w;
      const cy = sh.yPct * h;
      const sw = Math.max(20, (sh.wPct || 0.5) * w);
      const shH = Math.max(8, (sh.hPct || 0.14) * h);
      const x = cx - sw / 2;
      const y = cy - shH / 2;
      const slant = Math.min(sw * 0.22, shH * 0.65);

      ctx.save();
      ctx.globalAlpha = sh.opacity ?? 0.95;
      ctx.fillStyle = sh.color || '#dc2626';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;

      ctx.beginPath();
      if (sh.type === 'double_slant') {
        ctx.moveTo(x + slant, y);
        ctx.lineTo(x + sw, y);
        ctx.lineTo(x + sw - slant, y + shH);
        ctx.lineTo(x, y + shH);
        ctx.closePath();
      } else if (sh.type === 'slant_right') {
        ctx.moveTo(x, y);
        ctx.lineTo(x + sw, y);
        ctx.lineTo(x + sw - slant, y + shH);
        ctx.lineTo(x, y + shH);
        ctx.closePath();
      } else if (sh.type === 'slant_left') {
        ctx.moveTo(x + slant, y);
        ctx.lineTo(x + sw, y);
        ctx.lineTo(x + sw, y + shH);
        ctx.lineTo(x, y + shH);
        ctx.closePath();
      } else if (sh.type === 'rounded') {
        ctx.roundRect(x, y, sw, shH, Math.min(22, shH * 0.25, sw * 0.15));
      } else if (sh.type === 'capsule') {
        ctx.roundRect(x, y, sw, shH, shH / 2);
      } else if (sh.type === 'circle') {
        ctx.ellipse(cx, cy, sw / 2, shH / 2, 0, 0, Math.PI * 2);
      } else {
        ctx.rect(x, y, sw, shH);
      }
      ctx.fill();

      if (!hideSelectionOutline && sh.id === selectedShapeId) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
      }
      ctx.restore();
      hitBoxesRef.current.shapes.push({ id: sh.id, x, y, w: sw, h: shH });
    };

    // 2. Shapes below stickers
    shapes.filter((s) => !s.aboveStickers).forEach(drawShape);

    // 3. Stickers
    stickers.forEach((stk) => {
      const rawW = stk.img.naturalWidth || stk.img.width || 200;
      const rawH = stk.img.naturalHeight || stk.img.height || 200;
      const cTop = Math.min(0.45, Math.max(0, stk.cropTop / 100));
      const cBottom = Math.min(0.45, Math.max(0, stk.cropBottom / 100));
      const cLeft = Math.min(0.45, Math.max(0, stk.cropLeft / 100));
      const cRight = Math.min(0.45, Math.max(0, stk.cropRight / 100));

      const sx = rawW * cLeft;
      const sy = rawH * cTop;
      const sWidth = Math.max(10, rawW * (1 - cLeft - cRight));
      const sHeight = Math.max(10, rawH * (1 - cTop - cBottom));
      const targetW = w * stk.scalePct;
      const targetH = targetW * (sHeight / Math.max(1, sWidth));
      const drawX = stk.xPct * w - targetW / 2;
      const drawY = stk.yPct * h - targetH / 2;

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
      ctx.drawImage(stk.img, sx, sy, sWidth, sHeight, drawX, drawY, targetW, targetH);

      if (stk.borderWidth > 0) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = stk.borderColor || '#facc15';
        ctx.lineWidth = stk.borderWidth;
        ctx.strokeRect(drawX, drawY, targetW, targetH);
      }

      if (!hideSelectionOutline && stk.id === selectedStickerId) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(drawX - 4, drawY - 4, targetW + 8, targetH + 8);
      }
      ctx.restore();
      hitBoxesRef.current.stickers.push({ id: stk.id, x: drawX, y: drawY, w: targetW, h: targetH });
    });

    // 3.5 Shapes above stickers
    shapes.filter((s) => s.aboveStickers).forEach(drawShape);

    const scaleFactor = w / 800;

    const isDarkHex = (hex: string): boolean => {
      const cleanHex = (hex || '').replace('#', '');
      if (cleanHex.length !== 6) return false;
      const r = parseInt(cleanHex.slice(0, 2), 16) || 0;
      const g = parseInt(cleanHex.slice(2, 4), 16) || 0;
      const b = parseInt(cleanHex.slice(4, 6), 16) || 0;
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.35;
    };

    const drawTornBrushBanner = (
      bx: number,
      by: number,
      bw: number,
      bh: number,
      variant: string
    ) => {
      const paletteMap: Record<
        string,
        { top: string; mid: string; bottom: string; glow: string; streak: string }
      > = {
        brush_red: {
          top: '#e10000',
          mid: '#ff1f1f',
          bottom: '#8f0000',
          glow: 'rgba(255, 145, 40, 0.28)',
          streak: 'rgba(255, 200, 140, 0.18)',
        },
        brush_banner_red: {
          top: '#e10000',
          mid: '#ff1f1f',
          bottom: '#8f0000',
          glow: 'rgba(255, 145, 40, 0.28)',
          streak: 'rgba(255, 200, 140, 0.18)',
        },
        brush_banner_yellow: {
          top: '#fde047',
          mid: '#facc15',
          bottom: '#d99b06',
          glow: 'rgba(255, 252, 195, 0.38)',
          streak: 'rgba(255, 255, 255, 0.22)',
        },
        brush_black: {
          top: '#263042',
          mid: '#111827',
          bottom: '#030712',
          glow: 'rgba(148, 163, 184, 0.18)',
          streak: 'rgba(255, 255, 255, 0.1)',
        },
        brush_blue: {
          top: '#3b82f6',
          mid: '#1d4ed8',
          bottom: '#172554',
          glow: 'rgba(125, 211, 252, 0.28)',
          streak: 'rgba(224, 242, 254, 0.16)',
        },
      };
      const pal = paletteMap[variant] || paletteMap.brush_red;

      let seed = variant.split('').reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, 1337);
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      const wing = Math.min(bw * 0.14, 42 * scaleFactor);
      const padH = 3 * scaleFactor;
      const topY = by - padH * 0.35;
      const botY = by + bh + padH * 0.35;
      const totalH = botY - topY;

      const grad = ctx.createLinearGradient(bx, topY, bx, botY);
      grad.addColorStop(0, pal.top);
      grad.addColorStop(0.42, pal.mid);
      grad.addColorStop(1, pal.bottom);

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
      ctx.shadowBlur = 18 * scaleFactor;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 5 * scaleFactor;
      ctx.fillStyle = grad;

      const pts: Array<[number, number]> = [];
      const topSteps = 18;
      const sideBristles = Math.max(14, Math.min(26, Math.round(totalH / (3.8 * scaleFactor))));

      pts.push([bx + 4 * scaleFactor, topY + (rand() - 0.5) * 2.8 * scaleFactor]);
      for (let i = 1; i <= topSteps; i++) {
        const px = bx + (bw * i) / topSteps;
        const py = topY + (rand() - 0.5) * 3.2 * scaleFactor;
        pts.push([px, py]);
      }

      for (let i = 0; i < sideBristles; i++) {
        const yMid = topY + (totalH * (i + 0.52)) / sideBristles;
        const y1 = topY + (totalH * (i + 1)) / sideBristles;
        const arch = Math.sin(((i + 0.5) / sideBristles) * Math.PI);
        const tipOut = wing * (0.28 + 0.78 * rand()) * (0.45 + 0.65 * arch);
        const troughIn = (2 + 6 * rand()) * scaleFactor;
        pts.push([bx + bw + tipOut, yMid]);
        pts.push([bx + bw - troughIn, y1]);
      }

      for (let i = topSteps - 1; i >= 0; i--) {
        const px = bx + (bw * i) / topSteps;
        const py = botY + (rand() - 0.5) * 3.2 * scaleFactor;
        pts.push([px, py]);
      }

      for (let i = sideBristles - 1; i >= 0; i--) {
        const yMid = topY + (totalH * (i + 0.48)) / sideBristles;
        const yTop = topY + (totalH * i) / sideBristles;
        const arch = Math.sin(((i + 0.5) / sideBristles) * Math.PI);
        const tipOut = wing * (0.28 + 0.78 * rand()) * (0.45 + 0.65 * arch);
        const troughIn = (2 + 6 * rand()) * scaleFactor;
        pts.push([bx - tipOut, yMid]);
        pts.push([bx + troughIn, yTop]);
      }

      const traceBrushPath = () => {
        ctx.beginPath();
        pts.forEach(([px, py], idx) => {
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      };

      traceBrushPath();
      ctx.fill();

      ctx.shadowColor = 'transparent';
      ctx.save();
      traceBrushPath();
      ctx.clip();
      const centerGlow = ctx.createRadialGradient(
        bx + bw * 0.5,
        topY + totalH * 0.36,
        totalH * 0.08,
        bx + bw * 0.5,
        topY + totalH * 0.5,
        bw * 0.55
      );
      centerGlow.addColorStop(0, pal.glow);
      centerGlow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = centerGlow;
      ctx.fillRect(bx - wing, topY - 4, bw + wing * 2, totalH + 8);

      ctx.strokeStyle = pal.streak;
      for (let s = 0; s < 12; s++) {
        const sy = topY + totalH * (0.1 + 0.8 * rand());
        ctx.lineWidth = (0.8 + rand() * 1.8) * scaleFactor;
        ctx.beginPath();
        ctx.moveTo(bx - wing * rand(), sy);
        ctx.lineTo(bx + bw + wing * rand(), sy + (rand() - 0.5) * 1.4 * scaleFactor);
        ctx.stroke();
      }
      ctx.restore();

      for (let k = 0; k < 14; k++) {
        const wy = topY + totalH * (0.08 + 0.84 * rand());
        const lenR = wing * (0.55 + 0.75 * rand());
        const lenL = wing * (0.55 + 0.75 * rand());
        ctx.strokeStyle = pal.mid;
        ctx.globalAlpha = 0.48 + rand() * 0.38;
        ctx.lineWidth = (0.9 + rand() * 1.6) * scaleFactor;
        ctx.beginPath();
        ctx.moveTo(bx + bw - 6 * scaleFactor, wy);
        ctx.lineTo(bx + bw + lenR, wy + (rand() - 0.5) * 2 * scaleFactor);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(bx + 6 * scaleFactor, wy);
        ctx.lineTo(bx - lenL, wy + (rand() - 0.5) * 2 * scaleFactor);
        ctx.stroke();
      }

      ctx.restore();
    };

    const drawTextFrameBox = (
      bx: number,
      by: number,
      bw: number,
      bh: number,
      rawStyle: string
    ) => {
      const style = rawStyle === 'brush_banner_red' ? 'brush_red' : rawStyle;
      if (
        !style ||
        style === 'none' ||
        style === 'shadow' ||
        style === 'outline_stroke' ||
        style === 'hard_3d_stroke' ||
        style === 'yellow_glow' ||
        style === 'headline_white_gold'
      ) {
        return;
      }

      ctx.save();
      if (style.startsWith('double_slant_') || style.startsWith('slant_')) {
        const bgMap: Record<string, string> = {
          double_slant_red: '#dc2626',
          double_slant_dark: '#0f172a',
          double_slant_gold: '#d97706',
          double_slant_blue: '#1d4ed8',
          slant_red_right: '#dc2626',
          slant_red_left: '#dc2626',
          slant_dark_right: '#0f172a',
        };
        ctx.fillStyle = bgMap[style] || '#dc2626';
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 12 * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
        const slant = Math.min(24 * scaleFactor, bw * 0.14);
        ctx.beginPath();
        if (style.startsWith('double_slant_')) {
          ctx.moveTo(bx + slant, by);
          ctx.lineTo(bx + bw, by);
          ctx.lineTo(bx + bw - slant, by + bh);
          ctx.lineTo(bx, by + bh);
        } else if (style.endsWith('_right')) {
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + bw, by);
          ctx.lineTo(bx + bw - slant, by + bh);
          ctx.lineTo(bx, by + bh);
        } else {
          ctx.moveTo(bx + slant, by);
          ctx.lineTo(bx + bw, by);
          ctx.lineTo(bx + bw, by + bh);
          ctx.lineTo(bx, by + bh);
        }
        ctx.closePath();
        ctx.fill();
      } else if (style.startsWith('beam_')) {
        const beamColors: Record<string, string> = {
          beam_red: '#ef4444',
          beam_green: '#10b981',
          beam_white: '#ffffff',
          beam_blue: '#3b82f6',
          beam_gold: '#facc15',
          beam_purple: '#a855f7',
          beam_cyan: '#06b6d4',
        };
        const bCol = beamColors[style] || '#ef4444';
        ctx.fillStyle = 'rgba(9, 13, 22, 0.82)';
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 4 * scaleFactor);
        ctx.fill();
        ctx.shadowColor = bCol;
        ctx.shadowBlur = 14 * scaleFactor;
        ctx.fillStyle = bCol;
        ctx.fillRect(bx, by + bh - 4 * scaleFactor, bw, 4 * scaleFactor);
      } else if (style.startsWith('pill_') || style === 'yt_gradient_pill') {
        const pillColors: Record<string, string> = {
          pill_red: '#dc2626',
          pill_crimson: '#991b1b',
          pill_orange: '#ea580c',
          pill_yellow: '#eab308',
          pill_emerald: '#059669',
          pill_teal: '#0d9488',
          pill_cyan: '#0891b2',
          pill_blue: '#2563eb',
          pill_purple: '#7c3aed',
          pill_pink: '#db2777',
          pill_dark: 'rgba(15, 23, 42, 0.90)',
          pill_slate: '#334155',
          pill_white: 'rgba(248, 250, 252, 0.96)',
        };
        if (style === 'yt_gradient_pill' || style === 'pill_grad_crimson' || style === 'pill_grad_emerald') {
          const g = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
          if (style === 'pill_grad_crimson') {
            g.addColorStop(0, '#dc2626');
            g.addColorStop(1, '#ea580c');
          } else if (style === 'pill_grad_emerald') {
            g.addColorStop(0, '#059669');
            g.addColorStop(1, '#0891b2');
          } else {
            g.addColorStop(0, '#1d4ed8');
            g.addColorStop(1, '#7c3aed');
          }
          ctx.fillStyle = g;
        } else {
          ctx.fillStyle = pillColors[style] || '#dc2626';
        }
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = 10 * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, bh / 2);
        ctx.fill();
        if (style === 'pill_white') {
          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = Math.max(1.2, 1.5 * scaleFactor);
          ctx.stroke();
        }
      } else if (style.startsWith('brush_')) {
        drawTornBrushBanner(bx, by, bw, bh, style);
      } else if (style === 'glass_dark') {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = 16 * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
        const g = ctx.createLinearGradient(bx, by, bx, by + bh);
        g.addColorStop(0, 'rgba(30, 41, 59, 0.72)');
        g.addColorStop(1, 'rgba(15, 23, 42, 0.86)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 12 * scaleFactor);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.lineWidth = Math.max(1.2, 1.5 * scaleFactor);
        ctx.stroke();
        // Top specular glass gleam
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = Math.max(1, 1.2 * scaleFactor);
        ctx.beginPath();
        ctx.moveTo(bx + 14 * scaleFactor, by + 1.5 * scaleFactor);
        ctx.lineTo(bx + bw - 14 * scaleFactor, by + 1.5 * scaleFactor);
        ctx.stroke();
      } else if (style === 'accent_strip_red' || style === 'accent_strip_gold') {
        const accentCol = style === 'accent_strip_gold' ? '#facc15' : '#ef4444';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = 14 * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
        ctx.fillStyle = 'rgba(9, 13, 24, 0.92)';
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 6 * scaleFactor);
        ctx.fill();
        ctx.shadowColor = accentCol;
        ctx.shadowBlur = 10 * scaleFactor;
        ctx.fillStyle = accentCol;
        const barW = Math.max(6, 8 * scaleFactor);
        ctx.beginPath();
        ctx.roundRect(bx + bw - barW, by, barW, bh, [0, 6 * scaleFactor, 6 * scaleFactor, 0]);
        ctx.fill();
      } else if (style === 'grad_crimson_dark' || style === 'grad_navy_cyan' || style === 'grad_gold_amber') {
        const g = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
        if (style === 'grad_crimson_dark') {
          g.addColorStop(0, '#dc2626');
          g.addColorStop(0.55, '#991b1b');
          g.addColorStop(1, '#3b0712');
        } else if (style === 'grad_navy_cyan') {
          g.addColorStop(0, '#0f172a');
          g.addColorStop(0.55, '#1d4ed8');
          g.addColorStop(1, '#0891b2');
        } else {
          g.addColorStop(0, '#fde047');
          g.addColorStop(0.5, '#f59e0b');
          g.addColorStop(1, '#92400e');
        }
        ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = 14 * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 10 * scaleFactor);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = Math.max(1, 1.4 * scaleFactor);
        ctx.stroke();
      } else if (style === 'editorial_white_card') {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = -5 * scaleFactor;
        ctx.shadowOffsetY = 6 * scaleFactor;
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 6 * scaleFactor);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = Math.max(1.5, 2 * scaleFactor);
        ctx.stroke();
      } else {
        const boxColors: Record<string, string> = {
          box_black: 'rgba(10, 15, 28, 0.90)',
          box_slate: '#334155',
          box_white: 'rgba(255, 255, 255, 0.95)',
          box_red: '#dc2626',
          box_crimson: '#881337',
          box_orange: '#ea580c',
          box_gold: '#b45309',
          box_yellow: '#eab308',
          box_emerald: '#059669',
          box_teal: '#0f766e',
          box_cyan: '#0891b2',
          box_blue: '#2563eb',
          box_navy: '#1e3a8a',
          box_purple: '#7c3aed',
          box_pink: '#db2777',
          yt_yellow_badge: '#facc15',
          yt_red_ribbon: '#dc2626',
        };
        ctx.fillStyle = boxColors[style] || 'rgba(10, 15, 28, 0.90)';
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 12 * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 8 * scaleFactor);
        ctx.fill();
        if (style === 'box_white') {
          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = Math.max(1.2, 1.5 * scaleFactor);
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    const drawStyledTextLines = (
      lines: string[],
      centerX: number,
      startY: number,
      lHeight: number,
      fSize: number,
      color: string,
      style: string
    ) => {
      const darkText = isDarkHex(color);
      lines.forEach((line, index) => {
        const lineY = startY + index * lHeight;
        ctx.save();
        if (style === 'headline_white_gold') {
          const words = line.trim().split(/\s+/).filter(Boolean);
          if (words.length >= 2) {
            const totalW = ctx.measureText(line).width;
            const splitAt = Math.ceil(words.length / 2);
            const firstPart = words.slice(0, splitAt).join(' ');
            const spaceW = ctx.measureText(' ').width;
            const secondPart = words.slice(splitAt).join(' ');
            const w1 = ctx.measureText(firstPart).width;
            const w2 = ctx.measureText(secondPart).width;
            // In RTL, first words appear on the right side
            const rightEdge = centerX + totalW / 2;
            const x1 = rightEdge - w1 / 2;
            const x2 = rightEdge - w1 - spaceW - w2 / 2;

            ctx.strokeStyle = '#000000';
            ctx.lineWidth = Math.max(3, fSize * 0.12);
            ctx.lineJoin = 'round';
            ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
            ctx.shadowBlur = 8 * scaleFactor;
            ctx.shadowOffsetY = 3 * scaleFactor;

            ctx.strokeText(firstPart, x1, lineY);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(firstPart, x1, lineY);

            ctx.strokeText(secondPart, x2, lineY);
            ctx.fillStyle = '#facc15';
            ctx.fillText(secondPart, x2, lineY);
            ctx.restore();
            return;
          }
        }

        if (style === 'outline_stroke') {
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = Math.max(4, fSize * 0.14);
          ctx.lineJoin = 'round';
          ctx.strokeText(line, centerX, lineY);
        } else if (style === 'hard_3d_stroke') {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.96)';
          ctx.shadowBlur = 0;
          ctx.shadowOffsetX = 3 * scaleFactor;
          ctx.shadowOffsetY = 5 * scaleFactor;
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = Math.max(4, fSize * 0.15);
          ctx.lineJoin = 'round';
          ctx.strokeText(line, centerX, lineY);
        } else if (style === 'yellow_glow') {
          ctx.shadowColor = 'rgba(250, 204, 21, 0.9)';
          ctx.shadowBlur = 18 * scaleFactor;
        } else if (darkText) {
          ctx.shadowColor = 'rgba(255, 255, 255, 0.25)';
          ctx.shadowBlur = 2 * scaleFactor;
          ctx.shadowOffsetY = 1 * scaleFactor;
        } else {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
          ctx.shadowBlur = 8 * scaleFactor;
          ctx.shadowOffsetX = 2 * scaleFactor;
          ctx.shadowOffsetY = 3 * scaleFactor;
        }
        ctx.fillStyle = color;
        ctx.fillText(line, centerX, lineY);
        ctx.restore();
      });
    };

    // 4. Extra Texts
    extraTexts.forEach((txtObj) => {
      if (!txtObj.text.trim()) return;
      const fSize = Math.round((txtObj.size || 32) * scaleFactor);
      const lHeight = fSize * 1.32;
      ctx.save();
      ctx.font = `900 ${fSize}px ${txtObj.font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';
      const lines = wrapTextToLines(ctx, txtObj.text, w * 0.86, 5, false);
      if (!lines.length) {
        ctx.restore();
        return;
      }
      const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const padX = 20 * scaleFactor;
      const padY = 10 * scaleFactor;
      const boxW = Math.min(w * 0.92, maxLineW + padX * 2);
      const blockH = lines.length * lHeight;
      const boxH = blockH + padY * 1.3;
      const tx = txtObj.xPct * w;
      const ty = txtObj.yPct * h;
      const startY = ty - ((lines.length - 1) * lHeight) / 2;
      const boxX = tx - boxW / 2;
      const boxY = ty - boxH / 2;

      const bStyle = txtObj.boxStyle || 'none';
      drawTextFrameBox(boxX, boxY, boxW, boxH, bStyle);
      drawStyledTextLines(lines, tx, startY, lHeight, fSize, txtObj.color || '#facc15', bStyle);

      if (!hideSelectionOutline && txtObj.id === selectedExtraTextId) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(boxX - 4, boxY - 4, boxW + 8, boxH + 8);
      }
      ctx.restore();
      hitBoxesRef.current.extraTexts.push({
        id: txtObj.id,
        x: boxX - 4,
        y: boxY - 4,
        w: boxW + 8,
        h: boxH + 8,
      });
    });

    // 5. Main Headline & Subtitle (always top layer)
    if (!isOverlayEnabled) return;
    const cleanMain = overlayText.trim();
    const cleanSub = subtitleText.trim();
    if (!cleanMain && !cleanSub) return;

    const finalFontSize = Math.round(fontSize * scaleFactor);
    const lineHeight = finalFontSize * 1.35;
    const finalSubSize = Math.round(subtitleSize * scaleFactor);
    const subLineHeight = finalSubSize * 1.3;

    ctx.font = `900 ${finalFontSize}px ${textFont}`;
    const maxTextWidth = w * 0.88;
    const mainLines = cleanMain ? wrapTextToLines(ctx, cleanMain, maxTextWidth, maxLines, true) : [];

    ctx.font = `700 ${finalSubSize}px ${subtitleFont}`;
    const subLines = cleanSub ? wrapTextToLines(ctx, cleanSub, maxTextWidth, 3, false) : [];

    const mainBlockH = mainLines.length * lineHeight;
    const gapBetween =
      mainLines.length > 0 && subLines.length > 0 ? Math.round(finalSubSize * 0.92 + 8 * scaleFactor) : 0;
    const subBlockH = subLines.length * subLineHeight;
    const totalHeight = mainBlockH + gapBetween + subBlockH;

    const minSafeStartY = Math.round(finalFontSize * 0.72 + 12 * scaleFactor);
    let baseStartY: number;
    if (textPos === 'top') baseStartY = h * 0.08 + finalFontSize;
    else if (textPos === 'center') baseStartY = (h - totalHeight) / 2 + finalFontSize * 0.85;
    else baseStartY = h - h * 0.08 - totalHeight + finalFontSize * 0.85;
    baseStartY = Math.max(minSafeStartY, baseStartY);

    if (mainLines.length > 0) {
      ctx.font = `900 ${finalFontSize}px ${textFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';

      const maxLineW = Math.max(...mainLines.map((l) => ctx.measureText(l).width));
      const padX = 28 * scaleFactor;
      const padY = 14 * scaleFactor;
      const boxW = Math.min(w * 0.94, maxLineW + padX * 2);
      const boxH = mainBlockH + padY * 1.5;
      const mainCenterX = w / 2 + mainTextOffset.x;
      const boxX = mainCenterX - boxW / 2;
      const boxY = baseStartY - finalFontSize * 0.65 - padY * 0.5 + mainTextOffset.y;

      hitBoxesRef.current.mainText = { x: boxX, y: boxY, w: boxW, h: boxH };

      drawTextFrameBox(boxX, boxY, boxW, boxH, textStyle);
      drawStyledTextLines(mainLines, mainCenterX, baseStartY + mainTextOffset.y, lineHeight, finalFontSize, textColor, textStyle);

      if (!hideSelectionOutline && selectedTextLayer === 'mainText') {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(boxX - 4, boxY - 4, boxW + 8, boxH + 8);
        ctx.restore();
      }
    }

    if (subLines.length > 0) {
      const subStartY = baseStartY + mainBlockH + gapBetween;
      ctx.font = `700 ${finalSubSize}px ${subtitleFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';

      const maxSubW = Math.max(...subLines.map((l) => ctx.measureText(l).width));
      const subPadX = 22 * scaleFactor;
      const subPadY = 10 * scaleFactor;
      const subBoxW = Math.min(w * 0.92, maxSubW + subPadX * 2);
      const subBoxH = subBlockH + subPadY * 1.4;
      const subCenterX = w / 2 + subtitleOffset.x;
      const subBoxX = subCenterX - subBoxW / 2;
      const subBoxY = subStartY - finalSubSize * 0.65 - subPadY * 0.4 + subtitleOffset.y;

      hitBoxesRef.current.subtitle = { x: subBoxX, y: subBoxY, w: subBoxW, h: subBoxH };

      drawTextFrameBox(subBoxX, subBoxY, subBoxW, subBoxH, subtitleStyle);
      drawStyledTextLines(subLines, subCenterX, subStartY + subtitleOffset.y, subLineHeight, finalSubSize, subtitleColor, subtitleStyle);

      if (!hideSelectionOutline && selectedTextLayer === 'subtitle') {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(subBoxX - 4, subBoxY - 4, subBoxW + 8, subBoxH + 8);
        ctx.restore();
      }
    }
  };

  useEffect(() => {
    if (loadedImage) {
      redrawCanvas();
    }
  }, [
    loadedImage,
    isOverlayEnabled,
    overlayText,
    subtitleText,
    textStyle,
    textColor,
    textFont,
    textPos,
    maxLines,
    fontSize,
    mainTextOffset,
    subtitleStyle,
    subtitleColor,
    subtitleFont,
    subtitleSize,
    subtitleOffset,
    extraTexts,
    selectedExtraTextId,
    shapes,
    selectedShapeId,
    stickers,
    selectedStickerId,
    selectedTextLayer,
    gradientMode,
    gradientColor,
    gradientOpacity,
  ]);

  useEffect(() => {
    if (!loadedImage) return;
    if (dragTargetRef.current) return;

    const snap = makeSnapshot();
    const key = makeSnapshotKey(snap);

    if (isRestoringHistoryRef.current) {
      isRestoringHistoryRef.current = false;
      lastRecordedKeyRef.current = key;
      lastContinuousFieldRef.current = '';
      syncHistoryFlags();
      return;
    }

    if (undoStackRef.current.length === 0) {
      undoStackRef.current = [snap];
      redoStackRef.current = [];
      lastRecordedKeyRef.current = key;
      lastPushTimeRef.current = Date.now();
      lastContinuousFieldRef.current = '';
      syncHistoryFlags();
      return;
    }

    if (key === lastRecordedKeyRef.current) return;

    const now = Date.now();
    const topSnap = undoStackRef.current[undoStackRef.current.length - 1];
    const diffTag = topSnap ? getContinuousDiffTag(topSnap, snap) : null;

    if (
      diffTag &&
      undoStackRef.current.length >= 2 &&
      now - lastPushTimeRef.current < 550 &&
      lastContinuousFieldRef.current === diffTag
    ) {
      undoStackRef.current[undoStackRef.current.length - 1] = snap;
    } else {
      undoStackRef.current.push(snap);
      if (undoStackRef.current.length > 40) undoStackRef.current.shift();
    }

    redoStackRef.current = [];
    lastRecordedKeyRef.current = key;
    lastPushTimeRef.current = now;
    lastContinuousFieldRef.current = diffTag || '';
    syncHistoryFlags();
  }, [
    loadedImage,
    isOverlayEnabled,
    overlayText,
    subtitleText,
    textStyle,
    textColor,
    textFont,
    textPos,
    maxLines,
    fontSize,
    mainTextOffset,
    subtitleStyle,
    subtitleColor,
    subtitleFont,
    subtitleSize,
    subtitleOffset,
    extraTexts,
    shapes,
    stickers,
    gradientMode,
    gradientColor,
    gradientOpacity,
    historySyncNonce,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleMainImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const origW = img.naturalWidth || img.width || 1200;
        const origH = img.naturalHeight || img.height || 675;
        setLoadedImage(img);
        setIsOverlayEnabled(false);
        setMainTextOffset({ x: 0, y: 0 });
        setSubtitleOffset({ x: 0, y: 0 });
        syncCanvasDisplayAspect(origW, origH);
        setImageStatusText(`✅ تصویر بارگیری شد (${origW}×${origH}) — می‌توانید متن، شکل و عکس اضافه را با ماوس روی بوم جابه‌جا کنید.`);
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleStickersUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    if (!loadedImage) {
      onNotify('ابتدا تصویر اصلی پس‌زمینه را بارگیری کنید تا تصاویر اضافه روی آن قرار بگیرند.');
      e.target.value = '';
      return;
    }
    files.forEach((file, idx) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const newStk: StickerItem = {
            id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            img,
            xPct: Math.min(0.8, 0.25 + (stickers.length + idx) * 0.12),
            yPct: Math.min(0.8, 0.25 + (stickers.length + idx) * 0.1),
            scalePct: 0.26,
            cropTop: 0,
            cropBottom: 0,
            cropLeft: 0,
            cropRight: 0,
            borderWidth: 0,
            borderColor: '#facc15',
          };
          setStickers((prev) => [...prev, newStk]);
          setSelectedStickerId(newStk.id);
          pushHistory();
        };
        img.src = ev.target?.result as string;
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const getPointerPos = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
      y: (clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
    };
  };

  const isPointInBox = (px: number, py: number, box: BoxRect | null) => {
    if (!box) return false;
    return px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h;
  };

  const handleCanvasPointerDown = (clientX: number, clientY: number, prevent: () => void) => {
    if (!loadedImage) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (eyedropperTarget) {
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(canvas.width - 1, Math.floor((clientX - rect.left) * (canvas.width / rect.width))));
      const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((clientY - rect.top) * (canvas.height / rect.height))));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const pixel = ctx.getImageData(x, y, 1, 1).data;
        const hex = '#' + [pixel[0], pixel[1], pixel[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
        if (eyedropperTarget === 'main') setTextColor(hex);
        else setSubtitleColor(hex);
      }
      setEyedropperTarget(null);
      prevent();
      return;
    }

    const pos = getPointerPos(clientX, clientY);
    lastPointerRef.current = pos;
    const boxes = hitBoxesRef.current;

    if (isOverlayEnabled && isPointInBox(pos.x, pos.y, boxes.mainText)) {
      setSelectedTextLayer('mainText');
      setSelectedExtraTextId(null);
      dragTargetRef.current = { type: 'mainText' };
      prevent();
      return;
    }
    if (isOverlayEnabled && isPointInBox(pos.x, pos.y, boxes.subtitle)) {
      setSelectedTextLayer('subtitle');
      setSelectedExtraTextId(null);
      dragTargetRef.current = { type: 'subtitle' };
      prevent();
      return;
    }
    for (let i = boxes.extraTexts.length - 1; i >= 0; i--) {
      const tb = boxes.extraTexts[i];
      if (isPointInBox(pos.x, pos.y, tb)) {
        setSelectedTextLayer(null);
        setSelectedExtraTextId(tb.id || null);
        dragTargetRef.current = { type: 'extraText', id: tb.id };
        prevent();
        return;
      }
    }
    setSelectedTextLayer(null);
    const aboveShapeBoxes = boxes.shapes.filter((sb) => shapes.find((s) => s.id === sb.id)?.aboveStickers);
    for (let i = aboveShapeBoxes.length - 1; i >= 0; i--) {
      const shb = aboveShapeBoxes[i];
      if (isPointInBox(pos.x, pos.y, shb)) {
        setSelectedShapeId(shb.id || null);
        dragTargetRef.current = { type: 'shape', id: shb.id };
        prevent();
        return;
      }
    }
    for (let i = boxes.stickers.length - 1; i >= 0; i--) {
      const sb = boxes.stickers[i];
      if (isPointInBox(pos.x, pos.y, sb)) {
        setSelectedStickerId(sb.id || null);
        dragTargetRef.current = { type: 'sticker', id: sb.id };
        prevent();
        return;
      }
    }
    const belowShapeBoxes = boxes.shapes.filter((sb) => !shapes.find((s) => s.id === sb.id)?.aboveStickers);
    for (let i = belowShapeBoxes.length - 1; i >= 0; i--) {
      const shb = belowShapeBoxes[i];
      if (isPointInBox(pos.x, pos.y, shb)) {
        setSelectedShapeId(shb.id || null);
        dragTargetRef.current = { type: 'shape', id: shb.id };
        prevent();
        return;
      }
    }
  };

  const openInlineEditor = (target: NonNullable<InlineEditTarget>, box?: BoxRect | null) => {
    if (!loadedImage) {
      onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
      return;
    }
    const canvas = canvasRef.current;
    let leftPct = 50;
    let topPct = 50;
    if (canvas && box) {
      leftPct = Math.max(22, Math.min(78, ((box.x + box.w / 2) / Math.max(1, canvas.width)) * 100));
      topPct = Math.max(18, Math.min(82, ((box.y + box.h / 2) / Math.max(1, canvas.height)) * 100));
    }
    if (target.type === 'mainText') {
      setIsOverlayEnabled(true);
      setSelectedTextLayer('mainText');
    } else if (target.type === 'subtitle') {
      setIsOverlayEnabled(true);
      setSelectedTextLayer('subtitle');
    } else {
      setSelectedExtraTextId(target.id);
    }
    setInlineEditorPos({ leftPct, topPct });
    setInlineEditTarget(target);
    requestAnimationFrame(() => {
      inlineTextareaRef.current?.focus();
    });
  };

  const handleCanvasDoubleClick = (clientX: number, clientY: number) => {
    if (!loadedImage) return;
    const pos = getPointerPos(clientX, clientY);
    const boxes = hitBoxesRef.current;
    if (isOverlayEnabled && isPointInBox(pos.x, pos.y, boxes.mainText)) {
      openInlineEditor({ type: 'mainText' }, boxes.mainText);
      return;
    }
    if (isOverlayEnabled && isPointInBox(pos.x, pos.y, boxes.subtitle)) {
      openInlineEditor({ type: 'subtitle' }, boxes.subtitle);
      return;
    }
    for (let i = boxes.extraTexts.length - 1; i >= 0; i--) {
      const tb = boxes.extraTexts[i];
      if (isPointInBox(pos.x, pos.y, tb) && tb.id) {
        openInlineEditor({ type: 'extraText', id: tb.id }, tb);
        return;
      }
    }
  };

  useEffect(() => {
    const onMove = (clientX: number, clientY: number) => {
      const target = dragTargetRef.current;
      const canvas = canvasRef.current;
      if (!target || !loadedImage || !canvas) return;
      const pos = getPointerPos(clientX, clientY);
      const dx = pos.x - lastPointerRef.current.x;
      const dy = pos.y - lastPointerRef.current.y;
      lastPointerRef.current = pos;

      if (target.type === 'mainText') {
        setMainTextOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      } else if (target.type === 'subtitle') {
        setSubtitleOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      } else if (target.type === 'extraText') {
        setExtraTexts((prev) =>
          prev.map((t) =>
            t.id === target.id
              ? {
                  ...t,
                  xPct: Math.max(0.02, Math.min(0.98, t.xPct + dx / canvas.width)),
                  yPct: Math.max(0.02, Math.min(0.98, t.yPct + dy / canvas.height)),
                }
              : t
          )
        );
      } else if (target.type === 'shape') {
        setShapes((prev) =>
          prev.map((s) =>
            s.id === target.id
              ? {
                  ...s,
                  xPct: Math.max(0.02, Math.min(0.98, s.xPct + dx / canvas.width)),
                  yPct: Math.max(0.02, Math.min(0.98, s.yPct + dy / canvas.height)),
                }
              : s
          )
        );
      } else if (target.type === 'sticker') {
        setStickers((prev) =>
          prev.map((s) =>
            s.id === target.id
              ? {
                  ...s,
                  xPct: Math.max(0.02, Math.min(0.98, s.xPct + dx / canvas.width)),
                  yPct: Math.max(0.02, Math.min(0.98, s.yPct + dy / canvas.height)),
                }
              : s
          )
        );
      }
    };

    const handleMouseMove = (e: MouseEvent) => onMove(e.clientX, e.clientY);
    const handleTouchMove = (e: TouchEvent) => {
      if (dragTargetRef.current && e.touches[0]) {
        e.preventDefault();
        onMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const handleUp = () => {
      if (dragTargetRef.current) {
        dragTargetRef.current = null;
        pushHistory();
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleUp);
    };
  }, [loadedImage]);

  const toggleAutoMatchColors = () => {
    if (!loadedImage) {
      onNotify('ابتدا یک تصویر روی بوم بارگیری کنید تا رنگ‌ها با عکس تطبیق داده شوند.');
      return;
    }
    if (autoMatched) {
      if (preAutoMatchRef.current) {
        applySnapshot(preAutoMatchRef.current, false);
        preAutoMatchRef.current = null;
      }
      setAutoMatched(false);
      return;
    }

    preAutoMatchRef.current = makeSnapshot();
    setAutoMatched(true);

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = 64;
    tempCanvas.height = 64;
    const tCtx = tempCanvas.getContext('2d');
    if (!tCtx) return;
    tCtx.drawImage(loadedImage, 0, 0, 64, 64);
    const data = tCtx.getImageData(0, 0, 64, 64).data;

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    let maxSat = -1;
    let domR = 220;
    let domG = 38;
    let domB = 38;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      rSum += r;
      gSum += g;
      bSum += b;
      count++;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (sat > maxSat && lum > 0.18 && lum < 0.85) {
        maxSat = sat;
        domR = r;
        domG = g;
        domB = b;
      }
    }

    const avgLum = (0.299 * (rSum / count) + 0.587 * (gSum / count) + 0.114 * (bSum / count)) / 255;
    const toHex = (r: number, g: number, b: number) =>
      '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    const domHex = toHex(domR, domG, domB);
    const darkDomHex = toHex(domR * 0.42, domG * 0.42, domB * 0.42);

    if (avgLum > 0.58) {
      setTextColor('#facc15');
      setSubtitleColor('#ffffff');
      if (gradientMode === 'none') setGradientMode('bottom_up');
      setGradientColor('#0f172a');
    } else {
      setTextColor('#ffffff');
      setSubtitleColor('#facc15');
    }

    setShapeColor(domHex);
    setShapes((prev) => prev.map((sh) => ({ ...sh, color: domHex })));
    setStickers((prev) => prev.map((st) => (st.borderWidth > 0 ? { ...st, borderColor: domHex } : st)));

    if (maxSat > 0.25) {
      setCustomGradColors((prev) =>
        prev.some((c) => c.value === darkDomHex) ? prev : [...prev, { value: darkDomHex, label: 'رنگ هماهنگ با عکس' }]
      );
      setGradientColor(darkDomHex);
    }
    setIsOverlayEnabled(true);
    pushHistory();
  };

  const handleDownloadPng = () => {
    if (!loadedImage || !canvasRef.current) {
      onNotify('لطفاً ابتدا یک تصویر بارگیری کنید.');
      return;
    }
    redrawCanvas(true);
    const link = document.createElement('a');
    link.download = `x-post-studio-${Date.now()}.png`;
    link.href = canvasRef.current.toDataURL('image/png', 1.0);
    link.click();
    redrawCanvas(false);
  };

  const selectedShape = shapes.find((s) => s.id === selectedShapeId) || null;
  const selectedSticker = stickers.find((s) => s.id === selectedStickerId) || null;
  const selectedExtraText = extraTexts.find((t) => t.id === selectedExtraTextId) || null;

  const shapeNamesMap: Record<string, string> = {
    double_slant: 'دولبه مورب',
    slant_right: 'مورب راست',
    slant_left: 'مورب چپ',
    rect: 'مستطیل',
    rounded: 'کادر گرد',
    capsule: 'کپسول',
    circle: 'دایره',
    accent_bar: 'نوار خطی',
  };

  return (
    <div className={embedded ? 'embedded-studio-inner' : 'card'}>
      {embedded ? (
        <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginBottom: 8 }}>
          💡 تیتر و زیرتیتر همیشه بالاتر از همه لایه‌ها قرار می‌گیرند
        </div>
      ) : (
        <div className="card-header-flex">
          <h4 className="card-title">🖼️ استودیوی تصویر، متنواره و لایه‌های گرافیکی</h4>
          <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
            💡 تیتر و زیرتیتر همیشه بالاتر از همه لایه‌ها قرار می‌گیرند
          </span>
        </div>
      )}

      <div className="image-preview-container" style={embedded ? { marginTop: 0 } : undefined}>
        <div className="studio-top-bar">
          <button type="button" className="btn-upload" onClick={() => fileInputRef.current?.click()}>
            📁 انتخاب و بارگیری تصویر دلخواه
          </button>
          {onQuickFetchBackground && (
            <>
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#22d3ee', color: '#67e8f9', fontWeight: 700 }}
                disabled={isFetchingQuickBg}
                title="جستجوی خودکار عکس از وب بر اساس خبر و گزارش تفصیلی و قرار دادن مستقیم روی بوم"
                onClick={() => onQuickFetchBackground('web_photo')}
              >
                {isFetchingQuickBg ? '⏳ در حال یافتن عکس...' : '🌐 جستجوی عکس از وب'}
              </button>
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#f472b6', color: '#f9a8d4', fontWeight: 700 }}
                disabled={isFetchingQuickBg}
                title="ساخت پس‌زمینه گرافیکی هوشمند متناسب با خبر روی بوم"
                onClick={() => onQuickFetchBackground('graphic')}
              >
                🎨 پس‌زمینه گرافیکی خبر
              </button>
            </>
          )}
          <button
            type="button"
            className="btn-studio-secondary"
            title="ایجاد یک بوم ۱۶:۹ آماده برای طراحی اسلاید یا پوستر بدون نیاز به آپلود عکس"
            onClick={() => loadSlideGraphicBackdrop('#0f172a', '#1e293b', '#38bdf8', activeSlideNumber)}
          >
            🖼️ بوم گرافیکی ۱۶:۹
          </button>
          <button
            type="button"
            className="btn-apply-overlay"
            onClick={() => {
              if (!loadedImage) {
                onNotify('لطفاً ابتدا یک تصویر از سیستم خود بارگیری کنید.');
                return;
              }
              if (!overlayText.trim() && !subtitleText.trim()) {
                onNotify('لطفاً متنواره یا زیرتیتر را در کادر بالا وارد کنید.');
                return;
              }
              setIsOverlayEnabled(true);
              pushHistory();
            }}
          >
            ✨ اعمال متنواره روی تصویر
          </button>
          <button type="button" className="btn-download" onClick={handleDownloadPng}>
            📥 دانلود تصویر نهایی
          </button>
          {onSendCanvasToVideoMaker && (
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
              onClick={() => {
                if (!canvasRef.current) return;
                redrawCanvas(true);
                const dataUrl = canvasRef.current.toDataURL('image/png', 0.95);
                redrawCanvas(false);
                onSendCanvasToVideoMaker({
                  id: Date.now(),
                  imageDataUrl: dataUrl,
                  title: overlayText.trim() || 'طرح استودیو تصویر',
                  narration: overlayText.trim(),
                });
              }}
            >
              🎞️ افزودن به ویدیوساز
            </button>
          )}
          {activeSlideNumber !== null && loadedImage && onExportCanvasToSlide && (
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#facc15', color: '#fde047', fontWeight: 'bold' }}
              onClick={() => {
                if (!canvasRef.current) return;
                redrawCanvas(true);
                const dataUrl = canvasRef.current.toDataURL('image/png', 0.95);
                redrawCanvas(false);
                onExportCanvasToSlide(activeSlideNumber, dataUrl);
              }}
            >
              📊 ثبت روی اسلاید {activeSlideNumber} (پاورپوینت)
            </button>
          )}
          <button type="button" className="btn-studio-secondary" onClick={handleUndo} disabled={!canUndo} title="برگشت به مرحله قبل (Ctrl+Z)">
            ↩️ آندو (برگشت)
          </button>
          <button type="button" className="btn-studio-secondary" onClick={handleRedo} disabled={!canRedo} title="انجام مجدد مرحله بعد (Ctrl+Y)">
            ↪️ ردو (انجام مجدد)
          </button>
          <button
            type="button"
            className="btn-reset-prominent is-compact"
            onClick={() => {
              if (!loadedImage && stickers.length === 0 && shapes.length === 0 && extraTexts.length === 0 && !isOverlayEnabled) return;
              onConfirm('آیا مطمئن هستید که می‌خواهید کل استودیوی تصویر، متنواره‌ها و لایه‌ها را پاک کنید؟', performFullStudioReset);
            }}
          >
            🧹 ریست پنل
          </button>
          <button type="button" className="btn-auto-color-static" onClick={toggleAutoMatchColors}>
            {autoMatched ? '🎨 لغو تطبیق خودکار رنگ' : '🎨 تطبیق خودکار رنگ با عکس'}
          </button>
          <button
            type="button"
            className="btn-studio-secondary"
            onClick={onToggleSidebar}
            title="جمع کردن موقت ستون کناری برای بزرگ‌تر شدن فضای بوم طراحی"
          >
            {sidebarHidden ? '↩️ بازگشت ستون کناری' : '⛶ تمام‌عرض کردن بوم'}
          </button>
        </div>

        {(quickBgResult?.note || (quickBgResult?.alternatives && quickBgResult.alternatives.length > 1)) && (
          <div className="studio-quick-bg-strip">
            {quickBgResult.note && (
              <span className="studio-quick-bg-note">
                {quickBgResult.sourceType === 'web_photo' ? '🌐' : '🎨'} {quickBgResult.note}
              </span>
            )}
            {quickBgResult.alternatives && quickBgResult.alternatives.length > 1 && onSelectQuickBgAlternative && (
              <div className="studio-quick-bg-thumbs">
                <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>گزینه‌های یافت‌شده:</span>
                {quickBgResult.alternatives.map((alt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`studio-alt-thumb-btn ${quickBgResult.imageDataUrl === alt.imageDataUrl ? 'active' : ''}`}
                    onClick={() => onSelectQuickBgAlternative(alt)}
                    title={alt.queryUsed ? `انتخاب تصویر ${idx + 1} (${alt.queryUsed})` : `انتخاب تصویر ${idx + 1}`}
                  >
                    <img src={alt.imageDataUrl} alt={`گزینه ${idx + 1}`} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="studio-split-layout">
          <div className="studio-modules-column">
            {/* ماژول ۱: تیتر اصلی */}
            <div className="studio-module-card">
              <div className="studio-module-title">
                <span>📰 تیتر اصلی (بالاترین لایه)</span>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {loadedImage && (
                    <button
                      type="button"
                      className="btn-studio-mini-toggle"
                      onClick={() => {
                        setIsOverlayEnabled((prev) => !prev);
                        pushHistory();
                      }}
                      title="نمایش یا مخفی کردن تیتر و زیرتیتر روی تصویر"
                    >
                      {isOverlayEnabled ? '👁️ روی بوم' : '🙈 مخفی'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-edit"
                    onClick={() => openInlineEditor({ type: 'mainText' }, hitBoxesRef.current.mainText)}
                    title="ویرایش مستقیم تیتر روی بوم تصویر"
                  >
                    ✏️ ویرایش روی بوم
                  </button>
                  <button
                    type="button"
                    className="btn-reset-prominent is-mini"
                    onClick={() => {
                      setMainTextOffset({ x: 0, y: 0 });
                      pushHistory();
                    }}
                  >
                    🎯 بازنشانی جای تیتر
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <textarea
                  id="customOverlayInput"
                  rows={1}
                  className="select-style studio-textarea-input"
                  placeholder="تیتر اصلی را بنویسید (برای خط جدید Enter بزنید)..."
                  value={overlayText}
                  onChange={(e) => {
                    const val = e.target.value;
                    onOverlayTextChange(val);
                    if (loadedImage && val.trim() && !isOverlayEnabled) {
                      setIsOverlayEnabled(true);
                    }
                  }}
                />
                <button type="button" className="btn-copy studio-clear-btn" onClick={() => onOverlayTextChange('')}>
                  ❌ پاک‌سازی
                </button>
              </div>
              {suggestedOverlays.length > 0 && (
                <div className="studio-overlay-picks">
                  <span className="studio-overlay-picks-label">⚡ درج سریع از «نوشته روی تصویر»:</span>
                  <div className="studio-overlay-picks-list">
                    {suggestedOverlays.slice(0, 5).map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`studio-overlay-pick-btn ${overlayText.trim() === item.trim() ? 'active' : ''}`}
                        onClick={() => {
                          onOverlayTextChange(item);
                          if (loadedImage) {
                            setIsOverlayEnabled(true);
                          } else {
                            loadSlideGraphicBackdrop('#0f172a', '#1e293b', '#38bdf8', activeSlideNumber);
                            setIsOverlayEnabled(true);
                          }
                          pushHistory();
                        }}
                        title="اعمال مستقیم این متنواره روی بوم"
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <ImageStudioStylePicker
                label="🎨 استایل کادر تیتر:"
                value={textStyle}
                onChange={(val) => {
                  setTextStyle(val);
                  if (loadedImage && overlayText.trim() && !isOverlayEnabled) {
                    setIsOverlayEnabled(true);
                  }
                }}
                mode="main"
                defaultOpen={true}
              />

              <div className="studio-module-controls">
                <label>
                  🎨 رنگ متن:
                  <select className="select-style" value={textColor} onChange={(e) => setTextColor(e.target.value)}>
                    <option value="#ffffff">سفید</option>
                    <option value="#facc15">زرد</option>
                    <option value="#ef4444">قرمز</option>
                    <option value="#10b981">سبز</option>
                    <option value="#38bdf8">آبی روشن</option>
                    <option value="#fb923c">نارنجی</option>
                    <option value="#000000">مشکی</option>
                    {![ '#ffffff', '#facc15', '#ef4444', '#10b981', '#38bdf8', '#fb923c', '#000000' ].includes(textColor) && (
                      <option value={textColor}>رنگ انتخابی ({textColor.toUpperCase()})</option>
                    )}
                  </select>
                  <input
                    type="color"
                    value={textColor}
                    onChange={(e) => setTextColor(e.target.value)}
                    style={{ width: 28, height: 24, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                  />
                  <button
                    type="button"
                    className="btn-copy"
                    title="قطره‌چکان: انتخاب رنگ تیتر اصلی با کلیک روی هر نقطه از تصویر بوم"
                    style={{ padding: '2px 7px', fontSize: '0.78rem', background: eyedropperTarget === 'main' ? '#f59e0b' : '#0284c7', color: '#fff' }}
                    onClick={() => {
                      if (!loadedImage) {
                        onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                        return;
                      }
                      setEyedropperTarget((prev) => (prev === 'main' ? null : 'main'));
                    }}
                  >
                    {eyedropperTarget === 'main' ? '🎯 کلیک روی عکس' : '🖌️'}
                  </button>
                </label>
                <label>
                  🔤 فونت:
                  <select className="select-style" value={textFont} onChange={(e) => setTextFont(e.target.value)}>
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  📍 موقعیت:
                  <select
                    className="select-style"
                    value={textPos}
                    onChange={(e) => {
                      setTextPos(e.target.value);
                      setMainTextOffset({ x: 0, y: 0 });
                      setSubtitleOffset({ x: 0, y: 0 });
                    }}
                  >
                    <option value="bottom">پایین صفحه</option>
                    <option value="center">مرکز تصویر</option>
                    <option value="top">بالای صفحه</option>
                  </select>
                </label>
                <label>
                  ☰ ردیف:
                  <select className="select-style" value={maxLines} onChange={(e) => setMaxLines(parseInt(e.target.value, 10))}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} خط
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  📐 اندازه تیتر:
                  <input type="range" min={20} max={80} value={fontSize} style={{ width: 80 }} onChange={(e) => setFontSize(parseInt(e.target.value, 10))} />
                </label>
              </div>
            </div>

            {/* ماژول ۲: زیرتیتر */}
            <div className="studio-module-card">
              <div className="studio-module-title">
                <span>📝 زیرتیتر (بالاتر از همه لایه‌ها)</span>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-edit"
                    onClick={() => openInlineEditor({ type: 'subtitle' }, hitBoxesRef.current.subtitle)}
                    title="ویرایش مستقیم زیرتیتر روی بوم تصویر"
                  >
                    ✏️ ویرایش روی بوم
                  </button>
                  <button
                    type="button"
                    className="btn-reset-prominent is-mini"
                    onClick={() => {
                      setSubtitleOffset({ x: 0, y: 0 });
                      pushHistory();
                    }}
                  >
                    🎯 بازنشانی جای زیرتیتر
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <textarea
                  rows={1}
                  className="select-style studio-textarea-input"
                  placeholder="زیرتیتر یا توضیح تکمیلی (برای خط جدید Enter بزنید)..."
                  value={subtitleText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSubtitleText(val);
                    if (loadedImage && val.trim() && !isOverlayEnabled) {
                      setIsOverlayEnabled(true);
                    }
                  }}
                />
                <button type="button" className="btn-copy studio-clear-btn" onClick={() => setSubtitleText('')}>
                  ❌ حذف
                </button>
              </div>

              <ImageStudioStylePicker
                label="🖼️ کادر زیرتیتر:"
                value={subtitleStyle}
                onChange={(val) => {
                  setSubtitleStyle(val);
                  if (loadedImage && subtitleText.trim() && !isOverlayEnabled) {
                    setIsOverlayEnabled(true);
                  }
                }}
                mode="sub"
                defaultOpen={false}
              />

              <div className="studio-module-controls">
                <label>
                  🎨 رنگ زیرتیتر:
                  <select className="select-style" value={subtitleColor} onChange={(e) => setSubtitleColor(e.target.value)}>
                    <option value="#ffffff">سفید</option>
                    <option value="#facc15">زرد طلایی</option>
                    <option value="#e2e8f0">خاکستری روشن</option>
                    <option value="#38bdf8">آبی روشن</option>
                    <option value="#f87171">قرمز روشن</option>
                    <option value="#34d399">سبز زمردی</option>
                    <option value="#fb923c">نارنجی</option>
                    <option value="#0f172a">مشکی</option>
                    {!['#ffffff', '#facc15', '#e2e8f0', '#38bdf8', '#f87171', '#34d399', '#fb923c', '#0f172a'].includes(subtitleColor) && (
                      <option value={subtitleColor}>رنگ انتخابی ({subtitleColor.toUpperCase()})</option>
                    )}
                  </select>
                  <input
                    type="color"
                    value={subtitleColor}
                    onChange={(e) => setSubtitleColor(e.target.value)}
                    style={{ width: 28, height: 24, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                  />
                  <button
                    type="button"
                    className="btn-copy"
                    title="قطره‌چکان: انتخاب رنگ زیرتیتر با کلیک روی هر نقطه از تصویر بوم"
                    style={{ padding: '2px 7px', fontSize: '0.78rem', background: eyedropperTarget === 'subtitle' ? '#f59e0b' : '#0284c7', color: '#fff' }}
                    onClick={() => {
                      if (!loadedImage) {
                        onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                        return;
                      }
                      setEyedropperTarget((prev) => (prev === 'subtitle' ? null : 'subtitle'));
                    }}
                  >
                    {eyedropperTarget === 'subtitle' ? '🎯 کلیک روی عکس' : '🖌️'}
                  </button>
                </label>
                <label>
                  🔤 فونت زیرتیتر:
                  <select className="select-style" value={subtitleFont} onChange={(e) => setSubtitleFont(e.target.value)}>
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  📏 اندازه زیرتیتر:
                  <input type="range" min={16} max={55} value={subtitleSize} style={{ width: 80 }} onChange={(e) => setSubtitleSize(parseInt(e.target.value, 10))} />
                </label>
              </div>
            </div>

            {/* ماژول متن‌های اضافه جدید */}
            <div className="studio-module-card">
              <div className="studio-module-title">
                <span>✍️ متن‌های اضافه روی بوم</span>
                <button
                  type="button"
                  className="btn-studio-secondary"
                  style={{ background: '#2563eb', padding: '4px 10px', fontSize: '0.74rem' }}
                  onClick={() => {
                    if (!loadedImage) {
                      onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                      return;
                    }
                    const txt = newExtraText.trim();
                    if (!txt) {
                      onNotify('لطفاً متن جدید را بنویسید.');
                      return;
                    }
                    const item: ExtraTextItem = {
                      id: `etext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      text: txt,
                      color: newExtraColor,
                      size: newExtraSize,
                      font: newExtraFont,
                      boxStyle: newExtraBoxStyle,
                      xPct: 0.5,
                      yPct: Math.min(0.85, 0.25 + extraTexts.length * 0.1),
                    };
                    setExtraTexts((prev) => [...prev, item]);
                    setSelectedExtraTextId(item.id);
                    setNewExtraText('');
                    pushHistory();
                  }}
                >
                  ➕ افزودن متن جدید
                </button>
              </div>
              <div className="studio-module-controls">
                <textarea
                  rows={1}
                  className="select-style studio-textarea-input"
                  style={{ flex: 1, minWidth: 180 }}
                  placeholder="متن اضافه جدید را بنویسید (Enter برای خط جدید)..."
                  value={newExtraText}
                  onChange={(e) => setNewExtraText(e.target.value)}
                />
                <label>
                  رنگ:
                  <input type="color" value={newExtraColor} onChange={(e) => setNewExtraColor(e.target.value)} style={{ width: 28, height: 24, border: 'none', padding: 0, cursor: 'pointer' }} />
                </label>
                <label>
                  اندازه:
                  <input type="range" min={16} max={72} value={newExtraSize} style={{ width: 65 }} onChange={(e) => setNewExtraSize(parseInt(e.target.value, 10))} />
                </label>
                <label>
                  فونت:
                  <select className="select-style" style={{ fontSize: '0.74rem' }} value={newExtraFont} onChange={(e) => setNewExtraFont(e.target.value)}>
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <ImageStudioStylePicker
                label="🖼️ کادر متن جدید:"
                value={newExtraBoxStyle}
                onChange={setNewExtraBoxStyle}
                mode="extra"
                defaultOpen={false}
              />

              {selectedExtraText && (
                <div className="studio-selected-text-box">
                  <div className="studio-selected-text-header">
                    <span style={{ fontSize: '0.74rem', color: '#38bdf8', fontWeight: 'bold' }}>✏️ ویرایش متن انتخاب‌شده:</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn-edit"
                        onClick={() => {
                          const tb = hitBoxesRef.current.extraTexts.find((b) => b.id === selectedExtraText.id) || null;
                          openInlineEditor({ type: 'extraText', id: selectedExtraText.id }, tb);
                        }}
                      >
                        ✏️ روی بوم
                      </button>
                      <button
                        type="button"
                        className="btn-reset-prominent is-mini"
                        onClick={() => {
                          setExtraTexts((prev) => prev.filter((x) => x.id !== selectedExtraText.id));
                          setSelectedExtraTextId(null);
                          if (inlineEditTarget?.type === 'extraText' && inlineEditTarget.id === selectedExtraText.id) {
                            setInlineEditTarget(null);
                          }
                          pushHistory();
                        }}
                      >
                        🗑️ حذف
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={1}
                    className="select-style studio-textarea-input"
                    value={selectedExtraText.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, text: val } : t)));
                    }}
                  />
                  <div className="studio-module-controls">
                    <label>
                      رنگ:{' '}
                      <input
                        type="color"
                        value={selectedExtraText.color}
                        onChange={(e) => {
                          const val = e.target.value;
                          setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, color: val } : t)));
                        }}
                        style={{ width: 26, height: 22, border: 'none', padding: 0 }}
                      />
                    </label>
                    <label>
                      اندازه{' '}
                      <input
                        type="range"
                        min={16}
                        max={72}
                        value={selectedExtraText.size}
                        style={{ width: 65 }}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, size: val } : t)));
                        }}
                      />
                    </label>
                    <label>
                      فونت{' '}
                      <select
                        className="select-style"
                        style={{ fontSize: '0.74rem' }}
                        value={selectedExtraText.font}
                        onChange={(e) => {
                          const val = e.target.value;
                          setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, font: val } : t)));
                        }}
                      >
                        {FONT_OPTIONS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <ImageStudioStylePicker
                    label="🖼️ کادر این متن:"
                    value={selectedExtraText.boxStyle || 'none'}
                    onChange={(val) => {
                      setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, boxStyle: val } : t)));
                    }}
                    mode="extra"
                    defaultOpen={false}
                  />
                </div>
              )}

              <div className="overlay-stickers-list">
                {extraTexts.map((t, idx) => (
                  <div
                    key={t.id}
                    className={`sticker-chip ${t.id === selectedExtraTextId ? 'selected' : ''}`}
                    onClick={() => setSelectedExtraTextId(t.id)}
                  >
                    <span>
                      ✍️ {idx + 1}. {t.text.length > 16 ? t.text.slice(0, 16) + '...' : t.text}
                    </span>
                    <button
                      type="button"
                      style={{ background: '#0284c7' }}
                      title="ویرایش مستقیم این متن روی بوم"
                      onClick={(e) => {
                        e.stopPropagation();
                        const tb = hitBoxesRef.current.extraTexts.find((b) => b.id === t.id) || null;
                        openInlineEditor({ type: 'extraText', id: t.id }, tb);
                      }}
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      title="حذف این متن اضافه از بوم"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExtraTexts((prev) => prev.filter((x) => x.id !== t.id));
                        if (selectedExtraTextId === t.id) setSelectedExtraTextId(null);
                        if (inlineEditTarget?.type === 'extraText' && inlineEditTarget.id === t.id) {
                          setInlineEditTarget(null);
                        }
                        pushHistory();
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* ستون سمت چپ: بوم تصویر */}
          <div className="studio-canvas-column">
            <div style={{ fontSize: '0.8rem', color: '#94a3b8', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span>{imageStatusText}</span>
              {loadedImage && (
                <span style={{ fontSize: '0.72rem', color: '#38bdf8' }}>
                  💡 برای جابه‌جایی متن یا شکل روی بوم بکشید؛ برای ویرایش مستقیم هر متن، رویش دبل‌کلیک کنید
                </span>
              )}
            </div>
            <div ref={stageRef} className={`canvas-display-stage ${loadedImage ? 'has-image' : ''}`}>
              <div className="canvas-stage-inner">
                <canvas
                  id="imageCanvas"
                  ref={canvasRef}
                  className="draggable-canvas"
                  style={{ cursor: eyedropperTarget ? 'crosshair' : 'grab' }}
                  onMouseDown={(e) => handleCanvasPointerDown(e.clientX, e.clientY, () => e.preventDefault())}
                  onDoubleClick={(e) => handleCanvasDoubleClick(e.clientX, e.clientY)}
                  onTouchStart={(e) => {
                    if (e.touches[0]) handleCanvasPointerDown(e.touches[0].clientX, e.touches[0].clientY, () => e.preventDefault());
                  }}
                />

              {inlineEditTarget && loadedImage && (() => {
                const isMain = inlineEditTarget.type === 'mainText';
                const isSub = inlineEditTarget.type === 'subtitle';
                const extraItem = inlineEditTarget.type === 'extraText'
                  ? extraTexts.find((x) => x.id === inlineEditTarget.id) || null
                  : null;
                if (!isMain && !isSub && !extraItem) return null;

                const currentText = isMain ? overlayText : isSub ? subtitleText : extraItem!.text;
                const currentColor = isMain ? textColor : isSub ? subtitleColor : extraItem!.color;
                const currentSize = isMain ? fontSize : isSub ? subtitleSize : extraItem!.size;
                const currentFont = isMain ? textFont : isSub ? subtitleFont : extraItem!.font;
                const titleBadge = isMain ? '✏️ ویرایش تیتر اصلی' : isSub ? '✏️ ویرایش زیرتیتر' : '✏️ ویرایش متن اضافه';

                const updateTextVal = (val: string) => {
                  if (isMain) onOverlayTextChange(val);
                  else if (isSub) setSubtitleText(val);
                  else if (extraItem) {
                    setExtraTexts((prev) => prev.map((t) => (t.id === extraItem.id ? { ...t, text: val } : t)));
                  }
                };
                const updateColorVal = (val: string) => {
                  if (isMain) setTextColor(val);
                  else if (isSub) setSubtitleColor(val);
                  else if (extraItem) {
                    setExtraTexts((prev) => prev.map((t) => (t.id === extraItem.id ? { ...t, color: val } : t)));
                  }
                };
                const updateSizeVal = (val: number) => {
                  if (isMain) setFontSize(val);
                  else if (isSub) setSubtitleSize(val);
                  else if (extraItem) {
                    setExtraTexts((prev) => prev.map((t) => (t.id === extraItem.id ? { ...t, size: val } : t)));
                  }
                };
                const updateFontVal = (val: string) => {
                  if (isMain) setTextFont(val);
                  else if (isSub) setSubtitleFont(val);
                  else if (extraItem) {
                    setExtraTexts((prev) => prev.map((t) => (t.id === extraItem.id ? { ...t, font: val } : t)));
                  }
                };

                return (
                  <div
                    className="studio-inline-canvas-editor"
                    style={{ left: `${inlineEditorPos.leftPct}%`, top: `${inlineEditorPos.topPct}%` }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="studio-inline-editor-header">
                      <span>{titleBadge}</span>
                      <button
                        type="button"
                        className="studio-inline-editor-done"
                        onClick={() => {
                          setInlineEditTarget(null);
                          pushHistory();
                        }}
                      >
                        ✓ تایید و بستن
                      </button>
                    </div>
                    <textarea
                      ref={inlineTextareaRef}
                      rows={2}
                      className="select-style studio-textarea-input"
                      value={currentText}
                      onChange={(e) => updateTextVal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
                          e.preventDefault();
                          setInlineEditTarget(null);
                          pushHistory();
                        }
                      }}
                      placeholder="متن خود را تایپ کنید (Enter برای خط جدید)..."
                    />
                    <div className="studio-inline-editor-controls">
                      <label>
                        رنگ
                        <input
                          type="color"
                          value={currentColor}
                          onChange={(e) => updateColorVal(e.target.value)}
                          style={{ width: 24, height: 22, border: 'none', padding: 0, cursor: 'pointer' }}
                        />
                      </label>
                      <label>
                        اندازه
                        <input
                          type="range"
                          min={isSub ? 16 : 18}
                          max={isMain ? 80 : 72}
                          value={currentSize}
                          style={{ width: 70 }}
                          onChange={(e) => updateSizeVal(parseInt(e.target.value, 10))}
                        />
                      </label>
                      <select
                        className="select-style"
                        style={{ fontSize: '0.73rem', padding: '2px 5px' }}
                        value={currentFont}
                        onChange={(e) => updateFontVal(e.target.value)}
                      >
                        {FONT_OPTIONS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                      {extraItem && (
                        <button
                          type="button"
                          className="btn-reset-prominent is-mini"
                          onClick={() => {
                            setExtraTexts((prev) => prev.filter((x) => x.id !== extraItem.id));
                            setSelectedExtraTextId(null);
                            setInlineEditTarget(null);
                            pushHistory();
                          }}
                        >
                          🗑️ حذف
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
              </div>
            </div>
            <input ref={fileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleMainImageUpload} />

            <div className="studio-below-canvas">
              {/* ماژول ۴: اشکال هندسی */}
              <div className="studio-module-card">
                <div className="studio-module-title">
                  <span>🔷 اشکال هندسی (بالای تصویر و زیر نوشته‌ها)</span>
                </div>
                <div className="studio-module-controls">
                  <label>
                    نوع شکل:
                    <select className="select-style" value={shapeType} onChange={(e) => setShapeType(e.target.value)}>
                      <option value="double_slant">کادر خبری دولبه مورب</option>
                      <option value="slant_right">کادر خبری یک‌لبه مورب (راست)</option>
                      <option value="slant_left">کادر خبری یک‌لبه مورب (چپ)</option>
                      <option value="rect">مستطیل تخت</option>
                      <option value="rounded">کادر مستطیل گرد</option>
                      <option value="capsule">کپسول (Pill)</option>
                      <option value="circle">دایره / بیضی</option>
                      <option value="accent_bar">نوار خطی تاکیدی</option>
                    </select>
                  </label>
                  <label>
                    رنگ:
                    <input type="color" value={shapeColor} onChange={(e) => setShapeColor(e.target.value)} style={{ width: 30, height: 24, border: 'none', padding: 0, cursor: 'pointer' }} />
                  </label>
                  <label>
                    شفافیت:
                    <input type="range" min={15} max={100} value={shapeOpacity} style={{ width: 60 }} onChange={(e) => setShapeOpacity(parseInt(e.target.value, 10))} />
                  </label>
                  <button
                    type="button"
                    className="btn-studio-secondary"
                    style={{ background: '#1d4ed8' }}
                    onClick={() => {
                      if (!loadedImage) {
                        onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                        return;
                      }
                      const isBar = shapeType === 'accent_bar';
                      const isCircle = shapeType === 'circle';
                      const newShape: ShapeItem = {
                        id: `shape_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        type: shapeType,
                        color: shapeColor,
                        opacity: shapeOpacity / 100,
                        aboveStickers: false,
                        xPct: 0.5,
                        yPct: 0.78,
                        wPct: isCircle ? 0.22 : 0.52,
                        hPct: isBar ? 0.025 : isCircle ? 0.22 : 0.14,
                      };
                      setShapes((prev) => [...prev, newShape]);
                      setSelectedShapeId(newShape.id);
                      pushHistory();
                    }}
                  >
                    ➕ افزودن شکل
                  </button>
                </div>

                {selectedShape && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: '#1e293b', padding: '6px 8px', borderRadius: 5, border: '1px solid #334155' }}>
                    <span style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 'bold' }}>📐 تنظیم شکل:</span>
                    <label>
                      عرض{' '}
                      <input
                        type="range"
                        min={5}
                        max={100}
                        value={Math.round(selectedShape.wPct * 100)}
                        style={{ width: 58 }}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10) / 100;
                          setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, wPct: v } : s)));
                        }}
                      />
                    </label>
                    <label>
                      ارتفاع{' '}
                      <input
                        type="range"
                        min={3}
                        max={100}
                        value={Math.round(selectedShape.hPct * 100)}
                        style={{ width: 55 }}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10) / 100;
                          setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, hPct: v } : s)));
                        }}
                      />
                    </label>
                    <label>
                      شفافیت{' '}
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={Math.round(selectedShape.opacity * 100)}
                        style={{ width: 50 }}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10) / 100;
                          setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, opacity: v } : s)));
                        }}
                      />
                    </label>
                    <input
                      type="color"
                      value={selectedShape.color}
                      onChange={(e) => {
                        const v = e.target.value;
                        setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, color: v } : s)));
                      }}
                      style={{ width: 26, height: 22, border: 'none', padding: 0 }}
                    />
                    <button
                      type="button"
                      className="btn-copy"
                      style={{ background: '#0f766e', color: '#fff' }}
                      onClick={() => {
                        setShapes((prev) =>
                          prev.map((s) => (s.id === selectedShape.id ? { ...s, aboveStickers: !s.aboveStickers } : s))
                        );
                        pushHistory();
                      }}
                    >
                      {selectedShape.aboveStickers ? '🔽 زیر عکس افزوده' : '🔼 روی عکس افزوده'}
                    </button>
                  </div>
                )}

                <div className="overlay-stickers-list">
                  {shapes.map((sh, idx) => (
                    <div
                      key={sh.id}
                      className={`sticker-chip ${sh.id === selectedShapeId ? 'selected' : ''}`}
                      onClick={() => setSelectedShapeId(sh.id)}
                    >
                      <span>
                        🔷 {idx + 1}. {shapeNamesMap[sh.type] || 'شکل'}
                      </span>
                      <button
                        type="button"
                        title="حذف این شکل از بوم"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShapes((prev) => prev.filter((x) => x.id !== sh.id));
                          if (selectedShapeId === sh.id) setSelectedShapeId(null);
                          pushHistory();
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* ماژول ۵: لایه‌های عکس و لوگو */}
              <div className="studio-module-card">
                <div className="studio-module-title">
                  <span>🖼️ لایه‌های عکس و لوگو (با کادر رنگی)</span>
                </div>
                <div className="studio-module-controls">
                  <input ref={stickerInputRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={handleStickersUpload} />
                  <button type="button" className="btn-studio-secondary" onClick={() => stickerInputRef.current?.click()}>
                    ➕ افزودن عکس / لوگو
                  </button>
                  {selectedSticker && (
                    <label>
                      🔎 مقیاس:
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={Math.round(selectedSticker.scalePct * 100)}
                        style={{ width: 70 }}
                        onChange={(e) => {
                          const v = Math.max(0.05, Math.min(1.5, parseInt(e.target.value, 10) / 100));
                          setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, scalePct: v } : s)));
                        }}
                      />
                    </label>
                  )}
                </div>

                {selectedSticker && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: '#1e293b', padding: '6px 8px', borderRadius: 5, border: '1px solid #334155' }}>
                      <span style={{ fontSize: '0.72rem', color: '#facc15', fontWeight: 'bold' }}>🖼️ کادر عکس:</span>
                      <label>
                        ضخامت:
                        <input
                          type="range"
                          min={0}
                          max={24}
                          value={selectedSticker.borderWidth}
                          style={{ width: 65 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10) || 0;
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, borderWidth: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        رنگ کادر:
                        <input
                          type="color"
                          value={selectedSticker.borderColor}
                          onChange={(e) => {
                            const v = e.target.value;
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, borderColor: v } : s)));
                          }}
                          style={{ width: 28, height: 22, border: 'none', padding: 0, cursor: 'pointer' }}
                        />
                      </label>
                      <select
                        className="select-mini"
                        value=""
                        onChange={(e) => {
                          const hex = e.target.value;
                          if (!hex) return;
                          setStickers((prev) =>
                            prev.map((s) =>
                              s.id === selectedSticker.id
                                ? { ...s, borderColor: hex, borderWidth: s.borderWidth > 0 ? s.borderWidth : 6 }
                                : s
                            )
                          );
                          pushHistory();
                        }}
                      >
                        <option value="">رنگ آماده...</option>
                        <option value="#ffffff">سفید</option>
                        <option value="#facc15">طلایی</option>
                        <option value="#dc2626">قرمز خبری</option>
                        <option value="#10b981">سبز زمردی</option>
                        <option value="#38bdf8">آبی فیروزه‌ای</option>
                        <option value="#0f172a">مشکی</option>
                      </select>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: '#1e293b', padding: '6px 8px', borderRadius: 5, border: '1px solid #334155' }}>
                      <span style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 'bold' }}>✂️ برش:</span>
                      <label>
                        بالا{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropTop}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropTop: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        پایین{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropBottom}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropBottom: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        چپ{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropLeft}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropLeft: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        راست{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropRight}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropRight: v } : s)));
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn-reset-prominent is-mini"
                        onClick={() => {
                          setStickers((prev) =>
                            prev.map((s) =>
                              s.id === selectedSticker.id
                                ? { ...s, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 }
                                : s
                            )
                          );
                          pushHistory();
                        }}
                      >
                        بازنشانی
                      </button>
                    </div>
                  </>
                )}

                <div className="overlay-stickers-list">
                  {stickers.map((stk, idx) => (
                    <div
                      key={stk.id}
                      className={`sticker-chip ${stk.id === selectedStickerId ? 'selected' : ''}`}
                      onClick={() => setSelectedStickerId(stk.id)}
                    >
                      <span>
                        🖼️ لایه {idx + 1}: {stk.name.length > 14 ? stk.name.slice(0, 14) + '...' : stk.name}
                      </span>
                      <button
                        type="button"
                        title="حذف این لایه عکس یا لوگو از بوم"
                        onClick={(e) => {
                          e.stopPropagation();
                          setStickers((prev) => prev.filter((x) => x.id !== stk.id));
                          if (selectedStickerId === stk.id) setSelectedStickerId(null);
                          pushHistory();
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* ماژول ۳: شیب نوری */}
              <div className="studio-module-card">
                <div className="studio-module-title">
                  <span>🌅 شیب نوری (Gradient)</span>
                </div>
                <div className="studio-module-controls">
                  <label>
                    حالت:
                    <select className="select-style" value={gradientMode} onChange={(e) => setGradientMode(e.target.value)}>
                      <option value="none">بدون شیب</option>
                      <option value="bottom_up">پایین به بالا</option>
                      <option value="top_down">بالا به پایین</option>
                      <option value="left_right">چپ به راست</option>
                      <option value="right_left">راست به چپ</option>
                      <option value="radial_vignette">حاشیه تیره (Vignette)</option>
                      <option value="center_glow">درخشش مرکزی</option>
                      <option value="diagonal">مورب سینمایی</option>
                    </select>
                  </label>
                  <label>
                    رنگ:
                    <select className="select-style" value={gradientColor} onChange={(e) => setGradientColor(e.target.value)}>
                      <option value="#000000">مشکی سینمایی</option>
                      <option value="#991b1b">قرمز تیره خبری</option>
                      <option value="#0f172a">سرمه‌ای عمیق</option>
                      <option value="#1e3a8a">آبی سلطنتی</option>
                      <option value="#064e3b">سبز زمردی تیره</option>
                      <option value="#78350f">طلایی / کهربایی تیره</option>
                      <option value="#4c1d95">بنفش تیره</option>
                      <option value="#ffffff">سفید مهتابی</option>
                      {customGradColors.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    شدت:
                    <input type="range" min={10} max={100} value={gradientOpacity} style={{ width: 70 }} onChange={(e) => setGradientOpacity(parseInt(e.target.value, 10))} />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
