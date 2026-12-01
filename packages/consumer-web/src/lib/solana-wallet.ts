"use client";
// Engineer A: Solana wallet layer. Wallet Standard (Phantom, Solflare, Backpack, ...) for real
// use; a burner keypair only on localnet, for development and automated browser checks.
import { ed25519 } from "@noble/curves/ed25519";
import { SolanaSignMessage, SolanaSignTransaction } from "@solana/wallet-standard-features";
import type {
  SolanaSignMessageFeature,
  SolanaSignTransactionFeature,
} from "@solana/wallet-standard-features";
import { Connection, Keypair, Transaction } from "@solana/web3.js";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { StandardConnect, type StandardConnectFeature } from "@wallet-standard/features";
import { request } from "@vertigo/consumer-contracts";
import { browserAuth } from "./auth-browser";

export const solanaCluster = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER ?? "devnet") as "devnet" | "localnet";
export const solanaRpc = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
export const solanaConfigured = !!(process.env.NEXT_PUBLIC_SLEDGE_PROGRAM_ID && process.env.NEXT_PUBLIC_SLEDGE_MINT);
const chainId = solanaCluster === "localnet" ? "solana:localnet" : "solana:devnet";

export type SolanaSigner = {
  name: string;
  icon?: string;
  connect(): Promise<string>;
  signMessage(message: Uint8Array): Promise<Uint8Array>;
  signTransaction(tx: Uint8Array): Promise<Uint8Array>;
};

function standardSigner(wallet: Wallet): SolanaSigner {
  let account: WalletAccount | undefined;
  const need = () => account ?? wallet.accounts[0] ?? (() => { throw new Error("Connect your wallet first."); })();
  return {
    name: wallet.name,
    icon: wallet.icon,
    async connect() {
      const { accounts } = await (wallet.features[StandardConnect] as StandardConnectFeature[typeof StandardConnect]).connect();
      account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
      if (!account) throw new Error("Unlock your wallet and choose an account.");
      return account.address;
    },
    async signMessage(message) {
      const f = wallet.features[SolanaSignMessage] as SolanaSignMessageFeature[typeof SolanaSignMessage];
      const [out] = await f.signMessage({ account: need(), message });
      if (!out) throw new Error("The wallet did not sign.");
      return out.signature;
    },
    async signTransaction(transaction) {
      const f = wallet.features[SolanaSignTransaction] as SolanaSignTransactionFeature[typeof SolanaSignTransaction];
      const [out] = await f.signTransaction({ account: need(), transaction, chain: chainId });
      if (!out) throw new Error("The wallet did not sign.");
      return out.signedTransaction;
    },
  };
}

/** Localnet-only throwaway wallet kept in this browser tab. Never available on devnet. */
function burnerSigner(): SolanaSigner {
  if (solanaCluster !== "localnet") throw new Error("Burner wallets exist only on localnet.");
  const stored = sessionStorage.getItem("sledge-burner");
  const kp = stored ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(stored))) : Keypair.generate();
  sessionStorage.setItem("sledge-burner", JSON.stringify(Array.from(kp.secretKey)));
  return {
    name: "Local burner",
    async connect() {
      return kp.publicKey.toBase58();
    },
    async signMessage(message) {
      return ed25519.sign(message, kp.secretKey.slice(0, 32));
    },
    async signTransaction(bytes) {
      const tx = Transaction.from(bytes);
      tx.partialSign(kp);
      return tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    },
  };
}

export function discoverSolanaWallets(onChange: (signers: SolanaSigner[]) => void): () => void {
  const { get, on } = getWallets();
  const pick = () => {
    const found = get()
      .filter((w) => StandardConnect in w.features && SolanaSignTransaction in w.features && SolanaSignMessage in w.features)
      .map(standardSigner);
    onChange(solanaCluster === "localnet" ? [...found, burnerSigner()] : found);
  };
  pick();
  const offRegister = on("register", pick);
  const offUnregister = on("unregister", pick);
  return () => {
    offRegister();
    offUnregister();
  };
}

let active: { signer: SolanaSigner; address: string } | null = null;
const listeners = new Set<(address: string | null) => void>();
export function onSolanaAccount(fn: (address: string | null) => void) {
  listeners.add(fn);
  fn(active?.address ?? null);
  return () => listeners.delete(fn);
}
export async function connectSolana(signer: SolanaSigner): Promise<string> {
  const address = await signer.connect();
  active = { signer, address };
  for (const fn of listeners) fn(address);
  return address;
}
export function solanaAddress() {
  return active?.address ?? null;
}
const need = () => active ?? (() => { throw new Error("Connect a Solana wallet first."); })();

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

/** Sign in with Solana (SIWS), verified by Supabase Auth. Not a payment approval. */
export async function loginSolana(signer: SolanaSigner) {
  const address = await connectSolana(signer);
  const { error } = await browserAuth().auth.signInWithWeb3({
    chain: "solana",
    statement: "Sign in to Sledge. This does not authorize any transaction.",
    wallet: { publicKey: { toBase58: () => address }, signMessage: (m: Uint8Array) => signer.signMessage(m) },
  });
  if (error) throw new Error(error.message);
}

export const solanaAccountRef = (address: string) => ({ namespace: "solana" as const, network: solanaCluster, address });

/** Prove the connected wallet belongs to this account so it can stake in group pools. */
export async function linkSolanaWallet() {
  const { signer, address } = need();
  const challenge = await request<{ id: string; message: string }>("/wallets/challenge", {
    method: "POST",
    body: JSON.stringify(solanaAccountRef(address)),
  });
  const signature = await signer.signMessage(new TextEncoder().encode(challenge.message));
  await request("/wallets/verify", {
    method: "POST",
    body: JSON.stringify({ challengeId: challenge.id, signature: base58(signature) }),
  });
  return address;
}

/** The relayer already signed as fee payer; the wallet adds its signature and we submit. */
export async function signAndSend(base64: string): Promise<string> {
  const { signer } = need();
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const signed = await signer.signTransaction(bytes);
  const connection = new Connection(solanaRpc, "confirmed");
  const signature = await connection.sendRawTransaction(signed);
  const latest = await connection.getLatestBlockhash("confirmed");
  const result = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
  if (result.value.err) throw new Error("The transaction failed on chain.");
  return signature;
}
