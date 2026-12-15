import React, { useEffect, useRef, useState } from 'react';
import {
  AiProvider,
  ChatEngineProvider,
  PersonaConfig,
  TokenUsagePayload,
} from '../types/appTypes';
import {
  AiCapabilities,
  ChatAttachmentPayload,
  ChatSourceLink,
  ChatTurnPayload,
  callAiChat,
  fetchAiCapabilities,
} from '../utils/apiClient';
import { useSnapshotHistory } from '../utils/useUndoRedoState';
import { UndoRedoControls } from './UndoRedoControls';

type AttachmentKind = 'image' | 'pdf' | 'audio' | 'video' | 'text' | 'file';

interface ChatAttachmentItem extends ChatAttachmentPayload {
  id: string;
  kind: AttachmentKind;
  previewUrl?: string;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  providerUsed?: ChatEngineProvider;
  modelUsed?: string;
  imagePreviewUrl?: string;
  imageBase64?: string;
  imageMime?: string;
  attachments?: ChatAttachmentItem[];
  sources?: ChatSourceLink[];
  notice?: string;
  isError?: boolean;
  retryPromptText?: string;
}

type ChatRolePreset =
  | 'general'
  | 'news_analyst'
  | 'news_scriptwriter'
  | 'active_persona'
  | 'translator'
  | 'creative'
  | 'tech_code';

interface ChatModelOption {
  id: string;
  provider: ChatEngineProvider;
  groupLabel: string;
  model: string;
  label: string;
  supportsVision: boolean;
}

const CHAT_MODEL_OPTIONS: ChatModelOption[] = [
  {
    id: 'gemini:gemini-4-hydrogen',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (هوشمند و سریع • پیش‌فرض)',
    supportsVision: true,
  },
  {
    id: 'gemini:gemini-4-hydrogen-high',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-4-hydrogen-high',
    label: 'Gemini 4 Hydrogen Deep (تحلیل عمیق و استدلال)',
    supportsVision: true,
  },
  {
    id: 'gemini:gemini-3.5-flash',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash (سریع و پایدار)',
    supportsVision: true,
  },
  {
    id: 'gemini:gemini-flash-lite-latest',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-flash-lite-latest',
    label: 'Gemini Flash-Lite Latest (مدل سبک نسخه قبلی)',
    supportsVision: true,
  },
  {
    id: 'gemini:gemini-3.5-flash-lite',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (فوق‌سریع و سبک)',
    supportsVision: true,
  },
];

const EXTERNAL_AI_ENGINES: Array<{
  id: string;
  label: string;
  url: string;
  accentClass: string;
}> = [
  {
    id: 'copilot',
    label: '🪟 Copilot',
    url: 'https://copilot.microsoft.com/',
    accentClass: 'is-copilot',
  },
  {
    id: 'chatgpt',
    label: '🤖 ChatGPT',
    url: 'https://chatgpt.com/',
    accentClass: 'is-chatgpt',
  },
  {
    id: 'grok',
    label: '⚡ Grok',
    url: 'https://grok.com/',
    accentClass: 'is-grok',
  },
  {
    id: 'perplexity',
    label: '🔎 Perplexity',
    url: 'https://www.perplexity.ai/',
    accentClass: 'is-perplexity',
  },
];

const CHAT_ROLE_PRESETS: Array<{ value: ChatRolePreset; label: string }> = [
  { value: 'general', label: '🌐 دستیار آزاد همه‌کاره (هر موضوعی)' },
  { value: 'news_analyst', label: '📰 سردبیر، پژوهشگر و تحلیلگر خبر' },
  { value: 'news_scriptwriter', label: '🎬 سناریونویس خبری و تحلیلی' },
  { value: 'active_persona', label: '🎭 همسو با پرسونای اکانت فعال' },
  { value: 'translator', label: '🌍 مترجم و ویراستار حرفه‌ای فارسی' },
  { value: 'creative', label: '✍️ نویسنده، ایده‌پرداز و فیلم‌نامه‌نویس' },
  { value: 'tech_code', label: '💻 دستیار فنی، برنامه‌نویسی و فناوری' },
];

