/* ITERUM: anonymous installer and ATLAS archive security regressions. */
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {ATLAS_INSTALL_LETTER,handleAtlasPlayer,handleAtlasAdmin} from "../src/atlas-program.js";
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");
const A="a".repeat(32), B="b".repeat(32), MAIL="e".repeat(32);
const user={id:"player-1",email:"player@example.test"};
function mock(){
  const state={read:false,available:true,caseId:A,installed:null,adminFiles:[]};
  const calls=[];
  const env={DB:{prepare(sql){
    return{
      bind(...args){
        return{
          async first(){
            if(sql.startsWith("SELECT status FROM cases"))return args[0]===state.caseId?{status:"active"}:null;
            if(sql.startsWith("SELECT m.id FROM materials"))return state.read&&state.available&&args[1]===state.caseId&&args[2]===ATLAS_INSTALL_LETTER&&(!args[4]||args[4]===MAIL)?{id:MAIL}:null;
            if(sql.startsWith("SELECT letter_id FROM atlas_installs"))return args[0]===user.id&&args[1]===state.caseId&&state.installed?{letter_id:state.installed}:null;
            if(sql.startsWith("SELECT id FROM cases"))return args[0]===state.caseId?{id:state.caseId}:null;
            if(sql.startsWith("SELECT id FROM atlas_files"))return {id:args[0]};
            throw Error("Unexpected query: "+sql);
          },
          async all(){
            if(sql.includes("FROM atlas_files WHERE case_id=?"))return{results:state.adminFiles.filter(x=>x.case_id===args[0]&&(!sql.includes("is_published=1")||x.is_published===1))};
            throw Error("Unexpected list: "+sql);
          },
          async run(){
            calls.push({sql,args});
            if(sql.startsWith("INSERT INTO atlas_installs"))state.installed=args[2];
            if(sql.startsWith("UPDATE atlas_files SET is_published")){
              const item=state.adminFiles.find(x=>x.id===args[1]);if(item)item.is_published=args[0];
            }
            if(sql.startsWith("DELETE FROM atlas_files"))state.adminFiles=state.adminFiles.filter(x=>x.id!==args[0]);
            return{meta:{changes:1}};
          }
        };
      },
      async run(){if(!sql.startsWith("CREATE TABLE"))throw Error("Unexpected table op "+sql);return{meta:{changes:0}};}
    };
  }}};
  const request=(endpoint,method="GET",body=null,origin="https://iterum.test")=>new Request(
    "https://iterum.test"+endpoint+(method==="GET"?"?caseId="+A:""),{
      method,headers:body?{"content-type":"application/json","origin":origin}:{},
      body:body?JSON.stringify(body):undefined
    });
  return {state,env,calls,request};
}
const parse=async r=>r.json();
test("installation requires delivered AND read letter, not merely a known link",async()=>{
  const t=mock();
  let r=await handleAtlasPlayer(t.request("/api/player/atlas/status"),t.env,user);
  assert.deepEqual(await parse(r),{eligible:false,installed:false});
  r=await handleAtlasPlayer(t.request("/api/player/atlas/install","POST",{caseId:A,letterId:MAIL}),t.env,user);
  assert.equal(r.status,403);
  assert.equal(t.state.installed,null);
  t.state.read=true;
  r=await handleAtlasPlayer(t.request("/api/player/atlas/install","POST",{caseId:A,letterId:MAIL}),t.env,user);
  assert.equal(r.status,200);
  assert.equal(t.state.installed,MAIL);
});
test("ATLAS files need installation, and unpublished entries stay hidden",async()=>{
  const t=mock();
  t.state.adminFiles=[
    {id:"1",case_id:A,file_code:"AT-001",title:"Открытая часть",classification:"СЛУЖЕБНЫЙ",summary:"",content:"Публичный для игрока текст",is_published:1},
    {id:"2",case_id:A,file_code:"AT-002",title:"Скрытая часть",classification:"СЕКРЕТНО",summary:"",content:"Не читать",is_published:0},
    {id:"3",case_id:B,file_code:"AT-003",title:"Другое дело",classification:"СЕКРЕТНО",summary:"",content:"Другая запись",is_published:1}
  ];
  let r=await handleAtlasPlayer(t.request("/api/player/atlas/files"),t.env,user);
  assert.equal(r.status,403);
  t.state.read=true;t.state.installed=MAIL;
  r=await handleAtlasPlayer(t.request("/api/player/atlas/files"),t.env,user);
  assert.equal(r.status,200);
  const files=(await parse(r)).files;
  assert.equal(files.length,1);
  assert.equal(files[0].file_code,"AT-001");
  t.state.available=false;
  r=await handleAtlasPlayer(t.request("/api/player/atlas/files"),t.env,user);
  assert.equal(r.status,403);
});
test("case separation, session authentication and origin checks",async()=>{
  const t=mock();t.state.read=true;
  let r=await handleAtlasPlayer(t.request("/api/player/atlas/status"),t.env,null);
  assert.equal(r.status,401);
  r=await handleAtlasPlayer(t.request("/api/player/atlas/install","POST",{caseId:B,letterId:MAIL}),t.env,user);
  assert.equal(r.status,403);
  r=await handleAtlasPlayer(t.request("/api/player/atlas/install","POST",{caseId:A,letterId:MAIL},"https://other.invalid"),t.env,user);
  assert.equal(r.status,403);
  r=await handleAtlasPlayer(t.request("/api/player/atlas/install","POST",{caseId:A,letterId:B}),t.env,user);
  assert.equal(r.status,403);
});
test("archive author endpoints are restricted to administrator",async()=>{
  const t=mock();
  let r=await handleAtlasAdmin(t.request("/api/admin/atlas/files"),t.env,user,"owner@example.test",()=>MAIL);
  assert.equal(r.status,403);
  r=await handleAtlasAdmin(t.request("/api/admin/atlas/files"),t.env,{id:"admin",email:"owner@example.test"},"owner@example.test",()=>MAIL);
  assert.equal(r.status,200);
});
test("UI uses a fictional in-site installer and keeps ATLAS documents off public assets",()=>{
  const html=read("public/index.html");
  assert.match(html,/id="atlas-program-icon"/);
  assert.match(html,/id="atlas-window"/);
  assert.match(html,/id="atlas-admin-form"/);
  assert.match(html,/installFromMail\(contextCase,item.id\)/);
  assert.match(html,/iterum:case-selected/);
  const js=read("public/atlas-program.js");
  assert.doesNotMatch(js,/\.exe|\.gguf|https?:\/\//);
  assert.match(js,/\/api\/player\/atlas\/install/);
  assert.match(js,/\/api\/player\/atlas\/files/);
  assert.match(read("src/index.js"),/handleAtlasPlayer/);
  assert.match(read("src/index.js"),/handleAtlasAdmin/);
});
