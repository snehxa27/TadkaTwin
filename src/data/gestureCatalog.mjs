// Physics-informed volume (ml) and spread tolerance for traditional Indian cooking gestures & utensils.
export const GESTURE_SPECS = {
  chutki: {
    id: "chutki",
    label: "Chutki (2-finger pinch)",
    hindiName: "चुटकी",
    baseVolumeMl: 0.65,
    uncertaintyPct: 0.25,
    handScaled: true,
    typicalUse: "Hing, haldi, baking soda, saffron, salt finishing"
  },
  teen_ungli_chutki: {
    id: "teen_ungli_chutki",
    label: "Teen-ungli chutki (3-finger pinch)",
    hindiName: "तीन उंगली चुटकी",
    baseVolumeMl: 1.8,
    uncertaintyPct: 0.22,
    handScaled: true,
    typicalUse: "Salt, jeera, ajwain, kasuri methi, red chili powder"
  },
  mutthi: {
    id: "mutthi",
    label: "Mutthi (closed fistful)",
    hindiName: "मुट्ठी",
    baseVolumeMl: 45,
    uncertaintyPct: 0.2,
    handScaled: true,
    typicalUse: "Raw rice, dal, chopped herbs, peanuts, poha"
  },
  anjali: {
    id: "anjali",
    label: "Anjali (two cupped palms)",
    hindiName: "अंजलि",
    baseVolumeMl: 95,
    uncertaintyPct: 0.2,
    handScaled: true,
    typicalUse: "Leafy greens, soaked lentils, chopped onions"
  },
  half_palm: {
    id: "half_palm",
    label: "Hatheli (center of palm)",
    hindiName: "हथेली",
    baseVolumeMl: 12,
    uncertaintyPct: 0.22,
    handScaled: true,
    typicalUse: "Whole spices, crushed kasuri methi, salt measuring"
  },
  chamach: {
    id: "chamach",
    label: "Chhota chamach (standard teaspoon)",
    hindiName: "छोटा चम्मच",
    baseVolumeMl: 5,
    uncertaintyPct: 0.1,
    handScaled: false,
    typicalUse: "Ground spices, salt, ginger-garlic paste, ghee"
  },
  bada_chamach: {
    id: "bada_chamach",
    label: "Bada chamach (tablespoon)",
    hindiName: "बड़ा चम्मच",
    baseVolumeMl: 15,
    uncertaintyPct: 0.1,
    handScaled: false,
    typicalUse: "Oil, yogurt, besan, tomato puree"
  },
  katori_small: {
    id: "katori_small",
    label: "Chhoti katori (small steel bowl)",
    hindiName: "छोटी कटोरी",
    baseVolumeMl: 110,
    uncertaintyPct: 0.12,
    handScaled: false,
    typicalUse: "Dal, dahi, chutney, dry ingredients"
  },
  katori_standard: {
    id: "katori_standard",
    label: "Katori (standard Indian steel bowl)",
    hindiName: "कटोरी",
    baseVolumeMl: 150,
    uncertaintyPct: 0.12,
    handScaled: false,
    typicalUse: "Rice, dal, atta, water ratios"
  },
  karchi: {
    id: "karchi",
    label: "Karchi (serving ladle)",
    hindiName: "करछी",
    baseVolumeMl: 50,
    uncertaintyPct: 0.15,
    handScaled: false,
    typicalUse: "Cooking oil, batter, gravy portioning"
  },
  pour_sec: {
    id: "pour_sec",
    label: "Bottle pour (per second)",
    hindiName: "धार (प्रति सेकंड)",
    baseVolumeMl: 9,
    uncertaintyPct: 0.25,
    handScaled: false,
    typicalUse: "Oil, vinegar, soy sauce, water splash"
  },
  drizzle_circle: {
    id: "drizzle_circle",
    label: "Pan drizzle (one circle around kadhai)",
    hindiName: "कड़ाही में एक घेरा",
    baseVolumeMl: 14,
    uncertaintyPct: 0.22,
    handScaled: false,
    typicalUse: "Cooking oil or melted ghee"
  }
};

export const HAND_SIZE_MULTIPLIERS = {
  small: 0.85,
  medium: 1.0,
  large: 1.18
};

