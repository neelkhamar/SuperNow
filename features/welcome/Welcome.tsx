import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { ShortcutId } from '@/core/registry';
import type { Instance } from '@/core/settings';

/** Where Chrome lets the user choose the keys for an extension's shortcuts. */
export const SHORTCUTS_PAGE = 'chrome://extensions/shortcuts';

/** The keys Chrome gave the palette shortcut, or '' when another extension took them. */
async function paletteKeys(): Promise<string> {
  const commands = await browser.commands.getAll();
  return commands.find((command) => command.name === ('open-palette' satisfies ShortcutId))?.shortcut ?? '';
}

/** Step 2: checks with commands.getAll() that the shortcut was assigned. */
export function ShortcutStep() {
  const [keys, setKeys] = useState<string | null>(null);

  // Check again when the user comes back from Chrome's shortcut page.
  useEffect(() => {
    let live = true;
    const check = () => {
      void paletteKeys().then((found) => {
        if (live) setKeys(found);
      });
    };
    check();
    window.addEventListener('focus', check);
    return () => {
      live = false;
      window.removeEventListener('focus', check);
    };
  }, []);

  return (
    <section aria-labelledby="step-shortcut">
      <h2 id="step-shortcut">2. Check the keyboard shortcut</h2>
      {keys === null ? null : keys ? (
        <p role="status">
          On a ServiceNow page, press <kbd>{keys}</kbd> to open the palette.
        </p>
      ) : (
        <p role="status" className="warning">
          The palette has no keyboard shortcut. Another extension may use the same keys. Choose your own keys on
          Chrome&apos;s shortcut page.
        </p>
      )}
      <div className="buttons">
        <button type="button" onClick={() => void browser.tabs.create({ url: SHORTCUTS_PAGE })}>
          Change the shortcut
        </button>
      </div>
    </section>
  );
}

/** Step 3: open an instance, then run the check on the Options page. */
export function OpenStep({ instances }: { instances: readonly Instance[] }) {
  return (
    <section aria-labelledby="step-open">
      <h2 id="step-open">3. Open an instance and run the check</h2>
      <p>
        Open your ServiceNow instance in a tab and log in. Then run the check on the Options page. It tests what SuperNow
        can use on your instance, and changes nothing.
      </p>
      {instances.length > 0 && (
        <ul className="lines links" aria-label="Your instances">
          {instances.map((item) => (
            <li key={item.host} style={{ display: 'block' }}>
              <a href={`https://${item.host}/`} target="_blank" rel="noreferrer">
                Open {item.alias}
              </a>{' '}
              <span className="mute">
                {item.host}, {item.env}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="links">
        <a href="/options.html" target="_blank">
          Open Options
        </a>
      </p>
    </section>
  );
}
