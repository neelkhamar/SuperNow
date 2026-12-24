export type Side = 'left' | 'right';

/** The two panes of the diff editor (PLAN.md section 8.7). Unit tests pass a stand-in. */
export interface DiffView {
  text(side: Side): string;
  /** Puts in new text, as one step that Undo in that pane can take back. */
  setText(side: Side, text: string): void;
  focus(side: Side): void;
  destroy(): void;
}

export type CreateDiffView = (options: { parent: HTMLElement; labels: Record<Side, string> }) => DiffView;
