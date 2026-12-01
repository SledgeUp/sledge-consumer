// Browser end-to-end check of Solana pools (localnet + burner wallets, about 4 minutes):
// host signs in with Solana, creates a group and a live pool, stakes YES; a friend joins by
// invite and stakes NO; after close the host proposes YES; the keeper finalizes and pays out.
//
//   CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node scripts/e2e-solana-pool.mjs
// Needs: local Supabase, solana-test-validator with the Sledge program, `pnpm dev`, playwright-core.
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync } from "node:fs";
const OUT = new URL("../.e2e-shots/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const APP = process.env.APP ?? "http://localhost:3200";
const ENV = Object.fromEntries(
  readFileSync(new URL("../packages/consumer-web/.env.local", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
let n = 0;
async function person(name) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 950 } });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() === "error" && !/401|Failed to load resource/.test(m.text())) console.log(`[${name}] console:`, m.text().slice(0, 240));
  });
  page.on("response", async (r) => {
    if (r.status() >= 400 && !/\/me$|\/groups$|\/wallets$/.test(r.url()))
      console.log(`[${name}] ${r.status()} ${r.request().method()} ${r.url().slice(0, 110)} ${(await r.text().catch(() => "")).slice(0, 200)}`);
  });
  page.on("pageerror", (e) => console.log(`[${name}] pageerror:`, e.message.slice(0, 240)));
  return { ctx, page, name };
}
const shot = async (p, label, full = false) => {
  const file = `${OUT}${String(++n).padStart(2, "0")}-${p.name}-${label}.png`;
  await p.page.screenshot({ path: file, fullPage: full });
  console.log("  shot", file.split("/").pop());
};
const dialog = (p) => p.page.locator("dialog[open]");
async function login(p) {
  await p.page.getByRole("button", { name: "Sign in" }).first().click();
  await p.page.getByRole("button", { name: /Local burner/ }).click();
  await p.page.waitForFunction(() => !document.querySelector("dialog[open]"), null, { timeout: 30000 });
  await p.page.waitForTimeout(1000);
}
const log = (s) => console.log(new Date().toISOString().slice(11, 19), s);

try {
  const host = await person("host");
  const friend = await person("friend");

  log("host signs in with Solana");
  await host.page.goto(APP + "/", { waitUntil: "networkidle" });
  await login(host);

  log("host creates a group");
  await host.page.getByRole("button", { name: /Groups/ }).first().click();
  await host.page.getByRole("button", { name: "＋ Create group" }).last().click();
  await dialog(host).locator('input[name="name"]').fill("Weekend XI");
  await dialog(host).locator('textarea[name="description"]').fill("Cricket and football calls with the boys");
  await dialog(host).getByRole("button", { name: /Create group/ }).click();
  await host.page.waitForFunction(() => !document.querySelector("dialog[open]"), null, { timeout: 20000 });
  await host.page.getByText("Pools · on Solana").waitFor({ timeout: 20000 });
  await shot(host, "group");

  log("host creates a live pool on Solana");
  await host.page.getByRole("button", { name: "＋ New pool" }).click();
  await dialog(host).getByRole("button", { name: "Cricket · 10+ this over" }).click();
  await dialog(host).locator("select").nth(0).selectOption("2");
  await dialog(host).locator("select").nth(1).selectOption("1");
  await shot(host, "create-pool");
  await dialog(host).getByRole("button", { name: /Create pool/ }).click();
  await host.page.getByText("Back YES").waitFor({ timeout: 45000 });
  await shot(host, "pool-open");

  log("host stakes 5 on YES (first stake brings 50 test USDC)");
  await dialog(host).getByRole("button", { name: /Stake 5\.00 on YES/ }).click();
  await dialog(host).locator(".sledge-notice").waitFor({ timeout: 45000 });
  await host.page.waitForTimeout(1500);
  await shot(host, "staked-yes");
  await dialog(host).getByRole("button", { name: "Close" }).click();

  log("host generates an invite");
  await host.page.getByRole("button", { name: "Generate invite" }).click();
  const invite = await host.page.locator(".invite-link input").inputValue({ timeout: 20000 });
  log("invite: " + invite.replace(/invite=.*/, "invite=…"));

  log("friend opens the invite, signs in with Solana and joins");
  await friend.page.goto(invite, { waitUntil: "networkidle" });
  await login(friend);
  await friend.page.getByRole("button", { name: "Accept invite" }).click();
  await friend.page.getByText("Pools · on Solana").waitFor({ timeout: 20000 });
  await friend.page.locator(".sledge-card").first().click();
  await friend.page.getByText("Back NO").waitFor({ timeout: 20000 });
  await dialog(friend).getByRole("button", { name: "Back NO" }).click();
  await dialog(friend).locator('input[aria-label="Amount"]').fill("3");
  await dialog(friend).getByRole("button", { name: /Stake 3\.00 on NO/ }).click();
  await dialog(friend).locator(".sledge-notice").waitFor({ timeout: 45000 });
  await friend.page.waitForTimeout(1500);
  await shot(friend, "staked-no");

  log("wait for entries to close (2 min from creation)");
  await host.page.locator(".sledge-card").first().click();
  await dialog(host).getByText(/Result: YES/).waitFor({ timeout: 180000 });
  await shot(host, "closed-propose");
  log("host proposes YES");
  await dialog(host).getByRole("button", { name: "Result: YES" }).click();
  await dialog(host).getByText(/Proposed result/).waitFor({ timeout: 45000 });
  await shot(host, "proposed");

  log("wait out the 1 minute objection window, then run the keeper");
  await host.page.waitForTimeout(65000);
  const res = await fetch(APP + "/api/v1/internal/jobs/drain", { method: "POST", headers: { authorization: `Bearer ${ENV.CONSUMER_JOB_SECRET}` } });
  console.log("  keeper:", res.status, (await res.text()).slice(0, 400));
  await dialog(host).getByText(/YES won/).waitFor({ timeout: 30000 });
  await host.page.waitForTimeout(1500);
  await shot(host, "settled");
  await dialog(friend).getByText(/YES won/).waitFor({ timeout: 30000 });
  await shot(friend, "settled");

  log("predictions tab shows Solana receipts");
  await dialog(host).getByRole("button", { name: "Close" }).click();
  await host.page.getByRole("button", { name: /My predictions/ }).first().click();
  await host.page.getByText("Solana pools").waitFor({ timeout: 20000 });
  await host.page.waitForTimeout(1500);
  await shot(host, "receipts");
  console.log("E2E UI FLOW OK");
} catch (e) {
  console.log("FAILED:", e.message.split("\n")[0]);
  for (const ctx of browser.contexts())
    for (const pg of ctx.pages()) {
      const d = await pg.locator("dialog[open]").innerText({ timeout: 2000 }).catch(() => "(no dialog)");
      console.log("dialog:", d.replace(/\n+/g, " | ").slice(0, 600));
      await pg.screenshot({ path: OUT + `zz-failure-${browser.contexts().indexOf(ctx)}.png` });
    }
} finally {
  await browser.close();
}
