// Shared types of the structural code library.
//
// Rules of the library:
//  • every number taken from a code lives here once, with the code, edition
//    and (when known) the clause / table / equation it comes from;
//  • a rule is only as trustworthy as its status: "draft" means written from
//    knowledge of the code but NOT yet checked against the printed text;
//  • the engine never invents a code value — if a rule is missing, it stops.

/** A code family + edition the platform can design with. */
export type CodeId = "ECP 203" | "ECP 201" | "SBC 304" | "SBC 301" | "ACI 318" | "ASCE 7" | "EN 1992-1-1" | "EN 1991" | "EN 1998-1" | "CLINKA";

/**
 * How far a rule has been checked:
 *  draft              written from knowledge of the code, not yet checked against the printed text
 *  verified-text      checked line by line against the official printed code (clause recorded)
 *  verified-example   reproduces a published worked example within tolerance
 *  engineer-reviewed  signed off by a licensed structural engineer
 */
export type RuleStatus = "draft" | "verified-text" | "verified-example" | "engineer-reviewed";

export interface CodeRef {
  code: CodeId;
  /** edition as printed on the code, e.g. "2012"; "unconfirmed" until checked on an official copy */
  edition: string;
  /** clause, table or equation number — null until checked on the official text */
  clause: string | null;
}

export interface RuleInfo {
  id: string; // e.g. "ECP203.shear.qcu"
  ref: CodeRef;
  title: { en: string; ar: string };
  /** the equation or value as written, for reports */
  equation: string;
  status: RuleStatus;
  /** not a clause of the project's code: the platform's own method, or the Egyptian code's rule used in its place (methods.ts) */
  method?: "platform" | "egyptian";
  /** why the rule is as it is: assumptions, simplifications, what is still to verify */
  note?: { en: string; ar: string };
}

/** One step of a calculation, traceable to the rule that produced it. */
export interface CalcRecord {
  rule: string; // RuleInfo.id
  /** what was checked, e.g. "column C3, ground storey" */
  subject: { en: string; ar: string };
  inputs: Record<string, number | string>;
  output: Record<string, number | string>;
  /** for checks: demand / capacity and the verdict */
  check?: {
    demand: number; capacity: number; unit: string; ok: boolean;
    /** `capacity` is the least allowed, not the most */
    least?: boolean;
    /** not met, and no member is too weak by it: a figure given or a method chosen has to be looked at by the engineer */
    ask?: boolean;
  };
}
