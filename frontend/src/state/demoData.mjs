// Explicit sample dataset used ONLY when the user opts into Demo Mode.
// Never confused with real backend responses — every view displays the DEMO MODE banner when active.

export function createDemoState() {
  return {
    isDemo: true,
    user: {
      userId: "demo_aaji",
      email: "aaji.demo@andaazse.local",
      name: "Sunita Aaji (Demo)",
      role: "cook",
      kitchenRegion: "Pune, Maharashtra",
      handSize: "small"
    },
    recipes: [
      {
        recipeId: "demo_rcp_pithla",
        userId: "demo_aaji",
        authorName: "Sunita Aaji (Demo)",
        title: "Zanzanit Maharashtrian Pithla",
        description: "Velvety chickpea flour curry simmered slow on sim flame until raw besan aroma disappears and oil gleams at the rim.",
        cuisine: "Maharashtrian",
        dishType: "curry",
        difficulty: "medium",
        servings: 2,
        prepTimeMin: 10,
        cookTimeMin: 20,
        visibility: "public",
        lineage: "Sadashiv Peth Pune family recipe",
        tags: ["pithla", "besan", "maharashtrian", "comfort"],
        ingredients: [
          { name: "Besan (Gram flour)", quantity: 80, unit: "g", andaazUnit: "1 katori_standard", familyMeasurement: "1 level steel vati besan" },
          { name: "Garlic-green chili thecha", quantity: 10, unit: "g", andaazUnit: "2 chamach", familyMeasurement: "2 heaped tea spoons" },
          { name: "Oil", quantity: 20, unit: "ml", andaazUnit: "1 drizzle_circle", familyMeasurement: "1 swirl around kadhai" },
          { name: "Hing", quantity: null, unit: null, andaazUnit: "1 chutki", familyMeasurement: "1 tiny pinch after jeera" },
          { name: "Salt", quantity: 1, unit: "tsp", andaazUnit: "swad anusar", familyMeasurement: "By taste after first simmer" }
        ],
        stages: [
          { stageKey: "stg_1", order: 1, name: "Garlic-chili fodni", instruction: "Splutter rai, jeera, hing, curry leaves and crushed garlic-chili in warm oil.", expectedDurationSec: 180, heatLevel: "low", sensoryCues: ["mustard_splutter", "aroma_bloomed"], dadiTip: "Never burn the garlic—add water the moment raw sting softens." },
          { stageKey: "stg_2", order: 2, name: "Slow besan whisk & simmer", instruction: "Whisk lump-free besan slurry into simmering spiced water and cook covered on sim until glossy.", expectedDurationSec: 480, heatLevel: "sim", sensoryCues: ["kaccha_pan_nikalna", "thickened_glossy", "oil_separation"], dadiTip: "Stir continuously for the first 2 minutes so lumps never set." }
        ],
        createdAt: "2026-12-18T08:00:00.000Z",
        updatedAt: "2026-12-18T08:00:00.000Z"
      },
      {
        recipeId: "demo_rcp_poha",
        userId: "demo_aaji",
        authorName: "Sunita Aaji (Demo)",
        title: "Aaji's Kanda Poha",
        description: "Light, fluffy Pune-style flattened rice tempered with mustard seeds, peanuts, curry leaves, and fresh grated coconut.",
        cuisine: "Maharashtrian",
        dishType: "snack",
        difficulty: "easy",
        servings: 2,
        prepTimeMin: 10,
        cookTimeMin: 12,
        visibility: "public",
        lineage: "Aaji's Sunday morning staple",
        tags: ["poha", "breakfast", "maharashtrian", "quick"],
        ingredients: [
          { name: "Thick Poha", quantity: 100, unit: "g", andaazUnit: "2 mutthi", familyMeasurement: "2 heaped steel vati" },
          { name: "Peanuts (Shengdane)", quantity: 30, unit: "g", andaazUnit: "1 mutthi", familyMeasurement: "1 fistful roasted crisp" },
          { name: "Turmeric (Haldi)", quantity: 0.5, unit: "tsp", andaazUnit: "2 chutki", familyMeasurement: "2 pinches in fodni" },
          { name: "Salt", quantity: 0.75, unit: "tsp", andaazUnit: "swad anusar", familyMeasurement: "Light pinch over rested poha" }
        ],
        stages: [
          { stageKey: "stg_1", order: 1, name: "Rinse & rest poha", instruction: "Rinse thick poha gently in a colander and let rest 5 min until grains separate.", expectedDurationSec: 300, heatLevel: "off", sensoryCues: ["soft_separate_grains"], dadiTip: "Never soak thin poha in a bowl." },
          { stageKey: "stg_2", order: 2, name: "Fodni & onion sweat", instruction: "Splutter mustard seeds, roast shengdane crisp, then sweat onions with haldi.", expectedDurationSec: 240, heatLevel: "medium", sensoryCues: ["mustard_splutter", "translucent"] },
          { stageKey: "stg_3", order: 3, name: "Steam & finish", instruction: "Fold in poha, cover on sim for 2 minutes, finish with lemon and coriander.", expectedDurationSec: 180, heatLevel: "sim", sensoryCues: ["steam_wisp", "fluffy_separate"] }
        ],
        createdAt: "2026-12-17T07:30:00.000Z",
        updatedAt: "2026-12-17T07:30:00.000Z"
      },
      {
        recipeId: "demo_rcp_bhakri",
        userId: "demo_aaji",
        authorName: "Sunita Aaji (Demo)",
        title: "Tavyachi Jowar Bhakri",
        description: "Hand-patted sorghum flatbread glazed with water on a hot iron tawa and puffed over direct flame.",
        cuisine: "Maharashtrian",
        dishType: "bread",
        difficulty: "hard",
        servings: 2,
        prepTimeMin: 15,
        cookTimeMin: 15,
        visibility: "private",
        lineage: "Aaji's heirloom iron-tawa craft",
        tags: ["bhakri", "jowar", "maharashtrian"],
        ingredients: [
          { name: "Jowar flour (Jwari peeth)", quantity: 120, unit: "g", andaazUnit: "2 katori_small", familyMeasurement: "2 small vati jwari peeth" },
          { name: "Boiling water", quantity: 90, unit: "ml", andaazUnit: "andaaz se", familyMeasurement: "Just enough for crack-free dough" }
        ],
        stages: [
          { stageKey: "stg_1", order: 1, name: "Knead & thapne", instruction: "Knead jowar flour vigorously with warm water and pat into thin crack-free rounds.", expectedDurationSec: 360, heatLevel: "off", sensoryCues: ["crack_free_edges"] },
          { stageKey: "stg_2", order: 2, name: "Tawa roast & puff", instruction: "Roast on hot iron tawa, glaze top with water, flip when matte, puff over flame.", expectedDurationSec: 240, heatLevel: "high", sensoryCues: ["surface_matte", "full_puff"] }
        ],
        createdAt: "2026-12-16T18:00:00.000Z",
        updatedAt: "2026-12-16T18:00:00.000Z"
      }
    ],
    sessions: [
      {
        sessionId: "demo_ses_rohan_pithla",
        recipeId: "demo_rcp_pithla",
        title: "Zanzanit Maharashtrian Pithla (Learner Attempt)",
        cuisine: "Maharashtrian",
        dishType: "curry",
        servings: 2,
        status: "active",
        startedAt: "2026-12-19T09:00:00.000Z",
        expectedDurationSec: 660,
        actualDurationSec: null,
        progressPct: 50,
        sensoryNotes: "Besan thickened quickly on high flame.",
        stages: [
          { stageId: "demo_st_1", order: 1, name: "Garlic-chili fodni", instruction: "Splutter rai, jeera, hing, garlic-chili.", status: "completed", heatLevel: "medium", expectedDurationSec: 180, actualDurationSec: 170, expectedCues: ["mustard_splutter", "aroma_bloomed"], confirmedCues: ["mustard_splutter", "aroma_bloomed"], startedAt: "2026-12-19T09:00:00.000Z", completedAt: "2026-12-19T09:02:50.000Z" },
          { stageId: "demo_st_2", order: 2, name: "Slow besan whisk & simmer", instruction: "Simmer covered on sim until glossy.", status: "in_progress", heatLevel: "high", expectedDurationSec: 480, actualDurationSec: 220, expectedCues: ["kaccha_pan_nikalna", "thickened_glossy", "oil_separation"], confirmedCues: ["thickened_glossy"], startedAt: "2026-12-19T09:02:50.000Z", completedAt: null }
        ],
        frames: [
          { frameId: "demo_frm_1", stageId: "demo_st_1", timestampSec: 110, caption: "Mustard & curry leaf fodni crackling", visualCues: ["mustard_splutter"], cueEvaluation: { aiVisionApplied: false, stageCueCoveragePct: 50, warnings: [] }, createdAt: "2026-12-19T09:01:50.000Z" }
        ],
        observations: [
          { observationId: "demo_obs_1", stageId: "demo_st_2", modality: "speech_transcript", provenanceClass: "user_entered", source: "voice_note_manual", timestampSec: 240, evidenceQuality: "medium", confidence: 0.75, payload: { text: "Trying to keep flame on sim pe while stirring besan" }, createdAt: "2026-12-19T09:04:00.000Z" }
        ]
      }
    ],
    cookingDna: {
      archetype: "Patient Slow-Bhunai Specialist",
      flavorProfile: {
        spiceTolerance: 72,
        saltPreference: 54,
        tanginess: 68,
        richness: 60,
        sweetness: 38,
        aromaFocus: 88
      },
      tendencies: {
        avgTimingDeltaPct: 8.5,
        improvisationIndex: 48,
        preferredHeatStyle: "slow_simmer",
        avgOverallRating: 4.8,
        rescueSuccessRate: 100
      },
      stats: {
        totalSessions: 6,
        completedSessions: 5,
        totalRescues: 2,
        topCuisines: [{ name: "Maharashtrian", count: 4 }, { name: "North Indian", count: 1 }],
        topDishTypes: [{ name: "curry", count: 2 }, { name: "snack", count: 2 }, { name: "bread", count: 1 }]
      },
      gestureCalibrations: { mutthi: 0.9, chutki: 1.05 }
    },
    referencePatterns: [
      {
        patternId: "demo_pat_aaji_pithla",
        userId: "demo_aaji",
        cookLabel: "Sunita Aaji",
        title: "Aaji's Gold-Standard Pithla",
        recipeId: "demo_rcp_pithla",
        cuisine: "Maharashtrian",
        dishType: "curry",
        visibility: "public",
        notes: "Patience on sim flame is the whole secret—wait for raw besan smell to vanish completely.",
        totalReferenceDurationSec: 685,
        stageCount: 2,
        stageSignatures: [
          { order: 1, name: "Garlic-chili fodni", canonicalStage: "tempering", referenceDurationSec: 185, heatLevel: "low", keySensoryCues: ["mustard_splutter", "aroma_bloomed"], evidenceFrameCount: 1 },
          { order: 2, name: "Slow besan whisk & simmer", canonicalStage: "simmering", referenceDurationSec: 500, heatLevel: "sim", keySensoryCues: ["kaccha_pan_nikalna", "thickened_glossy", "oil_separation"], evidenceFrameCount: 2 }
        ],
        learnedHabits: {
          ingredientProportions: [
            { ingredient: "Besan (Gram flour)", quantity: 80, unit: "g", ratioToBase: 1, baseIngredient: "Besan (Gram flour)" },
            { ingredient: "Oil", quantity: 20, unit: "ml", ratioToBase: 0.25, baseIngredient: "Besan (Gram flour)" },
            { ingredient: "Garlic-green chili thecha", quantity: 10, unit: "g", ratioToBase: 0.13, baseIngredient: "Besan (Gram flour)" }
          ],
          cookingDurations: { totalSec: 685, byStage: [{ order: 1, name: "Garlic-chili fodni", sec: 185 }, { order: 2, name: "Slow besan whisk & simmer", sec: 500 }] },
          heatPreferences: { dominantHeatLevel: "sim", preferredHeatStyle: "slow_simmer", distribution: { low: 1, sim: 1 } },
          sensoryCues: ["mustard_splutter", "aroma_bloomed", "kaccha_pan_nikalna", "thickened_glossy", "oil_separation"],
          techniquePreferences: { archetype: "Patient Slow-Bhunai Specialist", improvisationIndex: 48, canonicalStageSequence: ["tempering", "simmering"] },
          familyMeasurements: [
            { ingredient: "Besan (Gram flour)", familyMeasurement: "1 level steel vati besan", andaazUnit: "1 katori_standard" },
            { ingredient: "Hing", familyMeasurement: "1 tiny pinch after jeera", andaazUnit: "1 chutki" }
          ],
          commonDeviations: [{ ingredient: "green chili", direction: "more", count: 3 }]
        },
        createdAt: "2026-12-18T12:00:00.000Z"
      }
    ],
    demoComparison: {
      engine: "personal_cooking_twin_compare_v2",
      aiModelUsed: false,
      provenanceClass: "model_prediction",
      sessionId: "demo_ses_rohan_pithla",
      referencePatternId: "demo_pat_aaji_pithla",
      referenceCookLabel: "Sunita Aaji",
      overallAlignmentScore: 65,
      alignmentRange: { min: 55, max: 75, marginPts: 10 },
      alignmentBand: "close_track",
      confidence: 0.55,
      confidenceBand: "medium",
      lowConfidence: false,
      confidenceReasons: [
        "1 conflicting observation(s) detected across session evidence."
      ],
      scoreBreakdown: {
        timingAlignmentScore: 70,
        sensoryCueAlignmentScore: 65,
        heatAndTechniqueScore: 55,
        weights: { timing: 0.4, sensoryCues: 0.4, heatAndTechnique: 0.2 }
      },
      telemetry: { stagesCompared: 2, totalReferenceStages: 2, stagesWithDirectEvidence: 2, warningFramesDetected: 0, rescuesTriggered: 0, conflictsCount: 1 },
      conflictsDetected: [
        { type: "heat_transcript_mismatch", severity: "medium", stageId: "demo_st_2", evidenceIds: ["demo_obs_1", "demo_st_2"], description: 'Transcript mentions low/sim heat ("trying to keep flame on sim pe") while stage heatLevel is "high".' }
      ],
      evidenceReferences: [
        { id: "demo_st_1", type: "stage", provenanceClass: "user_entered", stageOrder: 1, summary: 'Stage "Garlic-chili fodni" (completed, heat=medium)' },
        { id: "demo_frm_1", type: "evidence_frame", provenanceClass: "user_entered", stageOrder: 1, summary: "Mustard & curry leaf fodni crackling" },
        { id: "demo_obs_1", type: "observation:speech_transcript", provenanceClass: "user_entered", stageOrder: 2, summary: "Trying to keep flame on sim pe while stirring besan" }
      ],
      stageComparisons: [
        { order: 1, name: "Garlic-chili fodni", canonicalStage: "tempering", learnerStatus: "completed", referenceDurationSec: 185, learnerDurationSec: 170, deltaSec: -15, deltaPct: -8, pacingVerdict: "on_pace", referenceHeat: "low", learnerHeat: "medium", heatMatch: false, matchedCues: ["mustard_splutter", "aroma_bloomed"], missingCues: [], stageCueAlignmentPct: 100, coachingTip: "Your heat (medium) is higher than reference (low)—drop flame to prevent scorching." },
        { order: 2, name: "Slow besan whisk & simmer", canonicalStage: "simmering", learnerStatus: "in_progress", referenceDurationSec: 500, learnerDurationSec: 220, deltaSec: -280, deltaPct: -56, pacingVerdict: "in_progress", referenceHeat: "sim", learnerHeat: "high", heatMatch: false, matchedCues: ["thickened_glossy"], missingCues: ["kaccha_pan_nikalna", "oil_separation"], stageCueAlignmentPct: 35, coachingTip: "Check for missing sensory cues (kaccha_pan_nikalna, oil_separation) before advancing." }
      ],
      actionableNextSteps: [
        'Verify conflicting signals: Transcript mentions low/sim heat while stage heatLevel is "high".',
        "Check for missing sensory cues (kaccha_pan_nikalna, oil_separation) before advancing.",
        "Drop flame from high to sim so besan cooks through without clumping."
      ]
    },
    media: [],
    rescueHistory: [
      { rescueId: "demo_rsc_1", problemKey: "too_thick", dishType: "curry", urgency: "low", topFixId: "hot_water_splash", worked: true, feedbackNotes: "Hot water smoothed out the pithla immediately.", createdAt: "2026-12-18T11:20:00.000Z" }
    ],
    dadiTerms: [
      { termId: "dadi_tadka", term: "Tadka / Chhonk", hindiScript: "तड़का / छौंक", aliases: ["fodni", "phodni", "tadka", "baghar"], category: "technique", region: "Pan-Indian", meaning: "Blooming whole spices and aromatics in hot ghee or oil to unlock fat-soluble flavors.", approxMetric: "15 – 45 seconds", sensoryIndicators: ["mustard_splutter", "cumin crackles"], exampleUsage: "Pithla var mohri, jeera aani hingachi fodni ghal.", dadiTip: "Turn off flame before adding Kashmiri red chili powder so it turns bright red instead of burnt.", source: "curated" },
      { termId: "dadi_ek_katori", term: "Ek katori", hindiScript: "एक कटोरी", aliases: ["vati", "katori"], category: "measurement", region: "Pan-Indian", meaning: "Standard stainless-steel bowl used as the universal kitchen ratio vessel.", approxMetric: "140ml – 160ml (~120g raw dal)", sensoryIndicators: ["level to 85% full steel katori"], exampleUsage: "Ek vati besan sathi don vati paani.", dadiTip: "Use the SAME vati for both grain and water ratios.", source: "curated" },
      { termId: "dadi_tel_chhodna", term: "Tel chhodna", hindiScript: "तेल छोड़ना", aliases: ["oil separation", "ghee chhodna"], category: "sensory_cue", region: "Pan-Indian", meaning: "Visual cue when water evaporates from masala and glossy oil beads along the edges.", approxMetric: "Visual checkpoint", sensoryIndicators: ["oil_separation", "glossy sheen along rim"], exampleUsage: "Jab masala tel chhod de tabhi paani daalna.", dadiTip: "Adding water too early locks in raw onion/tomato aroma.", source: "curated" },
      { termId: "dadi_kaccha_pan_nikalna", term: "Kaccha pan nikalna", hindiScript: "कच्चापन निकलना", aliases: ["raw smell gone", "kaccha pan"], category: "sensory_cue", region: "Pan-Indian", meaning: "Cooking out the sharp pungent raw aroma of besan, ginger-garlic paste, or turmeric.", approxMetric: "5 – 8 minutes for besan", sensoryIndicators: ["nutty aroma rises", "steam stops stinging"], exampleUsage: "Besanacha kaccha pan nighel paryant sim var shijva.", dadiTip: "Trust your nose faster than a timer.", source: "curated" }
    ]
  };
}
