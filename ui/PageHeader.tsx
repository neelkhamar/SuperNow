/**
 * The top of the extension's own pages, Options and welcome (PLAN.md section 9):
 * the icon beside the name. The icon is decoration, so it has no text of its own.
 */
export function PageHeader() {
  return (
    <header className="page-header">
      <img src="/icon/48.png" srcSet="/icon/48.png 1x, /icon/128.png 2x" width={48} height={48} alt="" />
      <h1>SuperNow</h1>
    </header>
  );
}
