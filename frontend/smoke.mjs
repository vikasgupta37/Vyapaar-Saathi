// Runs two browser contexts against a disposable SQLite database and a real backend.
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), "saathi-smoke-"));
const output = join(root, "artifacts");
await mkdir(output, { recursive: true });
const port = Number(process.env.SMOKE_PORT || 8913),
  url = "http://127.0.0.1:" + port;
const py =
  process.env.PYTHON ||
  (process.platform === "win32"
    ? join(root, ".venv/Scripts/python.exe")
    : join(root, ".venv/bin/python"));
const browserPath =
  process.env.BROWSER_PATH ||
  [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ].find(existsSync);
const server = spawn(
  py,
  ["-m", "backend.local", "serve", "--dev-auth", "--port", String(port)],
  {
    cwd: root,
    env: {
      ...process.env,
      SQLITE_PATH: join(tmp, "test.sqlite"),
      APP_ORIGINS: url,
      APP_ENV: "local",
      STORAGE: "sqlite",
      VOICE_ENABLED: "0",
    },
    windowsHide: true,
    stdio: "inherit",
  },
);
let browser;
try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    if (server.exitCode != null) throw Error("Test server failed");
    try {
      ready = (await fetch(url + "/ready")).ok;
    } catch {}
    if (!ready) await delay(100);
  }
  assert.ok(ready, "isolated backend ready");
  browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
  });
  const clerk = await browser.newPage({
      viewport: { width: 1440, height: 970 },
    }),
    manager = await browser.newPage();
  const errors = [];
  for (const page of [clerk, manager])
    page.on("pageerror", (e) => errors.push(String(e)));
  await clerk.goto(url);
  await clerk.getByRole("heading", { name: "Workspace sign in" }).waitFor();
  await clerk.getByRole("radio", { name: /Order clerk/ }).waitFor();
  await clerk.screenshot({path: join(output,"login-desktop.png")});
  await clerk.getByRole("button", {name:"Sign in", exact:true}).click();
  await clerk.getByRole("button", { name: "Start voice session" }).click();
  await clerk.getByText(/Live voice needs a configured/).waitFor();
  await clerk.getByRole("button", { name: "Dismiss message" }).click();
  await clerk.screenshot({
    path: join(output, "order-desk.png"),
    fullPage: true,
  });
  async function command(text) {
    await clerk.getByLabel("Order command").fill(text);
    await clerk.getByRole("button", { name: "Send command" }).click();
  }
  await command("customer Sharma Stores; item 10 cartons detergent");
  await clerk.getByText(/Choose the exact retailer/).waitFor();
  await command(
    "customer Sharma Stores · Civil Lines; item 10 cartons detergent; delivery today",
  );
  await clerk.getByText("10 cartons ·", { exact: false }).waitFor();
  await command("item 6 cartons detergent; delivery kal");
  await clerk.getByText("6 cartons ·", { exact: false }).waitFor();
  await clerk.getByRole("button", { name: "Request credit approval" }).click();
  await clerk.getByRole("link", { name: "Open manager approvals" }).waitFor();
  await manager.goto(url + "/#approvals");
  assert.ok(await manager.getByRole("radio",{name:/Manager/}).isChecked());
  await manager.getByRole("button", {name:"Sign in",exact:true}).click();
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  await clerk.getByRole("button", { name: "Review for confirmation" }).click();
  await clerk.getByRole("button", { name: "Confirm and save order" }).click();
  await clerk.getByText("Order receipt", { exact: true }).waitFor();
  await clerk.reload();
  await clerk.getByText("Order receipt", { exact: true }).waitFor();
  await clerk.getByRole("button", { name: "Inventory", exact: true }).click();
  const inv = clerk.getByRole("row").filter({ hasText: "Detergent powder" });
  await inv.waitFor();
  assert.match(await inv.innerText(), /360\s+72\s+288/);
  await manager.getByRole("button", { name: "Orders", exact: true }).click();
  await manager.getByRole("button", { name: "Order details" }).click();
  await manager
    .getByRole("button", { name: "Cancel order", exact: true })
    .click();
  await manager
    .getByRole("button", { name: "Confirm cancellation and release stock" })
    .click();
  await manager.getByText("cancelled", { exact: true }).waitFor();
  await clerk.getByRole("button", { name: "Order desk", exact: true }).click();
  await clerk.getByText("Order receipt", { exact: true }).waitFor();
  await clerk.setViewportSize({ width: 390, height: 844 });
  await clerk.getByRole("button", { name: "New draft" }).click();
  await clerk.getByRole("button", { name: "Add order details" }).click();
  await clerk.getByLabel("Retailer", { exact: true }).selectOption("C03");
  await clerk.getByLabel("Delivery date").fill("2099-01-01");
  await clerk.getByLabel("Product", { exact: true }).selectOption("P01");
  await clerk.getByRole("button", { name: "Save draft", exact: true }).click();
  await clerk
    .getByRole("button", { name: "Review for confirmation" })
    .waitFor();
  assert.ok(
    await clerk.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "mobile fits viewport",
  );
  await clerk.screenshot({
    path: join(output, "mobile-desk.png"),
    fullPage: true,
  });
  await clerk.getByRole("button", {name:"Sign out"}).click();
  await clerk.reload();
  await clerk.getByRole("radio", {name:/Order clerk/}).waitFor();
  await clerk.screenshot({path:join(output,"login-mobile.png"),fullPage:true});
  assert.ok(await clerk.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await clerk.getByRole("button", {name:"हिन्दी"}).click();
  await clerk.getByRole("heading", {name:"वर्कस्पेस साइन इन"}).waitFor();
  const cloud = await browser.newPage();
  await cloud.route("**/api/config", route => route.fulfill({json:{local:false, voice:false, firebaseKey:"mock"}}));
  await cloud.route("https://identitytoolkit.googleapis.com/**", route => route.fulfill({status:400, json:{error:{message:"INVALID_LOGIN_CREDENTIALS"}}}));
  await cloud.goto(url);
  await cloud.getByLabel("Email address").fill("test@example.invalid");
  await cloud.getByLabel("Password", {exact:true}).fill("test-only");
  await cloud.getByRole("button", {name:"Show password"}).click();
  assert.equal(await cloud.locator("#signin-password").getAttribute("type"),"text");
  await cloud.getByRole("button", {name:"Sign in",exact:true}).click();
  await cloud.getByRole("alert").filter({hasText:"Sign-in failed"}).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS: two roles, ambiguity, correction, approval, confirmation, receipt reload, 72 reserved, cancellation and mobile editor.",
  );
} finally {
  await browser?.close();
  const stopped = new Promise((r) => server.once("exit", r));
  if (server.exitCode === null) {
    server.kill();
    await stopped;
  }
  await rm(tmp, { recursive: true, force: true });
}
