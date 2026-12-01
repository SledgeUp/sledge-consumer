import { PublicKey } from "@solana/web3.js";
import { actionHeaders, money, parseMoney } from "../../../../../lib/actions";
import { solanaMarketsServer } from "../../../../../lib/solana-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string, status = 400) => Response.json({ message }, { status, headers: actionHeaders() });
const x = (a: bigint, b: bigint) => (a === 0n ? "first in" : `${(1 + Number(b) / Number(a)).toFixed(2)}×`);

/** Blink card: the question, the live split and one-tap stakes. */
export async function GET(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const markets = solanaMarketsServer();
  if (!markets) return fail("Solana pools are not configured.", 503);
  const { address } = await params;
  let pool;
  try {
    [pool] = await markets.chain.readPools([new PublicKey(address).toBase58()]);
  } catch {
    return fail("Not a Sledge pool.", 404);
  }
  if (!pool) return fail("Pool not found.", 404);
  const yes = BigInt(pool.yesTotal);
  const no = BigInt(pool.noTotal);
  const now = Date.now() / 1000;
  const open = pool.status === "open" && pool.closeAt > now;
  const origin = new URL(req.url).origin;
  const href = (side: string, amount: string) => `${origin}/api/actions/pool/${address}?side=${side}&amount=${amount}`;
  const mins = Math.max(0, Math.round((pool.closeAt - now) / 60));
  return Response.json(
    {
      type: "action",
      icon: `${origin}/api/og/pool/${address}`,
      title: pool.question,
      description: `Yes ${money(yes, 0)} (${x(yes, no)}) · No ${money(no, 0)} (${x(no, yes)}) · ${pool.yesPeople + pool.noPeople} in · ${open ? (mins < 120 ? `closes in ${mins} min` : `closes in ${Math.round(mins / 60)} h`) : "closed"}. Winners split the losing side, no house. Devnet test USDC; your first stake comes with 50 free.`,
      label: open ? "Stake" : "Closed",
      disabled: !open,
      ...(open
        ? {
            links: {
              actions: [
                { type: "transaction", label: "Yes · 5", href: href("yes", "5") },
                { type: "transaction", label: "No · 5", href: href("no", "5") },
                { type: "transaction", label: "Back Yes", href: href("yes", "{amount}"), parameters: [{ name: "amount", label: "Test USDC on Yes", type: "number", required: true }] },
                { type: "transaction", label: "Back No", href: href("no", "{amount}"), parameters: [{ name: "amount", label: "Test USDC on No", type: "number", required: true }] },
              ],
            },
          }
        : { error: { message: pool.status === "final" ? `Settled: ${pool.outcome.toUpperCase()}` : "Entries are closed" } }),
    },
    { headers: actionHeaders() },
  );
}

/** Returns the stake transaction, already signed by the Sledge relayer as fee payer. */
export async function POST(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const markets = solanaMarketsServer();
  if (!markets) return fail("Solana pools are not configured.", 503);
  try {
    const { address } = await params;
    const url = new URL(req.url);
    const side = url.searchParams.get("side");
    if (side !== "yes" && side !== "no") return fail("Pick Yes or No.");
    const amount = parseMoney(url.searchParams.get("amount") ?? "");
    const { account } = (await req.json()) as { account?: string };
    const owner = new PublicKey(String(account));
    const pool = new PublicKey(address);
    const { chain } = markets;
    const topUp = await chain.faucetTopUp(owner, amount);
    const transaction = await chain.sponsored([...topUp, await chain.stake(pool, owner, side === "yes" ? 0 : 1, amount)]);
    return Response.json(
      {
        type: "transaction",
        transaction,
        message: `You backed ${side.toUpperCase()} with ${money(amount)} test USDC${topUp.length ? " (50 free test USDC included)" : ""}. Talk is cheap.`,
      },
      { headers: actionHeaders() },
    );
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not build the transaction.");
  }
}

export function OPTIONS() {
  return new Response(null, { headers: actionHeaders() });
}
