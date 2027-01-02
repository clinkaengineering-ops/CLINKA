"use client";

import { sheetProjects } from "../engine/projects";
import { planBuildings } from "../engine/buildings";
import { findWings, wingDrawing, withoutWings } from "../engine/wings";
import { checkStatus, noteChecks } from "../engine/checkStatus";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { IconUpload, IconLayers, IconFile } from "@/components/Icons";
import { translate, useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { parseDxf, DxfError, decodeDxfBytes, isXrefOnly } from "../engine/dxfParser";
import { resolveApiBaseUrl } from "@/lib/apiBaseUrl";
import { detectWalls } from "../engine/walls";
import { windowMarks } from "../engine/windowShapes";
import { DesignQuestions, suggestedSystem } from "./DesignQuestions";
import { cropToSheet, findSheets, plansApart, type Sheet, sheetOfArea } from "../engine/sheets";
import { pickDesignFloor } from "../engine/groundFirst";
import { pickGroundFloor, pickTypicalFloor, type TypicalPick } from "../engine/typicalFloor";
import { GroundCheckPanel } from "./GroundCheckPanel";
import { SiteCard } from "./SiteCard";
import { readPool, readSite } from "../engine/siteRead";
import { AreaPicker } from "./AreaPicker";
import { ScanStep } from "./ScanStep";
import { isPicture, loadPicture, loadScannedPage } from "./scanLoad";
import { backdropOf, scanProjectKey, tracedDrawing, type ScanSource } from "../engine/scanTrace";
import { readCores } from "../engine/coreReading";
import { climbingStairs, findStairs, findSteps } from "../engine/stairs";
import { proposeLayout } from "../engine/layout";
import { DEFAULT_INPUTS, PRESETS, designStructure, roofLayoutOf } from "../engine/design";
import { MissingDataError, checkDesignInputs, type MissingItem } from "../engine/codes/basis";
import { buildCalcReport } from "../engine/codes/report";
import { buildDrawingSet, restamp } from "../engine/drawings";
import { DrawingSheets } from "./DrawingSheets";
import { ModelViewer3D } from "./ModelViewer3D";
import { ConcreteView3D } from "./ConcreteView3D";
import { FoundationCard } from "./FoundationCard";
import { roofPlan } from "../engine/roofRooms";
import { storeyMap } from "../engine/storeyMap";
import { basementHeight, buildingQuestions, groundApart, placedPool, poolOnRoof } from "../engine/buildingConfirm";
import { poolOf } from "../engine/siteWorks";
import { withSite, withoutSite } from "../engine/siteInputs";
import { BuildingConfirmCard } from "./BuildingConfirmCard";
import { DesigningOverlay } from "./DesigningOverlay";
import { UnreadNotice } from "./UnreadNotice";
import { UploadRequirements } from "./UploadRequirements";
import { PreCheckCard } from "./PreCheckCard";
import { ReadingReview, groupAsks, type ReviewFloor } from "./ReadingReview";
import { PdfSize } from "./PdfSize";
import { applyAnswers, reviewReading, type Answers } from "../engine/readingReview";
import { SlopedBeamsCard } from "./SlopedBeamsCard";
import { levelDrawing } from "../engine/level";
import { applyLayerRoles, guessLayerRoles, type LayerRole } from "../engine/layerRoles";
import { AI_MAX_LAYERS, AI_MAX_SHEETS, aiReadingAvailable, askAiReading, type AiSheetKind } from "../aiReading.api";
import { AiReadingPanel, aiErrorReason, type AiState } from "./AiReadingPanel";
import { drawingPng } from "./sheetImage";
import { LayersCard } from "./LayersCard";
import { offAxisWalls, unreadGeometry } from "../engine/unread";
import { unitsText, validationDetail } from "../engine/validationText";
import { arLabel } from "../engine/drawings";
import { StructuralRating } from "./StructuralFeedback";
import Link from "next/link";
import { useDownloadGate, GateDialog } from "../plans/useDownloadGate";
import { newUid, type FreeBeam, type FreeColumn } from "../engine/freeElements";
import { EditorWorkspace, type EditorFloor, type EditorStart } from "./EditorWorkspace";
import { RecentProjects } from "./RecentProjects";
import { copyToAccount, copyWanted, type CopyResult } from "./accountProjects";
import useAuthStore from "@/store/authStore";
import { loadProject, NEWER, projectId, sizeMark, projectToRestore, saveDrawing, saveState, stampSave, laterSave, setOpenProject, setRestoring } from "./projectStore";
import { ReviewStrip, type ReviewState } from "./ReviewStrip";
import { QualityPanel } from "./QualityPanel";
import type { QualityContext } from "../engine/quality/independent";
import { qualityCsv } from "../engine/quality/reportCsv";
import { revisionOf, withRevision } from "../engine/quality/versions";
import { runQuality, type QualityRun } from "../engine/quality/run";
import { stampChecks } from "../engine/quality/designChecks";
import { storeyFromStairs } from "../engine/stairStorey";
import { storeyHeights } from "../engine/storeys";
import { StairStoreyNote } from "./StairStoreyNote";
import { ChecksList, NoticeList, Remarks, type Notice } from "./ReviewNotices";
import { LiftCoreCard, type SayLiftCore } from "./LiftCoreCard";
import { SystemCompareCard } from "./SystemCompareCard";
import { StandOutCard, type StandFloor } from "./StandOutCard";
import { setStand } from "../engine/standOut";
import { trySystem } from "../engine/systemCompare";
import { designExtras, groundPlanOf, otherPlans, roomsCeiling, throughFloors, withRoomPosts, type BuildingPlans } from "../engine/wholeBuilding";
import { projectKeyOfFile } from "../plans/plans";
import { blocksDesign, planDoubt } from "../engine/planCheck";
import { factsOfPlan, preCheck } from "../engine/preCheck";
import { classifySheets, columnsAgainstPlans, levelMarks, listFloors, openedFloor, planParts, repeatsThatDiffer, storeyDoubt, storeyLevels, storeysUnderRoof, titlesAgainstLevels, withoutRoofRooms, type SheetRole } from "../engine/buildingFloors";
import { floorSequence, shareFloorSlabs } from "../engine/floorDesign";
import { BuildingFloorsCard } from "./BuildingFloorsCard";
import { FloorPlan, FloorsDesignCard, floorId } from "./FloorsDesignCard";
import { realFloors, storeyName } from "../engine/floorSet";
import { buildPackage } from "./deliverable";
import { buildingSchedulesCsv } from "../engine/schedules";
import { barSchedule, barScheduleCsv } from "../engine/bbs";
import { columnLevels } from "../engine/levels";
import { reportNames } from "../engine/elementNames";
import { sampleVillaDxf } from "../engine/sampleVilla";
import type { DesignInputs, Layout, PanelSystem, SlabSystem, ParsedDrawing, Pt, Wall } from "../engine/types";
import { PlanCanvas, type CanvasMode, type EditTool } from "./PlanCanvas";
import { SpecialElements } from "./SpecialElements";
import { NO_EDITS, isEdited, onOldPlacing, onPlacing, type LayoutEdits } from "../engine/edits";
import { buildLearningRecord, learningRecordProblem } from "../engine/learning";
import { ANOMALY, columnSizeOf, findAnomalies } from "../engine/anomalies";
import { proposeWithSystems } from "../engine/systemChoice";
import { detectPdfScale, pdfToDxf, type PdfPage, type PdfScale } from "../engine/pdfReader";
import { loadPdfPages } from "./pdfLoad";
import { combineDrawings, fileTitle } from "../engine/multiFile";
import { isSpecialFloor } from "../engine/typicalFloor";
import { autoColumns, axisColumns, completeArchitectColumns } from "../engine/autoColumns";
import { settledColumns } from "../engine/planFit";
import type { LayoutOptions } from "../engine/layout";
import { lessFence } from "../engine/fence";
import { applyFloorEdits, designPlanOn, freeOn, gridOfLayout, onGrid, onStoreys } from "../engine/floorEdits";
import { addAxisAt, deleteAxisAt, deleteElements, drawColumnOn, drawElement, moveAxisTo, patchColumn, patchElement, setColumnTop, setLiftCore, setPanelSystem, toggleColumnAt, toggleGridBeam, type DeleteOp, type EditContext } from "../engine/editOps";
import { finishLayout, layoutWithEdits, optionsWithPockets, readPlan, withoutCores, type Loaded } from "../engine/planLayout";

type Stage = "upload" | "scan" | "sheet" | "inputs" | "result";
/** the parts of the result under the plan */
const RESULT_TABS = ["review", "quality", "tables", "found", "floors", "view3d", "out"] as const;

interface RawFile {
  name: string;
  drawing: ParsedDrawing;
  sheets: Sheet[];
}

type Edits = LayoutEdits;
/** how long each design took, ms: a design that is quick is done again after every edit, a slow one when asked */
const designTime = new WeakMap<object, number>();
const QUICK_DESIGN_MS = 1500;
/** the options with the balcony set into a corner of the floors above, when they all have one plan (pocketCorner.ts) */
function withFloorPockets(p: Pick<BuildingPlans, "raw" | "floors" | "designFloor" | "answers"> & { loaded: Loaded | null }, plain: LayoutOptions, inputs: DesignInputs): LayoutOptions {
  const { raw, loaded, floors, designFloor, answers } = p;
  const own = designFloor >= 0 && floors[designFloor].kind === "ground" ? floors.filter((f, i) => f.sameAs === i && i !== floors[designFloor].sameAs && f.kind !== "roof") : [];
  if (!raw || !loaded || !plain.settled || own.length !== 1 || !["upper", "typical"].includes(own[0].kind)) return plain;
  return optionsWithPockets(loaded, applyAnswers(cropToSheet(raw.drawing, raw.sheets[own[0].sheet]), answers[String(own[0].sheet)]), inputs, plain);
}
/** a number for each object, the same as long as it is the same one */
const objectKeys = new WeakMap<object, number>();
let objectCount = 0;
const keyOf = (o: object) => { if (!objectKeys.has(o)) objectKeys.set(o, ++objectCount); return objectKeys.get(o)!; };
/** the design, with how long it took kept beside it */
function timedDesign(...args: Parameters<typeof designStructure>) {
  const t0 = performance.now();
  const made = designStructure(...args);
  designTime.set(made, performance.now() - t0);
  return made;
}
/** where the engineer's edits of one plan are kept in this browser: by the file and the sheet, not by how it was read */
const editsKey = (project: string, sheet: string) => `clinka.st.edits2:${project}:${sheet}`;
/** …where they used to be: under the number of walls read, so another reading of the same plan lost them (still read once) */
const oldEditsKey = (name: string, walls: number) => `clinka.st.edits:${name}:${walls}`;
const savedEdits = (key: string, old?: string): Edits | null => {
  try {
    const s = localStorage.getItem(key) ?? (old ? localStorage.getItem(old) : null);
    return s ? { ...NO_EDITS, ...(JSON.parse(s) as Edits) } : null;
  } catch {
    return null; // storage blocked or bad data
  }
};

const UNIT_NAMES: Record<number, string> = { 1: "mm", 10: "cm", 1000: "m", 25.4: "in", 304.8: "ft" };

/** how far the walls read reach, mm, over their outer faces */
const sizeOf = (walls: Wall[]) => {
  if (!walls.length) return { w: 0, h: 0 };
  const x = walls.flatMap((q) => { const e = q.orientation === "V" ? q.thickness / 2 : 0; return [q.a.x - e, q.a.x + e, q.b.x - e, q.b.x + e]; }), y = walls.flatMap((q) => { const e = q.orientation === "H" ? q.thickness / 2 : 0; return [q.a.y - e, q.a.y + e, q.b.y - e, q.b.y + e]; });
  return { w: Math.max(...x) - Math.min(...x), h: Math.max(...y) - Math.min(...y) };
};
/** where the engineer's answers about the reading of one file are kept in this browser */
const answersKey = (name: string, lines: number) => `clinka.st.reading:${name}:${lines}`;

function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** what is kept of a project: the drawing as read… */
interface DrawingRecord {
  raw: RawFile | null;
  base: { name: string; whole: ParsedDrawing; title: string; auto: TypicalPick | null } | null;
  loaded: Loaded | null;
  plain: { key: string; drawing: ParsedDrawing } | null;
  rawOrig: ParsedDrawing | null;
  groundFile: { drawing: ParsedDrawing; title: string } | null;
  files: SourceFile[] | null;
  pdf: SourcePdf | null;
  pendingPick: TypicalPick | null;
  /** (a project saved before scans were taken has none) */
  scan?: ScanSource | null;
}
interface DesignFigures { revision: string; concrete: number; steel: number }
/** the design data of a building nothing was said of yet: the essential part (code, zone, soil, materials) is empty, and asked */
const newInputs = (): DesignInputs => ({ ...DEFAULT_INPUTS, ...PRESETS.villa, buildingType: "villa", system: suggestedSystem("villa") });
interface SourcePdf { name: string; pages: PdfPage[]; scale: number; how: PdfScale["source"] | "user"; sure: boolean; title: number | null; against?: number }
interface SourceFile { name: string; pdf?: { pages: PdfPage[]; scale: number; how: PdfScale["source"] | "user" | "siblings"; sure: boolean; against?: number }; drawing: ParsedDrawing; /** the file as read, to be read again at another size */ text?: string; /** the engineer answered about its size */ said?: boolean }
/** …and what the engineer said and did */
interface StateRecord {
  /** what the design came to when this was saved: another result when it is opened again is said (absent in older projects) */
  result?: DesignFigures;
  stage: Stage;
  edits: Edits;
  inputs: DesignInputs;
  roleOverride: Record<number, SheetRole>;
  refPick: number | null;
  answers: Record<string, Answers>;
  answersKey: string;
  layerRoles: Record<string, LayerRole>;
  hallSlab: Record<number, boolean>;
  floorCounts: Record<number, number>;
  planFloor: string;
  useArch: boolean;
  colMode: "axes" | "walls" | "engineer";
  fillHoles: boolean;
  project: string;
  engineer: string;
  planAck: boolean;
  /** the engineer said the drawing's separate parts are one building (absent in projects saved before the question) */
  oneBuilding?: boolean;
  /** the engineer said the file's plans are all one building's (absent in projects saved before the question) */
  onePlanSet?: boolean;
  autoPick: Pick<TypicalPick, "reason" | "confident"> | null;
  groundSheet: number | null;
  reviewTab: string;
}

export function StructuralAssistantPage() {
  const { t, lang } = useI18n();
  // reinforcement labels as the sheets write them in Arabic (/م، صفين، عدل، مكسح)
  const lab = (s: string) => (lang === "ar" ? arLabel(s) : s);
  const [stage, setStage] = useState<Stage>("upload");
  /** progress of the one-click package (null when idle) */
  const [packing, setPacking] = useState<number | null>(null);
  const [asLoaded, setLoaded] = useState<Loaded | null>(null);
  const [raw, setRaw] = useState<RawFile | null>(null);
  /** the floor the platform picked by itself from a file with many sheets */
  const [autoPick, setAutoPick] = useState<Pick<TypicalPick, "reason" | "confident"> | null>(null);
  const [useArch, setUseArch] = useState(true);
  /** how columns are placed when the architect drew none: on axes through the building, or where the walls meet */
  const [colMode, setColMode] = useState<"axes" | "walls" | "engineer">("axes");
  /** the engineer asked to add columns where the architect's leave holes */
  const [fillHoles, setFillHoles] = useState(false);
  const [project, setProject] = useState("");
  const [engineer, setEngineer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the design keeps the page busy for a few seconds: an overlay says so (first design, and every re-design)
  const [designing, setDesigning] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [inputs, setInputs] = useState<DesignInputs>(newInputs);
  const [missing, setMissing] = useState<MissingItem[]>([]);
  // once the engineer pressed "design", the list follows what is still missing
  const stillMissing = missing.length ? checkDesignInputs(inputs).missing : missing;
  const assumptions = useMemo(() => checkDesignInputs(inputs).assumptions, [inputs]);
  const [edits, setEditsRaw] = useState<Edits>(NO_EDITS);
  // a project edited before the bent concrete walls were read keeps the openings and columns it was edited on (P-169)
  const oldFloor = onOldPlacing(edits, 7), oldSloped = onOldPlacing(edits, 8);
  const oldCores = onOldPlacing(edits, 6), loaded = useMemo(() => (asLoaded?.cores && oldCores ? withoutCores(asLoaded) : asLoaded), [asLoaded, oldCores]);
  /** the automatic proposal of the moment, for the edits made on it */
  const autoRef = useRef<Layout | null>(null);
  // "help the platform learn": off unless the engineer ticks it (remembered on this device)
  const [learn, setLearnRaw] = useState(false);
  useEffect(() => {
    try {
      setLearnRaw(localStorage.getItem("clinka.st.learn") === "1");
    } catch {
      /* storage blocked: stays off */
    }
  }, []);
  const setLearn = (v: boolean) => {
    setLearnRaw(v);
    try {
      localStorage.setItem("clinka.st.learn", v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };
  /** earlier edit states, newest last (undo) */
  const [history, setHistory] = useState<Edits[]>([]);
  /** the states undone, newest last (redo); a new edit empties it */
  const [future, setFuture] = useState<Edits[]>([]);
  // every edit is one click, so the current state is the one on screen: no updater side effects
  const setEdits = (next: Edits | ((e: Edits) => Edits), restored = false) => {
    let n = typeof next === "function" ? next(edits) : next;
    // (an earlier version brought back keeps its own way of placing the columns)
    if (!restored && n !== edits) n = onPlacing(edits, n);
    // the keys are read on these axes; the axes are proposed again when the design data changes (floorEdits.ts)
    if (n !== edits && autoRef.current && isEdited(n)) n = onGrid(n, gridOfLayout(autoRef.current)).edits;
    if (n === edits) return;
    setHistory((h) => [...h.slice(-49), edits]);
    setFuture([]);
    setEditsRaw(n);
  };
  const undo = () => {
    if (!history.length) return;
    setFuture((f) => [...f.slice(-49), edits]);
    setEditsRaw(history[history.length - 1]);
    setHistory(history.slice(0, -1));
  };
  const redo = () => {
    if (!future.length) return;
    setHistory((h) => [...h.slice(-49), edits]);
    setEditsRaw(future[future.length - 1]);
    setFuture(future.slice(0, -1));
  };
  const undoRef = useRef(undo), redoRef = useRef(redo);
  useEffect(() => {
    undoRef.current = undo;
    redoRef.current = redo;
  });
  const [tool, setTool] = useState<EditTool>("select");
  /** the structural editor: the plan, the concrete building and the analysis model in one full-screen window */
  const [editorOpen, setEditorOpen] = useState(false);
  /** the floor open in the editor ("" the design floor's plan, else the slab's number), and whether an edit holds on every floor */
  const [editFloor, setEditFloor] = useState("");
  // on the repeated plan an edit holds on the whole building (a beam deleted there is gone from every floor and from the
  // 3-D); on a floor opened by itself, on that floor — and either can be changed beside the floor's name
  const [allFloors, setAllFloors] = useState(true);
  const openEditorFloor = (id: string) => { setEditFloor(id); setAllFloors(!id); };
  const [mode, setMode] = useState<CanvasMode>("layout");
  const [showArch, setShowArch] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  /** the engineer is drawing a box around the building; the sheet before that box */
  const [picking, setPicking] = useState(false);
  /** the drawing that was being designed before the engineer boxed an area (to go back to it) */
  /** the engineer confirmed that a doubtful drawing (elevation / section?) is a floor plan */
  const [planAck, setPlanAck] = useState(false);
  const [oneBuilding, setOneBuilding] = useState(false);
  const [onePlanSet, setOnePlanSet] = useState(false);
  /** the plans set aside with the choice of a building, to bring them back */
  const [setAside, setSetAside] = useState<number[]>([]);
  /** what the engineer said each layer holds (by layer name), and the plan as the file has it before that */
  const [layerRoles, setLayerRoles] = useState<Record<string, LayerRole>>({});
  const rolesRef = useRef<Record<string, LayerRole>>({});
  const rawOrigRef = useRef<ParsedDrawing | null>(null);
  const [base, setBase] = useState<{ name: string; whole: ParsedDrawing; title: string; auto: TypicalPick | null } | null>(null);
  /** the AI's reading: offered only when the server has it set up; asked only when the engineer presses the button */
  const [aiOn, setAiOn] = useState(false);
  useEffect(() => {
    let live = true;
    void aiReadingAvailable().then((v) => { if (live) setAiOn(v); });
    return () => { live = false; };
  }, []);
  const [aiSheets, setAiSheets] = useState<AiState>({ status: "idle" });
  const [aiLayers, setAiLayers] = useState<AiState>({ status: "idle" });
  const [aiSheetsApplied, setAiSheetsApplied] = useState(false);
  const [aiLayersApplied, setAiLayersApplied] = useState(false);
  /** the engineer's word on the building before: the notices he answered, his review and approval (set where they are kept, below) */
  const forgetRef = useRef<() => void>(() => undefined);
  const forgetAnswers = () => forgetRef.current();
  const forgetLayerRoles = () => {
    rolesRef.current = {};
    setLayerRoles({});
    setAiSheets({ status: "idle" });
    setAiLayers({ status: "idle" });
    setAiSheetsApplied(false);
    setAiLayersApplied(false);
  };

  // Plans: final downloads count one project; after a finished project, a new drawing asks for a rating.
  const finishedRef = useRef(false);
  const [rateAsk, setRateAsk] = useState(false);
  const onFinished = useMemo(() => () => { finishedRef.current = true; }, []);
  const { gate, ent, dialog, confirm: confirmCount, closeDialog, isCounted } = useDownloadGate(onFinished);
  /** the built-in sample villa is a demo: its downloads are free and never count as a project */
  const sampleRef = useRef(false);
  const [sampleLoaded, setSampleLoaded] = useState(false);
  const askRatingIfDone = () => {
    sampleRef.current = false;
    setSampleLoaded(false);
    if (finishedRef.current) {
      finishedRef.current = false;
      setRateAsk(true);
    }
  };

  /** Reads one sheet (or the whole drawing) as the floor to design. */
  // The reading review (readingReview.ts): the design plan as the file has it, and what the engineer said of each plan.
  // Answers are applied to the drawing before it is read; keyed by the sheet's place in the file.
  const [plain, setPlain] = useState<{ key: string; drawing: ParsedDrawing } | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answers>>({});
  const [reviewTab, setReviewTab] = useState("");
  const answersOf = useRef("");
  const answerReading = (key: string, next: Answers) => {
    const all = { ...answers, [key]: next };
    if (!Object.keys(next).length) delete all[key];
    if (plain && loaded && key === plain.key) {
      const again = readPlan(loaded.name, loaded.sheetTitle, applyAnswers(plain.drawing, next));
      if (again.walls.length < 3) { setError(t("st.chk.tooFew")); return; }
      setLoaded(again);
    }
    setError(null);
    setAnswers(all);
    try {
      if (Object.keys(all).length) localStorage.setItem(answersOf.current, JSON.stringify(all));
      else localStorage.removeItem(answersOf.current);
    } catch {
      /* storage blocked: the answers last as long as the page */
    }
  };

  const pickSheet = (name: string, whole: ParsedDrawing, sheetTitle: string, auto: TypicalPick | null = null, place?: string) => {
    // a plan drawn at an angle as a whole is turned onto the axes first
    setBase({ name, whole, title: sheetTitle, auto });
    const drawing = levelDrawing(applyLayerRoles(whole, rolesRef.current));
    setAutoPick(auto ? { reason: auto.reason, confident: auto.confident } : null);
    // what the engineer said of this file's reading the last time comes back
    const key = place ?? (plain && loaded?.name === name ? plain.key : "0");
    answersOf.current = answersKey(name + sizeMark(name, raw?.drawing ?? whole), (raw?.drawing ?? whole).segments.length);
    let said: Record<string, Answers> = {};
    try { said = JSON.parse(localStorage.getItem(answersOf.current) ?? "{}") as Record<string, Answers>; } catch { /* storage blocked or bad data */ }
    let plan = readPlan(name, sheetTitle, applyAnswers(drawing, said[key]));
    if (plan.walls.length < 3 && said[key]) { said = {}; plan = readPlan(name, sheetTitle, drawing); }
    if (plan.walls.length < 3) {
      setError(t("st.err.noWalls"));
      return;
    }
    setAnswers(said);
    setPlain({ key, drawing });
    setReviewTab(key);
    setUseArch(plan.archColumns.length >= 4 && !plan.partColumns);
    setLoaded(plan);
    setEditsRaw(NO_EDITS);
    setHistory([]);
    setFuture([]);
    setError(null);
    setPlanAck(false);
    setOneBuilding(false);
    setStage("inputs");
  };

  /**
   * The project's sheets step: a file (or several files) with more than one
   * sheet. The platform says what it takes each sheet for — floor plan,
   * elevation, section, not used — and which plan the columns start from; the
   * engineer confirms or corrects, then every floor is designed.
   */
  const [roleOverride, setRoleOverride] = useState<Record<number, SheetRole>>({});
  const [refPick, setRefPick] = useState<number | null>(null);
  const [pendingPick, setPendingPick] = useState<TypicalPick | null>(null);
  /** a scanned sheet the engineer draws the plan over (scanTrace.ts), and the PDF it is a page of while this page is open */
  const [scan, setScan] = useState<ScanSource | null>(null);
  const [scanPdf, setScanPdf] = useState<{ file: File; n: number; at: number } | null>(null);
  const openScan = (s: ScanSource) => {
    forgetLayerRoles();
    setGroundFile(null); setGroundSheet(null); setPicking(false); setFiles(null); setPdf(null);
    setRaw(null); setBase(null); setLoaded(null); setPlain(null);
    setError(null);
    setScan(s);
    setStage("scan");
  };
  const traceDone = () => {
    const d = scan && tracedDrawing(scan);
    if (scan && d) pickSheet(scan.name, d, "");
  };
  const backdrop = useMemo(() => (scan && loaded && loaded.drawing.leveledBy === undefined ? backdropOf(scan) : null), [scan, loaded]);
  const openProjectSheets = (name: string, drawing: ParsedDrawing, sheets: Sheet[]) => {
    setScan(null);
    rawOrigRef.current = drawing;
    setRaw({ name, drawing: applyLayerRoles(drawing, rolesRef.current), sheets });
    setRoleOverride({});
    setOnePlanSet(false);
    setSetAside([]);
    setFloorCounts({});
    setHallSlab({});
    setPlanFloor("");
    setRefPick(null);
    setPendingPick(pickDesignFloor(drawing, sheets));
    setLoaded(null);
    setError(null);
    setStage("sheet");
  };

  /** the file as it was last read, so that it can be read again at another size (P-319) */
  const sourceRef = useRef<{ name: string; text: string; opts: { trustHeader?: boolean } } | null>(null);
  /** the engineer said what size the drawing is drawn at (or that it is right as read) */
  const [scaleSaid, setScaleSaid] = useState(false);
  /** a file is held that can be read again at another size */
  const [canRescale, setCanRescale] = useState(false);
  const load = (name: string, text: string, opts: { trustHeader?: boolean; factor?: number } = {}) => {
    sourceRef.current = { name, text, opts: { trustHeader: opts.trustHeader } };
    setScaleSaid(opts.factor !== undefined);
    setCanRescale(true);
    // a new building: forget the previous one's ground floor plan, picked area and layer choices
    forgetLayerRoles();
    setGroundFile(null);
    setGroundSheet(null);
    setPicking(false);
    try {
      const drawing = parseDxf(text, opts);
      const sheets = findSheets(drawing);
      if (sheets.length > 1) {
        // every sheet of the project: the engineer confirms what each one is before anything is designed
        openProjectSheets(name, drawing, sheets);
        return;
      }
      setRaw(null);
      setScan(null);
      pickSheet(name, drawing, sheets[0]?.title ?? "");
    } catch (e) {
      if (e instanceof DxfError && e.message === "binary") setError(t("st.err.binary"));
      else setError(t(isXrefOnly(text) ? "st.err.xref" : "st.err.empty"));
    }
  };

  /** A PDF read in the browser: its pages, the scale in use and where it came from (the engineer's choice: source "user"). */
  const [pdf, setPdf] = useState<SourcePdf | null>(null);
  const [pdfScaleOpen, setPdfScaleOpen] = useState(false);
  const readPdf = async (file: File, alone = false) => {
    let pages: PdfPage[];
    try {
      pages = await loadPdfPages(file);
    } catch {
      setError(t("st.err.pdfRead"));
      return null;
    }
    const vector = pages.reduce((s, p) => s + p.lines.length, 0);
    if (vector < 50) {
      const at = pages.findIndex((p) => p.images > 0);
      if (at < 0) setError(t("st.err.pdfEmpty"));
      else if (!alone) setError(t("st.err.scanAlone"));
      else {
        // pictures instead of lines: the engineer draws over the page
        try { openScan(await loadScannedPage(file, at + 1)); setScanPdf({ file, n: pages.length, at: at + 1 }); } catch { setError(t("st.err.pdfRead")); }
      }
      return null;
    }
    const s = detectPdfScale(pages);
    return { pages, scale: s.scale, how: s.source, sure: s.sure, title: s.title, ...(s.against ? { against: s.against } : {}) };
  };
  /** The engineer corrects the PDF's scale: read it again at that scale. */
  /** the file, as a project of this browser */
  const fileId = () => {
    if (scan) return `${scan.name}:scan${scan.hash}`;
    const name = raw?.name ?? base?.name ?? "", d = raw ? rawOrigRef.current ?? raw.drawing : base?.whole;
    return projectId(name + sizeMark(name, d), d?.segments.length ?? 0);
  };
  const setPdfScale = (scale: number) => {
    if (!pdf) return;
    setPdf({ ...pdf, scale, how: "user", sure: true });
    load(pdf.name, pdfToDxf(pdf.pages, scale), { trustHeader: true });
  };

  /** A DXF as text, or a DWG converted on the server; null (with the error shown) when it fails. */
  const toDxfText = async (file: File): Promise<string | null> => {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "pdf") {
      const r = await readPdf(file);
      return r ? pdfToDxf(r.pages, r.scale) : null;
    }
    if (ext !== "dxf" && ext !== "dwg") {
      setError(t("st.err.soon"));
      return null;
    }
    if (ext === "dxf") return decodeDxfBytes(new Uint8Array(await file.arrayBuffer()));
    // DWG is a closed format: the server converts it to DXF with LibreDWG.
    const res = await fetch(`${resolveApiBaseUrl()}/cad/dwg-to-dxf`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    }).catch(() => null);
    if (!res) {
      setError(t("st.err.dwgNetwork"));
      return null;
    }
    if (!res.ok) {
      const key = res.status === 413 ? "st.err.dwgBig" : res.status === 429 ? "st.err.dwgLimit" : res.status === 503 && (await res.text()).includes("not available") ? "st.err.dwgOff" : "st.err.dwgFailed";
      setError(t(key));
      return null;
    }
    return decodeDxfBytes(new Uint8Array(await res.arrayBuffer()));
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setFiles(null);
      setScanPdf(null);
      if (isPicture(file.name)) {
        try { openScan(await loadPicture(file)); } catch { setError(t("st.err.picture")); }
        return;
      }
      if (/\.pdf$/i.test(file.name)) {
        const r = await readPdf(file, true);
        if (!r) return;
        setPdf({ name: file.name, ...r });
        setPdfScaleOpen(!r.sure);
        load(file.name, pdfToDxf(r.pages, r.scale), { trustHeader: true });
        return;
      }
      setPdf(null);
      const text = await toDxfText(file);
      if (text !== null) load(file.name.replace(/\.dwg$/i, ".dxf"), text);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Several files for one building (each floor its own PDF / DWG): each file is
   * one sheet titled by its name; the typical floor and the ground floor are
   * then found by those titles. A PDF keeps its own scale.
   */
  const [files, setFiles] = useState<SourceFile[] | null>(null);
  const loadFiles = (list: NonNullable<typeof files>) => {
    setFiles(list);
    setPdf(null);
    setScaleSaid(false);
    setCanRescale(true);
    setGroundFile(null);
    setGroundSheet(null);
    setPicking(false);
    forgetLayerRoles();
    const { drawing, sheets } = combineDrawings(list.map((x) => ({ title: fileTitle(x.name), drawing: x.drawing, said: x.said })));
    const name = list.map((x) => x.name).join(" + ");
    openProjectSheets(name, drawing, sheets);
  };
  /**
   * Another building: nothing said of the one before is true of it. Its soil report, its footing sizes and the answers to
   * its notices used to come along, and the questions about them were not asked (MS-05, MS-06).
   */
  const startNew = () => {
    setInputs(newInputs()); setMissing([]); setProject("");
    setRoleOverride({}); setRefPick(null); setFloorCounts({}); setHallSlab({}); setPlanFloor("");
    setColMode("axes"); setFillHoles(false);
    forgetAnswers();
  };
  const onFiles = async (list: File[]) => {
    if (list.length) { askRatingIfDone(); startNew(); }
    if (list.length <= 1) {
      setFiles(null);
      return onFile(list[0]);
    }
    if (list.some((f) => isPicture(f.name))) { setError(t("st.err.scanAlone")); return; }
    setBusy(true);
    setError(null);
    try {
      const out: NonNullable<typeof files> = [];
      for (const file of list.slice(0, 8)) {
        if (/\.pdf$/i.test(file.name)) {
          const r = await readPdf(file);
          if (!r) return; // the error is on screen
          out.push({ name: file.name, pdf: { pages: r.pages, scale: r.scale, how: r.how, sure: r.sure, ...(r.against ? { against: r.against } : {}) }, drawing: parseDxf(pdfToDxf(r.pages, r.scale), { trustHeader: true }) });
        } else {
          const text = await toDxfText(file);
          if (text === null) return;
          out.push({ name: file.name, drawing: parseDxf(text), text });
        }
      }
      // files of one project are plotted at one scale: a file with no clue of its
      // own takes the scale the sure files agree on (not one found by its dimension lines: that sheet was printed to
      // fit its page, and so was every other, each to its own)
      const sure = [...new Set(out.filter((x) => x.pdf?.sure && x.pdf.how !== "spans").map((x) => x.pdf!.scale))];
      if (sure.length === 1) {
        for (const x of out) {
          if (x.pdf?.against) continue; // (its own doors say another: it is asked about)
          if (x.pdf && !x.pdf.sure && x.pdf.scale !== sure[0]) {
            x.pdf = { ...x.pdf, scale: sure[0], how: "siblings", sure: true };
            x.drawing = parseDxf(pdfToDxf(x.pdf.pages, sure[0]), { trustHeader: true });
          } else if (x.pdf && !x.pdf.sure) x.pdf = { ...x.pdf, how: "siblings", sure: true };
        }
      }
      loadFiles(out);
    } catch {
      setError(t("st.err.empty"));
    } finally {
      setBusy(false);
    }
  };
  const fileSizes = useMemo(() => (files ?? []).map((x) => (x.pdf ? sizeOf(detectWalls(x.drawing)) : { w: 0, h: 0 })), [files]);
  /** The engineer corrects one PDF's scale among several files. */
  const setFileScale = (i: number, scale: number) => {
    if (!files) return;
    loadFiles(files.map((x, k) => (k === i && x.pdf ? { ...x, pdf: { ...x.pdf, scale, how: "user", sure: true }, drawing: parseDxf(pdfToDxf(x.pdf.pages, scale), { trustHeader: true }) } : x)));
  };

  // ---- the ground floor plan, to check where the columns land
  const [groundSheet, setGroundSheet] = useState<number | null>(null);
  const [groundFile, setGroundFile] = useState<{ drawing: ParsedDrawing; title: string } | null>(null);
  const [groundBusy, setGroundBusy] = useState(false);
  // from the same file: the sheet titled "ground" unless the engineer chose another
  const autoGround = useMemo(() => {
    if (!raw || !loaded) return null;
    const typ = (plain && raw.sheets[Number(plain.key)]) || raw.sheets.find((s) => s.title === loaded.sheetTitle);
    const g = pickGroundFloor(raw.drawing, raw.sheets, typ);
    return g ? raw.sheets.indexOf(g) : null;
  }, [raw, loaded, plain]);
  const groundIdx = groundSheet ?? autoGround;
  const ground = useMemo(() => {
    if (groundFile) return groundFile;
    if (raw && groundIdx !== null && raw.sheets[groundIdx]) return { drawing: cropToSheet(raw.drawing, raw.sheets[groundIdx]), title: raw.sheets[groundIdx].title };
    return null;
  }, [groundFile, raw, groundIdx]);
  const onGroundFile = async (file: File) => {
    setGroundBusy(true);
    try {
      const text = await toDxfText(file);
      if (text === null) return;
      const d = parseDxf(text);
      const sheets = findSheets(d);
      const g = sheets.length > 1 ? pickGroundFloor(d, sheets) ?? sheets[0] : null;
      setGroundFile({ drawing: g ? cropToSheet(d, g) : d, title: g?.title || file.name });
    } catch {
      setError(t("st.err.empty"));
    } finally {
      setGroundBusy(false);
    }
  };

  // Automatic proposal, then the engineer's edits applied on top of it.
  const wallColumns = useMemo(
    () => (!loaded || colMode === "axes" ? [] : colMode === "engineer" ? axisColumns(loaded.walls, { maxSpan: inputs.maxSpan }) : autoColumns(loaded.walls, { maxSpan: inputs.maxSpan })),
    [loaded, inputs.maxSpan, colMode],
  );
  // a project edited before every drawn column had an axis keeps the axes it had (P-162), and the columns as they were read (P-165)
  const oldAxes = onOldPlacing(edits, 5), drawnCols = useMemo(() => (oldAxes ? loaded?.archBefore : undefined) ?? loaded?.archColumns ?? [], [loaded, oldAxes]);
  const architectCols = !!loaded && useArch && drawnCols.length >= 4;
  // what completing the architect's columns would add (offered, never applied unasked:
  // across 181 plans it would have tripled columns where the architect had drawn them all)
  const completed = useMemo(
    () => (loaded && architectCols ? completeArchitectColumns(drawnCols, loaded.walls, { maxSpan: inputs.maxSpan }) : []),
    [loaded, architectCols, drawnCols, inputs.maxSpan],
  );
  const holesToFill = architectCols && loaded ? completed.length - drawnCols.length : 0;
  // axes known by their bubbles alone: a project edited before they were read keeps the ones its edits were made on (P-154)
  const keptAxes = !!loaded?.axes?.names && onOldPlacing(edits, 4), archAxes = keptAxes ? undefined : loaded?.axes ?? undefined;
  // straight axes that leave a column in a corridor or a slab past the façade: those columns go into the walls (planFit.ts)
  const canSettle = useMemo(
    () => (loaded && stage === "result" && !architectCols && colMode === "axes" ? settledColumns(loaded.walls, loaded.doors, inputs, { edges: loaded.edges, offAxisWalls: loaded.offAxis, steps: loaded.steps, archAxes, ...(oldFloor ? { oldFloor } : {}), ...(oldSloped ? { oldSloped } : {}) }, loaded.openings) : null),
    [loaded, stage, architectCols, colMode, inputs, archAxes, oldFloor, oldSloped],
  );
  // a project the engineer had edited before that was done keeps its columns, and is told (P-140)
  const oldPlacing = onOldPlacing(edits, canSettle?.settled.since);
  const settled = oldPlacing ? null : canSettle, keptPlaces = oldPlacing ? canSettle?.settled.moved : undefined;
  // What every sheet of the file is (the platform's reading, corrected by the engineer).
  const sheetInfos = useMemo(() => (raw && raw.sheets.length >= 1 ? classifySheets(raw.drawing, raw.sheets) : []), [raw]);
  const roleOf = (i: number): SheetRole => roleOverride[i] ?? sheetInfos[i]?.role ?? "other";
  // more than one project in the file (a house and a mosque of the same client): the engineer picks one
  const projects = useMemo(() => (raw && raw.sheets.length > 1 ? sheetProjects(raw.drawing, raw.sheets) : []), [raw]);
  const roleKey = sheetInfos.map((s) => roleOverride[s.sheet] ?? s.role).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const planSheets = useMemo(() => sheetInfos.filter((s) => roleOf(s.sheet) === "plan").map((s) => s.sheet), [roleKey]);
  /** plans that do not look like one building's: the engineer says which building to design */
  const buildings = useMemo(
    () => (raw && stage === "sheet" && !onePlanSet && projects.length < 2 ? planBuildings(raw.drawing, raw.sheets, planSheets) : []),
    [raw, stage, onePlanSet, projects, planSheets],
  );
  /** the platform's pick; made again among the plans in use when its first one is out (another project of the file was chosen) */
  const planPick = useMemo(() => {
    if (!raw || !pendingPick || planSheets.includes(raw.sheets.indexOf(pendingPick.sheet)) || !planSheets.length) return pendingPick;
    return pickTypicalFloor(raw.drawing, planSheets.map((i) => raw.sheets[i]));
  }, [raw, pendingPick, planSheets]);
  /** the plan the columns start from: the engineer's choice, else the platform's pick, else the first plan */
  const refSheet = useMemo(() => {
    if (!raw) return null;
    if (refPick !== null && planSheets.includes(refPick)) return refPick;
    const auto = planPick ? raw.sheets.indexOf(planPick.sheet) : -1;
    return planSheets.includes(auto) ? auto : planSheets[0] ?? null;
  }, [raw, refPick, planPick, planSheets]);
  // Every floor of the building: which are the same, and each column on each floor.
  const floors = useMemo(() => (raw && raw.sheets.length > 1 ? listFloors(raw.drawing, raw.sheets, planSheets, refSheet) : []), [raw, planSheets, refSheet]);
  const loadedTitle = loaded?.sheetTitle ?? "";
  const designFloor = useMemo(
    // (by its sheet's number: two plans with one title, or with none, were taken for each other — RD-01)
    () => (raw && loaded ? openedFloor(floors, plain?.key, loaded.sheetTitle) : -1),
    [floors, raw, loaded, plain],
  );
  const plainOpts = useMemo(
    () =>
      loaded
        ? {
            archColumns: architectCols
              ? fillHoles && holesToFill > 0
                ? completed
                : drawnCols
              : colMode !== "axes" && wallColumns.length >= 4
                ? wallColumns
                : settled?.archColumns,
            ...(settled ? { settled: settled.settled } : {}), ...(keptPlaces ? { keptPlaces } : {}),
            edges: loaded.edges,
            offAxisWalls: loaded.offAxis, steps: loaded.steps,
            archAxes, ...(keptAxes && !architectCols ? { keptAxes } : {}), ...(oldAxes ? { oldAxes } : {}), ...(oldFloor ? { oldFloor } : {}), ...(oldSloped ? { oldSloped } : {}),
          }
        : {},
    [loaded, architectCols, drawnCols, colMode, wallColumns, fillHoles, holesToFill, completed, settled, keptPlaces, archAxes, keptAxes, oldAxes, oldFloor, oldSloped],
  );
  // …with the balcony set into a corner of the floors above, when they all have one plan (pocketCorner.ts)
  const baseOpts = useMemo<LayoutOptions>(() => withFloorPockets({ raw, loaded, floors, designFloor, answers }, plainOpts, inputs), [raw, loaded, floors, designFloor, answers, inputs, plainOpts]);
  const auto = useMemo<Layout | null>(
    () => (loaded && stage === "result" ? finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, baseOpts), loaded, inputs) : null),
    [loaded, inputs, stage, baseOpts],
  );
  useEffect(() => { autoRef.current = auto; });
  // An edit (a column, a beam, a panel's system) re-designs the whole building. The click itself shows at
  // once; the design follows, with a note that it is being re-done.
  //
  // When the design is slow (a tall or a large building), it is NOT done after every edit: the edits show on the plan
  // at once, and the design — the analysis, the sections, the sheets, the 3-D models — is done when the engineer
  // applies them. Until then everything that comes from the design is the design BEFORE those edits, and is said to be.
  const [autoApply, setAutoApply] = useState<boolean | null>(null);
  /** the edits the design on screen was made from, and the drawing they belong to */
  const [appliedState, setAppliedState] = useState<{ of: Loaded | null; edits: Edits }>({ of: null, edits: NO_EDITS });
  const [lastDesignMs, setLastDesignMs] = useState(0);
  const autoOn = autoApply ?? lastDesignMs < QUICK_DESIGN_MS;
  // a new drawing starts with its own edits applied; automatic: the design follows every edit
  const applied = appliedState.of === loaded ? appliedState.edits : edits;
  useEffect(() => {
    if (appliedState.of !== loaded || (autoOn && appliedState.edits !== edits)) setAppliedState({ of: loaded, edits });
  }, [appliedState, loaded, autoOn, edits]);
  const designEdits = autoOn ? edits : applied;
  const deferredEdits = useDeferredValue(designEdits);
  // the edits of single floors are keyed by the slab's number: with another number of storeys they are keyed again
  useEffect(() => { const again = onStoreys(edits, inputs.floors); if (again !== edits) setEditsRaw(again); }, [edits, inputs.floors]);
  const redesigning = deferredEdits !== designEdits;
  /** edits made that the design has not been done for */
  const pending = !autoOn && edits !== applied;
  const applyEdits = () => setAppliedState({ of: loaded, edits });
  /** how many storeys each plan stands for, by sheet, where the engineer said */
  const [floorCounts, setFloorCounts] = useState<Record<number, number>>({});
  /** the mezzanine halls the engineer said have a slab (by sheet): the platform had taken them as open to the floor below */
  const [hallSlab, setHallSlab] = useState<Record<number, boolean>>({});
  const plans = useMemo<BuildingPlans | null>(() => (loaded ? { loaded, raw, floors, designFloor, answers, floorCounts, hallSlab } : null), [loaded, raw, floors, designFloor, answers, floorCounts, hallSlab]);
  const layoutOf = (e: Edits): Layout | null => (loaded && auto ? layoutWithEdits(loaded, auto, e, inputs, baseOpts) : null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plainLayout = useMemo<Layout | null>(() => layoutOf(deferredEdits), [loaded, auto, deferredEdits, inputs, baseOpts]);
  /** …with the corners of the rooms on its roof, where the building has a storey for them (roofRooms.ts) */
  const layout = useMemo<Layout | null>(() => (plans && plainLayout ? withRoomPosts(plans, plainLayout, inputs) : plainLayout), [plans, plainLayout, inputs]);
  /** the plan with the edits that are not applied yet: its geometry only (quick), for the canvas */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const previewLayout = useMemo<Layout | null>(() => (pending ? layoutOf(edits) : null), [pending, loaded, auto, edits, inputs, baseOpts]);
  /** storey heights read from the level marks of the elevations and sections (a suggestion only) */
  const levelsRead = useMemo(
    () => (raw ? storeyLevels(raw.drawing, raw.sheets, sheetInfos.filter((s) => ["elevation", "section"].includes(roleOf(s.sheet))).map((s) => s.sheet)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, roleKey],
  );
  /** …less the ceiling of the rooms on the roof, which is no storey (the plans tell it apart) */
  const levelHint = useMemo(() => (levelsRead ? withoutRoofRooms(levelsRead, floors) : null), [levelsRead, floors]);
  const storeysDoubt = useMemo(() => (floors.length > 1 || levelsRead ? storeyDoubt(inputs, levelsRead, floors) : null), [inputs, levelsRead, floors]);
  const titlesDoubt = useMemo(() => (raw ? titlesAgainstLevels(raw.drawing, raw.sheets, floors, levelsRead) : []), [raw, floors, levelsRead]);
  // What the plans show of the building itself, put to the engineer before the design (P-316): which storey each plan is,
  // a basement, a pool on the roof. Read from the file alone, whatever plan the columns start from.
  const storeysRead = useMemo(() => (raw && floors.length > 1 ? storeyMap(raw.drawing, raw.sheets, floors, levelsRead) : null), [raw, floors, levelsRead]);
  const roofSheet = useMemo(() => { const top = floors.find((f) => f.kind === "roof"); return raw && top ? raw.sheets[top.sheet] ?? null : null; }, [raw, floors]);
  const poolDrawn = useMemo(() => (raw && roofSheet ? poolOnRoof(raw.drawing, roofSheet) : null), [raw, roofSheet]);
  /** the size the drawing was read at, and what the file says of it (drawingScale.ts): shown to the engineer before the design */
  const scaleRead = useMemo(() => {
    const d = raw?.drawing ?? loaded?.drawing;
    if (!d || !loaded || scan) return null;
    const xs = loaded.walls.flatMap((w) => [w.a.x, w.b.x]), ys = loaded.walls.flatMap((w) => [w.a.y, w.b.y]);
    return { w: xs.length ? Math.max(...xs) - Math.min(...xs) : 0, h: ys.length ? Math.max(...ys) - Math.min(...ys) : 0, door: d.doorLeaf, applied: d.drawnScale, from: d.scaleFrom, doubt: d.scaleDoubt, said: scaleSaid, can: canRescale && !pdf };
  }, [raw, loaded, scan, scaleSaid, pdf, canRescale]);
  /** read the file again at the size the engineer gave; "as-is": it is right as read */
  const sayScale = (f: number | "as-is") => {
    // several files: the one asked about is read again, or is right as read; then the next one in doubt is asked about
    const of = raw?.drawing.scaleDoubt?.file, at = files && of ? files.findIndex((x) => fileTitle(x.name) === of && !x.said) : -1;
    if (files && at >= 0) {
      const more = files.some((q, k) => k !== at && q.drawing.scaleDoubt && !q.said);
      if (f === "as-is" && !more) { setScaleSaid(true); return; }
      loadFiles(files.map((q, k) => (k === at ? { ...q, said: true, ...(f !== "as-is" && q.text ? { drawing: parseDxf(q.text, { factor: f }) } : {}) } : q)));
      return;
    }
    const s = sourceRef.current;
    if (f === "as-is" || !s) { setScaleSaid(true); return; }
    load(s.name, s.text, { ...s.opts, factor: f });
  };
  const buildingRead = useMemo(() => ({ map: storeysRead, groundApart: groundApart(floors, designFloor), pool: poolDrawn, scale: pdf ? { doubt: !!pdf.against, said: pdf.how === "user" } : { doubt: !!scaleRead?.doubt, said: scaleSaid } }), [storeysRead, floors, designFloor, poolDrawn, scaleRead, scaleSaid, pdf]);
  const buildingOpen = useMemo(() => buildingQuestions(buildingRead, inputs), [buildingRead, inputs]);
  /** the engineer pressed "design" with one of them open: they are shown as what stops the design */
  const [buildingAsked, setBuildingAsked] = useState(false);
  /** the columns start from the plan of this kind (the ground floor's under a basement, the lowest storey's in its yard) */
  const startFrom = (kind: "ground" | "basement") => {
    const f = floors.find((q) => q.kind === kind && q.repeats === undefined), s = raw && f ? raw.sheets[f.sheet] : null;
    if (!raw || !f || !s) return;
    setRefPick(f.sheet);
    pickSheet(raw.name, cropToSheet(raw.drawing, s), s.title, null, String(f.sheet));
  };
  /** the steps drawn ask for another storey height: offered beside the height's question and with the remarks */
  const stairHint = useMemo(() => storeyFromStairs(layout?.stairs ?? (loaded ? climbingStairs(loaded.stairs ?? [], Math.min(...storeyHeights(inputs))).stairs : undefined), inputs, levelHint ? levelHint.height * 1000 : null), [layout, loaded, inputs, levelHint]);
  const stairNote = stairHint ? <StairStoreyNote hint={stairHint} onUse={(floorHeight) => setInputs((s) => ({ ...s, floorHeight }))} /> : null;
  /**
   * The engineer draws a sheet the platform did not find (or found wrongly): it joins the list, the platform says
   * what it is as for any other sheet, and the engineer corrects that with a click. A sheet of the platform's that
   * the new one covers, or lies in, gives way to it: it becomes "not used".
   */
  const addManualSheet = (area: { min: Pt; max: Pt }) => {
    if (!raw) return;
    const sheet = sheetOfArea(raw.drawing, area, Math.max(-1, ...raw.sheets.map((s) => s.id)) + 1);
    const giveWay = sheetsUnder(area);
    setRaw({ ...raw, sheets: [...raw.sheets, sheet] });
    if (giveWay.length) setRoleOverride((o) => ({ ...o, ...Object.fromEntries(giveWay.map((i) => [i, "other" as SheetRole])) }));
  };
  /** the platform's own sheets that share half of themselves, or half of the rectangle, with it */
  const sheetsUnder = (area: { min: Pt; max: Pt }): number[] => {
    const size = (a: { min: Pt; max: Pt }) => Math.max(0, a.max.x - a.min.x) * Math.max(0, a.max.y - a.min.y);
    const shared = (a: { min: Pt; max: Pt }) => Math.max(0, Math.min(a.max.x, area.max.x) - Math.max(a.min.x, area.min.x)) * Math.max(0, Math.min(a.max.y, area.max.y) - Math.max(a.min.y, area.min.y));
    return (raw?.sheets ?? []).map((s, i) => (!s.manual && shared(s) >= 0.5 * Math.min(size(s), size(area)) ? i : -1)).filter((i) => i >= 0);
  };
  const removeManualSheet = (index: number) => {
    const gone = raw?.sheets[index];
    if (!raw || !gone?.manual) return;
    // the platform's sheets it had replaced come back as the platform read them
    const back = new Set(sheetsUnder(gone));
    setRaw({ ...raw, sheets: raw.sheets.filter((_, i) => i !== index) });
    // the sheets after it move up one
    setRoleOverride((o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => +k !== index && !(back.has(+k) && v === "other")).map(([k, v]) => [+k > index ? +k - 1 : +k, v])));
    setRefPick((r) => (r === null || r === index ? null : r > index ? r - 1 : r));
  };
  /** Back to the sheets step from the design data — for a one-sheet file too, whose whole drawing is then the one sheet. */
  const reviewSheets = () => {
    setPicking(false);
    if (raw) { setStage("sheet"); return; }
    if (!base) return;
    const whole = base.whole;
    openProjectSheets(base.name, whole, [{ id: 0, min: whole.bounds.min, max: whole.bounds.max, title: base.title, segments: whole.segments.length, plan: true }]);
    // the drawing the platform was designing stays a floor plan until the engineer says otherwise
    setRoleOverride({ 0: "plan" });
  };
  const confirmSheets = () => {
    if (!raw || refSheet === null) return;
    const s = raw.sheets[refSheet];
    pickSheet(raw.name, cropToSheet(raw.drawing, s), s.title, planPick && planPick.sheet === s && refPick === null ? planPick : null, String(refSheet));
  };

  const through = useMemo(() => (plans && layout ? throughFloors(plans, layout, inputs) : null), [plans, layout, inputs]);
  /** the floor whose plan is shown at the top of the result; "" = the axes and columns, to edit */
  const [planFloor, setPlanFloor] = useState("");
  /** the floors designed from their own plan (wholeBuilding.ts) */
  const otherFloors = useMemo(() => (plans && layout ? otherPlans(plans, through, layout, inputs) : []), [plans, through, layout, inputs]);
  /** the last storey is the rooms on the roof: their ceiling is the highest slab (roofRooms.ts) */
  const roomsRoof = useMemo(() => (plans && layout ? roomsCeiling(plans, layout, inputs) : undefined), [plans, layout, inputs]);
  /** the floors as built: each with the engineer's edits of that floor (floorEdits.ts) */
  const editedFloors = useMemo(
    () => (layout && loaded && auto ? applyFloorEdits(inputs.floors, layout, otherFloors, deferredEdits, (e) => layoutWithEdits(loaded, auto, deferredEdits, inputs, baseOpts, e), roomsRoof) : null),
    [layout, loaded, auto, otherFloors, deferredEdits, inputs, baseOpts, roomsRoof],
  );
  /**
   * The same, read before the design from the lowest plan's own drawn columns: the engineer is asked then whether the
   * basement is a storey open to its yard, and the building is designed so from the first time (P-316).
   */
  const yardRead = useMemo(() => {
    const low = floors[designFloor], s = raw && low ? raw.sheets[low.sheet] : null;
    if (low?.kind !== "basement" || !raw || !s || stage !== "inputs") return null;
    const d = cropToSheet(raw.drawing, s), columns = planParts(raw.drawing, s).cols;
    return columns.length >= 4 ? readSite(d, columns, levelMarks(d)) : null;
  }, [floors, designFloor, raw, stage]);
  /** the works around a building whose lowest storey, the design floor, stands in an open yard (siteRead.ts) */
  const siteFound = useMemo(() => {
    const low = floors[designFloor];
    if (low?.kind !== "basement" || !raw || !layout) return null;
    const d = cropToSheet(raw.drawing, raw.sheets[low.sheet]);
    return readSite(d, layout.columns.map((c) => c.at), levelMarks(d));
  }, [floors, designFloor, raw, layout]);
  /** …and the pool drawn on the roof's plan (P-253) */
  const poolFound = useMemo(() => {
    const top = floors.find((f) => f.kind === "roof");
    if (!siteFound || !top || !raw || !layout || !loaded) return null;
    const roof = roofPlan(layout, loaded.walls, cropToSheet(raw.drawing, raw.sheets[top.sheet]), inputs);
    return roof && readPool(roof.check.drawing, roof.names);
  }, [siteFound, floors, raw, layout, loaded, inputs]);
  /** the storeys' levels for that design, the rooms on the roof told apart by the roof plan's own level when the plans' names do not */
  const siteLevels = useMemo(() => {
    const top = floors.find((f) => f.kind === "roof");
    if ((!siteFound && !yardRead) || !raw || !levelHint || !top || "roofRooms" in levelHint) return levelHint;
    return storeysUnderRoof(levelHint, levelMarks(cropToSheet(raw.drawing, raw.sheets[top.sheet])));
  }, [siteFound, yardRead, raw, levelHint, floors]);
  /** while edits wait: the floor open in the editor with them (its geometry only) */
  const previewFloor = useMemo(() => {
    const from = previewLayout ?? layout;
    if (!pending || !editFloor || !loaded || !auto || !from) return null;
    const f = applyFloorEdits(inputs.floors, from, otherFloors, edits, (e) => layoutWithEdits(loaded, auto, edits, inputs, baseOpts, e), roomsRoof);
    const k = Number(editFloor);
    return k === inputs.floors ? f.roof?.layout ?? roofLayoutOf(from) : f.others.find((o, i) => floorSequence(inputs.floors, f.others)[k - 1] === i)?.layout ?? from;
  }, [pending, editFloor, loaded, auto, previewLayout, layout, otherFloors, edits, inputs, baseOpts, roomsRoof]);
  const floorShare = useMemo(() => shareFloorSlabs(inputs.floors, otherFloors.map((o) => o.count)), [inputs.floors, otherFloors]);
  /** the ground floor's own plan, for the slab over a buried basement (P-317) */
  const groundOwn = useMemo(() => (plans && layout ? groundPlanOf(plans, through, layout, inputs) : {}), [plans, through, layout, inputs]);
  const design = useMemo(() => {
    if (!layout || !layout.slabs.length) return null;
    try {
      // (the beams under sloped walls are designed by the engine itself, from the layout's own sloped walls: design.ts)
      return timedDesign(layout, inputs, designExtras(editedFloors, through, inputs.floors, groundOwn));
    } catch (e) {
      if (e instanceof MissingDataError) return null; // the gate: no design without essential data
      throw e;
    }
  }, [layout, inputs, editedFloors, through, groundOwn]);
  const trySlabSystem = (system: SlabSystem) => {
    const i = { ...inputs, system };
    const again = settled && loaded ? settledColumns(loaded.walls, loaded.doors, i, { edges: loaded.edges, offAxisWalls: loaded.offAxis, steps: loaded.steps, archAxes, ...(oldFloor ? { oldFloor } : {}), ...(oldSloped ? { oldSloped } : {}) }, loaded.openings) : null;
    return trySystem(plans!, deferredEdits, settled && loaded ? withFloorPockets({ raw, loaded, floors, designFloor, answers }, { ...plainOpts, archColumns: again?.archColumns, settled: again?.settled }, i) : baseOpts, i, system);
  };
  /** what the comparison was made of: all but the system itself — another building, other answers or edits, and it is made again */
  const compareOf = useMemo(() => { void plans; void deferredEdits; return {}; }, [plans, deferredEdits]);
  const compareKey = `${keyOf(compareOf)}:${JSON.stringify({ ...inputs, system: null })}`;
  const edited = isEdited(edits);
  // how long this design took decides whether the next edit is designed at once
  useEffect(() => {
    const ms = design ? designTime.get(design) : undefined;
    if (ms !== undefined) setLastDesignMs(ms);
  }, [design]);

  // the design's name, the same on every sheet, report and file made from it (quality/versions.ts)
  const revision = useMemo(() => (layout && design ? revisionOf({ inputs, layout, design }) : ""), [layout, design, inputs]);
  // The final sheets follow every edit of columns and axes.
  const drawingSet = useMemo(() => {
    if (!loaded || !layout || !design || !layout.columns.length) return null;
    return buildDrawingSet(layout, design, loaded.walls, inputs, {
      project: project.trim() || loaded.sheetTitle || loaded.name.replace(/\.[^.]+$/, ""),
      engineer: engineer.trim() || undefined,
      date: new Date().toISOString().slice(0, 10),
      revision: revision || undefined,
    });
  }, [loaded, layout, design, inputs, project, engineer, revision]);
  const levels = useMemo(() => drawingSet?.levels ?? (layout && design ? columnLevels(layout, design, inputs) : []), [drawingSet, layout, design, inputs]);
  // the slabs the building really has, each with its own plan (floorSet.ts)
  const builtFloors = useMemo(() => (layout && design ? realFloors(layout, design, inputs, levels) : []), [layout, design, inputs, levels]);
  /** the slab open in the editor, as designed */
  const editedFloor = editFloor ? builtFloors.find((f) => f.slabs.includes(Number(editFloor))) : undefined;
  /** the plan the engineer is editing: the design floor's, or that slab's own */
  const shownLayout = editFloor ? previewFloor ?? editedFloor?.layout ?? layout : previewLayout ?? layout;
  // a building with fewer storeys now: the slab that was open is not there
  useEffect(() => { if (editFloor && Number(editFloor) > inputs.floors) { setEditFloor(""); setAllFloors(true); } }, [editFloor, inputs.floors]);
  const editorFloors = useMemo<EditorFloor[]>(() => {
    if (!layout || !design || !loaded) return [];
    const seq = floorSequence(inputs.floors, otherFloors);
    return Array.from({ length: inputs.floors }, (_, i) => {
      const k = i + 1, f = builtFloors.find((x) => x.slabs.includes(k));
      const src = k < inputs.floors ? otherFloors[seq[k - 1] ?? -1] : undefined;
      return f ? [{
        id: String(k),
        title: k === inputs.floors ? { en: `Roof slab (over the ${storeyName(k, inputs).en})`, ar: `بلاطة السطح (سقف ${storeyName(k, inputs).ar})` } : { en: `Slab over the ${storeyName(k, inputs).en}`, ar: `سقف ${storeyName(k, inputs).ar}` },
        level: f.levels[f.slabs.indexOf(k)],
        layout: f.layout, design: f.design,
        drawing: src?.under?.drawing ?? loaded.drawing, walls: src?.under?.walls ?? loaded.walls,
        own: !!edits.floors?.[k],
      }] : [];
    }).flat();
  }, [layout, design, loaded, inputs.floors, otherFloors, builtFloors, edits.floors]);
  /** the slabs with one plan each, and that plan: what it draws outside their edge is asked about (standOut.ts) */
  const standFloors = useMemo<StandFloor[]>(() => {
    if (!layout || !design || !loaded) return [];
    const seq = floorSequence(inputs.floors, otherFloors), out: StandFloor[] = [];
    for (let k = 1; k <= Math.max(1, inputs.floors - 1); k++) {
      const f = builtFloors.find((x) => x.slabs.includes(k)), src = otherFloors[seq[k - 1] ?? -1];
      if (!f) continue;
      const mine = out.find((o) => o.layout === f.layout);
      if (mine) { if (mine.slabs) mine.slabs.push(k); continue; }
      out.push({
        slabs: src ? [k] : null, layout: f.layout, title: { en: `Slab over the ${storeyName(k, inputs).en}`, ar: `سقف ${storeyName(k, inputs).ar}` },
        drawing: src?.check.drawing ?? loaded.drawing, fence: src ? src.check.fence : loaded.fence,
        said: freeOn(edits, String(k), !src).stands ?? [],
      });
    }
    return out;
  }, [layout, design, loaded, inputs, otherFloors, builtFloors, edits]);
  const shownFloor = builtFloors.find((f) => floorId(f) === planFloor);
  // bar bending schedule of the whole building (columns per group of floors, the foundations once)
  const bbs = useMemo(() => {
    if (!layout || !design) return null;
    const foundation = drawingSet ? { footings: drawingSet.raft ? [] : drawingSet.footings, ties: drawingSet.ties, raft: drawingSet.raft } : undefined;
    return barSchedule(layout, design, inputs, levels, foundation);
  }, [layout, design, inputs, drawingSet, levels]);

  // an elevation or a section "has walls" too: doubt it before designing
  // (a plan the engineer drew over a scan is one: it has no doors and no room names to go by)
  const doubt = useMemo(() => (loaded && !scan ? planDoubt(loaded.rooms, loaded.doors.length, loaded.sheetTitle) : null), [loaded, scan]);
  const doubtBlocks = blocksDesign(doubt) && !planAck;
  // the windows, for the engineer to see on the plan: nothing is designed from them
  const planWindows = useMemo(() => (loaded ? windowMarks(loaded.drawing, loaded.walls, loaded.doors) : []), [loaded]);
  const shapeWindows = planWindows.filter((m) => !m.named).length;
  // sloped walls, curved walls and round stairs: the platform does not read them, and says so
  const unread = useMemo(() => (loaded ? unreadGeometry(loaded.drawing) : null), [loaded]);
  // parts of the building laid out in another direction: each is designed as a block on its own axes
  const wings = useMemo(() => (loaded ? findWings(loaded.drawing) : []), [loaded]);
  const slopedBeams = useMemo(() => design?.slopedBeams ?? [], [design]);
  // the reading put to the engineer: the design plan, and every plan that differs from it — each as the file has it
  const reviewFloors = useMemo<ReviewFloor[]>(() => {
    if (!plain || stage !== "inputs") return [];
    const of = (key: string, title: string, d: ParsedDrawing): ReviewFloor => ({ key, title, drawing: d, review: reviewReading({ drawing: d, walls: detectWalls(d), offAxis: offAxisWalls(d), ...readCores(d, findStairs(d)), stairs: [...findStairs(d), ...findSteps(d)] }) });
    const out = [of(plain.key, loadedTitle || t("st.auto.untitled"), plain.drawing)];
    if (raw && raw.sheets.length > 1)
      floors.forEach((f, i) => { if (f.sameAs === i && String(f.sheet) !== plain.key && f.sameAs !== floors[designFloor]?.sameAs) out.push(of(String(f.sheet), f.title || t("st.auto.untitled"), cropToSheet(raw.drawing, raw.sheets[f.sheet]))); });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plain, stage, raw, floors, designFloor, loadedTitle]);
  // a suspended floor with a plan of its own (a mezzanine) needs a slab in the number of floors entered
  const ownFloors = floors.filter((f, i) => designFloor >= 0 && f.sameAs === i && f.sameAs !== floors[designFloor].sameAs && f.kind !== "ground" && f.kind !== "basement" && f.kind !== "roof");
  const floorsAsk = ownFloors.length > 0 && inputs.floors < ownFloors.length + 1
    ? { names: ownFloors.map((f) => f.title).join("، "), should: ownFloors.length + 1, onSet: () => setInputs((s) => ({ ...s, floors: ownFloors.length + 1 })) }
    : null;
  // a drawing taken as ONE plan whose parts stand apart (a ground floor and a typical one side by side): never "read
  // clearly" before the engineer says which it is
  const apart = useMemo(() => {
    if (raw || scan || !base || !loaded) return [];
    const named = findSheets(base.whole);
    if (named.length > 1) return named;
    return plansApart(base.whole).map((b, i) => sheetOfArea(base.whole, { min: b.lo, max: b.hi }, i));
  }, [raw, scan, base, loaded]);
  const plansAsk = apart.length > 1 && !oneBuilding ? apart.length : 0;
  // the file check (preCheck.ts): every doubt the readers above already have, gathered into one card before the design
  const fileCheck = useMemo(() => {
    if (!loaded) return null;
    const many = raw && raw.sheets.length > 1;
    return preCheck(factsOfPlan(loaded, {
      doubt, planConfirmed: planAck, scaleSaid, partsApart: apart.length, partsAnswered: oneBuilding, levelsKnown: !!levelsRead,
      pick: many ? autoPick : null, storeys: inputs.floors, stairsElsewhere: !!many && planSheets.some((i) => findStairs(cropToSheet(raw.drawing, raw.sheets[i])).length > 0),
      ...(many ? { repeats: repeatsThatDiffer(raw.drawing, raw.sheets, floors) } : {}),
      ...(many ? { sheets: { found: raw.sheets.length, plans: planSheets.length, unsure: sheetInfos.filter((x) => !x.sure && roleOverride[x.sheet] === undefined).length, unnamed: floors.filter((x) => x.kind === "unknown").length } } : {}),
    }));
  }, [loaded, raw, doubt, planAck, scaleSaid, apart, oneBuilding, levelsRead, autoPick, planSheets, sheetInfos, roleOverride, floors, inputs.floors]);
  const answerPlans = (separate: boolean) => {
    if (!separate || !base) { setOneBuilding(true); return; }
    openProjectSheets(base.name, base.whole, apart);
    // parts nothing names are floor plans because the engineer has just said so; he names or changes them there
    if (apart.every((x) => x.manual)) setRoleOverride(Object.fromEntries(apart.map((_, i) => [i, "plan" as SheetRole])));
  };
  const readingOpen = reviewFloors.reduce((n, f) => n + groupAsks(f.review.asks).filter((g) => g.marks.some((m) => answers[f.key]?.[m.id] === undefined)).length, (floorsAsk ? 1 : 0) + (plansAsk ? 1 : 0));

  // ---- the AI's reading of the sheets: what each one is
  const sheetRoleOfKind = (k: AiSheetKind): SheetRole => (k === "plan" || k === "elevation" || k === "section" ? k : "other");
  const aiSheetAnswers = aiSheets.status === "done" ? aiSheets.reading.sheets : [];
  /** answers the AI is fairly sure of that differ from what the page shows now */
  const aiSheetDiffers = aiSheetAnswers.filter((a) => a.confidence !== "low" && sheetRoleOfKind(a.kind) !== roleOf(a.id));
  const askAiSheets = async () => {
    if (!raw) return;
    setAiSheets({ status: "busy" });
    try {
      // the sheets the platform is unsure of first: the server takes a dozen
      const order = raw.sheets.map((s, i) => ({ s, i })).sort((a, b) => Number(sheetInfos[a.i]?.sure ?? false) - Number(sheetInfos[b.i]?.sure ?? false)).slice(0, AI_MAX_SHEETS);
      const sheets = order.flatMap(({ s, i }) => {
        const image = drawingPng(cropToSheet(raw.drawing, s));
        return image ? [{ id: i, title: s.title, walls: sheetInfos[i]?.walls ?? 0, doors: sheetInfos[i]?.doors ?? 0, image }] : [];
      });
      if (!sheets.length) throw new Error("no pictures");
      const reading = await askAiReading({ sheets });
      setAiSheetsApplied(false);
      setAiSheets({ status: "done", reading });
    } catch (e) {
      setAiSheets({ status: "error", reason: aiErrorReason(e) });
    }
  };
  const applyAiSheets = () => {
    setRoleOverride((o) => ({ ...o, ...Object.fromEntries(aiSheetDiffers.map((a) => [a.id, sheetRoleOfKind(a.kind)])) }));
    setAiSheetsApplied(true);
  };

  // ---- the AI's reading of the layers whose names say nothing
  const doubtLayers = useMemo(
    () => (base ? guessLayerRoles(base.whole).filter((l) => l.by !== "name" && l.segments >= 6 && !layerRoles[l.name]).slice(0, AI_MAX_LAYERS) : []),
    [base, layerRoles],
  );
  const aiLayerAnswers = aiLayers.status === "done" ? aiLayers.reading.layers : [];
  const aiLayerDiffers = aiLayerAnswers.filter((a) => a.confidence !== "low" && a.role !== "other" && layerRoles[a.name] !== a.role);
  const askAiLayers = async () => {
    if (!base) return;
    setAiLayers({ status: "busy" });
    try {
      const plan = drawingPng(base.whole);
      const layers = doubtLayers.flatMap((l) => {
        const image = drawingPng(base.whole, { highlight: l.name, longEdge: 1000 });
        return image ? [{ name: l.name, lines: l.segments, length: l.length, guess: l.role, image }] : [];
      });
      if (!plan || !layers.length) throw new Error("no pictures");
      const reading = await askAiReading({ sheets: [{ id: 0, title: base.title, walls: loaded?.walls.length ?? 0, doors: loaded?.doors.length ?? 0, image: plan }], layers });
      setAiLayersApplied(false);
      setAiLayers({ status: "done", reading });
    } catch (e) {
      setAiLayers({ status: "error", reason: aiErrorReason(e) });
    }
  };
  const applyAiLayers = () => {
    setAiLayersApplied(true);
    changeLayerRoles({ ...layerRoles, ...Object.fromEntries(aiLayerDiffers.map((a) => [a.name, a.role])) });
  };

  /** the engineer corrected what a layer holds: every sheet is read again with it */
  const changeLayerRoles = (next: Record<string, LayerRole>) => {
    rolesRef.current = next;
    setLayerRoles(next);
    if (raw && rawOrigRef.current) setRaw({ ...raw, drawing: applyLayerRoles(rawOrigRef.current, next) });
    if (base) pickSheet(base.name, base.whole, base.title, base.auto);
  };

  const run = () => {
    if (!loaded) return;
    if (doubtBlocks) {
      document.getElementById("plan-doubt")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const gate = checkDesignInputs(inputs);
    setMissing(gate.missing);
    if (gate.missing.length) {
      document.getElementById(`q-${gate.missing[0].key}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    // the building itself first: a basement, a pool, storeys whose order the file gives two ways (P-316)
    if (buildingOpen.length) {
      setBuildingAsked(true);
      document.getElementById("building-confirm")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const test = proposeLayout(loaded.walls, loaded.doors, inputs, baseOpts);
    // the pool the engineer asked for, where it stands on this building: it is designed or the design does not start
    if (typeof inputs.poolSaid === "object" && !poolOf(inputs) && raw && roofSheet) {
      const pool = test.slabs.length ? placedPool(test, loaded.walls, cropToSheet(raw.drawing, roofSheet), inputs, inputs.poolSaid.depth) : null;
      if (!pool) {
        setError(t("st.err.poolPlace"));
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      // (with the site's works it is the site's pool: one pool, in one place)
      setInputs((s) => (s.site ? { ...s, site: { ...s.site, pool } } : { ...s, pool }));
    }
    // a grid no building has (a site plan, many drawings on one sheet, a wrong size): said with what was read
    const tooLarge = test.warnings.find((w) => w.startsWith("grid-too-large:"));
    if (tooLarge) {
      const [, nx, ny, w, h] = tooLarge.split(":");
      setError(t("st.err.gridTooLarge", { nx, ny, w, h }));
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (test.warnings.includes("no-grid") || test.slabs.length === 0) {
      setError(t("st.err.noGrid"));
      return;
    }
    // hundreds of columns: several buildings or a site plan read as one building.
    // Designing it would keep the browser busy for a long time and mean nothing.
    if (test.columns.length > ANOMALY.maxColumns) {
      setError(t("st.err.tooManyColumns", { n: test.columns.length }));
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setError(null);
    // the engineer's earlier edits of this drawing come back
    const saved = savedEdits(editsKey(fileId(), plain?.key ?? "0"), oldEditsKey(loaded.name, loaded.walls.length)) ?? NO_EDITS;
    setDesigning(true);
    // let the overlay paint and start moving before the calculation holds the page
    window.setTimeout(() => {
      setEditsRaw(saved);
      setHistory([]);
    setFuture([]);
      setTool("select");
      setStage("result");
    }, 350);
  };

  /** where an edit holds: the axes it is keyed on, the floor being edited, that floor only or every floor (editOps.ts) */
  const ctx = (): EditContext | null => {
    const shown = previewLayout ?? layout;
    return autoRef.current && shown ? { auto: autoRef.current, layout: shown, floor: editFloor, all: allFloors, ofDesign: !editFloor || designPlanOn(inputs.floors, otherFloors, Number(editFloor)) } : null;
  };
  const edit = (fn: (e: Edits, c: EditContext) => Edits | null) => { const c = ctx(); if (c) setEdits((e) => fn(e, c) ?? e); };
  const round = (poly: Pt[]) => poly.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) }));
  const toggleColumn = (xi: number, yi: number) => {
    const shown = shownLayout;
    if (!shown) return;
    edit((e, c) => toggleColumnAt(e, c, xi, yi, shown.columns.find((q) => q.xi === xi && q.yi === yi)));
  };
  const moveGrid = (axis: "X" | "Y", index: number, pos: number) => edit((e, c) => moveAxisTo(e, c, axis, index, pos));
  // ── what the engineer draws in the editor (freeElements.ts): each is one edit, so one step of undo ──
  const drawBeam = (a: Pt, b: Pt, o: Pick<FreeBeam, "width" | "depth" | "wall" | "src">) => edit((e, c) => drawElement(e, c, "beams", { uid: newUid("fb"), a, b, ...o }));
  const drawColumn = (at: Pt, o: Pick<FreeColumn, "w" | "h" | "angle" | "round">) => edit((e) => drawColumnOn(e, { uid: newUid("fc"), at, ...o }));
  const drawOpening = (min: Pt, max: Pt, src?: { layer: string }) =>
    edit((e, c) => drawElement(e, c, "openings", { uid: newUid("fo"), at: { x: Math.round((min.x + max.x) / 2), y: Math.round((min.y + max.y) / 2) }, w: Math.round(max.x - min.x), h: Math.round(max.y - min.y), ...(src ? { src } : {}) }));
  const drawCut = (poly: Pt[]) => edit((e, c) => drawElement(e, c, "cuts", { uid: newUid("sc"), poly: round(poly) }));
  const drawSlab = (poly: Pt[]) => edit((e, c) => drawElement(e, c, "slabs", { uid: newUid("fs"), poly: round(poly) }));
  const updateFreeOpening = (uid: string, patch: { at: Pt; w: number; h: number }) => edit((e, c) => patchElement(e, c, "openings", uid, patch));
  const updateSlab = (uid: string, poly: Pt[]) => edit((e, c) => patchElement(e, c, "slabs", uid, { poly }));
  const updateCut = (uid: string, poly: Pt[]) => edit((e, c) => patchElement(e, c, "cuts", uid, { poly }));
  const updateFreeBeam = (uid: string, patch: Partial<FreeBeam>) => edit((e, c) => patchElement(e, c, "beams", uid, patch));
  const updateFreeColumn = (uid: string, patch: Partial<FreeColumn>) => edit((e) => patchColumn(e, uid, patch));
  /** are the walls round this lift concrete (liftCore.ts) */
  const sayLiftCore: SayLiftCore = (at, said) => edit((e) => setLiftCore(e, at, said));
  /** everything deleted together is ONE edit (one step of undo) */
  const deleteOps = (ops: DeleteOp[]) => edit((e, c) => deleteElements(e, c, ops));
  const toggleBeam = (key: string, present: boolean) => edit((e, c) => toggleGridBeam(e, c, key, present));
  // a slab's system, clicked through: solid → hourdi → solid with hidden beams → solid
  const cycleSystem = (key: string, current: PanelSystem | undefined) =>
    edit((e, c) => setPanelSystem(e, c, key, current === "solid" || !current ? "hourdi" : current === "hourdi" ? "hidden" : "solid"));
  const placeAxis = (axis: "X" | "Y", pos: number) => edit((e, c) => addAxisAt(e, c, axis, pos));
  const removeAxis = (axis: "X" | "Y", index: number) => edit((e, c) => deleteAxisAt(e, c, axis, index));
  /** the save this tab last read or made of its project: a later one is another tab's, and is not written over */
  const seenRef = useRef<{ id: string; at: number } | null>(null);
  // keep the edits of this drawing in the browser, so closing the page loses nothing
  useEffect(() => {
    if (stage !== "result" || !loaded) return;
    try {
      const id = fileId(), key = editsKey(id, plain?.key ?? "0");
      if (laterSave(id, seenRef.current?.id === id ? seenRef.current.at : null)) return; // (another tab's work is later: the save below says so)
      if (isEdited(edits)) localStorage.setItem(key, JSON.stringify(edits));
      else { localStorage.removeItem(key); localStorage.removeItem(oldEditsKey(loaded.name, loaded.walls.length)); }
    } catch {
      /* storage full or blocked: editing still works */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edits, stage, loaded, plain]);

  // ── the whole project in the browser (projectStore.ts): a refresh comes back to where the engineer was ──
  const [stateSaved, setSavedAt] = useState<number | "failed" | "newer" | null>(null);
  /** the drawing's own record could not be written: without it the rest opens nothing. Tried again after a while */
  const [drawingLost, setDrawingLost] = useState(false);
  const [drawingTry, setDrawingTry] = useState(0);
  const savedAt = drawingLost && stateSaved !== "newer" ? "failed" : stateSaved;
  useEffect(() => {
    if (!drawingLost) return;
    const id = window.setTimeout(() => setDrawingTry((n) => n + 1), 20_000);
    return () => window.clearTimeout(id);
  }, [drawingLost, drawingTry]);
  /** what the design of the opened project had come to when it was saved, until it is compared with what it comes to now */
  const wasRef = useRef<DesignFigures | null>(null);
  const [cameTo, setCameTo] = useState<{ was: DesignFigures; now: DesignFigures } | null>(null);
  /** what is in that save: a tab where nothing was changed since writes nothing (opening a project is not a change of it) */
  const keptRef = useRef<string | null>(null);
  /** the result last written with the project; null when it was just opened: nothing in it was changed yet */
  const resultRef = useRef<string | null>(null);
  const [restoring, setRestoringState] = useState(false);
  // the drawing: written when it is read again (it is large)
  useEffect(() => {
    if (stage === "upload" || sampleLoaded || (!raw && !base && !scan)) return;
    const id = window.setTimeout(() => {
      saveDrawing(fileId(), { raw, base, loaded: asLoaded, plain, rawOrig: raw ? rawOrigRef.current : null, groundFile, files, pdf, pendingPick, scan } satisfies DrawingRecord).then(() => setDrawingLost(false), () => setDrawingLost(true));
    }, 1200);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, base, asLoaded, plain, groundFile, files, pdf, pendingPick, scan, stage === "upload", sampleLoaded, drawingTry]);
  const figures = useMemo<DesignFigures | undefined>(() => (revision && design && !pending && !redesigning ? { revision, concrete: design.quantities.concrete, steel: design.quantities.steel } : undefined), [revision, design, pending, redesigning]);
  // the first design of a project just opened, before anything is changed in it
  useEffect(() => {
    const was = wasRef.current;
    if (!was || !figures || restoring) return;
    wasRef.current = null;
    if (was.revision !== figures.revision) setCameTo({ was, now: figures });
  }, [figures, restoring]);
  // everything else: written after every change (it is small)
  useEffect(() => {
    if (stage === "upload" || sampleLoaded || (!raw && !base && !scan)) return;
    const timer = window.setTimeout(() => {
      const id = fileId(), now = Date.now(), seen = seenRef.current?.id === id ? seenRef.current.at : null;
      const record = { stage, edits, inputs, roleOverride, refPick, answers, answersKey: answersOf.current, layerRoles, hallSlab, floorCounts, planFloor, useArch, colMode, fillHoles, project, engineer, planAck, oneBuilding, onePlanSet, autoPick, groundSheet, reviewTab } satisfies StateRecord, sheet = loaded?.sheetTitle ?? "", content = JSON.stringify([id, sheet, record]), kept = keptRef.current;
      // (the result goes with a change of the project; by itself — another version of the platform — it is no change of it)
      if (content === kept && (!figures || resultRef.current === null || resultRef.current === figures.revision)) return;
      resultRef.current = figures?.revision ?? "";
      keptRef.current = content;
      seenRef.current = { id, at: now }; // (the next save may be asked for before this one is done)
      saveState(
        { id, name: raw?.name ?? base?.name ?? scan!.name, sheet, project: project.trim(), savedAt: now },
        figures ? { ...record, result: figures } : record,
        seen,
      ).then(() => { stampSave(id, now); setOpenProject(id); setSavedAt(now); }, (e) => { keptRef.current = kept; seenRef.current = seen === null ? null : { id, at: seen }; setSavedAt(e instanceof Error && e.message === NEWER ? "newer" : "failed"); });
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, base, scan, loaded, stage, edits, inputs, roleOverride, refPick, answers, layerRoles, hallSlab, floorCounts, planFloor, useArch, colMode, fillHoles, project, engineer, planAck, oneBuilding, onePlanSet, autoPick, groundSheet, reviewTab, sampleLoaded, figures, cameTo]);
  // …and on the account, a little after the last change, for who asked for it (accountProjects.ts)
  const [accountCopy, setAccountCopy] = useState<CopyResult | null>(null);
  const copyUser = useAuthStore((s) => s.user?.id ?? null);
  useEffect(() => {
    if (typeof stateSaved !== "number" || drawingLost || !copyUser || !copyWanted(copyUser)) return;
    const id = seenRef.current?.id;
    if (!id) return;
    let live = true;
    const timer = window.setTimeout(() => void copyToAccount(id).then((r) => { if (live) setAccountCopy(r); }), 5000);
    return () => { live = false; window.clearTimeout(timer); };
  }, [stateSaved, drawingLost, copyUser]);
  const openSaved = async (id: string, brought = false) => {
    setRestoringState(true);
    setRestoring(true);
    setError(null);
    const p = await loadProject<DrawingRecord, StateRecord>(id).catch(() => null);
    if (!p) {
      setRestoring(false);
      setRestoringState(false);
      setOpenProject(null);
      setError(t("st.recent.gone"));
      return;
    }
    const d = p.drawing, v = p.state;
    seenRef.current = p.savedAt === null ? null : { id, at: p.savedAt };
    const { result: cameToThen, ...said } = v;
    keptRef.current = JSON.stringify([id, d.loaded?.sheetTitle ?? "", said]);
    resultRef.current = null; wasRef.current = v.stage === "result" ? cameToThen ?? null : null; setCameTo(null);
    setSavedAt(null); setDrawingLost(false); forgetAnswers();
    rawOrigRef.current = d.rawOrig;
    rolesRef.current = v.layerRoles;
    answersOf.current = v.answersKey;
    sampleRef.current = false;
    setSampleLoaded(false);
    setRaw(d.raw); setBase(d.base); setPlain(d.plain);
    // a project saved before the circles the engineer said are no wall were kept (a dome's): taken again from the answers
    const rings = d.loaded && d.plain && !d.loaded.drawing.ceilingRings ? applyAnswers(d.plain.drawing, v.answers?.[d.plain.key]).ceilingRings : undefined;
    setLoaded(d.loaded && rings ? { ...d.loaded, drawing: { ...d.loaded.drawing, ceilingRings: rings } } : d.loaded);
    setGroundFile(d.groundFile); setFiles(d.files); setPdf(d.pdf); setPendingPick(d.pendingPick); setScan(d.scan ?? null); setScanPdf(null);
    // the edits are also written at once, on every edit: the later of the two
    // (not those of a project just brought from the account: it is later than all this browser has of it)
    const again = d.loaded ? (brought ? null : savedEdits(editsKey(id, d.plain?.key ?? "0"))) ?? v.edits : NO_EDITS;
    setEditsRaw(again); setHistory([]); setFuture([]);
    setInputs(v.inputs); setRoleOverride(v.roleOverride); setRefPick(v.refPick); setAnswers(v.answers); setLayerRoles(v.layerRoles); setHallSlab(v.hallSlab); setFloorCounts(v.floorCounts); setPlanFloor(v.planFloor);
    setUseArch(v.useArch); setColMode(v.colMode); setFillHoles(v.fillHoles); setProject(v.project); setEngineer(v.engineer); setPlanAck(v.planAck); setOneBuilding(v.oneBuilding ?? false); setSetAside([]);
    // a project designed before the question was asked keeps its floors
    setOnePlanSet(v.onePlanSet ?? v.stage !== "sheet"); setAutoPick(v.autoPick); setGroundSheet(v.groundSheet); setReviewTab(v.reviewTab);
    if (v.stage === "result") setDesigning(true);
    // let the overlay paint before the calculation holds the page
    window.setTimeout(() => {
      setTool("select");
      setStage(v.stage === "scan" && !d.scan ? "upload" : v.stage);
      setRestoringState(false);
      window.setTimeout(() => setRestoring(false), 0); // after the design is done and drawn: it opened
    }, 350);
  };
  const openSavedRef = useRef(openSaved);
  useEffect(() => { openSavedRef.current = openSaved; });
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return; // (React runs an effect twice in development)
    restoredRef.current = true;
    const id = projectToRestore();
    if (id) void openSavedRef.current(id);
  }, []);
  /** back to the upload step: the project stays in the list there, and a refresh does not come back to it */
  const leaveProject = () => { seenRef.current = null; resultRef.current = null; wasRef.current = null; setCameTo(null); setDrawingLost(false); setAccountCopy(null); setOpenProject(null); setSavedAt(null); setStage("upload"); setLoaded(null); setRaw(null); setBase(null); setScan(null); setScanPdf(null); };
  // Ctrl+Z undoes the last edit
  useEffect(() => {
    if (stage !== "result") return;
    const onKey = (ev: KeyboardEvent) => {
      const key = ev.key.toLowerCase(), cmd = ev.ctrlKey || ev.metaKey;
      // Ctrl+Z undoes; Ctrl+Y and Ctrl+Shift+Z redo
      if (cmd && (key === "z" || key === "y")) {
        const tag = (ev.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        ev.preventDefault();
        if (key === "y" || ev.shiftKey) redoRef.current();
        else undoRef.current();
      }
      if (ev.key === "Escape") setTool("select");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage]);

  const warnKinds = useMemo(() => {
    if (!layout || !design) return [];
    // one line per kind of note, listing every place it applies to
    const byKind = new Map<string, string[]>();
    for (const w of [...layout.warnings, ...design.warnings, ...(drawingSet?.warnings ?? [])]) {
      const [k, id] = w.split(":");
      const ids = byKind.get(k) ?? [];
      if (id) ids.push(id);
      byKind.set(k, ids);
    }
    return [...byKind];
  }, [layout, design, drawingSet]);
  const warnings = useMemo(() => warnKinds.map(([k, ids]) => t(`st.warn.${k}`, { id: ids.join("، ") })), [warnKinds, t]);

  // The language of the final files (sheets, report, schedules): the engineer's
  // choice, independent of the site's language; remembered on this device.
  const [outLangPick, setOutLangPick] = useState<"ar" | "en" | null>(null);
  useEffect(() => {
    try {
      const s = localStorage.getItem("clinka.st.outLang");
      if (s === "ar" || s === "en") setOutLangPick(s);
    } catch {
      /* storage blocked: follows the site's language */
    }
  }, []);
  const outLang: "ar" | "en" = outLangPick ?? (lang === "ar" ? "ar" : "en");
  const setOutLang = (l: "ar" | "en") => {
    setOutLangPick(l);
    try {
      localStorage.setItem("clinka.st.outLang", l);
    } catch {
      /* ignore */
    }
  };
  const tOut = (k: string, params?: Record<string, string | number>) => translate(outLang, k, params);

  // results no engineer would believe (a misread plan): the drawings wait for a human look
  const anomalies = useMemo(() => (layout && design ? findAnomalies(layout, design, inputs) : []), [layout, design, inputs]);
  /** the ones the engineer answered, each by itself: another element in one makes it a new question */
  const [anomalyAck, setAnomalyAck] = useState<string[]>([]);

  // a planted column needs a transfer beam the platform does not design: the engineer must take it on
  const [plantedAck, setPlantedAck] = useState(false);
  const plantedKey = through?.planted.join(",") ?? "";
  useEffect(() => setPlantedAck(false), [plantedKey]);
  const notices: Notice[] = [
    ...anomalies.map((a): Notice => {
      // (a floor that loses much more of its slab is a new question)
      // (and so is the same element with another figure)
      const key = `${a.kind}:${a.kind === "floor-bare" ? Math.floor(a.value / 10) : `${a.ids.join(",")}:${Math.round(a.value)}`}`;
      return {
        key,
        title: t(`st.nt.${a.kind}`, { v: a.kind === "column-huge" ? columnSizeOf(a.value) : String(a.value) }),
        why: t(`st.nt.${a.kind}.why`),
        fix: t(`st.nt.${a.kind}.fix`),
        ids: a.ids,
        ackText: t("st.nt.ack"),
        acked: anomalyAck.includes(key),
        onAck: (v) => setAnomalyAck((s) => (v ? [...s, key] : s.filter((k) => k !== key))),
      };
    }),
    ...(through?.planted.length
      ? [{ key: "planted", title: t("st.floors.planted.title", { n: through.planted.length }), why: t("st.nt.planted.why"), fix: t("st.nt.planted.fix"), ids: through.planted, ackText: t("st.floors.planted.ack"), acked: plantedAck, onAck: setPlantedAck }]
      : []),
  ];
  const openNotices = notices.filter((n) => !n.acked).length;
  const blocked = openNotices > 0;
  /** he said that the large part of the floor under no slab is a yard or a fence's */
  const bareFloorMeant = notices.some((n) => n.key.startsWith("floor-bare:") && n.acked);
  // The review states (ReviewStrip.tsx). "Reviewed" and "approved" are the engineer's word about the model AS IT IS:
  // this token changes with every edit, every change of the design data and every new drawing, and his word with it.
  // (the revision too: columns placed another way, holes filled, a hall's slab change the building and none of the three: MS-02)
  const modelNow = useMemo(() => ({}), [loaded, edits, inputs, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const [reviewedModel, setReviewedModel] = useState<object | null>(null);
  const [approvedModel, setApprovedModel] = useState<object | null>(null);
  // the quality system's own failed checks, once it has looked at the design (QualityPanel.tsx)
  const [heldFails, setHeldFails] = useState(0);
  const listFails = (design?.geometry?.counts.fail ?? 0) + (design?.validation?.counts.fail ?? 0);
  const checkFails = listFails + heldFails;
  // how many questions on the reading were open when the design was asked for (they are only counted on that step)
  const [openAsks, setOpenAsks] = useState<number | undefined>(undefined);
  useEffect(() => { if (stage === "inputs" && plain) setOpenAsks(readingOpen); }, [stage, plain, readingOpen]);
  /** …and only while every check holds and every notice is answered */
  const approvedNow = approvedModel === modelNow && checkFails === 0 && openNotices === 0;
  useEffect(() => { forgetRef.current = () => { setAnomalyAck([]); setPlantedAck(false); setReviewedModel(null); setApprovedModel(null); setHeldFails(0); }; }, []);
  const qualityCtx = useMemo<QualityContext | null>(() => (layout && design && loaded ? {
    layout, design, inputs, set: drawingSet, bbs,
    read: { drawing: loaded.drawing, walls: loaded.walls, doors: loaded.doors, archColumns: architectCols ? drawnCols : [], rooms: loaded.rooms, traced: !!scan,
      ...(floors.length > 1 ? { file: { storeys: storeysDoubt, told: !!levelsRead || floors.some((f) => f.kind === "upper"), titles: titlesDoubt, columns: through ? columnsAgainstPlans(layout, through.floors) : [], compared: through?.floors.filter((f) => f.check?.method === "columns" && (f.check.drawn?.length ?? 0) >= 4).length ?? 0 } } : {}) },
    openAsks, openNotices, bareFloorMeant, doubt: doubt && !planAck ? "not like a floor plan" : null, stale: pending || redesigning, approved: approvedNow,
  } : null), [layout, design, inputs, drawingSet, bbs, loaded, architectCols, drawnCols, scan, openAsks, openNotices, bareFloorMeant, doubt, planAck, pending, redesigning, approvedNow]);
  // what the quality system found goes on every output: the sheets are stamped again, and nothing leaves before it is
  const [stamped, setStamped] = useState<QualityContext | null>(null);
  const stampedCtx = useRef<QualityContext | null>(null);
  const stampWith = (ctx: QualityContext, run: QualityRun) => {
    noteChecks(ctx.design, stampChecks(run.report.checks));
    if (ctx.set) restamp(ctx.set, ctx.design);
    stampedCtx.current = ctx;
    setStamped(ctx);
  };
  const settleStamp = () => { if (qualityCtx && stampedCtx.current !== qualityCtx) stampWith(qualityCtx, runQuality(qualityCtx)); };
  const review: ReviewState = {
    done: reviewedModel === modelNow,
    approved: approvedNow,
    validated: !!design && checkFails === 0,
    fails: checkFails,
    redesigning: redesigning || pending,
    // (what the file shows of the building and the engineer has not settled is unanswered too: no approval past it, P-316)
    unanswered: openNotices + buildingOpen.length,
    openEnds: slopedBeams.reduce((n, b) => n + b.supports.filter((s) => s.kind === "new").length, 0),
  };
  const setReviewed = (v: boolean) => { setReviewedModel(v ? modelNow : null); if (!v) setApprovedModel(null); };
  // approved only when reviewed, checked and with every notice answered — whatever calls this
  const setApproved = (v: boolean) => setApprovedModel(v && review.done && review.validated && openNotices === 0 && !review.redesigning && !pending && review.openEnds === 0 ? modelNow : null);

  // the result's parts (RESULT_TABS), and the ways to a thing that is spoken of
  const [resultTab, setResultTab] = useState<(typeof RESULT_TABS)[number]>("review");
  const scrollTo = (id: string) => window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  const openTab = (k: (typeof RESULT_TABS)[number], id: string) => { setResultTab(k); scrollTo(id); };
  const showNotices = () => scrollTo("st-notices");
  const [editorAt, setEditorAt] = useState<EditorStart | null>(null);
  const openEditor = (at: EditorStart | null) => { setEditorAt(at); setTool("pick"); setEditorOpen(true); };
  /** the editor, on this element of the plan */
  const showInEditor = (id: string) => { openEditorFloor(""); openEditor({ panel: "notices", id }); };
  const checkOpen = listFails + (design?.geometry?.counts.review ?? 0) + (design?.validation?.counts.review ?? 0);

  const baseName = loaded?.name.replace(/\.[^.]+$/, "") ?? "plan";
  // what is taken down carries the design it was made from: in its name, and in the first row of a table
  const outName = revision ? `${baseName}-${revision}` : baseName;
  const bbsNotes = { arMark: outLang === "ar" ? arLabel : undefined, piles: drawingSet?.piles };
  const withRev = (csv: string) => (revision ? withRevision(csv, revision, new Date().toISOString().slice(0, 10)) : csv);

  /** The calculation report, built only from the engine's records (print → PDF). */
  const reportHtml = () =>
    !design || !loaded
      ? ""
      : buildCalcReport(
      design,
      inputs,
      {
        project: project.trim() || loaded.sheetTitle || baseName,
        engineer: engineer.trim() || undefined,
        date: new Date().toISOString().slice(0, 10),
        source: loaded.name,
        revision: revision || undefined,
      },
      {
        warnings: warnKinds.map(([k, ids]) => tOut(`st.warn.${k}`, { id: ids.join(outLang === "ar" ? "، " : ", ") })),
        assumptions: assumptions.map((a) => tOut(`st.assume.${a.key}`, { v: unitsText(String(a.value), outLang) })),
        foundation: drawingSet ?? undefined,
        ...(layout ? { names: reportNames(layout, design, inputs), columns: levels } : {}),
      },
      outLang,
    );
  /** The key this building is counted under (file name, walls, plan area). */
  // the whole file, so that another floor or another boxed area of it is the same project
  const projectKey = loaded && scan ? scanProjectKey(scan, loaded.drawing) : loaded ? projectKeyOfFile(loaded.name, raw?.drawing ?? loaded.drawing) : "";
  /** Final downloads go through the plan gate (sign-in, one project counted once). */
  const [pendingNote, setPendingNote] = useState(false);
  const guard = (run: () => void | Promise<void>) => {
    if (!loaded) return;
    // nothing is downloaded from a design that is not the one of the plan on screen
    if (pending || redesigning) { setPendingNote(true); return; }
    settleStamp();
    if (sampleRef.current) {
      void run();
      return;
    }
    void gate(projectKey, () => {
      // counted: from here a correction of these walls is the same project
      if (scan?.mm && scan.counted?.key !== projectKey) setScan({ ...scan, counted: { key: projectKey, walls: scan.walls, mm: scan.mm } });
      return run();
    });
  };

  const openReport = () => guard(openReportNow);
  const openReportNow = () => {
    if (!design || !loaded) return;
    const w = window.open("", "_blank");
    if (!w) {
      setError(t("st.sheets.popup"));
      return;
    }
    w.document.open();
    w.document.write(reportHtml());
    w.document.close();
  };

  /** Everything in one ZIP: drawings (DXF, PDF, SVG), calculations, schedules, the ETABS / SAP2000 model. */
  const downloadPackage = () => {
    if (!design || !loaded || !layout || !drawingSet || packing !== null) return;
    guard(downloadPackageNow);
  };
  const downloadPackageNow = async () => {
    if (!design || !loaded || !layout || !drawingSet || packing !== null) return;
    setPacking(0);
    try {
      // the columns storey by storey, then every floor's own beams and slabs, in one file
    const csv = [{ name: `${outName}-schedules.csv`, text: layout ? withRev(buildingSchedulesCsv(layout, design, inputs, levels, (k) => tOut(k), outLang)) : "" }];
      if (bbs) csv.push({ name: `${outName}-bar-schedule.csv`, text: withRev(barScheduleCsv(bbs, (k) => tOut(k), inputs.floors, checkStatus(design), bbsNotes)) });
      if (qualityCtx) csv.push({ name: `${outName}-quality-report.csv`, text: withRev(qualityCsv(runQuality(qualityCtx), (k) => tOut(k), outLang, drawingSet?.sheets.length ?? 0)) });
      const blob = await buildPackage({
        set: drawingSet,
        lang: outLang,
        baseName: outName,
        revision: revision || undefined,
        title: project.trim() || loaded.sheetTitle || baseName,
        reportHtml: reportHtml(),
        csv,
        layout,
        design,
        inputs,
        onProgress: (d, n) => setPacking(Math.round((d / n) * 100)),
      });
      // the engineer took the drawings: if they agreed, what they changed goes, as numbers only
      if (learn && auto) {
        const record = buildLearningRecord({ proposed: auto, final: layout, design, inputs, walls: loaded.walls, colMode: architectCols ? "architect" : colMode });
        if (!learningRecordProblem(record))
          void fetch(`${resolveApiBaseUrl()}/cad/learning`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(record), keepalive: true }).catch(() => undefined);
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${outName}-CLINKA-structural.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      setError(t("st.pack.error"));
    } finally {
      setPacking(null);
    }
  };

  /** what goes with a feedback message: the design's settings and checks (no drawing, no names) */
  const feedbackContext = [
    `page: structural assistant · stage ${stage} · lang ${lang}`,
    loaded ? `file type: ${loaded.name.split(".").pop()?.toLowerCase()} · walls ${loaded.walls.length}` : "no file",
    `code ${inputs.profile ?? "-"} · ${inputs.buildingType} · system ${inputs.system} · floors ${inputs.floors} · fcu ${inputs.fcu} · fy ${inputs.fy}`,
    layout ? `layout: ${layout.columns.length} columns · ${layout.beams.length} beams · ${layout.slabs.length} slabs` : "",
    design?.validation ? `checks: ${design.validation.counts.pass} pass · ${design.validation.counts.review} review · ${design.validation.counts.fail} fail` : "",
    design ? `warnings: ${[...new Set(design.warnings.map((w) => w.split(":")[0]))].join(", ") || "-"}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const steps: { id: Stage; label: string }[] = [
    { id: "upload", label: t("st.step.upload") },
    ...(raw ? [{ id: "sheet" as Stage, label: t("st.step.sheet") }] : scan ? [{ id: "scan" as Stage, label: t("st.step.scan") }] : []),
    { id: "inputs", label: t("st.step.inputs") },
    { id: "result", label: t("st.step.result") },
  ];
  const stageIndex = steps.findIndex((s) => s.id === stage);

  // the overlay goes once the result is on the page (a short moment more, so that it does not flash)
  useEffect(() => {
    if (!designing || stage !== "result") return;
    const id = window.setTimeout(() => setDesigning(false), 500);
    return () => window.clearTimeout(id);
  }, [designing, stage]);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {designing && <DesigningOverlay />}
      {pending && stage === "result" && !editorOpen && (
        <div role="status" className="fixed inset-x-0 bottom-0 z-[65] flex flex-wrap items-center justify-center gap-3 border-t border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950 shadow-[0_-6px_20px_rgba(0,0,0,.15)] dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-100">
          <span className="font-semibold">{t("st.pending.title")}</span>
          <span>{t(pendingNote ? "st.pending.download" : "st.pending.body")}</span>
          <Button size="sm" onClick={() => { applyEdits(); setPendingNote(false); }}>{t("st.pending.apply")}</Button>
        </div>
      )}
      {redesigning && !designing && (
        <div role="status" className="fixed bottom-6 start-1/2 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#0b3b3c] px-4 py-2 text-sm font-medium text-white shadow-xl rtl:translate-x-1/2">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-[#f0a35e]" />
          {t("st.designing.again")}
        </div>
      )}
      {/* hero */}
      <section className={cn("relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#062a2b] via-[#0b3b3c] to-[#12595a] px-6 text-white shadow-xl sm:px-8", stage === "result" ? "py-4" : "py-7")}>
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.12] [background-image:linear-gradient(rgba(255,255,255,.5)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.5)_1px,transparent_1px)] [background-size:32px_32px]" />
        <div aria-hidden className="pointer-events-none absolute -end-24 -top-24 h-72 w-72 rounded-full bg-[#c97a51]/30 blur-3xl" />
        {/* at the result the engineer is at work: the welcome gives its place to it */}
        <div className={cn("relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between", stage === "result" && "hidden")}>
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#f0b892]">
                CLINKA · {t("stplan.hero.kicker")}
              </span>
            </div>
            <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">{t("st.title")}</h1>
            <p className="mt-2 text-sm leading-relaxed text-teal-50/80 sm:text-base">{t("st.subtitle")}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row lg:flex-col lg:items-end">
            <div className="rounded-2xl border border-white/15 bg-white/10 px-4 py-3 backdrop-blur">
              {ent ? (
                <>
                  <p className="text-[11px] uppercase tracking-wider text-teal-100/70">{t(`stplan.plan.${ent.plan}`)}</p>
                  <p className="text-2xl font-bold">
                    {ent.remaining}
                    <span className="text-sm font-medium text-teal-100/70"> / {ent.quota} {t("stplan.hero.projectsLeft")}</span>
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[11px] uppercase tracking-wider text-teal-100/70">{t("stplan.plan.FREE")}</p>
                  <p className="text-sm font-semibold">{t("stplan.hero.freeNote")}</p>
                </>
              )}
            </div>
            <Link href="/structural/pricing" className="inline-flex items-center justify-center rounded-xl bg-[#c97a51] px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-[#c97a51]/30 transition hover:bg-[#b5683f]">
              {t("stplan.hero.plans")}
            </Link>
          </div>
        </div>
        <ol className={cn("relative flex flex-wrap items-center gap-2 text-sm", stage !== "result" && "mt-6 border-t border-white/10 pt-5")}>
          {steps.map((s, i) => (
            <li key={s.id} className="flex items-center gap-2">
              <span
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold",
                  i < stageIndex && "bg-emerald-400 text-emerald-950",
                  i === stageIndex && "bg-[#c97a51] text-white ring-4 ring-[#c97a51]/30",
                  i > stageIndex && "bg-white/10 text-teal-100/70",
                )}
              >
                {i < stageIndex ? "✓" : i + 1}
              </span>
              <span className={cn(i === stageIndex ? "font-semibold text-white" : "text-teal-100/70")}>{s.label}</span>
              {i < steps.length - 1 && <span className="mx-1 h-px w-6 bg-white/20" />}
            </li>
          ))}
        </ol>
      </section>

      <div className="rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        <p>⚠️ {t("st.disclaimer")}</p>
      </div>

      {rateAsk && <StructuralRating context={feedbackContext} onClose={() => setRateAsk(false)} />}
      {dialog && <GateDialog kind={dialog} ent={ent} onClose={closeDialog} onConfirm={confirmCount} />}
      {editorOpen && stage === "result" && loaded && layout && design && (
        <EditorWorkspace
          start={editorAt}
          notices={notices}
          drawing={loaded.drawing}
          backdrop={backdrop}
          walls={loaded.walls}
          layout={layout}
          design={design}
          inputs={inputs}
          title={project.trim() || baseName}
          floorTitle={loaded.sheetTitle || t("st.sheet.untitled", { n: 1 })}
          floors={editorFloors}
          floor={editFloor}
          onFloor={openEditorFloor}
          allFloors={allFloors}
          onAllFloors={setAllFloors}
          columnTops={edits.columnTops}
          onColumnTop={(at, top) => edit((e) => setColumnTop(e, at, top))}
          tool={tool}
          onTool={setTool}
          onToggleColumn={toggleColumn}
          onMoveGrid={moveGrid}
          onToggleBeam={toggleBeam}
          onCycleSystem={cycleSystem}
          onAddAxis={(axis, pos) => { placeAxis(axis, pos); setTool("pick"); }}
          onDeleteAxis={(axis, index) => { removeAxis(axis, index); setTool("pick"); }}
          slopedBeams={slopedBeams}
          footings={drawingSet?.footings}
          raft={drawingSet?.raft ?? null}
          canUndo={history.length > 0}
          canRedo={future.length > 0}
          onUndo={undo}
          onRedo={redo}
          redesigning={redesigning}
          pending={pending}
          preview={editFloor ? previewFloor : previewLayout}
          onApply={() => { applyEdits(); setPendingNote(false); }}
          autoOn={autoOn}
          onAuto={(v) => setAutoApply(v)}
          lastDesignMs={lastDesignMs}
          review={review}
          onReviewed={setReviewed}
          onApproved={setApproved}
          free={freeOn(edits, editFloor, !editFloor || designPlanOn(inputs.floors, otherFloors, Number(editFloor)))}
          columns={edits.free?.columns ?? []}
          onDrawBeam={drawBeam}
          onDrawColumn={drawColumn}
          onDrawOpening={drawOpening}
          onDrawCut={drawCut}
          onUpdateFreeBeam={updateFreeBeam}
          onUpdateFreeColumn={updateFreeColumn}
          onUpdateFreeOpening={updateFreeOpening}
          onUpdateCut={updateCut}
          onDrawSlab={drawSlab}
          onUpdateSlab={updateSlab}
          liftCores={edits.free?.cores}
          onLiftCore={sayLiftCore}
          onDelete={deleteOps}
          onClose={() => { if (pending) applyEdits(); setEditorOpen(false); openEditorFloor(""); setTool("select"); }}
        />
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
          {error}
        </div>
      )}

      {restoring && <div role="status" className="rounded-xl border border-teal-300 bg-teal-50 px-4 py-3 text-sm font-semibold text-teal-900 dark:border-teal-500/40 dark:bg-teal-500/10 dark:text-teal-100">{t("st.recent.opening")}</div>}
      {stage === "result" && revision && <p className="text-xs text-slate-500" data-testid="design-revision">{t("st.rev.now", { id: revision })}</p>}
      {stage !== "upload" && savedAt !== null && (
        <p role="status" className={cn("text-xs", savedAt === "failed" || savedAt === "newer" ? "font-semibold text-rose-700 dark:text-rose-300" : "text-slate-500")}>
          {savedAt === "newer" ? <>{t("st.recent.newer")} <button type="button" className="underline" onClick={() => { const id = seenRef.current?.id; if (id) void openSaved(id); }}>{t("st.recent.newer.open")}</button></> : savedAt === "failed" ? t("st.recent.failed") : t("st.recent.saved", { at: new Date(savedAt).toLocaleTimeString(lang === "ar" ? "ar-EG" : "en-GB") })}
          {accountCopy && <span data-testid="account-copy" className={accountCopy === "kept" ? undefined : "font-semibold text-rose-700 dark:text-rose-300"}> · {t(`st.acc.state.${accountCopy}`)}</span>}
        </p>
      )}

      {cameTo && stage === "result" && (
        <div role="status" data-testid="came-to-another" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
          <span>{t("st.recent.changed", { was: cameTo.was.revision, now: cameTo.now.revision, c0: cameTo.was.concrete, c1: cameTo.now.concrete, s0: cameTo.was.steel, s1: cameTo.now.steel })}</span>
          <Button size="sm" variant="secondary" onClick={() => { resultRef.current = ""; setCameTo(null); /* read: this result is the project's from now on */ }}>{t("st.recent.changed.ok")}</Button>
        </div>
      )}

      {/* 1. upload */}
      {stage === "upload" && (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="lg:col-span-3"><UploadRequirements /></div>
          <RecentProjects onOpen={(id, brought) => void openSaved(id, brought)} busy={busy || restoring} />
          <Card
            className={cn(
              "flex flex-col items-center justify-center gap-4 border-2 border-dashed p-10 text-center lg:col-span-2",
              dragOver && "border-[#c97a51] bg-[#c97a51]/5",
            )}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void onFiles([...e.dataTransfer.files]);
            }}
          >
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-teal/10 text-brand-teal dark:text-electric-300">
              <IconUpload width={30} height={30} />
            </div>
            <div>
              <h2 className="text-xl font-bold">{t("st.upload.title")}</h2>
              <p className="mt-1 text-sm text-slate-500">{t("st.upload.hint")}</p>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".dxf,.dwg,.ifc,.rvt,.pdf,.png,.jpg,.jpeg,.webp"
              multiple
              className="hidden"
              onChange={(e) => {
                void onFiles([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="lg" onClick={() => fileRef.current?.click()} disabled={busy} icon={<IconFile width={18} height={18} />}>
                {busy ? t("st.upload.reading") : t("st.upload.choose")}
              </Button>
              <Button size="lg" variant="outline" onClick={() => { startNew(); sampleRef.current = true; setSampleLoaded(true); load("sample-villa.dxf", sampleVillaDxf()); }} icon={<IconLayers width={18} height={18} />}>
                {t("st.upload.sample")}
              </Button>
            </div>
            <p className="text-xs text-slate-400">{t("st.upload.drop")}</p>
          </Card>

          <div className="space-y-5">
            <Card className="p-5">
              <ul className="space-y-2.5 text-sm">
                {[
                  { k: "st.fmt.dxf", ok: true },
                  { k: "st.fmt.dwg", ok: true },
                  { k: "st.fmt.revit", ok: false },
                  { k: "st.fmt.pdf", ok: true },
                  { k: "st.fmt.scan", ok: true },
                ].map((f) => (
                  <li key={f.k} className="flex items-start gap-2">
                    <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", f.ok ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-600")} />
                    <span className={f.ok ? "" : "text-slate-400"}>{t(f.k)}</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-5">
              <h3 className="font-semibold">{t("st.tips.title")}</h3>
              <ul className="mt-2 list-disc space-y-1.5 ps-5 text-sm text-slate-600 dark:text-slate-400">
                <li>{t("st.tips.1")}</li>
                <li>{t("st.tips.2")}</li>
                <li>{t("st.tips.3")}</li>
                <li>{t("st.tips.4")}</li>
              </ul>
            </Card>
            <Card className="border-[#c97a51]/40 bg-[#c97a51]/5 p-5">
              <h3 className="font-semibold text-[#a85f3a] dark:text-[#e3a07c]">{t("stplan.once.title")}</h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t("stplan.once.body")}</p>
              <ul className="mt-2 list-disc space-y-1.5 ps-5 text-sm text-slate-600 dark:text-slate-400">
                <li>{t("stplan.once.1")}</li>
                <li>{t("stplan.once.2")}</li>
                <li>{t("stplan.once.3")}</li>
              </ul>
            </Card>
          </div>
        </div>
      )}

      {/* 1b. a scanned sheet: drawn over by the engineer */}
      {stage === "scan" && scan && (
        <ScanStep
          key={scan.hash}
          scan={scan}
          onChange={setScan}
          onContinue={traceDone}
          onLeave={leaveProject}
          busy={busy}
          pages={scanPdf ? { n: scanPdf.n, at: scanPdf.at } : null}
          onPage={(at) => {
            if (!scanPdf) return;
            setBusy(true);
            loadScannedPage(scanPdf.file, at).then((s) => { openScan(s); setScanPdf({ ...scanPdf, at }); }, () => setError(t("st.err.pdfRead"))).finally(() => setBusy(false));
          }}
        />
      )}

      {/* 1b. pick the floor sheet */}
      {stage === "sheet" && raw && (
        <Card className="p-6">
          <h2 className="text-xl font-bold">{t("st.sheet.title")}</h2>
          <p className="mt-1 text-sm text-slate-500">{t("st.sheet.subtitle", { n: raw.sheets.length })}</p>
          {(() => {
            const n = (r: SheetRole) => sheetInfos.filter((s) => roleOf(s.sheet) === r).length;
            const unsure = sheetInfos.filter((s) => !s.sure && roleOverride[s.sheet] === undefined).length;
            return (
              <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                {(["plan", "elevation", "section", "other"] as const).map((r) => (
                  <span key={r} className="rounded-full bg-slate-100 px-3 py-1 dark:bg-slate-800">
                    {t(`st.sheet.role.${r}`)}: <b>{n(r)}</b>
                  </span>
                ))}
                {unsure > 0 && (
                  <span className="rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
                    ⚠️ {t("st.sheet.unsure", { n: unsure })}
                  </span>
                )}
              </div>
            );
          })()}
          {raw && projects.length >= 2 && (
            <div role="status" className="mt-4 rounded-xl border border-violet-300 bg-violet-50 p-4 text-sm text-violet-950 dark:border-violet-700/60 dark:bg-violet-500/10 dark:text-violet-100">
              <p className="font-semibold">{t("st.proj.title", { n: projects.length })}</p>
              <p className="mt-1">{t("st.proj.text")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {projects.map((g, k) => (
                  <Button
                    key={k}
                    variant="outline"
                    onClick={() =>
                      setRoleOverride((o) => {
                        const next = { ...o };
                        raw.sheets.forEach((_, i) => { if (g.sheets.includes(i)) delete next[i]; else next[i] = "other"; });
                        return next;
                      })
                    }
                  >
                    <span dir="auto">{g.name || t("st.proj.unnamed", { n: k + 1 })}</span>&nbsp;({t("st.proj.sheets", { n: g.sheets.length })})
                  </Button>
                ))}
                <Button variant="ghost" onClick={() => setRoleOverride({})}>{t("st.proj.one")}</Button>
              </div>
            </div>
          )}
          {buildings.length >= 2 && (
            <div role="status" className="mt-4 rounded-xl border border-violet-300 bg-violet-50 p-4 text-sm text-violet-950 dark:border-violet-700/60 dark:bg-violet-500/10 dark:text-violet-100">
              <p className="font-semibold">{t("st.bld.title", { n: buildings.length })}</p>
              <p className="mt-1">{t("st.bld.text")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {buildings.map((g, k) => (
                  <Button
                    key={g.join()}
                    variant={refSheet !== null && g.includes(refSheet) ? "primary" : "outline"}
                    onClick={() => {
                      const out = planSheets.filter((i) => !g.includes(i));
                      setRoleOverride((o) => ({ ...o, ...Object.fromEntries(out.map((i) => [i, "other" as SheetRole])) }));
                      setSetAside(out);
                    }}
                  >
                    {t("st.bld.pick", { k: k + 1, n: g.length })}
                  </Button>
                ))}
                <Button variant="ghost" onClick={() => setOnePlanSet(true)}>{t("st.bld.one")}</Button>
              </div>
            </div>
          )}
          {setAside.length > 0 && buildings.length < 2 && (
            <p role="status" className="mt-4 text-sm">
              {t("st.bld.aside", { n: setAside.length })}{" "}
              <button
                type="button"
                className="font-semibold underline"
                onClick={() => {
                  setRoleOverride((o) => Object.fromEntries(Object.entries(o).filter(([i, r]) => !(r === "other" && setAside.includes(+i)))));
                  setSetAside([]);
                }}
              >
                {t("st.bld.back")}
              </button>
            </p>
          )}
          {aiOn && (
            <AiReadingPanel what="sheets" className="mt-5" state={aiSheets} count={aiSheetDiffers.length} onAsk={askAiSheets} onApply={applyAiSheets} applied={aiSheetsApplied} />
          )}
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {raw.sheets.map((s, i) => {
              const info = sheetInfos[i];
              const role = roleOf(i);
              const doubt = info && !info.sure && roleOverride[i] === undefined;
              const isRef = refSheet === i, group = buildings.findIndex((g) => g.includes(i));
              return (
                <div
                  key={s.id}
                  className={cn(
                    "overflow-hidden rounded-xl border text-start transition",
                    isRef ? "border-brand-teal ring-2 ring-brand-teal/30" : doubt ? "border-amber-400" : "border-slate-200 dark:border-slate-700",
                    role === "other" && "opacity-70",
                  )}
                >
                  <SheetThumb drawing={raw.drawing} sheet={s} />
                  <div className="space-y-2 border-t border-slate-200 px-3 py-2.5 dark:border-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold" dir="auto">
                        {s.title || t("st.sheet.untitled", { n: s.id + 1 })}
                      </span>
                      {group >= 0 && <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-900 dark:bg-violet-500/20 dark:text-violet-100">{t("st.bld.badge", { k: group + 1 })}</span>}
                      {doubt && !s.manual && <span className="shrink-0 text-[11px] font-semibold text-amber-700 dark:text-amber-300">{t("st.sheet.check")}</span>}
                      {s.manual && (
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-full bg-brand-teal/10 px-2 py-0.5 text-[11px] font-semibold text-brand-teal dark:text-electric-300">{t("st.sheet.manual.badge")}</span>
                          <button type="button" className="text-xs text-rose-600 underline" onClick={() => removeManualSheet(i)}>{t("st.sheet.manual.remove")}</button>
                        </span>
                      )}
                    </div>
                    {s.manual && <p className="text-[11px] text-slate-500">{t("st.sheet.manual.auto")}</p>}
                    <div className="flex flex-wrap gap-1" role="group" aria-label={t("st.sheet.roleLabel")}>
                      {(["plan", "elevation", "section", "other"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          aria-pressed={role === r}
                          onClick={() => setRoleOverride((o) => ({ ...o, [i]: r }))}
                          className={cn(
                            "rounded-md border px-2 py-1 text-xs font-medium",
                            role === r
                              ? "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950"
                              : "border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800",
                          )}
                        >
                          {t(`st.sheet.role.${r}`)}
                        </button>
                      ))}
                    </div>
                    {(() => {
                      const a = aiSheetAnswers.find((x) => x.id === i);
                      return a ? (
                        <p className="text-[11px] text-violet-700 dark:text-violet-300">
                          {t("st.ai.says")} <b>{t(`st.ai.kind.${a.kind}`)}</b> · {t(`st.ai.conf.${a.confidence}`)} — <span dir="auto">{a.why}</span>
                        </p>
                      ) : null;
                    })()}
                    {role === "plan" && (
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <input type="radio" name="ref-floor" checked={isRef} onChange={() => setRefPick(i)} />
                        <span>{t("st.sheet.ref")}</span>
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* the platform split the file wrongly: the engineer draws the sheet himself */}
          <div id="manual-sheet" className="mt-5 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            {picking ? (
              <AreaPicker
                drawing={raw.drawing}
                boxes={raw.sheets}
                how={t("st.sheet.manual.how")}
                useLabel={t("st.sheet.manual.use")}
                onPick={(area) => { setPicking(false); addManualSheet(area); }}
                onCancel={() => setPicking(false)}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm">
                  <span className="block font-semibold">{t("st.sheet.manual.title")}</span>
                  <span className="block text-xs text-slate-500">{t("st.sheet.manual.hint")}</span>
                </span>
                <Button size="sm" variant="secondary" onClick={() => setPicking(true)}>
                  {t("st.sheet.manual.draw")}
                </Button>
              </div>
            )}
          </div>

          {levelHint && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-teal/30 bg-brand-teal/5 p-4 text-sm">
              <span>
                <span className="block font-semibold">{t("st.sheet.levels.title", { n: levelHint.storeys, h: levelHint.height.toFixed(2) })}</span>
                <span className="block text-xs text-slate-500" dir="ltr">{levelHint.levels.map((v) => (v >= 0 ? "+" : "") + v.toFixed(2)).join("  ·  ")}</span>
                {levelHint.roofRooms !== undefined && <span className="block text-xs text-slate-500">{t("st.sheet.levels.roofRooms", { l: levelHint.roofRooms.toFixed(2) })}</span>}
                <span className="block text-xs text-slate-500">{t("st.sheet.levels.note")}</span>
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setInputs((s) => ({
                    ...s,
                    floors: levelHint.storeys,
                    floorHeight: Math.round(levelHint.height * 1000),
                    groundHeight: Math.round(levelHint.groundHeight * 1000),
                    // storeys that differ by more than 5 cm keep their own heights
                    storeyHeights: levelHint.heights.some((v) => Math.abs(v - levelHint.heights[0]) > 0.05 && Math.abs(v - levelHint.height) > 0.05) ? levelHint.heights.map((v) => Math.round(v * 1000)) : undefined,
                  }))
                }
              >
                {inputs.floors === levelHint.storeys && inputs.floorHeight === Math.round(levelHint.height * 1000) ? `✓ ${t("st.sheet.levels.used")}` : t("st.sheet.levels.use")}
              </Button>
            </div>
          )}

          <p className="mt-4 text-xs text-slate-500">{t("st.sheet.how")}</p>
          {planSheets.length === 0 && <p className="mt-3 text-sm font-semibold text-rose-600">{t("st.sheet.noPlan")}</p>}
          {buildings.length >= 2 && <p className="mt-3 text-sm font-semibold text-violet-800 dark:text-violet-200">{t("st.bld.wait")}</p>}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <Button variant="ghost" onClick={leaveProject}>
              {t("st.back")}
            </Button>
            <Button size="lg" onClick={confirmSheets} disabled={refSheet === null || buildings.length >= 2}>
              {t("st.sheet.continue", { n: planSheets.length })}
            </Button>
          </div>
        </Card>
      )}

      {/* 2. design inputs */}
      {stage === "inputs" && loaded && (
        <Card className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">{t("st.in.title")}</h2>
              <p className="text-sm text-slate-500">{t("st.in.subtitle")}</p>
            </div>
            <p className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300" dir="auto">
              {loaded.sheetTitle ? `${loaded.sheetTitle} — ` : `${loaded.name} — `}
              {t("st.read.summary", {
                walls: loaded.walls.length,
                doors: loaded.doors.length,
                // (the unit itself: a drawing not at its size is a unit times a factor, and the factor is said in the card below)
                  unit: (() => { const u = Math.round((loaded.drawing.unitScale / (loaded.drawing.drawnScale ?? 1)) * 1000) / 1000; return UNIT_NAMES[u] ?? UNIT_NAMES[loaded.drawing.unitScale] ?? `×${loaded.drawing.unitScale}`; })(),
              })}{" "}
              {!!loaded.windows && `${t("st.read.windows", { n: loaded.windows })} `}
              {!!shapeWindows && `${t("st.read.windowShapes", { n: shapeWindows })} `}
              {loaded.drawing.unitSource === "guessed" && t("st.read.guessed")}
            </p>
          </div>

          {fileCheck && (
            <div className="mt-5">
              <PreCheckCard check={fileCheck} onChangeSheet={reviewSheets} />
            </div>
          )}

          {floors.length >= 2 && (
            <div className="mt-5">
              <BuildingFloorsCard floors={floors} designIndex={designFloor} through={null} plantedAck={false} onPlantedAck={() => undefined} />
            </div>
          )}

          {(storeysRead || scaleRead) && (
            <div className="mt-5">
              <BuildingConfirmCard scale={scaleRead} onScale={sayScale} read={buildingRead} open={buildingOpen} asked={buildingAsked} inputs={inputs} setInputs={setInputs} onStartFrom={startFrom} designKind={floors[designFloor]?.kind ?? null}
                yard={yardRead ? { t: yardRead.t, depth: yardRead.yard, ramp: !!yardRead.ramp, bridges: yardRead.bridges?.length ?? 0 } : null}
                // (the lowest storey is one of the building's: said or not, it is counted — a storey was missing without it)
                onYard={(on) => setInputs((s) => (on ? (yardRead ? withSite({ ...s, basementSaid: true, basement: s.basement ?? { height: (storeysRead ? basementHeight(storeysRead) : null) ?? 3000, groundLive: 4, water: false } }, yardRead, floors.some((f) => f.kind === "roof"), siteLevels) : s) : withoutSite(s)))} />
            </div>
          )}

          {scan && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-teal/30 bg-brand-teal/5 p-4 text-sm">
              <span>{t("st.scan.from")}</span>
              <Button variant="ghost" onClick={() => setStage("scan")}>{t("st.scan.again")}</Button>
            </div>
          )}

          {raw && raw.sheets.length > 1 && (
            <div
              className={`mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
                !autoPick || autoPick.confident
                  ? "border-brand-teal/30 bg-brand-teal/5"
                  : "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30"
              }`}
            >
              <span className="text-sm">
                <span className="block font-semibold" dir="auto">
                  {t("st.auto.picked", { title: loaded.sheetTitle || t("st.auto.untitled"), n: raw.sheets.length, p: planSheets.length })}
                </span>
                <span className="block text-xs text-slate-500">{t(autoPick ? `st.auto.why.${autoPick.reason}` : "st.auto.why.engineer")}</span>
              </span>
              <Button variant="ghost" onClick={() => setStage("sheet")}>
                {t("st.auto.change")}
              </Button>
            </div>
          )}

          {/* a PDF has no units: the scale it was plotted at, guessed from the walls, and the engineer can change it */}
          {pdf && (
            <div className={cn("mt-5 rounded-xl border p-4", pdf.sure ? "border-emerald-500/40 bg-emerald-500/5" : "border-amber-500/40 bg-amber-500/5")}>
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold">
                  {pdf.sure ? "✓ " : ""}
                  {t(`st.pdf.from.${pdf.how}`, { s: pdf.scale })}
                </span>
                {!pdfScaleOpen && (
                  <button type="button" className="text-sm text-teal-700 underline dark:text-teal-300" onClick={() => setPdfScaleOpen(true)}>
                    {t("st.pdf.change")}
                  </button>
                )}
              </span>
              {pdf.against && pdf.title && pdf.how !== "user" && <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300" data-testid="pdf-against">{t("st.pdf.doorsDiffer", { t: pdf.title, s: pdf.against })}</span>}
                {!pdf.against && pdf.title && pdf.title !== pdf.scale && pdf.how !== "user" && (
                <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">{t("st.pdf.titleDiffers", { t: pdf.title, s: pdf.scale })}</span>
              )}
              {pdfScaleOpen && <span className="mb-2 mt-1 block text-xs text-slate-500">{t("st.pdf.hint")}</span>}
              {pdfScaleOpen && <span className="flex flex-wrap gap-2">
                {[...new Set([20, 25, 50, 75, 100, 125, 200, pdf.scale])].sort((a, b) => a - b).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setPdfScale(s)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-sm",
                      pdf.scale === s
                        ? "border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200"
                        : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300",
                    )}
                  >
                    1:{s}
                  </button>
                ))}
              </span>}
              <PdfSize scale={pdf.scale} {...sizeOf(loaded.walls)} onScale={setPdfScale} />
            </div>
          )}

          {/* the plan being designed is not named the typical floor: say what that means */}
          {isSpecialFloor(loaded.sheetTitle || loaded.name) && (
            <div className="mt-5 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
              <span className="block font-semibold">{t("st.notTypical.title", { f: loaded.sheetTitle || fileTitle(loaded.name) })}</span>
              <span className="block text-xs text-slate-500">{t("st.notTypical.hint")}</span>
            </div>
          )}

          {/* several files: each with its floor name and, for a PDF, its scale */}
          {files && (
            <div className="mt-5 rounded-xl border border-slate-200 p-4 text-sm dark:border-slate-800">
              <span className="mb-2 block font-semibold">{t("st.files.title", { n: files.length })}</span>
              <ul className="space-y-2">
                {files.map((x, i) => (
                  <li key={x.name} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">{fileTitle(x.name)}</span>
                      {x.pdf && (
                        <span className={cn("ms-2 text-xs", x.pdf.sure ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                          {x.pdf.sure ? "✓ " : "⚠ "}
                          {t(`st.pdf.from.${x.pdf.how}`, { s: x.pdf.scale })}
                        </span>
                      )}
                    </span>
                    {x.pdf && (
                      <select
                        className="rounded-md border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-slate-700"
                        value={x.pdf.scale}
                        onChange={(e) => setFileScale(i, Number(e.target.value))}
                      >
                        {[...new Set([20, 25, 50, 75, 100, 125, 150, 200, 250, x.pdf.scale])].sort((a, b) => a - b).map((s) => (
                          <option key={s} value={s}>
                            1:{s}
                          </option>
                        ))}
                      </select>
                    )}
                    {x.pdf && <PdfSize scale={x.pdf.scale} {...fileSizes[i]} onScale={(s) => setFileScale(i, s)} />}
                  </li>
                ))}
              </ul>
              <span className="mt-2 block text-xs text-slate-500">{t("st.files.hint")}</span>
            </div>
          )}

          {loaded?.drawing.leveledBy !== undefined && (
            <p role="status" className="mt-5 rounded-xl border border-sky-300 bg-sky-50 p-4 text-sm text-sky-950 dark:border-sky-700/60 dark:bg-sky-500/10 dark:text-sky-100">
              {t("st.leveled", { a: loaded?.drawing.leveledBy ?? 0 })}
            </p>
          )}
          <ReadingReview floors={reviewFloors} active={reviewTab} onActive={setReviewTab} answers={answers} onAnswer={answerReading} floorsAsk={floorsAsk} plansAsk={plansAsk} onPlans={answerPlans} />
          {loaded && wings.length > 0 && (
            <div role="status" className="mt-5 rounded-xl border border-violet-300 bg-violet-50 p-4 text-sm text-violet-950 dark:border-violet-700/60 dark:bg-violet-500/10 dark:text-violet-100">
              <p className="font-semibold">{t("st.wings.title", { n: wings.length })}</p>
              <p className="mt-1">{t("st.wings.text")}</p>
              <ul className="mt-2 list-disc ps-5">
                {wings.map((w, k) => (
                  <li key={k}>{t("st.wings.item", { a: Math.abs(w.angle), area: Math.round(w.area), walls: w.walls })}</li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => pickSheet(loaded.name, withoutWings(loaded.drawing, wings), `${loaded.sheetTitle} — ${t("st.wings.mainName")}`)}>{t("st.wings.designMain")}</Button>
                {wings.map((w, k) => (
                  <Button key={k} variant="outline" onClick={() => pickSheet(loaded.name, wingDrawing(loaded.drawing, w), `${loaded.sheetTitle} — ${t("st.wings.wingName", { a: Math.abs(w.angle) })}`)}>
                    {t("st.wings.designWing", { a: Math.abs(w.angle) })}
                  </Button>
                ))}
              </div>
              <p className="mt-2 text-xs">{t("st.wings.note")}</p>
            </div>
          )}
          {base && <LayersCard drawing={base.whole} roles={layerRoles} onChange={changeLayerRoles} onReset={() => changeLayerRoles({})} />}
          {aiOn && base && (doubtLayers.length > 0 || aiLayers.status === "done") && (
            <AiReadingPanel
              what="layers"
              className="mt-3"
              state={aiLayers}
              count={aiLayerDiffers.length}
              onAsk={askAiLayers}
              onApply={applyAiLayers}
              applied={aiLayersApplied}
              details={aiLayerAnswers.map((a) => `${a.name}: ${t(`st.layers.role.${a.role}`)} · ${t(`st.ai.conf.${a.confidence}`)} — ${a.why}`)}
            />
          )}

          {doubt && (
            <div
              id="plan-doubt"
              role="alert"
              className={cn(
                "mt-5 rounded-xl border p-4 text-sm",
                doubt === "no-doors"
                  ? "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"
                  : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100",
              )}
            >
              <p className="font-bold">{doubt === "no-doors" ? "⚠️" : "⛔"} {t(`st.doubt.${doubt}.title`)}</p>
              <p className="mt-1">{t(`st.doubt.${doubt}.body`)}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" onClick={reviewSheets}>
                  {t("st.auto.change")}
                </Button>
              </div>
              {doubt !== "no-doors" && (
                <label className="mt-3 flex cursor-pointer items-start gap-2 font-semibold">
                  <input type="checkbox" className="mt-1" checked={planAck} onChange={(e) => setPlanAck(e.target.checked)} />
                  <span>{t("st.doubt.ack")}</span>
                </label>
              )}
            </div>
          )}

          {/* The sheets are chosen on the sheets step. A file of several sheets has the "picked" bar above to go back
              to it, and a doubted plan has its alert; a one-sheet file has neither, so it gets one quiet link. */}
          {!(raw && raw.sheets.length > 1) && !doubt && (
            <p className="mt-3 text-xs text-slate-500">
              <button type="button" className="underline underline-offset-2 hover:text-slate-800 dark:hover:text-slate-200" onClick={reviewSheets}>
                {t("st.plan.review.link")}
              </button>
            </p>
          )}

          {drawnCols.length >= 4 && (
            <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-brand-teal/30 bg-brand-teal/5 p-4">
              <input type="checkbox" className="mt-1" checked={useArch} onChange={(e) => setUseArch(e.target.checked)} />
              <span>
                <span className="block text-sm font-semibold">{t("st.in.archCols", { n: drawnCols.length })}</span>
                <span className="block text-xs text-slate-500">{t(loaded.partColumns ? "st.in.archColsPart" : "st.in.archColsHint")}</span>
              </span>
            </label>
          )}

          {loaded.asRead && (
            <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
              <input
                type="checkbox"
                className="mt-1"
                checked={!!loaded.fence}
                onChange={() => {
                  // the engineer says it is no fence, or that it is one after all
                  const read = loaded.asRead!;
                  const plot = loaded.fence ? null : lessFence(read, loaded.archColumns.map((c) => c.at));
                  setLoaded({ ...(asLoaded ?? loaded), fence: undefined, ...read, ...(plot ?? {}) });
                }}
              />
              <span>
                <span className="block text-sm font-semibold">{t("st.in.fence")}</span>
                <span className="block text-xs text-slate-500">{t("st.in.fenceHint")}</span>
              </span>
            </label>
          )}

          <DesignQuestions
            inputs={inputs}
            setInputs={setInputs}
            heightNote={stairNote}
            basementDrawn={!!storeysRead?.basement}
            extra={
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label={t("st.in.project")} value={project} onChange={setProject} placeholder={loaded.sheetTitle || baseName} />
                <TextField label={t("st.in.engineer")} value={engineer} onChange={setEngineer} />
              </div>
            }
          />

          {stillMissing.length > 0 && (
            <div role="alert" className="mt-6 rounded-2xl border border-red-300 bg-red-50 p-5 dark:border-red-900 dark:bg-red-950/40">
              <p className="font-bold text-red-700 dark:text-red-300">{t("st.gate.title", { n: stillMissing.length })}</p>
              <ol className="mt-3 list-decimal space-y-2 ps-5 text-sm">
                {stillMissing.map((m) => (
                  <li key={m.key}>
                    <button
                      type="button"
                      className="text-start underline decoration-dotted hover:text-red-700 dark:hover:text-red-300"
                      onClick={() => document.getElementById(`q-${m.key}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                    >
                      {t(`st.gate.${m.key}`)}
                    </button>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">{t("st.gate.why")}</p>
            </div>
          )}

          <div className="mt-6 flex flex-wrap justify-between gap-2">
            <Button variant="ghost" onClick={() => setStage(raw ? "sheet" : "upload")}>
              {t("st.back")}
            </Button>
            <span className="flex flex-wrap items-center gap-3">
              {readingOpen > 0 && (
                <button type="button" className="text-sm text-amber-700 underline underline-offset-2 dark:text-amber-300" onClick={() => document.getElementById("reading-review")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                  {t("st.chk.beforeRun", { n: readingOpen })}
                </button>
              )}
              <Button size="lg" onClick={run}>
                {t("st.in.run")}
              </Button>
            </span>
          </div>
        </Card>
      )}

      {/* 3. result */}
      {stage === "result" && loaded && layout && design && (
        <>
          <Card className="flex flex-wrap items-baseline gap-x-6 gap-y-2 px-4 py-3">
            <Stat label={t("st.res.columns")} value={String(design.columns.length)} />
            <Stat label={t("st.res.beams")} value={String(builtFloors.reduce((s, f) => s + f.slabs.length * f.design.beams.length, 0))} />
            <Stat label={t("st.res.slabs")} value={String(builtFloors.reduce((s, f) => s + f.slabs.length * f.design.slabs.length, 0))} />
            <Stat label={t("st.res.slabT")} value={[...new Set(builtFloors.flatMap((f) => f.design.slabs.map((s) => s.thickness)))].sort((a, b) => a - b).join(" / ") || String(design.slabThickness)} unit={t("st.unit.mm")} />
            <Stat label={t("st.res.concrete")} value={String(drawingSet?.quantities.rc ?? design.quantities.concrete)} unit={t("st.unit.m3")} />
            <Stat label={t("st.res.steel")} value={bbs ? (bbs.totalKg / 1000).toFixed(1) : String(design.quantities.steel)} unit={t("st.unit.t")} />
          </Card>

          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {(["layout", "slab"] as CanvasMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm font-medium transition",
                      mode === m ? "bg-white shadow-sm dark:bg-slate-900" : "text-slate-500",
                    )}
                  >
                    {t(`st.view.${m}`)}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                  <input type="checkbox" checked={showArch} onChange={(e) => setShowArch(e.target.checked)} />
                  {t("st.view.arch")}
                </label>
                {edited && (
                  <Button size="sm" variant="ghost" onClick={() => setEdits(NO_EDITS)}>
                    {t("st.edit.reset")}
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => setStage("inputs")}>
                  {t("st.editInputs")}
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3 text-sm dark:border-slate-800">
              <span className="font-semibold">{t("st.fl.pick")}</span>
              {[{ id: "", label: t("st.fl.pick.edit") }, ...builtFloors.map((f) => ({ id: floorId(f), label: lang === "ar" ? f.title.ar : f.title.en }))].map((o) => (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={o.id === (shownFloor ? planFloor : "")}
                  onClick={() => setPlanFloor(o.id)}
                  className={cn(
                    "rounded-full border px-3 py-1",
                    o.id === (shownFloor ? planFloor : "")
                      ? "border-teal-600 bg-teal-50 font-semibold text-teal-800 dark:bg-teal-950 dark:text-teal-200"
                      : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300",
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {otherFloors.filter((o, k) => o.hall && otherFloors.findIndex((q) => q.sheet === o.sheet) === k).map((o) => (
              <div key={o.sheet} role="status" className="flex flex-wrap items-center gap-3 border-b border-amber-500/30 bg-amber-500/5 px-4 py-2 text-sm">
                <span>{t(hallSlab[o.sheet] ? "st.hall.slab" : "st.hall.open", { f: o.title, w: (o.hall!.w / 1000).toFixed(1), h: (o.hall!.h / 1000).toFixed(1) })}</span>
                <button type="button" onClick={() => setHallSlab((s) => ({ ...s, [o.sheet]: !s[o.sheet] }))} className="rounded-full border border-teal-600 px-3 py-1 text-teal-800 dark:text-teal-200">
                  {t(hallSlab[o.sheet] ? "st.hall.setOpen" : "st.hall.setSlab")}
                </button>
              </div>
            ))}
            <p className={cn("border-b border-slate-200 px-4 py-2 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300", shownFloor && "hidden")}>
              {(() => {
                const own = builtFloors.filter((f) => f.kind === "typical" || f.layout === layout || (f.kind === "roof" && f.other === undefined && !design.roof?.layout));
                const names = own.map((f) => (lang === "ar" ? f.title.ar : f.title.en)).join(lang === "ar" ? "، " : ", ");
                return own.some((f) => f.kind !== "roof") || builtFloors.length === 1 ? t("st.fl.canvas", { f: names }) : names ? t("st.fl.canvasOnly", { f: names }) : t("st.fl.canvasNone");
              })()}
            </p>
            {!shownFloor && mode === "layout" && architectCols && holesToFill >= 4 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-amber-500/30 bg-amber-500/5 px-4 py-2 text-sm">
                <span>{t(fillHoles ? "st.fill.on" : "st.fill.offer", { a: drawnCols.length, n: holesToFill })}</span>
                <button
                  type="button"
                  onClick={() => {
                    setFillHoles(!fillHoles);
                  }}
                  className="rounded-full border border-teal-600 px-3 py-1 text-teal-800 dark:text-teal-200"
                >
                  {t(fillHoles ? "st.fill.undo" : "st.fill.do")}
                </button>
              </div>
            )}
            {!shownFloor && mode === "layout" && !architectCols && (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2 text-sm dark:border-slate-800">
                <span className="text-slate-500">{t("st.colmode.label")}</span>
                {(["axes", "walls", "engineer"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    title={t(`st.colmode.${k}.hint`)}
                    onClick={() => {
                      if (k === colMode) return;
                      // the edits stay: they are kept by place, and one whose axis is gone is said (edits-stale)
                      setColMode(k);
                    }}
                    className={cn(
                      "rounded-full border px-3 py-1",
                      colMode === k
                        ? "border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200"
                        : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300",
                    )}
                  >
                    {t(`st.colmode.${k}`)}
                  </button>
                ))}
                <span className="text-xs text-slate-500">{t(`st.colmode.${colMode}.hint`)}</span>
              </div>
            )}
            {!shownFloor && mode === "layout" && (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2 text-sm dark:border-slate-800">
                <span className="text-slate-500">{t("st.tool.label")}</span>
                {(inputs.system === "flat" ? (["select", "addX", "addY", "delAxis"] as const) : (["select", "addX", "addY", "delAxis", "system"] as const)).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTool(k)}
                    className={cn(
                      "rounded-full border px-3 py-1",
                      tool === k
                        ? "border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200"
                        : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300",
                    )}
                  >
                    {t(`st.tool.${k}`)}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={undo}
                  disabled={!history.length}
                  title="Ctrl+Z"
                  className="rounded-full border border-slate-300 px-3 py-1 text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                >
                  ↶ {t("st.tool.undo")}
                </button>
                <button
                  type="button"
                  onClick={redo}
                  disabled={!future.length}
                  title="Ctrl+Y"
                  className="rounded-full border border-slate-300 px-3 py-1 text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                >
                  ↷ {t("st.tool.redo")}
                </button>
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300" title={t("st.pending.auto.tip", { s: (lastDesignMs / 1000).toFixed(1) })}>
                  <input type="checkbox" checked={autoOn} onChange={(e) => setAutoApply(e.target.checked)} />
                  {t("st.pending.auto")}
                </label>
                <span className="text-xs text-slate-500">{t(`st.tool.${tool}.hint`)}</span>
                {/* a flat slab is the whole floor, not one panel: chosen here for all of it */}
                {tool === "system" && (
                  <button
                    type="button"
                    onClick={() => setInputs((s) => ({ ...s, system: s.system === "flat" ? suggestedSystem(s.buildingType) === "flat" ? "solid" : suggestedSystem(s.buildingType) : "flat" }))}
                    className={cn(
                      "rounded-md border px-2.5 py-1 text-sm",
                      inputs.system === "flat"
                        ? "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950"
                        : "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800",
                    )}
                  >
                    {t(inputs.system === "flat" ? "st.tool.system.flatOn" : "st.tool.system.flat")}
                  </button>
                )}
              </div>
            )}
            {buildingOpen.length > 0 && (
              // a project designed before these were asked: said at the top of its result, and it is not ready until they are answered
              <div role="alert" data-testid="building-open" className="flex flex-wrap items-center justify-between gap-3 border-b border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                <span>{t("st.bc.openResult", { list: buildingOpen.map((q) => t(`st.bc.open.${q}`)).join("، ") })}</span>
                <Button size="sm" variant="secondary" onClick={() => { setBuildingAsked(true); setStage("inputs"); }}>{t("st.bc.answer")}</Button>
              </div>
            )}
            <div className="border-b border-slate-200 dark:border-slate-800">
              <ReviewStrip
                state={review}
                onDone={setReviewed}
                onApprove={setApproved}
                onGo={(why) => { if (why === "notices") showNotices(); else if (why === "ends") openEditor({ panel: "issues" }); else openTab(listFails ? "review" : "quality", "st-results"); }}
              />
              {layout && loaded && <div className="px-3 pb-3 empty:hidden"><LiftCoreCard layout={previewLayout ?? layout} walls={loaded.walls} floors={inputs.floors} answers={edits.free?.cores} onSay={sayLiftCore} /></div>}
              {!pending && <div className="px-3 pb-3 empty:hidden"><StandOutCard floors={standFloors} site={inputs.site} onSay={(f, s, slab) => edit((e) => setStand(e, f.slabs, s, slab))} /></div>}
              {layout && plans && !pending && <div className="px-3 pb-3"><SystemCompareCard key={compareKey} current={inputs.system ?? "solid"} onTry={trySlabSystem} onChoose={(system) => setInputs((v) => ({ ...v, system }))} ownSlabs={Object.keys(edits.systems ?? {}).length} /></div>}
              {notices.length > 0 && <div id="st-notices" className="scroll-mt-24 px-3 pb-3"><NoticeList notices={notices} onGo={showInEditor} /></div>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-brand-teal/5 px-4 py-2.5 dark:border-slate-800">
              <span className="text-xs text-slate-600 dark:text-slate-300">{t("st.ed.open.hint")}</span>
              <Button size="sm" onClick={() => openEditor(null)}>{t("st.ed.open")}</Button>
            </div>
            {shownFloor && (
              <div className="p-4">
                <FloorPlan floor={shownFloor} walls={loaded.walls} label={lang === "ar" ? shownFloor.title.ar : shownFloor.title.en} />
                <p className="mt-3 text-sm">
                  <button type="button" className="underline underline-offset-2" onClick={() => openTab("tables", "floors-design")}>
                    {t("st.fl.pick.tables")}
                  </button>
                </p>
              </div>
            )}
            <div className={cn("h-[62vh] min-h-[420px]", shownFloor && "hidden")}>
              <PlanCanvas
                drawing={loaded.drawing}
                backdrop={backdrop}
                windows={planWindows}
                walls={loaded.walls}
                layout={previewLayout ?? layout}
                design={design}
                stale={pending && !!previewLayout}
                ghostBeams={pending ? edits.free?.beams ?? [] : []}
                mode={mode}
                showArch={showArch}
                onToggleColumn={toggleColumn}
                onMoveGrid={moveGrid}
                tool={tool}
                onToggleBeam={toggleBeam}
                onCycleSystem={cycleSystem}
                slopedBeams={pending ? [] : slopedBeams}
                onAddAxis={(axis, pos) => {
                  placeAxis(axis, pos);
                  setTool("select");
                }}
                onDeleteAxis={(axis, index) => {
                  removeAxis(axis, index);
                  setTool("select");
                }}
              />
            </div>
            <div className={cn("flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800", shownFloor && "hidden")}>
              <span>{mode === "layout" ? t("st.edit.hint") : ""}</span>
              <span className="flex flex-wrap gap-3">
                {mode === "layout" ? (
                  <>
                    <Legend color="#0f3d50" label={t("st.legend.columns")} />
                    <Legend color="rgba(25,100,129,.45)" label={t("st.legend.beams")} />
                    <Legend color="#c97a51" label={t("st.legend.grid")} line />
                    <Legend color="#cbd5e1" label={t("st.legend.walls")} />
                    {showArch && !!planWindows.length && <Legend color="#0284c7" label={t(shapeWindows ? "st.legend.windowShapes" : "st.legend.windows")} />}
                  </>
                ) : (
                  <>
                    <Legend color="#196481" label={t("st.legend.bottom")} line />
                    <Legend color="#c97a51" label={t("st.legend.top")} line />
                  </>
                )}
              </span>
            </div>
          </Card>

          {/* the rest of the result, by what it is for; every part stays mounted, so what was opened in one stays open */}
          <nav id="st-results" className="flex scroll-mt-24 flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 text-sm dark:border-slate-800 dark:bg-slate-900" role="tablist" aria-label={t("st.tab.title")}>
            {RESULT_TABS.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={resultTab === k}
                onClick={() => setResultTab(k)}
                className={cn("rounded-lg px-3 py-1.5 font-medium", resultTab === k ? "bg-brand-teal text-white dark:bg-electric-400 dark:text-slate-950" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}
              >
                {t(`st.tab.${k}`)}
                {k === "review" && checkOpen > 0 && <span className="ms-1.5 rounded-full bg-amber-500 px-1.5 text-xs font-bold text-slate-950">{checkOpen}</span>}
                {k === "quality" && heldFails > 0 && <span className="ms-1.5 rounded-full bg-rose-600 px-1.5 text-xs font-bold text-white">{heldFails}</span>}
                {k === "out" && blocked && <span className="ms-1.5" title={t("st.anom.blocked")}>🔒</span>}
              </button>
            ))}
          </nav>

          <div className={cn(resultTab !== "quality" && "hidden")}>
            {qualityCtx && (
              <QualityPanel
                ctx={qualityCtx}
                sample={sampleLoaded}
                projectOf={fileId}
                name={loaded?.name ?? ""}
                edits={edits}
                inputs={inputs}
                onHeld={(n, run) => { setHeldFails(n); if (qualityCtx) stampWith(qualityCtx, run); }}
                onGo={(floor, id) => { openEditorFloor(floor > 0 ? String(floor) : ""); openEditor({ panel: "issues", id }); }}
                onRestore={(v) => { setEdits(v.edits, true); setInputs(v.inputs); }}
                onCorrect={(e) => setEdits(e)}
                onExport={(json) => download(`${baseName}-quality.json`, json, "application/json")}
              />
            )}
          </div>

          <div className={cn("space-y-5", resultTab !== "review" && "hidden")}>
            <Card className="p-5">
              {(() => {
                const cs = checkStatus(design);
                return (
                  <h3 className="font-semibold" title={t("st.cs.everywhere")}>
                    {lang === "ar" ? cs.line.ar : cs.line.en} <span className="text-xs font-normal text-slate-500">— {lang === "ar" ? cs.notApproval.ar : cs.notApproval.en}</span>
                  </h3>
                );
              })()}
              <div className="mt-3"><ChecksList design={design} layout={layout} onGo={showInEditor} /></div>
            </Card>

          {design.transfers && design.transfers.length > 0 && (
            <Card className="border-rose-300 p-5 dark:border-rose-900">
              <h3 className="font-semibold">{t("st.tb.title", { n: design.transfers.length })}</h3>
              <p className="mt-1 text-xs text-slate-500">{t("st.tb.hint")}</p>
              <ul className="mt-3 space-y-2 text-sm">
                {design.transfers.map((tb) => (
                  <li key={tb.id}>
                    <span className={tb.ok ? "text-amber-600" : "text-red-600"}>{tb.ok ? "⚠" : "✘"}</span>{" "}
                    <b dir="ltr">{tb.id}</b>{" "}
                    {tb.ok
                      ? t(tb.cantilever ? "st.tb.cantilever" : "st.tb.beam", { col: tb.column, s1: tb.supports[0] ?? tb.supports[1] ?? "-", s2: tb.supports[1] ?? "-", L: (tb.span / 1000).toFixed(2), P: tb.P, b: tb.b0 / 10, h: tb.h / 10, M: tb.mu, V: tb.vu, bot: tb.bottom.label, top: tb.top.label, st: tb.stirrups })
                      : t(tb.why === "no-support" ? "st.tb.noSupport" : "st.tb.tooHeavy", { col: tb.column, P: tb.P })}
                    {tb.ok && tb.deep && <span className="ms-1 text-rose-700 dark:text-rose-300">{t("st.tb.deep")}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <UnreadNotice unread={unread} />

          {stairNote}
          {warnings.length > 0 && (
            <Card className="p-5">
              <h3 className="font-semibold">{t("st.warn.title")} <span className="text-sm font-normal text-slate-500">({warnings.length})</span></h3>
              <div className="mt-2"><Remarks items={warnings} /></div>
            </Card>
          )}

          {assumptions.length > 0 && (
            <Card className="p-5">
              <h3 className="font-semibold">{t("st.assume.title")}</h3>
              <p className="mt-1 text-xs text-slate-500">{t("st.assume.hint")}</p>
              <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {assumptions.map((a) => (
                  <li key={a.key}>• {t(`st.assume.${a.key}`, { v: unitsText(String(a.value), lang) })}</li>
                ))}
              </ul>
            </Card>
          )}
          </div>

          <div className={cn("space-y-5", resultTab !== "tables" && "hidden")}>
          <FloorsDesignCard layout={layout} design={design} inputs={inputs} levels={levels} walls={loaded.walls} selected={planFloor} onSelect={setPlanFloor} />

          <SlopedBeamsCard beams={slopedBeams} />

          {design.stairs && design.stairs.length > 0 && (
            <Card className="overflow-x-auto p-5">
              <h3 className="mb-1 font-semibold">{t("st.stair.title")}</h3>
              <p className="mb-3 text-sm text-slate-500">{t("st.stair.hint")}</p>
              <Table
                head={[t("st.stair.id"), t("st.stair.span"), t("st.stair.t"), t("st.stair.steps"), t("st.stair.main"), t("st.stair.dist"), t("st.stair.top")]}
                rows={design.stairs.map((s) => [
                  s.ok ? s.id : `${s.id} ⚠`,
                  (s.span / 1000).toFixed(2),
                  s.t,
                  `${s.risers} × ${s.riser}/${s.going}`,
                  s.main.label,
                  s.distribution.label,
                  lab(s.top.label),
                ])}
              />
            </Card>
          )}

          {design.roofRoom && (
            <Card className="overflow-x-auto p-5">
              <h3 className="mb-1 font-semibold">{t("st.rr.title")}</h3>
              <p className="mb-3 text-sm text-slate-500">{t("st.rr.hint")}</p>
              <Table
                head={[t("st.rr.room"), t("st.rr.tanks"), t("st.rr.cols"), t("st.rr.each")]}
                rows={[
                  [
                    design.roofRoom.room,
                    design.roofRoom.tanks,
                    Object.keys(design.roofRoom.perColumn).join("، "),
                    Object.values(design.roofRoom.perColumn)[0] ?? 0,
                  ],
                ]}
              />
              {design.roofRoom.source === "centre" && <p className="mt-2 text-sm text-amber-600">{t("st.rr.centre")}</p>}
            </Card>
          )}

          {design.basement && (
            <Card className="overflow-x-auto p-5">
              <h3 className="mb-1 font-semibold">{t("st.bsm.title")}</h3>
              <p className="mb-3 text-sm text-slate-500">{t("st.bsm.hint")}</p>
              <Table
                head={[t("st.bsm.H"), t("st.bsm.t"), t("st.bsm.p"), t("st.bsm.out"), t("st.bsm.in"), t("st.bsm.hor"), t("st.bsm.len")]}
                rows={[
                  [
                    (design.basement.wall.H / 1000).toFixed(2),
                    design.basement.wall.ok ? design.basement.wall.t : `${design.basement.wall.t} ⚠`,
                    `${design.basement.wall.pBase} + ${design.basement.wall.qSur}`,
                    design.basement.wall.outside.label,
                    design.basement.wall.inside.label,
                    design.basement.wall.horizontal.label,
                    design.basement.wall.perimeter.toFixed(1),
                  ],
                ]}
              />
              {design.basement.uplift && (
                <div className={`mt-4 rounded-lg border p-3 text-sm ${design.basement.uplift.ok ? "border-sky-500/30 bg-sky-500/5" : "border-red-500/40 bg-red-500/5"}`}>
                  <h4 className="mb-1 font-semibold">{t("st.upl.title")}</h4>
                  <p className="mb-2 text-slate-500">{t("st.upl.hint")}</p>
                  <Table
                    head={[t("st.upl.uplift"), t("st.upl.weight"), t("st.upl.fs"), t("st.upl.floor"), t("st.upl.steel"), t("st.upl.punch")]}
                    rows={[
                      [
                        design.basement.uplift.uplift.toLocaleString(),
                        design.basement.uplift.weight.toLocaleString(),
                        design.basement.uplift.ok ? `${design.basement.uplift.fs} ✓` : `${design.basement.uplift.fs} ⚠`,
                        design.basement.uplift.floorT,
                        `${design.basement.uplift.top.label} ${t("st.upl.eachFace")}`,
                        design.basement.uplift.punch ? `${design.basement.uplift.punch.ratio.toFixed(2)} (${design.basement.uplift.punch.id})` : "—",
                      ],
                    ]}
                  />
                  <p className="mt-2 font-medium">
                    {design.basement.uplift.needsAnchors ? t("st.upl.anchors") : design.basement.uplift.ok ? t("st.upl.ok") : t("st.upl.fails")}
                  </p>
                </div>
              )}
            </Card>
          )}

          {bbs && (
            <Card className="overflow-x-auto p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{t("st.bbs.title")}</h3>
                  <p className="text-sm text-slate-500">{t("st.bbs.hint", { n: bbs.rows.length, floors: inputs.floors })}</p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={blocked}
                  title={blocked ? t("st.anom.blocked") : undefined}
                  onClick={() => guard(() => download(`${outName}-bar-schedule.csv`, withRev(barScheduleCsv(bbs, (k) => tOut(k), inputs.floors, checkStatus(design), bbsNotes)), "text/csv;charset=utf-8"))}
                >
                  {t("st.bbs.download")}
                </Button>
              </div>
              <Table
                head={["Φ", t("st.bbs.weightT")]}
                rows={[
                  ...bbs.byDiameter.map((d) => [`Φ${d.dia}`, (d.kg / 1000).toFixed(2)]),
                  [t("st.bbs.total"), (bbs.totalKg / 1000).toFixed(2)],
                ]}
              />
              <p className="mt-2 text-xs text-slate-500">{t("st.bbs.note")}</p>
            </Card>
          )}
          </div>

          <div className={cn("space-y-5", resultTab !== "found" && "hidden")}>
          {layout && <SiteCard found={siteFound && poolFound ? { ...siteFound, pool: poolFound } : siteFound} layout={layout} inputs={inputs} design={design?.site} roofRooms={floors.some((f) => f.kind === "roof")} levels={siteLevels} setInputs={setInputs} />}
          {drawingSet && <FoundationCard set={drawingSet} layout={layout} inputs={inputs} setInputs={setInputs} />}

          <SpecialElements inputs={inputs} design={design} minaretDiameter={layout?.minarets?.[0] ? Math.round((2 * layout.minarets[0].r) / 100) / 10 : undefined} onChange={(sp) => setInputs((i) => ({ ...i, special: sp }))} />
          </div>

          <div className={cn("space-y-5", resultTab !== "view3d" && "hidden")}>
          {layout && <ConcreteView3D layout={layout} design={design} inputs={inputs} footings={drawingSet?.footings} raft={drawingSet?.raft ?? null} ties={drawingSet?.ties} />}
          {layout && <ModelViewer3D layout={layout} design={design} inputs={inputs} raft={drawingSet?.raft ?? null} />}
          </div>

          <div className={cn("space-y-5", resultTab !== "floors" && "hidden")}>
          <BuildingFloorsCard
            floors={floors}
            designIndex={designFloor}
            through={through}
            plantedAck={plantedAck}
            onPlantedAck={setPlantedAck}
            designed={[...new Set(otherFloors.map((o) => o.sheet))].map((sheet) => ({ sheet, count: otherFloors.reduce((s, o, k) => s + (o.sheet === sheet ? floorShare.others[k] : 0), 0) }))}
            designCount={otherFloors.length ? floorShare.design : undefined}
            onCount={(sheet, count) => setFloorCounts((c) => ({ ...c, [sheet]: count }))}
            results={design?.otherFloors?.filter((f) => f.count > 0)}
            storeys={inputs.floors}
              doubt={storeysDoubt}
              titles={titlesDoubt}
            onView={(sheet) => {
              setGroundFile(null);
              setGroundSheet(sheet);
              openTab("floors", "floor-check");
            }}
          />

          <div id="floor-check" className="scroll-mt-24" />
          {layout && loaded && (
            <GroundCheckPanel
              layout={layout}
              typicalWalls={loaded.walls}
              ground={ground?.drawing ?? null}
              groundTitle={ground?.title ?? ""}
              sheets={raw?.sheets ?? null}
              sheetIndex={groundIdx}
              onPickSheet={(i) => { setGroundFile(null); setGroundSheet(i); }}
              onUpload={onGroundFile}
              busy={groundBusy}
            />
          )}
          </div>

          <div className={cn("space-y-5", resultTab !== "out" && "hidden")}>
            {drawingSet && blocked && (
              <p className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
                <span>🔒 {t("st.anom.blocked")}</span>
                <button type="button" className="font-semibold underline" onClick={showNotices}>{t("st.rv.go.notices", { n: openNotices })}</button>
              </p>
            )}
            <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <h3 className="font-semibold">{t("st.report.title")}</h3>
                <p className="text-sm text-slate-500">{t("st.report.hint", { n: design.records?.length ?? 0 })}</p>
              </div>
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={openReport} disabled={blocked} title={blocked ? t("st.anom.blocked") : undefined}>
                  {t("st.report.open")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={blocked}
                  title={blocked ? t("st.anom.blocked") : undefined}
                  onClick={() => guard(() => download(`${outName}-schedules.csv`, withRev(buildingSchedulesCsv(layout, design, inputs, levels, (k) => tOut(k), outLang)), "text/csv;charset=utf-8"))}
                >
                  {t("st.dl.csv")}
                </Button>
              </span>
            </Card>
        {drawingSet && !blocked && pending && <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t("st.pending.sheets")}</p>}
        {drawingSet && !blocked && !pending && <DrawingSheets set={drawingSet} stamp={stamped} baseName={outName} onDownload={download} onPackage={downloadPackage} packing={packing} guard={guard} locked={!sampleLoaded && !isCounted(projectKey)} outLang={outLang} onOutLang={setOutLang} />}
          {drawingSet && (
          <label className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
            <input type="checkbox" className="mt-1" checked={learn} onChange={(e) => setLearn(e.target.checked)} />
            <span>
              <span className="font-medium">{t("st.learn.label")}</span>
              <span className="block text-xs text-slate-500">{t("st.learn.hint")}</span>
            </span>
          </label>
        )}
          </div>

          <div className="flex justify-between">
            <Button variant="ghost" onClick={leaveProject}>
              {t("st.newFile")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <p className="text-xs text-slate-500">
      {label} <b className="text-base tabular-nums text-slate-900 dark:text-slate-100">{value}</b>{unit && <span> {unit}</span>}
    </p>
  );
}

function Legend({ color, label, line }: { color: string; label: string; line?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={line ? "h-0.5 w-4" : "h-3 w-3 rounded-sm"} style={{ background: color }} />
      {label}
    </span>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-start text-xs text-slate-500 dark:border-slate-800">
          {head.map((h) => (
            <th key={h} className="whitespace-nowrap px-2 py-2 text-start font-medium">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
            {r.map((c, j) => (
              <td key={j} className={cn("whitespace-nowrap px-2 py-2", j === 0 && "font-semibold")} dir={j === 0 ? undefined : "ltr"}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SheetThumb({ drawing, sheet }: { drawing: ParsedDrawing; sheet: Sheet }) {
  const d = useMemo(() => {
    const { min, max } = sheet;
    const parts: string[] = [];
    const step = Math.max(1, Math.floor(sheet.segments / 6000));
    let k = 0;
    for (const s of drawing.segments) {
      if (s.a.x < min.x || s.a.x > max.x || s.a.y < min.y || s.a.y > max.y) continue;
      if (k++ % step) continue;
      parts.push(`M${(s.a.x - min.x).toFixed(0)} ${(max.y - s.a.y).toFixed(0)}L${(s.b.x - min.x).toFixed(0)} ${(max.y - s.b.y).toFixed(0)}`);
    }
    return parts.join("");
  }, [drawing, sheet]);
  const w = sheet.max.x - sheet.min.x;
  const h = sheet.max.y - sheet.min.y;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-40 w-full bg-white dark:bg-slate-950" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <path d={d} fill="none" strokeWidth={Math.max(w, h) / 900} className="stroke-slate-600 dark:stroke-slate-300" />
    </svg>
  );
}

function TextField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="block sm:col-span-2">
      <span className="mb-1 block text-sm text-slate-600 dark:text-slate-300">{label}</span>
      <input
        type="text"
        dir="auto"
        value={value}
        placeholder={placeholder}
        maxLength={80}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-brand-teal dark:border-slate-700 dark:bg-slate-900"
      />
    </label>
  );
}