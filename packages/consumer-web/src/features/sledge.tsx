"use client";
// Engineer A: Solana-settled pools inside groups. Money only moves in transactions the user's
// wallet signs; the Sledge relayer pays the network fees, so nobody needs SOL.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  request,
  type GroupDetail,
  type MarketPool,
  type MarketPoolSummary,
  type MarketPrepared,
  type MarketReceipt,
  type Profile,
  type WalletLink,
} from "@vertigo/consumer-contracts";
import {
  connectSolana,
  discoverSolanaWallets,
  linkSolanaWallet,
  onSolanaAccount,
  signAndSend,
  solanaAccountRef,
  solanaCluster,
  solanaConfigured,
  type SolanaSigner,
} from "../lib/solana-wallet";

const post = <T,>(path: string, data: unknown = {}) => request<T>(path, { method: "POST", body: JSON.stringify(data) });
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const UNIT = 1_000_000n;
export const money = (minor: string | bigint, dp = 2) => {
  const v = BigInt(minor);
  const whole = v / UNIT;
  const frac = (v % UNIT).toString().padStart(6, "0").slice(0, dp);
  return `${whole.toLocaleString("en-US")}${dp ? "." + frac : ""}`;
};
const parseMoney = (text: string) => {
  const m = text.trim().match(/^(\d{1,9})(?:\.(\d{0,6}))?$/);
  if (!m) throw new Error("Enter an amount like 5 or 2.50");
  return BigInt(m[1]!) * UNIT + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
};
const short = (a: string) => a.slice(0, 4) + "…" + a.slice(-4);
function until(iso: string, now: number) {
  const s = Math.round((Date.parse(iso) - now) / 1000);
  if (s <= 0) return null;
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}
function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}
const multiplier = (side: bigint, other: bigint) => (side === 0n ? null : 1 + Number(other) / Number(side));

function SledgeSheet({ title, children, onClose, error }: { title: string; children: ReactNode; onClose: () => void; error?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog ref={ref} className="sheet sledge-sheet" onCancel={onClose}>
      <div className="sheet-header">
        <h2>{title}</h2>
        <button className="icon" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      {error && (
        <p className="sheet-error" role="alert">
          {error}
        </p>
      )}
      {children}
    </dialog>
  );
}

