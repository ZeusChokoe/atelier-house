import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isIP } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { products } from "./public/catalog.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const publicRoot = resolve(root, "public");
const port = Number(process.env.PORT || 3000);
const mode = process.env.PAYFAST_MODE === "live" ? "live" : "sandbox";
const gateway = mode === "live"
  ? "https://www.payfast.co.za/eng/process"
  : "https://sandbox.payfast.co.za/eng/process";

export { products };

const money = (minorUnits) => (minorUnits / 100).toFixed(2);
const env = (key, fallback = "") => process.env[key] || fallback;
const encodePayfast = (value) => encodeURIComponent(value)
  .replace(/[!'()*~]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  .replace(/%20/g, "+");

export function signPayfast(fields, passphrase = "") {
  const pairs = Object.entries(fields)
    .filter(([key, value]) => key !== "signature" && value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}=${encodePayfast(String(value).trim())}`);
  if (passphrase) pairs.push(`passphrase=${encodePayfast(passphrase.trim())}`);
  return createHash("md5").update(pairs.join("&"), "utf8").digest("hex");
}

function secureEqual(left, right) {
  const a = Buffer.from(String(left || ""), "utf8");
  const b = Buffer.from(String(right || ""), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function ipv4Number(address) {
  if (isIP(address) !== 4) return null;
  return address.split(".").reduce((n, octet) => (n * 256) + Number(octet), 0) >>> 0;
}

function ipInCidr(address, cidr) {
  const [network, bitsText] = cidr.split("/");
  const ip = ipv4Number(address);
  const base = ipv4Number(network);
  const bits = Number(bitsText);
  if (ip === null || base === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ip & mask) === (base & mask);
}

export function isTrustedPayfastIp(address, cidrs = []) {
  const normalized = address?.replace(/^::ffff:/, "");
  const ranges = cidrs.length ? cidrs : [
    "197.97.145.144/28", "197.97.145.160/28", "197.97.145.176/28",
    "197.97.145.192/28", "197.97.145.208/28", "41.74.179.192/27"
  ];
  return ranges.some((cidr) => ipInCidr(normalized, cidr));
}

function merchantConfigured() {
  if (!env("PAYFAST_MERCHANT_ID") || !env("PAYFAST_MERCHANT_KEY")) return false;
  try {
    publicUrl("/");
    return true;
  } catch {
    return false;
  }
}

function simulationAdapterUrl() {
  const configuredUrl = env("NEDO_ADAPTER_URL");
  if (!configuredUrl) return null;
  const adapter = new URL(configuredUrl);
  if (!["http:", "https:"].includes(adapter.protocol) || adapter.username || adapter.password || adapter.search || adapter.hash) {
    throw new Error("NEDO_ADAPTER_URL must be an HTTP(S) adapter origin.");
  }
  return adapter.toString().replace(/\/+$/, "");
}

function publicUrl(path) {
  const base = env("PUBLIC_URL").replace(/\/+$/, "");
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new Error("PUBLIC_URL must be an HTTPS origin before enabling PayFast checkout.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("PUBLIC_URL must be an HTTPS origin before enabling PayFast checkout.");
  }
  return `${url.origin}${path}`;
}

function sendJson(response, status, value) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readBody(request, limit = 16_384) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handleCheckout(request, response, database) {
  if (!merchantConfigured()) {
    return sendJson(response, 503, {
      error: "PayFast is not configured yet. Add PAYFAST_MERCHANT_ID and PAYFAST_MERCHANT_KEY to enable checkout."
    });
  }

  let input;
  try {
    input = JSON.parse(await readBody(request));
  } catch {
    return sendJson(response, 400, { error: "Please send a valid cart." });
  }
  if (!input || typeof input !== "object" || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > products.length) {
    return sendJson(response, 400, { error: "Your bag is empty or invalid." });
  }

  const quantities = new Map();
  for (const item of input.items) {
    if (!item || typeof item.id !== "string" || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
      return sendJson(response, 400, { error: "A product quantity is invalid." });
    }
    quantities.set(item.id, (quantities.get(item.id) || 0) + item.quantity);
  }
  if ([...quantities.values()].some((quantity) => quantity > 10) ||
      [...quantities.keys()].some((id) => !products.some((product) => product.id === id))) {
    return sendJson(response, 400, { error: "Your bag contains an unavailable item." });
  }

  const basket = [...quantities].map(([id, quantity]) => {
    const product = products.find((entry) => entry.id === id);
    return { ...product, quantity };
  });
  const total = basket.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const orderId = randomUUID();
  const fields = {
    merchant_id: env("PAYFAST_MERCHANT_ID"),
    merchant_key: env("PAYFAST_MERCHANT_KEY"),
    return_url: publicUrl("/?payment=returned"),
    cancel_url: publicUrl("/?payment=cancelled"),
    notify_url: publicUrl("/api/payfast/itn"),
    m_payment_id: orderId,
    amount: money(total),
    item_name: basket.length === 1 ? basket[0].name : `Atelier House order (${basket.length} pieces)`,
    item_description: "Independent designer fashion from Atelier House"
  };
  fields.signature = signPayfast(fields, env("PAYFAST_PASSPHRASE"));
  database.prepare("INSERT INTO orders (id, total, state, created_at) VALUES (?, ?, 'pending', ?)").run(orderId, total, Date.now());
  return sendJson(response, 200, { action: gateway, fields });
}

async function verifyPayfastNotification(rawBody) {
  const form = new URLSearchParams(rawBody);
  const fields = Object.fromEntries(form.entries());
  if (!fields.signature || !secureEqual(fields.signature, signPayfast(fields, env("PAYFAST_PASSPHRASE")))) {
    return { ok: false, reason: "Invalid signature" };
  }
  const verifyUrl = mode === "live"
    ? "https://www.payfast.co.za/eng/query/validate"
    : "https://sandbox.payfast.co.za/eng/query/validate";
  const result = await fetch(verifyUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: rawBody,
    signal: AbortSignal.timeout(10_000)
  });
  if (!result.ok || (await result.text()).trim() !== "VALID") {
    return { ok: false, reason: "PayFast validation failed" };
  }
  return { ok: true, fields };
}

async function handleItn(request, response, database) {
  if (!merchantConfigured()) {
    response.writeHead(503, { "content-type": "text/plain" });
    return response.end("PayFast is not configured");
  }
  const trustedCidrs = env("PAYFAST_TRUSTED_IP_RANGES").split(",").map((value) => value.trim()).filter(Boolean);
  if (!isTrustedPayfastIp(request.socket.remoteAddress, trustedCidrs)) {
    response.writeHead(403, { "content-type": "text/plain" });
    return response.end("Untrusted notification source");
  }
  let rawBody;
  try {
    rawBody = await readBody(request, 32_768);
  } catch {
    response.writeHead(413, { "content-type": "text/plain" });
    return response.end("Notification too large");
  }
  let verified;
  try {
    verified = await verifyPayfastNotification(rawBody);
  } catch (error) {
    console.error("PayFast ITN validation could not be completed:", error.message);
    response.writeHead(502, { "content-type": "text/plain" });
    return response.end("Validation unavailable");
  }
  if (!verified.ok) {
    response.writeHead(400, { "content-type": "text/plain" });
    return response.end(verified.reason);
  }
  const { fields } = verified;
  const order = database.prepare("SELECT total, state FROM orders WHERE id = ?").get(fields.m_payment_id);
  if (!order || fields.merchant_id !== env("PAYFAST_MERCHANT_ID") ||
      !secureEqual(fields.amount_gross, money(order.total))) {
    response.writeHead(400, { "content-type": "text/plain" });
    return response.end("Order verification failed");
  }
  if (order.state === "paid") {
    response.writeHead(200, { "content-type": "text/plain" });
    return response.end("OK");
  }
  if (fields.payment_status !== "COMPLETE") {
    response.writeHead(200, { "content-type": "text/plain" });
    return response.end("OK");
  }
  const update = database.prepare("UPDATE orders SET state = 'paid', paid_at = ? WHERE id = ? AND state = 'pending'")
    .run(Date.now(), fields.m_payment_id);
  if (Number(update.changes) !== 1) {
    const current = database.prepare("SELECT state FROM orders WHERE id = ?").get(fields.m_payment_id);
    if (current?.state !== "paid") {
      response.writeHead(409, { "content-type": "text/plain" });
      return response.end("Order could not be updated");
    }
  }
  response.writeHead(200, { "content-type": "text/plain" });
  response.end("OK");
}

async function handleSimulationJob(request, response) {
  let adapterUrl;
  try {
    adapterUrl = simulationAdapterUrl();
  } catch (error) {
    console.error("Optional NeDO adapter configuration is invalid:", error.message);
    return sendJson(response, 503, { error: "Garment simulation is unavailable." });
  }
  if (!adapterUrl) return sendJson(response, 503, { error: "Garment simulation is not configured." });

  let input;
  try {
    input = JSON.parse(await readBody(request));
  } catch {
    return sendJson(response, 400, { error: "Please choose a valid garment." });
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return sendJson(response, 400, { error: "Please choose a valid garment." });
  }
  const product = products.find((entry) => entry.id === input.product_id);
  if (!product) return sendJson(response, 400, { error: "That garment is not available for simulation." });
  const measurements = input.measurements;
  const measurementBounds = { height: [130, 220], bust: [60, 160], waist: [45, 150], hips: [60, 170] };
  if (!measurements || typeof measurements !== "object" || Array.isArray(measurements) ||
      Object.entries(measurementBounds).some(([key, [min, max]]) =>
        !Number.isInteger(measurements[key]) || measurements[key] < min || measurements[key] > max)) {
    return sendJson(response, 400, { error: "Please provide valid body measurements in centimetres." });
  }
  const measurementsCm = Object.fromEntries(Object.keys(measurementBounds).map((key) => [key, measurements[key]]));

  try {
    const headers = { "content-type": "application/json" };
    if (env("NEDO_ADAPTER_TOKEN")) headers.authorization = `Bearer ${env("NEDO_ADAPTER_TOKEN")}`;
    const adapterResponse = await fetch(`${adapterUrl}/simulate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        product_id: product.id,
        garment_name: product.name,
        designer: product.designer,
        measurements_cm: measurementsCm
      }),
      signal: AbortSignal.timeout(20_000)
    });
    const text = await adapterResponse.text();
    if (!adapterResponse.ok) {
      console.error("Optional NeDO adapter returned an error:", adapterResponse.status);
      return sendJson(response, 502, { error: "The simulation service could not start a motion study." });
    }
    if (text.length > 8_192) return sendJson(response, 502, { error: "The simulation service returned an invalid response." });
    const result = JSON.parse(text);
    if (typeof result.job_id !== "string" || !result.job_id || result.job_id.length > 128 ||
        typeof result.status !== "string" || !result.status || result.status.length > 32) {
      return sendJson(response, 502, { error: "The simulation service returned an invalid response." });
    }
    return sendJson(response, 202, { job_id: result.job_id, status: result.status });
  } catch (error) {
    console.error("Optional NeDO adapter request failed:", error.message);
    return sendJson(response, 502, { error: "The simulation service is unavailable right now." });
  }
}

