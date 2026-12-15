import React, { useEffect, useRef, useState } from 'react';
import {
  MusicMood,
  SharedAudioTrack,
} from '../types/appTypes';
import {
  blobToBase64,
  callAiGenerateMusic,
  callAudioAutoDuckMix,
  encodeWavFromAudioBuffer,
} from '../utils/apiClient';

interface MusicBedMixerCardProps {
  voiceAudioBuffer?: AudioBuffer | null;
  voiceLabel?: string;
  newsImageBase64?: string | null;
  newsImageMime?: string;
  resetSignal?: number;
  onMusicReady?: (track: SharedAudioTrack | null) => void;
  onSendMusicToVideoMaker?: (track: SharedAudioTrack) => void;
  onSendMixedAudioToVideoMaker?: (track: SharedAudioTrack) => void;
  onOpenVideoMaker?: () => void;
  onNotify: (msg: string) => void;
}

const MUSIC_MOODS: Array<{ value: MusicMood; label: string; hint: string }> = [
  { value: 'news', label: '📺 خبر فوری و استودیویی', hint: 'ریتم مدرن و جدی ویژه خبر' },
  { value: 'epic', label: '🎬 حماسی و سینمایی', hint: 'سازهای ارکسترال پرقدرت' },
  { value: 'documentary', label: '🕵️ مستند و تحلیلی', hint: 'فضای پژوهشی و دقیق' },
  { value: 'emotional', label: '💙 احساسی و روایت انسانی', hint: 'پیانو و زهی گرم و همدلانه' },
  { value: 'calm', label: '🎧 آرام و پادکستی', hint: 'پس‌زمینه نرم بدون حواس‌پرتی' },
  { value: 'suspense', label: '⚡ تنش و افشاگری سیاسی', hint: 'ضربان تعلیق‌آور ملایم' },
  { value: 'custom', label: '✍️ توصیف دلخواه', hint: 'حس‌وحال سفارشی شما' },
];

