export type Bar = { label: string; passed: number; failed: number; other: number };

/** Stacked daily bars drawn in SVG. Pass/fail also differ by position and the data table below, not by colour alone. */
export function StackedBars({
  data,
  names,
}: {
  data: Bar[];
  names: { passed: string; failed: string; other: string; caption: string };
}) {
  const max = Math.max(1, ...data.map((d) => d.passed + d.failed + d.other));
  const H = 120;
  const W = 280;
  const slot = W / Math.max(1, data.length);
  return (
    <>
      <svg
        viewBox={`0 0 ${W} ${H + 18}`}
        role="img"
        aria-label={names.caption}
        className="mx-auto max-h-56 w-full"
      >
        {data.map((d, i) => {
          const x = i * slot + slot * 0.2;
          const w = slot * 0.6;
          const hp = (d.passed / max) * H;
          const hf = (d.failed / max) * H;
          const ho = (d.other / max) * H;
          return (
            <g key={d.label}>
              <rect x={x} y={H - hp} width={w} height={hp} rx={2} fill="var(--ft-ok)" />
              <rect x={x} y={H - hp - hf} width={w} height={hf} rx={2} fill="var(--ft-bad)" />
              <rect
                x={x}
                y={H - hp - hf - ho}
                width={w}
                height={ho}
                rx={2}
                fill="var(--ft-sidebar-muted)"
              />
              <text
                x={x + w / 2}
                y={H + 13}
                textAnchor="middle"
                fontSize="9"
                fill="var(--ft-muted)"
              >
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <li className="flex items-center gap-1">
          <span aria-hidden className="size-2.5 rounded-sm bg-ok" /> {names.passed}
        </li>
        <li className="flex items-center gap-1">
          <span aria-hidden className="size-2.5 rounded-sm bg-bad" /> {names.failed}
        </li>
        <li className="flex items-center gap-1">
          <span aria-hidden className="size-2.5 rounded-sm bg-sidebar-muted" /> {names.other}
        </li>
      </ul>
    </>
  );
}
