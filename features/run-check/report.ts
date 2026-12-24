import type { CheckReport } from '@/core/storage';
import { EYE_CHECKS } from './steps';

/** The copied text. It leaves out the instance's address, the token, record data and user names. */
export function reportText(report: CheckReport): string {
  const failed = report.lines.filter((line) => line.status === 'fail').length;
  return [
    'SuperNow: Run check results',
    `Extension ${report.extensionVersion}, Chrome ${report.chromeVersion}, ${report.ranAt}`,
    `Page type: ${report.pageType}`,
    `${report.lines.length - failed} passed, ${failed} failed`,
    '',
    ...report.lines.map((line) => `${line.status.toUpperCase()}  ${line.label}: ${line.detail}`),
    '',
    `To check by eye: ${EYE_CHECKS.map((item) => item.label).join(', ')}`,
  ].join('\n');
}

export function pageType(url: string): string {
  return new URL(url).pathname.startsWith('/now/') ? 'Next Experience' : 'Classic';
}