export const MusicBedMixerCard: React.FC<MusicBedMixerCardProps> = ({
  voiceAudioBuffer = null,
  voiceLabel = 'صدای گوینده',
  newsImageBase64 = null,
  newsImageMime = 'image/jpeg',
  resetSignal = 0,
  onMusicReady,
  onSendMusicToVideoMaker,
  onSendMixedAudioToVideoMaker,
  onOpenVideoMaker,
  onNotify,
}) => {
  const [mood, setMood] = useState<MusicMood>('news');
  const [durationMode, setDurationMode] = useState<'clip' | 'full'>('clip');
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const [useNewsImageContext, setUseNewsImageContext] = useState<boolean>(false);

  const [isGeneratingMusic, setIsGeneratingMusic] = useState<boolean>(false);
  const [musicTrack, setMusicTrack] = useState<SharedAudioTrack | null>(null);
  const [musicModelUsed, setMusicModelUsed] = useState<string>('');

  const [musicVolumePct, setMusicVolumePct] = useState<number>(22);
  const [duckStrength, setDuckStrength] = useState<'light' | 'medium' | 'strong'>('medium');
  const [mixOutputFormat, setMixOutputFormat] = useState<'mp3' | 'wav'>('mp3');
  const [isMixing, setIsMixing] = useState<boolean>(false);
  const [mixedResult, setMixedResult] = useState<{
    dataUrl: string;
    base64: string;
    mimeType: string;
    durationSec: number;
  } | null>(null);

  const customMusicInputRef = useRef<HTMLInputElement | null>(null);

  const resetMusicMixer = (showNotice = true) => {
    setMusicTrack(null);
    setMixedResult(null);
    setCustomPrompt('');
    setMusicModelUsed('');
    setMood('news');
    setDurationMode('clip');
    setUseNewsImageContext(false);
    setMusicVolumePct(22);
    setDuckStrength('medium');
    onMusicReady?.(null);
    if (showNotice) {
      onNotify('🧹 بخش موسیقی متن و میکس خودکار ریست شد.');
    }
  };

  useEffect(() => {
    if (resetSignal > 0) {
      resetMusicMixer(false);
    }
  }, [resetSignal]);

  const handleGenerateMusic = async () => {
    if (mood === 'custom' && !customPrompt.trim()) {
      onNotify('برای حالت سفارشی، حال‌وهوا یا سبک موسیقی را در کادر توصیف بنویسید.');
      return;
    }
    setIsGeneratingMusic(true);
    try {
      const res = await callAiGenerateMusic({
        mood,
        customPrompt: customPrompt.trim(),
        durationMode,
        referenceImageBase64: useNewsImageContext ? newsImageBase64 : undefined,
        referenceImageMime: useNewsImageContext ? newsImageMime : undefined,
      });
      const selectedLabel = MUSIC_MOODS.find((m) => m.value === mood)?.label || 'موسیقی متن';
      const nextTrack: SharedAudioTrack = {
        id: Date.now(),
        label: selectedLabel,
        dataUrl: res.audioDataUrl,
        base64: res.audioBase64,
        mimeType: res.mimeType || 'audio/mpeg',
      };
      setMusicTrack(nextTrack);
      onMusicReady?.(nextTrack);
      setMusicModelUsed(res.modelUsed);
      setMixedResult(null);
      onNotify('✅ موسیقی متن بی‌کلام ساخته شد و برای پخش، میکس و ارسال به ویدیوساز آماده است.');
    } catch (err: any) {
      onNotify(`خطا در ساخت موسیقی متن: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingMusic(false);
    }
  };

  const handleUploadCustomMusic = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const b64 = await blobToBase64(file);
      const mime = file.type || 'audio/mpeg';
      const nextTrack: SharedAudioTrack = {
        id: Date.now(),
        label: `فایل شخصی (${file.name})`,
        dataUrl: `data:${mime};base64,${b64}`,
        base64: b64,
        mimeType: mime,
      };
      setMusicTrack(nextTrack);
      onMusicReady?.(nextTrack);
      setMusicModelUsed('آپلود کاربر');
      setMixedResult(null);
      onNotify(`فایل موسیقی «${file.name}» بارگیری شد.`);
    } catch (err: any) {
      onNotify(err?.message || 'خطا در خواندن فایل موسیقی.');
    }
  };

  const handleAutoDuckMix = async () => {
    if (!voiceAudioBuffer) {
      onNotify('ابتدا صدای گوینده را تولید کنید تا موسیقی زیر آن میکس شود.');
      return;
    }
    if (!musicTrack?.base64) {
      onNotify('ابتدا موسیقی متن بسازید یا یک فایل موسیقی آپلود کنید.');
      return;
    }

    setIsMixing(true);
    try {
      const voiceWavBlob = encodeWavFromAudioBuffer(voiceAudioBuffer);
      const voiceBase64 = await blobToBase64(voiceWavBlob);
      const mixed = await callAudioAutoDuckMix({
        voiceBase64,
        voiceMime: 'audio/wav',
        musicBase64: musicTrack.base64,
        musicMime: musicTrack.mimeType,
        musicVolumePct,
        duckStrength,
        outputFormat: mixOutputFormat,
      });
      setMixedResult({
        dataUrl: mixed.audioDataUrl,
        base64: mixed.audioBase64,
        mimeType: mixed.mimeType,
        durationSec: mixed.durationSec,
      });
      onNotify('✅ میکس هوشمند انجام شد! ولوم موسیقی به‌صورت خودکار هنگام صحبت گوینده کم و در مکث‌ها متعادل می‌شود.');
    } catch (err: any) {
      onNotify(`خطا در میکس خودکار صدا: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsMixing(false);
    }
  };

  const downloadBase64Audio = (dataUrl: string, ext: string, prefix: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${prefix}_${Date.now()}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="music-bed-mixer-box">
      <div className="card-header-flex" style={{ marginBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 'bold', fontSize: '0.86rem', color: '#f59e0b' }}>
            🎵 ساخت موسیقی متن بی‌کلام و میکس خودکار زیر صدا (Auto-Ducking)
          </span>
          {musicModelUsed && (
            <span className="music-model-tag">{musicModelUsed}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            ref={customMusicInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg"
            style={{ display: 'none' }}
            onChange={handleUploadCustomMusic}
          />
          <button
            type="button"
            className="btn-copy"
            onClick={() => customMusicInputRef.current?.click()}
            title="آپلود موسیقی دلخواه از سیستم برای میکس با صدای گوینده"
          >
            📁 آپلود موسیقی دلخواه
          </button>
          {musicTrack && (
            <button
              type="button"
              className="btn-copy"
              onClick={() => {
                setMusicTrack(null);
                setMixedResult(null);
                onMusicReady?.(null);
              }}
            >
              🗑️ حذف موسیقی
            </button>
          )}
          <button
            type="button"
            className="btn-reset-prominent is-compact"
            onClick={() => resetMusicMixer(true)}
            title="بازنشانی بخش موسیقی متن"
          >
            🧹 ریست موسیقی
          </button>
        </div>
      </div>

      <div className="music-bed-controls-row">
        <label className="music-field-label">
          <span>🎼 حال‌وهوای موسیقی:</span>
          <select
            className="select-style"
            value={mood}
            onChange={(e) => setMood(e.target.value as MusicMood)}
          >
            {MUSIC_MOODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label} — {m.hint}
              </option>
            ))}
          </select>
        </label>

        <label className="music-field-label">
          <span>⏱️ طول قطعه هوش مصنوعی:</span>
          <select
            className="select-style"
            value={durationMode}
            onChange={(e) => setDurationMode(e.target.value as 'clip' | 'full')}
          >
            <option value="clip">کلیپ سریع ۲۴ ثانیه (تکرار نرم زیر خبر)</option>
            <option value="full">قطعه بلند ۴۴ ثانیه‌ای استودیویی</option>
          </select>
        </label>

        <label className="music-field-label" style={{ flex: 2, minWidth: 210 }}>
          <span>✍️ نکته یا ساز دلخواه (اختیاری):</span>
          <input
            type="text"
            className="select-style"
            style={{ width: '100%' }}
            placeholder={
              mood === 'custom'
                ? 'مثلاً: موسیقی آرام پیانو و ویولن، بدون کلام، سرعت ملایم...'
                : 'مثلاً: پیانوی ملایم‌تر، ریتم کوبنده خبر، حال‌وهوای ایرانی مدرن...'
            }
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
          />
        </label>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
        <button
          type="button"
          className="btn-run"
          disabled={isGeneratingMusic}
          style={{ background: 'linear-gradient(135deg, #d97706, #b45309)', minWidth: 210 }}
          onClick={handleGenerateMusic}
        >
          {isGeneratingMusic ? '⏳ در حال ساخت موسیقی متن بی‌کلام...' : '🎹 ساخت موسیقی متن بی‌کلام (رایگان)'}
        </button>

        {newsImageBase64 && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', color: '#cbd5e1', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={useNewsImageContext}
              onChange={(e) => setUseNewsImageContext(e.target.checked)}
            />
            <span>الهام از فضای تصویر خبر</span>
          </label>
        )}
      </div>

      {musicTrack && (
        <div className="music-bed-result-card">
          <div className="card-header-flex" style={{ marginBottom: 6 }}>
            <span style={{ fontSize: '0.79rem', fontWeight: 'bold', color: '#fbbf24' }}>
              🎶 {musicTrack.label}
            </span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-copy"
                onClick={() =>
                  downloadBase64Audio(
                    musicTrack.dataUrl,
                    musicTrack.mimeType.includes('wav') ? 'wav' : 'mp3',
                    'ai_music_bed'
                  )
                }
              >
                📥 دانلود موسیقی خام
              </button>
              {onSendMusicToVideoMaker && (
                <button
                  type="button"
                  className="btn-single-run"
                  style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
                  onClick={() => {
                    onSendMusicToVideoMaker(musicTrack);
                    onNotify('🎵 موسیقی متن جداگانه به ویدیوساز خبر منتقل شد.');
                  }}
                >
                  🎵 انتقال موسیقی به ویدیوساز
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
            </div>
          </div>
          <audio src={musicTrack.dataUrl} controls style={{ width: '100%', height: 34 }} />

          {/* Auto-Ducking Mixer Section */}
          <div className="music-ducking-box">
            <div style={{ fontSize: '0.79rem', fontWeight: 'bold', color: '#34d399', marginBottom: 6 }}>
              🎚️ میکس خودکار زیر «{voiceLabel}» (Auto-Ducking — کاهش هوشمند صدای موسیقی هنگام صحبت):
            </div>

            {!voiceAudioBuffer ? (
              <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                💡 ابتدا در همین پنل صدای گوینده یا پادکست را تولید کنید تا بتوانید موسیقی را با ولوم استاندارد زیر آن میکس کنید.
              </div>
            ) : (
              <>
                <div className="tts-controls-grid" style={{ marginTop: 4 }}>
                  <label>
                    <span>
                      🔊 سطح پایه صدای موسیقی ({musicVolumePct}%)
                    </span>
                    <input
                      type="range"
                      min={8}
                      max={120}
                      step={2}
                      value={musicVolumePct}
                      onChange={(e) => setMusicVolumePct(parseInt(e.target.value, 10))}
                    />
                  </label>
                  <label>
                    <span>📉 شدت پایین‌کشیدن خودکار هنگام گفتار:</span>
                    <select
                      className="select-style"
                      value={duckStrength}
                      onChange={(e) => setDuckStrength(e.target.value as 'light' | 'medium' | 'strong')}
                    >
                      <option value="light">ملایم (حضور بیشتر موسیقی)</option>
                      <option value="medium">استاندارد استودیویی (پیشنهادی)</option>
                      <option value="strong">قوی (اولویت کامل با وضوح صدا)</option>
                    </select>
                  </label>
                  <label>
                    <span>💾 فرمت فایل میکس‌شده:</span>
                    <select
                      className="select-style"
                      value={mixOutputFormat}
                      onChange={(e) => setMixOutputFormat(e.target.value as 'mp3' | 'wav')}
                    >
                      <option value="mp3">MP3 استاندارد (192kbps)</option>
                      <option value="wav">WAV بدون افت</option>
                    </select>
                  </label>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn-run"
                    disabled={isMixing}
                    style={{ background: 'linear-gradient(135deg, #059669, #0284c7)' }}
                    onClick={handleAutoDuckMix}
                  >
                    {isMixing ? '⏳ در حال میکس هوشمند صدا و موسیقی...' : '🎚️ میکس یک‌تکه صدا + موسیقی (Auto-Duck)'}
                  </button>
                </div>

                {mixedResult && (
                  <div className="music-mixed-final-box">
                    <div className="card-header-flex" style={{ marginBottom: 6 }}>
                      <span style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#6ee7b7' }}>
                        ✅ خروجی میکس‌شده آماده انتشار ({mixedResult.durationSec.toFixed(1)} ثانیه)
                      </span>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-download"
                          onClick={() =>
                            downloadBase64Audio(
                              mixedResult.dataUrl,
                              mixedResult.mimeType.includes('wav') ? 'wav' : 'mp3',
                              'voice_with_music_mix'
                            )
                          }
                        >
                          📥 دانلود فایل میکس نهایی
                        </button>
                        {onSendMixedAudioToVideoMaker && (
                          <button
                            type="button"
                            className="btn-single-run"
                            style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
                            onClick={() => {
                              onSendMixedAudioToVideoMaker({
                                id: Date.now(),
                                label: `${voiceLabel} + ${musicTrack.label} (میکس‌شده)`,
                                dataUrl: mixedResult.dataUrl,
                                base64: mixedResult.base64,
                                mimeType: mixedResult.mimeType,
                                durationSec: mixedResult.durationSec,
                                isMixed: true,
                              });
                              onNotify('🎚️ فایل یک‌تکه صدا+موسیقی به ویدیوساز منتقل شد.');
                            }}
                          >
                            🎚️ انتقال صوت میکس‌شده به ویدیوساز
                          </button>
                        )}
                      </div>
                    </div>
                    <audio src={mixedResult.dataUrl} controls style={{ width: '100%', height: 36 }} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