const STARTER_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: '💡 توضیح ساده یک موضوع',
    prompt: 'این موضوع را به زبان ساده، دقیق و ساختاریافته برای من توضیح بده: ',
  },
  {
    label: '🔍 تحلیل جامع یک رویداد',
    prompt: 'ابعاد، دلایل، پیامدها و سناریوهای پیش‌روی این موضوع را بی‌طرفانه و دقیق تحلیل کن: ',
  },
  {
    label: '✍️ ویرایش و ارتقای متن',
    prompt: 'متن زیر را از نظر نگارشی، وضوح و جذابیت بازنویسی حرفه‌ای کن:\n\n',
  },
  {
    label: '🎯 ایده‌پردازی محتوا',
    prompt: 'برای موضوع زیر ۵ ایده خلاقانه، زاویه دید تازه و تیتر جذاب پیشنهاد بده:\n\n',
  },
];

const CHAT_STORAGE_KEY = 'ai_free_chat_history_v1';

const PROVIDER_CAPABILITY_KEY: Record<ChatEngineProvider, keyof AiCapabilities> = {
  gemini: 'geminiAvailable',
  openai: 'openaiAvailable',
  anthropic: 'anthropicAvailable',
  xai: 'xaiAvailable',
  deepseek: 'deepseekAvailable',
};

const PROVIDER_SECRET_LABEL: Record<ChatEngineProvider, string> = {
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  xai: 'XAI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
};

interface AiChatPanelProps {
  newsInput: string;
  activePersona: PersonaConfig;
  activeModel: string;
  resetSignal?: number;
  onSendToNewsInput: (text: string) => void;
  onSendToTts: (text: string) => void;
  onRecordUsage: (
    prompts: number,
    usageOrTokens: number | TokenUsagePayload,
    providerOverride?: AiProvider
  ) => void;
  onNotify: (msg: string) => void;
  onMessagesCountChange?: (count: number) => void;
}

