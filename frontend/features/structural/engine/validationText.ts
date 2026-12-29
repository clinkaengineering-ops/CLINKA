// The detail line of each independent check is written once, in English, by
// validation.ts (numbers with a few words between them). An Arabic reader gets
// the same line with the words in Arabic — the numbers are untouched.
const WORDS: [RegExp, string][] = [
  // the hourdi floor's weight, as designed and as drawn
  [/^design (\d+) kN \/ drawn (\d+) kN = (\d+%) \(at least (\d+%)\)/g, "التصميم $1 كن / المرسوم $2 كن = $3 (على الأقل $4)"],
  [/(\d+) beam\(s\), every support on a column or a beam/g, "$1 كمرة، كل ركائزها على عمود أو كمرة"],
  [/column continuity: one floor only was given/g, "استمرار الأعمدة: أُعطي مسقط دور واحد فقط"],
  // equilibrium and second-order checks (stability.ts)
  [/\bDEAD\b/g, "ميت"],
  [/\bSDL\b/g, "تشطيبات"],
  [/\bLIVE\b/g, "حي"],
  [/\bEQX\b/g, "زلازل X"],
  [/\bTQX\b/g, "لَيّ عارض X"],
  [/\bTQY\b/g, "لَيّ عارض Y"],
  [/\bEQY\b/g, "زلازل Y"],
  [/\bWX\b/g, "رياح X"],
  [/\bWY\b/g, "رياح Y"],
  [/\bROOF\b/g, "السطح"],
  [/reactions \/ applied:/g, "ردود الأفعال / الأحمال:"],
  [/storeys: columns' axial \/ loads above from ([\d.]+) to ([\d.]+)/g, "الأدوار: القوة المحورية في الأعمدة / الأحمال فوقها من $1 إلى $2"],
  [/\(tolerance 0\.5% and 1%\)/g, "(التفاوت 0.5% و1%)"],
  [/theta max ([\d.]+) at/g, "أكبر معامل استقرار θ $1 عند"],
  [/, limit (?=\d)/g, "، الحد "],
  [/drift factor/g, "معامل الإزاحة"],
  [/ECP 201 \(draft: EN 1998 form, 0\.7 R\)/g, "الكود المصري 201 (مسودة: بصيغة EN 1998، 0.7 R)"],
  [/no effect to/g, "بلا تأثير حتى"],
  [/amplify to/g, "تكبير حتى"],
  [/the seismic effects are to be multiplied by/g, "تُضرب تأثيرات الزلازل في"],
  [/\(not applied by the platform\)/g, "(لا تطبقه المنصة)"],
  [/a second-order analysis is required(?! \()/g, "يلزم تحليل من الدرجة الثانية"],
  [/seismic shears and moments multiplied by/g, "ضُربت قوى القص والعزوم الزلزالية في"],
  [/along X and/g, "في اتجاه X و"],
  [/along Y \(applied to the columns and walls\)/g, "في اتجاه Y (مطبَّق على الأعمدة والحوائط)"],
  [/a second-order analysis is required \(factor/g, "يلزم تحليل من الدرجة الثانية (المعامل"],
  [/at least; not applied by the platform\)/g, "على الأقل؛ لا تطبقه المنصة)"],
  [/the storey is too soft to carry the weight above it: stiffen the structure/g, "الدور ألين من أن يحمل الوزن فوقه: يُقوّى المنشأ"],
  [/not analysed: the model is a mechanism \(part of the floor stands on no column\)/g, "لم يُحلَّل: النموذج غير مستقر (جزء من الدور بلا أعمدة)"],
  [/not analysed: the geometry check failed/g, "لم يُحلَّل: فشل التحقق الهندسي"],
  [/not analysed: the model is too large for the browser/g, "لم يُحلَّل: النموذج أكبر من أن يُحلَّل في المتصفح"],
  [/not analysed/g, "لم يُحلَّل"],
  // the geometry check's lines (geometryCheck.ts)
  [/the list of storey heights \((\d+)\) does not fit (\d+) floors and was not used/g, "قائمة ارتفاعات الأدوار ($1) لا تطابق عدد الأدوار ($2) فلم تُستخدم"],
  [/storey (\d+)/g, "الدور $1"],
  [/area differs from outline/g, "المساحة تختلف عن الحدود"],
  [/outline not known \(area only\)/g, "حدود غير معروفة (مساحة فقط)"],
  [/overlapping pairs/g, "أزواج متداخلة"],
  [/shared area/g, "المساحة المشتركة"],
  [/\(clear of its edges\)/g, "(بعيداً عن حوافه)"],
  [/under no slab/g, "بلا بلاطة"],
  [/wells, shafts, stairs and balconies not counted/g, "المناور والسلالم والبلكونات غير محسوبة"],
  [/clearly outside the walls/g, "خارج الحوائط بوضوح"],
  [/covered twice/g, "مغطى مرتين"],
  [/openings inside slabs/g, "فتحات داخل البلاطات"],
  [/slabs half or more open/g, "بلاطات نصفها فتحة أو أكثر"],
  [/slabs wholly open/g, "بلاطات كلها فتحة"],
  [/the design does not deduct openings left inside a slab/g, "التصميم لا يخصم الفتحات الباقية داخل البلاطة"],
  [/in a frame standing on no column/g, "في إطار لا يقف على أي عمود"],
  [/neither end on a column or a through beam/g, "الطرفان ليسا على عمود أو كمرة مستمرة"],
  [/no support at either end/g, "بلا ارتكاز عند الطرفين"],
  [/one end unsupported/g, "طرف واحد بلا ارتكاز"],
  [/beside no slab/g, "ليست بجوار بلاطة"],
  [/touching no beam/g, "غير متصل بكمرة"],
  [/outside the walls/g, "خارج الحوائط"],
  [/\(not checked: floor unknown\)/g, "(لم يُفحص: حدود الدور غير معروفة)"],
  [/other floors/g, "أدوار أخرى"],
  [/with columns over no column of this floor/g, "بها أعمدة لا عمود تحتها"],
  [/where columns of this floor do not continue/g, "لا تستمر فيها أعمدة هذا الدور"],
  [/one level per floor: split levels and sloped slabs are not modelled/g, "منسوب واحد لكل دور: اختلاف المناسيب داخل الدور والبلاطات المائلة غير منمذجة"],
  [/heights \(mm\):/g, "الارتفاعات (مم):"],
  [/the drawing's unit was guessed from its size \(no unit in the file, none read from its doors and walls\)/g, "وحدة الرسم مخمّنة من حجمه (لا وحدة في الملف ولم تُقرأ من الأبواب والحوائط)"],
  [/is not a building's size: the drawing's unit is wrong/g, "ليس حجم مبنى: وحدة الرسم خاطئة"],
  [/is very large: more than one building on the sheet\?/g, "كبير جداً: أكثر من مبنى في اللوحة؟"],
  [/is not a usual span/g, "ليس بحراً معتاداً"],
  [/is not a usual wall/g, "ليس سمك حائط معتاداً"],
  [/median beam/g, "وسيط طول الكمرات"],
  [/median wall/g, "وسيط سمك الحوائط"],
  [/coverage: the outer walls do not close round the plan/g, "هل تغطي البلاطات المسقط كله: الحوائط الخارجية غير مقفلة حوله"],
  [/columns within the floor: the outer walls do not close round the plan/g, "هل كل الأعمدة داخل الحوائط الخارجية: الحوائط غير مقفلة حول المسقط"],
  [/column continuity: one floor only was given/g, "استمرار الأعمدة: دور واحد فقط"],
  [/levels: no design data given/g, "المناسيب: لا بيانات تصميم"],
  [/\(pass to/g, "(سليم حتى"],
  [/impossible/g, "غير ممكن"],
  [/unusual (?=\d)/g, "غير معتاد "],
  [/no length/g, "بلا طول"],
  [/repeated/g, "مكرر"],
  [/unsound/g, "غير سليم"],
  [/openings/g, "فتحات"],
  [/extent/g, "الامتداد"],
  [/gross/g, "الإجمالي"],
  [/typical/g, "المتكرر"],
  [/ground/g, "الأرضي"],
  [/basement/g, "البدروم"],
  [/floors/g, "أدوار"],
  [/\bnet\b/g, "الصافي"],
  [/\bunit\b/g, "الوحدة"],
  [/\bof\b/g, "من"],
  [/\(checked by calculation\)/g, "(تُحقق بالحساب)"],
  [/highest demand\/capacity/g, "أعلى نسبة حمل/مقاومة"],
  [/unusual steel ratio/g, "نسبة تسليح غير معتادة"],
  [/beyond span\/depth/g, "تتجاوز نسبة البحر/العمق"],
  [/deflection over/g, "ترخيم أكبر من"],
  [/reactions \/ loads/g, "ردود الأفعال / الأحمال"],
  [/before the check: lowest design\/3-D/g, "قبل الفحص: أدنى نسبة تصميم/ثلاثي الأبعاد"],
  [/raised by the check:/g, "رُفع بالفحص:"],
  [/after:/g, "بعده:"],
  [/all ≥/g, "كلها ≥"],
  [/except/g, "عدا"],
  [/none/g, "لا شيء"],
  [/analysed beams/g, "كمرة محلَّلة"],
  [/storey forces/g, "قوى الأدوار"],
  [/on (\d+) floor plans? \(([^)]*)\)/g, "في $1 من مساقط الأدوار ($2)"],
  [/on (\d+) floor plans?/g, "في $1 من مساقط الأدوار"],
  [/highest stress \/ strength/g, "أعلى نسبة إجهاد إلى مقاومة"],
  [/at the limit/g, "عند الحد"],
  [/\(expected/g, "(المتوقع"],
  [/\(usual/g, "(المعتاد"],
  [/thickness/g, "السُمك"],
  [/concrete/g, "خرسانة"],
  [/columns/g, "عمود"],
  [/failing/g, "فاشل"],
  [/slender/g, "نحيف"],
  [/panels/g, "باكية"],
  [/lowest/g, "أدنى"],
  [/below/g, "أقل من"],
  [/beams/g, "كمرة"],
  [/slabs/g, "البلاطات"],
  [/floor/g, "الدور"],
  [/steel/g, "حديد"],
  [/\bDOF\b/g, "درجة حرية"],
  [/\bvs\b/g, "مقابل"],
  [/\bkN\b/g, "كن"],
  [/\bmm\b/g, "مم"],
  [/kg\/m³/g, "كجم/م³"],
  [/m³\/m²/g, "م³/م²"],
];

/** the detail line of a validation item, in the reader's language */
export function validationDetail(detail: string, lang: string): string {
  if (lang !== "ar") return detail;
  return WORDS.reduce((s, [re, ar]) => s.replace(re, ar), detail);
}

/** engineering units in the reader's language (the values are written once, with SI symbols) */
export function unitsText(s: string, lang: string): string {
  if (lang !== "ar") return s;
  return s
    .replace(/kg\/cm²/g, "كجم/سم²")
    .replace(/kN\/m²/g, "كن/م²")
    .replace(/kN\/m³/g, "كن/م³")
    .replace(/N\/mm²/g, "ن/مم²")
    .replace(/\bm\/s\b/g, "م/ث")
    .replace(/\bmm\b/g, "مم");
}

/** a code edition as shown to the reader: "(unconfirmed)" says the edition is still to be checked against the official text */
export function editionLabel(edition: string, lang: string): string {
  // "2012 (unconfirmed)" → "2012 — to be confirmed…": no brackets inside the brackets the caller adds
  const flat = edition.replace(/\s*\(unconfirmed\)/g, " — unconfirmed").replace(/^unconfirmed$/, "edition unconfirmed");
  if (lang !== "ar") return flat.replace(/unconfirmed/g, "to be confirmed from the official text");
  return flat
    .replace(/edition unconfirmed/g, "الإصدار يُؤكَّد من النسخة الرسمية")
    .replace(/unconfirmed/g, "يُؤكَّد من النسخة الرسمية")
    .replace(/recommended values/g, "القيم الموصى بها")
    .replace(/ultimate wind speed maps/g, "خرائط سرعة الرياح القصوى")
    .replace(/agR from the authority map/g, "agR من خريطة الجهة المختصة")
    .replace(/type SDS, SD1/g, "أدخل SDS و SD1")
    .replace(/7-10 tables from SS, S1/g, "جداول 7-10 من SS و S1");
}