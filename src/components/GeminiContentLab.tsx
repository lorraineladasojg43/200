import React, { useEffect, useRef, useState } from 'react';
import {
  AiProvider,
  PersonaConfig,
  ProjectMemory,
  SharedAudioTrack,
  TokenUsagePayload,
} from '../types/appTypes';
import {
  GeneratePart,
  blobToBase64,
  callAiGenerate,
  callAiPodcastAudio,
  decodeBase64AudioToBuffer,
  encodeMp3FromAudioBuffer,
  encodeWavFromAudioBuffer,
  formatSecToMmSsMs,
  resolveInputContent,
  safeParseAiJsonObject,
} from '../utils/apiClient';
import { MusicBedMixerCard } from './MusicBedMixerCard';
import { useSnapshotHistory } from '../utils/useUndoRedoState';
import { UndoRedoControls } from './UndoRedoControls';

interface PodcastTurn {
  id: string;
  speaker: 'Host' | 'Guest';
  text: string;
}

interface TurnTimeRange {
  id: string;
  startSec: number;
  endSec: number;
}

function formatMmSs(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeTurnTimeRanges(turns: PodcastTurn[], audioBuffer: AudioBuffer): TurnTimeRange[] {
  if (!turns.length || !audioBuffer || audioBuffer.duration <= 0) return [];
  const totalDur = audioBuffer.duration;
  if (turns.length === 1) {
    return [{ id: turns[0].id, startSec: 0, endSec: totalDur }];
  }

  // محاسبه وزن تقریبی مدت زمان هر خط بر اساس تعداد کاراکتر، مکث علائم نگارشی و تغییر گوینده
  const weights = turns.map((turn, idx) => {
    const trimmed = turn.text.trim();
    const charCount = Math.max(4, trimmed.replace(/\s+/g, '').length);
    const majorPauses = (trimmed.match(/[.!؟؛\n]/g) || []).length * 6;
    const minorPauses = (trimmed.match(/[،,:]/g) || []).length * 2.5;
    const speakerSwitchBonus = idx > 0 && turns[idx - 1].speaker !== turn.speaker ? 5 : 0;
    return charCount + majorPauses + minorPauses + speakerSwitchBonus;
  });

  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  const boundaries: number[] = [0];
  let accWeight = 0;
  for (let i = 0; i < weights.length - 1; i++) {
    accWeight += weights[i];
    boundaries.push((accWeight / totalWeight) * totalDur);
  }
  boundaries.push(totalDur);

  // هم‌ترازی دقیق مرزها با سکوت‌های واقعی بین جملات و گویندگان در فایل صوتی
  try {
    const channelData = audioBuffer.getChannelData(0);
    const sampleRate = audioBuffer.sampleRate;
    const winSamples = Math.max(128, Math.floor(sampleRate * 0.045));
    const hopSamples = Math.max(64, Math.floor(sampleRate * 0.015));

    for (let i = 1; i < boundaries.length - 1; i++) {
      const predSec = boundaries[i];
      const prevBound = boundaries[i - 1];
      const nextBound = boundaries[i + 1];
      const minTurnDur = Math.min(0.55, (nextBound - prevBound) * 0.25);
      const searchStartSec = Math.max(prevBound + minTurnDur, predSec - 1.35);
      const searchEndSec = Math.min(nextBound - minTurnDur, predSec + 1.35);
      if (searchEndSec <= searchStartSec + 0.05) continue;

      const startSample = Math.max(0, Math.floor(searchStartSec * sampleRate));
      const endSample = Math.min(channelData.length - winSamples, Math.floor(searchEndSec * sampleRate));
      if (endSample <= startSample) continue;

      let bestSec = predSec;
      let bestScore = Number.POSITIVE_INFINITY;
      for (let s = startSample; s <= endSample; s += hopSamples) {
        let sumSq = 0;
        for (let k = 0; k < winSamples; k++) {
          const v = channelData[s + k];
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / winSamples);
        const candSec = (s + winSamples * 0.5) / sampleRate;
        const distPenalty = 1 + Math.abs(candSec - predSec) * 0.35;
        const score = rms * distPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestSec = candSec;
        }
      }
      boundaries[i] = bestSec;
    }
  } catch {
    // در صورت خطا از همان مرزهای وزنی استفاده می‌شود
  }

  return turns.map((turn, idx) => ({
    id: turn.id,
    startSec: boundaries[idx],
    endSec: boundaries[idx + 1],
  }));
}

type AudioFormatKey =
  | 'deep_dive'
  | 'brief'
  | 'critique'
  | 'debate'
  | 'solo_analysis'
  | 'news_solo'
  | 'news_duo'
  | 'narrative_doc';

type SpeakerMode = 'solo' | 'dual';
type LengthPreset = 'short' | 'default' | 'long';
type DeliveryToneKey = 'natural' | 'news' | 'emotional' | 'epic' | 'calm';

interface DeliveryToneDef {
  key: DeliveryToneKey;
  label: string;
  scriptPrompt: string;
}

const DELIVERY_TONES: DeliveryToneDef[] = [
  {
    key: 'natural',
    label: 'طبیعی و روان',
    scriptPrompt:
      'Tone: Natural, fluent, conversational and crystal-clear spoken Iranian Persian without stiffness or exaggeration.',
  },
  {
    key: 'news',
    label: 'گوینده خبر رسمی و جدی',
    scriptPrompt:
      'Tone: Formal, authoritative, serious Iranian Persian TV/radio newsroom broadcast style—crisp, objective, dignified phrasing.',
  },
  {
    key: 'emotional',
    label: 'احساسی، گرم و همدلانه',
    scriptPrompt:
      'Tone: Warm, heartfelt, empathetic and human-centered Persian phrasing that conveys genuine feeling gently while staying 100% factual.',
  },
  {
    key: 'epic',
    label: 'حماسی، قاطع و پرقدرت',
    scriptPrompt:
      'Tone: Strong, decisive, resonant and high-impact Persian delivery with short punchy sentences and authoritative rhythm.',
  },
  {
    key: 'calm',
    label: 'آرام، شمرده و پادکستی',
    scriptPrompt:
      'Tone: Calm, measured, thoughtful and unhurried podcast/documentary cadence with clear pauses and smooth transitions.',
  },
];

function cleanIncomingNewsText(raw: string): string {
  const trimmed = raw.trim();
  const marker = '📝 متن پیاده‌شده از ویدیو:';
  const idx = trimmed.indexOf(marker);
  const pure = idx !== -1 ? trimmed.slice(idx + marker.length).trim() : trimmed;
  return pure.replace(/\[بخش\s+\d+\s*•[^\]]+\]\s*/g, ' ').trim();
}

type SuiteToolKey =
  | 'video_script'
  | 'x_thread'
  | 'ig_carousel'
  | 'newsletter'
  | 'interview_qa'
  | 'fact_summary'
  | 'youtube_monologue'
  | 'news_anchor_text'
  | 'telegram_post'
  | 'timeline_brief';

interface GeminiContentLabProps {
  newsInput: string;
  newsImageBase64: string | null;
  newsImageMime: string;
  newsVideoFrames: string[];
  activePersona: PersonaConfig;
  projectMemory: ProjectMemory;
  activeGeminiModel: string;
  resetSignal?: number;
  embedded?: boolean;
  onSendToTts: (text: string) => void;
  onVoiceReady?: (track: SharedAudioTrack | null) => void;
  onMusicReady?: (track: SharedAudioTrack | null) => void;
  onSendVoiceToVideoMaker?: (track: SharedAudioTrack) => void;
  onSendMusicToVideoMaker?: (track: SharedAudioTrack) => void;
  onOpenVideoMaker?: () => void;
  onRecordUsage: (prompts: number, usageOrTokens: number | TokenUsagePayload, providerOverride?: AiProvider) => void;
  onNotify: (msg: string) => void;
}

