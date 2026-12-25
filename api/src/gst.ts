export type GstLineInput = {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  lineDiscountMinor?: number;
  productId?: string | null;
  hsnCode?: string | null;
  gstRateBps?: number | null;
};

export type GstLineResult = GstLineInput & {
  hsnCode: string | null;
  gstRateBps: number;
  taxableMinor: number;
  cgstRateBps: number;
  cgstMinor: number;
  sgstRateBps: number;
  sgstMinor: number;
  igstRateBps: number;
  igstMinor: number;
  lineTotalMinor: number;
};

export type GstInvoiceTotals = {
  supplyType: "intra_state" | "inter_state";
  placeOfSupplyState: string | null;
  subtotalMinor: number;
  discountMinor: number;
  taxableMinor: number;
  cgstRateBps: number;
  cgstMinor: number;
  sgstRateBps: number;
  sgstMinor: number;
  igstRateBps: number;
  igstMinor: number;
  roundOffMinor: number;
  totalMinor: number;
  totalWords: string;
  lines: GstLineResult[];
};

const roundedTax = (amount: number, rateBps: number) =>
  Number((BigInt(amount) * BigInt(rateBps) + 5000n) / 10000n);

function gstStateCode(gstin?: string | null) {
  const normalizedGstin = gstin?.trim().toUpperCase();
  if (normalizedGstin && /^\d{2}[A-Z0-9]{13}$/.test(normalizedGstin))
    return normalizedGstin.slice(0, 2);
  return null;
}
const normalizedState = (state?: string | null) => state?.trim().replace(/\s+/g, " ").toLocaleLowerCase() || null;

const smallWords = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const tensWords = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function underThousand(value: number): string {
  const parts: string[] = [];
  if (value >= 100) {
    parts.push(`${smallWords[Math.floor(value / 100)]} hundred`);
    value %= 100;
  }
  if (value >= 20) {
    parts.push(`${tensWords[Math.floor(value / 10)]}${value % 10 ? ` ${smallWords[value % 10]}` : ""}`);
  } else if (value > 0 || parts.length === 0) parts.push(smallWords[value]);
  return parts.join(" ");
}
function indianNumberWords(value: number): string {
  if (!value) return "zero";
  const names = ["", "thousand", "lakh", "crore", "arab"];
  const chunks = [value % 1000];
  let remaining = Math.floor(value / 1000);
  while (remaining > 0) {
    chunks.push(remaining % 100);
    remaining = Math.floor(remaining / 100);
  }
  const parts: string[] = [];
  for (let index = chunks.length - 1; index >= 0; index--) {
    const chunk = chunks[index];
    if (chunk) parts.push(`${index === 0 ? underThousand(chunk) : underThousand(chunk)}${names[index] ? ` ${names[index]}` : ""}`);
  }
  return parts.join(" ");
}
export function amountInWords(amountMinor: number, currency: string) {
  const units: Record<string, [string, string]> = {
    INR: ["rupee", "paise"], USD: ["dollar", "cent"], EUR: ["euro", "cent"], GBP: ["pound", "pence"],
  };
  const [major, minor] = units[currency] || [currency.toLowerCase(), "minor units"];
  const whole = Math.floor(amountMinor / 100);
  const fraction = amountMinor % 100;
  return `${indianNumberWords(whole)} ${major}${whole === 1 ? "" : "s"}${fraction ? ` and ${underThousand(fraction)} ${minor}` : ""} only`;
}

