export type AiProvider = 'gemini';

export type ChatEngineProvider = 'gemini' | 'openai' | 'anthropic' | 'xai' | 'deepseek';

export type ThemeName = 'theme-dark' | 'theme-light' | 'theme-navy' | 'theme-gray';

export type SectionKey =
  | 'posts'
  | 'quotes'
  | 'comments'
  | 'overlays'
  | 'hashtags'
  | 'emojis'
  | 'ai_suggestions'
  | 'schedule'
  | 'image_prompt';

export interface PersonaConfig {
  name: string;
  audience: string;
  tone: string;
  vocabularyStyle: string;
  emotionalLevel: string;
  engagementStrategy: string;
  hookStyle: string;
  forbiddenPatterns: string;
}

export interface ProjectMemory {
  preferredWords: string;
  forbiddenWords: string;
  preferredHashtags: string;
  keyPeople: string;
  permanentInstructions: string;
}

export interface ImagePromptData {
  image_prompt_report: string;
  image_master_prompt: string;
  variants: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
}

export interface DashboardData {
  posts: string[];
  quotes: string[];
  comments: string[];
  overlays: string[];
  hashtags: string;
  emojis: string;
  ai_suggestions: string;
  schedule: string;
  image_prompt?: ImagePromptData;
  top_overlay_text?: string;
}

export interface HistoryEntry {
  id: number;
  time: string;
  snippet: string;
  account: number;
  data: DashboardData;
}

export interface TokenUsagePayload {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens: number;
  isExact?: boolean;
  provider?: AiProvider;
  modelUsed?: string;
}

export interface GeminiQuotaLimits {
  tpmLimit: number;
  hourTokensLimit: number;
  tpdLimit: number;
  rpmLimit: number;
  hourRequestsLimit: number;
  rpdLimit: number;
}

export interface UserStats {
  totalPromptsWeek: number;
  todayPrompts: number;
  todayApiRequests: number;
  todayEstimatedTokens: number;
  todayPromptTokens?: number;
  todayCompletionTokens?: number;
  hourTokens: number;
  hourRequests: number;
  minTokens?: number;
  minRequests?: number;
  lastMinuteKey?: string;
  lastRequestTokens?: {
    prompt: number;
    completion: number;
    total: number;
    isExact: boolean;
    model: string;
    provider: AiProvider;
    time: string;
  } | null;
  geminiLimits?: GeminiQuotaLimits;
  lastDate: string;
  lastHour: number;
  weeklyData: number[];
}

export interface KaraokeCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface KaraokeTimelineSegment {
  id: string;
  start: number;
  end: number;
  kept: boolean;
}