const VOICE_CHOICES = [
  { id: 'Puck', label: '👨 آرش (Puck • پرانرژی)' },
  { id: 'Kore', label: '👩 سارا (Kore • رسا و خبری)' },
  { id: 'Charon', label: '🧔 کیان (Charon • بم و مستند)' },
  { id: 'Aoede', label: '👩‍💼 نگار (Aoede • گرم و روایی)' },
  { id: 'Fenrir', label: '🎙️ سپهر (Fenrir • قاطع)' },
  { id: 'Leda', label: '🌸 ترانه (Leda • مدرن)' },
];

interface AudioFormatDef {
  key: AudioFormatKey;
  group: 'notebook' | 'studio';
  title: string;
  subtitle: string;
  desc: string;
  defaultSpeakers: SpeakerMode;
  promptDirection: string;
}

const AUDIO_FORMATS: AudioFormatDef[] = [
  {
    key: 'deep_dive',
    group: 'notebook',
    title: '🎧 کندوکاو عمیق (Deep Dive)',
    subtitle: 'دو مجری هم‌تراز • غیر سوال‌وجوابی',
    desc: 'گفت‌وگوی زنده دو مجری که موضوعات منابع را می‌شکافند، به هم ربط می‌دهند و تحلیل روایی می‌سازند.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: NotebookLM-style "Deep Dive". Two equally informed co-hosts (Host and Guest) unpack the core story, connect hidden dots, and react naturally to each other insights ("دقیقاً و نکته جالب‌تر اینجاست...", "اگه کنار اتفاق قبلی بذاریم..."). Strictly AVOID stiff interviewer Q&A patterns.',
  },
  {
    key: 'brief',
    group: 'notebook',
    title: '⚡ مرور سریع و موجز (Brief)',
    subtitle: 'خلاصه فشرده • درک سریع',
    desc: 'چکیده کوتاه، سرراست و سریع برای انتقال فوری ایده‌های اصلی و هسته خبر در کمترین زمان.',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: NotebookLM-style "Brief". Deliver a tight, crisp, zero-fluff executive audio overview capturing the core essence and 3 key takeaways immediately.',
  },
  {
    key: 'critique',
    group: 'notebook',
    title: '🔍 نقد و بررسی تخصصی (Critique)',
    subtitle: 'ارزیابی کارشناسی و سازنده',
    desc: 'بررسی دقیق نقاط قوت، زوایای پنهان، ابهام‌ها و پیشنهادهای سازنده برای ارتقای کیفیت و دقت محتوا.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: NotebookLM-style "Critique". Expert constructive review examining what the source proves strongly, what angles/evidence are missing or ambiguous, framing quality, and actionable suggestions—delivered collaboratively, not as generic Q&A.',
  },
  {
    key: 'debate',
    group: 'notebook',
    title: '⚖️ مناظره فکری (Debate)',
    subtitle: 'تقابل دو دیدگاه سنجیده',
    desc: 'مناظره‌ای اندیشمندانه بین دو گوینده برای روشن‌شدن زوایای متقابل، پیامدها و استدلال‌های متفاوت موضوع.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: NotebookLM-style "Debate". Two thoughtful commentators represent distinct reasoned perspectives grounded strictly in the facts/trade-offs of the source—challenging each other respectfully with arguments rather than interview questions.',
  },
  {
    key: 'solo_analysis',
    group: 'studio',
    title: '🎙️ تحلیل یک‌نفره عمیق',
    subtitle: 'مونولوگ تحلیلی تک‌گوینده',
    desc: 'تحلیل پیوسته و منسجم توسط یک تحلیلگر ارشد (مقدمه کوبنده، شکافت لایه‌ها، پیامدها و نتیجه‌گیری).',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: Solo Deep Analysis Monologue. One authoritative Persian analyst speaks continuously across cohesive narrative segments: strong opening hook, deep factual unpacking, strategic context, and crisp conclusion. All turns strictly spoken by Host.',
  },
  {
    key: 'news_solo',
    group: 'studio',
    title: '📺 گویندگی خبر تک‌نفره',
    subtitle: 'بخش خبری رسمی استودیو',
    desc: 'قرائت حرفه‌ای و دقیق اخبار توسط یک گوینده خبر؛ شامل تیتر فوری، لید رسمی و مشروح گزارش.',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: Formal Single News Anchor Broadcast. Professional Iranian broadcast news delivery: breaking/main headline, crisp lead paragraph, structured factual details, and clean sign-off. No casual banter. All turns strictly spoken by Host.',
  },
  {
    key: 'news_duo',
    group: 'studio',
    title: '📡 گویندگی خبر دو‌نفره',
    subtitle: 'دو گوینده اتاق خبر',
    desc: 'اجرای نوبتی و هماهنگ دو گوینده استودیو که بخش‌های خبر، آمار و جزئیات را تکمیل می‌کنند.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: Dual Studio News Anchors (co-anchoring broadcast). Host and Guest alternate delivering newsroom segments seamlessly (lead anchor reads headline & core event; co-anchor delivers factual details, figures & context; lead closes bulletin). Strictly NO Q&A interview.',
  },
  {
    key: 'narrative_doc',
    group: 'studio',
    title: '🎬 روایت مستند و داستانی',
    subtitle: 'داستان‌گویی مستندگونه',
    desc: 'روایت گرم، صحنه‌پردازانه و شنیدنی برای پادکست‌های روایی، گزارش‌های میدانی یا ویدیوهای مستند.',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: Documentary & Human Narrative. Evocative, vivid, well-paced Persian storytelling faithfully grounded in the real events/details of the source.',
  },
];

