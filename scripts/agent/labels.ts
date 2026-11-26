/** Human names for the variants, in English and Hindi. */
export const LABELS: Record<string, { en: string; hi: string }> = {
  control: { en: "the neutral checkout", hi: "सामान्य चेकआउट" },
  upi_discount: { en: "₹25 off on UPI", hi: "UPI पर ₹25 की छूट" },
  free_delivery: { en: "free delivery on UPI", hi: "UPI पर मुफ़्त डिलीवरी" },
};

export const label = (key: string | null | undefined, lang: "en" | "hi" = "en") => (key ? (LABELS[key]?.[lang] ?? key) : "");

/** ₹ with paise only when they matter: ₹40, ₹39.50, ₹1,15,024. */
export function rupees(x: number): string {
  const abs = Math.abs(x);
  const digits = abs < 100 && Math.round(abs) !== Math.round(abs * 100) / 100 ? 2 : 0;
  return `₹${abs.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
