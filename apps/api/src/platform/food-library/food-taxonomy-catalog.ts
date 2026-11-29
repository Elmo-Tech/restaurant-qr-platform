/** Seed-owned, global taxonomy. It is not Restaurant/Menu/Category data. */
export interface TaxonomyLabel {
  code: string;
  nameAr: string;
  nameEn: string;
  nameIt: string;
}

interface CategoryDefinition extends TaxonomyLabel {
  groupCode: string;
  categoryTags: readonly string[];
  subTags: readonly string[];
  rawOnly: boolean;
  manualSubcategories: readonly TaxonomyLabel[];
}

export interface SeedSubcategory extends TaxonomyLabel {
  sortOrder: number;
}
export interface SeedCategory extends TaxonomyLabel {
  sortOrder: number;
  subcategories: SeedSubcategory[];
}
export interface SeedGroup extends TaxonomyLabel {
  sortOrder: number;
  categories: SeedCategory[];
}

function label(
  code: string,
  nameAr: string,
  nameEn: string,
  nameIt: string,
): TaxonomyLabel {
  return { code, nameAr, nameEn, nameIt };
}

const groups = [
  label('RESTAURANTS', 'مطاعم', 'Restaurants', 'Ristoranti'),
  label(
    'CAFES_BEVERAGES',
    'كافيهات ومشروبات',
    'Cafés & beverages',
    'Caffetterie e bevande',
  ),
  label(
    'DESSERTS_BAKERY',
    'حلويات ومخبوزات',
    'Desserts & bakery',
    'Dolci e prodotti da forno',
  ),
  label(
    'MEAT_INGREDIENTS',
    'لحوم ومواد غذائية',
    'Meat & ingredients',
    'Carne e ingredienti',
  ),
] as const;

function category(
  groupCode: string,
  names: TaxonomyLabel,
  categoryTags: string[],
  subTags: string[],
  options: { rawOnly?: boolean; manual?: TaxonomyLabel[] } = {},
): CategoryDefinition {
  return {
    ...names,
    groupCode,
    categoryTags,
    subTags,
    rawOnly: options.rawOnly ?? false,
    manualSubcategories: options.manual ?? [],
  };
}

