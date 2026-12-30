import type {
  FontDiagnosticIssue,
  FontInventoryBreakdown,
  FontReferenceCategory,
  FontReferenceEdge,
  FontScreenUsageEntry,
  GameFontAsset,
  SubtitleFontAuditReport,
  TranslationEntry,
  UserFontItem,
  FontDiagnosticsReport,
} from './types.js';
import { computeFontCompatibility, computeFontWorkflowStatus } from './localizationDiagnostics.js';
import { evaluateLiveProjectCharCoverage } from './fontAnalyzer.js';

export const FONT_CATEGORY_META: Record<
  FontReferenceCategory,
  { labelKa: string; labelEn: string; order: number }
> = {
  menu: { labelKa: 'მთავარი მენიუ', labelEn: 'Main Menu', order: 1 },
  settings: { labelKa: 'პარამეტრები (Settings)', labelEn: 'Settings', order: 2 },
  subtitle: { labelKa: 'სუბტიტრები', labelEn: 'Subtitles', order: 3 },
  dialogue: { labelKa: 'დიალოგი', labelEn: 'Dialogue', order: 4 },
  hud: { labelKa: 'HUD / ეკრანის UI', labelEn: 'HUD', order: 5 },
  pause: { labelKa: 'პაუზის მენიუ', labelEn: 'Pause Menu', order: 6 },
  inventory: { labelKa: 'ინვენტარი', labelEn: 'Inventory', order: 7 },
  loading: { labelKa: 'ჩატვირთვის ეკრანი', labelEn: 'Loading Screen', order: 8 },
  notification: { labelKa: 'შეტყობინებები', labelEn: 'Notifications', order: 9 },
  credits: { labelKa: 'ტიტრები (Credits)', labelEn: 'Credits', order: 10 },
  ui: { labelKa: 'ზოგადი UI', labelEn: 'General UI', order: 11 },
  unknown: { labelKa: 'უცნობი / არაპირდაპირი', labelEn: 'Unmapped', order: 12 },
};

const INVISIBLE_ONLY_RE = /^[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]+$/;
const UNRESOLVED_MASK_RE = /\u25A1|\uFFFD|\[\[MISSING\]\]|\{\{MISSING\}\}/i;

export function normalizeAssetPackagePath(rawPath: string): string {
  const clean = (rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\.(uasset|uexp|ubulk|ufont|ttf|otf)$/i, '')
    .toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  const slashIdx = clean.lastIndexOf('/');
  // Strip UE object suffix like /Game/UI/Foo.Foo
  if (dotIdx > slashIdx && slashIdx >= 0) {
    const pkgBase = clean.slice(slashIdx + 1, dotIdx);
    const objSuffix = clean.slice(dotIdx + 1);
    if (pkgBase === objSuffix || objSuffix.length > 0) {
      return clean.slice(0, dotIdx);
    }
  }
  return clean;
}

