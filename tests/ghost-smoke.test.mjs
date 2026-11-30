/* ITERUM ghost smoke tests. Run: npm test */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");
const modules=[
  "public/ghost-persistent-memory.js",
  "public/ghost-evidence-dialogue.js",
  "public/ghost-contradictions.js",
  "public/ghost-personality.js",
  "public/ghost-intelligence.js"
];
const A="a".repeat(32),B="b".repeat(32);
function boot(fetchOverride) {
  let current=A;
  let activeUser="player-a";
  const listeners=new Map();
  class CustomEvent {
    constructor(type,options={}) { this.type=type;this.detail=options.detail; }
  }
  const doc={
    hidden:false,
    addEventListener(type,listener) {
      if(!listeners.has(type))listeners.set(type,[]);
      listeners.get(type).push(listener);
    },
    dispatchEvent(evt) {
      for(const listener of listeners.get(evt.type)||[])listener(evt);
    },
    getElementById:()=>null,
    querySelectorAll:()=>[]
  };
  const win={iterumSelectedCaseId:()=>current};
  const store=new Map();
  const fallbackFetch=async (path,options={})=>{
    const method=options.method||"GET";
    const saved=store.get(activeUser+":"+current)||[];
    if(method==="GET")return {ok:true,json:async()=>({caseId:current,entries:saved.map(x=>({...x}))})};
    const body=JSON.parse(options.body||"{}");
    if(method==="DELETE") {store.set(activeUser+":"+current,[]);return{ok:true,json:async()=>({ok:true})};}
    const id=body.id||"f".repeat(32),note=body.note||"";
    const row={kind:body.kind,evidence_id:id,title:body.kind==="theory"?"Версия игрока":body.kind==="dossier"?"Романов Илья":"Тестовый документ",note,opened_at:"2026-11-30"};
    store.set(activeUser+":"+current,[row,...saved.filter(x=>x.kind+":"+x.evidence_id!==row.kind+":"+id)]);
    return{ok:true,json:async()=>({ok:true,kind:body.kind,id,title:row.title,note})};
  };
  const fetch=(path,options)=>fetchOverride?fetchOverride(path,options,{get activeUser(){return activeUser},get current(){return current},fallbackFetch}):fallbackFetch(path,options);
  const scope={document:doc,window:win,CustomEvent,fetch};
  for(const name of modules)runInNewContext(read(name),scope,{filename:name});
  const context=()=>({caseId:current,app:"materials-window",openedApps:{"materials-window":1},unread:0});
  return {
    win,doc,context,store,
    emit:d=>doc.dispatchEvent(new CustomEvent("iterum:assistant-evidence-opened",{detail:{caseId:current,...d}})),
    switchCase:id=>{current=id},
    switchAccount:id=>{activeUser=id;win.iterumGhostMemory.clearSession();win.iterumGhostEvidenceDialogue.clear();win.iterumGhostBrain.clear();win.iterumGhostPersona.clear();}
  };
}

test("opened letters, dossiers and PDF pages produce source-grounded answers",async()=>{
  const t=boot();
  await t.win.iterumGhostMemory.load(A);
  t.emit({kind:"mail",id:"1".repeat(32),title:"Письмо из театра",text:"Приходи на выступление 28 мая к 18:00."});
  t.emit({kind:"dossier",id:"2".repeat(32),title:"Романов Илья",text:"Дата рождения: 12.10.1988."});
  t.emit({kind:"attachment",id:"3".repeat(32),page:1,title:"Постановление",text:"Романов Илья. Нарушение скорости: 12.02.2025. Штраф 750 руб."});
  const reply=t.win.iterumGhostBrain.answer("расскажи о постановлении",t.context());
  assert.match(reply,/Постановление/);
  assert.match(reply,/12.02.2025|штраф/i);
  assert.doesNotMatch(reply,/ATLAS|секретн/i);
  assert.equal(t.win.iterumGhostBrain.debugCounts().dossiers,1);
});