const SUITE_TOOLS: Array<{ key: SuiteToolKey; title: string; badge: string; instruction: string }> = [
  {
    key: 'video_script',
    title: '🎬 سناریوی ویدیو / ریلز',
    badge: 'پلاتو + تصویر پیشنهادی',
    instruction:
      'Write a complete, production-ready Persian short-form or YouTube video script based strictly on the input content: (1) 3-second attention-grabbing opening hook, (2) spoken narrator script in short natural sentences, (3) matching B-Roll/visual cues in brackets, and (4) closing CTA.',
  },
  {
    key: 'youtube_monologue',
    title: '🎥 تحلیل ویدیویی یوتیوب (تک‌نفره)',
    badge: 'پیشنهادی • مونولوگ ۵ دقیقه‌ای',
    instruction:
      'Write a comprehensive, engaging solo Persian YouTube commentary/analysis script strictly grounded in the source: strong opening hook, structured chapter-by-chapter analysis ([فصل ۱], [فصل ۲], ...), evidence walkthrough, and thoughtful closing remark.',
  },
  {
    key: 'news_anchor_text',
    title: '📺 متن استاندارد گوینده خبر',
    badge: 'پیشنهادی • اتاق خبر (تک/دونفره)',
    instruction:
      'Write a broadcast-ready Persian TV/Radio news bulletin script strictly from the facts: [تیتر اول], [لید خبر], [مشروح گزارش با نشانه‌گذاری تنفس گوینده], and [جمع‌بندی پایان بخش] suitable for immediate reading on air or in the TTS studio.',
  },
  {
    key: 'x_thread',
    title: '🧵 رشته‌توییت حرفه‌ای ایکس',
    badge: '۶ تا ۸ توییت متصل',
    instruction:
      'Write a cohesive 6 to 8 post Persian X (Twitter) thread strictly grounded in the input facts: Tweet 1 with a strong hook, middle tweets unpacking key verified angles, and a final concluding tweet. Number each tweet (1/..., 2/...).',
  },
  {
    key: 'ig_carousel',
    title: '📱 کاروسل اینستاگرام',
    badge: 'اسلاید به اسلاید + کپشن',
    instruction:
      'Create a structured Persian Instagram Carousel breakdown strictly from the input content: Slide 1 (Cover Title & Hook), Slides 2-6 (short punchy headline + concise 2-line body per slide), Slide 7 (Closing takeaway), followed by a clean Instagram caption and relevant hashtags.',
  },
  {
    key: 'telegram_post',
    title: '✈️ گزارش آماده کانال تلگرام',
    badge: 'پیشنهادی • خوانش سریع و مرتب',
    instruction:
      'Create a cleanly formatted Persian Telegram channel post strictly based on the source: bold headline, concise bullet-point summary of key facts, 2-sentence analytical takeaway, and clean topic hashtags.',
  },
  {
    key: 'newsletter',
    title: '📰 گزارش و خبرنامه تحلیلی',
    badge: 'تیتر + لید + بدنه کامل',
    instruction:
      'Write a polished, well-structured Persian analytical article / newsletter issue strictly based on the input facts: strong headline, journalistic lead paragraph, clear subheadings, and concise conclusion.',
  },
  {
    key: 'timeline_brief',
    title: '⏳ خط زمانی و چشم‌انداز',
    badge: 'پیشنهادی • توالی وقایع',
    instruction:
      'Extract a crisp chronological timeline of events/facts present in the source in Persian, followed by strictly grounded upcoming watchpoints/questions (without inventing unstated claims).',
  },
  {
    key: 'interview_qa',
    title: '❓ سوالات مصاحبه و چالش',
    badge: 'پرسش کلیدی + محور پاسخ',
    instruction:
      'Generate 6 sharp, journalistic Persian interview questions and grounded talking points based strictly on the input facts so an anchor or creator can conduct an informed interview or live Q&A.',
  },
  {
    key: 'fact_summary',
    title: '🛡️ خلاصه و درستی‌سنجی',
    badge: 'نکات کلیدی + چک‌لیست سندیت',
    instruction:
      'Extract in structured Persian: (1) Executive summary in 4 bullet points, (2) Verified key facts, numbers, and names strictly present in the source, and (3) Any claims or gaps that require independent confirmation before publishing.',
  },
];

