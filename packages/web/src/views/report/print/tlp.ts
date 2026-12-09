/**
 * Traffic Light Protocol labels, coloured as FIRST's TLP 2.0 standard prescribes: the colour
 * on a black background, in any theme.
 */
const TLP = /\bTLP:\s*(RED|AMBER\+STRICT|AMBER|GREEN|CLEAR|WHITE)\b/i;

const COLOURS: Record<string, string> = {
  RED: '#FF2B2B',
  'AMBER+STRICT': '#FFC000',
  AMBER: '#FFC000',
  GREEN: '#33FF00',
  CLEAR: '#FFFFFF',
  WHITE: '#FFFFFF',
};

/** The TLP colour for a classification such as `TLP:AMBER+STRICT`, or null if it has none. */
export function tlpColour(classification: string): string | null {
  const m = TLP.exec(classification);
  return m ? COLOURS[m[1]!.toUpperCase()]! : null;
}
