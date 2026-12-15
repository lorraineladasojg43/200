import React, { useEffect, useState } from 'react';

export type TextStyleCategoryId = 'effects' | 'brush' | 'modern' | 'slant' | 'beam' | 'pill' | 'box';

export interface TextStyleOption {
  id: string;
  label: string;
  category: TextStyleCategoryId;
  swatchBg: string;
  swatchColor?: string;
  swatchBorder?: string;
  swatchVariant?: 'text' | 'brush' | 'slant' | 'beam' | 'pill' | 'strip' | 'glass' | 'card' | 'stroke';
}

export const TEXT_STYLE_CATEGORIES: Array<{ id: TextStyleCategoryId; label: string }> = [
  { id: 'effects', label: 'افکت متن' },
  { id: 'brush', label: 'قلم‌مویی' },
  { id: 'modern', label: 'مدرن و گرادیان' },
  { id: 'slant', label: 'مورب خبری' },
  { id: 'beam', label: 'خط نوری' },
  { id: 'pill', label: 'کادر کپسولی' },
  { id: 'box', label: 'کادر تخت' },
];

export function getTextStyleOptions(mode: 'main' | 'sub' | 'extra'): TextStyleOption[] {
  const noneId = mode === 'main' ? 'shadow' : 'none';

  const effects: TextStyleOption[] = [
    {
      id: noneId,
      label: 'سایه تیره (بدون کادر)',
      category: 'effects',
      swatchBg: 'transparent',
      swatchColor: '#f8fafc',
      swatchVariant: 'text',
    },
    {
      id: 'outline_stroke',
      label: 'حاشیه مشکی (Stroke)',
      category: 'effects',
      swatchBg: '#1e293b',
      swatchColor: '#ffffff',
      swatchBorder: '#000000',
      swatchVariant: 'stroke',
    },
    {
      id: 'hard_3d_stroke',
      label: 'برجسته سه‌بعدی (تیتر)',
      category: 'effects',
      swatchBg: '#0f172a',
      swatchColor: '#facc15',
      swatchBorder: '#000000',
      swatchVariant: 'stroke',
    },
    {
      id: 'yellow_glow',
      label: 'درخشش طلایی نئونی',
      category: 'effects',
      swatchBg: '#1e1b08',
      swatchColor: '#fde047',
      swatchBorder: '#facc15',
      swatchVariant: 'text',
    },
  ];

  if (mode === 'main') {
    effects.push({
      id: 'headline_white_gold',
      label: 'دوگانه سفید و طلایی',
      category: 'effects',
      swatchBg: 'linear-gradient(90deg, #111827 0%, #1e293b 100%)',
      swatchColor: '#facc15',
      swatchVariant: 'text',
    });
  }

  const brush: TextStyleOption[] = [
    {
      id: 'brush_red',
      label: 'نوار قلم‌مویی قرمز',
      category: 'brush',
      swatchBg: 'linear-gradient(180deg, #ef4444 0%, #991b1b 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'brush',
    },
    {
      id: 'brush_banner_yellow',
      label: 'نوار قلم‌مویی زرد طلایی',
      category: 'brush',
      swatchBg: 'linear-gradient(180deg, #fde047 0%, #d99b06 100%)',
      swatchColor: '#0f172a',
      swatchVariant: 'brush',
    },
    {
      id: 'brush_black',
      label: 'نوار قلم‌مویی مشکی',
      category: 'brush',
      swatchBg: 'linear-gradient(180deg, #334155 0%, #030712 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'brush',
    },
    {
      id: 'brush_blue',
      label: 'نوار قلم‌مویی آبی',
      category: 'brush',
      swatchBg: 'linear-gradient(180deg, #3b82f6 0%, #1e3a8a 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'brush',
    },
  ];

  const modern: TextStyleOption[] = [
    {
      id: 'glass_dark',
      label: 'شیشه‌ای مات تیره',
      category: 'modern',
      swatchBg: 'rgba(15, 23, 42, 0.72)',
      swatchColor: '#f8fafc',
      swatchBorder: 'rgba(255, 255, 255, 0.4)',
      swatchVariant: 'glass',
    },
    {
      id: 'accent_strip_red',
      label: 'نوار خبری با خط قرمز',
      category: 'modern',
      swatchBg: '#0f172a',
      swatchColor: '#ef4444',
      swatchBorder: '#ef4444',
      swatchVariant: 'strip',
    },
    {
      id: 'accent_strip_gold',
      label: 'نوار تحلیلی با خط طلایی',
      category: 'modern',
      swatchBg: '#0f172a',
      swatchColor: '#facc15',
      swatchBorder: '#facc15',
      swatchVariant: 'strip',
    },
    {
      id: 'grad_crimson_dark',
      label: 'گرادیان قرمز سینمایی',
      category: 'modern',
      swatchBg: 'linear-gradient(135deg, #dc2626 0%, #450a0a 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'card',
    },
    {
      id: 'grad_navy_cyan',
      label: 'گرادیان سرمه‌ای فیروزه‌ای',
      category: 'modern',
      swatchBg: 'linear-gradient(135deg, #0f172a 0%, #0284c7 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'card',
    },
    {
      id: 'grad_gold_amber',
      label: 'گرادیان طلایی متالیک',
      category: 'modern',
      swatchBg: 'linear-gradient(135deg, #facc15 0%, #b45309 100%)',
      swatchColor: '#0f172a',
      swatchVariant: 'card',
    },
    {
      id: 'editorial_white_card',
      label: 'کارت سفید تحریریه',
      category: 'modern',
      swatchBg: '#f8fafc',
      swatchColor: '#0f172a',
      swatchBorder: '#cbd5e1',
      swatchVariant: 'card',
    },
  ];

  const slant: TextStyleOption[] = [
    {
      id: 'double_slant_red',
      label: 'دولبه مورب قرمز',
      category: 'slant',
      swatchBg: '#dc2626',
      swatchColor: '#ffffff',
      swatchVariant: 'slant',
    },
    {
      id: 'double_slant_dark',
      label: 'دولبه مورب مشکی',
      category: 'slant',
      swatchBg: '#0f172a',
      swatchColor: '#ffffff',
      swatchVariant: 'slant',
    },
    {
      id: 'double_slant_gold',
      label: 'دولبه مورب طلایی',
      category: 'slant',
      swatchBg: '#d97706',
      swatchColor: '#ffffff',
      swatchVariant: 'slant',
    },
    {
      id: 'double_slant_blue',
      label: 'دولبه مورب آبی',
      category: 'slant',
      swatchBg: '#1d4ed8',
      swatchColor: '#ffffff',
      swatchVariant: 'slant',
    },
    {
      id: 'slant_red_right',
      label: 'یک‌لبه مورب راست قرمز',
      category: 'slant',
      swatchBg: '#dc2626',
      swatchColor: '#ffffff',
      swatchVariant: 'slant',
    },
    {
      id: 'slant_red_left',
      label: 'یک‌لبه مورب چپ قرمز',
      category: 'slant',
      swatchBg: '#dc2626',
      swatchColor: '#ffffff',
      swatchVariant: 'slant',
    },
    {
      id: 'slant_dark_right',
      label: 'یک‌لبه مورب مشکی',
      category: 'slant',
      swatchBg: '#0f172a',
      swatchColor: '#ffffff',
      swatchVariant: 'slant',
    },
  ];

  const beam: TextStyleOption[] = [
    { id: 'beam_red', label: 'خط نور قرمز', category: 'beam', swatchBg: '#090d16', swatchBorder: '#ef4444', swatchVariant: 'beam' },
    { id: 'beam_gold', label: 'خط نور طلایی', category: 'beam', swatchBg: '#090d16', swatchBorder: '#facc15', swatchVariant: 'beam' },
    { id: 'beam_cyan', label: 'خط نور فیروزه‌ای', category: 'beam', swatchBg: '#090d16', swatchBorder: '#06b6d4', swatchVariant: 'beam' },
    { id: 'beam_blue', label: 'خط نور آبی', category: 'beam', swatchBg: '#090d16', swatchBorder: '#3b82f6', swatchVariant: 'beam' },
    { id: 'beam_green', label: 'خط نور سبز', category: 'beam', swatchBg: '#090d16', swatchBorder: '#10b981', swatchVariant: 'beam' },
    { id: 'beam_purple', label: 'خط نور بنفش', category: 'beam', swatchBg: '#090d16', swatchBorder: '#a855f7', swatchVariant: 'beam' },
    { id: 'beam_white', label: 'خط نور سفید', category: 'beam', swatchBg: '#090d16', swatchBorder: '#ffffff', swatchVariant: 'beam' },
  ];

  const pill: TextStyleOption[] = [
    {
      id: 'yt_gradient_pill',
      label: 'کپسول گرادیانی آبی-بنفش',
      category: 'pill',
      swatchBg: 'linear-gradient(90deg, #1d4ed8 0%, #7c3aed 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'pill',
    },
    {
      id: 'pill_grad_crimson',
      label: 'کپسول گرادیانی قرمز-نارنجی',
      category: 'pill',
      swatchBg: 'linear-gradient(90deg, #dc2626 0%, #ea580c 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'pill',
    },
    {
      id: 'pill_grad_emerald',
      label: 'کپسول گرادیانی سبز-فیروزه‌ای',
      category: 'pill',
      swatchBg: 'linear-gradient(90deg, #059669 0%, #0891b2 100%)',
      swatchColor: '#ffffff',
      swatchVariant: 'pill',
    },
    { id: 'pill_red', label: 'کپسولی قرمز', category: 'pill', swatchBg: '#dc2626', swatchVariant: 'pill' },
    { id: 'pill_crimson', label: 'کپسولی زرشکی تیره', category: 'pill', swatchBg: '#991b1b', swatchVariant: 'pill' },
    { id: 'pill_orange', label: 'کپسولی نارنجی', category: 'pill', swatchBg: '#ea580c', swatchVariant: 'pill' },
    { id: 'pill_yellow', label: 'کپسولی زرد طلایی', category: 'pill', swatchBg: '#eab308', swatchVariant: 'pill' },
    { id: 'pill_emerald', label: 'کپسولی سبز زمردی', category: 'pill', swatchBg: '#059669', swatchVariant: 'pill' },
    { id: 'pill_teal', label: 'کپسولی سبزآبی', category: 'pill', swatchBg: '#0d9488', swatchVariant: 'pill' },
    { id: 'pill_cyan', label: 'کپسولی فیروزه‌ای', category: 'pill', swatchBg: '#0891b2', swatchVariant: 'pill' },
    { id: 'pill_blue', label: 'کپسولی آبی سلطنتی', category: 'pill', swatchBg: '#2563eb', swatchVariant: 'pill' },
    { id: 'pill_purple', label: 'کپسولی بنفش مدرن', category: 'pill', swatchBg: '#7c3aed', swatchVariant: 'pill' },
    { id: 'pill_pink', label: 'کپسولی سرخابی', category: 'pill', swatchBg: '#db2777', swatchVariant: 'pill' },
    { id: 'pill_dark', label: 'کپسولی تیره نرم', category: 'pill', swatchBg: '#0f172a', swatchVariant: 'pill' },
    { id: 'pill_slate', label: 'کپسولی طوسی ذغالی', category: 'pill', swatchBg: '#334155', swatchVariant: 'pill' },
    { id: 'pill_white', label: 'کپسولی سفید', category: 'pill', swatchBg: '#f8fafc', swatchBorder: '#cbd5e1', swatchVariant: 'pill' },
  ];

  const box: TextStyleOption[] = [
    {
      id: 'yt_yellow_badge',
      label: 'نشان زرد یوتیوبی',
      category: 'box',
      swatchBg: '#facc15',
      swatchColor: '#0f172a',
      swatchVariant: 'card',
    },
    {
      id: 'yt_red_ribbon',
      label: 'نوار قرمز Breaking',
      category: 'box',
      swatchBg: '#dc2626',
      swatchColor: '#ffffff',
      swatchVariant: 'card',
    },
    { id: 'box_black', label: 'کادر مشکی تخت', category: 'box', swatchBg: '#0a0f1c', swatchVariant: 'card' },
    { id: 'box_slate', label: 'کادر طوسی ذغالی تخت', category: 'box', swatchBg: '#334155', swatchVariant: 'card' },
    { id: 'box_white', label: 'کادر سفید تخت', category: 'box', swatchBg: '#f8fafc', swatchBorder: '#cbd5e1', swatchVariant: 'card' },
    { id: 'box_red', label: 'کادر قرمز تخت', category: 'box', swatchBg: '#dc2626', swatchVariant: 'card' },
    { id: 'box_crimson', label: 'کادر زرشکی تخت', category: 'box', swatchBg: '#881337', swatchVariant: 'card' },
    { id: 'box_orange', label: 'کادر نارنجی تخت', category: 'box', swatchBg: '#ea580c', swatchVariant: 'card' },
    { id: 'box_gold', label: 'کادر طلایی تیره تخت', category: 'box', swatchBg: '#b45309', swatchVariant: 'card' },
    { id: 'box_yellow', label: 'کادر زرد روشن تخت', category: 'box', swatchBg: '#eab308', swatchVariant: 'card' },
    { id: 'box_emerald', label: 'کادر سبز زمردی تخت', category: 'box', swatchBg: '#059669', swatchVariant: 'card' },
    { id: 'box_teal', label: 'کادر سبزآبی تخت', category: 'box', swatchBg: '#0f766e', swatchVariant: 'card' },
    { id: 'box_cyan', label: 'کادر فیروزه‌ای تخت', category: 'box', swatchBg: '#0891b2', swatchVariant: 'card' },
    { id: 'box_blue', label: 'کادر آبی روشن تخت', category: 'box', swatchBg: '#2563eb', swatchVariant: 'card' },
    { id: 'box_navy', label: 'کادر سرمه‌ای تخت', category: 'box', swatchBg: '#1e3a8a', swatchVariant: 'card' },
    { id: 'box_purple', label: 'کادر بنفش تخت', category: 'box', swatchBg: '#7c3aed', swatchVariant: 'card' },
    { id: 'box_pink', label: 'کادر سرخابی تخت', category: 'box', swatchBg: '#db2777', swatchVariant: 'card' },
  ];

  return [...effects, ...brush, ...modern, ...slant, ...beam, ...pill, ...box];
}

