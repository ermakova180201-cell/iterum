/* ITERUM: the original evidence-based ghost must work without external AI.
 * The check intentionally does not need network access, model files or API keys.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");

test("ghost UI contains no model loading controls or cloud-chat scripts",()=>{
  const html=read("public/index.html");
  assert.doesNotMatch(html,/ghost-(?:local|cloud)-ai|ghost-ai-(?:toggle|file|status)|\.gguf|iterumGhost(?:Local|Cloud)AI/);
  assert.match(html,/ghost-intelligence\.js/);
  assert.match(html,/ghost-persistent-memory\.js/);
  assert.match(html,/ghost-personality\.js/);
  assert.match(html,/ghost-evidence-dialogue\.js/);
});

test("chat uses the original deterministic answer pipeline",()=>{
  const html=read("public/index.html");
  assert.match(html,/const answer = memoryAnswer \|\| brain\?\.answer\(message,snapshot\) \|\| answerAssistantQuestion\(message\);/);
  assert.doesNotMatch(html,/neuralAnswer|\/api\/player\/ghost-chat/);
});

test("Cloudflare AI binding and obsolete inference files are absent",()=>{
  const wr=JSON.parse(read("wrangler.jsonc"));
  assert.equal(wr.ai,undefined);
  const worker=read("src/index.js");
  assert.doesNotMatch(worker,/ghost-cloud-ai|ghost-chat|handleGhostCloudChat/);
  for(const path of ["public/ghost-local-ai.js","public/ghost-cloud-ai.js","src/ghost-cloud-ai.mjs","docs/ghost-cloud-ai.md"])
    assert.equal(existsSync(join(root,path)),false,path);
});

test("original ghost memory remains and has its journal endpoint",()=>{
  const worker=read("src/index.js");
  assert.match(worker,/\/api\/player\/ghost-journal/);
  assert.match(read("public/ghost-intelligence.js"),/window\.iterumGhostBrain/);
  assert.match(read("public/ghost-personality.js"),/window\.iterumGhostPersona/);
});