export function calculateGstInvoice(input: {
  lines: GstLineInput[];
  discountMinor: number;
  companyGstin?: string | null;
  companyState?: string | null;
  customerGstin?: string | null;
  customerState?: string | null;
  currency: string;
  fallbackRateBps?: number;
  roundOff?: boolean;
}): GstInvoiceTotals {
  const companyStateCode = gstStateCode(input.companyGstin);
  const customerStateCode = gstStateCode(input.customerGstin);
  const companyState = normalizedState(input.companyState);
  const customerState = normalizedState(input.customerState);
  const supplyType: "intra_state" | "inter_state" =
    companyState && customerState
      ? companyState === customerState ? "intra_state" : "inter_state"
      : companyStateCode && customerStateCode && companyStateCode === customerStateCode
      ? "intra_state"
      : "inter_state";
  const subtotalMinor = input.lines.reduce((sum, line) => sum + line.quantity * line.unitPriceMinor, 0);
  const bases = input.lines.map((line) => line.quantity * line.unitPriceMinor);
  const lineDiscounts = input.lines.map((line, index) => line.lineDiscountMinor ?? 0);
  const lineDiscountTotal = lineDiscounts.reduce((sum, value) => sum + value, 0);
  const availableAfterLineDiscount = subtotalMinor - lineDiscountTotal;
  if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor <= 0 ||
      lineDiscounts.some((value, index) => !Number.isSafeInteger(value) || value < 0 || value > bases[index]) ||
      !Number.isSafeInteger(input.discountMinor) || input.discountMinor < 0 || input.discountMinor >= availableAfterLineDiscount)
    throw new Error("Invoice subtotal must be positive and discount must be lower than the subtotal.");

  const discountedBases = bases.map((base, index) => base - lineDiscounts[index]);
  const allocatedDiscount = discountedBases.map((base) => availableAfterLineDiscount
    ? Math.floor(input.discountMinor * base / availableAfterLineDiscount)
    : 0);
  let discountRemainder = input.discountMinor - allocatedDiscount.reduce((sum, value) => sum + value, 0);
  for (let index = 0; discountRemainder > 0; index = (index + 1) % bases.length) {
    if (discountedBases[index] > allocatedDiscount[index]) {
      allocatedDiscount[index]++;
      discountRemainder--;
    }
  }

  const lines: GstLineResult[] = input.lines.map((line, index) => {
    const rate = line.gstRateBps ?? input.fallbackRateBps ?? 0;
    const taxableMinor = discountedBases[index] - allocatedDiscount[index];
    const cgstRateBps = supplyType === "intra_state" ? Math.floor(rate / 2) : 0;
    const sgstRateBps = supplyType === "intra_state" ? rate - cgstRateBps : 0;
    const igstRateBps = supplyType === "inter_state" ? rate : 0;
    const cgstMinor = roundedTax(taxableMinor, cgstRateBps);
    const sgstMinor = roundedTax(taxableMinor, sgstRateBps);
    const igstMinor = roundedTax(taxableMinor, igstRateBps);
    return {
      ...line,
      lineDiscountMinor: lineDiscounts[index],
      hsnCode: line.hsnCode?.trim() || null,
      gstRateBps: rate,
      taxableMinor,
      cgstRateBps,
      cgstMinor,
      sgstRateBps,
      sgstMinor,
      igstRateBps,
      igstMinor,
      lineTotalMinor: taxableMinor + cgstMinor + sgstMinor + igstMinor,
    };
  });
  const taxableMinor = lines.reduce((sum, line) => sum + line.taxableMinor, 0);
  const cgstMinor = lines.reduce((sum, line) => sum + line.cgstMinor, 0);
  const sgstMinor = lines.reduce((sum, line) => sum + line.sgstMinor, 0);
  const igstMinor = lines.reduce((sum, line) => sum + line.igstMinor, 0);
  const unroundedTotal = taxableMinor + cgstMinor + sgstMinor + igstMinor;
  const roundOffMinor = input.roundOff === false ? 0 : Math.round(unroundedTotal / 100) * 100 - unroundedTotal;
  const totalMinor = unroundedTotal + roundOffMinor;
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0)
    throw new Error("Invoice total must be positive and within the supported range.");
  const unique = (key: "cgstRateBps" | "sgstRateBps" | "igstRateBps") => {
    const rates = [...new Set(lines.map((line) => line[key]).filter(Boolean))];
    return rates.length === 1 ? rates[0] : 0;
  };
  return {
    supplyType,
    placeOfSupplyState: input.customerState?.trim() || null,
    subtotalMinor,
    discountMinor: input.discountMinor + lineDiscountTotal,
    taxableMinor,
    cgstRateBps: unique("cgstRateBps"),
    cgstMinor,
    sgstRateBps: unique("sgstRateBps"),
    sgstMinor,
    igstRateBps: unique("igstRateBps"),
    igstMinor,
    roundOffMinor,
    totalMinor,
    totalWords: amountInWords(totalMinor, input.currency),
    lines,
  };
}
