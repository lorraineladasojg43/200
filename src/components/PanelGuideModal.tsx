import React, { useEffect, useMemo, useState } from 'react';
import { GuidePanelId, PANEL_GUIDES, PANEL_GUIDE_ORDER, PanelGuideEntry } from '../data/panelGuides';

interface PanelGuideModalProps {
  activeGuideId: GuidePanelId | null;
  onSelectGuide: (id: GuidePanelId) => void;
  onClose: () => void;
  onJumpToPanel?: (
    panelKey: NonNullable<PanelGuideEntry['targetPanelKey']>,
    subTab?: PanelGuideEntry['targetSubTab']
  ) => void;
}

export const PanelGuideModal: React.FC<PanelGuideModalProps> = ({
  activeGuideId,
  onSelectGuide,
  onClose,
  onJumpToPanel,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    if (!activeGuideId) return;
    setSearchQuery('');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [activeGuideId, onClose]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = PANEL_GUIDE_ORDER.map((id) => PANEL_GUIDES[id]);
    if (!q) return list;
    return list.filter(
      (entry) =>
        entry.title.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q) ||
        entry.steps.some((s) => s.toLowerCase().includes(q))
    );
  }, [searchQuery]);

  if (!activeGuideId) return null;

  const currentGuide = PANEL_GUIDES[activeGuideId] || PANEL_GUIDES.dashboard_overview;
  const isOverview = currentGuide.id === 'dashboard_overview';
  const currentIdx = PANEL_GUIDE_ORDER.indexOf(currentGuide.id);
  const prevGuideId = currentIdx > 0 ? PANEL_GUIDE_ORDER[currentIdx - 1] : null;
  const nextGuideId =
    currentIdx >= 0 && currentIdx < PANEL_GUIDE_ORDER.length - 1
      ? PANEL_GUIDE_ORDER[currentIdx + 1]
      : null;

  return (
    <div
      className="panel-guide-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="panelGuideModalTitle"
      onClick={onClose}
    >
      <div className="panel-guide-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="panel-guide-header">
          <div className="panel-guide-header-main">
            <span className="panel-guide-icon" aria-hidden="true">
              {currentGuide.icon}
            </span>
            <div>
              <div className="panel-guide-kicker">
                {isOverview
                  ? `راهنمای جامع کل برنامه · ${currentGuide.category}`
                  : `راهنمای کاربری داشبورد · ${currentGuide.category}`}
              </div>
              <h3 id="panelGuideModalTitle" className="panel-guide-title">
                {currentGuide.title}
              </h3>
            </div>
          </div>

          <div className="panel-guide-header-actions">
            {currentGuide.targetPanelKey && onJumpToPanel && (
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontWeight: 700 }}
                onClick={() => {
                  onJumpToPanel(currentGuide.targetPanelKey!, currentGuide.targetSubTab);
                  onClose();
                }}
              >
                🚀 باز کردن این پنل
              </button>
            )}
            <button type="button" className="btn-copy" onClick={onClose} aria-label="بستن راهنما">
              ✕ بستن
            </button>
          </div>
        </div>

        {/* Body: Sidebar Index + Focused Content */}
        <div className="panel-guide-body">
          <aside className="panel-guide-nav" aria-label="فهرست راهنمای بخش‌ها">
            <input
              type="text"
              className="panel-guide-search"
              placeholder="🔍 جستجو در راهنمای پنل‌ها..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <div className="panel-guide-nav-list">
              {filteredEntries.length === 0 ? (
                <div className="panel-guide-nav-empty">موردی با این عبارت یافت نشد.</div>
              ) : (
                filteredEntries.map((entry) => {
                  const isActive = entry.id === currentGuide.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={`panel-guide-nav-item ${isActive ? 'is-active' : ''}`}
                      onClick={() => onSelectGuide(entry.id)}
                    >
                      <span aria-hidden="true">{entry.icon}</span>
                      <span className="panel-guide-nav-label">{entry.title}</span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <div className="panel-guide-content">
            <div className="panel-guide-summary-box">
              <div className="panel-guide-section-heading">
                {isOverview ? '📌 کلیت برنامه چیست و چه کاری انجام می‌دهد؟' : '📌 این بخش چه کاری انجام می‌دهد؟'}
              </div>
              <p className="panel-guide-lead">{currentGuide.summary}</p>
              <div className="panel-guide-when">
                <strong>زمان مناسب استفاده:</strong> {currentGuide.whenToUse}
              </div>
            </div>

            <div className="panel-guide-section">
              <div className="panel-guide-section-heading">
                {isOverview ? '🧭 گردش کار کلی برنامه (گام‌به‌گام)' : '🧭 مراحل گام‌به‌گام استفاده'}
              </div>
              <ol className="panel-guide-steps">
                {currentGuide.steps.map((step, i) => (
                  <li key={i}>
                    <span className="panel-guide-step-num">{(i + 1).toLocaleString('fa-IR')}</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="panel-guide-section">
              <div className="panel-guide-section-heading">
                {isOverview ? '🛠️ ساختار بخش‌ها و پنل‌های اصلی داشبورد' : '🛠️ امکانات و دکمه‌های کلیدی'}
              </div>
              <div className="panel-guide-features-grid">
                {currentGuide.keyFeatures.map((feat, i) => (
                  <div key={i} className="panel-guide-feature-item">
                    <div className="panel-guide-feature-name">{feat.name}</div>
                    <div className="panel-guide-feature-desc">{feat.desc}</div>
                  </div>
                ))}
              </div>
            </div>

            {currentGuide.connections.length > 0 && (
              <div className="panel-guide-section">
                <div className="panel-guide-section-heading">
                  {isOverview ? '🔗 هم‌افزایی و جریان داده در کل برنامه' : '🔗 ارتباط با سایر بخش‌های داشبورد'}
                </div>
                <ul className="panel-guide-connections">
                  {currentGuide.connections.map((conn, i) => (
                    <li key={i}>{conn}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="panel-guide-protip">
              <div className="panel-guide-protip-title">💡 پیشنهاد و نکته حرفه‌ای</div>
              <div>{currentGuide.proTip}</div>
            </div>
          </div>
        </div>

        {/* Footer navigation */}
        <div className="panel-guide-footer">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {prevGuideId && (
              <button
                type="button"
                className="btn-copy"
                onClick={() => onSelectGuide(prevGuideId)}
              >
                → قبلی: {PANEL_GUIDES[prevGuideId].title}
              </button>
            )}
            {nextGuideId && (
              <button
                type="button"
                className="btn-copy"
                onClick={() => onSelectGuide(nextGuideId)}
              >
                بعدی: {PANEL_GUIDES[nextGuideId].title} ←
              </button>
            )}
          </div>
          <span className="panel-guide-shortcut-hint">کلید Esc برای بستن راهنما</span>
        </div>
      </div>
    </div>
  );
};