export function classifyFontReferenceCategory(assetPath: string): FontReferenceCategory {
  const p = (assetPath || '').toLowerCase().replace(/\\/g, '/');
  if (/subtitle|caption|closedcaption|sub_widget|defaultsubtitlewidget|subtitles/.test(p)) return 'subtitle';
  if (/dialogue|dialog|dialoguewave|soundwave|conversation|speech|voice|bark/.test(p)) return 'dialogue';
  if (/settings|option|config|graphics|audio.*menu|controls|keybind|display.*menu|preferences/.test(p)) return 'settings';
  if (/mainmenu|main_menu|title.*screen|start.*menu|front.*end|w_menu|bp_menu|\/menu\//.test(p)) return 'menu';
  if (/pause|esc_menu|escape.*menu/.test(p)) return 'pause';
  if (/inventory|item.*slot|bag|backpack|equipment|craft/.test(p)) return 'inventory';
  if (/loading|splash|boot|intro_screen/.test(p)) return 'loading';
  if (/notification|toast|popup|modal|alert|prompt|banner/.test(p)) return 'notification';
  if (/credit|acknowledgement|endroll/.test(p)) return 'credits';
  if (/\/hud\/|w_hud|bp_hud|minimap|crosshair|health|stamina|ammo|compass|reticle|objective/.test(p)) return 'hud';
  if (/\/ui\/|\/umg\/|\/widgets?\/|w_|wb_|wbp_|slate|button|label|textblock/.test(p)) return 'ui';
  return 'unknown';
}

export function isFontComposite(font: GameFontAsset): boolean {
  return font.format === 'composite' || font.storageKind === 'composite_font' || font.unrealClass === 'CompositeFont';
}

export function isFontOfflineAtlas(font: GameFontAsset): boolean {
  return Boolean(font.isOfflineAtlas || font.storageKind === 'offline_atlas');
}

export function isFontEmbedded(font: GameFontAsset): boolean {
  return font.storageKind === 'embedded_fontface' || (font.format === 'uasset' && !isFontComposite(font) && !isFontOfflineAtlas(font));
}

export function resolveCompositeSubFaces(fonts: GameFontAsset[]): Map<string, string[]> {
  const byNormPath = new Map<string, GameFontAsset>();
  const byBaseName = new Map<string, GameFontAsset[]>();
  for (const f of fonts) {
    byNormPath.set(normalizeAssetPackagePath(f.internalPath), f);
    const base = normalizeAssetPackagePath(f.internalPath).split('/').pop() || '';
    if (base) {
      const list = byBaseName.get(base) ?? [];
      list.push(f);
      byBaseName.set(base, list);
    }
  }

  const childrenMap = new Map<string, string[]>();
  for (const parent of fonts) {
    if (!isFontComposite(parent)) continue;
    const resolvedIds: string[] = [];
    for (const sub of parent.compositeSubFaces ?? []) {
      let target: GameFontAsset | undefined;
      if (sub.resolvedGameFontId) {
        target = fonts.find((x) => x.id === sub.resolvedGameFontId);
      }
      if (!target && sub.fontAssetPath) {
        target = byNormPath.get(normalizeAssetPackagePath(sub.fontAssetPath));
      }
      if (!target && sub.name) {
        const cleanName = (sub.name.includes(':') ? sub.name.slice(sub.name.indexOf(':') + 1) : sub.name)
          .trim()
          .toLowerCase()
          .replace(/\.(uasset|ufont|ttf|otf)$/i, '');
        const candidates = byBaseName.get(cleanName) ?? [];
        // Only resolve by bare name when unambiguous (single match)
        if (candidates.length === 1 && candidates[0].id !== parent.id) {
          target = candidates[0];
        }
      }
      if (target && target.id !== parent.id && !resolvedIds.includes(target.id)) {
        resolvedIds.push(target.id);
      }
    }
    childrenMap.set(parent.id, resolvedIds);
  }
  return childrenMap;
}

/**
 * Builds an accurate direct + transitive font reference graph and Screen Usage Map.
 * Uses full package paths for CompositeFont sub-face resolution to prevent bare-name collisions.
 */
export function buildFontReferenceGraph(
  fonts: GameFontAsset[],
  userFonts: UserFontItem[] = [],
): {
  edgesByFontId: Map<string, FontReferenceEdge[]>;
  categoriesByFontId: Map<string, FontReferenceCategory[]>;
  sharedFontIds: Set<string>;
  screenUsage: FontScreenUsageEntry[];
  compositeChildrenById: Map<string, string[]>;
} {
  const userById = new Map(userFonts.map((u) => [u.id, u]));
  const compositeChildrenById = resolveCompositeSubFaces(fonts);
  const edgesByFontId = new Map<string, FontReferenceEdge[]>();

  const pushEdge = (fontId: string, edge: FontReferenceEdge) => {
    const list = edgesByFontId.get(fontId) ?? [];
    const norm = normalizeAssetPackagePath(edge.assetPath);
    if (!norm) return;
    const existing = list.find(
      (e) => normalizeAssetPackagePath(e.assetPath) === norm && e.relation === edge.relation,
    );
    if (existing) return;
    // Upgrade transitive to direct if we already had direct, skip duplicate transitive
    if (edge.relation === 'transitive' && list.some((e) => normalizeAssetPackagePath(e.assetPath) === norm && e.relation === 'direct')) {
      return;
    }
    list.push(edge);
    edgesByFontId.set(fontId, list);
  };

  // Seed direct edges from each font's own recorded edges and referencedByAssets
  for (const font of fonts) {
    for (const edge of font.referenceEdges ?? []) {
      pushEdge(font.id, {
        ...edge,
        category: edge.category || classifyFontReferenceCategory(edge.assetPath),
      });
    }
    for (const refPath of font.referencedByAssets ?? []) {
      pushEdge(font.id, {
        assetPath: refPath,
        assetName: refPath.split('/').pop(),
        category: classifyFontReferenceCategory(refPath),
        relation: 'direct',
      });
    }
  }

  // Propagate parent CompositeFont references transitively to resolved child FontFace/.ufont assets
  // (up to 3 hops to handle nested composites safely without cycles)
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const [parentId, childIds] of compositeChildrenById.entries()) {
      const parent = fonts.find((f) => f.id === parentId);
      if (!parent) continue;
      const parentEdges = edgesByFontId.get(parentId) ?? [];
      for (const childId of childIds) {
        const before = (edgesByFontId.get(childId) ?? []).length;
        for (const pe of parentEdges) {
          pushEdge(childId, {
            assetPath: pe.assetPath,
            assetName: pe.assetName,
            assetClass: pe.assetClass,
            category: pe.category,
            relation: 'transitive',
            viaAssetPath: parent.internalPath,
          });
        }
        // Also add composite parent itself as a direct referrer when no outer widget edge exists
        if (parentEdges.length === 0) {
          pushEdge(childId, {
            assetPath: parent.internalPath,
            assetName: parent.assetName || parent.name,
            assetClass: 'CompositeFont',
            category: classifyFontReferenceCategory(parent.internalPath),
            relation: 'direct',
          });
        }
        if ((edgesByFontId.get(childId) ?? []).length > before) changed = true;
      }
    }
    if (!changed) break;
  }

  const categoriesByFontId = new Map<string, FontReferenceCategory[]>();
  const sharedFontIds = new Set<string>();
  const screenBuckets = new Map<FontReferenceCategory, Map<string, FontScreenUsageEntry['fonts'][number]>>();

  for (const font of fonts) {
    const edges = edgesByFontId.get(font.id) ?? [];
    const cats = new Set<FontReferenceCategory>();
    for (const c of font.referencedCategories ?? []) {
      if (c && c !== 'unknown') cats.add(c);
    }
    for (const e of edges) {
      if (e.category && e.category !== 'unknown') cats.add(e.category);
    }
    if (cats.size === 0) {
      const selfCat = classifyFontReferenceCategory(font.internalPath);
      if (selfCat !== 'unknown') cats.add(selfCat);
    }
    const catArr = Array.from(cats).sort((a, b) => FONT_CATEGORY_META[a].order - FONT_CATEGORY_META[b].order);
    categoriesByFontId.set(font.id, catArr);

    const concreteCats = catArr.filter((c) => c !== 'unknown' && c !== 'ui');
    if (concreteCats.length >= 2 || edges.length >= 3) {
      sharedFontIds.add(font.id);
    }

    const repFont = font.replacementFontId ? userById.get(font.replacementFontId) : undefined;
    const replaced = Boolean(font.replacementFontId || (font.hasGeorgianGlyphs && font.georgianCoveragePct >= 95) || font.noReplacementNeeded);
    const wf = computeFontWorkflowStatus(font, font.replacementFontId);

    for (const cat of catArr) {
      let bucket = screenBuckets.get(cat);
      if (!bucket) {
        bucket = new Map();
        screenBuckets.set(cat, bucket);
      }
      const hasDirect = edges.some((e) => e.category === cat && e.relation === 'direct');
      bucket.set(font.id, {
        fontId: font.id,
        fontName: font.assetName || font.name,
        internalPath: font.internalPath,
        relation: hasDirect || edges.length === 0 ? 'direct' : 'transitive',
        replaced,
        replacementFontName: repFont?.name ?? font.replacementFontId,
        workflowStatus: wf,
      });
    }
  }

  const orderedCats = (Object.keys(FONT_CATEGORY_META) as FontReferenceCategory[])
    .filter((c) => c !== 'unknown')
    .sort((a, b) => FONT_CATEGORY_META[a].order - FONT_CATEGORY_META[b].order);

  const screenUsage: FontScreenUsageEntry[] = orderedCats
    .filter((cat) => screenBuckets.has(cat))
    .map((cat) => {
      const list = Array.from(screenBuckets.get(cat)!.values());
      const coveredCount = list.filter((f) => f.replaced).length;
      const unreplacedCount = list.length - coveredCount;
      const status: FontScreenUsageEntry['status'] =
        list.length === 0
          ? 'none'
          : unreplacedCount === 0
            ? 'covered'
            : coveredCount > 0
              ? 'partial'
              : 'unreplaced';
      return {
        category: cat,
        labelKa: FONT_CATEGORY_META[cat].labelKa,
        labelEn: FONT_CATEGORY_META[cat].labelEn,
        fonts: list,
        coveredCount,
        unreplacedCount,
        status,
      };
    });

  return { edgesByFontId, categoriesByFontId, sharedFontIds, screenUsage, compositeChildrenById };
}

