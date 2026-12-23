/**
 * The three visitors on the four pages of the order flow, at desktop and 375 px: no wallet, a wallet under
 * 1,000,000 NTR and a wallet with Netrona Pass. The wallet is a test provider announced over EIP-6963 that knows its
 * address and reads from the fork; it cannot sign, so nothing here can send a transaction.
 */
import { expect, test, type Page } from "@playwright/test";
import { RPC } from "./rpc";

const PAGES = ["/", "/pass", "/automation", "/composer"];

async function addWallet(page: Page, address: string) {
  await page.addInitScript(
    ({ address, rpc }) => {
      const provider = {
        async request({ method, params }: { method: string; params?: unknown[] }) {
          if (method === "eth_accounts" || method === "eth_requestAccounts") return [address];
          if (method === "eth_chainId") return "0x1237";
          if (method === "eth_sendTransaction" || method === "personal_sign") throw Object.assign(new Error("test wallet does not sign"), { code: 4001 });
          const r = await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }) })).json();
          return r.result;
        },
      };
      const info = { uuid: "e2e", name: "Test wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "local.e2e" };
      const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info, provider } }));
      window.addEventListener("eip6963:requestProvider", announce);
      announce();
    },
    { address, rpc: RPC },
  );
}

async function connect(page: Page) {
  await page.goto("/pass");
  await page.getByRole("button", { name: /^Connect( wallet)?$/ }).first().click();
  await page.getByRole("button", { name: "Test wallet" }).click();
  await expect(page.getByRole("button", { name: /0x[0-9a-fA-F]{4}…/ }).first()).toBeVisible();
}

/** Opens a page and checks what every visitor needs: it answers, shows its content, fits the width and throws nothing. */
async function open(page: Page, path: string, errors: string[]) {
  errors.length = 0;
  const res = await page.goto(path);
  expect(res?.status(), path).toBe(200);
  // the composer is a full canvas workspace: its name field stands where other pages have a heading
  const content = path === "/composer" ? page.getByRole("textbox", { name: "Workflow name" }) : page.locator("h1").first();
  await expect(content, path).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
}

async function visit(page: Page, name: string, check: (path: string) => Promise<void>) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const path of PAGES) {
    await open(page, path, errors);
    await check(path);
    await page.screenshot({ path: test.info().outputPath(`${name}${path.replaceAll("/", "-")}.png`) });
    expect(errors, `errors on ${path}`).toEqual([]);
  }
}

test("visitor without a wallet", async ({ page }) => {
  await visit(page, "visitor", async (path) => {
    if (path === "/pass") await expect(page.getByText("Your Pass opens at")).toBeVisible();
    if (path === "/automation") await expect(page.getByText("Connect a wallet to see and manage your rules.")).toBeVisible();
  });
});

test("wallet under 1,000,000 NTR", async ({ page }) => {
  await addWallet(page, process.env.E2E_BELOW!);
  await connect(page);
  await visit(page, "below", async (path) => {
    if (path === "/pass") await expect(page.getByText("990,000 NTR more opens your Pass.")).toBeVisible();
    if (path === "/automation") await expect(page.getByText(/checks it every 60 seconds/)).toBeVisible();
  });
});

test("wallet with Netrona Pass", async ({ page }) => {
  await addWallet(page, process.env.E2E_PASS!);
  await connect(page);
  await visit(page, "pass", async (path) => {
    if (path === "/pass") await expect(page.getByText("Your Pass is open", { exact: true })).toBeVisible();
    if (path === "/automation") await expect(page.getByText(/every 10 seconds with your Pass/)).toBeVisible();
  });
});
