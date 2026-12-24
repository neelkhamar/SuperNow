import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { readAnswer } from '@/core/messaging';
import type { ShortcutId } from '@/core/registry';
import { isInstanceUrl } from '@/core/servicenow/urls';
import type { Instance } from '@/core/settings';
import type { CheckLine, CheckReport } from '@/core/storage';
import { store } from '@/core/storage';
import { pageType, reportText } from './report';
import { EYE_CHECKS, STEPS } from './steps';

interface InstanceTab {
  id: number;
  url: string;
  host: string;
}

/** One tab for each open instance. The tab the user came from wins, then the active one. */
async function findInstances(cameFrom: number | null): Promise<InstanceTab[]> {
  const tabs = await browser.tabs.query({ url: 'https://*.service-now.com/*' });
  const byHost = new Map<string, InstanceTab>();
  const rank = (tab: { id?: number; active: boolean }) => (tab.id === cameFrom ? 2 : tab.active ? 1 : 0);
  for (const tab of [...tabs].sort((a, b) => rank(b) - rank(a))) {
    if (tab.id === undefined || !isInstanceUrl(tab.url)) continue;
    const { host } = new URL(tab.url);
    if (!byHost.has(host)) byHost.set(host, { id: tab.id, url: tab.url, host });
  }
  return [...byHost.values()];
}

async function shortcutLine(): Promise<CheckLine> {
  const label = 'Palette shortcut';
  const commands = await browser.commands.getAll();
  const keys = commands.find((command) => command.name === ('open-palette' satisfies ShortcutId))?.shortcut;
  return keys
    ? { label, status: 'pass', detail: `Set to ${keys}.` }
    : {
        label,
        status: 'fail',
        detail: 'Not set. Another extension may use the same keys. Set it at chrome://extensions/shortcuts.',
      };
}

const cameFrom = () => Number(new URLSearchParams(location.search).get('tab')) || null;

export function RunCheck() {
  const [instances, setInstances] = useState<InstanceTab[] | null>(null);
  const [chosenHost, setChosenHost] = useState<string | null>(null);
  const [report, setReport] = useState<CheckReport | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const [saved, setSaved] = useState<Instance[]>([]);
  const instance = instances?.find((item) => item.host === chosenHost) ?? instances?.[0];
  const host = instance?.host;

  // Follow the open tabs, so the page needs no refresh button.
  useEffect(() => {
    let live = true;
    const refresh = () => {
      void findInstances(cameFrom()).then((found) => {
        if (live) setInstances(found);
      });
    };
    refresh();
    browser.tabs.onUpdated.addListener(refresh);
    browser.tabs.onRemoved.addListener(refresh);
    return () => {
      live = false;
      browser.tabs.onUpdated.removeListener(refresh);
      browser.tabs.onRemoved.removeListener(refresh);
    };
  }, []);

  // The instances in the settings, to offer when none is open.
  useEffect(() => {
    let live = true;
    const read = () => {
      void store.getSettings().then(({ settings }) => {
        if (live) setSaved(settings.instances);
      });
    };
    read();
    const stop = store.onSettingsChange(read);
    return () => {
      live = false;
      stop();
    };
  }, []);

  // Show the last results for this instance.
  useEffect(() => {
    let live = true;
    void (host ? store.getChecks(host) : Promise.resolve(null)).then((saved) => {
      if (live) setReport(saved);
    });
    return () => {
      live = false;
    };
  }, [host]);

  const run = useCallback(async (target: InstanceTab) => {
    setCopied('');
    let current: CheckReport = {
      ranAt: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
      extensionVersion: browser.runtime.getManifest().version,
      chromeVersion: /Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 'unknown',
      pageType: pageType(target.url),
      lines: [],
    };
    const add = (lines: CheckLine[]) => {
      current = { ...current, lines: [...current.lines, ...lines] };
      setReport(current);
    };
    add([await shortcutLine()]);
    for (const [index, step] of STEPS.entries()) {
      setProgress(`${step.label} (${index + 1} of ${STEPS.length})`);
      try {
        const sent = browser.runtime.sendMessage({ type: 'sn.request', tabId: target.id, name: step.name });
        add((await readAnswer<'sn.request'>(sent)) as CheckLine[]);
      } catch {
        add([
          {
            label: step.label,
            status: 'fail',
            detail: 'The instance tab did not answer. Keep it open on the same page, reload it and run the check again.',
          },
        ]);
      }
    }
    await store.setChecks(target.host, current);
    setProgress(null);
  }, []);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Results copied.');
    } catch {
      setCopied('Could not copy. Click this page first, then try again.');
    }
  };

  return (
    <section aria-labelledby="run-check">
      <h2 id="run-check">Run check</h2>
      <p>Tests what this extension can use on your instance. It only reads, and changes nothing.</p>

      {instances?.length === 0 && (
        <>
          <p>
            <strong>Open your ServiceNow instance in a tab and log in.</strong> This page finds it by itself.
          </p>
          {saved.length > 0 && (
            <ul className="lines links" aria-label="Your instances">
              {saved.map((item) => (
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
        </>
      )}

      {instance && instances && instances.length > 1 && !progress && (
        <label>
          Instance
          <select
            value={instance.host}
            onChange={(event) => {
              setChosenHost(event.target.value);
              setCopied('');
            }}
          >
            {instances.map((item) => (
              <option key={item.host}>{item.host}</option>
            ))}
          </select>
        </label>
      )}
      {instance && (instances?.length === 1 || progress) && <p>Instance: {instance.host}</p>}

      {instance && (
        <div className="buttons">
          {!progress && (
            <button type="button" onClick={() => void run(instance)}>
              Run check
            </button>
          )}
          {!progress && report && (
            <button type="button" onClick={() => void copy(reportText(report))}>
              Copy results
            </button>
          )}
          <span role="status">{progress ? `Checking: ${progress}. Keep the instance tab open.` : copied}</span>
        </div>
      )}

      {instance && report && (
        <>
          <p className="mute">
            {report.ranAt}. {report.pageType} page. The copied text leaves out the instance address, the session token, record data and user
            names.
          </p>
          <ul className="lines" aria-label="Results">
            {report.lines.map((line) => (
              <li key={line.label}>
                <span className={line.status}>{line.status === 'pass' ? 'Pass' : 'Fail'}</span>
                <span>
                  <strong>{line.label}</strong>
                  <br />
                  {line.detail}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {instance && (
        <>
          <h2>Check these by eye</h2>
          <p>Open each link and see that the right page appears. They use the User table as the example.</p>
          <ul className="lines links">
            {EYE_CHECKS.map((item) => (
              <li key={item.label} style={{ display: 'block' }}>
                <a href={new URL(item.path, instance.url).href} target="_blank" rel="noreferrer">
                  {item.label}
                </a>
                {'note' in item && <div className="mute">{item.note}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