function renderMiniSwatch(opt: TextStyleOption) {
  const baseStyle: React.CSSProperties = {
    background: opt.swatchBg,
    borderColor: opt.swatchBorder || 'transparent',
  };

  if (opt.swatchVariant === 'brush') {
    return (
      <span className="studio-style-swatch is-brush" style={baseStyle} aria-hidden="true" />
    );
  }
  if (opt.swatchVariant === 'slant') {
    return (
      <span className="studio-style-swatch is-slant" style={baseStyle} aria-hidden="true" />
    );
  }
  if (opt.swatchVariant === 'beam') {
    return (
      <span className="studio-style-swatch is-beam" style={{ background: opt.swatchBg }} aria-hidden="true">
        <span className="studio-style-swatch-beam-line" style={{ background: opt.swatchBorder }} />
      </span>
    );
  }
  if (opt.swatchVariant === 'pill') {
    return <span className="studio-style-swatch is-pill" style={baseStyle} aria-hidden="true" />;
  }
  if (opt.swatchVariant === 'strip') {
    return (
      <span className="studio-style-swatch is-strip" style={{ background: opt.swatchBg }} aria-hidden="true">
        <span className="studio-style-swatch-strip-bar" style={{ background: opt.swatchBorder }} />
      </span>
    );
  }
  if (opt.swatchVariant === 'glass') {
    return <span className="studio-style-swatch is-glass" style={baseStyle} aria-hidden="true" />;
  }
  if (opt.swatchVariant === 'text' || opt.swatchVariant === 'stroke') {
    return (
      <span
        className="studio-style-swatch is-text"
        style={{
          background: opt.swatchBg === 'transparent' ? '#0f172a' : opt.swatchBg,
          color: opt.swatchColor || '#ffffff',
          textShadow:
            opt.swatchVariant === 'stroke'
              ? '1px 1px 0 #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000'
              : opt.id === 'yellow_glow'
                ? '0 0 6px #facc15'
                : '0 1px 3px #000',
        }}
        aria-hidden="true"
      >
        آ
      </span>
    );
  }
  return <span className="studio-style-swatch is-card" style={baseStyle} aria-hidden="true" />;
}