/**
 * Computes exact Unicode ranges covering Georgian Mkhedruli, Mtavruli,
 * punctuation, and any additional non-ASCII symbols present in translated texts.
 */
export function deriveUnicodeRangesFromTexts(
  texts: string[],
): Array<{ from: number; to: number; label: string }> {
  const ranges: Array<{ from: number; to: number; label: string }> = [
    { from: 0x10a0, to: 0x10ff, label: 'Georgian (Mkhedruli & Asomtavruli)' },
    { from: 0x1c90, to: 0x1cbf, label: 'Georgian Extended (Mtavruli)' },
    { from: 0x2d00, to: 0x2d2f, label: 'Georgian Supplement (Nuskhuri)' },
    { from: 0x2010, to: 0x2027, label: 'General Punctuation' },
  ];

  const extras = new Set<number>();
  for (const text of texts) {
    if (!text) continue;
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined || cp < 0x80) continue;
      const covered = ranges.some((r) => cp >= r.from && cp <= r.to);
      if (!covered) extras.add(cp);
    }
  }

  const sorted = Array.from(extras).sort((a, b) => a - b);
  let i = 0;
  while (i < sorted.length) {
    const start = sorted[i];
    let end = start;
    while (i + 1 < sorted.length && sorted[i + 1] <= end + 2) {
      i++;
      end = sorted[i];
    }
    ranges.push({ from: start, to: end, label: `Extra U+${start.toString(16).toUpperCase()}` });
    i++;
  }
  return ranges;
}

