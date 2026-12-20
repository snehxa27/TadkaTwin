// Dish-aware culinary rescue playbook for real-time Indian cooking emergencies.
export const RESCUE_PLAYBOOK = {
  too_salty: {
    label: "Too Salty (Namak zyada ho gaya)",
    urgency: "medium",
    immediateAction: "Turn heat to low immediately so further evaporation does not concentrate the salt more.",
    fixes: [
      {
        id: "raw_potato_simmer",
        title: "Simmer peeled raw potato chunks",
        dishTypes: ["dal", "curry", "rice"],
        steps: [
          "Peel 1 medium potato and cut into 3–4 large chunks.",
          "Simmer in the dish for 8–10 minutes on low flame so starch absorbs excess brine.",
          "Remove potato pieces before serving (or keep if they fit the dish)."
        ],
        requiredPantry: ["potato"],
        recoveryTimeMin: 10,
        effectiveness: "high",
        tradeoff: "Slightly thickens the gravy."
      },
      {
        id: "atta_dough_balls",
        title: "Classic Dadi atta dough balls",
        dishTypes: ["dal", "curry"],
        steps: [
          "Knead 2 tbsp wheat flour (atta) with water into 2–3 firm unsalted marble-sized balls.",
          "Drop into simmering gravy for 6–8 minutes, then lift out cleanly with a slotted spoon."
        ],
        requiredPantry: ["atta"],
        recoveryTimeMin: 8,
        effectiveness: "high",
        tradeoff: "Zero flavor change; traditional North Indian fix."
      },
      {
        id: "unsalted_bulk_dilution",
        title: "Dilute with unsalted base & acid/fat",
        dishTypes: ["dal", "curry", "chutney"],
        steps: [
          "Add unsalted tomato puree, whisked curd/cream, or warm water + 1 tsp lemon juice or a pinch of sugar.",
          "Simmer 3 minutes and re-taste."
        ],
        requiredPantry: ["tomato", "curd", "cream", "lemon"],
        recoveryTimeMin: 5,
        effectiveness: "high",
        tradeoff: "Increases total portion volume slightly."
      },
      {
        id: "dry_sabzi_balance",
        title: "Bulk up dry sabzi with unsalted roasted besan or extra vegetable",
        dishTypes: ["dry_sabzi", "snack"],
        steps: [
          "Do NOT add water to dry sabzi—it turns mushy.",
          "Toss in 1–2 tbsp dry-roasted unsalted besan or quickly sauteed unsalted onion/potato, plus a squeeze of lemon."
        ],
        requiredPantry: ["besan", "lemon"],
        recoveryTimeMin: 6,
        effectiveness: "medium",
        tradeoff: "Adds nutty coating to the sabzi."
      }
    ]
  },

  too_spicy: {
    label: "Too Spicy (Mirch tez ho gayi)",
    urgency: "low",
    immediateAction: "Remove any whole green/red chilies floating on top immediately.",
    fixes: [
      {
        id: "dairy_fat_buffer",
        title: "Buffer capsaicin with ghee, cream, malai, or whisked dahi",
        dishTypes: ["dal", "curry", "dry_sabzi", "chutney"],
        steps: [
          "Lower flame to sim.",
          "Stir in 1 tbsp fresh malai/cream, 1 tsp desi ghee, or 2 tbsp room-temperature whisked dahi.",
          "Fat binds capsaicin and rounds off sharp chili heat immediately."
        ],
        requiredPantry: ["ghee", "cream", "curd"],
        recoveryTimeMin: 3,
        effectiveness: "high",
        tradeoff: "Makes the dish richer and slightly milder in color."
      },
      {
        id: "acid_sweet_counterbalance",
        title: "Counterbalance with lemon + pinch of jaggery/sugar",
        dishTypes: ["dal", "curry", "dry_sabzi", "rice", "chutney"],
        steps: [
          "Add 1/2 tsp lemon juice or amchur plus 1/4 tsp jaggery or sugar.",
          "Mix gently off heat and taste."
        ],
        requiredPantry: ["lemon", "sugar"],
        recoveryTimeMin: 2,
        effectiveness: "medium",
        tradeoff: "Adds a subtle bright finish."
      },
      {
        id: "nut_paste_enrichment",
        title: "Swirl in cashew or coconut milk paste",
        dishTypes: ["curry", "dal"],
        steps: [
          "Blend 6–8 soaked cashews with warm water (or use 3 tbsp coconut milk) and simmer 3 minutes."
        ],
        requiredPantry: ["cashews", "coconut_milk"],
        recoveryTimeMin: 6,
        effectiveness: "high",
        tradeoff: "Transforms gravy into a richer shahi/coastal style."
      }
    ]
  },

  burnt_bottom: {
    label: "Burnt Bottom (Neeche se lag gaya / jal gaya)",
    urgency: "critical",
    immediateAction: "STOP STIRRING IMMEDIATELY! Turn off heat and do NOT scrape the bottom of the pot.",
    fixes: [
      {
        id: "clean_pan_transfer",
        title: "Transfer unburnt top layer to a fresh pan",
        dishTypes: ["dal", "curry", "dry_sabzi", "rice", "sweet"],
        steps: [
          "Without disturbing the scorched crust at the bottom, gently scoop only the top 80–85% into a clean pan.",
          "Taste a spoonful to check how much smoke odor transferred."
        ],
        requiredPantry: [],
        recoveryTimeMin: 3,
        effectiveness: "high",
        tradeoff: "Small portion loss at the bottom saves the entire dish."
      },
      {
        id: "aroma_mask_rebalance",
        title: "Neutralize residual smoky smell with fresh tadka or cardamom",
        dishTypes: ["dal", "curry", "rice"],
        steps: [
          "For savory dal/curry: add a fresh ghee tadka with jeera, garlic, and 1/2 tsp lemon juice or 1 tbsp curd.",
          "For rice/biryani: lay a slice of white bread or half an onion on top, cover for 5 minutes to absorb smoke odor, then discard."
        ],
        requiredPantry: ["ghee", "lemon", "onion"],
        recoveryTimeMin: 6,
        effectiveness: "medium",
        tradeoff: "Works best if caught before bitter char mixed in."
      }
    ]
  },

  curdled_yogurt: {
    label: "Curdled Yogurt / Split Gravy (Dahi phat gaya)",
    urgency: "medium",
    immediateAction: "Take pan off high heat immediately to stop proteins from tightening further.",
    fixes: [
      {
        id: "besan_emulsion_blend",
        title: "Re-emulsify with warm blend or roasted besan slurry",
        dishTypes: ["curry", "dal"],
        steps: [
          "Remove whole spices (tej patta, cinnamon), let gravy cool slightly, and blend smooth—or whisk vigorously with 1 tsp roasted besan dissolved in 2 tbsp warm water.",
          "Return to sim flame and stir continuously until glossy."
        ],
        requiredPantry: ["besan"],
        recoveryTimeMin: 6,
        effectiveness: "high",
        tradeoff: "Slightly smoother, thicker restaurant-style gravy."
      },
      {
        id: "cream_rescue",
        title: "Smooth out with fresh cream/malai on sim",
        dishTypes: ["curry"],
        steps: [
          "Whisk 2 tbsp fresh cream or beaten malai into the warm (not boiling) gravy to visually smooth the texture."
        ],
        requiredPantry: ["cream"],
        recoveryTimeMin: 3,
        effectiveness: "medium",
        tradeoff: "Adds richness; best for mild curdling."
      }
    ]
  },

  too_watery: {
    label: "Too Watery (Patla ho gaya)",
    urgency: "low",
    immediateAction: "Uncover the lid so steam can escape freely.",
    fixes: [
      {
        id: "open_simmer_reduce",
        title: "Rapid open-pan reduction",
        dishTypes: ["dal", "curry", "chutney"],
        steps: [
          "Simmer uncovered on medium-high flame, stirring every minute until volume drops by 20–30%."
        ],
        requiredPantry: [],
        recoveryTimeMin: 8,
        effectiveness: "high",
        tradeoff: "Concentrates salt too—taste before adding any extra seasoning."
      },
      {
        id: "mash_or_besan_thicken",
        title: "Mash a portion or stir in roasted besan/sattu",
        dishTypes: ["dal", "curry"],
        steps: [
          "For dal or potato curry: mash 2 ladles against the side of the pot to release natural starch.",
          "Or dry-roast 1 tbsp besan for 90 seconds, whisk with warm water, and simmer 4 minutes."
        ],
        requiredPantry: ["besan"],
        recoveryTimeMin: 5,
        effectiveness: "high",
        tradeoff: "Natural body without dulling spices."
      }
    ]
  },

  too_thick: {
    label: "Too Thick / Clumpy (Gaadha ho gaya)",
    urgency: "low",
    immediateAction: "Lower heat so the bottom does not catch while thinning.",
    fixes: [
      {
        id: "hot_water_splash",
        title: "Thin gradually with HOT water (never cold)",
        dishTypes: ["dal", "curry", "chutney"],
        steps: [
          "Add boiling/hot water 2 tablespoons at a time while stirring.",
          "Cold water shocks the emulsion and dulls spice aroma; hot water integrates cleanly.",
          "Simmer 2 minutes and re-check salt."
        ],
        requiredPantry: [],
        recoveryTimeMin: 3,
        effectiveness: "high",
        tradeoff: "May need a tiny pinch of salt/garam masala after thinning."
      }
    ]
  },

  raw_masala_smell: {
    label: "Raw Masala / Onion-Garlic Smell (Kaccha pan)",
    urgency: "medium",
    immediateAction: "Keep cooking uncovered on low-medium heat before adding main vegetables or dal.",
    fixes: [
      {
        id: "ghee_bhunai_reset",
        title: "Extend bhunai with 1 tsp ghee and splashes of warm water",
        dishTypes: ["curry", "dal", "dry_sabzi"],
        steps: [
          "Add 1 tsp ghee/oil and cook on low-medium flame for 5–7 minutes, stirring frequently.",
          "Whenever masala sticks, splash 1 tbsp warm water and scrape until oil separates and aroma turns sweet-nutty."
        ],
        requiredPantry: ["ghee"],
        recoveryTimeMin: 7,
        effectiveness: "high",
        tradeoff: "Adds 5–7 minutes to cook time, completely fixes flavor."
      }
    ]
  },

  undercooked_dal: {
    label: "Undercooked / Hard Dal (Dal gali nahi)",
    urgency: "medium",
    immediateAction: "Do NOT add tomato, tamarind, or lemon yet—acid prevents lentils from softening.",
    fixes: [
      {
        id: "hot_water_pressure_finish",
        title: "Add hot water + 1 tsp oil and cook gently (or 2 whistles)",
        dishTypes: ["dal"],
        steps: [
          "Check water level; top up with boiling water and 1 tsp oil/ghee.",
          "Pressure cook 2 more whistles on medium flame (or simmer covered 15 min).",
          "Only if dal is very old and still stubborn: add a tiny chutki (1/8 tsp) of baking soda."
        ],
        requiredPantry: ["oil"],
        recoveryTimeMin: 12,
        effectiveness: "high",
        tradeoff: "Baking soda speeds softening but use sparingly to avoid soapy taste.",
        whyItHelps: "Hot water prevents thermal shock while gentle steam hydrates pectin in lentil seed coats; a pinch of alkaline baking soda breaks down stubborn pectin.",
        limitations: "Too much baking soda turns dal soapy and dulls bright turmeric color; avoid adding acid until dal is fully soft."
      }
    ]
  },

  undercooked: {
    label: "Undercooked Dish / Hard Vegetables or Grains (Kaccha reh gaya)",
    urgency: "medium",
    immediateAction: "Keep acid (lemon, amchur, tomato) out until tenderness is reached, and trap steam with a tight lid.",
    fixes: [
      {
        id: "covered_steam_splash",
        title: "Covered low-flame steam finish with warm water splash",
        dishTypes: ["dry_sabzi", "curry", "rice", "snack"],
        steps: [
          "Splash 2–3 tbsp hot water around the edges of the pan (or place a water-filled plate on top of the lid).",
          "Cook covered on sim flame for 5–8 minutes until vegetables or grains soften through."
        ],
        requiredPantry: [],
        recoveryTimeMin: 7,
        effectiveness: "high",
        tradeoff: "Slightly softens crisp edges on dry sabzi.",
        whyItHelps: "Trapped steam conducts heat far faster than dry air, finishing starches and vegetable cell walls evenly without scorching the bottom.",
        limitations: "If the dish was already heavily salted or acidified early, dense root vegetables take longer to soften."
      },
      {
        id: "besan_pithla_sim_extend",
        title: "Extend covered sim cook for raw besan/flour dishes",
        dishTypes: ["curry", "dal"],
        steps: [
          "Loosen with 2 tbsp hot water if thick, cover tightly, and simmer 5 minutes on lowest flame stirring every 2 minutes."
        ],
        requiredPantry: [],
        recoveryTimeMin: 5,
        effectiveness: "high",
        tradeoff: "Thickens slightly on cooling.",
        whyItHelps: "Flour starches (besan/jowar) need moist heat past 85°C to gelatinize completely and lose chalky rawness.",
        limitations: "Requires stirring to avoid sticking to thin-bottomed pans."
      }
    ]
  },

  overcooked: {
    label: "Overcooked / Mushy Dish (Zyada gal gaya)",
    urgency: "medium",
    immediateAction: "Remove from heat and uncover immediately—residual carryover steam continues softening the food.",
    fixes: [
      {
        id: "texture_contrast_rescue",
        title: "Restore bite with crunchy roasted toppings & dry-sauteed aromatics",
        dishTypes: ["dry_sabzi", "snack", "rice", "dal", "curry"],
        steps: [
          "Spread food loosely in a wide pan to halt carryover steaming.",
          "Fold in crisp textural contrast: roasted peanuts (shengdane), crisp curry leaves, crunchy raw onion, sev, or pan-seared paneer/tofu cubes."
        ],
        requiredPantry: ["peanuts", "onion"],
        recoveryTimeMin: 4,
        effectiveness: "high",
        tradeoff: "Shifts texture profile rather than restoring original firm vegetable bite.",
        whyItHelps: "Human palate perceives texture holistically—adding crisp elements offsets softness and revives mouthfeel immediately.",
        limitations: "Cannot physically un-soften collapsed cell walls; avoid over-stirring or the dish turns pasty."
      },
      {
        id: "repurpose_bharta_cutlet",
        title: "Embrace softness: finish as bharta, paratha stuffing, or creamy dal",
        dishTypes: ["dry_sabzi", "dal", "rice"],
        steps: [
          "For overcooked sabzi/poha: dry out excess moisture on medium heat with roasted besan + garam masala + lemon to turn into flavorful bharta or tikkis.",
          "For over-soft dal: whisk smooth with hot water and finish with smoky ghee tadka."
        ],
        requiredPantry: ["ghee", "lemon", "besan"],
        recoveryTimeMin: 6,
        effectiveness: "high",
        tradeoff: "Changes final dish format intentionally.",
        whyItHelps: "Turns a structural failure into an intentional traditional Indian texture where creaminess or mashability is prized.",
        limitations: "Works best if seasoning is balanced and nothing has scorched."
      }
    ]
  },

  sticky_rice: {
    label: "Sticky / Mushy Rice (Chawal chipak gaye)",
    urgency: "low",
    immediateAction: "Turn off heat and fluff gently with a fork—never stir aggressively with a flat spoon.",
    fixes: [
      {
        id: "steam_evaporate_spread",
        title: "Spread wide + dry steam release",
        dishTypes: ["rice"],
        steps: [
          "Spread rice immediately onto a wide thali/tray so trapped steam escapes.",
          "Sprinkle 1/2 tsp melted ghee and a few drops of lemon juice, then gently lift grains apart with a fork once steam subsides."
        ],
        requiredPantry: ["ghee", "lemon"],
        recoveryTimeMin: 5,
        effectiveness: "medium",
        tradeoff: "Recovers separation; if severely overcooked, repurpose as khichdi or lemon rice."
      }
    ]
  },

  too_sour: {
    label: "Too Sour (Khatta zyada ho gaya)",
    urgency: "low",
    immediateAction: "Taste before adding more tomatoes, amchur, or tamarind.",
    fixes: [
      {
        id: "jaggery_pinch_balance",
        title: "Balance acidity with jaggery/sugar + pinch of roasted cumin",
        dishTypes: ["dal", "curry", "dry_sabzi", "chutney"],
        steps: [
          "Add 1/4–1/2 tsp jaggery (gur) or sugar and stir for 2 minutes.",
          "If it is a creamy curry, 1 tbsp cream/malai also softens sharp tomato acidity."
        ],
        requiredPantry: ["sugar", "cream"],
        recoveryTimeMin: 3,
        effectiveness: "high",
        tradeoff: "Rounds out sharpness without tasting sweet if kept small."
      }
    ]
  },

  bland: {
    label: "Flat / Bland Flavor (Swad feeka lag raha hai)",
    urgency: "low",
    immediateAction: "Taste specifically for missing salt, missing acid, or missing aroma—usually one of the three.",
    fixes: [
      {
        id: "finishing_tadka_acid",
        title: "Wake up the dish with finishing tadka + acid + salt check",
        dishTypes: ["dal", "curry", "dry_sabzi", "rice", "chutney"],
        steps: [
          "Check salt first—a pinch often unlocks hidden spice flavors.",
          "Add a quick finishing ghee tadka (jeera, hing, garlic, Kashmiri mirch) or crushed kasuri methi + 1/4 tsp garam masala + squeeze of lemon."
        ],
        requiredPantry: ["ghee", "lemon", "garam_masala"],
        recoveryTimeMin: 4,
        effectiveness: "high",
        tradeoff: "Instant restaurant/home-style aroma lift."
      }
    ]
  }
};
