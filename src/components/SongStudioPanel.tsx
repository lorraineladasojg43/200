import React, { useEffect, useRef, useState } from 'react';
import {
  AiProvider,
  PersonaConfig,
  ProjectMemory,
  SharedAudioTrack,
  SongBeatResult,
  SongCompositionData,
  SongDeliveryStyle,
  SongGenre,
  SongLanguage,
  SongLengthPreset,
  SongLyricSection,
  SongMasterMixResult,
  SongMoodAngle,
  SongRapStyle,
  SongReverbPreset,
  SongSectionKind,
  SongVocalMode,
  TokenUsagePayload,
} from '../types/appTypes';
import {
  GeneratePart,
  blobToBase64,
  buildProjectMemoryBlock,
  buildSongLyricsSrt,
  callAiGenerate,
  callGenerateSongBeat,
  callGenerateSongVocals,
  callSongMasterMix,
  safeParseAiJsonObject,
} from '../utils/apiClient';
import { useSnapshotHistory } from '../utils/useUndoRedoState';
import { UndoRedoControls } from './UndoRedoControls';

interface SongStudioPanelProps {
  newsInput: string;
  newsImageBase64?: string | null;
  newsImageMime?: string;
  newsVideoFrames?: string[];
  activePersona: PersonaConfig;
  projectMemory: ProjectMemory;
  activeGeminiModel: string;
  resetSignal?: number;
  onRecordUsage: (prompts: number, usageOrTokens: number | TokenUsagePayload, providerOverride?: AiProvider) => void;
  onVoiceReady?: (track: SharedAudioTrack | null) => void;
  onMusicReady?: (track: SharedAudioTrack | null) => void;
  onSendMasterToVideoMaker: (track: SharedAudioTrack, lyricsHint?: string, coverIdea?: string) => void;
  onSendSongToKaraoke: (audioTrack: SharedAudioTrack, srtText: string) => void;
  onSendToTts: (text: string) => void;
  onNotify: (msg: string) => void;
}

interface SongVoiceDef {
  id: string;
  label: string;
  gender: 'male' | 'female';
  desc: string;
}

const SONG_VOICES: SongVoiceDef[] = [
  { id: 'Puck', label: '👨 آرش (Puck · پرانرژی و رپ)', gender: 'male', desc: 'تیز، ریتمیک و کوبنده برای رپ و پاپ' },
  { id: 'Charon', label: '🧔 کیان (Charon · بم و حماسی)', gender: 'male', desc: 'عمیق، مقتدر و مناسب حماسی و مستند' },
  { id: 'Fenrir', label: '🎙️ سپهر (Fenrir · قاطع و صریح)', gender: 'male', desc: 'محکم و تهاجمی برای رپ اعتراضی' },
  { id: 'Kore', label: '👩 سارا (Kore · رسا و شفاف)', gender: 'female', desc: 'واضح، محکم و مناسب هم‌خوان حماسی' },
  { id: 'Aoede', label: '👩‍🎤 نگار (Aoede · گرم و احساسی)', gender: 'female', desc: 'لطیف و عمیق برای بالاد و دکلمه' },
  { id: 'Leda', label: '🌸 ترانه (Leda · جوان و مدرن)', gender: 'female', desc: 'پرانرژی، چابک و امروزی برای پاپ/رپ' },
];

const GENRE_OPTIONS: Array<{
  value: SongGenre;
  label: string;
  desc: string;
  defaultBpm: number;
  defaultDelivery: SongDeliveryStyle;
}> = [
  {
    value: 'hiphop_rap',
    label: '🎤 رپ خبری / هیپ‌هاپ',
    desc: 'بیت چندلایه تراپ/بوم‌بپ با بیس 808، رول های‌هت و تغییر ساختار بخش‌ها',
    defaultBpm: 94,
    defaultDelivery: 'rap_flow',
  },
  {
    value: 'epic_orchestral',
    label: '🥁 حماسی و ارکسترال',
    desc: 'طبل سینمایی + آکورد پرقدرت · مناسب مضامین ایستادگی و امید',
    defaultBpm: 86,
    defaultDelivery: 'epic_anthem',
  },
  {
    value: 'emotional_ballad',
    label: '🎹 دکلمه احساسی / بالاد',
    desc: 'پیانوی آرپژدار و ضرب ملایم · مناسب روایت انسانی و عاطفی',
    defaultBpm: 74,
    defaultDelivery: 'emotional_spoken',
  },
  {
    value: 'upbeat_pop',
    label: '⚡ پاپ ریتمیک و الکترونیک',
    desc: 'ضرب ۴/۴ پرانرژی و سینث مدرن · مناسب کلیپ‌های سریع X و ریلز',
    defaultBpm: 112,
    defaultDelivery: 'rhythmic_pop',
  },
  {
    value: 'persian_traditional',
    label: '🪘 سنتی-کوبه‌ای و عرفانی',
    desc: 'گام ایرانی + ضرب دف‌مانند و نغمه زخمه · حال‌وهوای اصیل معاصر',
    defaultBpm: 88,
    defaultDelivery: 'emotional_spoken',
  },
  {
    value: 'spoken_cinematic',
    label: '🎞️ دکلمه مستند و دراماتیک',
    desc: 'پد تیره و ضرب تعلیق‌آور · مناسب افشاگری و گزارش موزیکال',
    defaultBpm: 76,
    defaultDelivery: 'emotional_spoken',
  },
];

const MOOD_ANGLES: Array<{ value: SongMoodAngle; label: string }> = [
  { value: 'protest_bold', label: '✊ کوبنده و اعتراضی / مطالبه‌گر' },
  { value: 'emotional_human', label: '💔 عاطفی و روایت انسانی' },
  { value: 'epic_hope', label: '🌅 حماسی و امیدبخش' },
  { value: 'satire_sharp', label: '😏 کنایه‌آمیز و طنز تیز خبری' },
  { value: 'news_chronicle', label: '📰 گزارش موزون و مستند خبر' },
];

const SECTION_KIND_LABELS: Record<SongSectionKind, string> = {
  intro: 'مقدمه (Intro)',
  verse1: 'ورس ۱ (Verse 1)',
  chorus: 'هم‌خوان / ترجیع‌بند (Chorus)',
  verse2: 'ورس ۲ (Verse 2)',
  bridge: 'اوج / پل (Bridge)',
  outro: 'پایان (Outro)',
};

const RAP_STYLE_OPTIONS: Array<{
  value: SongRapStyle;
  label: string;
  defaultBpm: number;
}> = [
  { value: 'modern_trap', label: '🔥 تراپ مدرن و 808 (پرانرژی + رول های‌هت)', defaultBpm: 94 },
  { value: 'boombap_90s', label: '🎧 بوم‌بپ کلاسیک ۹۰ (گروو سوئینگ + Rhodes)', defaultBpm: 90 },
  { value: 'drill_dark', label: '⚡ دریل تیره و کوبنده (بیس اسلایددار)', defaultBpm: 72 },
  { value: 'persian_hiphop', label: '🌙 رپ معاصر فارسی (ملودی شرقی + کوبه‌ای سنگین)', defaultBpm: 92 },
];