export const PROVIDER_MODELS: Record<AiProvider, Array<{ value: string; label: string }>> = {
  gemini: [
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (قدرتمند و دقیق • پیشنهادی)' },
    { value: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen Deep (تحلیل عمیق)' },
    { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (سریع و پایدار)' },
    { value: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite Latest (مدل سبک نسخه قبلی)' },
    { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (فوق‌سریع و سبک)' },
  ],
};

export const STORAGE_KEYS = {
  ACTIVE_MODEL_BY_PROVIDER: 'active_ai_model_by_provider_v4',
  STATS: 'user_app_stats_v2',
  THEME: 'app_theme',
  PERSONAS: 'x_personas_v2',
  HANDLES: 'x_account_handles',
  HISTORY: 'workflow_history',
  MEMORY: 'x_project_memory',
  SIDEBAR_HIDDEN: 'x_sidebar_hidden',
};

export const DEFAULT_HANDLES: Record<number, string> = {
  1: '@JournalistAccount',
  2: '@ViralAccount',
  3: '@HumanStoryAccount',
  4: '@LiteraryAccount',
  5: '@StreetVoiceAccount',
  6: '@HumanRightsAccount',
};

export const ACCOUNT_TAB_LABELS: Record<number, string> = {
  1: '🔹 ۱. ژورنالیستی رسمی',
  2: '🔥 ۲. وایرال / جنجالی',
  3: '🌱 ۳. روایت انسانی / میدانی',
  4: '📜 ۴. ادبی / فاخر',
  5: '🗣️ ۵. عامیانه / محاوره‌ای',
  6: '✊ ۶. حقوق بشری / دادخواهی',
};

export const DEFAULT_PERSONAS: Record<number, PersonaConfig> = {
  1: {
    name: 'ژورنالیستی رسمی',
    audience: 'نخبگان سیاسی، خبرنگاران، تحلیلگران و مخاطبان جدی اخبار',
    tone: 'جدی، موثق، تحلیلی و متکی بر آمار و اخبار رسمی',
    vocabularyStyle: 'رسمی، استاندارد مطبوعاتی، دقیق و بدون اغراق',
    emotionalLevel: 'کم (کنترل‌شده و حرفه‌ای)',
    engagementStrategy: 'ارائه فکت، تحلیل پیامدها و پرسش‌های کلیدی تحلیلی',
    hookStyle: 'تیتر خبری قاطع، آمار تکان‌دهنده یا نقل‌قول کلیدی',
    forbiddenPatterns: 'شعارزدگی، ایموجی زیاد، لحن محاوره یا قضاوت‌های احساسی',
  },
  2: {
    name: 'وایرال / جنجالی',
    audience: 'کاربران فعال و پرشتاب شبکه‌های اجتماعی، نسل جوان و افکار عمومی',
    tone: 'جذاب، قاطع، تحریک‌کننده افکار و چالش‌برانگیز',
    vocabularyStyle: 'کوتاه، کوبنده، امروزی و پرانرژی',
    emotionalLevel: 'بالا (هیجانی و برانگیزاننده)',
    engagementStrategy: 'ایجاد دوقطبی فکری، پرسش‌های چالشی و دعوت به ریتوییت',
    hookStyle: 'قلاب شوکه‌کننده در خط اول، افشاگری یا تضاد آشکار',
    forbiddenPatterns: 'جملات طولانی و خسته‌کننده، مقدمه‌چینی، لحن خنثی',
  },
  3: {
    name: 'روایت انسانی / میدانی',
    audience: 'عموم مردم، فعالان مدنی و مخاطبان همدل با سرگذشت انسان‌ها',
    tone: 'داستانی، عاطفی، صمیمی و تمرکز بر بعد انسانی رویدادها',
    vocabularyStyle: 'توصیفی، ملموس، صمیمی و تصویرساز',
    emotionalLevel: 'بالا (همدلانه و عمیق)',
    engagementStrategy: 'همذات‌پنداری مخاطب با سوژه و برجسته‌سازی درد یا امید انسانی',
    hookStyle: 'شروع با یک صحنه عینی، نام یک انسان یا جزئیات ملموس میدانی',
    forbiddenPatterns: 'آمار خشک و بی‌روح، لحن اداری یا بی‌تفاوت',
  },
  4: {
    name: 'ادبی / فاخر',
    audience: 'فرهیختگان، نویسندگان، علاقه‌مندان به ادبیات و تاریخ',
    tone: 'استوار، فاخر، سنگین و عمیق با نگاه تاریخی و فلسفی',
    vocabularyStyle: 'واژگان نغز، استعاره‌های بلیغ و نثر ادبی و آهنگین',
    emotionalLevel: 'متوسط رو به بالا (حماسی و عمیق)',
    engagementStrategy: 'الهام‌بخشی، ماندگاری در ذهن و بازنشر به عنوان جمله قصار',
    hookStyle: 'جمله قصار، استعاره تاریخی یا تصویرسازی شاعرانه',
    forbiddenPatterns: 'عامیانه‌نویسی، واژگان سخیف یا روزمره، اختصارات بازاری',
  },
  5: {
    name: 'عامیانه / محاوره‌ای',
    audience: 'توده مردم، کاربران عادی توییتر و نسل جدید',
    tone: 'زبان روزمره مردم، ساده، صمیمی، بی‌پرده و روان',
    vocabularyStyle: 'محاوره‌ای معیار، اصطلاحات روزمره مردم کوچه و بازار',
    emotionalLevel: 'متوسط (صمیمی و خودمانی)',
    engagementStrategy: 'گفت‌وگوی مستقیم با مخاطب انگار با یک دوست صحبت می‌شود',
    hookStyle: 'سوال خودمانی، کنایه هوشمندانه یا واکنش طبیعی به خبر',
    forbiddenPatterns: 'کلمات کتابی و ثقیل، لحن از بالا به پایین یا سخنرانی رسمی',
  },
  6: {
    name: 'حقوق بشری / دادخواهی',
    audience: 'نهادهای بین‌المللی، فعالان حقوق بشر، خانواده‌های دادخواه و افکار عمومی جهانی',
    tone: 'مستند، مطالبه‌گر، قاطع و مبتنی بر اصول حقوق بشر',
    vocabularyStyle: 'حقوقی-مدنی، دقیق، مستند و دادخواهانه',
    emotionalLevel: 'متوسط (ترکیب استدلال حقوقی و وجدان انسانی)',
    engagementStrategy: 'مطالبه پاسخگویی، مستندسازی نقض حقوق و فراخوان همبستگی',
    hookStyle: 'نام قربانی/زندانی، ماده نقض‌شده حقوق بشر یا هشدار فوری',
    forbiddenPatterns: 'توجیه خشونت، ابهام در مسئولیت نقض حقوق، لحن طنز',
  },
};

export const SECTION_META: Record<
  SectionKey,
  { limit: string | null; isInput: boolean; spec: string }
> = {
  posts: {
    limit: '۲۵۰ کاراکتر',
    isInput: false,
    spec: '3 distinct, high-impact complete X post options (~250 chars max each) with strong opening hooks, natural native style, and varied angles (do not just parrot the input)',
  },
  quotes: {
    limit: '۱۸۰ کاراکتر',
    isInput: false,
    spec: '3 sharp quote-tweet caption options (~180 chars max each) that add a fresh angle, sharp critique, consequence, or thought-provoking insight instead of repeating the input',
  },
  comments: {
    limit: '۱۲۰ کاراکتر',
    isInput: false,
    spec: '3 concise, punchy X reply/comment options (~120 chars max each) adding insightful reaction, pointed question, or value—never generic filler',
  },
  overlays: {
    limit: '۷ کلمه',
    isInput: false,
    spec: '3 bold, scroll-stopping image overlay headline phrases (max 7 words each, varied framing)',
  },
  hashtags: {
    limit: null,
    isInput: false,
    spec: 'Top trending, topic-precise hashtags + MUST preserve ALL existing #hashtags from input + inject Project Memory preferred hashtags',
  },
  emojis: {
    limit: null,
    isInput: false,
    spec: '8-15 diverse, context-matched emojis (no repetitive icons)',
  },
  ai_suggestions: {
    limit: null,
    isInput: false,
    spec: 'ONLY full untruncated texts of the single strongest winning combination (NO explanations or commentary): 📌 پست برنده: ...\n💬 کوت برنده: ...\n💭 کامنت برنده: ...\n🖼️ متنواره برنده: ...',
  },
  schedule: {
    limit: null,
    isInput: false,
    spec: 'STRICTLY PERSIAN. Germany CET/CEST base (NEVER write "به وقت آلمان"). Remaining peak hours today from current time & tomorrow peak hours formatted as:\n• امروز (DAY):\n  - ایران: ...\n  - اروپا: ...\n  - آمریکا شمالی: ...\n• فردا (NEXT_DAY):\n  - ایران: ...\n  - اروپا: ...\n  - آمریکا شمالی: ...',
  },
  image_prompt: {
    limit: null,
    isInput: true,
    spec: 'Visual Director Pro JSON: {"image_prompt_report": "Persian markdown report with ### 🔍 ۱. تحلیل محتوا, ### 🎨 ۲. استراتژی بصری و استایل, ### 🎬 ۳. کارگردانی بصری و ارجاع به تصویر ضمیمه, ### ✍️ ۴. متنواره و تیتر هوشمند", "image_master_prompt": "English prompt with Subject, Emotion, Camera, Lighting, Text on image: [Title from sec 4], Aspect ratio, Ultra realistic, No watermark", "variants": {"A":"Prompt A (Breaking News): ...","B":"Prompt B (Human Story): ...","C":"Prompt C (Editorial Magazine): ...","D":"Prompt D (Viral X): ..."}}',
  },
};

export const STRICT_GROUNDING_SYSTEM_PROMPT = `You are a senior, native-level X (Twitter) content strategist and editorial writer.
CRITICAL FACTUAL GROUNDING & EDITORIAL INTEGRITY RULES:
1. Ground every factual claim, name, date, number, event, or quoted statement strictly in the provided input/context (and attached image/video if any). Never fabricate, invent, or guess unstated facts, numbers, or events.
2. Verbatim Quotes: Whenever placing text inside quotation marks (« » or " ") or directly after a colon (:), use the EXACT, VERBATIM words from the input without paraphrasing or altering them.
3. Sharp, Authentic Editorial Voice: Fully embody the requested persona, editorial stance, and X engagement craft—write vivid, compelling, high-impact copy rather than dry, bland, or robotic summaries.`;

export type DeckThemeName = 'navy_gold' | 'editorial_dark' | 'clean_sky' | 'crimson_news';
export type SlideDeckFormat = 'detailed' | 'presenter';
export type SlideDeckLength = 'short' | 'default' | 'long';
export type SlideLayoutMode = 'varied' | 'uniform';

export interface SlideOutlineItem {
  slideNumber: number;
  title: string;
  summary: string;
  layout: string;
}

export type SlideTextAlign = 'auto' | 'right' | 'center' | 'left';

export interface SlideTextStyle {
  fontFamily?: string;
  titleScale?: number;
  bodyScale?: number;
  titleColor?: string;
  bodyColor?: string;
  textAlign?: SlideTextAlign;
  titleBold?: boolean;
  bodyBold?: boolean;
}

export interface PowerPointSlideItem {
  slideNumber: number;
  title: string;
  layout: string;
  bullets: string[];
  imagePrompt: string;
  imageSearchQuery?: string;
  imageSearchQueryEn?: string;
  visualIdeaFa: string;
  speakerNotes: string;
  imageDataUrl?: string;
  imageSourceTitle?: string;
  imageCandidates?: Array<{ dataUrl: string; sourceTitle: string }>;
  imagePosX?: number;
  imagePosY?: number;
  imageFit?: 'cover' | 'contain';
  imageZoom?: number;
  visualCardDataUrl?: string;
  textStyle?: SlideTextStyle;
}

export interface PowerPointDeckData {
  deckTitle: string;
  deckSubtitle: string;
  themeName: DeckThemeName;
  copilotPrompt: string;
  layoutMode?: SlideLayoutMode;
  uniformLayout?: string;
  defaultTextStyle?: SlideTextStyle;
  slides: PowerPointSlideItem[];
}

export interface SlideGraphicDraft {
  id: number;
  slideNumber: number;
  title: string;
  subtitle: string;
  visualIdeaFa: string;
  imagePrompt: string;
  accentColor: string;
  bgStartColor: string;
  bgEndColor: string;
}

export interface IncomingImagePayload {
  id: number;
  dataUrl: string;
  title?: string;
  overlayHeadline?: string;
  subtitle?: string;
}

export interface SharedAudioTrack {
  id: number;
  label: string;
  dataUrl: string;
  base64: string;
  mimeType: string;
  durationSec?: number;
  isMixed?: boolean;
}

export interface GeneratedImageAlternative {
  imageDataUrl: string;
  imageBase64: string;
  mimeType: string;
  queryUsed?: string;
}

export interface GeneratedImageResult {
  imageDataUrl: string;
  imageBase64: string;
  mimeType: string;
  modelUsed: string;
  sourceType?: 'web_photo' | 'vector_graphic';
  note?: string;
  alternatives?: GeneratedImageAlternative[];
  usage?: TokenUsagePayload;
}

export type MusicMood = 'news' | 'epic' | 'documentary' | 'emotional' | 'calm' | 'suspense' | 'custom';

export interface MusicGenerateResult {
  audioDataUrl: string;
  audioBase64: string;
  mimeType: string;
  modelUsed: string;
  lyrics?: string;
}

export interface AutoDuckMixResult {
  audioDataUrl: string;
  audioBase64: string;
  mimeType: string;
  durationSec: number;
}

export type FactCheckMode = 'background' | 'factcheck' | 'stats';

export interface FactCheckResult {
  report: string;
  sources: Array<{ title: string; uri: string }>;
  searchQueries: string[];
  modelUsed: string;
  usage?: TokenUsagePayload;
}

export type CardKind = 'quote' | 'stats' | 'timeline';

export interface QuoteCardData {
  badge: string;
  quote: string;
  speakerName: string;
  speakerRole: string;
  sourceNote: string;
}

export interface StatsCardData {
  badge: string;
  headline: string;
  items: Array<{ value: string; label: string; note?: string }>;
  footerNote: string;
}

export interface TimelineCardData {
  badge: string;
  headline: string;
  steps: Array<{ dateOrStep: string; title: string; detail: string }>;
  footerNote: string;
}

export interface MultiPlatformPackData {
  xPost: string;
  instagramCaption: string;
  telegramPost: string;
  linkedinPost: string;
  youtubeTitles: string[];
  youtubeDescription: string;
  youtubeTags: string;
}

export type VideoMakerAspect = '9:16' | '16:9' | '1:1' | '4:5';
export type VideoMakerMotion = 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'static';

export interface VideoMakerScene {
  id: string;
  title: string;
  narration: string;
  subtitleText: string;
  imagePrompt: string;
  imageDataUrl: string;
  durationSec: number;
  motion: VideoMakerMotion;
  verbatimBody?: string;
  verbatimBadge?: string;
  verbatimTotal?: number;
}

export interface IncomingVideoScenePayload {
  id: number;
  imageDataUrl: string;
  title?: string;
  narration?: string;
}

export interface IncomingVideoScenesBatch {
  id: number;
  scenes: IncomingVideoScenePayload[];
}

export type SongLanguage = 'fa' | 'en';
export type SongGenre =
  | 'hiphop_rap'
  | 'epic_orchestral'
  | 'emotional_ballad'
  | 'upbeat_pop'
  | 'persian_traditional'
  | 'spoken_cinematic';
export type SongRapStyle = 'modern_trap' | 'boombap_90s' | 'drill_dark' | 'persian_hiphop';
export type SongVocalMode = 'solo_male' | 'solo_female' | 'duet_male_female' | 'duet_female_male';
export type SongMoodAngle = 'protest_bold' | 'emotional_human' | 'epic_hope' | 'satire_sharp' | 'news_chronicle';
export type SongLengthPreset = 'short' | 'standard' | 'full';
export type SongSectionKind = 'intro' | 'verse1' | 'chorus' | 'verse2' | 'bridge' | 'outro';
export type SongDeliveryStyle = 'rap_flow' | 'emotional_spoken' | 'epic_anthem' | 'rhythmic_pop';
export type SongReverbPreset = 'dry' | 'room' | 'concert';

export interface SongLyricSection {
  id: string;
  kind: SongSectionKind;
  label: string;
  speaker: 'Host' | 'Guest';
  lines: string[];
}

export interface SongCompositionData {
  title: string;
  subtitle: string;
  language: SongLanguage;
  genre: SongGenre;
  bpm: number;
  hookLine: string;
  coverIdeaFa: string;
  sections: SongLyricSection[];
}

export interface SongBeatResult {
  audioDataUrl: string;
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  bpm: number;
  genre: SongGenre;
  rapStyle?: SongRapStyle;
  modelUsed: string;
}

export interface SongMasterMixResult {
  audioDataUrl: string;
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  introPadSec: number;
}

