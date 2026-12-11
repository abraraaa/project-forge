"use client";

// The five anchor slots, one chip row each. Options are curated equivalents
// only — an arbitrary movement here silently un-programmes the user.
import { T } from "@/lib/tokens";
import { MAIN_LIFT_FUNCTIONAL_EQUIVALENTS, MAIN_LIFT_GROUPS, mainLiftOptions } from "@/lib/programme";

// startKg(name): the weight that lift would start at for this lifter (its
// own working weight, or a cold start from the muscle's anchor), or null.
// Shown on every chip so a swap is a known step, not a gamble.
export default function MainLiftEditor({ mainLifts = {}, onChange, startKg = null }) {
  return (
    <div>
      {Object.keys(MAIN_LIFT_FUNCTIONAL_EQUIVALENTS).map((canonical) => {
        const chosen = mainLifts[canonical] || canonical;
        return (
          <div key={canonical} style={{padding:"12px 2px",borderBottom:`1px solid ${T.rule}`}}>
            <div style={{fontSize:12,color:T.ink2,marginBottom:7}}>{MAIN_LIFT_GROUPS[canonical] || canonical}</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
              {mainLiftOptions(canonical).map((opt) => {
                const sel = opt === chosen;
                const kg = startKg ? startKg(opt) : null;
                // The default is named only once you've left it, so the way back is findable.
                const showDefault = opt === canonical && chosen !== canonical;
                return (
                  <button key={opt} onClick={()=>onChange(canonical, opt)}
                    aria-pressed={sel}
                    aria-label={`${opt}${opt === canonical ? ", programme default" : ""}${kg != null ? `, ${sel ? "working at" : "starts at"} ${kg} kg` : ""}`}
                    style={{
                      padding:"7px 11px",borderRadius:T.rSm,cursor:"pointer",
                      fontFamily:T.text,fontSize:13,
                      border:"none",
                      background:sel?T.surface:"transparent",
                      boxShadow:sel?T.elev:"none",
                      color:sel?T.ink:T.ink2,
                      transition:`background 180ms ${T.ease}, color 180ms ${T.ease}`,
                    }}>
                    {opt}
                    {kg != null && (
                      <span aria-hidden="true" style={{marginLeft:7,fontFamily:T.measured,fontSize:11,color:T.ink2}}>{kg}<span style={{fontFamily:T.text}}> kg</span></span>
                    )}
                    {showDefault && (
                      <span aria-hidden="true" style={{marginLeft:6,fontSize:11,color:T.ink2}}>· default</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
