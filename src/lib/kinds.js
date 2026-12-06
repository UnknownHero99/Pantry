/*
 * What kind of thing a product is: one of a few types, so the stock list and the
 * shopping list can group meat with meat. Used by the server (to fill it in) and
 * the app (to show and change it).
 *
 * Filled in from Open Food Facts' categories when it knows the barcode, else
 * guessed from the name (Slovenian and English words), and always changeable on
 * the product's page.
 */
export const KINDS = [
	{ key: 'meat', label: 'Meat & fish' },
	{ key: 'dairy', label: 'Dairy & eggs' },
	{ key: 'produce', label: 'Fruit & veg' },
	{ key: 'bakery', label: 'Bread & pastry' },
	{ key: 'staples', label: 'Pasta, rice & flour' },
	{ key: 'canned', label: 'Cans & jars' },
	{ key: 'sauces', label: 'Sauces & spices' },
	{ key: 'snacks', label: 'Snacks & sweets' },
	{ key: 'drinks', label: 'Drinks' },
	{ key: 'meals', label: 'Meals' },
	{ key: 'household', label: 'Household' },
	{ key: 'care', label: 'Personal care' },
	{ key: 'pet', label: 'Pets' },
	{ key: 'other', label: 'Other' }
];
export const KIND_KEYS = KINDS.map((k) => k.key);
/** Bump when the word lists change: types that were only guessed are guessed again. */
export const RULES_VERSION = 2;
const LABEL = Object.fromEntries(KINDS.map((k) => [k.key, k.label]));
export const kindLabel = (key) => LABEL[key] ?? LABEL.other;
/** A kind's place in the list, for sorting groups. */
export const kindOrder = (key) => {
	const i = KIND_KEYS.indexOf(key);
	return i < 0 ? KIND_KEYS.length - 1 : i;
};

/*
 * Open Food Facts categories (its English tags), most telling first: chocolate
 * milk is a sweet, oat drink is a drink, tomato sauce a sauce, not veg.
 */
const TAGS = [
	['meals', ['meals', 'pizzas', 'soups', 'prepared-salads', 'sandwiches']],
	['snacks', ['snacks', 'sweet-snacks', 'salty-snacks', 'chocolates', 'confectioneries', 'biscuits-and-cakes', 'ice-creams', 'desserts', 'nuts']],
	['dairy', ['dairies', 'eggs', 'cheeses', 'milks', 'yogurts', 'butters', 'creams']],
	['meat', ['meats', 'meats-and-their-products', 'poultries', 'fishes', 'seafood', 'fishes-and-their-products', 'sausages', 'hams']],
	['sauces', ['condiments', 'sauces', 'spices', 'salts', 'vinegars', 'herbs', 'bouillon-cubes']],
	['canned', ['canned-foods', 'sweet-spreads', 'jams', 'honeys', 'pickles']],
	['drinks', ['beverages', 'waters', 'alcoholic-beverages', 'coffees', 'teas']],
	['bakery', ['breads', 'viennoiseries', 'pastries']],
	['staples', ['pastas', 'rices', 'flours', 'cereals-and-their-products', 'breakfast-cereals', 'legumes', 'sugars', 'vegetable-oils', 'fats', 'cereals-and-potatoes']],
	['produce', ['fruits', 'vegetables', 'fresh-vegetables', 'fresh-fruits', 'fruits-and-vegetables-based-foods', 'plant-based-foods']]
];

/** From an Open Food Facts product: its product_type and categories_tags ("en:meats"). */
export function kindFromTags(tags = [], productType = 'food') {
	if (productType === 'beauty') return 'care';
	if (productType === 'petfood') return 'pet';
	if (productType === 'product') return 'household';
	const have = new Set(tags.map((t) => String(t).replace(/^en:/, '')));
	for (const [kind, list] of TAGS) if (list.some((t) => have.has(t))) return kind;
	return null;
}