// Exact canonical tag codes only. Related tags, ingredients, name fragments and
// the old business sector are NOT evidence that a pictured dish has a subtype.
const R = 'RESTAURANTS';
const C = 'CAFES_BEVERAGES';
const D = 'DESSERTS_BAKERY';
const I = 'MEAT_INGREDIENTS';
const definitions: readonly CategoryDefinition[] = [
  category(
    R,
    label('GRILLS', 'مشويات', 'Grills', 'Grigliate'),
    [],
    [
      'KEBAB',
      'KOFTA',
      'SHISH_TAWOOK',
      'MIXED_GRILL',
      'GRILLED_CHICKEN_DISH',
      'STEAK',
    ],
  ),
  category(
    R,
    label('PIZZAS', 'بيتزا', 'Pizza', 'Pizza'),
    ['PIZZA'],
    ['MARGHERITA_PIZZA', 'PEPPERONI_PIZZA', 'QUATTRO_FORMAGGI', 'CALZONE'],
    {
      manual: [
        label('ITALIAN', 'بيتزا إيطالي', 'Italian pizza', 'Pizza italiana'),
        label('AMERICAN', 'بيتزا أمريكي', 'American pizza', 'Pizza americana'),
      ],
    },
  ),
  category(
    R,
    label(
      'FATEER_PASTRIES',
      'فطائر',
      'Feteer & savoury pies',
      'Feteer e focacce ripiene',
    ),
    ['FATEER'],
    [],
    {
      manual: [
        label('SAVOURY', 'فطير حادق', 'Savoury feteer', 'Feteer salato'),
        label('SWEET', 'فطير حلو', 'Sweet feteer', 'Feteer dolce'),
        label('MANAKISH', 'مناقيش', 'Manakish', 'Manakish'),
      ],
    },
  ),
  category(R, label('CREPES', 'كريب', 'Crêpes', 'Crêpes'), ['CREPE'], [], {
    manual: [
      label('SAVOURY', 'كريب حادق', 'Savoury crêpe', 'Crêpe salata'),
      label('SWEET', 'كريب حلو', 'Sweet crêpe', 'Crêpe dolce'),
    ],
  }),
  category(
    R,
    label('FUL_FALAFEL', 'فول وطعمية', 'Ful & falafel', 'Ful e falafel'),
    [],
    ['FUL_MEDAMES', 'FALAFEL'],
  ),
  category(
    R,
    label('KOSHARI_DISHES', 'كشري', 'Koshari', 'Koshari'),
    ['KOSHARI'],
    [],
    {
      manual: [
        label('CLASSIC', 'كشري', 'Classic koshari', 'Koshari classico'),
        label(
          'CASSEROLE',
          'طاجن كشري',
          'Koshari casserole',
          'Koshari al forno',
        ),
      ],
    },
  ),
  category(
    R,
    label('BURGERS', 'برجر', 'Burgers', 'Hamburger'),
    ['BURGER'],
    ['CHEESEBURGER'],
    {
      manual: [
        label('BEEF', 'برجر لحوم', 'Beef burger', 'Hamburger di manzo'),
        label('CHICKEN', 'برجر دجاج', 'Chicken burger', 'Hamburger di pollo'),
      ],
    },
  ),
  category(
    R,
    label('SHAWARMA_DISHES', 'شاورما', 'Shawarma', 'Shawarma'),
    ['SHAWARMA'],
    [],
    {
      manual: [
        label('BEEF', 'شاورما لحم', 'Meat shawarma', 'Shawarma di carne'),
        label(
          'CHICKEN',
          'شاورما دجاج',
          'Chicken shawarma',
          'Shawarma di pollo',
        ),
      ],
    },
  ),
  category(
    R,
    label('CHICKEN_DISHES', 'دجاج', 'Chicken dishes', 'Piatti di pollo'),
    [],
    [
      'FRIED_CHICKEN_DISH',
      'CHICKEN_NUGGETS',
      'CHICKEN_STRIPS',
      'CHICKEN_SCHNITZEL',
      'CHICKEN_FAJITA',
      'CHICKEN_STEW',
    ],
    {
      manual: [
        label('BROASTED', 'بروستد', 'Broasted chicken', 'Pollo fritto'),
        label('WINGS', 'أجنحة دجاج', 'Chicken wings', 'Alette di pollo'),
      ],
    },
  ),
  category(
    R,
    label('SANDWICHES', 'ساندوتشات', 'Sandwiches & wraps', 'Panini e wrap'),
    ['SANDWICH', 'WRAP'],
    ['HAWAWSHI', 'GYRO', 'BEEF_FAJITA', 'TACOS', 'QUESADILLA'],
    {
      manual: [
        label('LIVER', 'ساندوتش كبدة', 'Liver sandwich', 'Panino al fegato'),
        label(
          'SAUSAGE',
          'ساندوتش سجق',
          'Sausage sandwich',
          'Panino con salsiccia',
        ),
      ],
    },
  ),
  category(
    R,
    label(
      'SEAFOOD_DISHES',
      'مأكولات بحرية',
      'Seafood dishes',
      'Piatti di pesce',
    ),
    [],
    ['FISH_AND_CHIPS', 'SEAFOOD_PLATTER', 'SAYADIYA'],
    {
      manual: [
        label('FISH', 'أسماك مطهية', 'Cooked fish', 'Pesce cotto'),
        label('SHRIMP', 'جمبري مطهي', 'Cooked shrimp', 'Gamberi cotti'),
      ],
    },
  ),
  category(
    R,
    label(
      'EGYPTIAN_DISHES',
      'أكلات مصرية',
      'Egyptian dishes',
      'Piatti egiziani',
    ),
    [],
    [
      'MOLOKHIA',
      'MOLOKHIA_WITH_CHICKEN',
      'OKRA_STEW',
      'PEAS_STEW',
      'GREEN_BEANS_STEW',
      'WHITE_BEANS_STEW',
      'STUFFED_GRAPE_LEAVES',
      'STUFFED_CABBAGE',
      'STUFFED_ZUCCHINI',
      'STUFFED_PEPPER',
      'MAHSHI_MIX',
      'FATTAH',
      'TORLY',
      'MOUSSAKA_EGYPTIAN',
      'BAMIA_WITH_MEAT',
      'ROASTED_DUCK_DISH',
      'MACARONI_BESHAMEL',
    ],
  ),
  category(
    R,
    label(
      'GULF_LEVANT_DISHES',
      'أكلات خليجية وشامية',
      'Gulf & Levant dishes',
      'Piatti del Golfo e del Levante',
    ),
    [],
    ['KABSA', 'MANDI', 'MANSAF', 'MAQLUBA', 'MUSAKHAN'],
    {
      manual: [
        label('MADHBI', 'مظبي', 'Madhbi', 'Madhbi'),
        label('BUKHARI', 'بخاري', 'Bukhari rice', 'Riso bukhari'),
      ],
    },
  ),
  category(
    R,
    label('PASTA_DISHES', 'مكرونات', 'Pasta', 'Pasta'),
    ['PASTA'],
    ['SPAGHETTI', 'PENNE', 'LASAGNA', 'RAVIOLI'],
  ),
  category(
    R,
    label('RICE_DISHES', 'أرز', 'Rice dishes', 'Piatti di riso'),
    ['RICE_BOWL'],
    ['RISOTTO', 'ROZ_MOAMMAR', 'RICE_WITH_VERMICELLI', 'RICE_PILAF', 'BIRYANI'],
  ),
  category(
    R,
    label('SALADS', 'سلطات', 'Salads', 'Insalate'),
    ['SALAD'],
    ['TABBOULEH', 'FATTOUSH'],
    {
      manual: [
        label('CAESAR', 'سيزر', 'Caesar salad', 'Insalata Caesar'),
        label('GREEN', 'سلطة خضراء', 'Green salad', 'Insalata verde'),
      ],
    },
  ),
  category(
    R,
    label('SOUPS', 'شوربات', 'Soups', 'Zuppe'),
    ['SOUP'],
    ['LENTIL_SOUP'],
    {
      manual: [
        label('CHICKEN', 'شوربة دجاج', 'Chicken soup', 'Zuppa di pollo'),
        label('MUSHROOM', 'شوربة مشروم', 'Mushroom soup', 'Zuppa di funghi'),
      ],
    },
  ),
  category(
    R,
    label('APPETIZERS', 'مقبلات', 'Appetizers & sides', 'Antipasti e contorni'),
    [],
    [
      'FRIES',
      'ONION_RINGS',
      'MASHED_POTATO',
      'BAKED_POTATO',
      'HUMMUS',
      'BABA_GHANOUSH',
      'MUTABBAL',
      'FATTEH_HUMMUS',
      'NACHOS',
      'SPRING_ROLL',
    ],
    { manual: [label('SAMOSA', 'سمبوسك', 'Samosa', 'Samosa')] },
  ),
  category(
    R,
    label('BREAKFAST', 'وجبات إفطار', 'Breakfast', 'Colazione'),
    [],
    ['OMELETTE', 'FRENCH_TOAST'],
    { manual: [label('EGGS', 'بيض', 'Egg dishes', 'Piatti a base di uova')] },
  ),
  category(
    R,
    label('ASIAN_DISHES', 'أكلات آسيوية', 'Asian dishes', 'Piatti asiatici'),
    [],
    ['SUSHI', 'SASHIMI', 'RAMEN', 'NOODLES', 'DIM_SUM'],
  ),
  category(
    C,
    label('HOT_DRINKS', 'مشروبات ساخنة', 'Hot beverages', 'Bevande calde'),
    [],
    [
      'ESPRESSO',
      'DOPPIO',
      'AMERICANO',
      'CAPPUCCINO',
      'LATTE',
      'FLAT_WHITE',
      'MACCHIATO',
      'MOCHA',
      'HOT_CHOCOLATE',
      'TEA',
      'BLACK_TEA',
      'GREEN_TEA',
      'CHAI_LATTE',
      'SAHLAB',
    ],
    {
      manual: [
        label('COFFEE', 'قهوة ساخنة', 'Hot coffee', 'Caffè caldo'),
        label('MATCHA', 'ماتشا ساخنة', 'Hot matcha', 'Matcha caldo'),
      ],
    },
  ),
  category(
    C,
    label('COLD_DRINKS', 'مشروبات باردة', 'Cold beverages', 'Bevande fredde'),
    [],
    [
      'ICED_COFFEE',
      'ICED_LATTE',
      'COLD_BREW',
      'FRAPPE',
      'MILKSHAKE',
      'SMOOTHIE',
      'VIRGIN_MOJITO',
      'CHOCOLATE_MILKSHAKE',
      'STRAWBERRY_MILKSHAKE',
      'VANILLA_MILKSHAKE',
    ],
    {
      manual: [
        label('ICED_MATCHA', 'آيس ماتشا', 'Iced matcha', 'Matcha freddo'),
      ],
    },
  ),
  category(
    C,
    label('JUICES', 'عصائر', 'Juices', 'Succhi'),
    [],
    [
      'ORANGE_JUICE',
      'APPLE_JUICE',
      'MANGO_JUICE',
      'STRAWBERRY_JUICE',
      'GUAVA_JUICE',
      'POMEGRANATE_JUICE',
      'SUGARCANE_JUICE',
      'LEMONADE',
      'LEMON_MINT',
      'TAMARIND',
      'CAROB_DRINK',
      'LICORICE_DRINK',
    ],
  ),
  category(
    C,
    label('SOFT_DRINKS', 'مشروبات غازية', 'Soft drinks', 'Bibite gassate'),
    ['SOFT_DRINK'],
    ['COLA'],
  ),
  category(
    C,
    label('WATER_DRINKS', 'مياه', 'Water', 'Acqua'),
    ['WATER'],
    ['SPARKLING_WATER'],
  ),
  category(
    C,
    label(
      'ENERGY_DRINKS',
      'مشروبات الطاقة',
      'Energy drinks',
      'Bevande energetiche',
    ),
    ['ENERGY_DRINK'],
    [],
  ),
  category(
    D,
    label(
      'EASTERN_SWEETS',
      'حلويات شرقية',
      'Middle Eastern sweets',
      'Dolci mediorientali',
    ),
    [],
    [
      'BAKLAVA',
      'KUNAFA',
      'BASBOUSA',
      'OM_ALI',
      'RICE_PUDDING',
      'QATAYEF',
      'MAAMOUL',
      'GHRAYBEH',
      'LOQMAT_AL_QADI',
      'HALAWA',
    ],
  ),
  category(
    D,
    label(
      'WESTERN_SWEETS',
      'حلويات غربية',
      'Western desserts',
      'Dolci occidentali',
    ),
    ['CAKE'],
    [
      'CHEESECAKE',
      'CHOCOLATE_CAKE',
      'CARROT_CAKE',
      'RED_VELVET',
      'TIRAMISU',
      'PANNA_COTTA',
      'BROWNIE',
      'COOKIE',
      'DONUT',
      'MUFFIN',
      'CUPCAKE',
      'MACARON',
      'ECLAIR',
      'PROFITEROLE',
      'CANNOLI',
      'WAFFLE',
      'PANCAKE',
      'PIE',
      'TART',
      'STRUDEL',
      'CHURROS',
      'PETIT_FOUR',
      'SABLE_BISCUIT',
      'MOUSSE',
      'PUDDING',
      'TRUFFLE_DESSERT',
    ],
  ),
  category(
    D,
    label('BAKERY', 'مخبوزات', 'Bakery', 'Prodotti da forno'),
    ['BREAD'],
    [
      'BAGUETTE',
      'PITA',
      'TORTILLA',
      'BURGER_BUN',
      'BRIOCHE',
      'SOURDOUGH',
      'FOCACCIA',
      'PRETZEL',
      'BREADSTICKS',
      'TOAST_BREAD',
      'WHITE_BREAD',
      'WHOLE_WHEAT_BREAD',
      'MULTIGRAIN_BREAD',
      'FLATBREAD',
      'KA_AK',
      'CROISSANT',
      'DANISH_PASTRY',
      'BREAD_ROLL',
    ],
  ),
  category(
    D,
    label(
      'ICE_CREAM_DESSERTS',
      'آيس كريم',
      'Ice cream & gelato',
      'Gelati e sorbetti',
    ),
    [],
    ['ICE_CREAM', 'GELATO', 'SORBET'],
  ),
  category(
    I,
    label('MEAT_CUTS', 'لحوم', 'Meat & cuts', 'Carne e tagli'),
    ['BEEF', 'VEAL', 'LAMB', 'MUTTON', 'GOAT', 'MEAT_MIX'],
    [
      'RIBEYE',
      'TENDERLOIN',
      'SIRLOIN',
      'T_BONE',
      'BRISKET',
      'SHORT_RIBS',
      'BEEF_RIBS',
      'LAMB_CHOPS',
      'LAMB_SHANK',
      'BEEF_SHANK',
      'BEEF_ROAST_CUT',
      'BEEF_CUBES',
      'BEEF_STRIPS',
      'GROUND_BEEF',
      'GROUND_LAMB',
      'BONELESS_BEEF',
      'BONE_IN_BEEF',
      'MEAT_SAUSAGE',
      'BEEF_LIVER',
      'BEEF_KIDNEY',
      'OX_TAIL',
      'LAMB_SHOULDER',
    ],
    { rawOnly: true },
  ),
  category(
    I,
    label('POULTRY_CUTS', 'دواجن', 'Poultry & cuts', 'Pollame e tagli'),
    ['CHICKEN', 'TURKEY', 'DUCK', 'RABBIT'],
    [
      'CHICKEN_BREAST',
      'CHICKEN_THIGH',
      'CHICKEN_WINGS',
      'CHICKEN_DRUMSTICK',
      'WHOLE_CHICKEN',
      'CHICKEN_FILLET',
      'CHICKEN_LIVER',
      'CHICKEN_GIZZARD',
    ],
    { rawOnly: true },
  ),
  category(
    I,
    label(
      'RAW_SEAFOOD',
      'أسماك ومأكولات بحرية',
      'Fish & seafood',
      'Pesce e frutti di mare',
    ),
    ['FISH'],
    [
      'SALMON',
      'TUNA',
      'SEA_BASS',
      'SEA_BREAM',
      'TILAPIA',
      'COD',
      'SARDINE',
      'ANCHOVY',
      'SHRIMP',
      'SQUID',
      'OCTOPUS',
      'CRAB',
      'LOBSTER',
      'MUSSEL',
      'CLAM',
      'FISH_FILLET',
      'WHOLE_FISH',
      'PEELED_SHRIMP',
    ],
    { rawOnly: true },
  ),
  category(
    I,
    label('VEGETABLES', 'خضروات', 'Vegetables', 'Verdure'),
    [],
    [
      'TOMATO',
      'CUCUMBER',
      'LETTUCE',
      'ONION',
      'GARLIC',
      'POTATO',
      'SWEET_POTATO',
      'CARROT',
      'BELL_PEPPER',
      'CHILI_PEPPER',
      'MUSHROOM',
      'EGGPLANT',
      'ZUCCHINI',
      'SPINACH',
      'ARUGULA',
      'BROCCOLI',
      'CORN',
    ],
    { rawOnly: true },
  ),
  category(
    I,
    label('FRUITS', 'فواكه', 'Fruit', 'Frutta'),
    [],
    [
      'OLIVE',
      'AVOCADO',
      'LEMON',
      'LIME',
      'STRAWBERRY',
      'MANGO',
      'BANANA',
      'BLUEBERRY',
      'RASPBERRY',
      'PINEAPPLE',
      'COCONUT',
      'DATES',
    ],
    { rawOnly: true },
  ),
  category(
    I,
    label('SPICES_HERBS', 'توابل وأعشاب', 'Spices & herbs', 'Spezie ed erbe'),
    [],
    [
      'BASIL',
      'PARSLEY',
      'CILANTRO',
      'BLACK_PEPPER',
      'CINNAMON',
      'GINGER',
      'SAFFRON',
    ],
    { rawOnly: true },
  ),
  // A sauce tag alone does not establish that a photo shows a standalone sauce.
  category(
    I,
    label('SAUCES', 'صوصات وإضافات', 'Sauces & extras', 'Salse e aggiunte'),
    [],
    [],
    {
      manual: [
        label('SAUCES', 'صوصات', 'Sauces', 'Salse'),
        label('DIPS', 'تغميسات', 'Dips', 'Salse da intingere'),
      ],
    },
  ),
  category(
    I,
    label(
      'INGREDIENTS',
      'مكونات غذائية',
      'Food ingredients',
      'Ingredienti alimentari',
    ),
    [],
    [
      'EGG',
      'CHEESE',
      'MOZZARELLA',
      'CHEDDAR',
      'PARMESAN',
      'FETA',
      'BURRATA',
      'BUTTER',
      'YOGURT',
      'CREAM',
      'MILK',
      'RICE',
      'LENTIL',
      'CHICKPEA',
      'BEAN',
      'FLOUR',
      'PISTACHIO',
      'ALMOND',
      'WALNUT',
      'PEANUT',
      'HAZELNUT',
      'SESAME',
    ],
    { rawOnly: true },
  ),
];

