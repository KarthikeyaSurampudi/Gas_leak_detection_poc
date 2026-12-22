import { BANDS, SOURCES } from "./facts";
import styles from "./learn.module.css";

const X0 = 1500;
const X1 = 2400;
const W = 720;
const x = (nm: number) => 20 + ((nm - X0) / (X1 - X0)) * (W - 40);

/**
 * Band positions are to scale (ESA values). The methane rows only mark WHERE the literature places
 * absorption: this is a schematic, deliberately not drawn as a spectrum.
 */
export function BandsFigure({ spacecraft }: { spacecraft: keyof typeof BANDS }) {
  const b = BANDS[spacecraft];
  return (
    <figure className={styles.bands}>
      <svg
        viewBox={`0 0 ${W} 172`}
        role="img"
        aria-label={`Band 11 is centred on ${b.B11[0]} nanometres, near weak methane absorption around 1650. Band 12 is centred on ${b.B12[0]} nanometres and overlaps the stronger methane absorption at 2200 to 2300.`}
      >
        {(["B11", "B12"] as const).map((k) => {
          const [c, w] = b[k];
          return (
            <g key={k}>
              <rect
                className={styles.bandRect}
                x={x(c - w / 2)}
                y={24}
                width={x(c + w / 2) - x(c - w / 2)}
                height={112}
                rx={3}
              />
              <text className={styles.bandName} x={x(c)} y={16} textAnchor="middle">
                Band {k.slice(1)} · {c} nm
              </text>
            </g>
          );
        })}
        <text className={styles.svgNote} x={x(1760)} y={62}>
          Where methane absorbs
        </text>
        <rect className={styles.weak} x={x(1640)} y={50} width={x(1660) - x(1640)} height={18} />
        <text className={styles.svgNote} x={x(1650)} y={84} textAnchor="middle">
          weak lines, near 1650
        </text>
        <rect className={styles.strong} x={x(2200)} y={50} width={x(2300) - x(2200)} height={18} />
        <text className={styles.svgNote} x={x(2250)} y={84} textAnchor="middle">
          stronger lines, 2200–2300
        </text>
        <line className={styles.axis} x1={x(X0)} x2={x(X1)} y1={136} y2={136} />
        {[1500, 1600, 1700, 1800, 1900, 2000, 2100, 2200, 2300, 2400].map((t) => (
          <g key={t}>
            <line className={styles.axis} x1={x(t)} x2={x(t)} y1={136} y2={140} />
            <text className={styles.svgNote} x={x(t)} y={153} textAnchor="middle">
              {t}
            </text>
          </g>
        ))}
        <text className={styles.svgNote} x={W / 2} y={169} textAnchor="middle">
          Wavelength (nm), beyond what the eye can see (about 400–700)
        </text>
      </svg>
      <figcaption>
        Schematic, not a measured spectrum. Band positions and widths are to scale for Sentinel-
        {spacecraft.slice(1)} (<a href={SOURCES.sentiwiki}>ESA SentiWiki</a>); the methane marks
        show only where absorption lies (<a href={SOURCES.varon2021}>Varon et al. 2021</a>).
      </figcaption>
    </figure>
  );
}