export const SongStudioPanel: React.FC<SongStudioPanelProps> = ({
  newsInput,
  newsImageBase64 = null,
  newsImageMime = 'image/jpeg',
  newsVideoFrames = [],
  activePersona,
  projectMemory,
  activeGeminiModel,
  resetSignal = 0,
  onRecordUsage,
  onVoiceReady,
  onMusicReady,
  onSendMasterToVideoMaker,
  onSendSongToKaraoke,
  onSendToTts,
  onNotify,
}) => {
  // Composition settings
  const [language, setLanguage] = useState<SongLanguage>('fa');
  const [genre, setGenre] = useState<SongGenre>('hiphop_rap');
  const [rapStyle, setRapStyle] = useState<SongRapStyle>('modern_trap');
  const [moodAngle, setMoodAngle] = useState<SongMoodAngle>('protest_bold');
  const [lengthPreset, setLengthPreset] = useState<SongLengthPreset>('standard');
  const [vocalMode, setVocalMode] = useState<SongVocalMode>('duet_male_female');
  const [primaryVoice, setPrimaryVoice] = useState<string>('Puck');
  const [secondaryVoice, setSecondaryVoice] = useState<string>('Kore');
  const [deliveryStyle, setDeliveryStyle] = useState<SongDeliveryStyle>('rap_flow');
  const [customNote, setCustomNote] = useState<string>('');
  const [useVisualContext, setUseVisualContext] = useState<boolean>(false);

  // Lyrics & structure state
  const [composition, setComposition] = useState<SongCompositionData | null>(null);
  const [isComposingLyrics, setIsComposingLyrics] = useState<boolean>(false);

  // Beat, Vocal, and Master Mix state
  const [bpm, setBpm] = useState<number>(94);
  const [beatTrack, setBeatTrack] = useState<SongBeatResult | null>(null);
  const [isGeneratingBeat, setIsGeneratingBeat] = useState<boolean>(false);

  const [rawVocalAudio, setRawVocalAudio] = useState<{
    audioDataUrl: string;
    audioBase64: string;
    mimeType: string;
    modelUsed?: string;
  } | null>(null);
  const [isGeneratingVocals, setIsGeneratingVocals] = useState<boolean>(false);

  const [beatVolumePct, setBeatVolumePct] = useState<number>(54);
  const [vocalSpeed, setVocalSpeed] = useState<number>(1.02);
  const [reverbPreset, setReverbPreset] = useState<SongReverbPreset>('room');
  const [duckStrength, setDuckStrength] = useState<'light' | 'medium' | 'strong'>('light');
  const [introPadSec, setIntroPadSec] = useState<number>(1.1);
  const [outputFormat, setOutputFormat] = useState<'mp3' | 'wav'>('mp3');

  const [masterMix, setMasterMix] = useState<SongMasterMixResult | null>(null);
  const [isMixingMaster, setIsMixingMaster] = useState<boolean>(false);
  const [isRunningFullPipeline, setIsRunningFullPipeline] = useState<boolean>(false);

  const beatUploadRef = useRef<HTMLInputElement | null>(null);

  const songHistory = useSnapshotHistory({
    snapshot: {
      language,
      genre,
      rapStyle,
      moodAngle,
      lengthPreset,
      vocalMode,
      primaryVoice,
      secondaryVoice,
      deliveryStyle,
      customNote,
      bpm,
      beatVolumePct,
      vocalSpeed,
      reverbPreset,
      duckStrength,
      introPadSec,
      composition,
    },
    isEqual: (a, b) =>
      a.language === b.language &&
      a.genre === b.genre &&
      a.rapStyle === b.rapStyle &&
      a.moodAngle === b.moodAngle &&
      a.lengthPreset === b.lengthPreset &&
      a.vocalMode === b.vocalMode &&
      a.primaryVoice === b.primaryVoice &&
      a.secondaryVoice === b.secondaryVoice &&
      a.deliveryStyle === b.deliveryStyle &&
      a.customNote === b.customNote &&
      a.bpm === b.bpm &&
      a.beatVolumePct === b.beatVolumePct &&
      a.vocalSpeed === b.vocalSpeed &&
      a.reverbPreset === b.reverbPreset &&
      a.duckStrength === b.duckStrength &&
      a.introPadSec === b.introPadSec &&
      JSON.stringify(a.composition) === JSON.stringify(b.composition),
    isImmediateChange: (a, b) =>
      a.language !== b.language ||
      a.genre !== b.genre ||
      a.rapStyle !== b.rapStyle ||
      a.moodAngle !== b.moodAngle ||
      a.lengthPreset !== b.lengthPreset ||
      a.vocalMode !== b.vocalMode ||
      a.primaryVoice !== b.primaryVoice ||
      a.secondaryVoice !== b.secondaryVoice ||
      a.deliveryStyle !== b.deliveryStyle ||
      a.reverbPreset !== b.reverbPreset ||
      a.duckStrength !== b.duckStrength ||
      Boolean(a.composition) !== Boolean(b.composition),
    applySnapshot: (snap) => {
      setLanguage(snap.language);
      setGenre(snap.genre);
      setRapStyle(snap.rapStyle);
      setMoodAngle(snap.moodAngle);
      setLengthPreset(snap.lengthPreset);
      setVocalMode(snap.vocalMode);
      setPrimaryVoice(snap.primaryVoice);
      setSecondaryVoice(snap.secondaryVoice);
      setDeliveryStyle(snap.deliveryStyle);
      setCustomNote(snap.customNote);
      setBpm(snap.bpm);
      setBeatVolumePct(snap.beatVolumePct);
      setVocalSpeed(snap.vocalSpeed);
      setReverbPreset(snap.reverbPreset);
      setDuckStrength(snap.duckStrength);
      setIntroPadSec(snap.introPadSec);
      setComposition(snap.composition);
    },
  });

  const handleResetPanel = (showNotice = true) => {
    setComposition(null);
    setBeatTrack(null);
    setRawVocalAudio(null);
    setMasterMix(null);
    setCustomNote('');
    setUseVisualContext(false);
    setLanguage('fa');
    setGenre('hiphop_rap');
    setRapStyle('modern_trap');
    setMoodAngle('protest_bold');
    setLengthPreset('standard');
    setVocalMode('duet_male_female');
    setPrimaryVoice('Puck');
    setSecondaryVoice('Kore');
    setDeliveryStyle('rap_flow');
    setBpm(94);
    setBeatVolumePct(54);
    setVocalSpeed(1.02);
    setReverbPreset('room');
    setDuckStrength('light');
    setIntroPadSec(1.1);
    onVoiceReady?.(null);
    onMusicReady?.(null);
    if (showNotice) {
      onNotify('🧹 پنل استودیوی ترانه، رپ و دکلمه خبری ریست شد.');
    }
  };

  useEffect(() => {
    if (resetSignal > 0) {
      handleResetPanel(false);
    }
  }, [resetSignal]);

  const handleGenreSelect = (nextGenre: SongGenre) => {
    setGenre(nextGenre);
    const meta = GENRE_OPTIONS.find((g) => g.value === nextGenre);
    if (meta) {
      if (nextGenre === 'hiphop_rap') {
        const rapMeta = RAP_STYLE_OPTIONS.find((r) => r.value === rapStyle);
        setBpm(rapMeta?.defaultBpm ?? meta.defaultBpm);
      } else {
        setBpm(meta.defaultBpm);
      }
      setDeliveryStyle(meta.defaultDelivery);
    }
  };

  const handleRapStyleSelect = (nextRap: SongRapStyle) => {
    setRapStyle(nextRap);
    const rapMeta = RAP_STYLE_OPTIONS.find((r) => r.value === nextRap);
    if (rapMeta) {
      setBpm(rapMeta.defaultBpm);
    }
  };

  const handleVocalModeChange = (mode: SongVocalMode) => {
    setVocalMode(mode);
    if (mode === 'solo_male') {
      if (!['Puck', 'Charon', 'Fenrir'].includes(primaryVoice)) setPrimaryVoice('Puck');
    } else if (mode === 'solo_female') {
      if (!['Kore', 'Aoede', 'Leda'].includes(primaryVoice)) setPrimaryVoice('Kore');
    } else if (mode === 'duet_male_female') {
      if (!['Puck', 'Charon', 'Fenrir'].includes(primaryVoice)) setPrimaryVoice('Puck');
      if (!['Kore', 'Aoede', 'Leda'].includes(secondaryVoice)) setSecondaryVoice('Kore');
    } else if (mode === 'duet_female_male') {
      if (!['Kore', 'Aoede', 'Leda'].includes(primaryVoice)) setPrimaryVoice('Kore');
      if (!['Puck', 'Charon', 'Fenrir'].includes(secondaryVoice)) setSecondaryVoice('Puck');
    }

    // Reassign chorus speaker automatically in duet mode if lyrics already exist
    if (composition) {
      const isDuet = mode === 'duet_male_female' || mode === 'duet_female_male';
      setComposition({
        ...composition,
        sections: composition.sections.map((sec) => ({
          ...sec,
          speaker: isDuet && (sec.kind === 'chorus' || sec.kind === 'bridge') ? 'Guest' : 'Host',
        })),
      });
    }
  };

  const estimatedDurationSec = lengthPreset === 'short' ? 34 : lengthPreset === 'full' ? 78 : 52;

  const createEmptyTemplate = () => {
    const isDuet = vocalMode === 'duet_male_female' || vocalMode === 'duet_female_male';
    const isEn = language === 'en';
    const template: SongCompositionData = {
      title: isEn ? 'Breaking Signal' : 'پژواک حقیقت',
      subtitle: isEn ? 'Rhythmic News Track' : 'قطعه ریتمیک خبری',
      language,
      genre,
      bpm,
      hookLine: isEn ? 'Every headline hides a human voice' : 'پشت هر تیتر خبر، صدای یک حقیقت هست',
      coverIdeaFa: 'طراحی کاور پرکنتراست تایپوگرافیک با نورپردازی دراماتیک استودیویی',
      sections: [
        {
          id: `sec_${Date.now()}_v1`,
          kind: 'verse1',
          label: SECTION_KIND_LABELS.verse1,
          speaker: 'Host',
          lines: isEn
            ? ['Cameras flash in the cold night air,', 'Truth stands tall while the screens all glare.']
            : ['از دل تیترهای سرد و خاموش امشب،', 'می‌رسه تا گوش شهر صدای بی‌تاب حقیقت.'],
        },
        {
          id: `sec_${Date.now()}_ch`,
          kind: 'chorus',
          label: SECTION_KIND_LABELS.chorus,
          speaker: isDuet ? 'Guest' : 'Host',
          lines: isEn
            ? ['Hear the rhythm of the story unfold,', 'Words of fire that will never grow old.']
            : ['این صدای واقعیت و بیداری ماست،', 'سطر به سطر این خبر، روایت فرداست.'],
        },
      ],
    };
    setComposition(template);
    setRawVocalAudio(null);
    setMasterMix(null);
    onNotify('✍️ قالب شعر دستی آماده شد؛ می‌توانید مصرع‌ها را مستقیم بنویسید و اجرا بگیرید.');
  };

  const handleComposeLyrics = async () => {
    const sourceText = newsInput.trim() || customNote.trim();
    if (!sourceText) {
      onNotify('ابتدا خبر را در باکس «ورودی خبر» وارد کنید یا ایده ترانه را در کادر دستور تکمیلی بنویسید.');
      return;
    }

    setIsComposingLyrics(true);
    try {
      const genreMeta = GENRE_OPTIONS.find((g) => g.value === genre) || GENRE_OPTIONS[0];
      const moodLabel = MOOD_ANGLES.find((m) => m.value === moodAngle)?.label || '';
      const memoryBlock = buildProjectMemoryBlock(projectMemory);
      const isDuet = vocalMode === 'duet_male_female' || vocalMode === 'duet_female_male';
      const targetLineCounts =
        lengthPreset === 'short'
          ? '3 short sections (verse1: 4 lines, chorus: 2-4 lines, outro: 2 lines)'
          : lengthPreset === 'full'
            ? '5 sections (intro: 2 lines, verse1: 4-6 lines, chorus: 4 lines, verse2: 4-6 lines, bridge: 2-4 lines)'
            : '4 sections (verse1: 4 lines, chorus: 4 lines, verse2: 4 lines, outro: 2 lines)';

      const langDirective =
        language === 'en'
          ? 'Write ALL lyrics lines, title, subtitle, and hookLine STRICTLY in rhythmic, natural, punchy English with tight rhymes (AABB or ABAB) tailored for spoken-word/rap meter. Keep coverIdeaFa in Persian.'
          : 'همه مصرع‌های ترانه، عنوان، زیرعنوان و هوک اصلی را منحصراً به فارسی روان، آهنگین، قافیه‌دار و کوبنده (با وزن طبیعی رپ یا شعر معاصر فارسی و علامت‌گذاری دقیق ویرگول برای مکث اجرا) بنویس. از واژگان کتابی خشک یا پینگلیش بپرهیز. فقط coverIdeaFa به فارسی توضیحی باشد.';

      const prompt = `You are a master lyricist, rhythmic spoken-word poet, and news songwriter.
Analyze the following news input and transform its REAL facts, emotions, names, dates, and core message into an original, impactful rhythmic song/rap/spoken-word composition.

CRITICAL GROUNDING RULES:
- Rely ONLY on facts, events, names, and themes actually present in the input/context—never invent unstated incidents or fake claims.
- Do NOT write dry prose or news paragraphs! Every line in "lines" MUST be a concise, rhythmic, breathable lyrical bar (7 to 13 syllables/words per line) with natural end-rhymes and strong cadence at ${bpm} BPM.
- Preserve the active persona spirit (${activePersona.name}: ${activePersona.tone}) and anti-oppression / human-truth editorial integrity when relevant.
${memoryBlock}
Style & Angle:
- Genre: ${genreMeta.label} (${bpm} BPM)
- Narrative Angle: ${moodLabel}
- Vocal Arrangement: ${isDuet ? 'Dual-Voice Duet (Assign speaker="Host" for verses/intro/outro, and speaker="Guest" for chorus/bridge)' : 'Solo Performer (Assign speaker="Host" for all sections)'}
- Structure Target: ${targetLineCounts}
${customNote.trim() ? `- Special User Direction (HIGHEST PRIORITY): ${customNote.trim()}` : ''}

${langDirective}

Input News / Topic:
${sourceText}

Output STRICTLY valid JSON matching this schema:
{
  "title": "Short impactful track title",
  "subtitle": "Short 3-6 word genre/theme subtitle",
  "hookLine": "Strongest single memorable chorus line",
  "coverIdeaFa": "یک ایده کوتاه و جذاب فارسی برای کاور موزیک‌ویدئو در استودیو تصویر یا ویدیوساز",
  "sections": [
    {
      "kind": "verse1",
      "label": "ورس ۱",
      "speaker": "Host",
      "lines": ["line 1", "line 2", "line 3", "line 4"]
    }
  ]
}`;

      const parts: GeneratePart[] = [{ text: prompt }];
      if (useVisualContext && newsImageBase64) {
        parts.push({
          inlineData: {
            mimeType: newsImageMime || 'image/jpeg',
            data: newsImageBase64,
          },
        });
      }
      if (useVisualContext && newsVideoFrames.length > 0) {
        newsVideoFrames.slice(0, 3).forEach((b64) => {
          parts.push({
            inlineData: {
              mimeType: 'image/jpeg',
              data: b64,
            },
          });
        });
      }

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel || 'gemini-4-hydrogen',
        systemInstruction:
          'You are a creative bilingual (Persian & English) songwriter and rap lyricist. Output strictly valid JSON with tight rhythmic bars grounded in the source news.',
        parts,
        responseMimeType: 'application/json',
      });

      if (res.usage) {
        onRecordUsage(1, { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed }, 'gemini');
      } else {
        onRecordUsage(1, Math.max(400, Math.round((prompt.length + res.text.length) / 3)), 'gemini');
      }

      const parsed = safeParseAiJsonObject<any>(res.text);
      const rawSections = Array.isArray(parsed?.sections) ? parsed.sections : [];
      if (!rawSections.length) {
        throw new Error('هوش مصنوعی ساختار بخش‌های ترانه را برنگرداند؛ لطفاً دوباره امتحان کنید.');
      }

      const normalizedSections: SongLyricSection[] = rawSections
        .map((s: any, idx: number) => {
          const kindRaw = String(s?.kind || '').toLowerCase();
          const validKind: SongSectionKind = (
            ['intro', 'verse1', 'chorus', 'verse2', 'bridge', 'outro'].includes(kindRaw)
              ? kindRaw
              : idx === 0
                ? 'verse1'
                : idx === 1
                  ? 'chorus'
                  : 'verse2'
          ) as SongSectionKind;
          const lines = Array.isArray(s?.lines)
            ? s.lines.map((l: any) => String(l || '').trim()).filter(Boolean)
            : String(s?.text || '')
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean);
          const speaker: 'Host' | 'Guest' =
            isDuet && (s?.speaker === 'Guest' || validKind === 'chorus' || validKind === 'bridge') ? 'Guest' : 'Host';

          return {
            id: `sec_${Date.now()}_${idx}`,
            kind: validKind,
            label: String(s?.label || SECTION_KIND_LABELS[validKind]),
            speaker,
            lines,
          };
        })
        .filter((s: SongLyricSection) => s.lines.length > 0);

      if (!normalizedSections.length) {
        throw new Error('مصرعی در خروجی یافت نشد؛ دوباره تلاش کنید.');
      }

      setComposition({
        title: String(parsed?.title || (language === 'en' ? 'News Anthem' : 'ترانه خبر')).trim(),
        subtitle: String(parsed?.subtitle || genreMeta.label).trim(),
        language,
        genre,
        bpm,
        hookLine: String(parsed?.hookLine || normalizedSections[0].lines[0] || '').trim(),
        coverIdeaFa: String(parsed?.coverIdeaFa || '').trim(),
        sections: normalizedSections,
      });
      setRawVocalAudio(null);
      setMasterMix(null);
      onNotify('✅ ترانه موزون و قافیه‌دار از روی خبر سروده شد! اکنون می‌توانید آن را ویرایش یا یکجا اجرا کنید.');
    } catch (err: any) {
      onNotify(`خطا در سرایش ترانه: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsComposingLyrics(false);
    }
  };

  const updateSectionLines = (secId: string, rawText: string) => {
    if (!composition) return;
    const nextLines = rawText.split('\n');
    setComposition({
      ...composition,
      sections: composition.sections.map((s) => (s.id === secId ? { ...s, lines: nextLines } : s)),
    });
  };

  const toggleSectionSpeaker = (secId: string) => {
    if (!composition) return;
    setComposition({
      ...composition,
      sections: composition.sections.map((s) =>
        s.id === secId ? { ...s, speaker: s.speaker === 'Host' ? 'Guest' : 'Host' } : s
      ),
    });
  };

  const addCustomSection = (kind: SongSectionKind) => {
    if (!composition) return;
    const isDuet = vocalMode === 'duet_male_female' || vocalMode === 'duet_female_male';
    const nextSec: SongLyricSection = {
      id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind,
      label: SECTION_KIND_LABELS[kind],
      speaker: isDuet && (kind === 'chorus' || kind === 'bridge') ? 'Guest' : 'Host',
      lines: language === 'en' ? ['New rhythmic line here...'] : ['مصرع جدید خود را اینجا بنویسید...'],
    };
    setComposition({ ...composition, sections: [...composition.sections, nextSec] });
  };

  const removeSection = (secId: string) => {
    if (!composition || composition.sections.length <= 1) return;
    setComposition({
      ...composition,
      sections: composition.sections.filter((s) => s.id !== secId),
    });
  };

  const handleGenerateBeat = async (): Promise<SongBeatResult | null> => {
    setIsGeneratingBeat(true);
    try {
      const res = await callGenerateSongBeat({
        genre,
        rapStyle: genre === 'hiphop_rap' ? rapStyle : undefined,
        bpm,
        durationSec: estimatedDurationSec + 14,
      });
      setBeatTrack(res);
      const rapMetaLabel =
        genre === 'hiphop_rap'
          ? RAP_STYLE_OPTIONS.find((r) => r.value === rapStyle)?.label || ''
          : '';
      onMusicReady?.({
        id: Date.now(),
        label: `بیت ${rapMetaLabel || GENRE_OPTIONS.find((g) => g.value === genre)?.label || genre} (${res.bpm} BPM)`,
        dataUrl: res.audioDataUrl,
        base64: res.audioBase64,
        mimeType: res.mimeType,
        durationSec: res.durationSec,
      });
      onNotify(`🥁 بیت استودیویی ${res.bpm} BPM رایگان ساخته شد!`);
      return res;
    } catch (err: any) {
      onNotify(`خطا در ساخت بیت: ${err?.message || 'نامشخص'}`);
      return null;
    } finally {
      setIsGeneratingBeat(false);
    }
  };

  const handleUploadBeat = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const b64 = await blobToBase64(file);
      const mime = file.type || 'audio/mpeg';
      const uploaded: SongBeatResult = {
        audioDataUrl: `data:${mime};base64,${b64}`,
        audioBase64: b64,
        mimeType: mime,
        durationSec: 60,
        bpm,
        genre,
        modelUsed: `فایل بیت شخصی (${file.name})`,
      };
      setBeatTrack(uploaded);
      onMusicReady?.({
        id: Date.now(),
        label: `بیت شخصی (${file.name})`,
        dataUrl: uploaded.audioDataUrl,
        base64: b64,
        mimeType: mime,
      });
      onNotify(`📁 فایل بیت «${file.name}» بارگذاری شد و آماده میکس است.`);
    } catch (err: any) {
      onNotify(err?.message || 'خطا در خواندن فایل بیت.');
    }
  };

  const handleGenerateVocals = async (): Promise<{
    audioDataUrl: string;
    audioBase64: string;
    mimeType: string;
    modelUsed?: string;
  } | null> => {
    if (!composition || !composition.sections.length) {
      onNotify('ابتدا متن ترانه را از خبر بسازید یا با قالب دستی وارد کنید.');
      return null;
    }
    const payloadSections = composition.sections
      .map((s) => ({
        speaker: s.speaker,
        text: s.lines.map((l) => l.trim()).filter(Boolean).join('\n'),
      }))
      .filter((s) => s.text.length > 0);

    if (!payloadSections.length) {
      onNotify('متن تمام بخش‌ها خالی است.');
      return null;
    }

    setIsGeneratingVocals(true);
    try {
      const res = await callGenerateSongVocals({
        sections: payloadSections,
        language: composition.language,
        genre,
        deliveryStyle,
        vocalMode,
        primaryVoice,
        secondaryVoice,
      });

      if (res.usage) {
        onRecordUsage(1, { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed || 'gemini-3.8-flash-tts' }, 'gemini');
      } else {
        onRecordUsage(1, 500, 'gemini');
      }

      const dataUrl = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
      const nextVocal = {
        audioDataUrl: dataUrl,
        audioBase64: res.audioBase64,
        mimeType: res.mimeType || 'audio/wav',
        modelUsed: res.modelUsed,
      };
      setRawVocalAudio(nextVocal);
      onVoiceReady?.({
        id: Date.now(),
        label: `اجرای خام ترانه (${composition.title})`,
        dataUrl,
        base64: res.audioBase64,
        mimeType: res.mimeType || 'audio/wav',
      });
      onNotify('🎙️ اجرای صوتی خواننده با موفقیت تولید شد!');
      return nextVocal;
    } catch (err: any) {
      onNotify(`خطا در تولید اجرای صوتی: ${err?.message || 'نامشخص'}`);
      return null;
    } finally {
      setIsGeneratingVocals(false);
    }
  };

  const handleMixMaster = async (
    vocalOverride?: { audioBase64: string; mimeType: string } | null,
    beatOverride?: SongBeatResult | null
  ) => {
    const vocalSrc = vocalOverride || rawVocalAudio;
    const beatSrc = beatOverride || beatTrack;
    if (!vocalSrc?.audioBase64) {
      onNotify('ابتدا صدای اجرای ترانه را تولید کنید.');
      return null;
    }
    if (!beatSrc?.audioBase64) {
      onNotify('ابتدا بیت موسیقی را بسازید یا آپلود کنید.');
      return null;
    }

    setIsMixingMaster(true);
    try {
      const res = await callSongMasterMix({
        vocalBase64: vocalSrc.audioBase64,
        vocalMime: vocalSrc.mimeType,
        beatBase64: beatSrc.audioBase64,
        beatMime: beatSrc.mimeType,
        beatVolumePct,
        vocalSpeed,
        reverbPreset,
        duckStrength,
        introPadSec,
        outroPadSec: 1.8,
        outputFormat,
      });
      setMasterMix(res);
      onVoiceReady?.({
        id: Date.now(),
        label: `${composition?.title || 'ترانه خبری'} (میکس استودیویی)`,
        dataUrl: res.audioDataUrl,
        base64: res.audioBase64,
        mimeType: res.mimeType,
        durationSec: res.durationSec,
        isMixed: true,
      });
      onNotify(`🎚️ میکس استودیویی ترانه آماده شد (${res.durationSec.toFixed(1)} ثانیه)!`);
      return res;
    } catch (err: any) {
      onNotify(`خطا در میکس نهایی ترانه: ${err?.message || 'نامشخص'}`);
      return null;
    } finally {
      setIsMixingMaster(false);
    }
  };

  const handleRunFullSongPipeline = async () => {
    if (!composition) {
      onNotify('ابتدا دکمه «سرایش ترانه از خبر» را بزنید تا شعر آماده شود.');
      return;
    }
    setIsRunningFullPipeline(true);
    try {
      let activeBeat = beatTrack;
      const isUploadedCustomBeat = Boolean(activeBeat?.modelUsed?.startsWith('فایل بیت شخصی'));
      const beatStale =
        !activeBeat ||
        (!isUploadedCustomBeat &&
          (activeBeat.genre !== genre ||
            (genre === 'hiphop_rap' && activeBeat.rapStyle !== rapStyle) ||
            activeBeat.bpm !== bpm));
      if (beatStale) {
        activeBeat = await handleGenerateBeat();
        if (!activeBeat) return;
      }
      const activeVocal = await handleGenerateVocals();
      if (!activeVocal) return;
      await handleMixMaster(activeVocal, activeBeat);
    } finally {
      setIsRunningFullPipeline(false);
    }
  };

  const getPlainLyricsText = () => {
    if (!composition) return '';
    return composition.sections
      .map((s) => `[${s.label}]\n${s.lines.map((l) => l.trim()).filter(Boolean).join('\n')}`)
      .join('\n\n');
  };

  const downloadFile = (contentUrlOrText: string, filename: string, isText = false) => {
    const a = document.createElement('a');
    if (isText) {
      const blob = new Blob([contentUrlOrText], { type: 'text/plain;charset=utf-8' });
      a.href = URL.createObjectURL(blob);
    } else {
      a.href = contentUrlOrText;
    }
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleSendToKaraoke = () => {
    if (!masterMix || !composition) return;
    const srt = buildSongLyricsSrt(composition.sections, masterMix.durationSec, masterMix.introPadSec, 1.8);
    const track: SharedAudioTrack = {
      id: Date.now(),
      label: `${composition.title}.mp3`,
      dataUrl: masterMix.audioDataUrl,
      base64: masterMix.audioBase64,
      mimeType: masterMix.mimeType,
      durationSec: masterMix.durationSec,
      isMixed: true,
    };
    onSendSongToKaraoke(track, srt);
  };

  const handleSendToVideoMaker = () => {
    if (!masterMix || !composition) return;
    const track: SharedAudioTrack = {
      id: Date.now(),
      label: `${composition.title} (میکس ترانه)`,
      dataUrl: masterMix.audioDataUrl,
      base64: masterMix.audioBase64,
      mimeType: masterMix.mimeType,
      durationSec: masterMix.durationSec,
      isMixed: true,
    };
    const lyricsHint = composition.sections
      .flatMap((s) => s.lines)
      .filter(Boolean)
      .slice(0, 8)
      .join('\n');
    onSendMasterToVideoMaker(track, lyricsHint, composition.coverIdeaFa);
  };

  const isDuetSelected = vocalMode === 'duet_male_female' || vocalMode === 'duet_female_male';
  const primaryVoicesList =
    vocalMode === 'solo_male' || vocalMode === 'duet_male_female'
      ? SONG_VOICES.filter((v) => v.gender === 'male')
      : SONG_VOICES.filter((v) => v.gender === 'female');
  const secondaryVoicesList =
    vocalMode === 'duet_male_female'
      ? SONG_VOICES.filter((v) => v.gender === 'female')
      : SONG_VOICES.filter((v) => v.gender === 'male');

  return (
    <div className="song-studio-root">
      {/* Zone 1: Composition Controls */}
      <div className="song-studio-section-box">
        <div className="song-studio-bar-head">
          <div className="song-studio-title-block">
            <span className="song-studio-heading">۱. تنظیم سبک، زبان و خواننده‌های ترانه (۱۰۰٪ رایگان)</span>
            <span className="song-studio-meta">
              فارسی و انگلیسی · بیت ریتمیک رایگان + رپ خبری، دکلمه احساسی/حماسی و اجرای دوصدایی زن و مرد
            </span>
          </div>
          <div className="song-studio-actions-row">
            <button
              type="button"
              className="btn-copy"
              onClick={createEmptyTemplate}
              title="ایجاد کادر خالی برای نوشتن شعر دستی بدون مصرف توکن"
            >
              ✍️ نوشتن شعر دستی
            </button>
            <UndoRedoControls
              canUndo={songHistory.canUndo}
              canRedo={songHistory.canRedo}
              onUndo={songHistory.undo}
              onRedo={songHistory.redo}
              compact
            />
            <button
              type="button"
              className="btn-reset-prominent is-compact"
              onClick={() => handleResetPanel(true)}
            >
              🧹 ریست پنل
            </button>
          </div>
        </div>

        <div className="song-controls-grid">
          <label className="song-field">
            <span>🌐 زبان ترانه:</span>
            <select
              className="select-style"
              value={language}
              onChange={(e) => setLanguage(e.target.value as SongLanguage)}
            >
              <option value="fa">فارسی (ترانه، رپ و دکلمه فارسی)</option>
              <option value="en">انگلیسی (English Rap / Spoken Track)</option>
            </select>
          </label>

          <label className="song-field">
            <span>🥁 سبک موسیقی و بیت:</span>
            <select
              className="select-style"
              value={genre}
              onChange={(e) => handleGenreSelect(e.target.value as SongGenre)}
            >
              {GENRE_OPTIONS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label} ({g.defaultBpm} BPM)
                </option>
              ))}
            </select>
          </label>

          {genre === 'hiphop_rap' && (
            <label className="song-field">
              <span>🎛️ زیرسبک و گروو رپ:</span>
              <select
                className="select-style"
                value={rapStyle}
                onChange={(e) => handleRapStyleSelect(e.target.value as SongRapStyle)}
              >
                {RAP_STYLE_OPTIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="song-field">
            <span>🎭 زاویه و لحن روایت خبر:</span>
            <select
              className="select-style"
              value={moodAngle}
              onChange={(e) => setMoodAngle(e.target.value as SongMoodAngle)}
            >
              {MOOD_ANGLES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>

          <label className="song-field">
            <span>⏱️ ساختار و طول قطعه:</span>
            <select
              className="select-style"
              value={lengthPreset}
              onChange={(e) => setLengthPreset(e.target.value as SongLengthPreset)}
            >
              <option value="short">کوتاه و کوبنده (~۳۴ ثانیه · ویژه X/ریلز)</option>
              <option value="standard">استاندارد (~۵۲ ثانیه · ۲ ورس + کورس)</option>
              <option value="full">کامل (~۷۸ ثانیه · همراه با بریج و اوترو)</option>
            </select>
          </label>
        </div>

        <div className="song-controls-grid" style={{ marginTop: 8 }}>
          <label className="song-field">
            <span>🎤 ترکیب خواننده (زن / مرد / دوئت):</span>
            <select
              className="select-style"
              value={vocalMode}
              onChange={(e) => handleVocalModeChange(e.target.value as SongVocalMode)}
            >
              <option value="duet_male_female">👫 دوئت (ورس مرد + هم‌خوان زن)</option>
              <option value="duet_female_male">👫 دوئت (ورس زن + هم‌خوان مرد)</option>
              <option value="solo_male">👨 تک‌صدایی خواننده مرد</option>
              <option value="solo_female">👩 تک‌صدایی خواننده زن</option>
            </select>
          </label>

          <label className="song-field">
            <span>{isDuetSelected ? '🎙️ صدای خواننده اصلی (ورس):' : '🎙️ انتخاب صدا:'}</span>
            <select
              className="select-style"
              value={primaryVoice}
              onChange={(e) => setPrimaryVoice(e.target.value)}
            >
              {primaryVoicesList.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} — {v.desc}
                </option>
              ))}
            </select>
          </label>

          {isDuetSelected && (
            <label className="song-field">
              <span>🎶 صدای هم‌خوان (کورس / بریج):</span>
              <select
                className="select-style"
                value={secondaryVoice}
                onChange={(e) => setSecondaryVoice(e.target.value)}
              >
                {secondaryVoicesList.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} — {v.desc}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="song-field">
            <span>🔥 سبک اجرای خواننده (Delivery):</span>
            <select
              className="select-style"
              value={deliveryStyle}
              onChange={(e) => setDeliveryStyle(e.target.value as SongDeliveryStyle)}
            >
              <option value="rap_flow">رپ خبری و کوبنده (فلو سریع روی بیت)</option>
              <option value="epic_anthem">حماسی و سرودگونه (رسا و پرقدرت)</option>
              <option value="emotional_spoken">دکلمه احساسی و شاعرانه</option>
              <option value="rhythmic_pop">اجرای موزون و پرانرژی پاپ</option>
            </select>
          </label>
        </div>

        <div className="song-prompt-row">
          <input
            type="text"
            className="select-style song-custom-note-input"
            placeholder="دستور خاص یا ایده اضافی (اختیاری) — مثلاً: تأکید روی نام شهر/شخص، قافیه‌های تندتر یا ذکر جمله کلیدی خبر..."
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
          />
          {(newsImageBase64 || newsVideoFrames.length > 0) && (
            <label className="song-visual-check">
              <input
                type="checkbox"
                checked={useVisualContext}
                onChange={(e) => setUseVisualContext(e.target.checked)}
              />
              <span>لحاظ کردن تصویر/فریم پیوست خبر</span>
            </label>
          )}
          <button
            type="button"
            className="btn-run song-compose-cta"
            disabled={isComposingLyrics}
            onClick={handleComposeLyrics}
          >
            {isComposingLyrics ? '⏳ در حال تحلیل خبر و سرایش ترانه...' : '✨ تحلیل خبر و سرایش ترانه'}
          </button>
        </div>
      </div>

      {/* Zone 2: Lyrics Workshop */}
      {composition ? (
        <div className="song-studio-section-box">
          <div className="song-studio-bar-head">
            <div className="song-studio-title-block">
              <input
                type="text"
                className="song-title-input"
                value={composition.title}
                onChange={(e) => setComposition({ ...composition, title: e.target.value })}
                aria-label="عنوان ترانه"
              />
              <span className="song-studio-meta">
                {composition.subtitle} · {composition.language === 'fa' ? 'فارسی' : 'English'} · {bpm} BPM
              </span>
            </div>

            <div className="song-studio-actions-row">
              <button
                type="button"
                className="btn-copy"
                onClick={() => {
                  navigator.clipboard.writeText(`${composition.title}\n\n${getPlainLyricsText()}`);
                  onNotify('📋 متن کامل ترانه کپی شد.');
                }}
              >
                📋 کپی شعر
              </button>
              <button
                type="button"
                className="btn-copy"
                onClick={() => downloadFile(`${composition.title}\n\n${getPlainLyricsText()}`, `lyrics_${Date.now()}.txt`, true)}
              >
                💾 ذخیره متن (.txt)
              </button>
              <button
                type="button"
                className="btn-copy"
                onClick={() => {
                  onSendToTts(composition.sections.flatMap((s) => s.lines).join('\n'));
                  onNotify('متن ترانه به استودیوی تبدیل متن به گفتار ارسال شد.');
                }}
              >
                🎙️ ارسال متن به گوینده
              </button>
              <button
                type="button"
                className="btn-rewrite"
                disabled={isComposingLyrics}
                onClick={handleComposeLyrics}
              >
                🔄 سرایش مجدد
              </button>
            </div>
          </div>

          {composition.hookLine && (
            <div className="song-hook-banner">
              <strong>بند طلایی (Hook):</strong> {composition.hookLine}
              {composition.coverIdeaFa ? ` · ایده کاور: ${composition.coverIdeaFa}` : ''}
            </div>
          )}

          <div className="song-sections-grid">
            {composition.sections.map((sec) => (
              <div key={sec.id} className="song-lyric-card">
                <div className="song-lyric-card-head">
                  <span className="song-lyric-kind-label">{sec.label}</span>
                  <div className="song-studio-actions-row">
                    {isDuetSelected && (
                      <button
                        type="button"
                        className={`btn-song-speaker ${sec.speaker === 'Guest' ? 'is-guest' : 'is-host'}`}
                        onClick={() => toggleSectionSpeaker(sec.id)}
                        title="تغییر خواننده این بخش بین خواننده اول و هم‌خوان"
                      >
                        {sec.speaker === 'Guest' ? '🎶 هم‌خوان (دوم)' : '🎙️ خواننده اول'}
                      </button>
                    )}
                    {composition.sections.length > 1 && (
                      <button
                        type="button"
                        className="btn-copy"
                        style={{ padding: '2px 7px' }}
                        onClick={() => removeSection(sec.id)}
                        title="حذف این بخش"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={Math.max(3, Math.min(8, sec.lines.length + 1))}
                  className="song-lyric-textarea"
                  dir={composition.language === 'en' ? 'ltr' : 'rtl'}
                  value={sec.lines.join('\n')}
                  onChange={(e) => updateSectionLines(sec.id, e.target.value)}
                />
              </div>
            ))}
          </div>

          <div className="song-add-section-row">
            <span className="song-studio-meta">افزودن بخش جدید:</span>
            {(['verse1', 'chorus', 'bridge', 'outro'] as SongSectionKind[]).map((k) => (
              <button
                key={k}
                type="button"
                className="btn-copy"
                onClick={() => addCustomSection(k)}
              >
                + {SECTION_KIND_LABELS[k]}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="song-empty-state">
          <p>
            متن خبر را در بخش «ورودی خبر» آماده کنید و دکمه <strong>«✨ تحلیل خبر و سرایش ترانه»</strong> را بزنید (یا از دکمه <strong>«✍️ نوشتن شعر دستی»</strong> برای تایپ شعر دلخواه استفاده کنید).
          </p>
        </div>
      )}

      {/* Zone 3: Free Beat + Vocal Performance + Studio Master Mix */}
      <div className="song-studio-section-box">
        <div className="song-studio-bar-head">
          <div className="song-studio-title-block">
            <span className="song-studio-heading">۲. ساخت بیت اختصاصی، اجرا و میکس استودیویی</span>
            <span className="song-studio-meta">
              همه ابزارهای ساخت بیت، خوانش ریتمیک، اکو و میکس یکپارچه بدون هزینه روی سرور اجرا می‌شوند
            </span>
          </div>

          <div className="song-studio-actions-row">
            <input
              ref={beatUploadRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg"
              style={{ display: 'none' }}
              onChange={handleUploadBeat}
            />
            <button
              type="button"
              className="btn-copy"
              onClick={() => beatUploadRef.current?.click()}
            >
              📁 آپلود بیت آماده (MP3/WAV)
            </button>
          </div>
        </div>

        <div className="song-mixer-grid">
          <label className="song-field">
            <span>🥁 تمپوی بیت (سرعت ضرب: {bpm} BPM):</span>
            <input
              type="range"
              min={68}
              max={132}
              step={2}
              value={bpm}
              onChange={(e) => setBpm(parseInt(e.target.value, 10))}
            />
          </label>

          <label className="song-field">
            <span>⚡ سرعت فلو و خوانش ({vocalSpeed.toFixed(2)}x):</span>
            <input
              type="range"
              min={0.86}
              max={1.24}
              step={0.02}
              value={vocalSpeed}
              onChange={(e) => setVocalSpeed(parseFloat(e.target.value))}
            />
          </label>

          <label className="song-field">
            <span>🔊 بلندی بیت زیر صدا ({beatVolumePct}%):</span>
            <input
              type="range"
              min={15}
              max={110}
              step={3}
              value={beatVolumePct}
              onChange={(e) => setBeatVolumePct(parseInt(e.target.value, 10))}
            />
          </label>

          <label className="song-field">
            <span>🎧 افکت فضای استودیویی صدا (Reverb):</span>
            <select
              className="select-style"
              value={reverbPreset}
              onChange={(e) => setReverbPreset(e.target.value as SongReverbPreset)}
            >
              <option value="dry">تمیز و خشک (Dry Vocal)</option>
              <option value="room">استودیوی استاندارد (Room Reverb)</option>
              <option value="concert">سالن و حماسی (Hall Echo)</option>
            </select>
          </label>

          <label className="song-field">
            <span>🎚️ شدت کاهش هوشمند بیت هنگام خواندن:</span>
            <select
              className="select-style"
              value={duckStrength}
              onChange={(e) => setDuckStrength(e.target.value as 'light' | 'medium' | 'strong')}
            >
              <option value="light">ملایم (بیت قوی و موسیقایی · پیشنهادی)</option>
              <option value="medium">متعادل (وضوح بیشتر کلام)</option>
              <option value="strong">قوی (مناسب دکلمه آرام)</option>
            </select>
          </label>

          <label className="song-field">
            <span>⏱️ مکث اینترو بیت قبل از ورود صدا ({introPadSec.toFixed(1)} ثانیه):</span>
            <input
              type="range"
              min={0}
              max={3.0}
              step={0.2}
              value={introPadSec}
              onChange={(e) => setIntroPadSec(parseFloat(e.target.value))}
            />
          </label>

          <label className="song-field">
            <span>💾 فرمت خروجی نهایی:</span>
            <select
              className="select-style"
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value as 'mp3' | 'wav')}
            >
              <option value="mp3">MP3 استریو (192kbps)</option>
              <option value="wav">WAV استودیویی بدون افت</option>
            </select>
          </label>
        </div>

        <div className="song-pipeline-actions">
          <button
            type="button"
            className="btn-run song-master-cta"
            disabled={!composition || isRunningFullPipeline || isGeneratingBeat || isGeneratingVocals || isMixingMaster}
            onClick={handleRunFullSongPipeline}
          >
            {isRunningFullPipeline
              ? '⏳ در حال ساخت کامل بیت، اجرا و میکس...'
              : '🚀 ساخت یک‌کلیکی ترانه کامل (اجرا + بیت + میکس نهایی)'}
          </button>

          <button
            type="button"
            className="btn-single-run"
            disabled={isGeneratingBeat || isRunningFullPipeline}
            onClick={handleGenerateBeat}
          >
            {isGeneratingBeat ? '⏳ در حال ساخت بیت...' : '🥁 فقط ساخت/تغییر بیت رایگان'}
          </button>

          <button
            type="button"
            className="btn-single-run"
            disabled={!composition || isGeneratingVocals || isRunningFullPipeline}
            onClick={handleGenerateVocals}
          >
            {isGeneratingVocals ? '⏳ در حال ضبط اجرا...' : '🎙️ فقط ضبط صدای خواننده'}
          </button>

          <button
            type="button"
            className="btn-single-run"
            disabled={!rawVocalAudio || !beatTrack || isMixingMaster || isRunningFullPipeline}
            onClick={() => handleMixMaster()}
            title="اعمال تنظیمات جدید ولوم، سرعت یا اکو بدون تولید مجدد صدا"
          >
            {isMixingMaster ? '⏳ در حال میکس...' : '🎚️ میکس مجدد صدا و بیت'}
          </button>
        </div>

        {/* Individual Tracks Preview */}
        {(beatTrack || rawVocalAudio) && (
          <div className="song-subtracks-grid">
            {beatTrack && (
              <div className="song-audio-card">
                <div className="song-audio-card-head">
                  <span>🥁 بیت پایه ({beatTrack.modelUsed})</span>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => downloadFile(beatTrack.audioDataUrl, `song_beat_${bpm}bpm.mp3`)}
                  >
                    📥 دانلود بیت
                  </button>
                </div>
                <audio src={beatTrack.audioDataUrl} controls style={{ width: '100%', height: 34 }} />
              </div>
            )}

            {rawVocalAudio && (
              <div className="song-audio-card">
                <div className="song-audio-card-head">
                  <span>🎙️ صدای خام اجرا (آکاپلا)</span>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => downloadFile(rawVocalAudio.audioDataUrl, `song_vocals_${Date.now()}.wav`)}
                  >
                    📥 دانلود آکاپلا
                  </button>
                </div>
                <audio src={rawVocalAudio.audioDataUrl} controls style={{ width: '100%', height: 34 }} />
              </div>
            )}
          </div>
        )}

        {/* Mastered Final Song Output + Cross-Panel Connections */}
        {masterMix && (
          <div className="song-master-output-card">
            <div className="song-audio-card-head" style={{ marginBottom: 8 }}>
              <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                ✅ قطعه نهایی آماده انتشار: {composition?.title || 'ترانه خبری'} ({masterMix.durationSec.toFixed(1)} ثانیه)
              </span>
              <div className="song-studio-actions-row">
                <button
                  type="button"
                  className="btn-download"
                  onClick={() =>
                    downloadFile(
                      masterMix.audioDataUrl,
                      `${(composition?.title || 'news_song').replace(/[^\w\u0600-\u06FF-]+/g, '_')}.${outputFormat}`
                    )
                  }
                >
                  📥 دانلود آهنگ نهایی ({outputFormat.toUpperCase()})
                </button>
                {composition && (
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() =>
                      downloadFile(
                        buildSongLyricsSrt(composition.sections, masterMix.durationSec, masterMix.introPadSec, 1.8),
                        `lyrics_${Date.now()}.srt`,
                        true
                      )
                    }
                  >
                    📄 دانلود زیرنویس همگام (.srt)
                  </button>
                )}
              </div>
            </div>

            <audio src={masterMix.audioDataUrl} controls style={{ width: '100%', height: 40 }} />

            <div className="song-export-integrations">
              <button
                type="button"
                className="btn-single-run song-export-btn-video"
                onClick={handleSendToVideoMaker}
              >
                🎥 ارسال آهنگ به ویدیوساز خودکار (ساخت موزیک‌ویدئو MP4)
              </button>
              <button
                type="button"
                className="btn-single-run song-export-btn-karaoke"
                onClick={handleSendToKaraoke}
              >
                🎞️ ارسال آهنگ و شعر زمان‌بندی‌شده به استودیو کارائوکه (زیرنویس شبرنگ)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
