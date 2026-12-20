// Preloaded, strictly static Sample Demo Data for the Hackathon Judge Demo Mode (#/judge-demo).
// IMPORTANT: All entries below are clearly labelled fictional demonstration data — NEVER live AI outputs.
// No real user accounts, recipes, local storage, or AWS records are read or modified by this module.

export const JUDGE_DEMO_VIDEO_URL = "/demo-assets/cooking-twin-demo.mp4";
export const JUDGE_DEMO_VIDEO_SOURCE_PATH = ".local-storage/users/usr_3cb72412e5bd49a7/videos/med_5734894af9624a.mp4";

export const JUDGE_DEMO_STEPS = [
  { id: 1, title: "Meet the Cooks", shortTitle: "Meet the Cooks" },
  { id: 2, title: "Watch the Cooking Process", shortTitle: "Watch Process" },
  { id: 3, title: "Compare Cooking Styles", shortTitle: "Compare Styles" },
  { id: 4, title: "Understand the Cooking Twin", shortTitle: "How Twin Works" },
  { id: 5, title: "Explore the Recipe", shortTitle: "Explore Recipe" }
];

export function createJudgeDemoScenario() {
  return {
    dataLabel: "Sample Demo Data",
    disclaimer: "Sample Demo Data — preloaded fictional comparison for judging. No live AI inference or AWS write occurs in this walkthrough.",
    dish: {
      name: "Maharashtrian Poha",
      cuisine: "Maharashtrian",
      servings: 2,
      summary: "Everyday Pune-style Kanda Poha where soaking time, fodni heat, and covered steam determine whether grains stay light and separate."
    },
    video: {
      url: JUDGE_DEMO_VIDEO_URL,
      sourcePath: JUDGE_DEMO_VIDEO_SOURCE_PATH,
      caption: "Existing project cooking video reused to demonstrate Andaaz Se's built-in video playback and timestamped observation workflow (paired below with Sample Demo Data for Maharashtrian Poha)."
    },
    referenceCook: {
      id: "demo_cook_aaji",
      name: "Aaji (Grandmother)",
      role: "Reference Cook",
      region: "Pune, Maharashtra",
      styleTag: "Patient Sim-Flame Traditionalist",
      bio: "Cooks Maharashtrian Poha by instinct: rinses thick poha briefly in a colander, lets mustard seeds crackle on gentle medium heat, and steams covered on sim for fluffy grains.",
      totalDurationLabel: "12 min",
      heatPreference: "Low to Medium (Sim finish)",
      familyMeasurements: [
        "2 heaped steel vati thick poha",
        "1 mutthi peanuts (shengdane)",
        "2 chutki haldi (turmeric)",
        "1 drizzle circle oil around kadhai"
      ],
      utensils: ["Heavy kadhai", "Colander (chalni)", "Slotted flat spoon (zara)", "Tight-fitting lid"],
      actions: ["Gentle colander rinse", "Slow peanut roasting", "Tempered fodni", "Gentle folding", "Covered steam finish"],
      sequence: ["Rinse & rest poha", "Temper fodni & roast peanuts", "Sweat onions & haldi", "Fold poha & covered steam", "Garnish & serve"],
      stages: [
        { order: 1, name: "Rinse & rest poha", durationLabel: "5 min rest", heat: "Off", cue: "Grains separate when pressed lightly" },
        { order: 2, name: "Fodni & peanut roast", durationLabel: "2 min", heat: "Medium", cue: "Mustard seeds splutter cleanly; peanuts turn crisp" },
        { order: 3, name: "Onion sweat & haldi", durationLabel: "2 min", heat: "Low-Medium", cue: "Onions turn translucent without browning" },
        { order: 4, name: "Fold & covered steam", durationLabel: "2 min", heat: "Sim", cue: "Soft steam wisp under lid; fluffy separate grains" },
        { order: 5, name: "Garnish & serve", durationLabel: "1 min", heat: "Off", cue: "Fresh coriander, grated coconut, lemon squeeze off-flame" }
      ]
    },
    secondCook: {
      id: "demo_cook_sneha",
      name: "Sneha",
      role: "Second Cook (Learner)",
      region: "Pune, Maharashtra",
      styleTag: "Fast Weekday Cook",
      bio: "Recreating Aaji's Kanda Poha on a busy morning: rinses poha in a bowl, cooks onions hotter to save time, and folds uncovered without the final sim steam.",
      totalDurationLabel: "8 min",
      heatPreference: "Medium-High",
      familyMeasurements: [
        "~2 cups thick poha (estimated)",
        "Small handful peanuts",
        "Haldi sprinkled directly from spice box"
      ],
      utensils: ["Non-stick pan", "Mixing bowl", "Wooden spatula"],
      actions: ["Bowl soaking", "Fast onion saute", "Open-pan stirring"],
      sequence: ["Soak poha in bowl", "Temper fodni & onions together", "Add peanuts late", "Stir poha uncovered", "Serve"],
      stages: [
        { order: 1, name: "Soak poha in bowl", durationLabel: "3 min", heat: "Off", cue: "Slightly damp clumped grains" },
        { order: 2, name: "Fodni & onions together", durationLabel: "2 min", heat: "Medium-High", cue: "Onions browned slightly at edges" },
        { order: 3, name: "Add peanuts late", durationLabel: "1 min", heat: "Medium-High", cue: "Peanuts warmed briefly (not roasted first)" },
        { order: 4, name: "Stir poha uncovered", durationLabel: "1.5 min", heat: "Medium", cue: "Uncovered tossing; no covered steam stage" },
        { order: 5, name: "Serve", durationLabel: "0.5 min", heat: "Off", cue: "Served immediately; lemon timing not recorded" }
      ]
    },
    ingredients: [
      { name: "Thick Poha (Flattened rice)", aaji: "2 heaped steel vati (rinsed in colander)", sneha: "~2 cups (soaked in bowl)", status: "confirmed" },
      { name: "Peanuts (Shengdane)", aaji: "1 mutthi roasted crisp in fodni", sneha: "Small handful added after onions", status: "confirmed" },
      { name: "Onion & Green Chili", aaji: "Sweated translucent on low-medium", sneha: "Sauteed fast on medium-high", status: "confirmed" },
      { name: "Mustard Seeds & Curry Leaves", aaji: "Spluttered cleanly before onions", sneha: "Spluttered with onions", status: "confirmed" },
      { name: "Turmeric (Haldi) & Salt", aaji: "2 chutki haldi + salt over rested poha", sneha: "Sprinkled directly in pan (exact salt unavailable)", status: "uncertain" },
      { name: "Fresh Coriander, Coconut & Lemon", aaji: "Added off-flame right before serving", sneha: "Not captured in sample clip", status: "unavailable" }
    ],
    observations: [
      {
        id: "jd_obs_1",
        timestamp: "00:05",
        stage: "Preparation",
        category: "Ingredient",
        label: "Thick poha rinsed & rested",
        evidence: "Sample cue: drained grains staying separate in colander (Aaji) vs. bowl soak (Sneha).",
        status: "confirmed",
        recipeIncluded: true
      },
      {
        id: "jd_obs_2",
        timestamp: "00:15",
        stage: "Tempering (Fodni)",
        category: "Utensil",
        label: "Heavy kadhai & slotted flat spoon",
        evidence: "Sample cue: wide kadhai allows even heat while flat spoon folds poha without breaking grains.",
        status: "confirmed",
        recipeIncluded: true
      },
      {
        id: "jd_obs_3",
        timestamp: "00:25",
        stage: "Cooking",
        category: "Action",
        label: "Roasting peanuts before sweating onions",
        evidence: "Sample cue: Aaji crisps peanuts first; Sneha added peanuts later after onions.",
        status: "confirmed",
        recipeIncluded: true
      },
      {
        id: "jd_obs_4",
        timestamp: "00:35",
        stage: "Finishing",
        category: "Action",
        label: "Covered sim-flame steam (2 minutes)",
        evidence: "Sample cue: Aaji covered the kadhai on sim flame; Sneha skipped covering.",
        status: "confirmed",
        recipeIncluded: true
      },
      {
        id: "jd_obs_5",
        timestamp: "00:42",
        stage: "Seasoning",
        category: "Ingredient",
        label: "Exact salt & sugar pinch amount",
        evidence: "Uncertain — small white pinches cannot be measured reliably from 2D video alone.",
        status: "uncertain",
        recipeIncluded: false
      },
      {
        id: "jd_obs_6",
        timestamp: "00:50",
        stage: "Finishing",
        category: "Sensory Cue",
        label: "Aroma bloom & off-flame lemon squeeze",
        evidence: "Unavailable — aroma cannot be seen on video and Sneha's final garnish frame was not recorded.",
        status: "unavailable",
        recipeIncluded: false
      }
    ],
    comparison: {
      engineLabel: "Deterministic Rule Comparison (Sample Demo Data — No AI Accuracy Claimed)",
      similarities: [
        "Both cooks use the core Maharashtrian Poha base: thick poha, peanuts, onions, mustard seeds, curry leaves, and turmeric.",
        "Both complete tempering, onion sauteing, and poha folding in under 15 minutes.",
        "Both keep the dish as a quick 2-serving breakfast portion."
      ],
      differences: [
        {
          dimension: "Poha Hydration",
          aaji: "Rinses in a colander and rests 5 min so grains stay separate.",
          sneha: "Soaks in a bowl for 3 min, leaving slightly wetter clumped grains.",
          impact: "Controls fluffiness vs. stickiness."
        },
        {
          dimension: "Cooking Sequence (Peanuts)",
          aaji: "Roasts peanuts crisp in oil BEFORE adding onions.",
          sneha: "Adds peanuts AFTER onions are already sweating.",
          impact: "Late peanuts stay soft instead of crunchy."
        },
        {
          dimension: "Heat & Utensil",
          aaji: "Heavy kadhai on low-medium heat, finishing on sim flame.",
          sneha: "Non-stick pan on medium-high heat throughout.",
          impact: "Higher heat browns onion edges quickly before flavor blooms."
        },
        {
          dimension: "Covered Steam Finish",
          aaji: "Covers kadhai on sim for 2 minutes until soft steam wisps appear.",
          sneha: "Stirs uncovered and serves immediately.",
          impact: "Skipping covered steam leaves grains slightly dry on the outside."
        }
      ],
      missingEvidence: [
        "Exact salt and sugar quantities are unavailable from video alone and require cook confirmation.",
        "Aroma cues (mustard-curry leaf bloom) cannot be detected visually and rely on cook notes.",
        "Sneha's final garnish & lemon-squeeze step was not recorded in the sample session."
      ],
      insights: [
        {
          title: "Switch from bowl soak to a colander rinse",
          detail: "Drain thick poha in a colander and rest 5 minutes so excess water escapes before touching the pan."
        },
        {
          title: "Roast peanuts first in warm fodni oil",
          detail: "Moving peanuts ahead of onions (Aaji's Step 2) restores crunch without adding extra oil."
        },
        {
          title: "Lower flame and cover for 2 minutes at the end",
          detail: "Dropping from medium-high to sim under a lid lets trapped steam soften grains evenly."
        }
      ]
    },
    twinPipelineSteps: [
      {
        num: "01",
        title: "Video & Timestamped Frames",
        detail: "Cooking videos are uploaded to S3 and decoded out-of-band into timestamped frames so heavy processing stays off the API path."
      },
      {
        num: "02",
        title: "Structured Observations & Honest Uncertainty",
        detail: "Ingredients, utensils, actions, and stages are captured with frame timestamps; anything ambiguous or unmeasurable (like a pinch of salt or aroma) is marked Uncertain or Unavailable."
      },
      {
        num: "03",
        title: "Human Verification Gate",
        detail: "The cook confirms, corrects, or rejects observations. Unverified and unavailable items are never promoted into trusted recipe truth."
      },
      {
        num: "04",
        title: "Deterministic Cooking Twin Comparison",
        detail: "Structured cook profiles (sequence, heat, utensils, pacing, sensory cues) are compared with explainable rules — producing transparent coaching insights instead of black-box guesses."
      }
    ],
    recipeDraft: {
      title: "Aaji's Maharashtrian Kanda Poha (Evidence-Backed Sample Draft)",
      lineage: "Adapted from Aaji (Reference Cook) with Sneha's learning notes",
      note: "Only Confirmed sample observations are included below. Exact salt/garnish quantities are explicitly marked for cook confirmation — never invented from video.",
      confirmedIngredients: [
        { name: "Thick Poha", measurement: "2 heaped steel vati (Aaji's andaaz)", provenance: "Confirmed sample observation" },
        { name: "Peanuts (Shengdane)", measurement: "1 mutthi roasted first", provenance: "Confirmed sample observation" },
        { name: "Onion, Mustard Seeds & Curry Leaves", measurement: "1 medium onion + fodni basics", provenance: "Confirmed sample observation" },
        { name: "Turmeric (Haldi) & Salt", measurement: "Cook to supply exact amount (not measured from video)", provenance: "Uncertain — cook input required" }
      ],
      steps: [
        { step: 1, title: "Rinse & rest poha (5 min, heat off)", text: "Rinse thick poha gently in a colander and rest until grains separate cleanly.", source: "Confirmed (00:05)" },
        { step: 2, title: "Fodni & crisp peanuts (2 min, medium heat)", text: "Splutter mustard seeds and curry leaves in a heavy kadhai, then roast peanuts crisp before adding onions.", source: "Confirmed (00:15–00:25)" },
        { step: 3, title: "Sweat onions & fold poha (2 min, low-medium)", text: "Sweat onions until translucent with haldi, then gently fold in rested poha using a flat slotted spoon.", source: "Confirmed (00:25)" },
        { step: 4, title: "Covered steam finish (2 min, sim flame)", text: "Cover the kadhai on sim flame for 2 minutes until soft steam rises, then finish with fresh coriander and lemon off-flame.", source: "Confirmed (00:35)" }
      ]
    }
  };
}
