import { ImageResponse } from "next/og";
import { PublicKey } from "@solana/web3.js";
import { money as formatUsdc } from "../../../../../lib/actions";
import { solanaMarketsServer } from "../../../../../lib/solana-server";

export const runtime = "nodejs";

/** Square card used as the Blink icon and share image: question + live split. */
export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address: pool } = await params;
  let question = "Sledge";
  let yes = 0n;
  let no = 0n;
  let people = 0;
  let status = "open";
  try {
    const [p] = (await solanaMarketsServer()?.chain.readPools([new PublicKey(pool).toBase58()])) ?? [];
    if (p) {
      question = p.question;
      yes = BigInt(p.yesTotal);
      no = BigInt(p.noTotal);
      people = p.yesPeople + p.noPeople;
      status = p.status === "final" ? `settled: ${p.outcome}` : p.closeAt < Date.now() / 1000 ? "closed" : "open";
    }
  } catch {
    // fall back to the brand card
  }
  const total = yes + no;
  const yesPct = total === 0n ? 50 : Number((yes * 100n) / total);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0b0f0c", color: "#f4f1e8", padding: 56, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 44, fontWeight: 900, letterSpacing: -1, color: "#c6f432" }}>SLEDGE</div>
          <div style={{ fontSize: 24, color: "#9aa39b", textTransform: "uppercase" }}>{status}</div>
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", fontSize: question.length > 70 ? 48 : 60, fontWeight: 800, lineHeight: 1.1 }}>
          {question}
        </div>
        <div style={{ display: "flex", width: "100%", height: 64, borderRadius: 16, overflow: "hidden", background: "#1d241f" }}>
          <div style={{ display: "flex", width: `${yesPct}%`, background: "#c6f432" }} />
          <div style={{ display: "flex", flex: 1, background: "#ff5a3c" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 20, fontSize: 32, fontWeight: 700 }}>
          <div style={{ display: "flex", color: "#c6f432" }}>{`YES ${formatUsdc(yes, 0)}`}</div>
          <div style={{ display: "flex", color: "#9aa39b", fontSize: 26 }}>{`${people} in · no house`}</div>
          <div style={{ display: "flex", color: "#ff5a3c" }}>{`NO ${formatUsdc(no, 0)}`}</div>
        </div>
      </div>
    ),
    { width: 800, height: 800, headers: { "cache-control": "public, max-age=30" } },
  );
}
