// A count chip styled like the story pills: "✓ DEV 2/5" or "✓✓ HQ 1/5". Lit when some stories have the mark, fully lit when all do.
export function MilestoneChip({ mark, label, done, total }: { mark: "✓" | "✓✓"; label: string; done: number; total: number }) {
  const all = total > 0 && done === total;
  const some = done > 0;
  const tone = all
    ? "border-emerald-500 bg-emerald-900/30 text-emerald-200"
    : some
      ? "border-emerald-700 text-emerald-300"
      : "border-line text-muted";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] leading-[1.15] ${tone}`}
      title={`${label}: ${done} of ${total} stories`}
    >
      <span className="text-[10px] leading-none text-emerald-400">{mark}</span>
      {label} {done}/{total}
    </span>
  );
}