export function computeFontInventoryBreakdown(fonts: GameFontAsset[]): FontInventoryBreakdown {
  let gameFonts = 0;
  let engineFonts = 0;
  let fontFace = 0;
  let compositeFont = 0;
  let ufont = 0;
  let standaloneSfnt = 0;
  let embeddedFontFace = 0;
  let offlineAtlas = 0;
  let alreadyGeorgian = 0;
  let needsGeorgian = 0;
  let assigned = 0;
  let validated = 0;
  let manualInspection = 0;
  let noReplacementNeeded = 0;
  let stale = 0;
  let failed = 0;

  for (const f of fonts) {
    if (f.assetCategory === 'engine' || f.internalPath.replace(/\\/g, '/').toLowerCase().startsWith('engine/')) {
      engineFonts++;
    } else {
      gameFonts++;
    }
    if (f.unrealClass === 'FontFace' || isFontEmbedded(f)) fontFace++;
    if (isFontComposite(f)) compositeFont++;
    if (f.format === 'ufont' || f.storageKind === 'ufont_container') ufont++;
    if (f.format === 'ttf' || f.format === 'otf' || f.storageKind === 'standalone_sfnt') standaloneSfnt++;
    if (isFontEmbedded(f)) embeddedFontFace++;
    if (isFontOfflineAtlas(f)) offlineAtlas++;
    if (f.isStale) stale++;
    if (f.lastBuildStatus === 'failed') failed++;
    if (f.noReplacementNeeded) noReplacementNeeded++;
    if (f.replacementFontId) assigned++;
    if (f.rebuildValidated || f.lastBuildStatus === 'validated') validated++;
    const compat = computeFontCompatibility(f);
    if (compat === 'manual_inspection') manualInspection++;
    if (f.hasGeorgianGlyphs && f.georgianCoveragePct >= 95) {
      alreadyGeorgian++;
    } else if (!f.noReplacementNeeded && !f.replacementFontId && compat !== 'unsupported') {
      needsGeorgian++;
    }
  }

  return {
    total: fonts.length,
    gameFonts,
    engineFonts,
    fontFace,
    compositeFont,
    ufont,
    standaloneSfnt,
    embeddedFontFace,
    offlineAtlas,
    alreadyGeorgian,
    needsGeorgian,
    assigned,
    validated,
    manualInspection,
    noReplacementNeeded,
    stale,
    failed,
  };
}

function hasUnbalancedRichTextTags(text: string): boolean {
  // Detects Unreal RichText tags like <Bold>...</> or <Sub>text</>
  const openRe = /<([A-Za-z][A-Za-z0-9_.-]*)(?:\s[^>]*)?>/g;
  const closeRe = /<\/>|<\/([A-Za-z][A-Za-z0-9_.-]*)>/g;
  const opens = (text.match(openRe) ?? []).length;
  const closes = (text.match(closeRe) ?? []).length;
  return opens !== closes;
}