export const GeminiContentLab: React.FC<GeminiContentLabProps> = ({
  newsInput,
  newsImageBase64,
  newsImageMime,
  newsVideoFrames,
  activePersona,
  projectMemory,
  activeGeminiModel,
  resetSignal = 0,
  embedded = false,
  onSendToTts,
  onVoiceReady,
  onMusicReady,
  onSendVoiceToVideoMaker,
  onSendMusicToVideoMaker,
  onOpenVideoMaker,
  onRecordUsage,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'podcast' | 'suite'>('podcast');
  const [labSourceText, setLabSourceText] = useState<string>('');

  // Podcast & Audio Studio states
  const [podcastStyle, setPodcastStyle] = useState<AudioFormatKey>('deep_dive');
  const [deliveryTone, setDeliveryTone] = useState<DeliveryToneKey>('natural');
  const [isAdaptingTone, setIsAdaptingTone] = useState<boolean>(false);
  const [speakerMode, setSpeakerMode] = useState<SpeakerMode>('dual');
  const [lengthPreset, setLengthPreset] = useState<LengthPreset>('default');
  const [hostVoice, setHostVoice] = useState<string>('Puck');
  const [guestVoice, setGuestVoice] = useState<string>('Kore');
  const [podcastTitle, setPodcastTitle] = useState<string>('');
  const [podcastTurns, setPodcastTurns] = useState<PodcastTurn[]>([]);
  const [isGeneratingScript, setIsGeneratingScript] = useState<boolean>(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState<boolean>(false);
  const [podcastStatus, setPodcastStatus] = useState<string>(
    'سبک و لحن اجرا را انتخاب کنید؛ با «دریافت از ورودی خبر» متن هم با همان لحن آماده می‌شود.'
  );
  const [podcastAudioBuffer, setPodcastAudioBuffer] = useState<AudioBuffer | null>(null);
  const [podcastAudioUrl, setPodcastAudioUrl] = useState<string>('');
  const [podcastExportFormat, setPodcastExportFormat] = useState<'mp3' | 'wav'>('mp3');
  const [turnRanges, setTurnRanges] = useState<TurnTimeRange[]>([]);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [isPlayingPodcast, setIsPlayingPodcast] = useState<boolean>(false);

  // Content Suite tab states
  const [selectedTool, setSelectedTool] = useState<SuiteToolKey>('video_script');
  const [suiteOutput, setSuiteOutput] = useState<string>('');
  const [isRunningTool, setIsRunningTool] = useState<boolean>(false);
  const [copiedSuite, setCopiedSuite] = useState<boolean>(false);

  const podcastPlayerRef = useRef<HTMLAudioElement | null>(null);
  const turnsListRef = useRef<HTMLDivElement | null>(null);
  const turnRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const labHistory = useSnapshotHistory({
    snapshot: {
      activeTab,
      labSourceText,
      deliveryTone,
      podcastStyle,
      speakerMode,
      lengthPreset,
      hostVoice,
      guestVoice,
      podcastTitle,
      podcastTurns,
      selectedTool,
      suiteOutput,
    },
    isEqual: (a, b) =>
      a.activeTab === b.activeTab &&
      a.labSourceText === b.labSourceText &&
      a.deliveryTone === b.deliveryTone &&
      a.podcastStyle === b.podcastStyle &&
      a.speakerMode === b.speakerMode &&
      a.lengthPreset === b.lengthPreset &&
      a.hostVoice === b.hostVoice &&
      a.guestVoice === b.guestVoice &&
      a.podcastTitle === b.podcastTitle &&
      a.selectedTool === b.selectedTool &&
      a.suiteOutput === b.suiteOutput &&
      JSON.stringify(a.podcastTurns) === JSON.stringify(b.podcastTurns),
    isImmediateChange: (a, b) =>
      a.activeTab !== b.activeTab ||
      a.deliveryTone !== b.deliveryTone ||
      a.podcastStyle !== b.podcastStyle ||
      a.speakerMode !== b.speakerMode ||
      a.lengthPreset !== b.lengthPreset ||
      a.hostVoice !== b.hostVoice ||
      a.guestVoice !== b.guestVoice ||
      a.selectedTool !== b.selectedTool ||
      a.podcastTurns.length !== b.podcastTurns.length ||
      Boolean(a.suiteOutput) !== Boolean(b.suiteOutput),
    applySnapshot: (snap) => {
      setActiveTab(snap.activeTab);
      setLabSourceText(snap.labSourceText);
      setDeliveryTone(snap.deliveryTone);
      setPodcastStyle(snap.podcastStyle);
      setSpeakerMode(snap.speakerMode);
      setLengthPreset(snap.lengthPreset);
      setHostVoice(snap.hostVoice);
      setGuestVoice(snap.guestVoice);
      setPodcastTitle(snap.podcastTitle);
      setPodcastTurns(snap.podcastTurns);
      setSelectedTool(snap.selectedTool);
      setSuiteOutput(snap.suiteOutput);
    },
  });

  const resetPodcastAudioOnly = () => {
    if (podcastPlayerRef.current && !podcastPlayerRef.current.paused) {
      podcastPlayerRef.current.pause();
    }
    setPodcastAudioBuffer(null);
    if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
    setPodcastAudioUrl('');
    setTurnRanges([]);
    setActiveTurnId(null);
    setIsPlayingPodcast(false);
    setPodcastStatus('فایل صوتی نهایی پاک شد؛ می‌توانید سبک یا صدای جدید را امتحان کنید.');
  };

  const resetPodcastScriptAndAudio = () => {
    if (podcastPlayerRef.current && !podcastPlayerRef.current.paused) {
      podcastPlayerRef.current.pause();
    }
    setPodcastTitle('');
    setPodcastTurns([]);
    setPodcastAudioBuffer(null);
    if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
    setPodcastAudioUrl('');
    setTurnRanges([]);
    setActiveTurnId(null);
    setIsPlayingPodcast(false);
    setPodcastStatus('سناریو و فایل نهایی پاک شدند؛ سبک مورد نظر را انتخاب و سناریوی جدید بسازید.');
  };

  const resetLab = () => {
    if (podcastPlayerRef.current && !podcastPlayerRef.current.paused) {
      podcastPlayerRef.current.pause();
    }
    setLabSourceText('');
    setPodcastStyle('deep_dive');
    setDeliveryTone('natural');
    setIsAdaptingTone(false);
    setSpeakerMode('dual');
    setLengthPreset('default');
    setHostVoice('Puck');
    setGuestVoice('Kore');
    setPodcastTitle('');
    setPodcastTurns([]);
    setPodcastAudioBuffer(null);
    if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
    setPodcastAudioUrl('');
    setTurnRanges([]);
    setActiveTurnId(null);
    setIsPlayingPodcast(false);
    setPodcastExportFormat('mp3');
    setPodcastStatus(
      'سبک و لحن اجرا را انتخاب کنید؛ با «دریافت از ورودی خبر» متن هم با همان لحن آماده می‌شود.'
    );
    setSelectedTool('video_script');
    setSuiteOutput('');
    setCopiedSuite(false);
  };

  useEffect(() => {
    if (resetSignal > 0) {
      resetLab();
    }
  }, [resetSignal]);

  useEffect(() => {
    const audioEl = podcastPlayerRef.current;
    if (!audioEl || !podcastAudioUrl || turnRanges.length === 0) {
      setActiveTurnId(null);
      setIsPlayingPodcast(false);
      return;
    }

    let rafId = 0;
    const resolveTurnAtTime = (sec: number): string | null => {
      if (turnRanges.length === 0) return null;
      const found = turnRanges.find((r) => sec >= r.startSec && sec < r.endSec);
      if (found) return found.id;
      const last = turnRanges[turnRanges.length - 1];
      if (sec >= last.startSec && sec <= last.endSec + 0.25) return last.id;
      return null;
    };

    const updateHighlight = () => {
      const playing = !audioEl.paused && !audioEl.ended;
      setIsPlayingPodcast(playing);
      if (audioEl.ended) {
        setActiveTurnId(null);
        return;
      }
      if (playing || audioEl.currentTime > 0) {
        setActiveTurnId(resolveTurnAtTime(audioEl.currentTime));
      } else {
        setActiveTurnId(null);
      }
    };

    const tick = () => {
      updateHighlight();
      if (!audioEl.paused && !audioEl.ended) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const handlePlay = () => {
      cancelAnimationFrame(rafId);
      tick();
    };
    const handlePauseOrSeek = () => {
      cancelAnimationFrame(rafId);
      updateHighlight();
    };
    const handleEnded = () => {
      cancelAnimationFrame(rafId);
      setIsPlayingPodcast(false);
      setActiveTurnId(null);
    };

    audioEl.addEventListener('play', handlePlay);
    audioEl.addEventListener('pause', handlePauseOrSeek);
    audioEl.addEventListener('timeupdate', handlePauseOrSeek);
    audioEl.addEventListener('seeked', handlePauseOrSeek);
    audioEl.addEventListener('ended', handleEnded);

    if (!audioEl.paused && !audioEl.ended) {
      tick();
    }

    return () => {
      cancelAnimationFrame(rafId);
      audioEl.removeEventListener('play', handlePlay);
      audioEl.removeEventListener('pause', handlePauseOrSeek);
      audioEl.removeEventListener('timeupdate', handlePauseOrSeek);
      audioEl.removeEventListener('seeked', handlePauseOrSeek);
      audioEl.removeEventListener('ended', handleEnded);
    };
  }, [podcastAudioUrl, turnRanges]);

  useEffect(() => {
    if (!activeTurnId) return;
    const container = turnsListRef.current;
    const rowEl = turnRowRefs.current[activeTurnId];
    if (!container || !rowEl) return;

    const containerRect = container.getBoundingClientRect();
    const rowRect = rowEl.getBoundingClientRect();
    if (containerRect.height <= 0 || rowRect.height <= 0) return;

    const rTop = rowRect.top - containerRect.top + container.scrollTop;
    const rBottom = rTop + rowRect.height;
    const cTop = container.scrollTop;
    const cBottom = cTop + container.clientHeight;

    if (rTop < cTop + 14 || rBottom > cBottom - 14) {
      const targetScroll = Math.max(0, rTop - container.clientHeight / 2 + rowRect.height / 2);
      container.scrollTo({ top: targetScroll, behavior: 'smooth' });
    }
  }, [activeTurnId, isPlayingPodcast]);

  const handleJumpToTurn = (turnId: string) => {
    const audioEl = podcastPlayerRef.current;
    const range = turnRanges.find((r) => r.id === turnId);
    if (!audioEl || !range) return;
    audioEl.currentTime = Math.max(0, range.startSec + 0.01);
    setActiveTurnId(turnId);
    audioEl.play().catch(() => {});
  };

  const handleSelectAudioFormat = (fmt: AudioFormatDef) => {
    setPodcastStyle(fmt.key);
    setSpeakerMode(fmt.defaultSpeakers);
  };

  const adaptSourceTextToTone = async (rawSource: string, toneKey: DeliveryToneKey) => {
    const cleaned = cleanIncomingNewsText(rawSource);
    if (!cleaned) {
      onNotify('متنی برای تنظیم لحن وجود ندارد.');
      return;
    }
    const toneDef = DELIVERY_TONES.find((t) => t.key === toneKey) || DELIVERY_TONES[0];
    setLabSourceText(cleaned);
    setIsAdaptingTone(true);
    setPodcastStatus(`⏳ در حال دریافت و تنظیم متن با لحن «${toneDef.label}»...`);

    try {
      const resolved = await resolveInputContent(cleaned);
      const prompt = `You are a master Iranian Persian editor.
Rewrite and polish the following text into fluent spoken-ready Iranian Persian matching this exact delivery tone:
${toneDef.scriptPrompt}

Strict Rules:
1. Keep 100% of all real facts, names, dates, numbers, and quotes completely faithful—NEVER invent, drop, or alter facts.
2. Shape word choice, sentence rhythm, and punctuation so reading it aloud naturally conveys "${toneDef.label}".
3. Return ONLY the final rewritten Persian text itself with no explanations, headings, labels, or markdown fences.

Source Text:
${resolved}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        parts: [{ text: prompt }],
      });
      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 450,
        'gemini'
      );
      const adapted = (res.text || '').trim();
      if (adapted) {
        setLabSourceText(adapted);
        setPodcastStatus(`✅ متن ورودی با لحن «${toneDef.label}» آماده شد.`);
      } else {
        setPodcastStatus(`✅ متن خام دریافت شد (پاسخ بازنویسی خالی بود).`);
      }
    } catch (err: any) {
      setPodcastStatus(`⚠️ متن دریافت شد اما در تنظیم لحن خطا رخ داد: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsAdaptingTone(false);
    }
  };

  const handleFetchFromNewsInput = async () => {
    const trimmed = newsInput.trim();
    if (!trimmed) {
      onNotify('«ورودی خبر» خالی است.');
      return;
    }
    await adaptSourceTextToTone(trimmed, deliveryTone);
  };

  const buildMultimodalSourcePayload = async () => {
    const chosenText = labSourceText.trim() || newsInput.trim();
    const hasMedia = Boolean(newsImageBase64) || newsVideoFrames.length > 0;
    if (!chosenText && !hasMedia) {
      throw new Error('لطفاً ابتدا در «ورودی خبر» یا کادر این پنل، متن، لینک، تصویر، سند یا ویدیویی وارد کنید.');
    }

    const resolvedText = chosenText
      ? await resolveInputContent(chosenText)
      : 'تصویر یا ویدیوی ضمیمه‌شده به عنوان منبع محتوا';
    const mediaParts: GeneratePart[] = [];
    if (newsImageBase64) {
      mediaParts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
    }
    if (newsVideoFrames.length > 0) {
      newsVideoFrames.slice(0, 4).forEach((b64) => {
        mediaParts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
      });
    }

    const memoryHint = [
      projectMemory.preferredWords ? `واژگان پیشنهادی: ${projectMemory.preferredWords}` : '',
      projectMemory.forbiddenWords ? `واژگان ممنوعه: ${projectMemory.forbiddenWords}` : '',
      projectMemory.keyPeople ? `افراد کلیدی: ${projectMemory.keyPeople}` : '',
      projectMemory.permanentInstructions ? `دستورالعمل ثابت: ${projectMemory.permanentInstructions}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    return { resolvedText, mediaParts, memoryHint };
  };

  const handleGeneratePodcastScript = async () => {
    const selectedFormat = AUDIO_FORMATS.find((f) => f.key === podcastStyle) || AUDIO_FORMATS[0];
    setIsGeneratingScript(true);
    setPodcastStatus(`⏳ در حال نگارش سناریو با سبک «${selectedFormat.title}» توسط جمینای...`);

    try {
      const { resolvedText, mediaParts, memoryHint } = await buildMultimodalSourcePayload();
      const targetTurns =
        speakerMode === 'solo'
          ? lengthPreset === 'short'
            ? 3
            : lengthPreset === 'long'
              ? 7
              : 5
          : lengthPreset === 'short'
            ? 6
            : lengthPreset === 'long'
              ? 12
              : 8;

      const speakerInstruction =
        speakerMode === 'solo'
          ? `Speaker Mode: SOLO (single speaker only). Put ALL segments/paragraphs under speaker "Host" (${targetTurns} cohesive flowing segments). NEVER use "Guest".`
          : `Speaker Mode: DUAL (2 co-hosts/anchors). Alternate naturally between "Host" and "Guest" across approximately ${targetTurns} turns. Build ideas collaboratively or debate thoughtfully; NEVER reduce it to a boring "Host asks generic question -> Guest gives textbook answer" interview.`;

      const lengthDesc =
        lengthPreset === 'short'
          ? 'Short & punchy (brief executive pacing)'
          : lengthPreset === 'long'
            ? 'Long & thorough (deep analytical depth)'
            : 'Default balanced depth (natural broadcast pacing)';

      const selectedTone = DELIVERY_TONES.find((t) => t.key === deliveryTone) || DELIVERY_TONES[0];

      const prompt = `You are an elite Iranian Persian Audio & Broadcast Producer powered by Gemini.
Create an authentic, fluent, 100% factual Persian audio script strictly based on the provided source material.

Persona context: ${activePersona.name} (${activePersona.tone})
${memoryHint ? `Project Memory: ${memoryHint}` : ''}
${selectedFormat.promptDirection}
Delivery Tone (لحن اجرا — MANDATORY): ${selectedTone.label} — ${selectedTone.scriptPrompt}
${speakerInstruction}
Target Length: ${lengthDesc}.

Rules:
1. Write ONLY in natural, idiomatic, spoken-ready Iranian Persian (فارسی) matching the Delivery Tone "${selectedTone.label}".
2. Make each segment/turn crisp, rich, and engaging (2 to 4 natural sentences per segment). Avoid robotic greetings like "سلام شنوندگان عزیز امروز می‌خواهیم درباره..." unless appropriate for news bulletin sign-in.
3. Ground ALL facts, quotes, names, and numbers strictly in the source content; never fabricate outside claims.
4. Speaker field MUST be strictly "Host" or "Guest".
5. Return STRICTLY valid JSON:
{"title":"عنوان جذاب و کوتاه برنامه به فارسی","turns":[{"speaker":"Host","text":"متن گفتار..."}]}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        responseMimeType: 'application/json',
        parts: [{ text: `${prompt}\n\nمحتوای منبع:\n${resolvedText}` }, ...mediaParts],
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 900,
        'gemini'
      );

      let parsed: any = null;
      try {
        parsed = safeParseAiJsonObject(res.text);
      } catch {
        throw new Error('ساختار پاسخ دریافت‌شده برای سناریو کامل نبود؛ لطفاً دوباره دکمه نگارش سناریو را بزنید.');
      }
      const turnsRaw = Array.isArray(parsed?.turns) ? parsed.turns : [];
      if (!turnsRaw.length) throw new Error('سناریوی معتبری دریافت نشد.');

      const formattedTurns: PodcastTurn[] = turnsRaw
        .filter((t: any) => typeof t?.text === 'string' && t.text.trim())
        .map((t: any, idx: number) => ({
          id: `pt_${Date.now()}_${idx}`,
          speaker: speakerMode === 'solo' ? 'Host' : t.speaker === 'Guest' ? 'Guest' : 'Host',
          text: String(t.text).trim(),
        }));

      setPodcastTitle(String(parsed?.title || selectedFormat.title));
      setPodcastTurns(formattedTurns);
      setPodcastStatus(
        `✅ سناریوی «${selectedFormat.title}» (${formattedTurns.length} بخش • ${speakerMode === 'solo' ? 'تک‌گوینده' : 'دو‌نفره'}) آماده ویرایش و تبدیل به صوت است.`
      );
    } catch (err: any) {
      setPodcastStatus(`❌ خطا در ساخت سناریو: ${err?.message || 'نامشخص'}`);
      onNotify(`خطا در نگارش سناریو: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingScript(false);
    }
  };

  const handleGeneratePodcastAudio = async () => {
    const activeTurnRows = podcastTurns.filter((t) => t.text.trim().length > 0);
    const cleanTurns = activeTurnRows.map((t) => ({ speaker: t.speaker, text: t.text.trim() }));
    if (!cleanTurns.length) {
      onNotify('ابتدا سناریو را بسازید یا متنی اضافه کنید.');
      return;
    }

    const hasBothSpeakers =
      speakerMode === 'dual' &&
      cleanTurns.some((t) => t.speaker === 'Host') &&
      cleanTurns.some((t) => t.speaker === 'Guest');

    setIsGeneratingAudio(true);
    setPodcastStatus(
      hasBothSpeakers
        ? '🎙️ در حال ضبط صوت دو‌گوینده با مدل صوتی پیشرفته جمینای...'
        : '🎙️ در حال ضبط صوت تک‌گوینده استودیویی با جمینای...'
    );
    try {
      const res = await callAiPodcastAudio({
        turns: cleanTurns,
        hostVoice,
        guestVoice,
        style: podcastStyle,
        speakerMode: hasBothSpeakers ? 'dual' : 'solo',
        tone: deliveryTone,
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed || 'gemini-3.8-flash-tts' } : 750,
        'gemini'
      );

      const buffer = await decodeBase64AudioToBuffer(res.audioBase64, res.mimeType);
      const computedRanges = computeTurnTimeRanges(activeTurnRows, buffer);
      setPodcastAudioBuffer(buffer);
      setTurnRanges(computedRanges);
      setActiveTurnId(computedRanges[0]?.id || null);
      const wavBlob = encodeWavFromAudioBuffer(buffer);
      if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
      const nextUrl = URL.createObjectURL(wavBlob);
      setPodcastAudioUrl(nextUrl);
      setPodcastStatus(
        `✅ فایل نهایی (${formatSecToMmSsMs(buffer.duration)}) آماده پخش و دانلود به فرمت ${podcastExportFormat.toUpperCase()} است!`
      );
      if (onVoiceReady) {
        Promise.resolve().then(async () => {
          try {
            const mp3Blob = encodeMp3FromAudioBuffer(buffer, 128);
            const b64 = await blobToBase64(mp3Blob);
            onVoiceReady({
              id: Date.now(),
              label: 'پادکست تولیدشده',
              dataUrl: `data:audio/mpeg;base64,${b64}`,
              base64: b64,
              mimeType: 'audio/mpeg',
              durationSec: buffer.duration,
            });
          } catch {
            // ignore background sync encoding error
          }
        });
      }
      setTimeout(() => {
        podcastPlayerRef.current?.play().catch(() => {});
      }, 80);
    } catch (err: any) {
      setPodcastStatus(`❌ خطا در تولید صوت: ${err?.message || 'نامشخص'}`);
      onNotify(`خطا در تولید صوت: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingAudio(false);
    }
  };

  const handleDownloadPodcast = () => {
    if (!podcastAudioBuffer) {
      onNotify('ابتدا فایل صوتی نهایی را تولید کنید.');
      return;
    }
    const blob =
      podcastExportFormat === 'mp3'
        ? encodeMp3FromAudioBuffer(podcastAudioBuffer, 128)
        : encodeWavFromAudioBuffer(podcastAudioBuffer);
    const fileName = `gemini_${podcastStyle}_${Date.now()}.${podcastExportFormat}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleRunContentTool = async (toolKey: SuiteToolKey) => {
    const tool = SUITE_TOOLS.find((t) => t.key === toolKey) || SUITE_TOOLS[0];
    setSelectedTool(toolKey);
    setIsRunningTool(true);
    setSuiteOutput(`⏳ در حال تولید «${tool.title}» با جمینای بر اساس محتوای شما...`);
    try {
      const { resolvedText, mediaParts, memoryHint } = await buildMultimodalSourcePayload();
      const selectedTone = DELIVERY_TONES.find((t) => t.key === deliveryTone) || DELIVERY_TONES[0];

      const prompt = `You are a versatile Persian Media Producer powered by Gemini.
Active Persona: ${activePersona.name} (${activePersona.tone}, Vocab: ${activePersona.vocabularyStyle})
Delivery Tone (لحن اجرا): ${selectedTone.label} — ${selectedTone.scriptPrompt}
${memoryHint ? `Project Memory: ${memoryHint}` : ''}

Task: ${tool.instruction}

Strict rules:
1. Write cleanly in fluent Persian (فارسی) reflecting the requested Delivery Tone "${selectedTone.label}".
2. Ground all facts, names, dates, and figures strictly in the source input/media. Do not invent unverified details.
3. Return clean, ready-to-publish formatted text with clear line breaks.

Source Input:
${resolvedText}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        parts: [{ text: prompt }, ...mediaParts],
      });
      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 800,
        'gemini'
      );
      setSuiteOutput((res.text || '').trim() || 'خروجی دریافت نشد.');
    } catch (err: any) {
      const msg = `❌ خطا در تولید محتوا: ${err?.message || 'نامشخص'}`;
      setSuiteOutput(msg);
      onNotify(msg);
    } finally {
      setIsRunningTool(false);
    }
  };

  const notebookFormats = AUDIO_FORMATS.filter((f) => f.group === 'notebook');
  const studioFormats = AUDIO_FORMATS.filter((f) => f.group === 'studio');

  return (
    <div className={embedded ? 'embedded-studio-inner' : 'card gemini-lab-card'} id="geminiContentLabCard">
      <div className="card-header-flex">
        {embedded ? (
          <span style={{ fontSize: '0.76rem', color: '#94a3b8', fontWeight: 'bold' }}>
            ✍️ منبع و تنظیمات اجرای استودیوی جمینای:
          </span>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h4 className="card-title" style={{ color: '#38bdf8', margin: 0 }}>
              🌐 استودیوی هوشمند جمینای (پادکست‌های نوت‌بوک، گویندگی خبر و تحلیل چندرسانه‌ای)
            </h4>
            <span className="gemini-lab-badge">Gemini Audio &amp; Content Lab</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: '0.74rem', color: '#94a3b8', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>🎭 لحن اجرا:</span>
            <select
              className="select-mini"
              value={deliveryTone}
              onChange={(e) => setDeliveryTone(e.target.value as DeliveryToneKey)}
            >
              {DELIVERY_TONES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn-single-run"
            disabled={isAdaptingTone}
            style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
            title="متن ورودی خبر را دریافت کرده و دقیقاً با لحن انتخابی آماده می‌کند"
            onClick={handleFetchFromNewsInput}
          >
            {isAdaptingTone ? '⏳ در حال تنظیم لحن...' : '📥 دریافت از ورودی خبر'}
          </button>
          {labSourceText.trim() && (
            <button
              type="button"
              className="btn-single-run"
              disabled={isAdaptingTone}
              style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
              title="متن فعلی داخل کادر را با لحن اجرا بازنویسی می‌کند"
              onClick={() => adaptSourceTextToTone(labSourceText, deliveryTone)}
            >
              ✨ اعمال لحن روی متن
            </button>
          )}
          <UndoRedoControls
            canUndo={labHistory.canUndo}
            canRedo={labHistory.canRedo}
            onUndo={labHistory.undo}
            onRedo={labHistory.redo}
            compact
          />
          <button type="button" className="btn-reset-prominent is-compact" onClick={resetLab}>
            🧹 ریست پنل
          </button>
        </div>
      </div>

      {/* منبع ورودی اختصاصی این پنل */}
      <textarea
        style={{ height: 68, fontSize: '0.84rem', lineHeight: 1.55, marginBottom: isAdaptingTone ? 4 : 10 }}
        placeholder="اختیاری: موضوع یا متن خاص این استودیو را بنویسید؛ با زدن «دریافت از ورودی خبر» متن خبر متناسب با «لحن اجرا» وارد و تنظیم می‌شود..."
        value={labSourceText}
        onChange={(e) => setLabSourceText(e.target.value)}
      />
      {isAdaptingTone && (
        <div style={{ fontSize: '0.74rem', color: '#38bdf8', marginBottom: 8 }}>
          ⏳ در حال بازنویسی و هماهنگ‌سازی متن با لحن انتخابی...
        </div>
      )}

      {/* تب‌های امکانات جمینای */}
      <div className="gemini-lab-tabs">
        <button
          type="button"
          className={`gemini-lab-tab ${activeTab === 'podcast' ? 'active' : ''}`}
          onClick={() => setActiveTab('podcast')}
        >
          🎙️ استودیوی پادکست، نقد، مناظره و گویندگی خبر (یک و دو‌نفره)
        </button>
        <button
          type="button"
          className={`gemini-lab-tab ${activeTab === 'suite' ? 'active' : ''}`}
          onClick={() => setActiveTab('suite')}
        >
          🧰 بسته تولید محتوای متنی و ویدیویی (۱۰ فرمت تخصصی)
        </button>
      </div>

      {activeTab === 'podcast' ? (
        <div className="gemini-lab-section">
          {/* گروه ۱: سبک‌های نوت‌بوک جمینای مطابق تصویر */}
          <div style={{ fontSize: '0.76rem', fontWeight: 'bold', color: '#38bdf8', marginBottom: 6 }}>
            ✨ ۱. سبک‌های اصلی پادکست نوت‌بوکی جمینای (تحلیلی و غیر سوال‌وجوابی):
          </div>
          <div className="podcast-format-grid">
            {notebookFormats.map((fmt) => (
              <button
                key={fmt.key}
                type="button"
                className={`podcast-format-card ${podcastStyle === fmt.key ? 'active' : ''}`}
                onClick={() => handleSelectAudioFormat(fmt)}
              >
                <div className="podcast-format-head">
                  <span className="podcast-format-title">{fmt.title}</span>
                  <span className="podcast-format-check">{podcastStyle === fmt.key ? '✓' : ''}</span>
                </div>
                <div className="podcast-format-sub">{fmt.subtitle}</div>
                <div className="podcast-format-desc">{fmt.desc}</div>
              </button>
            ))}
          </div>

          {/* گروه ۲: فرمت‌های پیشنهادی استودیویی (تک‌نفره و گویندگی خبر) */}
          <div style={{ fontSize: '0.76rem', fontWeight: 'bold', color: '#c084fc', marginTop: 10, marginBottom: 6 }}>
            🎯 ۲. فرمت‌های پیشنهادی (تحلیل یک‌نفره، گویندگی خبر و روایت مستند):
          </div>
          <div className="podcast-format-grid">
            {studioFormats.map((fmt) => (
              <button
                key={fmt.key}
                type="button"
                className={`podcast-format-card studio-variant ${podcastStyle === fmt.key ? 'active' : ''}`}
                onClick={() => handleSelectAudioFormat(fmt)}
              >
                <div className="podcast-format-head">
                  <span className="podcast-format-title">{fmt.title}</span>
                  <span className="podcast-format-check">{podcastStyle === fmt.key ? '✓' : ''}</span>
                </div>
                <div className="podcast-format-sub">{fmt.subtitle}</div>
                <div className="podcast-format-desc">{fmt.desc}</div>
              </button>
            ))}
          </div>

          {/* تنظیمات گویندگان و طول برنامه */}
          <div className="tts-controls-grid" style={{ marginTop: 10 }}>
            <label>
              <span>👥 حالت اجرا:</span>
              <select
                className="select-style"
                value={speakerMode}
                onChange={(e) => setSpeakerMode(e.target.value as SpeakerMode)}
              >
                <option value="dual">دو‌نفره (دو گوینده هماهنگ)</option>
                <option value="solo">یک‌نفره (تک‌گوینده / مونولوگ)</option>
              </select>
            </label>

            <label>
              <span>⏱️ طول برنامه:</span>
              <select
                className="select-style"
                value={lengthPreset}
                onChange={(e) => setLengthPreset(e.target.value as LengthPreset)}
              >
                <option value="short">کوتاه (فشرده و سریع)</option>
                <option value="default">استاندارد (متعادل)</option>
                <option value="long">مفصل و عمیق (تحلیلی)</option>
              </select>
            </label>

            <label>
              <span>{speakerMode === 'solo' ? '🎤 صدای گوینده:' : '🎤 گوینده اول (میزبان الف):'}</span>
              <select className="select-style" value={hostVoice} onChange={(e) => setHostVoice(e.target.value)}>
                {VOICE_CHOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>

            {speakerMode === 'dual' && (
              <label>
                <span>🎧 گوینده دوم (همکار / کارشناس ب):</span>
                <select className="select-style" value={guestVoice} onChange={(e) => setGuestVoice(e.target.value)}>
                  {VOICE_CHOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
            <button
              type="button"
              className="btn-run"
              disabled={isGeneratingScript}
              style={{ flex: 1, minWidth: 210, background: 'linear-gradient(135deg, #0284c7, #6366f1)' }}
              onClick={handleGeneratePodcastScript}
            >
              {isGeneratingScript ? '⏳ در حال نگارش سناریو...' : '📝 ۱. نگارش سناریوی سبک انتخابی'}
            </button>
            <button
              type="button"
              className="btn-run"
              disabled={isGeneratingAudio || podcastTurns.length === 0}
              style={{ flex: 1, minWidth: 210, background: 'linear-gradient(135deg, #059669, #0284c7)' }}
              onClick={handleGeneratePodcastAudio}
            >
              {isGeneratingAudio ? '⏳ در حال ضبط صوت با جمینای...' : '🎙️ ۲. تولید فایل صوتی نهایی با جمینای'}
            </button>
          </div>

          <div style={{ fontSize: '0.76rem', color: '#38bdf8', marginTop: 8 }}>{podcastStatus}</div>

          {/* پنل سناریوی پادکست با دکمه ریست مجزا */}
          {podcastTurns.length > 0 && (
            <div className="podcast-script-box">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <span style={{ fontWeight: 'bold', fontSize: '0.84rem', color: '#facc15' }}>
                  📜 سناریوی برنامه{podcastTitle ? `: ${podcastTitle}` : ''}
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-single-run"
                    style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                    onClick={() =>
                      setPodcastTurns((prev) => [
                        ...prev,
                        {
                          id: `pt_${Date.now()}`,
                          speaker:
                            speakerMode === 'solo'
                              ? 'Host'
                              : prev[prev.length - 1]?.speaker === 'Host'
                                ? 'Guest'
                                : 'Host',
                          text: '',
                        },
                      ])
                    }
                  >
                    ➕ افزودن بخش
                  </button>
                  <button
                    type="button"
                    className="btn-reset-prominent is-compact"
                    title="پاک کردن سناریو و صوت فعلی برای انتخاب سبک جدید"
                    onClick={resetPodcastScriptAndAudio}
                  >
                    🔄 ریست سناریو
                  </button>
                </div>
              </div>

              {activeTurnId && (() => {
                const activeIdx = podcastTurns.findIndex((t) => t.id === activeTurnId);
                const activeTurn = activeIdx >= 0 ? podcastTurns[activeIdx] : null;
                if (!activeTurn) return null;
                const speakerTitle =
                  activeTurn.speaker === 'Host'
                    ? speakerMode === 'solo'
                      ? `بخش ${activeIdx + 1}`
                      : `گوینده الف (${activeIdx + 1})`
                    : `گوینده ب (${activeIdx + 1})`;
                return (
                  <div className="podcast-active-banner">
                    <span style={{ fontSize: '0.73rem', fontWeight: 'bold', color: '#facc15' }}>
                      {isPlayingPodcast ? '🔊 در حال پخش زنده' : '⏸️ متوقف‌شده روی'} • {speakerTitle}
                    </span>
                    <span style={{ fontSize: '0.82rem', color: '#f8fafc', lineHeight: 1.55 }}>
                      {activeTurn.text}
                    </span>
                  </div>
                );
              })()}

              <div className="podcast-turns-list" ref={turnsListRef}>
                {podcastTurns.map((turn, idx) => {
                  const isActiveRow = activeTurnId === turn.id;
                  const turnRange = turnRanges.find((r) => r.id === turn.id);
                  return (
                    <div
                      key={turn.id}
                      ref={(el) => {
                        turnRowRefs.current[turn.id] = el;
                      }}
                      className={`podcast-turn-row ${isActiveRow ? 'active-turn-row' : ''}`}
                    >
                      <button
                        type="button"
                        className={`podcast-speaker-badge ${turn.speaker === 'Host' ? 'host' : 'guest'}`}
                        title={speakerMode === 'dual' ? 'برای تغییر گوینده این بخش کلیک کنید' : 'تک‌گوینده'}
                        onClick={() => {
                          if (speakerMode === 'solo') return;
                          setPodcastTurns((prev) =>
                            prev.map((t) =>
                              t.id === turn.id ? { ...t, speaker: t.speaker === 'Host' ? 'Guest' : 'Host' } : t
                            )
                          );
                        }}
                      >
                        {isActiveRow ? '🔊 ' : ''}
                        {turn.speaker === 'Host'
                          ? speakerMode === 'solo'
                            ? `🎙️ بخش ${idx + 1}`
                            : `🎤 گوینده الف (${idx + 1})`
                          : `🎧 گوینده ب (${idx + 1})`}
                      </button>
                      {turnRange && podcastAudioUrl && (
                        <button
                          type="button"
                          className="podcast-time-btn"
                          title="پخش از ابتدای همین بخش"
                          onClick={() => handleJumpToTurn(turn.id)}
                        >
                          ▶️ {formatMmSs(turnRange.startSec)}
                        </button>
                      )}
                      <input
                        type="text"
                        style={{ flex: 1, fontSize: '0.82rem', padding: '5px 8px' }}
                        value={turn.text}
                        placeholder="متن این بخش را بنویسید یا ویرایش کنید..."
                        onChange={(e) => {
                          const val = e.target.value;
                          setPodcastTurns((prev) => prev.map((t) => (t.id === turn.id ? { ...t, text: val } : t)));
                        }}
                      />
                      <button
                        type="button"
                        className="btn-copy"
                        style={{ background: '#ef4444', color: '#fff', padding: '4px 7px' }}
                        onClick={() => setPodcastTurns((prev) => prev.filter((t) => t.id !== turn.id))}
                      >
                        🗑️
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* پنل فایل نهایی پادکست با دکمه ریست مجزا */}
          {podcastAudioUrl && podcastAudioBuffer && (
            <div className="tts-waveform-box" style={{ marginTop: 10 }}>
              <div className="card-header-flex" style={{ marginBottom: 0 }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#34d399' }}>
                  🎧 فایل نهایی صوتی ({formatSecToMmSsMs(podcastAudioBuffer.duration)})
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="select-style"
                    style={{ fontSize: '0.76rem' }}
                    value={podcastExportFormat}
                    onChange={(e) => setPodcastExportFormat(e.target.value as 'mp3' | 'wav')}
                  >
                    <option value="mp3">فرمت MP3 (پیش‌فرض)</option>
                    <option value="wav">فرمت WAV (کیفیت کامل)</option>
                  </select>
                  <button type="button" className="btn-download" onClick={handleDownloadPodcast}>
                    📥 دانلود ({podcastExportFormat.toUpperCase()})
                  </button>
                  {onSendVoiceToVideoMaker && (
                    <button
                      type="button"
                      className="btn-single-run"
                      style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
                      onClick={async () => {
                        const mp3Blob = encodeMp3FromAudioBuffer(podcastAudioBuffer, 128);
                        const b64 = await blobToBase64(mp3Blob);
                        onSendVoiceToVideoMaker({
                          id: Date.now(),
                          label: 'پادکست تولیدشده',
                          dataUrl: `data:audio/mpeg;base64,${b64}`,
                          base64: b64,
                          mimeType: 'audio/mpeg',
                          durationSec: podcastAudioBuffer.duration,
                        });
                      }}
                    >
                      🎙️ انتقال صدای پادکست به ویدیوساز
                    </button>
                  )}
                  {onOpenVideoMaker && (
                    <button
                      type="button"
                      className="btn-copy"
                      style={{ borderColor: '#38bdf8', color: '#bae6fd' }}
                      onClick={onOpenVideoMaker}
                    >
                      🎥 باز کردن ویدیوساز
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-reset-prominent is-compact"
                    title="پاک کردن فایل صوتی نهایی برای امتحان سبک یا صدای دیگر"
                    onClick={resetPodcastAudioOnly}
                  >
                    🔄 ریست فایل نهایی
                  </button>
                </div>
              </div>
              <audio ref={podcastPlayerRef} src={podcastAudioUrl} controls style={{ width: '100%', height: 38 }} />
              <MusicBedMixerCard
                voiceAudioBuffer={podcastAudioBuffer}
                voiceLabel="فایل صوتی پادکست"
                newsImageBase64={newsImageBase64}
                newsImageMime={newsImageMime}
                resetSignal={resetSignal}
                onMusicReady={onMusicReady}
                onSendMusicToVideoMaker={onSendMusicToVideoMaker}
                onSendMixedAudioToVideoMaker={onSendVoiceToVideoMaker}
                onOpenVideoMaker={onOpenVideoMaker}
                onNotify={onNotify}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="gemini-lab-section">
          <div className="gemini-suite-grid">
            {SUITE_TOOLS.map((tool) => (
              <button
                key={tool.key}
                type="button"
                disabled={isRunningTool}
                className={`gemini-suite-tool-btn ${selectedTool === tool.key ? 'active' : ''}`}
                onClick={() => handleRunContentTool(tool.key)}
              >
                <div style={{ fontWeight: 'bold', fontSize: '0.82rem' }}>{tool.title}</div>
                <div style={{ fontSize: '0.68rem', color: '#94a3b8' }}>{tool.badge}</div>
              </button>
            ))}
          </div>

          <div style={{ marginTop: 10 }}>
            <div className="card-header-flex" style={{ marginBottom: 6 }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#38bdf8' }}>
                ✨ خروجی تولیدشده (قابل ویرایش):
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-single-run"
                  style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
                  onClick={() => {
                    if (!suiteOutput.trim() || suiteOutput.startsWith('⏳') || suiteOutput.startsWith('❌')) {
                      onNotify('ابتدا یکی از فرمت‌های محتوا را تولید کنید.');
                      return;
                    }
                    onSendToTts(suiteOutput.trim());
                    onNotify('متن خروجی به استودیوی تبدیل متن به گفتار فارسی ارسال شد.');
                  }}
                >
                  🎙️ ارسال به استودیوی گویندگی
                </button>
                <button
                  type="button"
                  className="btn-copy"
                  onClick={() => {
                    if (!suiteOutput.trim()) return;
                    navigator.clipboard.writeText(suiteOutput).then(() => {
                      setCopiedSuite(true);
                      setTimeout(() => setCopiedSuite(false), 1500);
                    });
                  }}
                >
                  {copiedSuite ? '✅ کپی شد' : '📋 کپی خروجی'}
                </button>
                <button
                  type="button"
                  className="btn-reset-prominent is-compact"
                  onClick={() => {
                    setSuiteOutput('');
                  }}
                >
                  🔄 ریست خروجی
                </button>
              </div>
            </div>
            <textarea
              style={{ height: 185, fontSize: '0.86rem', lineHeight: 1.7 }}
              placeholder="روی هر یک از ابزارهای بالا (سناریوی ویدیو، تحلیل تک‌نفره یوتیوب، متن گوینده خبر، رشته‌توییت، کاروسل، تلگرام، خبرنامه، خط زمانی، سوالات مصاحبه یا درستی‌سنجی) کلیک کنید..."
              value={suiteOutput}
              onChange={(e) => setSuiteOutput(e.target.value)}
            />
          </div>
        </div>
      )}
    </div>
  );
};
