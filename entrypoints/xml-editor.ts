import { EDITOR_GLOBAL } from '@/features/xml-viewer/editor-api';
import { createXmlEditor } from '@/features/xml-viewer/editor';

/** Added to a page by the worker the first time the XML viewer opens there (PLAN.md section 8.3). */
export default defineUnlistedScript(() => {
  Object.assign(globalThis, { [EDITOR_GLOBAL]: createXmlEditor });
});