export function auditSubtitlePipeline(params: {
  fonts: GameFontAsset[];
  userFonts?: UserFontItem[];
  entries?: TranslationEntry[];
  graph?: ReturnType<typeof buildFontReferenceGraph>;
}): SubtitleFontAuditReport {
  const userFonts = params.userFonts ?? [];
  const entries = params.entries ?? [];
  const graph = params.graph ?? buildFontReferenceGraph(params.fonts, userFonts);
  const userById = new Map(userFonts.map((u) => [u.id, u]));

  const subtitleFonts = params.fonts.filter((f) => {
    const cats = graph.categoriesByFontId.get(f.id) ?? [];
    return cats.includes('subtitle') || cats.includes('dialogue');
  });
  const unreplacedSubtitleFonts = subtitleFonts.filter(
    (f) => !f.replacementFontId && !(f.hasGeorgianGlyphs && f.georgianCoveragePct >= 95) && !f.noReplacementNeeded,
  );

  const subtitleWidgetRefs = new Set<string>();
  const dialogueWaveRefs = new Set<string>();
  for (const f of params.fonts) {
    const edges = graph.edgesByFontId.get(f.id) ?? [];
    for (const e of edges) {
      const low = e.assetPath.toLowerCase();
      if (low.includes('subtitlewidget') || low.includes('subtitleassetuserdata') || low.includes('caption')) {
        subtitleWidgetRefs.add(e.assetPath);
      }
      if (low.includes('dialoguewave') || low.includes('soundwave') || low.includes('dialogue')) {
        dialogueWaveRefs.add(e.assetPath);
      }
    }
  }

  let emptyOrInvisibleEntries = 0;
  let unbalancedRichTextEntries = 0;
  let unresolvedMaskEntries = 0;
  for (const entry of entries) {
    const t = entry.translatedText ?? '';
    const src = entry.sourceText ?? '';
    if (!t) continue;
    if (src.trim().length > 0 && INVISIBLE_ONLY_RE.test(t)) {
      emptyOrInvisibleEntries++;
    }
    if (hasUnbalancedRichTextTags(t) && !hasUnbalancedRichTextTags(src)) {
      unbalancedRichTextEntries++;
    }
    if (UNRESOLVED_MASK_RE.test(t)) {
      unresolvedMaskEntries++;
    }
  }

  const fontsMissingMtavruli = Array.from(
    new Set(
      subtitleFonts
        .map((f) => (f.replacementFontId ? userById.get(f.replacementFontId) : undefined))
        .filter((u): u is UserFontItem => Boolean(u && u.inspection?.mkhedruliComplete && !u.inspection?.mtavruliComplete))
        .map((u) => u.name),
    ),
  );

  const findings: FontDiagnosticIssue[] = [];

  for (const sf of unreplacedSubtitleFonts) {
    findings.push({
      id: `sub-unrep-${sf.id}`,
      fontId: sf.id,
      fontName: sf.assetName || sf.name,
      assetPath: sf.internalPath,
      severity: 'error',
      category: 'unreplaced_subtitle',
      problemKa: `სუბტიტრების/დიალოგის ფონტი "${sf.assetName || sf.name}" არ არის ჩანაცვლებული ქართული ფონტით.`,
      problemEn: `Subtitle/dialogue font "${sf.assetName || sf.name}" has no Georgian replacement assigned.`,
      evidence: (graph.edgesByFontId.get(sf.id) ?? []).slice(0, 3).map((e) => e.assetPath).join(', ') || sf.internalPath,
      recommendationKa: 'მიანიჭეთ სრული მხედრული+მთავრული TTF/OTF ფონტი (მაგ. Noto Sans Georgian) და თავიდან ააგეთ პაჩი.',
      recommendationEn: 'Assign a full Mkhedruli+Mtavruli TTF/OTF font (e.g. Noto Sans Georgian) and rebuild the patch.',
      autoFixable: computeFontCompatibility(sf) !== 'unsupported',
    });
  }

  if (fontsMissingMtavruli.length > 0) {
    findings.push({
      id: 'sub-missing-mtavruli',
      fontName: fontsMissingMtavruli.join(', '),
      assetPath: 'subtitle_pipeline',
      severity: 'warning',
      category: 'missing_mtavruli',
      problemKa: `სუბტიტრების ფონტს (${fontsMissingMtavruli.join(', ')}) აკლია მთავრული (U+1C90–U+1CBF).`,
      problemEn: `Assigned subtitle font(s) (${fontsMissingMtavruli.join(', ')}) lack Georgian Mtavruli uppercase (U+1C90–U+1CBF).`,
      evidence: `Missing range: U+1C90–U+1CBF`,
      recommendationKa: 'Unreal Engine-ის ToUpper() / ALL-CAPS სუბტიტრები შეიძლება უჩინარი ან X სიმბოლოებით გამოჩნდეს. შეცვალეთ სრული ფონტით.',
      recommendationEn: 'Unreal Engine ToUpper() / ALL-CAPS subtitles can render blank or as X symbols. Switch to a complete Mkhedruli+Mtavruli font.',
      autoFixable: false,
    });
  }

  if (emptyOrInvisibleEntries > 0) {
    findings.push({
      id: 'sub-invisible-entries',
      fontName: 'Translation Entries',
      assetPath: 'locres_strings',
      severity: 'error',
      category: 'subtitle_text',
      problemKa: `${emptyOrInvisibleEntries} ნათარგმნი სტრიქონი შეიცავს მხოლოდ უხილავ/ცარიელ სიმბოლოებს.`,
      problemEn: `${emptyOrInvisibleEntries} translated string(s) contain only whitespace or invisible characters.`,
      evidence: `count=${emptyOrInvisibleEntries}`,
      recommendationKa: 'შეამოწმეთ თარგმანების რედაქტორში ცარიელი ან zero-width სტრიქონები.',
      recommendationEn: 'Inspect and fix whitespace-only or zero-width translated strings in the editor.',
      autoFixable: false,
    });
  }

  if (unbalancedRichTextEntries > 0) {
    findings.push({
      id: 'sub-richtext-unbalanced',
      fontName: 'RichText Markup',
      assetPath: 'locres_strings',
      severity: 'warning',
      category: 'subtitle_text',
      problemKa: `${unbalancedRichTextEntries} სტრიქონში RichText ტეგები არასწორად არის დახურული — UE-მ შეიძლება სუბტიტრი დამალოს.`,
      problemEn: `${unbalancedRichTextEntries} entry(ies) have unbalanced RichText tags — Unreal may discard or hide the subtitle text.`,
      evidence: `count=${unbalancedRichTextEntries}`,
      recommendationKa: 'დააბალანსეთ <Tag>...</> წყვილები პრობლემურ სტრიქონებში.',
      recommendationEn: 'Balance <Tag>...</> pairs in affected entries.',
      autoFixable: false,
    });
  }

  if (unresolvedMaskEntries > 0) {
    findings.push({
      id: 'sub-unresolved-mask',
      fontName: 'Replacement Chars',
      assetPath: 'locres_strings',
      severity: 'error',
      category: 'subtitle_text',
      problemKa: `${unresolvedMaskEntries} სტრიქონში ნაპოვნია დაზიანებული სიმბოლოები (□,  ან MISSING მარკერები).`,
      problemEn: `${unresolvedMaskEntries} entry(ies) contain replacement/tofu characters (□, , or MISSING tokens).`,
      evidence: `count=${unresolvedMaskEntries}`,
      recommendationKa: 'გაასუფთავეთ და ხელახლა თარგმნეთ დაზიანებული სტრიქონები.',
      recommendationEn: 'Fix corrupted replacement characters before building.',
      autoFixable: false,
    });
  }

  const hasError = findings.some((f) => f.severity === 'error');
  const hasWarning = findings.some((f) => f.severity === 'warning');
  const status: SubtitleFontAuditReport['status'] = hasError ? 'error' : hasWarning ? 'warning' : 'ok';

  const summaryKa =
    subtitleFonts.length === 0
      ? 'პირდაპირი სუბტიტრების ფონტის კავშირი ჯერ არ აღმოჩნდა — გაუშვით სკანირება და გადაამოწმეთ Engine/Game CompositeFont ფონტები.'
      : unreplacedSubtitleFonts.length > 0
        ? `სუბტიტრების ${unreplacedSubtitleFonts.length}/${subtitleFonts.length} ფონტი ჩაუნაცვლებელია — სავარაუდო მიზეზი უჩინარი/X სუბტიტრებისთვის.`
        : hasError || hasWarning
          ? `სუბტიტრების ${subtitleFonts.length} ფონტი მინიჭებულია, მაგრამ ნაპოვნია ${findings.length} გაფრთხილება.`
          : `სუბტიტრების ${subtitleFonts.length} ფონტი და ტექსტის ფორმატი სუფთაა.`;

  const summaryEn =
    subtitleFonts.length === 0
      ? 'No direct subtitle font reference was detected yet — re-run scan and inspect Engine/Game CompositeFont assets.'
      : unreplacedSubtitleFonts.length > 0
        ? `${unreplacedSubtitleFonts.length}/${subtitleFonts.length} subtitle/dialogue font(s) lack Georgian replacements — likely cause of blank or X subtitles.`
        : hasError || hasWarning
          ? `All ${subtitleFonts.length} subtitle font(s) are assigned, with ${findings.length} audit finding(s).`
          : `All ${subtitleFonts.length} subtitle font(s) and text entries passed checks.`;

  return {
    status,
    subtitleFontCount: subtitleFonts.length,
    unreplacedSubtitleFontCount: unreplacedSubtitleFonts.length,
    subtitleFontNames: subtitleFonts.map((f) => f.assetName || f.name),
    unreplacedSubtitleFontNames: unreplacedSubtitleFonts.map((f) => f.assetName || f.name),
    subtitleWidgetRefs: Array.from(subtitleWidgetRefs),
    dialogueWaveRefs: Array.from(dialogueWaveRefs),
    emptyOrInvisibleEntries,
    unbalancedRichTextEntries,
    unresolvedMaskEntries,
    fontsMissingMtavruli,
    findings,
    summaryKa,
    summaryEn,
  };
}

