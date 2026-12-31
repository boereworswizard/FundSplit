/* Browser tests for the panel, with a fake Home Assistant connection.
   Run: node tests/panel.test.cjs (needs playwright). */
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const PANEL = path.join(__dirname, "../custom_components/fundsplit/frontend/fundsplit-panel.js");

/** Runs in the page: mount a panel on a fake `hass`, with handles on `window`. */
function mount() {
  const zero = { a: 0, s: 0 };
  const exp = (id, extra) => ({
    type: "expense", id, description: id, amount: 10000, paid_by: "a", split: { a: 5000, s: 5000 },
    split_mode: "equal", split_values: null, date: "2026-12-01", category: null, created_by: null, ...extra });
  window.calls = []; window.subs = new Set(); window.failWith = null; window.failSub = false;
  window.ready = new Set(); window.scan = {};
  window.state = {
    currency: "ZAR", categories: ["Groceries", "Other"],
    members: [{ id: "a", name: "Alex" }, { id: "s", name: "Sam" }],
    balances: { a: 5000, s: -5000 }, payments: [{ from: "s", to: "a", amount: 5000 }],
    total_spend: 0, month_spend: 0,
    insights: [{ month: "2026-12", total: 0, count: 0, by_category: {}, paid: zero, share: zero }],
    activity: [exp("rent", { category: "Rent" }), exp("food"),
      { type: "settlement", id: "paid", from: "s", to: "a", amount: 2000, date: "2026-12-02" }],
  };
  window.push = () => [...subs].forEach((cb) => cb());
  window.panel = document.createElement("fundsplit-panel");
  panel.hass = {
    user: { id: "u" }, states: {}, themes: {},
    callWS: async (m) => {
      if (m.type === "fundsplit/state") return structuredClone(state);
      calls.push(m);
      if (failWith) throw { message: failWith };
      return m.type === "fundsplit/scan_receipt" ? scan : structuredClone(state);
    },
    connection: {
      addEventListener: (_, cb) => ready.add(cb), removeEventListener: (_, cb) => ready.delete(cb),
      subscribeMessage: async (cb, m) => {
        if (failSub || m.type !== "fundsplit/subscribe") throw { code: "unknown_command" };
        subs.add(cb);
        return async () => { subs.delete(cb); };
      },
    },
  };
  document.body.replaceChildren(panel);
}

