// Dot-matrix numerals (5x7 grid), drawn as rounded squares like the reference design.
const G: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '%': ['11001', '11001', '00010', '00100', '01000', '10011', '10011'],
  '.': ['0', '0', '0', '0', '0', '1', '1'],
  ':': ['0', '1', '1', '0', '1', '1', '0'],
  '-': ['000', '000', '000', '111', '000', '000', '000'],
  ' ': ['00', '00', '00', '00', '00', '00', '00'],
};

export function Dots({ text, size = 8, className, label }: { text: string; size?: number; className?: string; label?: string }) {
  const gap = size * 0.28;
  const step = size + gap;
  const rects: preact.JSX.Element[] = [];
  let x = 0;
  for (const ch of text) {
    const g = G[ch] ?? G[' '];
    const w = g[0].length;
    g.forEach((row, r) => {
      for (let c = 0; c < w; c++) {
        if (row[c] === '1') rects.push(<rect key={`${x}-${r}-${c}`} x={x + c * step} y={r * step} width={size} height={size} rx={size * 0.28} />);
      }
    });
    x += w * step + step * 0.9;
  }
  const width = Math.max(0, x - step * 0.9 - gap);
  const height = 7 * step - gap;
  return (
    <svg class={className} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? text} fill="currentColor">
      {rects}
    </svg>
  );
}