/*
 * Word beginnings, checked in this order: "mlečna čokolada" is a sweet before
 * it's dairy, "ovseni napitek čokolada" a drink before a sweet, "pasta za zobe" is toothpaste before it's pasta, "pomarančni sok"
 * a drink before it's fruit.
 */
const WORDS = [
	['care', ['handcreme', 'hand cream', 'krema za roke', 'duschgel', 'body lotion', 'handcreme', 'hand cream', 'krema za roke', 'duschgel', 'body lotion', 'šampon', 'sampon', 'milo', 'zobn', 'pasta za zobe', 'zobna', 'dezodorant', 'deo ', 'krema', 'gel za tuš', 'balzam za las', 'vložki', 'plenic', 'britvic', 'shampoo', 'soap', 'toothpaste', 'toothbrush', 'deodorant', 'lotion', 'razor', 'nappies', 'diapers']],
	['household', ['pralni', 'prašek', 'mehčalec', 'čistil', 'cistil', 'toaletni papir', 'wc ', 'papirnat', 'kuhinjske brisač', 'vrečk', 'vreče za', 'folij', 'baterij', 'tablete za pomival', 'detergent', 'pomivalni', 'sveč', 'cleaner', 'toilet paper', 'kitchen roll', 'foil', 'bin bags', 'battery', 'batteries', 'dishwasher']],
	['pet', ['za mačke', 'za pse', 'mačja', 'pasja', 'cat food', 'dog food', 'whiskas', 'felix', 'pedigree']],
	['meals', ['nugget', 'fries', 'pomfri', 'pommes', 'krompirček', 'pica', 'pizza', 'lazanj', 'lasagn', 'golaž', 'golaz', 'enolončnic', 'juha', 'juho', 'soup', 'obara', 'ričet', 'sarma', 'burek', 'rižot', 'risott', 'kosilo', 'meal', 'ready meal', 'stew', 'curry']],
	['drinks', ['pijač', 'pijac', 'malt', 'laško', 'lasko', 'sok', 'voda', 'mineraln', 'pivo', 'vino', 'kava', 'čaj', 'caj', 'sirup', 'napitek', 'limonad', 'energijsk', 'kokakol', 'coca', 'cola', 'juice', 'water', 'beer', 'wine', 'coffee', 'tea', 'soda', 'drink', 'smoothie']],
	['snacks', ['čokolad', 'cokolad', 'bonbon', 'piškot', 'piskot', 'keks', 'čips', 'cips', 'smoki', 'krekerj', 'napolitank', 'sladoled', 'gumi', 'žele', 'bombon', 'oreš', 'lešnik', 'mandelj', 'arašid', 'pistacij', 'chocolate', 'biscuit', 'cookie', 'crisps', 'chips', 'candy', 'cracker', 'wafer', 'ice cream', 'nuts', 'peanut', 'almond', 'snack', 'bar ']],
	['sauces', ['concentrato', 'tomatenmark', 'koncentrat', 'tomato paste', 'morska sol', 'sol ', 'sale marino', 'omak', 'kečap', 'kecap', 'ketchup', 'majonez', 'gorčic', 'gorcic', 'senf', 'začimb', 'zacimb', 'poper', 'cimet', 'origano', 'jušna kock', 'jusna kock', 'kis ', 'mleta paprika', 'sladka paprika', 'pesto', 'sojina', 'vegeta', 'sauce', 'mayo', 'mustard', 'spice', 'pepper', 'salt', 'vinegar', 'dressing', 'soy ', 'stock cube']],
	['meat', ['za juho', 'meso za', 'sardin', 'argeta', 'pečenk', 'pecenk', 'pljučn', 'pljucn', 'rumpsteak', 'ramstek', 'osso bu', 'bočnik', 'bocnik', 'ledja', 'fasir', 'kosti', 'rebrc', 'meso', 'mesn', 'mlet', 'piščan', 'piscan', 'pišč', 'purj', 'puran', 'svinj', 'goved', 'telet', 'jagnj', 'salam', 'klobas', 'šunk', 'sunk', 'pršut', 'prsut', 'slanin', 'hrenovk', 'čevapčič', 'cevapcic', 'pleskavic', 'zrezek', 'zrezk', 'file', 'riba', 'ribj', 'tuna', 'tunin', 'losos', 'postrv', 'sardel', 'skuš', 'kozic', 'pašteta', 'pasteta', 'chicken', 'beef', 'pork', 'ham', 'sausage', 'bacon', 'salami', 'fish', 'salmon', 'turkey', 'mince', 'steak', 'lamb']],
	['dairy', ['mleko', 'mlečn', 'mlecn', 'jogurt', 'kefir', 'sir', 'skuta', 'smetan', 'maslo', 'jajc', 'jajca', 'mozzarel', 'parmez', 'gauda', 'edamec', 'ementaler', 'milk', 'cheese', 'yogurt', 'yoghurt', 'butter', 'cream', 'egg']],
	['canned', ['pelati', 'pomodori pelati', 'peeled tomatoes', 'passata', 'pasirani paradižnik', 'konzerv', 'pločevink', 'plocevink', 'vložen', 'vlozen', 'kompot', 'marmelad', 'džem', 'dzem', 'med', 'namaz', 'nutella', 'kisle kumar', 'canned', 'jam', 'honey', 'pickled']],
	['bakery', ['kruh', 'štruc', 'žemlj', 'zemlj', 'rogljič', 'rogljic', 'toast', 'tortilj', 'bageta', 'pecivo', 'bread', 'roll', 'bun', 'croissant', 'baguette', 'wrap']],
	['staples', ['testenin', 'špaget', 'spaget', 'makaron', 'penne', 'fusil', 'njok', 'riž', 'riz', 'moka', 'zdrob', 'polent', 'kuskus', 'kus kus', 'kosmič', 'kosmic', 'müsli', 'musli', 'sladkor', 'olje', 'fižol', 'fizol', 'leča', 'leca', 'čičerk', 'cicerk', 'kvas', 'pasta', 'spaghetti', 'rice', 'flour', 'oats', 'cereal', 'muesli', 'sugar', 'oil', 'beans', 'lentil', 'chickpea', 'noodle', 'yeast']],
	['produce', ['blueberr', 'raspberr', 'berries', 'jabol', 'hrušk', 'hrusk', 'banan', 'pomaranč', 'pomaranc', 'limon', 'grozdj', 'jagod', 'borovnic', 'malin', 'breskv', 'krompir', 'čebul', 'cebul', 'česen', 'cesen', 'paradižnik', 'paradiznik', 'kumar', 'paprik', 'korenj', 'solat', 'zelj', 'buč', 'buc', 'gob', 'špinač', 'spinac', 'brokoli', 'cvetač', 'sadje', 'zelenjav', 'apple', 'banana', 'orange', 'lemon', 'grape', 'strawberr', 'potato', 'onion', 'garlic', 'tomato', 'cucumber', 'carrot', 'salad', 'lettuce', 'cabbage', 'mushroom', 'spinach', 'fruit', 'vegetable']]
];
const LETTER = /[a-zčšžćđäöüß]/;

/**
 * A guess from a name (and the category text Open Food Facts gave), or null.
 * guessHomemade: your own packs are mostly cuts of meat, so meat words go first
 * ("Ledja golaž" is loin for goulash, "Za juho" is soup meat), then Meals.
 */
export const guessHomemade = (...texts) => guessIn([MEAT, ...WORDS], texts) ?? 'meals';
export const guessKind = (...texts) => guessIn(WORDS, texts);
const MEAT = WORDS.find(([k]) => k === 'meat');

function guessIn(lists, texts) {
	const s = ` ${texts.filter(Boolean).join(' ').toLowerCase()} `;
	for (const [kind, words] of lists) {
		for (const w of words) {
			let i = s.indexOf(w);
			// Only at a word's start: "sir" in "sir", not in "sirup"; "med" not in "pomeden".
			while (i >= 0) {
				if (!LETTER.test(s[i - 1] ?? ' ')) return kind;
				i = s.indexOf(w, i + 1);
			}
		}
	}
	return null;
}
