import "server-only";
import { solanaMarkets } from "@vertigo/consumer-api";
import { configuredOrigin } from "./auth-server";

// Engineer A: one Solana markets instance per server process, enabled only when the program,
// mint and relayer are configured (devnet or localnet).
let markets: ReturnType<typeof solanaMarkets> | null | undefined;
export function solanaMarketsServer() {
  if (markets !== undefined) return markets;
  const cluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER;
  const programId = process.env.NEXT_PUBLIC_SLEDGE_PROGRAM_ID;
  const mint = process.env.NEXT_PUBLIC_SLEDGE_MINT;
  const relayerSecret = process.env.SLEDGE_RELAYER_SECRET;
  markets =
    programId && mint && relayerSecret && (cluster === "devnet" || cluster === "localnet")
      ? solanaMarkets({
          rpcUrl: process.env.SOLANA_RPC_URL ?? process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com",
          cluster,
          programId,
          mint,
          relayerSecret,
          appOrigin: configuredOrigin(),
        })
      : null;
  return markets;
}
