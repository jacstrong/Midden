/**
 * A coarse world outline for the day and night map, small enough to ship in the kiosk bundle
 * with no map service (many Midden servers are offline). Each 5° band of latitude lists the
 * longitudes that are land; the map draws it as a grid of dots, so the coarseness reads as a
 * style. Hand-drawn from general geography: good for a wall, not for navigation.
 */
type Band = readonly [lat: number, land: readonly (readonly [number, number])[]];

const BANDS: readonly Band[] = [
  [
    82.5,
    [
      [-90, -62],
      [-60, -20],
    ],
  ],
  [
    77.5,
    [
      [-120, -75],
      [-72, -18],
      [10, 28],
      [45, 65],
      [90, 105],
    ],
  ],
  [
    72.5,
    [
      [-162, -142],
      [-125, -75],
      [-55, -20],
      [52, 60],
      [68, 72],
      [80, 115],
      [125, 155],
    ],
  ],
  [
    67.5,
    [
      [-180, -172],
      [-165, -60],
      [-52, -25],
      [-24, -14],
      [12, 180],
    ],
  ],
  [
    62.5,
    [
      [-165, -94],
      [-78, -64],
      [-50, -40],
      [-23, -14],
      [5, 143],
      [155, 180],
    ],
  ],
  [
    57.5,
    [
      [-160, -94],
      [-80, -61],
      [-7, -2],
      [5, 18],
      [21, 140],
      [155, 163],
    ],
  ],
  [
    52.5,
    [
      [-130, -56],
      [-10, 2],
      [4, 142],
      [156, 162],
    ],
  ],
  [
    47.5,
    [
      [-125, -53],
      [-5, 135],
      [141, 146],
    ],
  ],
  [
    42.5,
    [
      [-124, -70],
      [-9, 28],
      [41, 47],
      [53, 130],
      [139, 145],
    ],
  ],
  [
    37.5,
    [
      [-123, -76],
      [-9, -1],
      [8, 11],
      [12, 16],
      [21, 49],
      [54, 128],
      [132, 141],
    ],
  ],
  [
    32.5,
    [
      [-118, -80],
      [-10, 12],
      [20, 122],
      [130, 132],
    ],
  ],
  [
    27.5,
    [
      [-115, -97],
      [-83, -80],
      [-14, 34],
      [36, 50],
      [56, 122],
    ],
  ],
  [
    22.5,
    [
      [-106, -97],
      [-84, -75],
      [-17, 37],
      [39, 60],
      [68, 117],
      [120, 122],
    ],
  ],
  [
    17.5,
    [
      [-105, -88],
      [-74, -66],
      [-17, 39],
      [42, 53],
      [73, 84],
      [93, 109],
      [120, 122],
    ],
  ],
  [
    12.5,
    [
      [-92, -83],
      [-73, -62],
      [-17, 51],
      [74, 80],
      [98, 109],
      [121, 126],
    ],
  ],
  [
    7.5,
    [
      [-83, -52],
      [-13, 49],
      [79, 82],
      [98, 104],
      [122, 126],
    ],
  ],
  [
    2.5,
    [
      [-80, -50],
      [9, 42],
      [96, 104],
      [109, 119],
      [120, 125],
    ],
  ],
  [
    -2.5,
    [
      [-81, -44],
      [9, 41],
      [100, 106],
      [110, 117],
      [119, 123],
      [131, 151],
    ],
  ],
  [
    -7.5,
    [
      [-80, -35],
      [12, 40],
      [105, 115],
      [138, 148],
    ],
  ],
  [
    -12.5,
    [
      [-77, -38],
      [13, 41],
      [48, 50],
      [130, 137],
      [141, 144],
    ],
  ],
  [
    -17.5,
    [
      [-71, -39],
      [12, 38],
      [44, 50],
      [122, 146],
    ],
  ],
  [
    -22.5,
    [
      [-70, -41],
      [14, 36],
      [43, 48],
      [114, 151],
    ],
  ],
  [
    -27.5,
    [
      [-71, -48],
      [15, 33],
      [113, 154],
    ],
  ],
  [
    -32.5,
    [
      [-72, -52],
      [18, 28],
      [115, 124],
      [135, 152],
    ],
  ],
  [
    -37.5,
    [
      [-73, -57],
      [140, 150],
      [174, 178],
    ],
  ],
  [
    -42.5,
    [
      [-74, -63],
      [145, 148],
      [170, 174],
    ],
  ],
  [
    -47.5,
    [
      [-75, -66],
      [166, 169],
    ],
  ],
  [
    -52.5,
    [
      [-75, -68],
      [-61, -58],
    ],
  ],
  [-62.5, [[-64, -56]]],
  [
    -67.5,
    [
      [-70, -60],
      [40, 165],
    ],
  ],
  [
    -72.5,
    [
      [-150, -60],
      [-20, 165],
    ],
  ],
  [
    -77.5,
    [
      [-145, -60],
      [-30, 165],
    ],
  ],
  [-82.5, [[-180, 180]]],
  [-87.5, [[-180, 180]]],
];

export function isLand(lat: number, lon: number): boolean {
  const band = BANDS.find(([c]) => Math.abs(c - lat) <= 2.5);
  return !!band && band[1].some(([a, b]) => lon >= a && lon <= b);
}

/** Land dots on a grid of `step` degrees, as [lat, lon]. */
export function landDots(step = 2.5): [number, number][] {
  const out: [number, number][] = [];
  for (let lat = 90 - step / 2; lat > -90; lat -= step)
    for (let lon = -180 + step / 2; lon < 180; lon += step)
      if (isLand(lat, lon)) out.push([lat, lon]);
  return out;
}

const RAD = Math.PI / 180;

/** Where the sun is overhead at `date`: [lat, lon] in degrees (good to a degree or so). */
export function subsolarPoint(date: Date): [number, number] {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = (date.getTime() - start) / 86_400_000;
  const g = (2 * Math.PI * (day - 1)) / 365;
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g);
  // Equation of time, minutes.
  const eot =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));
  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  let lon = -((utcMin + eot) / 4 - 180);
  lon = ((lon + 540) % 360) - 180;
  return [decl / RAD, lon];
}

/** Height of the sun above the horizon, as its sine: below 0 is night. */
export function sunHeight(lat: number, lon: number, sun: [number, number]): number {
  const [sl, sn] = sun;
  return (
    Math.sin(lat * RAD) * Math.sin(sl * RAD) +
    Math.cos(lat * RAD) * Math.cos(sl * RAD) * Math.cos((lon - sn) * RAD)
  );
}