function Bar({ yes, no, large }: { yes: bigint; no: bigint; large?: boolean }) {
  const total = yes + no;
  const pct = total === 0n ? 50 : Number((yes * 100n) / total);
  return (
    <div className={"sledge-bar" + (large ? " large" : "")} role="img" aria-label={`Yes ${pct}%, No ${100 - pct}%`}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

function StatusChip({ status, outcome, closeAt, now }: { status: MarketPool["status"]; outcome: string; closeAt: string; now: number }) {
  const left = until(closeAt, now);
  const text =
    status === "pending"
      ? "Confirming…"
      : status === "open"
        ? left
          ? `Open · closes in ${left}`
          : "Closing"
        : status === "closed"
          ? "Waiting for result"
          : status === "proposed"
            ? "Result proposed"
            : status === "disputed"
              ? "Disputed"
              : outcome === "void"
                ? "Void · refunded"
                : `Settled · ${outcome.toUpperCase()}`;
  return <span className={"chip sledge-chip sledge-" + status}>{text}</span>;
}

// ------------------------------------------------------------------ wallet

export function useSolanaWallet(linked: WalletLink[], onLinked: () => Promise<void> | void) {
  const [signers, setSigners] = useState<SolanaSigner[]>([]);
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => (solanaConfigured ? discoverSolanaWallets(setSigners) : undefined), []);
  useEffect(() => {
    const off = onSolanaAccount(setAddress);
    return () => {
      off();
    };
  }, []);
  const isLinked = !!address && linked.some((w) => w.namespace === "solana" && w.address === address);
  const connect = async (s: SolanaSigner) => {
    await connectSolana(s);
  };
  const link = async () => {
    await linkSolanaWallet();
    await onLinked();
  };
  return { signers, address, isLinked, connect, link };
}

export function WalletPicker({ signers, onPick, onClose, busy }: { signers: SolanaSigner[]; onPick: (s: SolanaSigner) => void; onClose: () => void; busy?: boolean }) {
  return (
    <SledgeSheet title="Connect a Solana wallet" onClose={onClose}>
      <p className="muted">Sledge settles pools on Solana {solanaCluster}. You never need SOL: we cover network fees.</p>
      {signers.map((s) => (
        <button key={s.name} className="button login-button" disabled={busy} onClick={() => onPick(s)}>
          {s.icon ? <img src={s.icon} alt="" width={20} height={20} /> : <span>◎</span>}
          {s.name}
          <span>→</span>
        </button>
      ))}
      {!signers.length && (
        <p className="callout">
          No Solana wallet found. Install Phantom or Solflare, switch it to {solanaCluster}, then reload.
        </p>
      )}
    </SledgeSheet>
  );
}

function WalletChip({ wallet, onConnect, busy }: { wallet: ReturnType<typeof useSolanaWallet>; onConnect: () => void; busy?: boolean }) {
  if (!wallet.address)
    return (
      <button className="button" disabled={busy} onClick={onConnect}>
        ◎ Connect wallet
      </button>
    );
  return (
    <span className="sledge-wallet">
      <span className="wallet-address">◎ {short(wallet.address)}</span>
      {!wallet.isLinked && (
        <button className="button primary" disabled={busy} onClick={() => void wallet.link()}>
          Verify wallet
        </button>
      )}
    </span>
  );
}

// ------------------------------------------------------------------ pools in a group

export function SledgePools({ group, profile }: { group: GroupDetail; profile: Profile }) {
  const [pools, setPools] = useState<MarketPoolSummary[]>([]);
  const [linked, setLinked] = useState<WalletLink[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const now = useNow(5000);
  const canCreate = group.role === "owner" || group.role === "host";
  const refreshLinked = useCallback(async () => setLinked(await request<WalletLink[]>("/wallets")), []);
  const wallet = useSolanaWallet(linked, refreshLinked);
  const refresh = useCallback(async () => {
    try {
      setPools(await request<MarketPoolSummary[]>(`/groups/${group.id}/pools`));
    } catch (e) {
      setError(errText(e));
    }
  }, [group.id]);
  useEffect(() => {
    void refresh();
    void refreshLinked().catch(() => {});
    const t = window.setInterval(() => void refresh(), 8000);
    return () => window.clearInterval(t);
  }, [refresh, refreshLinked]);
  useEffect(() => {
    const target = sessionStorage.getItem("sledge-open-pool");
    if (target && pools.some((p) => p.id === target)) {
      sessionStorage.removeItem("sledge-open-pool");
      setOpen(target);
    }
  }, [pools]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  if (!solanaConfigured) return null;
  return (
    <section className="subsection sledge-section">
      <div className="spread">
        <div>
          <h3>Pools · on Solana</h3>
          <p className="small muted">Back Yes or No. Winners split the losing side. No house.</p>
        </div>
        <div className="actions">
          <WalletChip wallet={wallet} busy={busy} onConnect={() => setPicking(true)} />
          {canCreate && (
            <button className="button primary" disabled={busy} onClick={() => setCreating(true)}>
              ＋ New pool
            </button>
          )}
        </div>
      </div>
      {error && <p className="sheet-error">{error}</p>}
      {pools.length ? (
        <div className="sledge-grid">
          {pools.map((p) => (
            <PoolCard key={p.id} pool={p} now={now} onOpen={() => setOpen(p.id)} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <span className="empty-symbol">◎</span>
          <h3>No pools yet</h3>
          <p>{canCreate ? "Ask the group a question about the next match." : "Hosts can start a pool for the next match."}</p>
        </div>
      )}
      {picking && (
        <WalletPicker
          signers={wallet.signers}
          busy={busy}
          onClose={() => setPicking(false)}
          onPick={(s) =>
            void act(async () => {
              await wallet.connect(s);
              setPicking(false);
            })
          }
        />
      )}
      {creating && (
        <CreatePoolSheet
          group={group}
          wallet={wallet}
          onConnect={() => setPicking(true)}
          onClose={() => setCreating(false)}
          onCreated={async (id) => {
            setCreating(false);
            await refresh();
            setOpen(id);
          }}
        />
      )}
      {open && (
        <PoolSheet
          id={open}
          profile={profile}
          wallet={wallet}
          onConnect={() => setPicking(true)}
          onClose={() => {
            setOpen(null);
            void refresh();
          }}
        />
      )}
    </section>
  );
}

function PoolCard({ pool, now, onOpen }: { pool: MarketPoolSummary; now: number; onOpen: () => void }) {
  const yes = BigInt(pool.yesTotal);
  const no = BigInt(pool.noTotal);
  const my = multiplier(yes, no);
  const mn = multiplier(no, yes);
  return (
    <button className="sledge-card" onClick={onOpen}>
      <div className="spread">
        <span className="small muted">
          {pool.category}
          {pool.kind === "live" && <b className="sledge-live"> · LIVE</b>}
        </span>
        <StatusChip status={pool.status} outcome={pool.outcome} closeAt={pool.closeAt} now={now} />
      </div>
      <h4>{pool.question}</h4>
      <Bar yes={yes} no={no} />
      <div className="spread small">
        <span className="yes">
          YES {money(yes, 0)} · {pool.yesPeople}
          {my ? ` · ${my.toFixed(2)}×` : ""}
        </span>
        <span className="no">
          {mn ? `${mn.toFixed(2)}× · ` : ""}
          {pool.noPeople} · NO {money(no, 0)}
        </span>
      </div>
    </button>
  );
}

// ------------------------------------------------------------------ create

const templates = [
  { category: "Cricket", label: "Team wins", question: "Will India beat Australia today?", criteria: "YES if India win the match as per the official scorecard. NO if Australia win. VOID if no result or abandoned.", source: "ESPNcricinfo scorecard", kind: "standard" as const, closeIn: 120 },
  { category: "Cricket", label: "Player 50+", question: "Will Virat Kohli score 50+ today?", criteria: "YES if Kohli scores 50 or more runs in his innings. NO otherwise. VOID if he does not bat or the match is abandoned.", source: "ESPNcricinfo scorecard", kind: "standard" as const, closeIn: 120 },
  { category: "Cricket", label: "10+ this over", question: "10+ runs in the next over?", criteria: "YES if the next over concedes 10 or more runs (including extras). NO otherwise. VOID if the over is not completed.", source: "Live ball-by-ball commentary", kind: "live" as const, closeIn: 3 },
  { category: "Football", label: "Team wins", question: "Will Arsenal beat Chelsea?", criteria: "YES if Arsenal win in regular time. NO for a draw or Chelsea win. VOID if postponed or abandoned.", source: "Premier League official result", kind: "standard" as const, closeIn: 120 },
  { category: "Football", label: "Goal in 10 min", question: "Goal in the next 10 minutes?", criteria: "YES if any goal is scored in the next 10 minutes of play. NO otherwise. VOID if play is suspended.", source: "Live match centre", kind: "live" as const, closeIn: 10 },
];

function CreatePoolSheet({
  group,
  wallet,
  onConnect,
  onClose,
  onCreated,
}: {
  group: GroupDetail;
  wallet: ReturnType<typeof useSolanaWallet>;
  onConnect: () => void;
  onClose: () => void;
  onCreated: (id: string) => Promise<void>;
}) {
  const [t, setT] = useState(templates[0]!);
  const [question, setQuestion] = useState(t.question);
  const [criteria, setCriteria] = useState(t.criteria);
  const [source, setSource] = useState(t.source);
  const [closeIn, setCloseIn] = useState(t.closeIn);
  const [objection, setObjection] = useState(t.kind === "live" ? 2 : 30);
  const [maxStake, setMaxStake] = useState("100");
  const [roomId, setRoomId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pick = (next: (typeof templates)[number]) => {
    setT(next);
    setQuestion(next.question);
    setCriteria(next.criteria);
    setSource(next.source);
    setCloseIn(next.closeIn);
    setObjection(next.kind === "live" ? 2 : 30);
  };
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (!wallet.address) throw new Error("Connect your Solana wallet first.");
      if (!wallet.isLinked) await wallet.link();
      const prepared = await post<MarketPrepared & { id: string }>(`/groups/${group.id}/pools`, {
        question,
        criteria,
        source,
        category: t.category,
        roomId: roomId || null,
        closeAt: new Date(Date.now() + closeIn * 60_000).toISOString(),
        objectionMinutes: objection,
        minStake: "1000000",
        maxStake: parseMoney(maxStake).toString(),
        kind: t.kind,
        matchRef: null,
        wallet: solanaAccountRef(wallet.address),
      });
      const signature = await signAndSend(prepared.transaction);
      await post(`/pools/${prepared.id}/receipts`, { signature, kind: "create", wallet: solanaAccountRef(wallet.address) });
      await onCreated(prepared.id);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SledgeSheet title="New pool" onClose={onClose} error={error}>
      <p className="muted small">Pick a template or write your own. You resolve it after the match; friends can object.</p>
      <div className="chips">
        {templates.map((x) => (
          <button key={x.category + x.label} className={"chip" + (x === t ? " selected" : "")} onClick={() => pick(x)}>
            {x.category} · {x.label}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Question</span>
        <input value={question} maxLength={160} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <label className="field">
        <span>How it's decided</span>
        <textarea value={criteria} maxLength={500} onChange={(e) => setCriteria(e.target.value)} />
      </label>
      <label className="field">
        <span>Result source</span>
        <input value={source} maxLength={200} onChange={(e) => setSource(e.target.value)} />
      </label>
      <div className="sledge-row">
        <label className="field">
          <span>Entries close in</span>
          <select value={closeIn} onChange={(e) => setCloseIn(Number(e.target.value))}>
            {[2, 3, 5, 10, 30, 60, 120, 240, 720, 1440].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Objection window</span>
          <select value={objection} onChange={(e) => setObjection(Number(e.target.value))}>
            {[1, 2, 5, 15, 30, 60, 180, 720].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Max stake</span>
          <input value={maxStake} inputMode="decimal" onChange={(e) => setMaxStake(e.target.value)} />
        </label>
      </div>
      {group.rooms.length > 0 && (
        <label className="field">
          <span>Room</span>
          <select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">Whole group</option>
            {group.rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="small muted">
        Created on Solana {solanaCluster}. Stakes are test USDC (min 1). Fees are covered by Sledge.
      </p>
      {wallet.address ? (
        <button className="button primary wide" disabled={busy} onClick={() => void submit()}>
          {busy ? "Waiting for your wallet…" : wallet.isLinked ? "Create pool" : "Verify wallet & create pool"}
        </button>
      ) : (
        <button className="button primary wide" onClick={onConnect}>
          ◎ Connect wallet to create
        </button>
      )}
    </SledgeSheet>
  );
}

// ------------------------------------------------------------------ pool detail

function PoolSheet({
  id,
  profile,
  wallet,
  onConnect,
  onClose,
}: {
  id: string;
  profile: Profile;
  wallet: ReturnType<typeof useSolanaWallet>;
  onConnect: () => void;
  onClose: () => void;
}) {
  const [pool, setPool] = useState<MarketPool | null>(null);
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const now = useNow(1000);
  const load = useCallback(async () => {
    try {
      setPool(await request<MarketPool>(`/pools/${id}`));
    } catch (e) {
      setError(errText(e));
    }
  }, [id]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(t);
  }, [load]);
  const act = async (label: string, fn: (address: string) => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!wallet.address) throw new Error("Connect your Solana wallet first.");
      if (!wallet.isLinked) await wallet.link();
      await fn(wallet.address);
      setNotice(label);
      await load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const send = async (path: string, body: unknown, kind: string, address: string) => {
    const prepared = await post<MarketPrepared>(path, body);
    const signature = await signAndSend(prepared.transaction);
    await post(`/pools/${id}/receipts`, { signature, kind, wallet: solanaAccountRef(address) });
    return prepared;
  };
  if (!pool)
    return (
      <SledgeSheet title="Pool" onClose={onClose} error={error}>
        <p className="muted">Loading from Solana…</p>
      </SledgeSheet>
    );
  const yes = BigInt(pool.yesTotal);
  const no = BigInt(pool.noTotal);
  let stake = 0n;
  try {
    stake = parseMoney(amount);
  } catch {
    stake = 0n;
  }
  const mine = side === "yes" ? yes : no;
  const other = side === "yes" ? no : yes;
  const fee = (other * BigInt(pool.feeBps)) / 10_000n;
  const gross = stake === 0n ? 0n : stake + ((other - fee) * stake) / (mine + stake);
  const myYes = BigInt(pool.myStake.yes);
  const myNo = BigInt(pool.myStake.no);
  const objectionLeft = pool.objectionEndsAt ? until(pool.objectionEndsAt, now) : null;
  const myPayout =
    pool.status !== "final"
      ? null
      : pool.settlement !== "settled"
        ? myYes + myNo
        : pool.outcome === "yes"
          ? myYes === 0n
            ? 0n
            : myYes + (no * myYes) / yes
          : myNo === 0n
            ? 0n
            : myNo + (yes * myNo) / no;
  const share = encodeURIComponent(`${pool.question} Back YES or NO on Sledge: ${pool.shareUrl}`);
  const blink = `https://dial.to/?action=solana-action:${encodeURIComponent(pool.shareUrl.replace("/pool/", "/api/actions/pool/"))}&cluster=devnet`;
  return (
    <SledgeSheet title={pool.kind === "live" ? "Live pool" : "Pool"} onClose={onClose} error={error}>
      <div className="sledge-detail">
        <div className="spread">
          <span className="small muted">
            {pool.category} · by {pool.creatorName}
          </span>
          <StatusChip status={pool.status} outcome={pool.outcome} closeAt={pool.closeAt} now={now} />
        </div>
        <h3 className="sledge-question">{pool.question}</h3>
        <Bar yes={yes} no={no} large />
        <div className="spread">
          <b className="yes">YES {money(yes)}</b>
          <span className="small muted">{pool.yesPeople + pool.noPeople} in</span>
          <b className="no">NO {money(no)}</b>
        </div>
        {notice && <p className="sledge-notice">{notice}</p>}

        {pool.status === "open" && (
          <div className="sledge-stake">
            <div className="sledge-sides">
              <button className={"sledge-side yes" + (side === "yes" ? " active" : "")} onClick={() => setSide("yes")}>
                Back YES
              </button>
              <button className={"sledge-side no" + (side === "no" ? " active" : "")} onClick={() => setSide("no")}>
                Back NO
              </button>
            </div>
            <div className="sledge-amounts">
              {["1", "5", "10", "25"].map((a) => (
                <button key={a} className={"chip" + (amount === a ? " selected" : "")} onClick={() => setAmount(a)}>
                  {a}
                </button>
              ))}
              <input aria-label="Amount" value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} />
            </div>
            {stake > 0n && (
              <p className="small">
                If {side.toUpperCase()} wins you get about <b>{money(gross)}</b> (+{money(gross - stake)}). Max loss {money(stake)}.{" "}
                <span className="muted">Estimate as of now; the final split depends on everyone's stakes.</span>
              </p>
            )}
            {wallet.address ? (
              <button
                className="button primary wide"
                disabled={busy || stake === 0n}
                onClick={() =>
                  void act(`You backed ${side.toUpperCase()} with ${money(stake)}.`, async (address) => {
                    const prepared = await send(`/pools/${id}/stake`, { side, amount: stake.toString(), wallet: solanaAccountRef(address) }, "stake", address);
                    if (prepared.faucet) setNotice("50 free test USDC were added to your wallet with this stake.");
                  })
                }
              >
                {busy ? "Waiting for your wallet…" : `Stake ${money(stake)} on ${side.toUpperCase()}`}
              </button>
            ) : (
              <button className="button primary wide" onClick={onConnect}>
                ◎ Connect wallet to stake
              </button>
            )}
            <p className="small muted">First stake? It comes with 50 free test USDC. No SOL needed.</p>
          </div>
        )}

        {pool.status === "closed" && (
          <div className="callout sledge-resolve">
            {pool.canPropose ? (
              <>
                <p>Entries are closed. As the resolver, propose the result. Friends then get time to object.</p>
                <div className="actions">
                  {(["yes", "no", "void"] as const).map((o) => (
                    <button
                      key={o}
                      className={"button " + (o === "void" ? "ghost" : "primary")}
                      disabled={busy}
                      onClick={() => void act(`Proposed ${o.toUpperCase()}.`, async (address) => void (await send(`/pools/${id}/propose`, { outcome: o, wallet: solanaAccountRef(address) }, "propose", address)))}
                    >
                      {o === "void" ? "Void (refund all)" : `Result: ${o.toUpperCase()}`}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p>Entries are closed. Waiting for {pool.creatorName} to propose the result.</p>
            )}
          </div>
        )}

        {pool.status === "proposed" && (
          <div className="callout sledge-resolve">
            <p>
              Proposed result: <b>{pool.proposed.toUpperCase()}</b>. {objectionLeft ? `Objections close in ${objectionLeft}.` : "Finalizing…"}
            </p>
            {pool.canObject && (
              <button
                className="button ghost"
                disabled={busy}
                onClick={() => void act("Objection sent. The Sledge arbiter will decide.", async (address) => void (await send(`/pools/${id}/object`, { wallet: solanaAccountRef(address) }, "object", address)))}
              >
                Object to this result
              </button>
            )}
          </div>
        )}
        {pool.status === "disputed" && <p className="callout">Someone objected. The Sledge arbiter will decide the result.</p>}
        {pool.status === "final" && (
          <div className="sledge-result">
            <h4>
              {pool.settlement === "settled"
                ? `${pool.outcome.toUpperCase()} won`
                : pool.settlement === "refundVoid"
                  ? "Void: everyone refunded"
                  : "Not enough on both sides: everyone refunded"}
            </h4>
            {myPayout !== null && (myYes > 0n || myNo > 0n) && (
              <p>
                Your payout: <b>{money(myPayout)}</b> (staked {money(myYes + myNo)}). Paid to your wallet automatically.
              </p>
            )}
            <p className="small muted">Paid out so far: {money(pool.paidOut)}</p>
          </div>
        )}

        {(myYes > 0n || myNo > 0n) && (
          <p className="small">
            Your stake: {myYes > 0n && <b className="yes">YES {money(myYes)} </b>}
            {myNo > 0n && <b className="no">NO {money(myNo)}</b>}
          </p>
        )}

        <h4 className="sledge-subhead">Who's in</h4>
        {pool.positions.length ? (
          <ul className="sledge-positions">
            {pool.positions.map((p, i) => (
              <li key={i} className={p.mine ? "mine" : ""}>
                <span>{p.mine ? `${profile.displayName} (you)` : p.label}</span>
                <b className={p.side}>
                  {p.side.toUpperCase()} {money(p.stake)}
                </b>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">Nobody yet. Be first.</p>
        )}

        <details className="sledge-rules">
          <summary>Rules</summary>
          <p className="small">{pool.criteria}</p>
          <p className="small muted">
            Source: {pool.source}. Winners split the losing side pro rata; a correct pick never returns less than its stake. Void,
            one-sided or under-minimum pools refund everyone.
          </p>
        </details>

        <div className="sledge-share">
          <button
            className="button"
            onClick={() => {
              void navigator.clipboard?.writeText(pool.shareUrl);
              setNotice("Link copied. Drop it in the group chat.");
            }}
          >
            Copy link
          </button>
          <a className="button" href={`https://wa.me/?text=${share}`} target="_blank" rel="noreferrer">
            WhatsApp
          </a>
          <a className="button" href={`https://x.com/intent/post?text=${share}`} target="_blank" rel="noreferrer">
            X
          </a>
          <a className="button" href={blink} target="_blank" rel="noreferrer">
            Blink ↗
          </a>
          <a className="button ghost" href={pool.explorerUrl} target="_blank" rel="noreferrer">
            On-chain ↗
          </a>
        </div>
      </div>
    </SledgeSheet>
  );
}

// ------------------------------------------------------------------ receipts

export function SledgeReceipts() {
  const [rows, setRows] = useState<MarketReceipt[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!solanaConfigured) return;
    request<MarketReceipt[]>("/markets/receipts")
      .then(setRows)
      .catch((e) => setError(errText(e)));
  }, []);
  if (!solanaConfigured) return null;
  return (
    <section className="subsection sledge-section">
      <h3>Solana pools</h3>
      {error && <p className="sheet-error">{error}</p>}
      {rows && !rows.length && <p className="small muted">No stakes yet. Open a group and back a side.</p>}
      {rows?.map((r) => (
        <div className="list-row" key={r.id}>
          <div>
            <b>{r.question}</b>
            <p className="small muted">
              <span className={r.side}>{r.side.toUpperCase()}</span> {money(r.amount)} ·{" "}
              {r.status === "final" ? (r.outcome === "void" ? "refunded" : r.outcome === r.side ? "won · paid out" : "lost") : r.status}
            </p>
          </div>
          <a className="button ghost" href={r.explorerUrl} target="_blank" rel="noreferrer">
            Receipt ↗
          </a>
        </div>
      ))}
    </section>
  );
}
