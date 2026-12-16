// Hero background, in the CLINKA identity:
//  • a blueprint grid that drifts very slowly (engineering paper),
//  • faint floor-plan lines that draw themselves once,
//  • <HeroLogoMark/>: the real CLINKA house mark — the teal and copper halves
//    slide in from each side and LINK together (Civil Link), then float gently.
// Pure SVG + CSS, no canvas. With "reduce motion" on, everything is shown in
// its final place without movement (see the .bp-* rules in globals.css).
import { cn } from "@/utils/cn";

export const MARK_COPPER_PATH =
  "M740.26,201.78v769.7c0,7.21,5.84,13.05,13.05,13.05h118.73c7.21,0,13.05-5.84,13.05-13.05V451.58l237.78,159.38v360.52c0,7.21,5.84,13.05,13.05,13.05h118.73c7.21,0,13.05-5.84,13.05-13.05v-419.12c0-11.68-5.82-22.6-15.53-29.1l-493.96-331.04c-7.65-5.13-17.93.36-17.93,9.57Z";
export const MARK_TEAL_PATH =
  "M149.22,984.52h497.47c7.21,0,13.05-5.84,13.05-13.05v-118.73c0-7.21-5.84-13.05-13.05-13.05h-369.56v-228.75l237.78-159.38v130.27c0,7.21,5.84,13.05,13.05,13.05h118.73c7.21,0,13.05-5.84,13.05-13.05V201.79c0-9.21-10.28-14.7-17.93-9.57l-493.96,331.03c-9.71,6.5-15.53,17.42-15.53,29.1v415.26c0,9.34,7.57,16.91,16.91,16.91Z";

/** Floor-plan sketch lines (viewBox 0 0 1200 500). */
const PLAN: string[] = [
  "M40 460 H1160",
  "M40 485 H1160 M40 472 V498 M1160 472 V498",
  "M120 140 H560 V420 H120 Z",
  "M560 220 H900 V420 H560",
  "M300 140 V300 H120",
  "M740 220 V420",
  "M380 420 A60 60 0 0 1 440 360",
  "M820 420 A50 50 0 0 0 770 370",
];

export function BlueprintBackground({ className }: { className?: string }) {
  return (
    <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden="true">
      <div className="absolute -inset-[120px] bp-grid bp-drift opacity-80 dark:opacity-60" />
      <svg
        viewBox="0 0 1200 500"
        // On the text side only (start = right in Arabic), so the logo stays alone.
        className="absolute bottom-0 start-0 w-full opacity-[0.14] dark:opacity-[0.16] lg:w-[56%]"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        preserveAspectRatio="xMidYMax meet"
      >
        {/* Draws, holds, erases and redraws forever: the page always feels alive. */}
        <g className="text-brand-teal dark:text-electric-300" stroke="currentColor" strokeWidth={2.5}>
          {PLAN.map((d, i) => (
            <path key={d} d={d} pathLength={1} className="bp-draw-loop" style={{ animationDelay: `${i * 0.35}s` }} />
          ))}
        </g>
      </svg>
      {/* fade into the page below */}
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-b from-transparent to-brand-ice dark:to-slate-950" />
    </div>
  );
}

/** The CLINKA mark, large and faded, whose two halves link together. */
export function HeroLogoMark({ className }: { className?: string }) {
  // The wrapper takes the placement classes; the float animation stays on the
  // inner svg so the two never fight over `transform`.
  return (
    <div aria-hidden="true" className={cn("pointer-events-none select-none", className)}>
      <svg viewBox="120 160 1180 860" className="block h-auto w-full overflow-visible bp-float">
        <path d={MARK_TEAL_PATH} className="fill-brand-teal bp-link-start" />
        <path d={MARK_COPPER_PATH} className="fill-brand-copper bp-link-end" />
      </svg>
    </div>
  );
}
