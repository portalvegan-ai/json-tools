// Change only this file to make a new product from the template.
import { Validator } from "@cfworker/json-schema";

export const INFO = {
  title: "JSON Repair & Validator",
  description: "Check, repair and validate JSON. Repair fixes syntax only and never invents values.",
};

// ---- JSON repair: fixes syntax only, never invents values ----
export function repairJson(text) {
  const fixes = new Set();
  let src = text.trim();
  const fence = src.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) { src = fence[1]; fixes.add("removed code fence"); }

  const tokens = [];
  const re = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}\[\]:,]|[^\s{}\[\]:,"'\/]+/y;
  let at = 0;
  while (at < src.length) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m) return null; // e.g. unterminated string
    at = re.lastIndex;
    let t = m[0];
    if (/^\s/.test(t)) continue;
    if (t.startsWith("//") || t.startsWith("/*")) { fixes.add("removed comments"); continue; }
    if (t[0] === "'") {
      t = '"' + t.slice(1, -1).replace(/\\'|\\.|"/g, (x) => x === "\\'" ? "'" : x === '"' ? '\\"' : x) + '"';
      fixes.add("converted single quotes");
    }
    tokens.push(t);
  }

  const words = { True: "true", False: "false", None: "null" };
  const out = [];
  tokens.forEach((t, i) => {
    if (Object.hasOwn(words, t)) { t = words[t]; fixes.add("converted Python literals"); }
    if (tokens[i + 1] === ":" && /^[A-Za-z_$][\w$]*$/.test(t)) { t = `"${t}"`; fixes.add("quoted keys"); }
    const prev = out[out.length - 1];
    if (prev && !/^[{\[:,]$/.test(prev) && !/^[}\]:,]$/.test(t)) { out.push(","); fixes.add("added missing commas"); }
    if (/^[}\]]$/.test(t) && prev === ",") { out.pop(); fixes.add("removed trailing commas"); }
    out.push(t);
  });
  const repaired = out.join("");
  try { JSON.parse(repaired); } catch { return null; }
  // returned as text, so very large numbers keep every digit
  return { repaired, fixes: [...fixes] };
}

const fail = (status, error) => ({ status, body: { error } });
const ok = (body) => ({ status: 200, body });
const needText = (b) => typeof b.text === "string";

export const TOOLS = [
  {
    path: "/json-check", price: "0.001", summary: "Check whether text is valid JSON",
    example: { text: '{"a":1}' },
    run(b) {
      if (!needText(b)) return fail(400, 'Send "text" as a string');
      try { JSON.parse(b.text); return ok({ valid: true }); }
      catch (e) { return ok({ valid: false, error: e.message }); }
    },
  },
  {
    path: "/json-repair", price: "0.005", summary: "Repair common JSON syntax errors and list each fix",
    example: { text: "{a:1,}" },
    run(b) {
      if (!needText(b)) return fail(400, 'Send "text" as a string');
      const result = repairJson(b.text);
      return result ? ok(result) : fail(422, "Could not repair safely");
    },
  },
  {
    path: "/json-validate", price: "0.002", summary: "Validate data against a JSON Schema (draft 2020-12)",
    example: { data: { a: 1 }, schema: { type: "object" } },
    run(b) {
      if (!("data" in b) || !b.schema || typeof b.schema !== "object")
        return fail(400, 'Send "data" and a "schema" object');
      try {
        const r = new Validator(b.schema, "2020-12", false).validate(b.data);
        return ok({ valid: r.valid, errors: r.errors.slice(0, 20).map((e) =>
          ({ path: e.instanceLocation, keyword: e.keyword, message: e.error })) });
      } catch (e) { return fail(422, "Unsupported schema: " + String(e.message).slice(0, 200)); }
    },
  },
];
