/* Server-side access control regression tests for ghost memory. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const CASE="a".repeat(32), FILE="b".repeat(32), HIDDEN="c".repeat(32);
const DOSSIER="d".repeat(32), ATTACHMENT="e".repeat(32);
const userA={id:"user-a",email:"a@example.com"},userB={id:"user-b",email:"b@example.com"};

function server(){
  const source=readFileSync(join(root,"src/ghost-journal.js"),"utf8").replace(/^export /gm,"");
  const box={URL,crypto:{randomUUID}};
  runInNewContext(source+";this.handler=handleGhostJournal;",box,{filename:"src/ghost-journal.js"});
  const items=new Map();
  const key=(u,c,k,id)=>[u,c,k,id].join(":");
  const env={DB:{prepare(sql){
    return{
      args:[],
      bind(...args){this.args=args;return this;},
      async first(){
        const a=this.args;
        if(sql.includes("SELECT status FROM cases"))return a[0]===CASE?{status:"active"}:null;
        if(sql.includes("FROM materials m JOIN cases")){
          if(a[1]!==CASE)return null;
          if(a[0]===FILE)return{title:"Открытый материал",material_type:"document",delivery_mode:"automatic",is_published:1,status:"active"};
          if(a[0]===HIDDEN)return{title:"Закрытый протокол",material_type:"document",delivery_mode:"triggered",is_published:1,status:"active"};
          return null;
        }
        if(sql.includes("FROM material_unlocks"))return null;
        if(sql.includes("FROM person_dossiers d JOIN cases"))
          return a[0]===DOSSIER?{full_name:"Романов Илья",is_published:1,status:"active"}:null;
        if(sql.includes("FROM dossier_files f JOIN person_dossiers"))
          return a[0]===ATTACHMENT?{file_name:"Постановление.pdf",is_published:1,dossier_id:DOSSIER,dossier_published:1,status:"active"}:null;
        if(sql.includes("FROM player_dossier_discoveries"))return a[0]===userA.id?{found:true}:null;
        if(sql.includes("SELECT COUNT(*) AS n"))return{n:[...items.keys()].filter(k=>k.startsWith(a[0]+":"+a[1]+":theory:")).length};
        return null;
      },
      async all(){
        if(sql.includes("FROM ghost_case_journal"))return{results:[...items.entries()].filter(([k])=>k.startsWith(this.args[0]+":"+this.args[1]+":")).map(([,row])=>row)};
        return{results:[]};
      },
      async run(){
        const a=this.args;
        if(sql.includes("INSERT INTO ghost_case_journal")){
          let row;
          if(sql.includes("'theory'"))row={kind:"theory",evidence_id:a[2],title:"Версия игрока",note:a[3],opened_at:"2026-11-30"};
          else row={kind:a[2],evidence_id:a[3],title:a[4],note:"",opened_at:"2026-11-30"};
          items.set(key(a[0],a[1],row.kind,row.evidence_id),row);
        }
        if(sql.includes("DELETE FROM ghost_case_journal")){
          for(const k of [...items.keys()]){
            if(k.startsWith(a[0]+":"+a[1]+":") &&
               (!sql.includes("kind='theory'")||k.includes(":theory:")))items.delete(k);
          }
        }
        return{};
      }
    };
  }}};
  const options={json:(body,status=200)=>({body,status}),adminEmail:"admin@example.com",
    ensureDossierDiscoveryTable:async()=>{},ensureDossierFilesTable:async()=>{}};
  async function call(method,user,body={}){
    const req={method,url:"https://iterum.test/api/player/ghost-journal?caseId="+CASE,json:async()=>({caseId:CASE,...body})};
    return box.handler(req,env,user,options);
  }
  return{call,items};
}

test("journal requires authentication and case access",async()=>{
  const {call}=server();
  assert.equal((await call("GET",null)).status,401);
  assert.equal((await call("POST",userA,{kind:"document",id:FILE})).status,200);
});

test("hidden trigger-only material never appears in another player's memory",async()=>{
  const {call}=server();
  assert.equal((await call("POST",userB,{kind:"document",id:HIDDEN})).status,403);
  assert.equal((await call("POST",userA,{kind:"document",id:FILE})).status,200);
  const a=await call("GET",userA),b=await call("GET",userB);
  assert.equal(a.body.entries.length,1);
  assert.equal(b.body.entries.length,0);
  assert.doesNotMatch(JSON.stringify(b),/Открытый материал|Закрытый протокол/);
});

test("unfound dossiers and their attachments are not memory-readable",async()=>{
  const {call}=server();
  assert.equal((await call("POST",userB,{kind:"dossier",id:DOSSIER})).status,403);
  assert.equal((await call("POST",userB,{kind:"attachment",id:ATTACHMENT})).status,403);
  assert.equal((await call("POST",userA,{kind:"dossier",id:DOSSIER})).status,200);
  assert.equal((await call("POST",userA,{kind:"attachment",id:ATTACHMENT})).status,200);
  assert.equal((await call("GET",userA)).body.entries.length,2);
  assert.equal((await call("GET",userB)).body.entries.length,0);
});

test("clear theories does not erase discovered evidence",async()=>{
  const {call}=server();
  await call("POST",userA,{kind:"document",id:FILE});
  const saved=await call("POST",userA,{kind:"theory",note:"Я проверю время происшествия."});
  assert.equal(saved.status,200);
  assert.equal((await call("GET",userA)).body.entries.length,2);
  assert.equal((await call("DELETE",userA,{mode:"theories"})).status,200);
  const remaining=(await call("GET",userA)).body.entries;
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].kind,"document");
});
