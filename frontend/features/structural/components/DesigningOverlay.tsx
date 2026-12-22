"use client";

import { useI18n } from "@/i18n";

/**
 * Shown while the structure is being designed. The design runs in the browser
 * and keeps the page's main thread busy for a few seconds, so everything here
 * moves with `transform` and `opacity` only: the browser keeps those running
 * on its compositor while the calculation holds the page.
 */
export function DesigningOverlay({ steps }: { steps?: string[] }) {
  const { t } = useI18n();
  const lines = steps ?? [t("st.designing.1"), t("st.designing.2"), t("st.designing.3"), t("st.designing.4")];
  return (
    <div role="status" aria-live="polite" className="fixed inset-0 z-[80] flex items-center justify-center bg-[#041f20]/80 backdrop-blur-sm">
      <style>{`
        @keyframes clk-rise { 0%, 8% { transform: scaleY(0); } 30%, 86% { transform: scaleY(1); } 100% { transform: scaleY(0); } }
        @keyframes clk-span { 0%, 34% { transform: scaleX(0); opacity: 0; } 52%, 86% { transform: scaleX(1); opacity: 1; } 100% { transform: scaleX(0); opacity: 0; } }
        @keyframes clk-slab { 0%, 56% { opacity: 0; transform: translateY(6px); } 72%, 86% { opacity: 1; transform: translateY(0); } 100% { opacity: 0; transform: translateY(0); } }
        @keyframes clk-spin { to { transform: rotate(360deg); } }
        @keyframes clk-step { 0% { opacity: 0; transform: translateY(8px); } 6%, 22% { opacity: 1; transform: translateY(0); } 28%, 100% { opacity: 0; transform: translateY(-8px); } }
        @keyframes clk-bar { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }
        .clk-col { transform-origin: bottom; animation: clk-rise 2.4s cubic-bezier(.2,.8,.2,1) infinite; }
        .clk-beam { transform-origin: left; animation: clk-span 2.4s cubic-bezier(.2,.8,.2,1) infinite; }
        .clk-slab { animation: clk-slab 2.4s ease-out infinite; }
        .clk-ring { animation: clk-spin 1.6s linear infinite; }
        .clk-step { opacity: 0; animation: clk-step 8s linear infinite; }
        .clk-bar { animation: clk-bar 1.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .clk-col, .clk-beam, .clk-slab, .clk-ring, .clk-bar { animation-duration: 6s; } }
      `}</style>
      <div className="w-[min(92vw,26rem)] rounded-3xl border border-white/10 bg-gradient-to-br from-[#062a2b] via-[#0b3b3c] to-[#12595a] p-8 text-center text-white shadow-2xl">
        {/* a frame going up: three columns, two floors of beams, the slab */}
        <div className="relative mx-auto h-36 w-36">
          <div className="clk-ring absolute inset-0 rounded-full border-2 border-white/10 border-t-[#f0a35e]" />
          <div className="absolute inset-6">
            {[0, 1, 2].map((k) => (
              <span key={k} className="clk-col absolute bottom-0 w-[9%] rounded-sm bg-white/90" style={{ left: `${6 + k * 39.5}%`, height: "100%", animationDelay: `${k * 0.12}s` }} />
            ))}
            {[0, 1].map((k) => (
              <span key={k} className="clk-beam absolute left-[6%] h-[7%] w-[88%] rounded-sm bg-[#f0a35e]" style={{ top: `${k === 0 ? 46 : 0}%`, animationDelay: `${k * 0.18}s` }} />
            ))}
            <span className="clk-slab absolute -left-[4%] -top-[9%] h-[5%] w-[108%] rounded-sm bg-white/60" />
          </div>
        </div>
        <p className="mt-5 text-xs font-semibold tracking-[0.3em] text-white/60">CLINKA</p>
        <p className="mt-1 text-lg font-bold">{t("st.designing.title")}</p>
        <div className="relative mt-2 h-6 text-sm text-teal-100/90">
          {lines.map((line, k) => (
            <span key={k} className="clk-step absolute inset-x-0" style={{ animationDelay: `${k * 2}s` }}>
              {line}
            </span>
          ))}
        </div>
        <div className="mx-auto mt-5 h-1 w-40 overflow-hidden rounded-full bg-white/10">
          <span className="clk-bar block h-full w-2/5 rounded-full bg-[#f0a35e]" />
        </div>
      </div>
    </div>
  );
}
