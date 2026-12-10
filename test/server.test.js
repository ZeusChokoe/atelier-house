import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isTrustedPayfastIp, products, signPayfast } from "../server.mjs";

test("PayFast signature is deterministic and excludes the signature field", () => {
  const fields = { merchant_id: "10000100", amount: "12.00", item_name: "Quiet form" };
  const signed = signPayfast(fields, "secret phrase");
  assert.equal(signed, signPayfast({ ...fields, signature: "ignored" }, "secret phrase"));
  assert.notEqual(signed, signPayfast(fields, "different phrase"));
  assert.match(signed, /^[a-f0-9]{32}$/);
});

test("PayFast signature uses application/x-www-form-urlencoded encoding", () => {
  const fields = { item_name: "A considered piece" };
  const expected = createHash("md5").update("item_name=A+considered+piece").digest("hex");
  assert.equal(signPayfast(fields), expected);
});

test("PayFast signature escapes punctuation and the passphrase", () => {
  const fields = { item_name: "A!'s ~piece" };
  const expected = createHash("md5").update("item_name=A%21%27s+%7Epiece&passphrase=secret%21").digest("hex");
  assert.equal(signPayfast(fields, "secret!"), expected);
});

test("PayFast notification address allowlist accepts official ranges only", () => {
  assert.equal(isTrustedPayfastIp("197.97.145.146"), true);
  assert.equal(isTrustedPayfastIp("41.74.179.220"), true);
  assert.equal(isTrustedPayfastIp("8.8.8.8"), false);
  assert.equal(isTrustedPayfastIp("::1"), false);
});

test("product prices are server-owned and represented in cents", () => {
  assert.equal(products.length, 6);
  assert.ok(products.every((product) => Number.isInteger(product.price) && product.price >= 980000));
});

test("checkout signs a server-priced sandbox order and rejects unknown products", async (t) => {
  const dataDirectory = mkdtempSync(join(tmpdir(), "atelier-house-"));
  const previous = {
    ORDER_DATABASE_PATH: process.env.ORDER_DATABASE_PATH,
    PAYFAST_MERCHANT_ID: process.env.PAYFAST_MERCHANT_ID,
    PAYFAST_MERCHANT_KEY: process.env.PAYFAST_MERCHANT_KEY,
    PAYFAST_PASSPHRASE: process.env.PAYFAST_PASSPHRASE,
    PAYFAST_TRUSTED_IP_RANGES: process.env.PAYFAST_TRUSTED_IP_RANGES,
    PUBLIC_URL: process.env.PUBLIC_URL,
    PAYFAST_MODE: process.env.PAYFAST_MODE
  };
  Object.assign(process.env, {
    ORDER_DATABASE_PATH: join(dataDirectory, "orders.sqlite"),
    PAYFAST_MERCHANT_ID: "10000100",
    PAYFAST_MERCHANT_KEY: "merchant-key",
    PAYFAST_PASSPHRASE: "phrase",
    PAYFAST_TRUSTED_IP_RANGES: "127.0.0.1/32",
    PUBLIC_URL: "https://atelier.example",
    PAYFAST_MODE: "sandbox"
  });
  const { createAppServer } = await import("../server.mjs");
  let server = await createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dataDirectory, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const config = await fetch(`${baseUrl}/api/config`).then((response) => response.json());
  assert.deepEqual(config, { paymentReady: true, mode: "sandbox" });
  const checkoutResponse = await fetch(`${baseUrl}/api/checkout`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [{ id: "form-01", quantity: 1, price: 1 }] })
  });
  const checkout = await checkoutResponse.json();
  assert.equal(checkoutResponse.status, 200);
  assert.equal(checkout.action, "https://sandbox.payfast.co.za/eng/process");
  assert.equal(checkout.fields.amount, "18900.00");
  assert.equal(checkout.fields.merchant_key, "merchant-key");
  const { signature, ...unsigned } = checkout.fields;
  assert.equal(signature, signPayfast(unsigned, "phrase"));
  const homepage = await fetch(baseUrl);
  assert.equal(homepage.status, 200);
  assert.match(await homepage.text(), /A wardrobe/);
  const threeModule = await fetch(`${baseUrl}/vendor/three.module.js`);
  assert.equal(threeModule.status, 200);
  assert.match(threeModule.headers.get("content-type"), /javascript/);
  const threeCoreModule = await fetch(`${baseUrl}/vendor/three.core.js`);
  assert.equal(threeCoreModule.status, 200);
  assert.match(threeCoreModule.headers.get("content-type"), /javascript/);
  const traversal = await fetch(`${baseUrl}/vendor/..%2f..%2fserver.mjs`);
  assert.notEqual(traversal.status, 200);
  const unknownProduct = await fetch(`${baseUrl}/api/checkout`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [{ id: "unknown", quantity: 1 }] })
  });
  assert.equal(unknownProduct.status, 400);
  const notification = {
    merchant_id: "10000100",
    m_payment_id: checkout.fields.m_payment_id,
    amount_gross: "18900.00",
    payment_status: "COMPLETE"
  };
  const body = new URLSearchParams({ ...notification, signature: signPayfast(notification, "phrase") }).toString();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/eng/query/validate")) return new Response("VALID");
    return originalFetch(input, options);
  };
  try {
    const itn = () => originalFetch(`${baseUrl}/api/payfast/itn`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body
    });
    assert.equal((await itn()).status, 200);
    assert.deepEqual(
      await originalFetch(`${baseUrl}/api/orders/${checkout.fields.m_payment_id}`).then((response) => response.json()),
      { state: "paid" }
    );
    assert.equal((await itn()).status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
  await new Promise((resolve) => server.close(resolve));
  server = await createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const persistedOrder = await fetch(`http://127.0.0.1:${server.address().port}/api/orders/${checkout.fields.m_payment_id}`)
    .then((response) => response.json());
  assert.deepEqual(persistedOrder, { state: "paid" });
});

