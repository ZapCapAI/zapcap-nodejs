// Fetches the live ZapCap OpenAPI spec and writes api.json for the generator.
// The live spec puts `required: true/false` on nested object properties (a NestJS
// pattern that OpenAPI 3 does not allow), so those are folded into the parent's
// `required` array before generation.
import { writeFileSync } from "node:fs";

const SPEC_URL = process.env.ZAPCAP_SPEC_URL ?? "https://api.zapcap.ai/api-json";

function fixRequired(schema) {
  if (!schema || typeof schema !== "object") return;
  if (Array.isArray(schema)) return schema.forEach(fixRequired);
  if (schema.properties && typeof schema.properties === "object") {
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    for (const [name, prop] of Object.entries(schema.properties)) {
      if (prop && typeof prop === "object" && typeof prop.required === "boolean") {
        if (prop.required) required.add(name);
        delete prop.required;
      }
    }
    if (required.size) schema.required = [...required];
  }
  for (const value of Object.values(schema)) fixRequired(value);
}

const res = await fetch(SPEC_URL);
if (!res.ok) throw new Error(`GET ${SPEC_URL} -> ${res.status}`);
const spec = await res.json();
fixRequired(spec);
writeFileSync(new URL("../api.json", import.meta.url), JSON.stringify(spec, null, 2) + "\n");
console.log(`api.json written: ${Object.keys(spec.paths).length} paths, ${Object.keys(spec.components.schemas).length} schemas`);
