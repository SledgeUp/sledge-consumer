import "server-only";
// Solana Actions (Blinks) protocol headers, per the Actions spec v2.4.
const CHAIN_IDS = {
  devnet: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
  localnet: "solana:localnet",
} as const;
export function actionHeaders(): Record<string, string> {
  const cluster = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER ?? "devnet") as keyof typeof CHAIN_IDS;
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
    "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
    "X-Action-Version": "2.4",
    "X-Blockchain-Ids": CHAIN_IDS[cluster] ?? CHAIN_IDS.devnet,
    "Cache-Control": "no-store",
  };
}
export function money(minor: bigint, dp = 2) {
  const whole = minor / 1_000_000n;
  const frac = (minor % 1_000_000n).toString().padStart(6, "0").slice(0, dp);
  return `${whole.toLocaleString("en-US")}${dp ? "." + frac : ""}`;
}
export function parseMoney(text: string): bigint {
  const m = text.trim().match(/^(\d{1,9})(?:\.(\d{0,6}))?$/);
  if (!m) throw new Error("Enter an amount like 5 or 2.50");
  return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
}