/**
 * One-Click Font Diagnostics across the entire discovered inventory,
 * reference graph, composite sub-faces, build results, and subtitle pipeline.
 */
export function diagnoseFontInventory(params: {
  fonts: GameFontAsset[];
  userFonts?: UserFontItem[];
  entries?: TranslationEntry[];
}): FontDiagnosticsReport {
  const fonts = params.fonts ?? [];
  const userFonts = params.userFonts ?? [];
  const userById = new Map(userFonts.map((u) => [u.id, u]));
  const graph = buildFontReferenceGraph(fonts, userFonts);
  const breakdown = computeFontInventoryBreakdown(fonts);
  const subtitleAudit = auditSubtitlePipeline({
    fonts,
    userFonts,
    entries: params.entries,
    graph,
  });

  const issues: FontDiagnosticIssue[] = [...subtitleAudit.findings];
  const seenIssueIds = new Set(issues.map((i) => i.id));

  const addIssue = (issue: FontDiagnosticIssue) => {
    if (seenIssueIds.has(issue.id)) return;
    seenIssueIds.add(issue.id);
    issues.push(issue);
  };

  // Detect engine-only scan
  const hasGameFont = fonts.some(
    (f) => f.assetCategory !== 'engine' && !f.internalPath.replace(/\\/g, '/').toLowerCase().startsWith('engine/content/slate/fonts/'),
  );
  if (fonts.length > 0 && !hasGameFont) {
    addIssue({
      id: 'engine-only-scan',
      fontName: 'Game Font Inventory',
      assetPath: 'Engine/Content/Slate/Fonts',
      severity: 'warning',
      category: 'engine_only_scan',
      problemKa: 'სკანირებაში ნაპოვნია მხოლოდ Engine Slate (.ttf) ფონტები.',
      problemEn: 'Only Engine/Content/Slate/Fonts/*.ttf assets were discovered.',
      evidence: `total=${fonts.length}`,
      recommendationKa: 'გადაამოწმეთ QartuUeHelper და AES გასაღები, შემდეგ ხელახლა გაუშვით Scan Game Fonts.',
      recommendationEn: 'Verify QartuUeHelper and AES key, then re-run Scan Game Fonts to discover game FontFace/CompositeFont/.ufont assets.',
      autoFixable: false,
    });
  }

  for (const font of fonts) {
    const compat = computeFontCompatibility(font);
    const name = font.assetName || font.name;
    const cats = graph.categoriesByFontId.get(font.id) ?? [];

    if (font.isStale) {
      addIssue({
        id: `stale-${font.id}`,
        fontId: font.id,
        fontName: name,
        assetPath: font.internalPath,
        severity: 'info',
        category: 'stale_asset',
        problemKa: `"${name}" ბოლო სკანირებისას არქივში აღარ მოიძებნა (შენახულია ისტორიაში).`,
        problemEn: `"${name}" was not found in the latest scan (preserved in history).`,
        evidence: font.lastScannedAt || 'unknown scan time',
        recommendationKa: 'თუ თამაში განახლდა, შეამოწმეთ ახალი ფონტის მისამართი.',
        recommendationEn: 'If the game updated, inspect whether the font moved to a new path.',
        autoFixable: false,
      });
    }

    if (font.lastBuildStatus === 'failed') {
      addIssue({
        id: `build-fail-${font.id}`,
        fontId: font.id,
        fontName: name,
        assetPath: font.internalPath,
        severity: 'error',
        category: 'build_failed',
        problemKa: `"${name}"-ის გადაწყობა ვერ მოხერხდა.`,
        problemEn: `Rebuilding "${name}" failed during the last build.`,
        evidence: font.lastBuildError || 'Unknown rebuild error',
        recommendationKa: 'იხილეთ ტექნიკური შეცდომა დეტალებში და შეამოწმეთ ორიგინალი აქტივის ფორმატი.',
        recommendationEn: 'Inspect the technical error and verify the source asset container format.',
        autoFixable: false,
      });
    } else if (font.lastBuildStatus === 'skipped' && font.replacementFontId) {
      addIssue({
        id: `build-skip-${font.id}`,
        fontId: font.id,
        fontName: name,
        assetPath: font.internalPath,
        severity: 'warning',
        category: 'build_skipped',
        problemKa: `"${name}" მინიჭებულია, მაგრამ ბოლო ბილდში გამოტოვებული იყო.`,
        problemEn: `"${name}" is assigned but was skipped in the last build.`,
        evidence: font.lastBuildError || font.lastBuildMethod || 'skipped',
        recommendationKa: 'გადაამოწმეთ CompositeFont ქვე-ფონტები ან ამოიღეთ ორიგინალი აქტივი არქივიდან.',
        recommendationEn: 'Verify CompositeFont sub-face resolution or extract the original asset from the archive.',
        autoFixable: false,
      });
    }

    if (isFontOfflineAtlas(font)) {
      addIssue({
        id: `offline-${font.id}`,
        fontId: font.id,
        fontName: name,
        assetPath: font.internalPath,
        severity: 'warning',
        category: 'offline_atlas',
        problemKa: `"${name}" არის წინასწარ დახატული Offline bitmap ატლასი.`,
        problemEn: `"${name}" is a pre-rendered Offline bitmap font atlas.`,
        evidence: `unrealClass=${font.unrealClass ?? 'UFont'}, storageKind=offline_atlas`,
        recommendationKa: 'ავტომატური SFNT ჩანაცვლება შეუძლებელია; საჭიროა UE-ში ახალი ატლასის გენერაცია ან runtime CompositeFont გადამისამართება.',
        recommendationEn: 'Direct SFNT swap is unsupported; requires regenerating the atlas in UE or runtime CompositeFont fallback.',
        autoFixable: false,
      });
      continue;
    }

    if (compat === 'manual_inspection') {
      addIssue({
        id: `manual-${font.id}`,
        fontId: font.id,
        fontName: name,
        assetPath: font.internalPath,
        severity: 'warning',
        category: 'manual_inspection',
        problemKa: `"${name}" საჭიროებს ხელით ინსპექციას.`,
        problemEn: `"${name}" requires manual inspection before replacement.`,
        evidence: `format=${font.format}, extractionState=${font.extractionState ?? 'unknown'}`,
        recommendationKa: 'გადაამოწმეთ თანმხლები .ufont/.uexp ფაილები ან ხელახლა დაასკანირეთ თამაში.',
        recommendationEn: 'Inspect companion .ufont/.uexp files or re-scan the game.',
        autoFixable: false,
      });
    }

    if (isFontComposite(font)) {
      const childIds = graph.compositeChildrenById.get(font.id) ?? [];
      const unmappedSubs = (font.compositeSubFaces ?? []).filter((sub) => {
        if (sub.resolvedGameFontId) {
          const target = fonts.find((x) => x.id === sub.resolvedGameFontId);
          return !target || (!target.replacementFontId && !target.hasGeorgianGlyphs && !target.noReplacementNeeded);
        }
        return childIds.length === 0;
      });
      if (unmappedSubs.length > 0 && !font.noReplacementNeeded) {
        addIssue({
          id: `comp-unmapped-${font.id}`,
          fontId: font.id,
          fontName: name,
          assetPath: font.internalPath,
          severity: 'warning',
          category: 'composite_unmapped',
          problemKa: `CompositeFont "${name}"-ის ${unmappedSubs.length} ქვე-ფონტს არ აქვს ქართული ჩანაცვლება.`,
          problemEn: `CompositeFont "${name}" has ${unmappedSubs.length} sub-face(s) without Georgian replacements.`,
          evidence: unmappedSubs.slice(0, 4).map((s) => s.name).join(', '),
          recommendationKa: 'მიანიჭეთ ქართული ფონტი თითოეულ ქვე-ფონტს ან თავად CompositeFont კონტეინერს.',
          recommendationEn: 'Assign a Georgian font to each referenced sub-face or to this CompositeFont container.',
          autoFixable: true,
        });
      }
      if (font.compositeSubFaces?.some((s) => !s.characterRanges?.length)) {
        addIssue({
          id: `comp-range-${font.id}`,
          fontId: font.id,
          fontName: name,
          assetPath: font.internalPath,
          severity: 'info',
          category: 'composite_missing_range',
          problemKa: `CompositeFont "${name}"-ის ზოგიერთ ქვე-ფონტს არ აქვს მითითებული Unicode დიაპაზონი.`,
          problemEn: `Some sub-faces in CompositeFont "${name}" do not declare explicit Unicode character ranges.`,
          evidence: 'missing characterRanges metadata',
          recommendationKa: 'ბილდისას შესაძლებელია U+10A0–U+10FF და U+1C90–U+1CBF დიაპაზონების დამატება.',
          recommendationEn: 'During rebuild, Georgian ranges U+10A0–U+10FF and U+1C90–U+1CBF can be routed.',
          autoFixable: false,
        });
      }
    }

    if (
      !font.hasGeorgianGlyphs &&
      !font.replacementFontId &&
      !font.noReplacementNeeded &&
      compat !== 'unsupported' &&
      !cats.includes('subtitle') &&
      !cats.includes('dialogue')
    ) {
      const catText = cats.length > 0 ? cats.join(', ') : font.assetCategory || 'game';
      addIssue({
        id: `missing-ka-${font.id}`,
        fontId: font.id,
        fontName: name,
        assetPath: font.internalPath,
        severity: cats.some((c) => c === 'menu' || c === 'settings' || c === 'hud') ? 'warning' : 'info',
        category: cats.length > 0 ? 'unreplaced_screen' : 'missing_georgian',
        problemKa: `"${name}" (${catText}) არ შეიცავს ქართულ გლიფებს.`,
        problemEn: `"${name}" (${catText}) lacks Georgian glyphs and has no replacement assigned.`,
        evidence: `coverage=${font.georgianCoveragePct}%`,
        recommendationKa: 'მიანიჭეთ ქართული ფონტი ან მონიშნეთ "ჩანაცვლება არ სჭირდება".',
        recommendationEn: 'Assign a Georgian replacement font or mark it as "No Replacement Needed".',
        autoFixable: true,
      });
    }

    if (font.replacementFontId) {
      const rep = userById.get(font.replacementFontId);
      if (rep?.inspection) {
        const liveCoverage =
          params.entries && params.entries.length > 0
            ? evaluateLiveProjectCharCoverage(params.entries, rep.inspection)
            : null;
        const combinedMissingProjectChars = Array.from(
          new Set([...(rep.inspection.projectMissingChars ?? []), ...(liveCoverage?.missingChars ?? [])]),
        );
        if (rep.inspection.mkhedruliComplete && !rep.inspection.mtavruliComplete && !seenIssueIds.has('sub-missing-mtavruli')) {
          addIssue({
            id: `rep-mtavruli-${font.id}`,
            fontId: font.id,
            fontName: name,
            assetPath: font.internalPath,
            severity: 'warning',
            category: 'missing_mtavruli',
            problemKa: `მინიჭებულ ფონტს "${rep.name}" აკლია მთავრული (U+1C90–U+1CBF).`,
            problemEn: `Assigned font "${rep.name}" lacks Georgian Mtavruli uppercase (U+1C90–U+1CBF).`,
            evidence: `${name} -> ${rep.name}`,
            recommendationKa: 'აირჩიეთ ფონტი სრული მხედრული+მთავრული მხარდაჭერით.',
            recommendationEn: 'Select a font with complete Mkhedruli and Mtavruli coverage.',
            autoFixable: false,
          });
        }
        if (combinedMissingProjectChars.length > 0) {
          addIssue({
            id: `rep-proj-${font.id}`,
            fontId: font.id,
            fontName: name,
            assetPath: font.internalPath,
            severity: 'warning',
            category: 'missing_project_chars',
            problemKa: `"${rep.name}"-ს აკლია პროექტის თარგმანში გამოყენებული ${combinedMissingProjectChars.length} სიმბოლო.`,
            problemEn: `"${rep.name}" is missing ${combinedMissingProjectChars.length} character(s) used in project translations.`,
            evidence: combinedMissingProjectChars.slice(0, 10).join(' '),
            recommendationKa: 'შეარჩიეთ უფრო სრული ფონტი ან შეცვალეთ იშვიათი სიმბოლოები.',
            recommendationEn: 'Choose a font covering these characters or normalize rare symbols in translations.',
            autoFixable: false,
          });
        }
        if (rep.inspection.metrics?.isVariableFont) {
          addIssue({
            id: `rep-var-${font.id}`,
            fontId: font.id,
            fontName: name,
            assetPath: font.internalPath,
            severity: 'info',
            category: 'variable_font',
            problemKa: `"${rep.name}" არის ცვლადი ფონტი (fvar table).`,
            problemEn: `"${rep.name}" is a variable font (contains fvar table).`,
            evidence: `format=${rep.format}`,
            recommendationKa: 'Unreal Engine-ში სტატიკური TTF/OTF წონა უფრო საიმედოა.',
            recommendationEn: 'Prefer static TTF/OTF weights for reliable rendering in Unreal Engine.',
            autoFixable: false,
          });
        }
      }
    }

    if (graph.sharedFontIds.has(font.id) && !font.replacementFontId && !font.hasGeorgianGlyphs) {
      addIssue({
        id: `shared-${font.id}`,
        fontId: font.id,
        fontName: name,
        assetPath: font.internalPath,
        severity: 'info',
        category: 'shared_font',
        problemKa: `"${name}" გამოიყენება რამდენიმე ეკრანზე — ჩანაცვლება გავლენას მოახდენს ყველაზე.`,
        problemEn: `"${name}" is shared across multiple UI screens — replacing it updates all of them.`,
        evidence: cats.join(', '),
        recommendationKa: 'დარწმუნდით, რომ არჩეული წონა და ზომა კარგად ჩანს ყველა კავშირში.',
        recommendationEn: 'Verify the chosen weight and metrics look balanced across all referencing screens.',
        autoFixable: true,
      });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    breakdown,
    issues,
    screenUsage: graph.screenUsage,
    subtitleAudit,
    errorCount: issues.filter((i) => i.severity === 'error').length,
    warningCount: issues.filter((i) => i.severity === 'warning').length,
    infoCount: issues.filter((i) => i.severity === 'info').length,
    autoFixableCount: issues.filter((i) => i.autoFixable).length,
  };
}
