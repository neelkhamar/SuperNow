import type { browser } from 'wxt/browser';
import { HOST, IDS, ORIGIN, defaultTables, mockOptions } from '../mock/instance';
import { SECOND_HOST, SECOND_ORIGIN, expect, expectNewTab, openInstance, searchFor, test } from './fixtures';

declare const chrome: typeof browser;

/** A record that only the second instance has, in a table that only it has. */
const CLAIM = '80000000000000000000000000000008';

test.describe('two instances', () => {
  // The second instance has neither GraphQL nor the batch API, its own token, and a scoped table of its own.
  test.use({
    secondMock: {
      graphql: 'missing',
      batch: 'missing',
      tables: [...defaultTables(), { name: 'x_demo_claim', label: 'Claim', parent: '' }],
      records: { ...mockOptions().records, [CLAIM]: 'x_demo_claim' },
    },
  });

  test('the search works the same on any instance, and keeps what it learns for each one apart', async ({
    context,
    home,
    toggle,
    tabs,
    instance,
    second,
    worker,
  }) => {
    let before = await tabs();
    await searchFor(home, toggle, IDS.customAsset);
    await expectNewTab(tabs, before, `${ORIGIN}/u_asset_audit.do?sys_id=${IDS.customAsset}`);

    const other = await context.newPage();
    await openInstance(other, `${SECOND_ORIGIN}/home.do`);
    before = await tabs();
    await searchFor(other, toggle, CLAIM);
    // The record opens on the instance that has it.
    await expectNewTab(tabs, before, `${SECOND_ORIGIN}/x_demo_claim.do?sys_id=${CLAIM}`);
    // Each instance was asked with its own token.
    const tokens = (mock: typeof instance) => new Set(mock.api('/api/').map((request) => request.headers['x-usertoken']));
    expect(tokens(instance)).toEqual(new Set([instance.options.token]));
    expect(tokens(second)).toEqual(new Set([second.options.token]));

    // The first instance does not have it.
    await home.bringToFront();
    await searchFor(home, toggle, CLAIM);
    await expect(home.getByRole('alert')).toHaveText('ErrorNo record found for this sys_id.');

    const stored = await worker.evaluate(() => chrome.storage.local.get(null));
    expect(stored[`lookup:${HOST}`]).toMatchObject({ form: 'sys_id', batch: true });
    expect(stored[`lookup:${SECOND_HOST}`]).toMatchObject({ form: 'none', batch: false });
    expect(stored[`sysidTables:${HOST}`]).toEqual(['u_asset_audit']);
    expect(stored[`sysidTables:${SECOND_HOST}`]).toEqual(['x_demo_claim']);
    const names = (key: string) => (stored[key] as { tables: Array<{ name: string }> }).tables.map((table) => table.name);
    expect(names(`tables:${SECOND_HOST}`)).toContain('x_demo_claim');
    expect(names(`tables:${HOST}`)).not.toContain('x_demo_claim');
  });
});
