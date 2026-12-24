/** The editable code editor of the background script page (PLAN.md section 8.5). Unit tests pass a stand-in. */
export interface ScriptEditorView {
  text(): string;
  /** Puts in new text, as one step that Undo can take back. */
  setText(text: string): void;
  focus(): void;
  destroy(): void;
}

export type CreateScriptEditor = (options: {
  parent: HTMLElement;
  text: string;
  label: string;
  onChange: (text: string) => void;
}) => ScriptEditorView;
