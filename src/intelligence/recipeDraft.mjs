// Deterministic evidence-backed recipe draft assembler (Mission 17).
// Strictly separates AI visual detections (qwen3.5:2b) from rule-based recipe structuring.
// NEVER uses rejected or unverified observations as trusted recipe inputs.
// NEVER invents exact metric quantities (grams/ml/spoons) from 2D visual frames.

function canonicalKey(label) {
  const s = String(label || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (/(?:chilli|chili)(?:es|s)?$/.test(s)) return s.replace(/(?:chilli|chili)(?:es|s)?$/, "chili");
  if (s.endsWith("ies") && s.length > 4) return `${s.slice(0, -3)}y`;
  if (s.endsWith("oes") && s.length > 4) return s.slice(0, -2);
  if (s.endsWith("s") && !s.endsWith("ss") && s.length > 4) return s.slice(0, -1);
  return s;
}

function titleCase(str) {
  return String(str || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

function deriveTitleFromFileName(fileName, ingredientNames) {
  const raw = String(fileName || "")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/^vidssave\.com[_-]*/i, "")
    .replace(/#[a-z0-9_]+/gi, " ")
    .replace(/\b(480p|720p|1080p|hd|shorts|viral|recipe|video|clip|homemade|street|style)\b/gi, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Deduplicate repeated words (e.g., "Momos Chutney Spicy Momos Chutney" -> "Momos Chutney Spicy")
  const seen = new Set();
  const deduped = [];
  for (const word of raw.split(" ")) {
    const low = word.toLowerCase();
    if (low.length < 2 || seen.has(low)) continue;
    seen.add(low);
    deduped.push(word);
    if (deduped.length >= 4) break;
  }

  if (deduped.length >= 2) {
    return `${titleCase(deduped.join(" "))} (Video Draft)`;
  }
  if (ingredientNames.length > 0) {
    return `${titleCase(ingredientNames.slice(0, 2).join(" & "))} Dish (Video Draft)`;
  }
  return "Family Video Recipe Draft";
}

function inferDishType(fileName, ingredientNames) {
  const text = `${fileName || ""} ${ingredientNames.join(" ")}`.replace(/[_-]+/g, " ").toLowerCase();
  if (/\b(chutney|sauce|dip)\b/.test(text)) return "chutney";
  if (/\b(dal|varan|sambar|rasam)\b/.test(text)) return "dal";
  if (/\b(bhakri|roti|chapati|paratha|naan|poli)\b/.test(text)) return "bread";
  if (/\b(poha|momo|dumpling|pakoda|bhajiya|vada|samosa|snack)\b/.test(text)) return "snack";
  if (/\b(rice|pulao|biryani|khichdi|bhat)\b/.test(text)) return "rice";
  if (/\b(sabzi|bhaji|zunka)\b/.test(text)) return "dry_sabzi";
  if (/\b(curry|gravy|masala|pithla)\b/.test(text)) return "curry";
  return "other";
}

function formatStageLabel(stageKey) {
  const map = {
    preparation: "Preparation",
    ingredient_addition: "Ingredient Addition",
    cooking: "Active Cooking",
    mixing: "Mixing & Combining",
    finishing: "Finishing",
    serving: "Serving & Plating"
  };
  return map[stageKey] || titleCase(String(stageKey || "cooking").replace(/_/g, " "));
}

function buildEvidenceRef(obs) {
  return {
    observationId: obs.observationId || obs.detectionId,
    frameId: obs.frameId,
    timestampSec: Number(obs.timestampSec || 0),
    timestampFormatted: obs.timestampFormatted || "00:00.0",
    category: obs.category,
    label: String(obs.correctedLabel || obs.prediction || obs.label || "").trim().toLowerCase(),
    verificationStatus: obs.verificationStatus,
    confidence: Number(obs.confidence || 0),
    visualEvidence: obs.visualEvidence || "",
    thumbnailUrl: obs.thumbnailUrl || null
  };
}

export function buildRecipeDraftFromAnalysis(analysis, options = {}) {
  const allObservations = Array.isArray(analysis?.observations) ? analysis.observations : [];

  // Trust boundary: ONLY user-confirmed or user-corrected observations enter the recipe draft.
  const trusted = [];
  const excludedCounts = { rejected: 0, unverified: 0 };
  const verifiedCounts = { confirmed: 0, corrected: 0 };

  for (const obs of allObservations) {
    const status = obs.verificationStatus || "unverified";
    if (status === "confirmed") {
      verifiedCounts.confirmed += 1;
      trusted.push(obs);
    } else if (status === "corrected") {
      verifiedCounts.corrected += 1;
      trusted.push(obs);
    } else if (status === "rejected") {
      excludedCounts.rejected += 1;
    } else {
      excludedCounts.unverified += 1;
    }
  }

  trusted.sort((a, b) => (a.timestampSec || 0) - (b.timestampSec || 0));

  // 1. Trusted Ingredients (deduplicated by canonical key, never inventing exact metric quantities)
  const ingMap = new Map();
  for (const obs of trusted.filter((o) => o.category === "ingredient")) {
    const finalLabel = String(obs.correctedLabel || obs.prediction || obs.label || "").trim().toLowerCase();
    const key = canonicalKey(finalLabel);
    if (!key) continue;

    const ref = buildEvidenceRef(obs);
    const existing = ingMap.get(key);
    if (!existing) {
      const hasVisualApprox = Boolean(obs.approxQuantity && String(obs.approxQuantity).trim());
      ingMap.set(key, {
        name: titleCase(finalLabel),
        quantity: null, // Never invent exact metric numbers from 2D frames
        unit: null,
        andaazUnit: "",
        familyMeasurement: "",
        provenance: "user_confirmed",
        verificationStatus: obs.verificationStatus,
        originalPrediction: obs.verificationStatus === "corrected" ? (obs.prediction || obs.label) : null,
        quantitySource: hasVisualApprox ? "visually_observed" : "estimated",
        quantityConfidence: hasVisualApprox ? "low" : "none",
        quantityEstimate: hasVisualApprox
          ? {
              label: String(obs.approxQuantity).trim(),
              confidenceLabel: "low",
              provenance: "visually_observed",
              note: "Rough visual cue only — verify or enter exact/family measurement."
            }
          : {
              label: "Not measurable from video",
              confidenceLabel: "none",
              provenance: "estimated",
              note: "Supply exact quantity, andaaz gesture, or leave 'By taste'."
            },
        visualConfidence: Number(obs.confidence || 0),
        notes: `${obs.verificationStatus === "corrected" ? "User corrected" : "User confirmed"} at ${ref.timestampFormatted} (${Math.round(ref.confidence * 100)}% visual confidence).`,
        category: "other",
        evidenceRefs: [ref]
      });
    } else {
      existing.evidenceRefs.push(ref);
      existing.visualConfidence = Math.max(existing.visualConfidence, ref.confidence);
      if (obs.verificationStatus === "corrected") {
        existing.verificationStatus = "corrected";
      }
      if (obs.approxQuantity && existing.quantityConfidence === "none") {
        existing.quantitySource = "visually_observed";
        existing.quantityConfidence = "low";
        existing.quantityEstimate = {
          label: String(obs.approxQuantity).trim(),
          confidenceLabel: "low",
          provenance: "visually_observed",
          note: "Rough visual cue only — verify or enter exact/family measurement."
        };
      }
    }
  }
  const ingredients = [...ingMap.values()];

  // 2. Trusted Utensils
  const utensilMap = new Map();
  for (const obs of trusted.filter((o) => o.category === "utensil")) {
    const label = String(obs.correctedLabel || obs.prediction || obs.label || "").trim().toLowerCase();
    const key = canonicalKey(label);
    if (!key) continue;
    const ref = buildEvidenceRef(obs);
    if (!utensilMap.has(key)) {
      utensilMap.set(key, {
        name: titleCase(label),
        provenance: "user_confirmed",
        verificationStatus: obs.verificationStatus,
        evidenceRefs: [ref]
      });
    } else {
      utensilMap.get(key).evidenceRefs.push(ref);
    }
  }
  const utensils = [...utensilMap.values()];

  // 3. Trusted Cooking Stages & Preparation Steps (grouped strictly from confirmed/corrected timeline)
  const trustedStages = trusted.filter((o) => o.category === "stage");
  const trustedActions = trusted.filter((o) => o.category === "action");
  const stages = [];
  const preparationSteps = [];

  if (trustedStages.length > 0) {
    // Group consecutive observations of the same stage name into chronological segments
    const segments = [];
    for (const st of trustedStages) {
      const stageKey = String(st.correctedLabel || st.prediction || st.label || "cooking").trim().toLowerCase().replace(/\s+/g, "_");
      const last = segments[segments.length - 1];
      if (last && last.stageKey === stageKey) {
        last.endSec = Math.max(last.endSec, Number(st.timestampSec || 0));
        last.endFormatted = st.timestampFormatted || last.endFormatted;
        last.stageObs.push(st);
      } else {
        segments.push({
          stageKey,
          startSec: Number(st.timestampSec || 0),
          startFormatted: st.timestampFormatted || "00:00.0",
          endSec: Number(st.timestampSec || 0),
          endFormatted: st.timestampFormatted || "00:00.0",
          stageObs: [st]
        });
      }
    }

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const nextStart = segments[i + 1]?.startSec ?? null;
      const windowMin = seg.startSec - 5;
      const windowMax = nextStart !== null ? Math.max(seg.endSec + 2, nextStart - 1) : seg.endSec + 10;

      const matchingIngs = [...new Set(
        trusted
          .filter((o) => o.category === "ingredient" && (o.timestampSec || 0) >= windowMin && (o.timestampSec || 0) <= windowMax)
          .map((o) => String(o.correctedLabel || o.prediction || o.label || "").trim().toLowerCase())
      )];
      const matchingUtensils = [...new Set(
        trusted
          .filter((o) => o.category === "utensil" && (o.timestampSec || 0) >= windowMin && (o.timestampSec || 0) <= windowMax)
          .map((o) => String(o.correctedLabel || o.prediction || o.label || "").trim().toLowerCase())
      )];
      const matchingActions = [...new Set(
        trustedActions
          .filter((o) => (o.timestampSec || 0) >= windowMin && (o.timestampSec || 0) <= windowMax)
          .map((o) => String(o.correctedLabel || o.prediction || o.label || "").trim().toLowerCase())
      )];

      const timeRange = seg.startFormatted === seg.endFormatted
        ? seg.startFormatted
        : `${seg.startFormatted}–${seg.endFormatted}`;

      const parts = [`Confirmed ${formatStageLabel(seg.stageKey).toLowerCase()} stage (${timeRange})`];
      if (matchingActions.length > 0) parts.push(`observed actions: ${matchingActions.join(", ")}`);
      if (matchingIngs.length > 0) parts.push(`with ${matchingIngs.join(", ")}`);
      if (matchingUtensils.length > 0) parts.push(`using ${matchingUtensils.join(", ")}`);
      const instruction = `${parts.join(" — ")}. Review and add exact heat, duration, and sensory cues.`;

      const segRefs = [
        ...seg.stageObs.map(buildEvidenceRef),
        ...trustedActions
          .filter((o) => (o.timestampSec || 0) >= windowMin && (o.timestampSec || 0) <= windowMax)
          .map(buildEvidenceRef)
      ].slice(0, 12);

      const estSec = Math.max(30, Math.round((seg.endSec - seg.startSec) || 60));
      const stageEntry = {
        order: i + 1,
        name: `${formatStageLabel(seg.stageKey)} (${timeRange})`,
        stageCategory: seg.stageKey,
        instruction,
        expectedDurationSec: estSec,
        durationProvenance: "estimated",
        heatLevel: "medium",
        heatProvenance: "estimated",
        sensoryCues: [],
        dadiTip: "",
        provenance: "user_confirmed",
        generationMethod: "deterministic_rule",
        evidenceRefs: segRefs
      };
      stages.push(stageEntry);
      if (seg.stageKey === "preparation" || seg.stageKey === "ingredient_addition") {
        preparationSteps.push({
          stepNumber: preparationSteps.length + 1,
          timestampFormatted: timeRange,
          instruction,
          provenance: "user_confirmed",
          evidenceRefs: segRefs
        });
      }
    }
  } else if (trustedActions.length > 0 || ingredients.length > 0) {
    // No explicit stage was confirmed, but confirmed actions or ingredients exist — build one honest placeholder step
    const actionNames = [...new Set(trustedActions.map((a) => String(a.correctedLabel || a.prediction || a.label).trim().toLowerCase()))];
    const ingNames = ingredients.map((i) => i.name.toLowerCase());
    const firstTs = trusted[0]?.timestampFormatted || "00:00.0";
    const lastTs = trusted[trusted.length - 1]?.timestampFormatted || firstTs;
    const range = firstTs === lastTs ? firstTs : `${firstTs}–${lastTs}`;

    const instruction = actionNames.length > 0
      ? `Confirmed actions (${actionNames.join(", ")}) with ${ingNames.length ? ingNames.join(", ") : "confirmed items"} (${range}). Please break into detailed cooking steps and supply heat/timing.`
      : `Confirmed ingredients (${ingNames.join(", ")}) observed at ${range}, but no cooking stages or actions were confirmed. Please write your family's cooking steps below.`;

    const refs = (trustedActions.length > 0 ? trustedActions : trusted).slice(0, 10).map(buildEvidenceRef);
    stages.push({
      order: 1,
      name: `Cooking Steps Needed (${range})`,
      stageCategory: "cooking",
      instruction,
      expectedDurationSec: 180,
      durationProvenance: "estimated",
      heatLevel: "medium",
      heatProvenance: "estimated",
      sensoryCues: [],
      dadiTip: "",
      provenance: trustedActions.length > 0 ? "user_confirmed" : "estimated",
      generationMethod: "deterministic_rule",
      evidenceRefs: refs
    });
  }

  // 4. Honest Missing-Information Prompts (never fabricate missing facts)
  const missingInformation = [];
  const hasAnyTrusted = trusted.length > 0;
  const readyToSave = ingredients.length > 0 && stages.length > 0;

  if (!hasAnyTrusted) {
    missingInformation.push({
      field: "confirmed_observations",
      severity: "blocking",
      message: excludedCounts.unverified > 0
        ? `No observations have been confirmed or corrected yet (${excludedCounts.unverified} AI predictions are still unverified). Confirm or correct observations from the video first — rejected and unverified predictions are never trusted automatically.`
        : "No confirmed or corrected observations exist for this video. Run AI Video Analysis and confirm/correct observations, or enter your recipe manually."
    });
  } else {
    if (ingredients.length === 0) {
      missingInformation.push({
        field: "ingredients",
        severity: "blocking",
        message: "No ingredients were confirmed from the video. Confirm/correct at least one ingredient observation or add ingredients manually below."
      });
    }
    if (trustedStages.length === 0) {
      missingInformation.push({
        field: "stages",
        severity: "warning",
        message: "No cooking stages were confirmed from the video. Review and expand the cooking instructions manually before saving."
      });
    }
    if (trustedActions.length === 0) {
      missingInformation.push({
        field: "actions",
        severity: "info",
        message: "No cooking actions (e.g., stirring, pouring, boiling) were confirmed. Add your family technique notes to each step."
      });
    }
    missingInformation.push({
      field: "quantities",
      severity: "warning",
      message: "Exact ingredient quantities cannot be measured from 2D video frames. Enter metric quantities, Andaaz gestures, or family measurements (or leave as 'By taste')."
    });
    missingInformation.push({
      field: "heat_and_sensory_cues",
      severity: "info",
      message: "Heat levels, servings, exact cook time, and sensory cues (aroma, texture, oil separation) cannot be reliably read from video — please verify before saving."
    });
  }

  const ingredientNames = ingredients.map((i) => i.name);
  const suggestedTitle = String(options.title || "").trim() || deriveTitleFromFileName(analysis?.fileName, ingredientNames);
  const dishType = inferDishType(analysis?.fileName, ingredientNames);

  const descriptionParts = [
    `Evidence-backed recipe draft assembled from ${verifiedCounts.confirmed} confirmed and ${verifiedCounts.corrected} corrected visual observations`
  ];
  if (utensils.length > 0) {
    descriptionParts.push(`Confirmed utensils: ${utensils.map((u) => u.name).join(", ")}`);
  }
  if (excludedCounts.rejected > 0) {
    descriptionParts.push(`${excludedCounts.rejected} rejected AI prediction(s) excluded`);
  }

  return {
    mediaId: analysis?.mediaId || null,
    fileName: analysis?.fileName || null,
    readyToSave,
    sufficientEvidence: ingredients.length > 0 && (trustedStages.length > 0 || trustedActions.length > 0),
    title: suggestedTitle,
    titleProvenance: options.title ? "user_supplied" : "estimated",
    description: `${descriptionParts.join(". ")}.`,
    cuisine: String(options.cuisine || "Indian").trim(),
    dishType,
    difficulty: "medium",
    servings: 2,
    servingsProvenance: "estimated",
    prepTimeMin: 10,
    cookTimeMin: Math.max(5, Math.round(stages.reduce((acc, s) => acc + (s.expectedDurationSec || 60), 0) / 60)),
    visibility: "public",
    tags: ["video-backed", dishType].filter((t, i, arr) => t && arr.indexOf(t) === i),
    ingredients,
    utensils,
    preparationSteps,
    stages,
    missingInformation,
    provenanceBreakdown: {
      aiVisionModel: {
        provider: analysis?.provider || null,
        modelId: analysis?.modelId || null,
        modelVersion: analysis?.modelVersion || null,
        role: "Produced initial visual detections (ingredients, utensils, actions, stages) from extracted video frames."
      },
      humanVerification: {
        confirmedCount: verifiedCounts.confirmed,
        correctedCount: verifiedCounts.corrected,
        rejectedExcludedCount: excludedCounts.rejected,
        unverifiedExcludedCount: excludedCounts.unverified,
        rule: "Only confirmed and corrected observations are included; rejected and unverified predictions are excluded."
      },
      deterministicAssembler: {
        ruleId: "recipe_draft_assembler_v1",
        provenanceClass: "deterministic_rule",
        role: "Deterministically grouped confirmed observations into ingredients, utensils, timeline stages, and missing-info prompts without inventing quantities or steps."
      }
    },
    sourceVideo: {
      mediaId: analysis?.mediaId || null,
      fileName: analysis?.fileName || null,
      modelId: analysis?.modelId || null,
      modelVersion: analysis?.modelVersion || null,
      generatedByRule: "recipe_draft_assembler_v1",
      confirmedCount: verifiedCounts.confirmed,
      correctedCount: verifiedCounts.corrected,
      rejectedExcludedCount: excludedCounts.rejected,
      unverifiedExcludedCount: excludedCounts.unverified,
      confirmedUtensils: utensils.map((u) => u.name)
    }
  };
}
