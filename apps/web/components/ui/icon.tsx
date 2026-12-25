export const ICONS = [
  'today', 'jobs', 'people', 'outreach', 'calls', 'reports', 'settings', 'search', 'plus', 'minus', 'close', 'menu', 'chevron-down', 'chevron-right',
  'chevron-left', 'arrow-up-right', 'arrow-right', 'filter', 'sort', 'more', 'calendar', 'clock', 'mail', 'send', 'reply', 'copy', 'external', 'link',
  'document', 'upload', 'download', 'edit', 'trash', 'archive', 'tag', 'note', 'building', 'location', 'phone', 'user-check', 'user-plus', 'user-minus',
  'checklist', 'pipeline', 'activity', 'trend-up', 'chart-bar', 'funnel', 'bell', 'help', 'lock', 'shield', 'key', 'integration', 'sparkles', 'bot',
  'transcript', 'microphone', 'check', 'alert', 'info', 'refresh', 'eye', 'eye-off', 'columns', 'table', 'kanban', 'drag', 'download-cloud',
] as const;
export type IconName = (typeof ICONS)[number];

/** Line icons from the pack's sprite (24px grid, 1.8 stroke, currentColor). Decorative unless a label is given. */
export function Icon({ name, size = 18, label, className }: { name: IconName; size?: 16 | 18 | 20 | 24 | 14 | 28; label?: string; className?: string }) {
  return (
    <svg width={size} height={size} className={`shrink-0 ${className ?? ''}`} aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label} focusable="false">
      <use href={`/icons/sprite.svg#icon-${name}`} />
    </svg>
  );
}
