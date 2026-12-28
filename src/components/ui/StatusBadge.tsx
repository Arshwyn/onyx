import React from 'react';
import { palette, offPalette, withAlpha } from '../../lib/palette';

export type BadgeStatus = 'done' | 'skipped' | 'swapped' | 'pr';

const STATUS_STYLES: Record<BadgeStatus, { label: string; bg: string; color: string; border: string }> = {
  done: { label: 'DONE', bg: withAlpha(palette.success, 0.15), color: palette.success, border: withAlpha(palette.success, 0.4) },
  pr: { label: 'PR', bg: withAlpha(offPalette.prYellow, 0.15), color: offPalette.prYellow, border: withAlpha(offPalette.prYellow, 0.4) },
  skipped: { label: 'SKIPPED', bg: withAlpha(palette.dangerStrong, 0.12), color: palette.danger, border: withAlpha(palette.dangerStrong, 0.35) },
  swapped: { label: 'SWAPPED', bg: withAlpha(palette.warning, 0.12), color: palette.warning, border: withAlpha(palette.warning, 0.35) },
};

interface StatusBadgeProps {
  status: BadgeStatus;
  label?: string; // override the default label text (status colors still apply)
}

export default function StatusBadge({ status, label }: StatusBadgeProps) {
  const s = STATUS_STYLES[status];
  return (
    <span
      style={{ background: s.bg, color: s.color, borderColor: s.border }}
      className="text-[9px] font-extrabold border rounded px-1.5 py-0.5 tracking-wide shrink-0"
    >
      {label ?? s.label}
    </span>
  );
}
