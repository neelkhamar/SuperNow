/**
 * Line icons, each one path. Their stroke and fill are in the `.glyph` rule of theme.css, so
 * that each icon is one small element: a result list draws 60 of them on every key.
 * A circle or an ellipse is drawn as two arcs.
 */
function Icon({ d }: { d: string }) {
  return (
    <svg className="glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const SearchIcon = () => <Icon d="M18 11a7 7 0 1 1-14 0 7 7 0 1 1 14 0M20 20l-4-4" />;
export const CloseIcon = () => <Icon d="M6 6l12 12M18 6 6 18" />;
export const InfoIcon = () => <Icon d="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 8v.01" />;
export const ErrorIcon = () => <Icon d="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9l6 6M15 9l-6 6" />;
export const RefreshIcon = () => <Icon d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />;
/** Table definition. */
export const DatabaseIcon = () => (
  <Icon d="M20 5a8 3 0 1 1-16 0 8 3 0 1 1 16 0M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
);
/** Form builder. */
export const ColumnsIcon = () => <Icon d="M4 5h6M4 10h6M4 15h6M4 20h6M14 5h6M14 10h6M14 15h6M14 20h6" />;
/** Table configuration. */
export const GearIcon = () => (
  <Icon d="M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2 19 19M19 5l-2.8 2.8M7.8 16.2 5 19" />
);
export const LinkIcon = () => (
  <Icon d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
);