async function serveStatic(pathname, response) {
  const relativePath = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const isThreeAsset = pathname.startsWith("/vendor/");
  const threeBuildRoot = resolve(root, "node_modules", "three", "build");
  const file = isThreeAsset
    ? resolve(threeBuildRoot, decodeURIComponent(pathname.slice("/vendor/".length)))
    : resolve(publicRoot, relativePath);
  if ((isThreeAsset && !file.startsWith(`${threeBuildRoot}${sep}`)) ||
      (!isThreeAsset && file !== publicRoot && !file.startsWith(`${publicRoot}${sep}`))) {
    response.writeHead(403);
    return response.end("Forbidden");
  }
  try {
    const content = await readFile(file);
    const mimeTypes = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".mjs": "text/javascript; charset=utf-8",
      ".svg": "image/svg+xml",
      ".webp": "image/webp",
      ".png": "image/png"
    };
    response.writeHead(200, {
      "content-type": mimeTypes[extname(file)] || "application/octet-stream",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff"
    });
    response.end(content);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
}

export async function createAppServer() {
  const databasePath = env("ORDER_DATABASE_PATH", resolve(root, "data", "orders.sqlite"));
  if (databasePath !== ":memory:") await mkdir(dirname(resolve(databasePath)), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      total INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending', 'paid')),
      created_at INTEGER NOT NULL,
      paid_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders(created_at);
  `);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && url.pathname === "/api/config") {
        return sendJson(response, 200, { paymentReady: merchantConfigured(), mode });
      }
      if (request.method === "GET" && url.pathname === "/api/simulation/status") {
        let adapterUrl;
        try {
          adapterUrl = simulationAdapterUrl();
          if (!adapterUrl) return sendJson(response, 200, { configured: false, available: false });
          const headers = {};
          if (env("NEDO_ADAPTER_TOKEN")) headers.authorization = `Bearer ${env("NEDO_ADAPTER_TOKEN")}`;
          const health = await fetch(`${adapterUrl}/health`, { headers, signal: AbortSignal.timeout(3_000) });
          return sendJson(response, 200, { configured: true, available: health.ok });
        } catch (error) {
          console.warn("Optional NeDO adapter is unavailable:", error.message);
          return sendJson(response, 200, { configured: true, available: false });
        }
      }
      if (request.method === "POST" && url.pathname === "/api/simulation/jobs") {
        return await handleSimulationJob(request, response);
      }
      if (request.method === "GET" && url.pathname.startsWith("/api/orders/")) {
        const orderId = url.pathname.slice("/api/orders/".length);
        const order = database.prepare("SELECT state FROM orders WHERE id = ?").get(orderId);
        return sendJson(response, order ? 200 : 404, order ? { state: order.state } : { error: "Order not found." });
      }
      if (request.method === "POST" && url.pathname === "/api/checkout") return await handleCheckout(request, response, database);
      if (request.method === "POST" && url.pathname === "/api/payfast/itn") return await handleItn(request, response, database);
      if (request.method === "GET") return await serveStatic(url.pathname, response);
      response.writeHead(405, { allow: "GET, POST" });
      response.end();
    } catch (error) {
      console.error("Request failed:", error.message);
      if (!response.headersSent) sendJson(response, 500, { error: "Something went wrong. Please try again." });
      else response.end();
    }
  });
  server.on("close", () => database.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  createAppServer().then((server) => server.listen(port, () => {
    console.log(`Atelier House listening at http://localhost:${port} (${mode} PayFast)`);
  })).catch((error) => {
    console.error("Could not start Atelier House:", error.message);
    process.exitCode = 1;
  });
}
