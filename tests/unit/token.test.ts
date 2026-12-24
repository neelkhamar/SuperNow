import { describe, expect, it } from 'vitest';
import type { FrameToken } from '@/core/servicenow/token';
import { pickToken } from '@/core/servicenow/token';

const frame = (values: Partial<FrameToken>): FrameToken => ({
  isTop: false,
  frameName: '',
  globalToken: null,
  fieldToken: null,
  ...values,
});

describe('pickToken', () => {
  it('prefers the top page, then gsft_main, then a sysparm_ck field', () => {
    const top = frame({ isTop: true, globalToken: 'top', fieldToken: 'top field' });
    const main = frame({ frameName: 'gsft_main', globalToken: 'main' });
    expect(pickToken([main, top])).toEqual({ token: 'top', source: 'top page' });
    expect(pickToken([main, { ...top, globalToken: null }])).toEqual({ token: 'main', source: 'gsft_main frame' });
    expect(pickToken([{ ...top, globalToken: null }])).toEqual({ token: 'top field', source: 'sysparm_ck field' });
  });
  it('ignores other frames and reports when there is no token', () => {
    expect(pickToken([frame({ isTop: true }), frame({ frameName: 'other', globalToken: 'x', fieldToken: 'y' })])).toEqual({
      token: null,
      source: null,
    });
  });
});