test("contradictions are tied to two visible documents and do not imply guilt",async()=>{
  const t=boot();
  await t.win.iterumGhostMemory.load(A);
  t.emit({kind:"document",id:"1".repeat(32),title:"Первый протокол",text:"Дата ДТП: 28.05.2025. Время ДТП: 19:20. Романов Илья."});
  t.emit({kind:"document",id:"2".repeat(32),title:"Второй протокол",text:"Дата ДТП: 28.05.2025. Время ДТП: 19:35. Романов Илья."});
  const answer=t.win.iterumGhostBrain.answer("найди противоречия",t.context());
  assert.match(answer,/19:20/);assert.match(answer,/19:35/);
  assert.match(answer,/не доказательство|не доказывает/);
  const refusal=t.win.iterumGhostBrain.answer("кто виноват?",t.context());
  assert.match(refusal,/разгадк/);
  t.win.iterumGhostEvidenceDialogue.clear();
  t.emit({kind:"document",id:"3".repeat(32),title:"Штраф",text:"Дата нарушения: 12.02.2025. Скорость 96 км/ч."});
  t.emit({kind:"document",id:"4".repeat(32),title:"Автосервис",text:"Дата обращения: 18.04.2025. Диагностика тормозов."});
  const noFalse=t.win.iterumGhostBrain.answer("найди противоречия",t.context());
  assert.doesNotMatch(noFalse,/Есть \d+ расхождени/);
});

test("journal restores a player's evidence and explicit theories",async()=>{
  const t=boot();
  await t.win.iterumGhostMemory.load(A);
  t.emit({kind:"document",id:"1".repeat(32),title:"Рапорт",text:"Проверено время ДТП."});
  await new Promise(resolve=>setImmediate(resolve));
  const saved=await t.win.iterumGhostMemory.answer("Запомни мою версию: время указано неверно.",t.context());
  assert.match(saved,/Записал/);
  t.switchAccount("player-b");
  await t.win.iterumGhostMemory.load(A);
  assert.equal(t.win.iterumGhostMemory.snapshot(A).entries.length,0);
  t.switchAccount("player-a");
  await t.win.iterumGhostMemory.load(A);
  assert.equal(t.win.iterumGhostMemory.snapshot(A).entries.length,2);
  assert.match(await t.win.iterumGhostMemory.answer("мои версии",t.context()),/время указано неверно/);
});

test("logout to another account with the same case clears in-memory evidence",async()=>{
  const t=boot();
  await t.win.iterumGhostMemory.load(A);
  t.emit({kind:"document",id:"1".repeat(32),title:"Личный материал",text:"Романов Илья найден."});
  assert.equal(t.win.iterumGhostBrain.debugCounts().documents,1);
  t.switchAccount("player-b");
  await t.win.iterumGhostMemory.load(A);
  assert.equal(t.win.iterumGhostBrain.debugCounts().documents,0);
  assert.equal(t.win.iterumGhostEvidenceDialogue.debug().amount,0);
  assert.equal(t.win.iterumGhostMemory.snapshot(A).entries.length,0);
});

test("a delayed save from the previous session cannot fill the new journal",async()=>{
  let release;
  const waiter=new Promise(resolve=>{release=resolve});
  const t=boot(async(path,options,extra)=>{
    if(options?.method==="POST"){await waiter;return{ok:true,json:async()=>({ok:true,kind:"document",id:"1".repeat(32),title:"Прежняя улика"})}}
    return extra.fallbackFetch(path,options);
  });
  await t.win.iterumGhostMemory.load(A);
  t.emit({kind:"document",id:"1".repeat(32),title:"Старый документ",text:"Улика старого игрока."});
  t.switchAccount("player-b");
  await t.win.iterumGhostMemory.load(A);
  release();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(t.win.iterumGhostMemory.snapshot(A).entries.length,0);
});

test("full memory erasure requires confirmation and leaves case materials alone",async()=>{
  const t=boot();await t.win.iterumGhostMemory.load(A);
  const memo=await t.win.iterumGhostMemory.answer("Запомни мою версию: проверю показания водителя.",t.context());
  assert.match(memo,/Записал/);
  const first=await t.win.iterumGhostMemory.answer("очисти память привидения",t.context());
  assert.match(first,/Подтверждаю очистку памяти/);
  assert.equal(t.win.iterumGhostMemory.snapshot(A).theories.length,1);
  const confirmed=await t.win.iterumGhostMemory.answer("подтверждаю очистку памяти",t.context());
  assert.match(confirmed,/очищена/);
  assert.equal(t.win.iterumGhostMemory.snapshot(A).theories.length,0);
});
