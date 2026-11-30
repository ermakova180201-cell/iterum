/* Regression checks for the optional on-device ghost AI.
 * These checks do not download 491 MB or require Internet access.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Script, createContext } from "node:vm";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");

function boot(){
  const listeners=new Map();
  const elements=new Map();
  for(const id of ["ghost-ai-toggle","ghost-ai-file","ghost-ai-local-file","ghost-ai-status"]){
    elements.set(id,{
      id,textContent:"",disabled:false,files:[],
      setAttribute(k,v){this[k]=v;},
      addEventListener(event,fn){this["on-"+event]=fn;},
      click(){this["on-click"]?.();},
    });
  }
  let networkCalls=0;
  const document={
    getElementById:id=>elements.get(id)||null,
    addEventListener:(event,fn)=>listeners.set(event,fn)
  };
  const window={iterumSelectedCaseId:()=>("a".repeat(32))};
  const source=read("public/ghost-local-ai.js");
  const script=new Script(source,{filename:"ghost-local-ai.js"});
  script.runInContext(createContext({
    document,window,
    console:{warn:()=>{}},
    fetch:()=>{networkCalls++;throw Error("No fetch allowed at initial load");},
  }));
  return {window,document,elements,listeners,get networkCalls(){return networkCalls;}};
}

test("opt-in AI is syntactically valid and does not download at startup",()=>{
  const t=boot();
  assert.equal(t.networkCalls,0);
  assert.equal(t.window.iterumGhostLocalAI.debug().ready,false);
  assert.equal(t.window.iterumGhostLocalAI.debug().enabled,false);
  assert.match(t.elements.get("ghost-ai-status").textContent,/491 МБ/);
  assert.equal(t.elements.get("ghost-ai-toggle").disabled,false);
});

test("clearing a session switches AI off and loses conversation history",()=>{
  const t=boot();
  t.window.iterumGhostLocalAI.clear();
  assert.equal(t.window.iterumGhostLocalAI.debug().enabled,false);
  assert.equal(t.window.iterumGhostLocalAI.debug().history,0);
  assert.equal(t.elements.get("ghost-ai-toggle")["aria-pressed"],"false");
  assert.equal(typeof t.listeners.get("iterum:assistant-memory-erased"),"function");
  t.listeners.get("iterum:assistant-memory-erased")();
  assert.equal(t.window.iterumGhostLocalAI.debug().enabled,false);
});

test("existing evidence assistant runs before neural small-talk and both have fallbacks",()=>{
  const html=read("public/index.html");
  const index=html.indexOf("const evidenceAnswer=memoryAnswer || brain?.answer(message,snapshot)");
  const model=html.indexOf("await window.iterumGhostLocalAI?.answer(message,snapshot)");
  const fallback=html.indexOf("answerAssistantQuestion(message)",model);
  assert.ok(index>=0 && model>index && fallback>model);
  assert.ok(html.includes('id="ghost-ai-toggle"'));
  assert.ok(html.includes('id="ghost-ai-file"'));
  assert.ok(html.includes('/ghost-local-ai.js?v=2'));
  assert.ok(html.includes('window.iterumGhostLocalAI?.clear?.()'));
});

test("source text and hidden case data are never passed to the language model",()=>{
  const code=read("public/ghost-local-ai.js");
  assert.ok(code.includes("isSafeQuestion(raw,ctx)"));
  assert.ok(code.includes("investigation.test(message"));
  assert.ok(!code.includes("iterumGhostEvidenceDialogue?.opened"));
  assert.ok(!code.includes("iterumGhostMemory?.snapshot"));
  assert.ok(code.includes('max_tokens:105'));
  assert.ok(code.includes("secretLeak.test(text)"));
  assert.ok(code.includes('const MODULE_URL="/vendor/wllama/index.js"'));
  assert.ok(code.includes("COMPAT_WASM_URL"));
  assert.ok(!code.includes("cdn.jsdelivr.net"));
  assert.ok(code.includes("Причина: "));
});
