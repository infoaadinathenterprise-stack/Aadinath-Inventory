import type { Run } from '@/lib/productOrder';

// The heading drawn before each group of products when a product list is in
// use (Stock → Arrange). `run` comes from sectionRuns(). Pass colSpan to get a
// table row instead of a block. An untitled run that follows another one gets
// a plain divider; the very first untitled run gets nothing.
export default function RunHead({ run, colSpan }: { run: Run<unknown>; colSpan?: number }) {
  if (!run.title && !run.divider) return null;
  if (colSpan) return <tr className={run.title ? 'ops-gheadrow' : 'ops-gdivrow'}><td colSpan={colSpan}>{run.title}</td></tr>;
  return run.title ? <div className="ops-ghead">{run.title}</div> : <div className="ops-gdiv" />;
}
