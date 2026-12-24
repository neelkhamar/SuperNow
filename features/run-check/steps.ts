import { PAGES, formBuilderPath, tableConfigurationPath, tableDefinitionPath } from '@/core/servicenow/urls';

/** Each step is one named read. The Options page asks for them in this order. */
export const STEPS = [
  { name: 'session', label: 'Logged in, and session token found' },
  { name: 'tables', label: 'Read sys_db_object' },
  { name: 'menu', label: 'Read sys_app_module' },
  { name: 'graphql', label: 'GraphQL lookup' },
  { name: 'batch', label: 'Batch API lookup' },
  { name: 'search', label: 'Full sys_id search time' },
  { name: 'shortcuts', label: 'One row from each table shortcut' },
  { name: 'recordNumber', label: 'Find a task by its number' },
  { name: 'xml', label: 'Record XML' },
  { name: 'codeSearch', label: 'Code search API' },
  { name: 'scriptsPage', label: 'Background script page' },
  { name: 'diffPage', label: 'Diff editor address' },
  { name: 'timeout', label: 'Read glide.ui.session_timeout' },
] as const;

export type StepName = (typeof STEPS)[number]['name'];

/** Pages that can only be checked by eye. They use the User table, which every instance has. */
export const EYE_CHECKS = [
  { label: 'Stats', path: PAGES.stats },
  { label: 'Form builder', path: formBuilderPath('sys_user') },
  { label: 'Table definition', path: tableDefinitionPath('sys_user') },
  { label: 'Table configuration', path: tableConfigurationPath('sys_user') },
  {
    label: 'Cancel my transactions',
    path: PAGES.cancelTransactions,
    note: 'This stops any of your own requests that are still running on the instance.',
  },
] as const;
