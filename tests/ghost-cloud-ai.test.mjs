/* Hosted ITERUM ghost regression checks. Run with npm test. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname,join } from "node:path";
import { fileURLToPath } from "node:url";
import { Script,createContext } from "node:vm";
import {handleGhostCloudChat,isGhostCasualMessage,GHOST_AI_MODEL} from "../src/ghost-cloud-ai.mjs";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");
const CASE_ID="a".repeat(32);
function bootServer(output={response:"Я здесь! Призракам тоже нравится хорошая шутка."}){
  const usage=new Map(),calls=[];
  let active=true;
  const env={
    AI:{run:async(model,payload)=>{calls.push({model,payload});return output;}},
    DB:{prepare(sql){
      return {
        async run(){if(!sql.startsWith("CREATE TABLE"))throw Error("unexpected create");return{meta:{changes:0}};},
        bind(...args){
          if(sql.startsWith("SELECT status FROM cases"))return{first:async()=>active?{status:"active"}:null};
          if(sql.startsWith("INSERT INTO ghost_ai_daily_usage"))return{run:async()=>{
            const [scope,limit]=args;
            const prev=usage.get(scope)||0;
            if(prev>=limit)return{meta:{changes:0}};
            usage.set(scope,prev+1);return{meta:{changes:1}};
          }};
          throw Error("unexpected statement "+sql);
        }
      };
    }}
  };
  const user={id:"user1",email:"player@example.com"};
  const request=(message,extras={})=>new Request("https://example.com/api/player/ghost-chat",{
    method:"POST",headers:{"content-type":"application/json","origin":"https://example.com",...extras.headers},
    body:JSON.stringify({caseId:CASE_ID,message,history:[],...extras})
  });
  return {env,user,request,calls,usage,setActive:v=>{active=v}};
}
const body=async(res)=>res.json();

test("the selected Cloudflare model is not deprecated and no file download is required",()=>{
  assert.equal(GHOST_AI_MODEL,"@cf/google/gemma-4-26b-a4b-it");
  const w=read("wrangler.jsonc");
  assert.equal(JSON.parse(w).ai.binding,"AI");
  const html=read("public/index.html");
  assert.ok(html.includes('/ghost-cloud-ai.js?v=1'));
  assert.ok(!html.includes("/ghost-local-ai.js"));
  assert.ok(!html.includes('id="ghost-ai-toggle"'));
  assert.ok(!html.includes('id="ghost-ai-file"'));
  assert.ok(!html.includes('.gguf'));
  const client=read("public/ghost-cloud-ai.js");
  assert.ok(client.includes('"/api/player/ghost-chat"'));
  assert.ok(!client.includes("huggingface.co"));
  assert.ok(!client.includes("wllama"));
});

test("evidence questions are never sent to the model",async()=>{
  const t=bootServer();
  const response=await handleGhostCloudChat(t.request("Кто виноват в аварии?"),t.env,t.user);
  assert.deepEqual(await body(response),{handled:false});
  assert.equal(t.calls.length,0);
  assert.equal(t.usage.size,0);
  assert.equal(isGhostCasualMessage("что такое ATLAS?"),false);
  assert.equal(isGhostCasualMessage("Как поживаешь?"),true);
});

test("a casual conversation uses authenticated case context but not case data",async()=>{
  const t=bootServer();
  const response=await handleGhostCloudChat(t.request("Как твои дела?"),t.env,t.user);
  assert.equal(response.status,200);
  assert.equal((await body(response)).handled,true);
  assert.equal(t.calls.length,1);
  assert.equal(t.calls[0].model,GHOST_AI_MODEL);
  assert.deepEqual(t.calls[0].payload.messages.map(m=>m.role),["system","user"]);
  assert.ok(!JSON.stringify(t.calls[0].payload).includes("28.05.2025"));
  assert.equal(t.calls[0].payload.max_completion_tokens,130);
});

test("request requires login, JSON, matching origin and active case",async()=>{
  const t=bootServer();
  let r=await handleGhostCloudChat(t.request("Привет"),t.env,null);
  assert.equal(r.status,401);
  r=await handleGhostCloudChat(t.request("Привет",{headers:{origin:"https://bad.example"}}),t.env,t.user);
  assert.equal(r.status,403);
  const plain=new Request("https://example.com/api/player/ghost-chat",{
    method:"POST",headers:{"content-type":"text/plain"},body:"abc"
  });
  r=await handleGhostCloudChat(plain,t.env,t.user);
  assert.equal(r.status,415);
  t.setActive(false);
  r=await handleGhostCloudChat(t.request("Привет"),t.env,t.user);
  assert.equal(r.status,403);
  assert.equal(t.calls.length,0);
});

test("free daily per-user cap does not expose any provider secret",async()=>{
  const t=bootServer();
  for(let i=0;i<20;i++){
    const r=await handleGhostCloudChat(t.request("Привет"),t.env,t.user);
    assert.equal(r.status,200);
  }
  const last=await handleGhostCloudChat(t.request("Привет"),t.env,t.user);
  assert.equal(last.status,429);
  assert.equal(t.calls.length,20);
});

test("a hallucinated secret is blocked before reaching the browser",async()=>{
  const t=bootServer({response:"Андрей виноват в аварии."});
  const response=await handleGhostCloudChat(t.request("Расскажи смешную шутку"),t.env,t.user);
  assert.deepEqual(await body(response),{handled:false});
});

test("client preserves progress and switches sessions without downloading",async()=>{
  const listeners=new Map();
  const status={textContent:""};
  let current=CASE_ID,network=0;
  const document={
    getElementById:id=>id==="ghost-ai-status"?status:null,
    addEventListener:(name,fn)=>listeners.set(name,fn)
  };
  const win={iterumSelectedCaseId:()=>current};
  const source=read("public/ghost-cloud-ai.js");
  const scope={document,window:win,AbortController,JSON,console,
    setTimeout,clearTimeout,
    fetch:async(path,options)=>{
      network++;
      assert.equal(path,"/api/player/ghost-chat");
      assert.ok(!options.body.includes("секретная улика"));
      return {ok:true,json:async()=>({handled:true,reply:"Привет! Я с тобой."})};
    }};
  new Script(source,{filename:"ghost-cloud-ai.js"}).runInContext(createContext(scope));
  assert.equal(network,0);
  assert.equal(win.iterumGhostCloudAI.debug().history,0);
  assert.equal(win.iterumGhostCloudAI.isSafeQuestion("Расскажи об аварии",{caseId:current}),false);
  const result=win.iterumGhostCloudAI.answer("Как ты?",{caseId:current});
  return result.then(reply=>{
    assert.equal(reply,"Привет! Я с тобой.");
    assert.equal(network,1);
    assert.equal(win.iterumGhostCloudAI.debug().history,2);
    win.iterumGhostCloudAI.clear();
    assert.equal(win.iterumGhostCloudAI.debug().history,0);
    listeners.get("iterum:assistant-memory-erased")();
    assert.equal(win.iterumGhostCloudAI.debug().history,0);
  });
});

test("existing evidence assistant runs before server inference, with fallback",()=>{
  const html=read("public/index.html");
  const evidence=html.indexOf("const evidenceAnswer=memoryAnswer || brain?.answer(message,snapshot)");
  const model=html.indexOf("await window.iterumGhostCloudAI?.answer(message,snapshot)");
  const fallback=html.indexOf("answerAssistantQuestion(message)",model);
  assert.ok(evidence>=0 && model>evidence && fallback>model);
  assert.ok(html.includes("window.iterumGhostCloudAI?.clear?.()"));
});
