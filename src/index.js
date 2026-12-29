// Reusable payment gate. It is the same for every product.
import { Hono } from "hono";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { createFacilitatorConfig } from "@coinbase/x402";
import { bazaarResourceServerExtension, declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { INFO, TOOLS } from "./tools.js";

// Seller wallet's PUBLIC address: check every character
const PAY_TO = "0x674fDC287d2ea1a29ea248cf5e38e4550f38ee05";
const MAINNET = "eip155:8453";
const MAX = 50000; // characters per request

const schemaFor = (example) => ({
  type: "object", required: Object.keys(example),
  properties: Object.fromEntries(Object.entries(example).map(([k, v]) =>
    [k, { type: typeof v === "string" ? "string" : "object" }])),
});

const routes = (network) => Object.fromEntries(TOOLS.map((t) => [`POST ${t.path}`, {
  accepts: { scheme: "exact", price: `$${t.price}`, network, payTo: PAY_TO },
  description: t.summary, mimeType: "application/json",
  extensions: declareDiscoveryExtension({
    bodyType: "json", input: t.example, inputSchema: schemaFor(t.example), output: { example: {} },
  }),
}]));

let gate;
async function connect(env) {
  const config = env.NETWORK === MAINNET
    ? createFacilitatorConfig(env.CDP_API_KEY_ID, env.CDP_API_KEY_SECRET)
    : { url: "https://x402.org/facilitator" };
  for (let attempt = 1; ; attempt++) {
    try {
      const server = new x402ResourceServer(new HTTPFacilitatorClient(config))
        .register(env.NETWORK, new ExactEvmScheme())
        .registerExtension(bazaarResourceServerExtension);
      await server.initialize();
      return paymentMiddleware(routes(env.NETWORK), server, undefined, undefined, false);
    } catch (err) {
      console.log("Payment setup failed, attempt", attempt, String(err.message));
      if (attempt === 3) throw err;
      await new Promise((done) => setTimeout(done, 500 * attempt));
    }
  }
}

const app = new Hono();

app.get("/", (c) => c.text([INFO.title, INFO.description,
  c.env.NETWORK === MAINNET ? "Real USDC on Base" : "TEST MODE (Base Sepolia)",
  ...TOOLS.map((t) => `POST ${t.path}  $${t.price}  ${t.summary}`), "/openapi.json"].join("\n")));

// TEMPORARY diagnostic: remove after fixing
app.get("/debug", async (c) => {
  const keys = { network: c.env.NETWORK, hasKeyId: Boolean(c.env.CDP_API_KEY_ID), hasSecret: Boolean(c.env.CDP_API_KEY_SECRET) };
  try {
    const client = new HTTPFacilitatorClient(createFacilitatorConfig(c.env.CDP_API_KEY_ID, c.env.CDP_API_KEY_SECRET));
    await client.getSupported();
    return c.json({ ...keys, ok: true });
  } catch (err) {
    return c.json({ ...keys, ok: false, error: String(err.message).slice(0, 200) });
  }
});

app.get("/openapi.json", (c) => c.json({
  openapi: "3.1.0",
  info: { ...INFO, version: "1.0.0", "x-guidance": INFO.description },
  paths: Object.fromEntries(TOOLS.map((t) => [t.path, { post: {
    summary: t.summary,
    requestBody: { required: true, content: { "application/json": { schema: schemaFor(t.example), example: t.example } } },
    "x-payment-info": { price: { mode: "fixed", currency: "USD", amount: Number(t.price).toFixed(6) }, protocols: [{ x402: {} }] },
    responses: { 200: { description: "OK" }, 402: { description: "Payment Required" } },
  } }])),
}));

app.use(async (c, next) => {
  if (!TOOLS.some((t) => t.path === c.req.path)) return next();
  try { gate ??= await connect(c.env); }
  catch { return c.json({ error: "Payment service unavailable, try again" }, 503); }
  return gate(c, next);
});

// Nothing is logged or stored. Errors (400 and up) are not charged.
for (const t of TOOLS) {
  app.post(t.path, async (c) => {
    const raw = await c.req.text();
    if (raw.length > MAX) return c.json({ error: "Request too large" }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    if (!body || typeof body !== "object") return c.json({ error: "Send a JSON object" }, 400);
    const result = t.run(body);
    return c.json(result.body, result.status);
  });
}

export default app;
