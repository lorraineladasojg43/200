import React, { useEffect, useState } from 'react';
import {
  AiProvider,
  MultiPlatformPackData,
  PersonaConfig,
  ProjectMemory,
  TokenUsagePayload,
} from '../types/appTypes';
import {
  GeneratePart,
  buildProjectMemoryBlock,
  callAiGenerate,
  resolveInputContent,
  safeParseAiJsonObject,
} from '../utils/apiClient';
import { useSnapshotHistory } from '../utils/useUndoRedoState';
import { UndoRedoControls } from './UndoRedoControls';

interface MultiPlatformPackPanelProps {
  newsInput: string;
  newsImageBase64: string | null;
  newsImageMime: string;
  newsVideoFrames: string[];
  activePersona: PersonaConfig;
  projectMemory: ProjectMemory;
  activeModel: string;
  resetSignal?: number;
  onSendToTts: (text: string) => void;
  onSendToSubtitles: (text: string, platformLabel: string) => void;
  onRecordUsage: (prompts: number, usageOrTokens: number | TokenUsagePayload, providerOverride?: AiProvider) => void;
  onNotify: (msg: string) => void;
}

export const MultiPlatformPackPanel: React.FC<MultiPlatformPackPanelProps> = ({
  newsInput,
  newsImageBase64,
  newsImageMime,
  newsVideoFrames,
  activePersona,
  projectMemory,
  activeModel,
  resetSignal = 0,
  onSendToTts,
  onSendToSubtitles,
  onRecordUsage,
  onNotify,
}) => {
  const [pack, setPack] = useState<MultiPlatformPackData | null>(null);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [videoDurationHint, setVideoDurationHint] = useState<string>('۵ دقیقه تحلیلی');
  const [isYoutubeExpanded, setIsYoutubeExpanded] = useState<boolean>(false);

  const packHistory = useSnapshotHistory({
    snapshot: { pack, videoDurationHint },
    isEqual: (a, b) =>
      a.videoDurationHint === b.videoDurationHint &&
      JSON.stringify(a.pack) === JSON.stringify(b.pack),
    isImmediateChange: (a, b) =>
      Boolean(a.pack) !== Boolean(b.pack) || a.videoDurationHint !== b.videoDurationHint,
    applySnapshot: (snap) => {
      setPack(snap.pack);
      setVideoDurationHint(snap.videoDurationHint);
    },
  });

  useEffect(() => {
    if (resetSignal > 0) {
      setPack(null);
      setCopiedKey(null);
      setIsYoutubeExpanded(false);
    }
  }, [resetSignal]);

  const copyVal = (text: string, key: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
    });
  };

  const handleSendCleanToTts = (rawText: string, platformLabel: string) => {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      onNotify(`متنی برای خوانش در بخش ${platformLabel} وجود ندارد.`);
      return;
    }
    onSendToTts(trimmed);
    onNotify(`🎙️ متن ${platformLabel} به استودیو گوینده فارسی ارسال شد (ایموجی‌ها و هشتگ‌ها هنگام خوانش صوتی نادیده گرفته می‌شوند).`);
  };

  const handleSendToSubtitleStudio = (rawText: string, platformLabel: string) => {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      onNotify(`متنی برای تبدیل به زیرنویس در بخش ${platformLabel} وجود ندارد.`);
      return;
    }
    onSendToSubtitles(trimmed, platformLabel);
  };

  const handleGeneratePack = async () => {
    const raw = newsInput.trim();
    if (!raw && !newsImageBase64 && newsVideoFrames.length === 0) {
      onNotify('لطفاً ابتدا متن خبر، لینک، تصویر یا ویدیو را در «ورودی خبر» وارد کنید.');
      return;
    }

    setIsGenerating(true);
    try {
      const resolved = raw ? await resolveInputContent(raw) : 'تصویر یا ویدیوی ضمیمه‌شده';
      const memBlock = buildProjectMemoryBlock(projectMemory);
      const prompt = `You are a Senior Iranian Multi-Platform Social Media Editor & YouTube SEO Strategist.
Active Persona: ${activePersona.name} (Tone: ${activePersona.tone}, Vocab: ${activePersona.vocabularyStyle})
${memBlock}
Video Length Context for YouTube Chapters: ${videoDurationHint}

Task: From the strictly factual source below, generate a complete ready-to-publish Persian multi-platform package in ONE JSON object:
1. "xPost": High-impact, professional Persian X (Twitter) post (~230-260 chars): razor-sharp opening hook, dense factual punchline/takeaway, native Iranian X editorial cadence, and 1-2 focused hashtags at the very end.
2. "instagramCaption": Engaging Instagram Reels/Carousel caption in Persian: sharp hook line, clear story/takeaways with line breaks, save/share CTA, and 8-12 relevant hashtags.
3. "telegramPost": Clean, crisp Telegram channel news/analysis post in Persian: bold headline, 3-4 scannable bullet points, 2-line analytical takeaway, and topic hashtags.
4. "linkedinPost": Professional, insightful Persian LinkedIn post framing broader strategic/economic/human/policy significance with a thoughtful closing discussion prompt.
5. "youtubeTitles": Array of 5 distinct high-CTR yet strictly factual Persian YouTube video titles (mixing curiosity, analytical authority, and breaking-news clarity — never clickbait lies).
6. "youtubeDescription": Complete Persian YouTube description including a 2-paragraph SEO summary, realistic timestamped chapter markers (e.g., 00:00 مقدمه و اصل خبر ... adapted to ${videoDurationHint}), call-to-subscribe, and topic hashtags.
7. "youtubeTags": Single comma-separated string of 15-22 high-search Persian & bilingual YouTube tags/keywords.

CRITICAL RULE: Ground 100% of facts, names, dates, numbers, and quotes strictly in the provided source. Write natural fluent Iranian Persian.
Return STRICTLY valid JSON:
{"xPost":"...","instagramCaption":"...","telegramPost":"...","linkedinPost":"...","youtubeTitles":["1","2","3","4","5"],"youtubeDescription":"...","youtubeTags":"tag1, tag2, ..."}

Source Content:
${resolved}`;

      const parts: GeneratePart[] = [{ text: prompt }];
      if (newsImageBase64) {
        parts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
      }
      newsVideoFrames.slice(0, 3).forEach((b64) => {
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
      });

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeModel,
        responseMimeType: 'application/json',
        parts,
      });

      onRecordUsage(1, res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 1400, 'gemini');
      const parsed = safeParseAiJsonObject(res.text);
      setPack({
        xPost: String(parsed?.xPost || ''),
        instagramCaption: String(parsed?.instagramCaption || ''),
        telegramPost: String(parsed?.telegramPost || ''),
        linkedinPost: String(parsed?.linkedinPost || ''),
        youtubeTitles: Array.isArray(parsed?.youtubeTitles) ? parsed.youtubeTitles.map((t: any) => String(t)) : [],
        youtubeDescription: String(parsed?.youtubeDescription || ''),
        youtubeTags: String(parsed?.youtubeTags || ''),
      });
      setIsYoutubeExpanded(false);
      onNotify('✅ بسته کامل انتشار شبکه X، اینستاگرام، تلگرام، لینکدین و سئو یوتیوب آماده شد!');
    } catch (err: any) {
      onNotify(`خطا در تولید بسته انتشار: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const copyAllPack = () => {
    if (!pack) return;
    const combined = [
      '=== 𝕏 پست حرفه‌ای شبکه X ===\n' + pack.xPost,
      '=== 📸 کپشن اینستاگرام ===\n' + pack.instagramCaption,
      '=== ✈️ پست کانال تلگرام ===\n' + pack.telegramPost,
      '=== 💼 پست لینکدین ===\n' + pack.linkedinPost,
      '=== ▶️ ۵ عنوان پیشنهادی یوتیوب ===\n' + pack.youtubeTitles.map((t, i) => `${i + 1}. ${t}`).join('\n'),
      '=== 📝 دیسکریپشن زمان‌بندی‌شده یوتیوب ===\n' + pack.youtubeDescription,
      '=== 🏷️ تگ‌های سئو یوتیوب ===\n' + pack.youtubeTags,
    ].join('\n\n────────────────────────\n\n');
    copyVal(combined, 'all');
  };

  const renderCardActions = (rawText: string, copyKey: string, platformLabel: string) => (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
      <button
        type="button"
        className="btn-single-run"
        style={{ borderColor: '#c084fc', color: '#d8b4fe', fontSize: '0.7rem', padding: '3px 7px' }}
        onClick={(e) => {
          e.stopPropagation();
          handleSendCleanToTts(rawText, platformLabel);
        }}
        title="ارسال به استودیو گوینده فارسی (حذف خودکار ایموجی‌ها و هشتگ‌های انتهایی)"
      >
        🎙️ خوانش در TTS
      </button>
      <button
        type="button"
        className="btn-single-run"
        style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontSize: '0.7rem', padding: '3px 7px' }}
        onClick={(e) => {
          e.stopPropagation();
          handleSendToSubtitleStudio(rawText, platformLabel);
        }}
        title="تبدیل به زیرنویس زمان‌بندی‌شده و ارسال به پنل استودیو تدوین و زیرنویس"
      >
        💬 تبدیل به زیرنویس
      </button>
      <button
        type="button"
        className="btn-copy"
        style={{ fontSize: '0.7rem', padding: '3px 7px' }}
        onClick={(e) => {
          e.stopPropagation();
          copyVal(rawText, copyKey);
        }}
      >
        {copiedKey === copyKey ? '✅ کپی شد' : '📋 کپی'}
      </button>
    </div>
  );

  return (
    <div className="multi-pack-wrap">
      <div className="card-header-flex" style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn-run"
            disabled={isGenerating}
            style={{ background: 'linear-gradient(135deg, #0ea5e9, #10b981)' }}
            onClick={handleGeneratePack}
          >
            {isGenerating
              ? '⏳ در حال ساخت بسته X + اینستاگرام + تلگرام + لینکدین + یوتیوب...'
              : '📦 تولید یک‌کلیکی بسته کامل همه شبکه‌ها + سئو یوتیوب'}
          </button>
          <label style={{ fontSize: '0.75rem', color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>⏱️ قالب زمان‌بندی یوتیوب:</span>
            <select
              className="select-mini"
              value={videoDurationHint}
              onChange={(e) => setVideoDurationHint(e.target.value)}
            >
              <option value="۶۰ ثانیه شورتس / ریلز">شورتس / ریلز ۶۰ ثانیه</option>
              <option value="۵ دقیقه تحلیلی">ویدیوی ۵ دقیقه‌ای</option>
              <option value="۱۲ دقیقه گزارش جامع">گزارش جامع ۱۲+ دقیقه</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {pack && (
            <button type="button" className="btn-single-run" onClick={copyAllPack}>
              {copiedKey === 'all' ? '✅ همه کپی شدند' : '📋 کپی یکجای کل بسته'}
            </button>
          )}
          <UndoRedoControls
            canUndo={packHistory.canUndo}
            canRedo={packHistory.canRedo}
            onUndo={packHistory.undo}
            onRedo={packHistory.redo}
            compact
          />
          <button
            type="button"
            className="btn-reset-prominent is-compact"
            onClick={() => {
              setPack(null);
              setCopiedKey(null);
              setIsYoutubeExpanded(false);
              setVideoDurationHint('۵ دقیقه تحلیلی');
              onNotify('🧹 پنل بسته انتشار همه شبکه‌ها ریست شد.');
            }}
            title="پاک‌سازی خروجی و تنظیمات این پنل"
          >
            🧹 ریست پنل
          </button>
        </div>
      </div>

      {!pack ? (
        <div className="multi-pack-empty">
          با یک کلیک برای خبر فعلی، پست حرفه‌ای <b>شبکه X</b>، کپشن آماده <b>اینستاگرام</b>، متن ساختاریافته <b>کانال تلگرام</b>، پست حرفه‌ای <b>لینکدین</b> و بسته کامل <b>سئو یوتیوب</b> ساخته می‌شود (با دکمه مستقیم ارسال به گوینده TTS و تبدیل به زیرنویس).
        </div>
      ) : (
        <div className="multi-pack-grid">
          {/* X / Twitter */}
          <div className="multi-pack-card">
            <div className="card-header-flex" style={{ marginBottom: 6, gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 'bold', color: '#e2e8f0', fontSize: '0.85rem' }}>
                𝕏 پست حرفه‌ای شبکه X
              </span>
              {renderCardActions(pack.xPost, 'x_post', 'پست X')}
            </div>
            <textarea
              rows={7}
              value={pack.xPost}
              onChange={(e) => setPack((p) => (p ? { ...p, xPost: e.target.value } : p))}
            />
          </div>

          {/* Instagram */}
          <div className="multi-pack-card">
            <div className="card-header-flex" style={{ marginBottom: 6, gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 'bold', color: '#f472b6', fontSize: '0.85rem' }}>
                📸 کپشن اینستاگرام (پست و ریلز)
              </span>
              {renderCardActions(pack.instagramCaption, 'ig', 'اینستاگرام')}
            </div>
            <textarea
              rows={7}
              value={pack.instagramCaption}
              onChange={(e) => setPack((p) => (p ? { ...p, instagramCaption: e.target.value } : p))}
            />
          </div>

          {/* Telegram */}
          <div className="multi-pack-card">
            <div className="card-header-flex" style={{ marginBottom: 6, gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 'bold', color: '#38bdf8', fontSize: '0.85rem' }}>
                ✈️ متن آماده کانال تلگرام
              </span>
              {renderCardActions(pack.telegramPost, 'tg', 'تلگرام')}
            </div>
            <textarea
              rows={7}
              value={pack.telegramPost}
              onChange={(e) => setPack((p) => (p ? { ...p, telegramPost: e.target.value } : p))}
            />
          </div>

          {/* LinkedIn */}
          <div className="multi-pack-card">
            <div className="card-header-flex" style={{ marginBottom: 6, gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 'bold', color: '#60a5fa', fontSize: '0.85rem' }}>
                💼 پست حرفه‌ای لینکدین
              </span>
              {renderCardActions(pack.linkedinPost, 'li', 'لینکدین')}
            </div>
            <textarea
              rows={7}
              value={pack.linkedinPost}
              onChange={(e) => setPack((p) => (p ? { ...p, linkedinPost: e.target.value } : p))}
            />
          </div>

          {/* YouTube SEO Pack (Collapsed by Default) */}
          <div className="multi-pack-card is-youtube">
            <div
              role="button"
              tabIndex={0}
              className="card-header-flex"
              style={{ marginBottom: isYoutubeExpanded ? 8 : 0, cursor: 'pointer', gap: 8, flexWrap: 'wrap' }}
              onClick={() => setIsYoutubeExpanded((v) => !v)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setIsYoutubeExpanded((v) => !v);
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 'bold', color: '#f87171', fontSize: '0.88rem' }}>
                  ▶️ بسته کامل سئو یوتیوب (عنوان‌ها + تایم‌استمپ + تگ)
                </span>
                <span style={{ fontSize: '0.71rem', color: '#94a3b8' }}>
                  ({pack.youtubeTitles.length.toLocaleString('fa-IR')} عنوان + دیسکریپشن + تگ)
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {renderCardActions(pack.youtubeDescription, 'yt_desc_hdr', 'دیسکریپشن یوتیوب')}
                <button
                  type="button"
                  className="btn-copy"
                  style={{ fontSize: '0.72rem', padding: '3px 8px', borderColor: '#f87171', color: '#fca5a5' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsYoutubeExpanded((v) => !v);
                  }}
                >
                  {isYoutubeExpanded ? '🔼 جمع کردن' : '◀ باز کردن جزئیات'}
                </button>
              </div>
            </div>

            {isYoutubeExpanded && (
              <>
                <div style={{ fontSize: '0.76rem', color: '#94a3b8', fontWeight: 'bold', marginBottom: 4 }}>
                  🎯 ۵ عنوان پربازدید پیشنهادی:
                </div>
                <div className="yt-titles-list">
                  {pack.youtubeTitles.map((title, idx) => (
                    <div key={idx} className="yt-title-row">
                      <span style={{ fontSize: '0.8rem', flex: 1 }}>{idx + 1}. {title}</span>
                      <button
                        type="button"
                        className="btn-copy"
                        onClick={() => copyVal(title, `yt_t_${idx}`)}
                      >
                        {copiedKey === `yt_t_${idx}` ? '✅' : '📋 کپی'}
                      </button>
                    </div>
                  ))}
                </div>

                <div className="card-header-flex" style={{ marginTop: 8, marginBottom: 4, gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.76rem', color: '#94a3b8', fontWeight: 'bold' }}>
                    ⏱️ دیسکریپشن سئو و زمان‌بندی (Timestamps):
                  </span>
                  {renderCardActions(pack.youtubeDescription, 'yt_desc', 'دیسکریپشن یوتیوب')}
                </div>
                <textarea
                  rows={5}
                  value={pack.youtubeDescription}
                  onChange={(e) => setPack((p) => (p ? { ...p, youtubeDescription: e.target.value } : p))}
                />

                <div className="card-header-flex" style={{ marginTop: 8, marginBottom: 4 }}>
                  <span style={{ fontSize: '0.76rem', color: '#94a3b8', fontWeight: 'bold' }}>
                    🏷️ تگ‌های سئو یوتیوب:
                  </span>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => copyVal(pack.youtubeTags, 'yt_tags')}
                  >
                    {copiedKey === 'yt_tags' ? '✅ کپی شد' : '📋 کپی تگ‌ها'}
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={pack.youtubeTags}
                  onChange={(e) => setPack((p) => (p ? { ...p, youtubeTags: e.target.value } : p))}
                />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