export const AiChatPanel: React.FC<AiChatPanelProps> = ({
  newsInput,
  activePersona,
  activeModel,
  resetSignal = 0,
  onSendToNewsInput,
  onSendToTts,
  onRecordUsage,
  onNotify,
  onMessagesCountChange,
}) => {
  const [messages, setMessages] = useState<ChatMessageItem[]>(() => {
    try {
      const raw = localStorage.getItem(CHAT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore invalid storage
    }
    return [];
  });

  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    const candidate = `gemini:${activeModel}`;
    return CHAT_MODEL_OPTIONS.some((o) => o.id === candidate) ? candidate : 'gemini:gemini-4-hydrogen';
  });
  const [rolePreset, setRolePreset] = useState<ChatRolePreset>('general');
  const [customSystemPrompt, setCustomSystemPrompt] = useState<string>('');
  const [showCustomSystem, setShowCustomSystem] = useState<boolean>(false);
  const [useWebSearch, setUseWebSearch] = useState<boolean>(false);

  const [inputText, setInputText] = useState<string>('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachmentItem[]>([]);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<AiCapabilities>({
    geminiAvailable: true,
    openaiAvailable: false,
    anthropicAvailable: false,
    xaiAvailable: false,
    deepseekAvailable: false,
  });

  const chatFeedRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const chatHistory = useSnapshotHistory({
    snapshot: { messages, inputText, rolePreset, customSystemPrompt, useWebSearch },
    isEqual: (a, b) =>
      a.inputText === b.inputText &&
      a.rolePreset === b.rolePreset &&
      a.customSystemPrompt === b.customSystemPrompt &&
      a.useWebSearch === b.useWebSearch &&
      a.messages.length === b.messages.length &&
      a.messages.every((m, idx) => m.id === b.messages[idx]?.id && m.text === b.messages[idx]?.text),
    isImmediateChange: (a, b) =>
      a.messages.length !== b.messages.length ||
      a.rolePreset !== b.rolePreset ||
      a.useWebSearch !== b.useWebSearch,
    applySnapshot: (snap) => {
      setMessages(snap.messages);
      setInputText(snap.inputText);
      setRolePreset(snap.rolePreset);
      setCustomSystemPrompt(snap.customSystemPrompt);
      setUseWebSearch(snap.useWebSearch);
    },
  });

  useEffect(() => {
    fetchAiCapabilities()
      .then((cap) => setCapabilities(cap))
      .catch(() => {});
  }, []);

  useEffect(() => {
    onMessagesCountChange?.(messages.length);
    try {
      const serializable = messages.slice(-40).map((m) => ({
        ...m,
        imageBase64: undefined,
        imagePreviewUrl: undefined,
        attachments: m.attachments?.map((att) => ({
          id: att.id,
          name: att.name,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          kind: att.kind,
        })),
      }));
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore storage quota errors
    }
  }, [messages, onMessagesCountChange]);

  useEffect(() => {
    const el = chatFeedRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isSending]);

  useEffect(() => {
    if (resetSignal > 0) {
      setMessages([]);
      setInputText('');
      setPendingAttachments([]);
      localStorage.removeItem(CHAT_STORAGE_KEY);
    }
  }, [resetSignal]);

  const currentModelOpt =
    CHAT_MODEL_OPTIONS.find((m) => m.id === selectedModelId) || CHAT_MODEL_OPTIONS[0];
  const isSelectedEngineReady = capabilities[PROVIDER_CAPABILITY_KEY[currentModelOpt.provider]];

  const buildChatSystemInstruction = (): string => {
    const baseLang =
      'Respond clearly, accurately, and naturally in the user’s language (defaulting to fluent Iranian Persian / فارسی when the user writes in Persian). Be genuinely helpful on ANY topic asked.';
    let presetInstruction = '';
    switch (rolePreset) {
      case 'news_analyst':
        presetInstruction =
          'You are an experienced news editor, researcher, and factual analyst. Distinguish verified facts from speculation, structure insights cleanly, and keep a balanced journalistic tone.';
        break;
      case 'news_scriptwriter':
        presetInstruction =
          'You are a senior news and analytical video/podcast scriptwriter (سناریونویس حرفه‌ای اخبار و تحلیل‌های تصویری و صوتی). Structure every script clearly with: 1) A sharp opening hook (قلاب ۳ تا ۵ ثانیه اول), 2) Time-coded or scene-by-scene segments separating spoken narration/voiceover (نریشن / گفتار گوینده), suggested visuals/B-roll (تصویر / پلان پیشنهادی), and on-screen titles/lower-thirds (متن روی تصویر), 3) Strictly grounded facts distinguished clearly from analytical commentary, and 4) A memorable closing takeaway. Adapt length and pacing to the user’s target format (X video, Reels, YouTube analysis, or news bulletin).';
        break;
      case 'active_persona':
        presetInstruction = `Adopt the active account persona when crafting responses: Name="${activePersona.name}", Audience="${activePersona.audience}", Tone="${activePersona.tone}", Vocabulary="${activePersona.vocabularyStyle}", Emotional Level="${activePersona.emotionalLevel}".`;
        break;
      case 'translator':
        presetInstruction =
          'You are an expert literary and journalistic translator and Persian editor. Deliver accurate, natural, well-punctuated Persian translations and refinements.';
        break;
      case 'creative':
        presetInstruction =
          'You are a creative writer, scriptwriter, and strategist. Offer original angles, vivid hooks, and well-crafted writing.';
        break;
      case 'tech_code':
        presetInstruction =
          'You are a senior software engineer and technical mentor. Give practical, accurate technical explanations and clean code when relevant.';
        break;
      case 'general':
      default:
        presetInstruction =
          'You are a knowledgeable, versatile AI assistant capable of answering questions, brainstorming, explaining concepts, summarizing texts, analyzing files and media, and solving problems across every domain.';
        break;
    }

    const custom = customSystemPrompt.trim();
    return custom
      ? `${baseLang}\n${presetInstruction}\nAdditional user instructions:\n${custom}`
      : `${baseLang}\n${presetInstruction}`;
  };

  const formatFileSize = (bytes: number): string => {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const inferMimeAndKind = (file: File): { mimeType: string; kind: AttachmentKind } => {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    let mime = (file.type || '').toLowerCase();

    if (!mime) {
      const extMimeMap: Record<string, string> = {
        pdf: 'application/pdf',
        mp3: 'audio/mpeg',
        wav: 'audio/wav',
        ogg: 'audio/ogg',
        m4a: 'audio/mp4',
        aac: 'audio/aac',
        flac: 'audio/flac',
        mp4: 'video/mp4',
        webm: 'video/webm',
        mov: 'video/quicktime',
        avi: 'video/avi',
        mkv: 'video/x-matroska',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
        gif: 'image/gif',
        txt: 'text/plain',
        md: 'text/markdown',
        csv: 'text/csv',
        json: 'application/json',
        xml: 'application/xml',
        html: 'text/html',
        htm: 'text/html',
        srt: 'text/plain',
        vtt: 'text/vtt',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
      mime = extMimeMap[ext] || 'application/octet-stream';
    }
    if (mime === 'audio/mp3') mime = 'audio/mpeg';

    const textExts = new Set([
      'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'html', 'htm',
      'srt', 'vtt', 'ass', 'sub', 'js', 'ts', 'tsx', 'jsx', 'py', 'css',
      'scss', 'yaml', 'yml', 'log', 'ini', 'sql', 'sh', 'bat', 'rtf', 'tex',
    ]);

    if (mime.startsWith('image/')) return { mimeType: mime, kind: 'image' };
    if (mime === 'application/pdf' || ext === 'pdf') return { mimeType: 'application/pdf', kind: 'pdf' };
    if (mime.startsWith('audio/')) return { mimeType: mime, kind: 'audio' };
    if (mime.startsWith('video/')) return { mimeType: mime, kind: 'video' };
    if (
      mime.startsWith('text/') ||
      mime === 'application/json' ||
      mime === 'application/xml' ||
      textExts.has(ext)
    ) {
      return { mimeType: mime, kind: 'text' };
    }
    return { mimeType: mime, kind: 'file' };
  };

  const getAttachmentIcon = (kind: AttachmentKind): string => {
    switch (kind) {
      case 'image':
        return '🖼️';
      case 'pdf':
        return '📕';
      case 'audio':
        return '🎵';
      case 'video':
        return '🎬';
      case 'text':
        return '📄';
      default:
        return '📎';
    }
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('خطا در خواندن فایل'));
      reader.readAsDataURL(file);
    });

  const handleFilesPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;

    const MAX_FILES = 5;
    const MAX_FILE_BYTES = 20 * 1024 * 1024;
    const availableSlots = MAX_FILES - pendingAttachments.length;
    if (availableSlots <= 0) {
      onNotify(`حداکثر ${MAX_FILES} فایل هم‌زمان در هر پیام قابل پیوست است.`);
      return;
    }

    const picked = fileList.slice(0, availableSlots);
    if (fileList.length > availableSlots) {
      onNotify(`تنها ${availableSlots} فایل اول اضافه شد (سقف ${MAX_FILES} فایل در هر پیام).`);
    }

    const added: ChatAttachmentItem[] = [];
    for (const file of picked) {
      if (file.size > MAX_FILE_BYTES) {
        onNotify(`فایل «${file.name}» بیشتر از ۲۰ مگابایت است و پیوست نشد.`);
        continue;
      }

      const { mimeType, kind } = inferMimeAndKind(file);
      const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      try {
        if (kind === 'text') {
          const textContent = await file.text();
          added.push({
            id,
            name: file.name,
            mimeType,
            sizeBytes: file.size,
            kind,
            textContent,
          });
        } else {
          const dataUrl = await readFileAsDataUrl(file);
          const commaIdx = dataUrl.indexOf(',');
          const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : '';
          if (!base64) continue;
          added.push({
            id,
            name: file.name,
            mimeType,
            sizeBytes: file.size,
            kind,
            base64,
            previewUrl: kind === 'image' ? dataUrl : undefined,
          });
        }
      } catch {
        onNotify(`خطا در خواندن فایل «${file.name}».`);
      }
    }

    if (added.length > 0) {
      setPendingAttachments((prev) => [...prev, ...added]);
    }
  };

  const sendMessageWithEngine = async (
    overrideText?: string,
    overrideModelOpt?: ChatModelOption,
    forceWebSearch?: boolean
  ) => {
    const targetOpt = overrideModelOpt || currentModelOpt;
    const trimmed = (overrideText !== undefined ? overrideText : inputText).trim();
    const filesToSend = overrideText !== undefined ? [] : pendingAttachments;

    if (!trimmed && filesToSend.length === 0) {
      onNotify('لطفاً پیام یا سوال خود را بنویسید (یا فایلی پیوست کنید).');
      return;
    }

    const nowTime = new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
    const promptText =
      trimmed ||
      (filesToSend.length === 1
        ? `فایل «${filesToSend[0].name}» را بررسی و تحلیل کن.`
        : 'فایل‌های پیوست‌شده را بررسی و تحلیل کن.');

    let nextHistory: ChatMessageItem[];
    if (overrideText !== undefined) {
      nextHistory = [
        ...messages.filter((m) => !m.isError),
        {
          id: `u_${Date.now()}`,
          role: 'user',
          text: promptText,
          time: nowTime,
        },
      ];
      setMessages(nextHistory);
    } else {
      const userMsg: ChatMessageItem = {
        id: `u_${Date.now()}`,
        role: 'user',
        text: promptText,
        time: nowTime,
        attachments: filesToSend.length > 0 ? filesToSend : undefined,
      };
      nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      setInputText('');
      setPendingAttachments([]);
    }

    setIsSending(true);

    try {
      const payloadMessages: ChatTurnPayload[] = nextHistory
        .filter((m) => !m.isError)
        .map((m) => ({
          role: m.role,
          text: m.text,
          imageBase64: m.imageBase64,
          imageMime: m.imageMime,
          attachments: m.attachments
            ?.filter((a) => a.base64 || a.textContent)
            .map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              sizeBytes: a.sizeBytes,
              base64: a.base64,
              textContent: a.textContent,
            })),
        }));

      const res = await callAiChat({
        provider: targetOpt.provider,
        model: targetOpt.model,
        systemInstruction: buildChatSystemInstruction(),
        messages: payloadMessages,
        useWebSearch: targetOpt.provider === 'gemini' ? Boolean(forceWebSearch || useWebSearch) : false,
      });

      if (res.providerUsed === 'gemini') {
        onRecordUsage(
          1,
          res.usage
            ? { ...res.usage, provider: res.providerUsed, modelUsed: res.modelUsed }
            : 350,
          res.providerUsed
        );
      }

      const assistantMsg: ChatMessageItem = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: res.text,
        time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
        providerUsed: res.providerUsed,
        modelUsed: res.modelUsed,
        sources: res.sources,
        notice: res.fallbackNotice,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      const errMsg: ChatMessageItem = {
        id: `e_${Date.now()}`,
        role: 'assistant',
        text: err?.message || 'خطا در دریافت پاسخ.',
        time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
        isError: true,
        retryPromptText: targetOpt.provider !== 'gemini' ? promptText : undefined,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsSending(false);
    }
  };

  const copySingleMsg = (id: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedMsgId(id);
      setTimeout(() => setCopiedMsgId((cur) => (cur === id ? null : cur)), 1500);
    });
  };

  const copyEntireTranscript = () => {
    if (messages.length === 0) {
      onNotify('گفت‌وگویی برای کپی وجود ندارد.');
      return;
    }
    const formatted = messages
      .map((m) => `${m.role === 'user' ? '👤 کاربر' : `🤖 ${m.modelUsed || 'هوش مصنوعی'}`} (${m.time}):\n${m.text}`)
      .join('\n\n────────────────\n\n');
    navigator.clipboard.writeText(formatted).then(() => {
      onNotify('کل متن گفت‌وگو در حافظه کپی شد.');
    });
  };

  const clearChat = () => {
    setMessages([]);
    setPendingAttachments([]);
    localStorage.removeItem(CHAT_STORAGE_KEY);
    onNotify('تاریخچه چت پاک شد.');
  };

  const bringNewsToChat = () => {
    const clean = newsInput.trim();
    if (!clean) {
      onNotify('«ورودی خبر» در بالا خالی است.');
      return;
    }
    setInputText((prev) =>
      prev.trim()
        ? `${prev.trim()}\n\nمتن خبر:\n${clean}`
        : `درباره این متن چه تحلیلی داری یا چطور می‌تونیم ازش استفاده کنیم؟\n\n${clean}`
    );
  };

  const quickWebFactCheckNews = () => {
    const clean = newsInput.trim();
    if (!clean) {
      onNotify('ابتدا متن یا موضوع خبر را در «ورودی خبر» بنویسید.');
      return;
    }
    if (currentModelOpt.provider === 'gemini') {
      setUseWebSearch(true);
    }
    const prompt = `با استفاده از جستجوی زنده وب، پیشینه این خبر، تاریخ‌های دقیق، آمار تکمیلی، واکنش‌های رسمی جدید و نکات نیازمند راستی‌آزمایی آن را به فارسی ساختاریافته و مستند پیدا کن:\n\n${clean}`;
    sendMessageWithEngine(prompt, undefined, true);
  };

  const handleExternalEngineLaunch = (engineLabel: string) => {
    const lastNonErrorMsg = [...messages].reverse().find((m) => !m.isError)?.text || '';
    const textToCopy = inputText.trim() || lastNonErrorMsg || newsInput.trim();
    if (textToCopy) {
      navigator.clipboard.writeText(textToCopy).then(
        () => onNotify(`متن پیام کپی شد و ${engineLabel} در تب جدید باز شد (فقط Paste کنید).`),
        () => onNotify(`${engineLabel} در تب جدید باز شد.`)
      );
    } else {
      onNotify(`${engineLabel} در تب جدید باز شد.`);
    }
  };

  const isOptionAvailable = (opt: ChatModelOption) =>
    capabilities[PROVIDER_CAPABILITY_KEY[opt.provider]];

  return (
    <div className="ai-chat-panel-wrap">
      {/* Controls Bar */}
      <div className="ai-chat-controls-bar">
        <div className="ai-chat-control-group">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <label className="ai-chat-label" htmlFor="aiChatModelSelect">
              🧠 موتور و مدل هوش مصنوعی:
            </label>
            <span
              className={`ai-chat-engine-status ${isSelectedEngineReady ? 'is-ready' : 'is-needs-key'}`}
              title={
                isSelectedEngineReady
                  ? 'این موتور به API متصل و آماده پاسخ‌گویی مستقیم است'
                  : `برای اتصال مستقیم این موتور، کلید ${PROVIDER_SECRET_LABEL[currentModelOpt.provider]} را در Settings > Secrets اضافه کنید`
              }
            >
              {isSelectedEngineReady
                ? '✅ آماده پاسخ مستقیم'
                : `🔑 نیازمند ${PROVIDER_SECRET_LABEL[currentModelOpt.provider]}`}
            </span>
          </div>
          <select
            id="aiChatModelSelect"
            className="select-style ai-chat-select"
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value)}
          >
            {CHAT_MODEL_OPTIONS.map((opt) => {
              const ready = isOptionAvailable(opt);
              return (
                <option key={opt.id} value={opt.id}>
                  {ready ? `✅ ${opt.label}` : `🔑 ${opt.label} (نیازمند کلید API)`}
                </option>
              );
            })}
          </select>
        </div>

        <div className="ai-chat-control-group">
          <label className="ai-chat-label" htmlFor="aiChatRoleSelect">
            🎭 نقش و سبک پاسخ‌دهی:
          </label>
          <select
            id="aiChatRoleSelect"
            className="select-style ai-chat-select"
            value={rolePreset}
            onChange={(e) => setRolePreset(e.target.value as ChatRolePreset)}
          >
            {CHAT_ROLE_PRESETS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>

        <div className="ai-chat-toolbar-btns">
          {currentModelOpt.provider === 'gemini' && (
            <label className="ai-chat-web-toggle" title="استفاده از جستجوی زنده گوگل برای موضوعات روز و بررسی لینک‌ها">
              <input
                type="checkbox"
                checked={useWebSearch}
                onChange={(e) => setUseWebSearch(e.target.checked)}
              />
              <span>🔍 جستجوی زنده وب</span>
            </label>
          )}
          <button
            type="button"
            className="btn-copy"
            onClick={() => setShowCustomSystem((v) => !v)}
          >
            ⚙️ دستورالعمل دلخواه
          </button>
          <button
            type="button"
            className="btn-single-run"
            onClick={bringNewsToChat}
            title="آوردن متن فعلی «ورودی خبر» به داخل کادر پیام چت"
          >
            📥 آوردن متن خبر
          </button>
          <button
            type="button"
            className="btn-single-run"
            style={{ borderColor: '#22d3ee', color: '#67e8f9' }}
            disabled={isSending}
            onClick={quickWebFactCheckNews}
            title="جستجوی زنده وب در چت برای پیدا کردن سوابق، آمار و راستی‌آزمایی خبر فعلی"
          >
            🔎 پژوهش زنده وب خبر
          </button>
          <button
            type="button"
            className="btn-copy"
            onClick={copyEntireTranscript}
            disabled={messages.length === 0}
          >
            📋 کپی کل چت
          </button>
          <UndoRedoControls
            canUndo={chatHistory.canUndo}
            canRedo={chatHistory.canRedo}
            onUndo={chatHistory.undo}
            onRedo={chatHistory.redo}
            compact
          />
          <button
            type="button"
            className="btn-reset-prominent is-compact"
            onClick={clearChat}
            disabled={messages.length === 0 && pendingAttachments.length === 0}
          >
            🧹 ریست پنل
          </button>
        </div>
      </div>

      {showCustomSystem && (
        <div className="ai-chat-system-box">
          <label style={{ fontSize: '0.76rem', color: '#fdba74', fontWeight: 700, display: 'block', marginBottom: 4 }}>
            دستورالعمل اختصاصی برای هوش مصنوعی در این چت (اختیاری):
          </label>
          <textarea
            className="ai-chat-system-textarea"
            rows={2}
            placeholder="مثلاً: همیشه پاسخ‌ها را با مثال عملی و جمع‌بندی بولت‌پوینت بده..."
            value={customSystemPrompt}
            onChange={(e) => setCustomSystemPrompt(e.target.value)}
          />
        </div>
      )}

      {/* Messages Feed */}
      <div ref={chatFeedRef} className="ai-chat-messages">
        {messages.length === 0 ? (
          <div className="ai-chat-empty-state">
            <div className="ai-chat-empty-title">
              💬 محیط گفت‌وگوی آزاد با جمینای
            </div>
            <p className="ai-chat-empty-desc">
              درباره هر موضوعی بپرسید و مدل دلخواه جمینای را از منوی بالا انتخاب کنید؛ همچنین از نوار پایین می‌توانید پیام را با یک کلیک به Copilot، ChatGPT، Grok یا Perplexity بفرستید.
            </p>
            <div className="ai-chat-starters">
              {STARTER_PROMPTS.map((sp) => (
                <button
                  key={sp.label}
                  type="button"
                  className="ai-chat-starter-btn"
                  onClick={() => setInputText(sp.prompt)}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`ai-chat-bubble ${msg.role === 'user' ? 'is-user' : 'is-assistant'} ${
                msg.isError ? 'is-error' : ''
              }`}
            >
              <div className="ai-chat-bubble-head">
                <span className="ai-chat-sender">
                  {msg.role === 'user' ? '👤 شما' : `🤖 ${msg.modelUsed || 'هوش مصنوعی'}`}
                </span>
                <span className="ai-chat-time">{msg.time}</span>
              </div>

              {msg.notice && <div className="ai-chat-notice">ℹ️ {msg.notice}</div>}

              {msg.imagePreviewUrl && (
                <div style={{ marginBottom: 8 }}>
                  <img
                    src={msg.imagePreviewUrl}
                    alt="تصویر پیوست‌شده"
                    style={{ maxHeight: 160, maxWidth: '100%', borderRadius: 6, border: '1px solid #334155' }}
                  />
                </div>
              )}

              {msg.attachments && msg.attachments.length > 0 && (
                <div className="ai-chat-msg-attachments">
                  {msg.attachments.map((att) =>
                    att.previewUrl ? (
                      <img
                        key={att.id}
                        src={att.previewUrl}
                        alt={att.name}
                        style={{ maxHeight: 160, maxWidth: '100%', borderRadius: 6, border: '1px solid #334155' }}
                      />
                    ) : (
                      <div key={att.id} className="ai-chat-file-chip">
                        <span>{getAttachmentIcon(att.kind)}</span>
                        <span className="ai-chat-file-chip-name" dir="auto">{att.name}</span>
                        {att.sizeBytes ? (
                          <span className="ai-chat-file-chip-size" dir="ltr">
                            {formatFileSize(att.sizeBytes)}
                          </span>
                        ) : null}
                      </div>
                    )
                  )}
                </div>
              )}

              <div className="ai-chat-bubble-body">{msg.text}</div>

              {msg.isError && msg.retryPromptText && (
                <div className="ai-chat-msg-actions">
                  <button
                    type="button"
                    className="btn-single-run"
                    disabled={isSending}
                    onClick={() => {
                      setSelectedModelId('gemini:gemini-4-hydrogen');
                      sendMessageWithEngine(msg.retryPromptText, CHAT_MODEL_OPTIONS[0]);
                    }}
                  >
                    ⚡ پرسیدن همین سوال با Gemini 4
                  </button>
                </div>
              )}

              {msg.sources && msg.sources.length > 0 && (
                <div className="ai-chat-sources">
                  <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 700 }}>🔗 منابع وب:</span>
                  {msg.sources.map((src, idx) => (
                    <a
                      key={`${msg.id}_src_${idx}`}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ai-chat-source-link"
                    >
                      {src.title || src.uri}
                    </a>
                  ))}
                </div>
              )}

              {msg.role === 'assistant' && !msg.isError && (
                <div className="ai-chat-msg-actions">
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => copySingleMsg(msg.id, msg.text)}
                  >
                    {copiedMsgId === msg.id ? '✅ کپی شد' : '📋 کپی پاسخ'}
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    onClick={() => onSendToNewsInput(msg.text)}
                  >
                    📝 ارسال به ورودی خبر
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    style={{ borderColor: '#c084fc', color: '#d8b4fe' }}
                    onClick={() => onSendToTts(msg.text)}
                  >
                    🎙️ خوانش در استودیوی صدا
                  </button>
                </div>
              )}
            </div>
          ))
        )}

        {isSending && (
          <div className="ai-chat-bubble is-assistant ai-chat-loading">
            ⏳ در حال ارتباط با {currentModelOpt.label} و آماده‌سازی پاسخ...
          </div>
        )}
      </div>

      {/* Pending Attachments Preview */}
      {pendingAttachments.length > 0 && (
        <div className="ai-chat-attachment-preview">
          <div className="ai-chat-attachment-list">
            {pendingAttachments.map((att) => (
              <div key={att.id} className="ai-chat-pending-item">
                {att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    style={{ height: 34, width: 34, objectFit: 'cover', borderRadius: 4, border: '1px solid #475569' }}
                  />
                ) : (
                  <span style={{ fontSize: '1.1rem' }}>{getAttachmentIcon(att.kind)}</span>
                )}
                <div className="ai-chat-pending-meta">
                  <span className="ai-chat-pending-name" dir="auto">{att.name}</span>
                  <span className="ai-chat-pending-size" dir="ltr">{formatFileSize(att.sizeBytes || 0)}</span>
                </div>
                <button
                  type="button"
                  className="ai-chat-pending-remove"
                  title="حذف فایل"
                  onClick={() => setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          {pendingAttachments.length > 1 && (
            <button
              type="button"
              className="btn-copy"
              style={{ background: '#ef4444', color: '#fff', flexShrink: 0 }}
              onClick={() => setPendingAttachments([])}
            >
              ❌ حذف همه
            </button>
          )}
        </div>
      )}

      {/* Composer */}
      <div className="ai-chat-composer">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={handleFilesPick}
        />
        <textarea
          className="ai-chat-textarea"
          rows={2}
          placeholder="پیام یا سوال خود را بنویسید یا هر فایلی (تصویر، PDF، صوت، ویدیو، زیرنویس، ورد یا متن) پیوست کنید... (Enter برای ارسال · Shift+Enter برای خط جدید)"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (!isSending) sendMessageWithEngine();
            }
          }}
        />
        <div className="ai-chat-composer-actions">
          <button
            type="button"
            className="btn-copy"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            title="پیوست هر نوع فایل (تصویر، PDF، صوت، ویدیو، ورد، متن، کد و زیرنویس)"
          >
            📎 پیوست فایل
          </button>
          <button
            type="button"
            className="btn-single-run ai-chat-send-btn"
            disabled={isSending}
            onClick={() => sendMessageWithEngine()}
          >
            {isSending ? '⏳ در حال ارسال...' : '🚀 ارسال پیام'}
          </button>
        </div>
      </div>

      {/* Quick External AI Web Engines Launch Bar (Copilot, ChatGPT, Claude, Grok, Perplexity, DeepSeek) */}
      <div className="ai-chat-external-bar">
        <span className="ai-chat-ext-title">
          🌐 کپی خودکار پیام و ادامه مستقیم در سایت هوش مصنوعی دیگر (رایگان / بدون کلید API):
        </span>
        <div className="ai-chat-ext-links">
          {EXTERNAL_AI_ENGINES.map((eng) => (
            <a
              key={eng.id}
              href={eng.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`ai-chat-ext-link ${eng.accentClass}`}
              onClick={() => handleExternalEngineLaunch(eng.label)}
              title={`کپی پیام فعلی و باز کردن ${eng.label} در تب جدید`}
            >
              {eng.label} ↗
            </a>
          ))}
        </div>
      </div>
    </div>
  );
};
