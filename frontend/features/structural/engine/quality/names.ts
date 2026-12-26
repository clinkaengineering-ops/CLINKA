// The faults of issues.ts by name, for the reports (the page has the same words in its language files; a test keeps them the same).
import type { IssueKind } from "../issues";

export const ISSUE_NAMES: Record<IssueKind, { en: string; ar: string }> = {
  colTwice: { en: "Two columns in one place", ar: "عمودان في مكان واحد" },
  colNoBeam: { en: "Column joined to no beam", ar: "عمود لا تتصل به كمرة" },
  colVoid: { en: "Column free through an open hall", ar: "عمود حر داخل صالة مفتوحة" },
  colPlanted: { en: "Column standing on nothing", ar: "عمود لا يقف على عمود تحته" },
  colOffset: { en: "Column off the one below it", ar: "عمود مُزاح عن الذي تحته" },
  beamTwice: { en: "Two beams in one place", ar: "كمرتان في مكان واحد" },
  beamEnd: { en: "Beam end resting on nothing", ar: "طرف كمرة لا يرتكز على شيء" },
  beamNoSlab: { en: "Beam with no slab beside it", ar: "كمرة بلا بلاطة بجوارها" },
  beamInVoid: { en: "Beam crossing an opening", ar: "كمرة تقطع فتحة" },
  slabShape: { en: "Slab outline not sound", ar: "حد بلاطة غير سليم" },
  slabOverlap: { en: "Two slabs over each other", ar: "بلاطتان فوق بعضهما" },
  slabEdge: { en: "Side of a slab on no beam", ar: "ضلع بلاطة بلا كمرة تحته" },
  domeClosed: { en: "A dome is drawn and the roof under it is closed", ar: "قبة مرسومة وتحتها السقف مغلق" },
  slabGap: { en: "Floor with no slab over it", ar: "مساحة داخل الحوائط بلا بلاطة" },
  noPath: { en: "Part with no way to the foundation", ar: "جزء لا يصل حمله إلى الأساسات" },
  modelMissing: { en: "Element absent from one of the models", ar: "عنصر ناقص في أحد النماذج" },
  modelDiffers: { en: "Element not the same in all the models", ar: "عنصر يختلف بين النماذج" },
};