const tests = {
  async "background update leaves an open form alone"(p, $) {
    await $("#add").click();
    await $("[name=split]").selectOption("percent");
    await $("[name=payer_value]").fill("70");
    await p.evaluate(() => { state.payments[0].amount = 9900; push(); });
    await $(".hero .big", { hasText: "99" }).waitFor();
    await p.keyboard.type("5"); // focus must have survived
    assert.equal(await $("[name=payer_value]").inputValue(), "705");
  },
  async "split survives a failed save, and retry sends it once"(p, $) {
    await $("#add").click();
    await $("[name=description]").fill("Dinner");
    await $("[name=amount]").fill("100");
    await $("[name=split]").selectOption("percent");
    await $("[name=payer_value]").fill("70");
    await p.evaluate(() => { failWith = "boom"; });
    await $("[type=submit]").click();
    await $(".error", { hasText: "boom" }).waitFor();
    await p.evaluate(() => { push(); });
    await p.waitForTimeout(50);
    assert.equal(await $(".error").count(), 1, "a background update must not hide the error");
    await p.evaluate(() => { failWith = null; calls.length = 0; });
    await $("[type=submit]").click();
    await $("#add").waitFor();
    const calls = await p.evaluate(() => window.calls);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].split_values, { a: 70, s: 30 });
    await $("#add").click();
    assert.equal(await $("[name=description]").inputValue(), "", "next form starts empty");
  },
  async "switching tabs keeps typed values; cancel drops them"(p, $) {
    await $("#add").click();
    await $("[name=description]").fill('A "quoted" <b>');
    await $("[name=paid_by]").selectOption("s");
    await $("[name=split]").selectOption("exact");
    await $("[name=payer_value]").fill("12.5");
    await $("[data-tab=insights]").click();
    await p.evaluate(() => push());
    await $("[data-tab=overview]").click();
    assert.equal(await $("[name=description]").inputValue(), 'A "quoted" <b>');
    assert.equal(await $("[name=paid_by]").inputValue(), "s");
    assert.equal(await $("[name=payer_value]").inputValue(), "12.5");
    await $("#cancel").click();
    await $("#add").click();
    assert.equal(await $("[name=description]").inputValue(), "");
  },
  async "settlement edit survives a tab switch"(p, $) {
    await $(".edit[data-id=paid]").click();
    assert.equal(await $("[name=amount]").inputValue(), "20");
    await $("[name=amount]").fill("33");
    await $("[data-tab=insights]").click();
    await $("[data-tab=overview]").click();
    await $("[type=submit]").click();
    await $("#add").waitFor();
    assert.equal(await p.evaluate(() => calls[0].amount), 33);
  },
  async "editing another entry replaces the open form"(p, $) {
    await $("#add").click();
    await $("[name=description]").fill("half typed");
    await $(".edit[data-id=food]").click();
    assert.equal(await $("[name=description]").inputValue(), "food");
    await $(".edit[data-id=rent]").click();
    assert.equal(await $("[name=description]").inputValue(), "rent");
  },
  async "scan fills its fields and keeps the split"(p, $) {
    await $("#add").click();
    await $("[name=split]").selectOption("percent");
    await $("[name=payer_value]").fill("70");
    await p.evaluate(() => { scan = { amount: 249.9, description: "Shop" }; });
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    await $("#file").setInputFiles({ name: "r.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await p.waitForFunction(() => panel.shadowRoot.querySelector("[name=amount]")?.value === "249.9");
    assert.equal(await $("[name=payer_value]").inputValue(), "70");
    assert.ok(await $("form .scan").isEnabled());
  },
  async "retired category survives an edit"(p, $) {
    await $(".edit[data-id=rent]").click();
    await $("[type=submit]").click();
    await $("#add").waitFor();
    assert.equal(await p.evaluate(() => calls[0].category), "Rent");
  },
  async "settle up sends the confirmed amount"(p, $) {
    p.once("dialog", (d) => d.accept());
    await $("#settle").click();
    await p.waitForFunction(() => calls.length);
    assert.deepEqual(await p.evaluate(() => calls[0]),
      { type: "fundsplit/settle", from: "s", to: "a", expected_cents: 5000 });
  },
  async "live updates stop when detached and resume with fresh data"(p, $) {
    await p.evaluate(() => panel.remove());
    assert.deepEqual(await p.evaluate(() => [subs.size, ready.size]), [0, 0]);
    await p.evaluate(() => { state.payments[0].amount = 7700; document.body.append(panel); });
    await $(".hero .big", { hasText: "77" }).waitFor();
    assert.deepEqual(await p.evaluate(() => [subs.size, ready.size]), [1, 1]);
  },
  async "live updates retry after a reconnect during startup"(p, $) {
    await p.clock.install();
    await p.evaluate(() => { subs.clear(); failSub = true; ready.forEach((cb) => cb()); });
    await p.waitForTimeout(50);
    assert.equal(await p.evaluate(() => subs.size), 0);
    await p.evaluate(() => { failSub = false; });
    await p.clock.runFor(5100);
    assert.equal(await p.evaluate(() => subs.size), 1);
  },
};

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await page.addScriptTag({ path: PANEL });
      await page.evaluate(mount);
      const $ = (sel, opts) => page.locator("fundsplit-panel").locator(sel, opts);
      await $(".hero").waitFor();
      await run(page, $);
      assert.deepEqual(errors, []);
      console.log(`ok   ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL ${name}\n${err.stack}`);
    }
    await page.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