export function subcategoryCode(
  categoryCode: string,
  childCode: string,
): string {
  return `${categoryCode}__${childCode}`;
}

/** Build the seed from the existing curated lexicon, not live editable tag labels. */
export function buildFoodTaxonomyCatalog(
  tags: readonly TaxonomyLabel[],
): SeedGroup[] {
  const byCode = new Map(tags.map((tag) => [tag.code, tag]));
  const seen = new Set<string>();
  function validate(item: TaxonomyLabel) {
    if (
      !/^[A-Z][A-Z_0-9]*$/.test(item.code) ||
      item.code.length > 80 ||
      seen.has(item.code)
    ) {
      throw new Error(`Invalid/duplicate taxonomy code: ${item.code}`);
    }
    if (
      [item.nameAr, item.nameEn, item.nameIt].some(
        (value) => !value.trim() || value.length > 120,
      )
    ) {
      throw new Error(`Missing/invalid taxonomy label: ${item.code}`);
    }
    seen.add(item.code);
  }
  if (
    definitions.some(
      (def) => !groups.some((group) => group.code === def.groupCode),
    )
  ) {
    throw new Error('Unknown taxonomy group.');
  }
  return groups.map((group, sortOrder) => {
    validate(group);
    const categories = definitions
      .filter((def) => def.groupCode === group.code)
      .map((def, index) => {
        const { code, nameAr, nameEn, nameIt } = def;
        const entry = { code, nameAr, nameEn, nameIt };
        validate(entry);
        for (const tagCode of def.categoryTags) {
          if (!byCode.has(tagCode))
            throw new Error(`Unknown category tag: ${tagCode}`);
        }
        const children = [
          ...def.subTags.map((tagCode) => {
            const tag = byCode.get(tagCode);
            if (!tag) throw new Error(`Unknown subcategory tag: ${tagCode}`);
            return label(tag.code, tag.nameAr, tag.nameEn, tag.nameIt);
          }),
          ...def.manualSubcategories,
        ];
        const subcategories = children.map((child, position) => {
          const sub = {
            ...child,
            code: subcategoryCode(def.code, child.code),
            sortOrder: position,
          };
          validate(sub);
          return sub;
        });
        return { ...entry, sortOrder: index, subcategories };
      });
    return { ...group, sortOrder, categories };
  });
}

