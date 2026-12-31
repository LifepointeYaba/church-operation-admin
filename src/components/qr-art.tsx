import QRCode from "qrcode"

/** The church's QR code: brown squares with rounded corner eyes. Dark on white, so every phone camera reads it. */
export function QrArt({ url, className, label }: { url: string; className?: string; label: string }) {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" })
  const n = modules.size
  const inEye = (x: number, y: number) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7)
  let d = ""
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!modules.get(y, x) || inEye(x, y)) continue
      let w = 1
      while (x + w < n && modules.get(y, x + w) && !inEye(x + w, y)) w++
      d += `M${x} ${y}h${w}v1h-${w}z`
      x += w - 1
    }
  }
  return (
    <svg role="img" aria-label={label} viewBox={`-2 -2 ${n + 4} ${n + 4}`} className={className} shapeRendering="geometricPrecision">
      <rect x={-2} y={-2} width={n + 4} height={n + 4} fill="#fff" />
      <path d={d} fill="#5a2804" shapeRendering="crispEdges" />
      {[[0, 0], [n - 7, 0], [0, n - 7]].map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <rect x={x + 0.5} y={y + 0.5} width={6} height={6} rx={1.8} fill="none" stroke="#5a2804" />
          <rect x={x + 2} y={y + 2} width={3} height={3} rx={1} fill="#c2410c" />
        </g>
      ))}
    </svg>
  )
}
