// Eigene Strichzeichen (24er-Raster). Schriftzeichen wie ✉ oder ▦ sehen auf jedem Gerät anders aus oder werden zu Emojis.
import Svg, { Circle, Path, Rect } from 'react-native-svg';

const P = {
  heute: <><Circle cx={12} cy={12} r={8.5} /><Path d="M12 7.5V12l3 2" /></>,
  termine: <><Rect x={4} y={5.5} width={16} height={14.5} rx={3} /><Path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4" /></>,
  nachrichten: <Path d="M6.5 5h11A2.5 2.5 0 0 1 20 7.5v6a2.5 2.5 0 0 1-2.5 2.5H12l-4.5 3.5V16h-1A2.5 2.5 0 0 1 4 13.5v-6A2.5 2.5 0 0 1 6.5 5Z" />,
  ich: <><Circle cx={12} cy={8.5} r={3.8} /><Path d="M4.8 19.8c.9-3.4 3.7-5.2 7.2-5.2s6.3 1.8 7.2 5.2" /></>,
  rezept: <><Path d="M7.5 3.5h6L18 8v10a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5Z" /><Path d="M13.2 3.8V8H18M8.5 12.5h6M8.5 16h4" /></>,
  pille: <><Rect x={2.8} y={8} width={18.4} height={8} rx={4} transform="rotate(-45 12 12)" /><Path d="m9.2 9.2 5.6 5.6" /></>,
  praxis: <><Path d="M6 4v5a4.5 4.5 0 0 0 9 0V4M10.5 13.5v2a4.5 4.5 0 0 0 9 0v-2" /><Circle cx={19.5} cy={11.5} r={1.8} /></>,
  unterwegs: <><Path d="M3 6.5h11v10H3zM14 10h3.6l3.4 3.4v3.1h-7z" /><Circle cx={7.3} cy={17.5} r={1.9} /><Circle cx={17.3} cy={17.5} r={1.9} /></>,
  apotheke: <><Rect x={4} y={4} width={16} height={16} rx={4} /><Path d="M12 8.2v7.6M8.2 12h7.6" /></>,
  verlauf: <Path d="M5 19.5V13M10 19.5V8M15 19.5v-9M20 19.5v-15" />,
  autopilot: <><Path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4" /><Path d="M19.8 3.6v3.6h-3.6M9 12.2l2.2 2.2 4-4.4" /></>,
  glocke: <Path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5l1.5-1.5ZM10 20.5h4" />,
  reise: <><Rect x={4} y={8} width={16} height={11.5} rx={2.5} /><Path d="M9 8V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v2M9 8v11.5M15 8v11.5" /></>,
  geraet: <><Rect x={7} y={3} width={10} height={18} rx={2.5} /><Path d="M11 18h2" /></>,
  schloss: <><Rect x={5.5} y={10.5} width={13} height={9.5} rx={2.5} /><Path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  zaehlen: <><Path d="M8.5 4v16M15.5 4v16M4 9h16M4 15h16" /></>,
  dringend: <><Circle cx={12} cy={12} r={8.5} /><Path d="M12 7.5v5.3M12 16.2v.1" /></>,
  check: <Path d="m5.5 12.5 4.3 4.3 8.7-9.6" />,
  pfeil: <Path d="M5 12h14M13 6l6 6-6 6" />,
  winkel: <Path d="m9.5 6 6 6-6 6" />,
  zurueck: <Path d="m14.5 6-6 6 6 6" />,
  loeschen: <Path d="M9 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-6-6 6-6ZM11.5 9.5l5 5M16.5 9.5l-5 5" />,
} as const;
export type IconName = keyof typeof P;

/** Immer dekorativ: Die Bedeutung steht daneben als Wort. */
export function Icon({ name, size = 24, color, width = 1.75 }: { name: IconName; size?: number; color: string; width?: number }) {
  return (
    <Svg aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      {P[name]}
    </Svg>
  );
}
