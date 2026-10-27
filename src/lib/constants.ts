// ==========================================
// Catalog Seed Data & Operational Constants
// Wine Shop Retail Ledger System
// ==========================================

export interface SeedBrandDefinition {
  brand: string;
  sizes: string[]; // ["Q", "P", "N"] etc. "" represents Beer
  aliases?: string[];
}

/**
 * Standard default case multiplier mapping (bottles per wholesale case)
 * Q (750ml) -> 12
 * P (375ml) -> 24
 * N (180ml) -> 48
 * D (90ml)  -> 96
 * L (1000ml)-> 12
 * "" (Beer) -> 12
 */
export const DEFAULT_PACK_MULTIPLIERS: Record<string, number> = {
  Q: 12,
  P: 24,
  N: 48,
  D: 96,
  L: 12,
  "": 12,
};

export const SIZE_DESCRIPTIONS: Record<string, string> = {
  Q: "750ml (Quart)",
  P: "375ml (Pint)",
  N: "180ml (Nip)",
  D: "90ml (Dumpy)",
  L: "1000ml (Litre)",
  "": "650ml (Beer)",
};

export const VALID_SIZE_CODES = ["", "Q", "P", "N", "D", "L"] as const;
export type SizeCode = (typeof VALID_SIZE_CODES)[number];

/**
 * Returns the default bottles per case for a given size code.
 */
export function getDefaultPackMultiplier(sizeCode: string): number {
  return DEFAULT_PACK_MULTIPLIERS[sizeCode] ?? 12;
}

/**
 * The 38 canonical retail brands specified in the system specification.
 * Expanding across their size variants generates the complete initial SKU catalog.
 */
export const SEED_BRANDS: SeedBrandDefinition[] = [
  { brand: "Johny Walker", sizes: ["Q"], aliases: ["JW", "JOHNNIE WALKER"] },
  { brand: "Black & White", sizes: ["Q", "P", "N"], aliases: ["B&W"] },
  { brand: "Rock Ford", sizes: ["Q", "P", "N"], aliases: ["ROCKFORD"] },
  { brand: "Rockford Reserve", sizes: ["Q", "P", "N"], aliases: ["RF RES"] },
  { brand: "Black Dog", sizes: ["Q", "P", "N"], aliases: ["BD", "BLACK DOG CENTENARY"] },
  { brand: "100 Pipers", sizes: ["Q", "P", "N"], aliases: ["PIPERS"] },
  { brand: "Antiquity", sizes: ["Q", "P", "N"], aliases: ["ANTIQUITY BLUE"] },
  { brand: "Blenders Pride", sizes: ["Q", "P", "N"], aliases: ["BP", "BLENDERS PRIDE RESERVE"] },
  { brand: "Signature", sizes: ["Q", "P", "N"], aliases: ["SIG PREMIER"] },
  { brand: "R.C. Whisky", sizes: ["Q", "P", "N"], aliases: ["RC", "ROYAL CHALLENGE"] },
  { brand: "B7", sizes: ["Q", "P", "N"], aliases: ["STERLING RESERVE B7"] },
  { brand: "Royal Stag", sizes: ["Q", "P", "N"], aliases: ["RS", "ROYAL STAG BARREL"] },
  { brand: "Royal Green", sizes: ["Q", "P", "N"], aliases: ["RG"] },
  { brand: "R.C. Blue", sizes: ["Q", "P", "N", "D"], aliases: ["RC BLUE"] },
  { brand: "8 P.M.", sizes: ["Q", "P", "N"], aliases: ["8PM"] },
  { brand: "M.C. Whisky", sizes: ["Q", "P", "N", "D"], aliases: ["MCDOWELLS NO 1"] },
  { brand: "I.B. Whisky", sizes: ["Q", "P", "N", "D"], aliases: ["IMPERIAL BLUE"] },
  { brand: "ICONIC", sizes: ["Q", "P", "N"], aliases: ["ICONIQ"] },
  { brand: "One More", sizes: ["Q", "P", "N"], aliases: ["1 MORE"] },
  { brand: "Golfershot", sizes: ["Q", "P", "N"], aliases: ["GOLFERS SHOT"] },
  { brand: "M.H. Brandy", sizes: ["Q", "P", "N"], aliases: ["MANSION HOUSE BRANDY"] },
  { brand: "M.H. Whisky", sizes: ["Q", "P", "N"], aliases: ["MANSION HOUSE WHISKY"] },
  { brand: "O.C. Whisky", sizes: ["Q", "P", "N", "D"], aliases: ["OFFICERS CHOICE"] },
  { brand: "Chief", sizes: ["N", "L"], aliases: ["CHIEFS CLASSIC"] },
  { brand: "Teachers", sizes: ["Q"], aliases: ["TEACHERS HIGHLAND"] },
  { brand: "American Pride", sizes: ["Q"], aliases: ["AM PRIDE"] },
  { brand: "Black Dog Reserve", sizes: ["Q"], aliases: ["BD RESERVE"] },
  { brand: "Deavers", sizes: ["Q"], aliases: ["DEWARS"] },
  { brand: "Elite Club Wine", sizes: ["Q", "P", "N"], aliases: ["ELITE CLUB"] },
  { brand: "Knockout", sizes: [""], aliases: ["KO", "KNOCKOUT BEER"] },
  { brand: "R.C. Light", sizes: [""], aliases: ["RC LIGHT BEER"] },
  { brand: "Budwiser", sizes: [""], aliases: ["BUD", "BUDWEISER"] },
  { brand: "Budwiser Magnum", sizes: [""], aliases: ["MAGNUM", "BUD MAGNUM"] },
  { brand: "Breezer", sizes: [""], aliases: ["BACARDI BREEZER"] },
  { brand: "K.F. Strong", sizes: [""], aliases: ["KINGFISHER STRONG", "KF STRONG"] },
  { brand: "K.F. Light", sizes: [""], aliases: ["KINGFISHER PREMIUM", "KF LIGHT"] },
  { brand: "K.F. Ultra", sizes: [""], aliases: ["KINGFISHER ULTRA", "KF ULTRA"] },
  { brand: "K.F. Ultra Max", sizes: [""], aliases: ["KINGFISHER ULTRA MAX", "KF MAX"] },
];