test("optional NeDO adapter is disabled without configuration", async (t) => {
  const previous = {
    ORDER_DATABASE_PATH: process.env.ORDER_DATABASE_PATH,
    NEDO_ADAPTER_URL: process.env.NEDO_ADAPTER_URL,
    NEDO_ADAPTER_TOKEN: process.env.NEDO_ADAPTER_TOKEN
  };
  process.env.ORDER_DATABASE_PATH = ":memory:";
  delete process.env.NEDO_ADAPTER_URL;
  const { createAppServer } = await import("../server.mjs");
  const server = await createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const status = await fetch(`http://127.0.0.1:${server.address().port}/api/simulation/status`).then((response) => response.json());
  assert.deepEqual(status, { configured: false, available: false });
  const unavailable = await fetch(`http://127.0.0.1:${server.address().port}/api/simulation/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ product_id: "form-01" })
  });
  assert.equal(unavailable.status, 503);
});

test("configured NeDO adapter receives a catalog-owned motion-study request", async (t) => {
  let received;
  let receivedAuthorization;
  const adapter = createServer(async (request, response) => {
    if (request.url === "/health") {
      receivedAuthorization = request.headers.authorization;
      if (receivedAuthorization !== "Bearer adapter-secret") {
        response.writeHead(401).end("unauthorized");
        return;
      }
      response.writeHead(200).end("ok");
      return;
    }
    receivedAuthorization = request.headers.authorization;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    received = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    response.writeHead(202, { "content-type": "application/json" });
    response.end(JSON.stringify({ job_id: "motion-001", status: "queued" }));
  });
  await new Promise((resolve) => adapter.listen(0, "127.0.0.1", resolve));
  const previous = {
    ORDER_DATABASE_PATH: process.env.ORDER_DATABASE_PATH,
    NEDO_ADAPTER_URL: process.env.NEDO_ADAPTER_URL,
    NEDO_ADAPTER_TOKEN: process.env.NEDO_ADAPTER_TOKEN
  };
  process.env.ORDER_DATABASE_PATH = ":memory:";
  process.env.NEDO_ADAPTER_URL = `http://127.0.0.1:${adapter.address().port}`;
  process.env.NEDO_ADAPTER_TOKEN = "adapter-secret";
  const { createAppServer } = await import("../server.mjs");
  const server = await createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await Promise.all([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => adapter.close(resolve))
    ]);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const status = await fetch(`${baseUrl}/api/simulation/status`).then((response) => response.json());
  assert.deepEqual(status, { configured: true, available: true });
  assert.equal(receivedAuthorization, "Bearer adapter-secret");
  const invalidModel = await fetch(`${baseUrl}/api/simulation/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ product_id: "form-01", measurements: { height: 300, bust: 88, waist: 72, hips: 96 } })
  });
  assert.equal(invalidModel.status, 400);
  const job = await fetch(`${baseUrl}/api/simulation/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      product_id: "form-01",
      garment_name: "client supplied name",
      measurements: { height: 170, bust: 88, waist: 72, hips: 96, private_extra: "not forwarded" }
    })
  });
  assert.equal(job.status, 202);
  assert.deepEqual(await job.json(), { job_id: "motion-001", status: "queued" });
  assert.deepEqual(received, {
    product_id: "form-01",
    garment_name: "The Sculpted Blazer",
    designer: "Mara Sloane",
    measurements_cm: { height: 170, bust: 88, waist: 72, hips: 96 }
  });
  assert.equal(receivedAuthorization, "Bearer adapter-secret");
});