interface ImageStudioStylePickerProps {
  label: string;
  value: string;
  onChange: (val: string) => void;
  mode: 'main' | 'sub' | 'extra';
  defaultOpen?: boolean;
}

export const ImageStudioStylePicker: React.FC<ImageStudioStylePickerProps> = ({
  label,
  value,
  onChange,
  mode,
  defaultOpen = false,
}) => {
  const options = getTextStyleOptions(mode);
  const normalizedValue = value === 'brush_banner_red' ? 'brush_red' : value;
  const activeOption =
    options.find((o) => o.id === normalizedValue) ||
    options.find((o) => o.id === value) ||
    options[0];

  const [isOpen, setIsOpen] = useState<boolean>(defaultOpen);
  const [activeCategory, setActiveCategory] = useState<TextStyleCategoryId>(
    activeOption?.category || 'effects'
  );

  useEffect(() => {
    if (activeOption && activeOption.category !== activeCategory) {
      setActiveCategory(activeOption.category);
    }
  }, [normalizedValue]);

  const categoryOptions = options.filter((o) => o.category === activeCategory);
  const activeCatLabel =
    TEXT_STYLE_CATEGORIES.find((c) => c.id === activeOption?.category)?.label || '';

  return (
    <div className="studio-style-picker">
      <button
        type="button"
        className={`studio-style-trigger ${isOpen ? 'is-open' : ''}`}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
      >
        <span className="studio-style-trigger-label">{label}</span>
        <span className="studio-style-trigger-current">
          {activeOption && renderMiniSwatch(activeOption)}
          <span className="studio-style-trigger-name">{activeOption?.label || 'انتخاب استایل'}</span>
          {activeCatLabel && <span className="studio-style-trigger-cat">{activeCatLabel}</span>}
          <span className="studio-style-trigger-caret" aria-hidden="true">
            {isOpen ? '▴' : '▾'}
          </span>
        </span>
      </button>

      {isOpen && (
        <div className="studio-style-tray">
          <div className="studio-style-cats" role="tablist" aria-label="دسته‌بندی استایل کادر">
            {TEXT_STYLE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat.id}
                className={`studio-style-cat-tab ${activeCategory === cat.id ? 'active' : ''}`}
                onClick={() => setActiveCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="studio-style-grid">
            {categoryOptions.map((opt) => {
              const isSelected = activeOption?.id === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`studio-style-chip ${isSelected ? 'selected' : ''}`}
                  onClick={() => onChange(opt.id)}
                  title={opt.label}
                >
                  {renderMiniSwatch(opt)}
                  <span className="studio-style-chip-label">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
