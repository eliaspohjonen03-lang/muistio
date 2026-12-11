// Small line icons for the desktop sidebar and pane buttons.
const P: Record<string, string> = {
  home: 'M3 9.5 10 4l7 5.5V16a1 1 0 0 1-1 1h-3.5v-4.5h-5V17H4a1 1 0 0 1-1-1z',
  map: 'M7 6.6l6-1M6.2 7.9l3.3 5.2M14 7l-2.6 6',
  notes: 'M6 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 7.5h6M7 10.5h6M7 13.5h4',
  search: 'M13 13l4 4',
  layers: 'M10 3 3 7l7 4 7-4zM3 11l7 4 7-4',
  gear: 'M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6',
  full: 'M3 7.5V3h4.5M12.5 3H17v4.5M17 12.5V17h-4.5M7.5 17H3v-4.5',
  unfull: 'M7.5 3v4.5H3M12.5 3v4.5H17M17 12.5h-4.5V17M3 12.5h4.5V17',
  x: 'M5 5l10 10M15 5 5 15',
  trash: 'M3.5 6h13M8 6V4h4v2M5.5 6l1 11h7l1-11M8.5 9v5M11.5 9v5',
  expand: 'M5 5.5l5 4 5-4M5 10.5l5 4 5-4',
  collapse: 'M5 14.5l5-4 5 4M5 9.5l5-4 5 4',
  left: 'M12 4 6 10l6 6',
  right: 'm8 4 6 6-6 6',
  down: 'm4 8 6 6 6-6',
}
const C: Record<string, [number, number, number][]> = {
  map: [
    [5, 6, 2.2],
    [15, 5, 2.2],
    [10.5, 15, 2.2],
  ],
  search: [[9, 9, 5]],
  gear: [[10, 10, 3]],
}

export function Icon({ n }: { n: string }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      {P[n] && <path d={P[n]} />}
      {C[n]?.map(([cx, cy, r], i) => <circle key={i} cx={cx} cy={cy} r={r} />)}
    </svg>
  )
}