export const UTENSIL_SPECS = {
  small_steel_vati: { label: "Small Maharashtrian steel vati", capacityMl: 110, uncertaintyPct: 0.1 },
  standard_katori: { label: "Standard Indian steel katori", capacityMl: 150, uncertaintyPct: 0.1 },
  large_katori: { label: "Large steel katori / soup bowl", capacityMl: 210, uncertaintyPct: 0.12 },
  tea_spoon: { label: "Indian steel tea spoon (chamach)", capacityMl: 5, uncertaintyPct: 0.08 },
  table_spoon: { label: "Serving tablespoon", capacityMl: 15, uncertaintyPct: 0.08 },
  serving_ladle: { label: "Steel serving ladle (karchi / pali)", capacityMl: 50, uncertaintyPct: 0.14 },
  tadka_pan: { label: "Small tadka / fodni pan", capacityMl: 120, uncertaintyPct: 0.18 },
  deep_kadhai: { label: "Medium deep kadhai", capacityMl: 1800, uncertaintyPct: 0.2 },
  flat_tawa: { label: "Iron bhakri / roti tawa", capacityMl: null, uncertaintyPct: 0.2 }
};

export const FILL_LEVEL_MULTIPLIERS = {
  scant: 0.75,
  level: 1.0,
  heaped: 1.28,
  overflowing: 1.45
};

// Bulk densities (grams per ml) for common Indian kitchen ingredients.
export const INGREDIENT_DENSITIES = {
  salt: { gPerMl: 1.22, aliases: ["namak", "sendha namak", "kala namak", "sea salt", "table salt"], state: "granular" },
  turmeric: { gPerMl: 0.62, aliases: ["haldi", "turmeric powder"], state: "powder" },
  red_chili_powder: { gPerMl: 0.52, aliases: ["lal mirch", "mirchi", "kashmiri mirch", "chili powder"], state: "powder" },
  coriander_powder: { gPerMl: 0.44, aliases: ["dhaniya powder", "dhania powder"], state: "powder" },
  garam_masala: { gPerMl: 0.5, aliases: ["masala", "sabzi masala", "kitchen king"], state: "powder" },
  hing: { gPerMl: 0.68, aliases: ["asafoetida", "heeng"], state: "powder" },
  cumin_seeds: { gPerMl: 0.48, aliases: ["jeera", "zeera", "cumin"], state: "whole_spice" },
  mustard_seeds: { gPerMl: 0.68, aliases: ["rai", "sarson", "mustard"], state: "whole_spice" },
  ajwain: { gPerMl: 0.42, aliases: ["carom seeds"], state: "whole_spice" },
  sugar: { gPerMl: 0.85, aliases: ["cheeni", "shakkar", "jaggery powder", "gur"], state: "granular" },
  rice_raw: { gPerMl: 0.82, aliases: ["chawal", "basmati", "rice"], state: "grain" },
  poha: { gPerMl: 0.28, aliases: ["pohe", "kanda poha", "flattened rice", "beaten rice", "aval"], state: "flaked_grain" },
  dal_raw: { gPerMl: 0.84, aliases: ["toor dal", "moong dal", "masoor dal", "chana dal", "urad dal", "dal", "lentils"], state: "grain" },
  atta: { gPerMl: 0.55, aliases: ["wheat flour", "gehun ka atta", "maida", "flour"], state: "flour" },
  jowar_flour: { gPerMl: 0.56, aliases: ["jwari peeth", "jowar atta", "bajra flour", "bhakri flour", "nachni"], state: "flour" },
  besan: { gPerMl: 0.52, aliases: ["gram flour", "chickpea flour"], state: "flour" },
  oil: { gPerMl: 0.91, aliases: ["tel", "mustard oil", "sarson ka tel", "vegetable oil", "sunflower oil", "groundnut oil"], state: "liquid" },
  ghee: { gPerMl: 0.91, aliases: ["desi ghee", "clarified butter"], state: "liquid" },
  water: { gPerMl: 1.0, aliases: ["paani", "pani", "stock", "broth"], state: "liquid" },
  milk: { gPerMl: 1.03, aliases: ["doodh"], state: "liquid" },
  yogurt: { gPerMl: 1.04, aliases: ["dahi", "curd"], state: "semi_liquid" },
  ginger_garlic_paste: { gPerMl: 1.05, aliases: ["adrak lahsun", "ginger garlic"], state: "paste" },
  chopped_onion: { gPerMl: 0.58, aliases: ["pyaaz", "pyaz", "onion"], state: "chopped" },
  chopped_tomato: { gPerMl: 0.72, aliases: ["tamatar", "tomato"], state: "chopped" },
  fresh_coriander: { gPerMl: 0.24, aliases: ["hara dhaniya", "cilantro", "coriander leaves", "mint", "pudina", "methi leaves"], state: "herb" },
  kasuri_methi: { gPerMl: 0.14, aliases: ["dried fenugreek", "dry methi"], state: "dried_herb" },
  peanuts: { gPerMl: 0.62, aliases: ["moongfali", "shengdane", "groundnuts", "cashews", "kaju"], state: "nut" }
};
