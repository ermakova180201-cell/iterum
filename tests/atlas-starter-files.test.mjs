/* ATLAS sample records: storyline, privacy and case-scoped import checks. */
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {ATLAS_STARTER_FILES,validateAtlasStarterFiles} from "../src/atlas-starter-files.js";
import {handleAtlasAdmin,handleAtlasPlayer} from "../src/atlas-program.js";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");
const A="a".repeat(32),B="b".repeat(32),MAIL="e".repeat(32);
const owner={id:"admin-user",email:"owner@example.test"},player={id:"player-user",email:"other@example.test"};
const adminEmail="owner@example.test";
const request=(path,method="GET",body=null)=>new Request("https://iterum.test"+path,{
  method,headers:body?{"content-type":"application/json","origin":"https://iterum.test"}:{},
  body:body?JSON.stringify(body):undefined
});
function mock(){
  const records=[],cases=new Set([A,B]);
  let counter=0;
  const env={DB:{prepare(sql){
    return{
      bind(...args){
        return{
          async first(){
            if(sql.startsWith("SELECT id FROM cases"))
              return cases.has(args[0])?{id:args[0]}:null;
            if(sql.startsWith("SELECT status FROM cases"))
              return cases.has(args[0])?{status:"active"}:null;
            if(sql.startsWith("SELECT id FROM atlas_files"))
              return records.some(r=>r.id===args[0])?{id:args[0]}:null;
            if(sql.startsWith("SELECT letter_id FROM atlas_installs"))
              return{letter_id:MAIL};
            if(sql.startsWith("SELECT m.id FROM materials"))return{id:MAIL};
            throw Error("Unexpected query: "+sql);
          },
          async all(){
            if(sql.includes("FROM atlas_files WHERE case_id=?")){
              const publishedOnly=sql.includes("AND is_published=1");
              return{results:records.filter(r=>r.case_id===args[0]&&(!publishedOnly||r.is_published===1))};
            }
            throw Error("Unexpected list: "+sql);
          },
          async run(){
            if(sql.startsWith("INSERT INTO atlas_files")){
              const [id,caseId,fileCode,title,classification,summary,content,sortOrder]=args;
              assert.ok(cases.has(caseId));
              assert.equal(args[8],caseId);
              assert.equal(args[9],fileCode);
              if(records.some(r=>r.case_id===caseId&&r.file_code===fileCode))
                return{meta:{changes:0}};
              records.push({id,case_id:caseId,file_code:fileCode,title,classification,summary,
                content,sort_order:sortOrder,is_published:0});
              return{meta:{changes:1}};
            }
            if(sql.startsWith("UPDATE atlas_files SET is_published")){
              const file=records.find(r=>r.id===args[1]);if(file)file.is_published=args[0];
              return{meta:{changes:file?1:0}};
            }
            throw Error("Unexpected update: "+sql);
          }
        };
      },
      async run(){
        if(sql.startsWith("CREATE TABLE"))return{meta:{changes:0}};
        throw Error("Unexpected schema SQL: "+sql);
      }
    };
  }}};
  const token=()=>String(++counter).padStart(32,"0");
  const importTo=caseId=>handleAtlasAdmin(request("/api/admin/atlas/starter-files","POST",{caseId}),env,owner,adminEmail,token);
  return{records,env,importTo,token};
}
test("four distinct leaked records have connected references and consistent historical dates",()=>{
  assert.equal(ATLAS_STARTER_FILES.length,4);
  assert.equal(validateAtlasStarterFiles(),true);
  assert.deepEqual(ATLAS_STARTER_FILES.map(f=>f.fileCode),["SYS-028","PR-017","REG-041","ARC-029"]);
  assert.deepEqual(ATLAS_STARTER_FILES.map(f=>f.sortOrder),[10,20,30,40]);
  for(const entry of ATLAS_STARTER_FILES){
    assert.ok(entry.content.length>600);
    assert.ok(entry.summary.length>30);
    assert.match(entry.content,/ATLAS/);
    assert.doesNotMatch(entry.content,/Андрей (предал|подстроил)|Центр организовал ДТП|убийство семьи/i);
    assert.ok(entry.content.length<=25000);
  }
  assert.match(ATLAS_STARTER_FILES[0].content,/28\.05\.2025/);
  assert.match(ATLAS_STARTER_FILES[0].content,/PR-017/);
  assert.match(ATLAS_STARTER_FILES[1].content,/26\.05\.2025/);
  assert.match(ATLAS_STARTER_FILES[1].content,/27\.05\.2025/);
  assert.match(ATLAS_STARTER_FILES[2].content,/28\.05\.2025/);
  assert.match(ATLAS_STARTER_FILES[2].content,/K-041/);
  for(const code of ["SYS-028","PR-017","REG-041"])
    assert.ok(ATLAS_STARTER_FILES[3].content.includes(code));
  assert.match(ATLAS_STARTER_FILES[3].content,/29\.05\.2025/);
});
test("admin import is idempotent and only affects the chosen case",async()=>{
  const t=mock();
  let r=await t.importTo(A);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{ok:true,added:4,existing:0,codes:["SYS-028","PR-017","REG-041","ARC-029"]});
  assert.equal(t.records.length,4);
  assert.ok(t.records.every(x=>x.case_id===A&&x.is_published===0));
  r=await t.importTo(A);
  assert.deepEqual((await r.json()).added,0);
  assert.equal(t.records.length,4);
  r=await t.importTo(B);
  assert.equal((await r.json()).added,4);
  assert.equal(t.records.length,8);
  assert.equal(t.records.filter(x=>x.case_id===A).length,4);
  assert.equal(t.records.filter(x=>x.case_id===B).length,4);
});
test("ordinary users cannot import, drafts stay invisible until author publishes",async()=>{
  const t=mock();
  let r=await handleAtlasAdmin(request("/api/admin/atlas/starter-files","POST",{caseId:A}),
    t.env,player,adminEmail,t.token);
  assert.equal(r.status,403);
  assert.equal(t.records.length,0);
  await t.importTo(A);
  const target="/api/player/atlas/files?caseId="+A;
  r=await handleAtlasPlayer(request(target),t.env,player,false);
  assert.equal(r.status,200);
  assert.equal((await r.json()).files.length,0);
  r=await handleAtlasPlayer(request(target),t.env,owner,true);
  assert.equal((await r.json()).files.length,4);
  const first=t.records[0];
  const publish=await handleAtlasAdmin(request("/api/admin/atlas/files/"+first.id,
    "PATCH",{isPublished:true}),t.env,owner,adminEmail,t.token);
  assert.equal(publish.status,200);
  r=await handleAtlasPlayer(request(target),t.env,player,false);
  const data=await r.json();
  assert.equal(data.files.length,1);
  assert.equal(data.files[0].file_code,first.file_code);
  assert.equal(data.files[0].is_published,1);
});
test("starter documents live server-side; UI has one-click import and an admin-only draft label",()=>{
  const html=read("public/index.html");
  const frontend=read("public/atlas-program.js");
  assert.match(html,/id="atlas-admin-starters"/);
  assert.match(frontend,/\/api\/admin\/atlas\/starter-files/);
  assert.match(frontend,/ЧЕРНОВИК — ПРЕДПРОСМОТР АДМИНИСТРАТОРА/);
  assert.match(frontend,/if\(!isDraft && window\.iterumSelectedCaseId/);
  assert.doesNotMatch(html,/Ошибка индексации закрытого массива|Протокол PR-17: несогласованная сессия/);
  assert.doesNotMatch(frontend,/Участник просит прекратить дальнейшие процедуры|K-041/);
  const server=read("src/atlas-program.js");
  assert.match(server,/validateAtlasStarterFiles\(\)/);
  assert.match(server,/WHERE NOT EXISTS \(SELECT 1 FROM atlas_files WHERE case_id=\? AND file_code=\?\)/);
  assert.match(server,/isAdmin\?"":"AND is_published=1 "/);
});


test("empty archive shows all four ATLAS examples to administrator without silently importing or publishing",async()=>{
  const t=mock();
  const url="/api/player/atlas/files?caseId="+A;
  const adminResp=await handleAtlasPlayer(request(url),t.env,owner,true);
  assert.equal(adminResp.status,200);
  const adminData=await adminResp.json();
  assert.equal(adminData.files.length,4);
  assert.deepEqual(adminData.files.map(x=>x.file_code),["SYS-028","PR-017","REG-041","ARC-029"]);
  assert.equal(adminData.canImport,true);
  assert.equal(adminData.sampleCount,4);
  assert.ok(adminData.files.every(x=>x.is_sample===true && x.is_published===0));
  assert.equal(t.records.length,0,"GET must not write database records");
  const playerResp=await handleAtlasPlayer(request(url),t.env,player,false);
  const playerData=await playerResp.json();
  assert.deepEqual(playerData,{files:[]});
});

test("saved records replace administrator examples; missing examples do not leak to players",async()=>{
  const t=mock();
  await t.importTo(A);
  const url="/api/player/atlas/files?caseId="+A;
  const initial=await (await handleAtlasPlayer(request(url),t.env,owner,true)).json();
  assert.equal(initial.files.length,4);
  assert.equal(initial.canImport,false);
  assert.equal(initial.sampleCount,0);
  assert.ok(initial.files.every(x=>!x.is_sample));
  t.records.splice(1,1);
  const partial=await (await handleAtlasPlayer(request(url),t.env,owner,true)).json();
  assert.equal(partial.files.length,4);
  assert.equal(partial.sampleCount,1);
  assert.equal(partial.files.filter(x=>x.is_sample).length,1);
  const playerData=await (await handleAtlasPlayer(request(url),t.env,player,false)).json();
  assert.deepEqual(playerData,{files:[]},"a draft or a sample must never be shown to players");
});

test("inside the viewer sample previews and an import button are directly accessible to the administrator",()=>{
  const frontend=read("public/atlas-program.js");
  assert.match(frontend,/result\.canImport && result\.sampleCount>0/);
  assert.match(frontend,/ДОБАВИТЬ 4 ФАЙЛА В ЭТО ДЕЛО/);
  assert.match(frontend,/\/api\/admin\/atlas\/starter-files/);
  assert.match(frontend,/ОБРАЗЕЦ — ЕЩЁ НЕ ДОБАВЛЕН В ДЕЛО/);
  assert.match(frontend,/await open\(\)/);
  assert.match(read("public/index.html"),/\/atlas-program\.js\?v=4/);
  assert.match(read("public/atlas-program.css"),/atlas-import-banner/);
});
