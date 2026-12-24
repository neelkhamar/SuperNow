export type TokenSource = 'top page' | 'gsft_main frame' | 'sysparm_ck field';

export interface FrameToken {
  isTop: boolean;
  frameName: string;
  globalToken: string | null;
  fieldToken: string | null;
}

export interface TokenResult {
  token: string | null;
  source: TokenSource | null;
}

/**
 * Runs inside the page (MAIN world), so it must not use anything from outside
 * its own body.
 */
export function readFrameToken(): FrameToken {
  const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
  const field = document.querySelector<HTMLInputElement>('input[name="sysparm_ck"]');
  return {
    isTop: window === window.top,
    frameName: window.name,
    globalToken: text((window as unknown as { g_ck?: unknown }).g_ck),
    fieldToken: text(field?.value),
  };
}

/** Order from PLAN.md section 5.4: top page, gsft_main frame, then a sysparm_ck field. */
export function pickToken(frames: readonly FrameToken[]): TokenResult {
  const top = frames.find((frame) => frame.isTop);
  const main = frames.find((frame) => !frame.isTop && frame.frameName === 'gsft_main');
  if (top?.globalToken) return { token: top.globalToken, source: 'top page' };
  if (main?.globalToken) return { token: main.globalToken, source: 'gsft_main frame' };
  const field = top?.fieldToken ?? main?.fieldToken ?? null;
  return field ? { token: field, source: 'sysparm_ck field' } : { token: null, source: null };
}