export type LegacyPresentation =
  'UNSPECIFIED' | 'RAW' | 'COOKED' | 'READY_TO_SERVE';
export interface LegacyFoodImageClassificationInput {
  presentation: LegacyPresentation;
  tagCodes: readonly string[];
  categoryCode?: string | null;
  subcategoryCode?: string | null;
}
export interface FoodImageClassificationPlan {
  categoryCode: string | null;
  subcategoryCode: string | null;
  reason: 'EXISTING' | 'MATCHED' | 'CATEGORY_ONLY' | 'AMBIGUOUS' | 'NO_MATCH';
  addPresentationTag: string | null;
  presentationConflict: boolean;
}
const presentationCodes = ['RAW', 'COOKED', 'READY_TO_SERVE'] as const;

/** Pure, conservative migration planning. No writes, name guessing or AI. */
export function planLegacyFoodImage(
  input: LegacyFoodImageClassificationInput,
): FoodImageClassificationPlan {
  const tags = new Set(input.tagCodes);
  const oldPresentation =
    input.presentation === 'UNSPECIFIED' ? null : input.presentation;
  const existingStates = presentationCodes.filter((code) => tags.has(code));
  const presentationConflict =
    existingStates.length > 1 ||
    (!!oldPresentation &&
      existingStates.some((code) => code !== oldPresentation));
  const presentation = {
    addPresentationTag:
      !presentationConflict && oldPresentation && !tags.has(oldPresentation)
        ? oldPresentation
        : null,
    presentationConflict,
  };
  const result = (
    categoryCode: string | null,
    subcategoryCode: string | null,
    reason: FoodImageClassificationPlan['reason'],
  ): FoodImageClassificationPlan => ({
    categoryCode,
    subcategoryCode,
    reason,
    ...presentation,
  });
  // A human assignment wins; re-running a plan must never replace it.
  if (input.categoryCode)
    return result(
      input.categoryCode,
      input.subcategoryCode ?? null,
      'EXISTING',
    );
  // Contradictory state metadata cannot select a cooked/raw family safely.
  if (presentationConflict) return result(null, null, 'AMBIGUOUS');
  const raw =
    oldPresentation === 'RAW' || (!oldPresentation && tags.has('RAW'));
  const matches = definitions
    .filter((def) => def.rawOnly === raw)
    .map((def) => ({
      code: def.code,
      specific: def.subTags.filter((tagCode) => tags.has(tagCode)),
      general: def.categoryTags.some((tagCode) => tags.has(tagCode)),
    }))
    .filter((match) => match.general || match.specific.length > 0);
  // A plate/ingredient with different candidate categories requires a human.
  if (matches.length > 1) return result(null, null, 'AMBIGUOUS');
  if (!matches.length) return result(null, null, 'NO_MATCH');
  const match = matches[0];
  return match.specific.length === 1
    ? result(
        match.code,
        subcategoryCode(match.code, match.specific[0]),
        'MATCHED',
      )
    : result(match.code, null, 'CATEGORY_ONLY');
}
