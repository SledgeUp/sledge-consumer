import { PublicKey } from "@solana/web3.js";
import type { Metadata } from "next";
import { money } from "../../../lib/actions";
import { solanaMarketsServer } from "../../../lib/solana-server";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ address: string }> };

async function load(address: string) {
  try {
    const [pool] = (await solanaMarketsServer()?.chain.readPools([new PublicKey(address).toBase58()])) ?? [];
    return pool ?? null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  const pool = await load(address);
  const title = pool ? pool.question : "Sledge pool";
  return {
    title: `${title} · Sledge`,
    description: "Back Yes or No with your friends. Winners split the losing side, settled on Solana.",
    openGraph: { title, images: [`/api/og/pool/${address}`] },
    twitter: { card: "summary_large_image", title, images: [`/api/og/pool/${address}`] },
  };
}

/** Public landing for a shared pool link (Blink clients use /actions.json instead). */
export default async function PoolPage({ params }: Props) {
  const { address } = await params;
  const pool = await load(address);
  const origin = process.env.CONSUMER_APP_ORIGIN ?? "";
  const blink = `https://dial.to/?action=solana-action:${encodeURIComponent(`${origin}/api/actions/pool/${address}`)}&cluster=devnet`;
  const yes = BigInt(pool?.yesTotal ?? "0");
  const no = BigInt(pool?.noTotal ?? "0");
  const total = yes + no;
  const pct = total === 0n ? 50 : Number((yes * 100n) / total);
  return (
    <main className="pool-landing">
      <div className="pool-landing-card">
        <p className="eyebrow">Sledge · settled on Solana</p>
        {pool ? (
          <>
            <h1>{pool.question}</h1>
            <div className="sledge-bar large" aria-label={`Yes ${pct}%`}>
              <span style={{ width: `${pct}%` }} />
            </div>
            <div className="spread">
              <b className="yes">YES {money(yes, 0)}</b>
              <span className="muted small">{pool.yesPeople + pool.noPeople} in · no house</span>
              <b className="no">NO {money(no, 0)}</b>
            </div>
            <div className="actions">
              <a className="button primary" href={`/#pool=${address}`}>
                Open in Sledge
              </a>
              <a className="button" href={blink} target="_blank" rel="noreferrer">
                Stake from any Solana wallet ↗
              </a>
            </div>
            <p className="muted small">
              Devnet test USDC only. Winners split the losing side; the program pays out automatically.
            </p>
          </>
        ) : (
          <h1>Pool not found</h1>
        )}
      </div>
    </main>
  );
}
