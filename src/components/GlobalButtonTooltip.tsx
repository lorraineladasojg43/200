import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { resolveButtonTooltip } from '../data/buttonTooltips';

const HOVER_DELAY_MS = 1000;
const STASH_ATTR = 'data-tooltip-stashed-title';

interface TooltipState {
  visible: boolean;
  text: string;
  targetRect: DOMRect | null;
  top: number;
  left: number;
  placement: 'top' | 'bottom';
}

function restoreStashedTitle(el: HTMLElement | null) {
  if (!el) return;
  const stashed = el.getAttribute(STASH_ATTR);
  if (stashed !== null) {
    el.setAttribute('title', stashed);
    el.removeAttribute(STASH_ATTR);
  }
}

function stashNativeTitle(el: HTMLElement) {
  const existing = el.getAttribute('title');
  if (existing !== null) {
    el.setAttribute(STASH_ATTR, existing);
    el.removeAttribute('title');
  }
}

export const GlobalButtonTooltip: React.FC = () => {
  const [tip, setTip] = useState<TooltipState>({
    visible: false,
    text: '',
    targetRect: null,
    top: -9999,
    left: -9999,
    placement: 'top',
  });

  const activeBtnRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipElRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hideAndClear = (restoreTitle = true) => {
      clearTimer();
      if (restoreTitle && activeBtnRef.current) {
        restoreStashedTitle(activeBtnRef.current);
      }
      activeBtnRef.current = null;
      setTip((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    };

    const scheduleForButton = (btn: HTMLElement) => {
      clearTimer();
      if (activeBtnRef.current && activeBtnRef.current !== btn) {
        restoreStashedTitle(activeBtnRef.current);
      }
      activeBtnRef.current = btn;
      // برای جلوگیری از نمایش زودهنگام tooltip پیش‌فرض مرورگر، صفت title را موقتاً ذخیره و مخفی می‌کنیم
      stashNativeTitle(btn);

      setTip((prev) => (prev.visible ? { ...prev, visible: false } : prev));

      timerRef.current = window.setTimeout(() => {
        if (!btn.isConnected || activeBtnRef.current !== btn) return;
        const rect = btn.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;

        const text = resolveButtonTooltip(btn);
        if (!text) return;

        setTip({
          visible: true,
          text,
          targetRect: rect,
          top: rect.top - 10,
          left: rect.left + rect.width / 2,
          placement: rect.top < 64 ? 'bottom' : 'top',
        });
      }, HOVER_DELAY_MS);
    };

    const handleMouseOver = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest?.('button, [role="button"]') as HTMLElement | null;
      if (!btn) {
        if (activeBtnRef.current) {
          hideAndClear(true);
        }
        return;
      }
      if (btn === activeBtnRef.current) return;
      scheduleForButton(btn);
    };

    const handleMouseLeaveWindow = (e: MouseEvent) => {
      if (!e.relatedTarget) {
        hideAndClear(true);
      }
    };

    const handlePointerDown = () => {
      hideAndClear(true);
    };

    const handleScrollOrResize = () => {
      hideAndClear(true);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        hideAndClear(true);
      }
    };

    document.addEventListener('mouseover', handleMouseOver, true);
    document.addEventListener('mouseleave', handleMouseLeaveWindow);
    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('touchstart', handlePointerDown, { passive: true, capture: true });
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('blur', handleScrollOrResize);
    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearTimer();
      restoreStashedTitle(activeBtnRef.current);
      document.removeEventListener('mouseover', handleMouseOver, true);
      document.removeEventListener('mouseleave', handleMouseLeaveWindow);
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('touchstart', handlePointerDown, true);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('blur', handleScrollOrResize);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip.visible || !tip.targetRect || !tooltipElRef.current) return;

    const tipRect = tooltipElRef.current.getBoundingClientRect();
    const rect = tip.targetRect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const gap = 8;

    let placement: 'top' | 'bottom' = 'top';
    let top = rect.top - tipRect.height - gap;
    if (top < margin) {
      placement = 'bottom';
      top = rect.bottom + gap;
    }
    if (top + tipRect.height > vh - margin) {
      top = Math.max(margin, vh - tipRect.height - margin);
    }

    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    if (left < margin) left = margin;
    if (left + tipRect.width > vw - margin) {
      left = Math.max(margin, vw - tipRect.width - margin);
    }

    setTip((prev) => {
      if (
        Math.abs(prev.top - top) < 0.5 &&
        Math.abs(prev.left - left) < 0.5 &&
        prev.placement === placement
      ) {
        return prev;
      }
      return { ...prev, top, left, placement };
    });
  }, [tip.visible, tip.targetRect, tip.text]);

  if (!tip.visible || !tip.text) return null;

  return (
    <div
      ref={tooltipElRef}
      role="tooltip"
      className={`global-btn-tooltip is-${tip.placement}`}
      style={{ top: `${tip.top}px`, left: `${tip.left}px` }}
    >
      {tip.text}
    </div>
  );
};
