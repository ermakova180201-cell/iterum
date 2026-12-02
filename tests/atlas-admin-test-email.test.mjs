/* Admin-only preview email for ITERUM ATLAS. No real mail or trigger. */
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {ATLAS_ADMIN_PREVIEW_SENDER, ATLAS_INSTALL_LETTER,handleAtlasAdmin,handleAtlasPlayer} from "../src/atlas-program.js";
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=f=>readFileSync(join(root,f),"utf8");
const CASE_ID="a".repeat(32), MAIL_ID="b".repeat(32), ADMIN_EMAIL="owner@example.test";
const admin={id:"admin-user",email:ADMIN_EMAIL},player={id:"ordinary-player",email:"player@example.test"};
function boot(){
  let mail=null,installed=null,read=false,insertions=0;
  const env={DB:{prepare(sql){
    const attrs={
      async run(){if(!sql.startsWith("CREATE TABLE"))throw Error("unexpected SQL: "+sql);return{meta:{changes:0}};},
      bind(...args){
        return{
          async first(){
            if(sql.startsWith("SELECT id FROM cases"))return args[0]===CASE_ID?{id:CASE_ID}:null;
            if(sql.startsWith("SELECT status FROM cases"))return args[0]===CASE_ID?{status:"active"}:null;
            if(sql.startsWith("SELECT id FROM materials WHERE case_id=?"))return mail&&mail.caseId===args[0]&&mail.title===args[1]&&mail.sender===args[2]?{id:mail.id}:null;
            if(sql.startsWith("SELECT m.id FROM materials")){
              if(!mail||!read||mail.caseId!==args[1]||args[2]!==ATLAS_INSTALL_LETTER)return null;
              // Existing public letters are absent; this is only an unpublished admin preview.
              if(!sql.includes("m.is_published=0"))return null;
              if(args[3]!==ATLAS_ADMIN_PREVIEW_SENDER)return null;
              if(args[4] && args[4]!==mail.id)return null;
              return{id:mail.id};
            }
            if(sql.startsWith("SELECT letter_id FROM atlas_installs"))
              return installed && args[0]===admin.id?{letter_id:installed}:null;
            throw Error("unexpected SELECT: "+sql);
          },
          async all(){
            if(sql.includes("FROM atlas_files"))return{results:[]};
            throw Error("unexpected LIST: "+sql);
          },
          async run(){
            if(sql.startsWith("INSERT INTO materials")){
              if(mail)return{meta:{changes:0}};
              insertions++;
              mail={id:args[0],caseId:args[1],title:args[2],summary:args[3],content:args[4],
                senderName:args[5],sender:args[6],sentAt:args[7],isPublished:0};
              return{meta:{changes:1}};
            }
            if(sql.startsWith("INSERT INTO atlas_installs")){
              installed=args[2];return{meta:{changes:1}};
            }
            throw Error("unexpected UPDATE: "+sql);
          }
        };
      }
    };
    return attrs;
  }}};
  const request=(path,body=null)=>{
    const method=body?"POST":"GET";
    return new Request("https://iterum.test"+path,{
      method,headers:body?{"content-type":"application/json","origin":"https://iterum.test"}:{},
      body:body?JSON.stringify(body):undefined
    });
  };
  return{env,request,setRead:x=>read=x,getMail:()=>mail,getInstalls:()=>installed,getInsertions:()=>insertions};
}
const data=async response=>response.json();
test("only administrator can create preview email and repeated delivery is idempotent",async()=>{
  const t=boot();
  const post=()=>t.request("/api/admin/atlas/test-letter",{caseId:CASE_ID});
  let r=await handleAtlasAdmin(post(),t.env,player,ADMIN_EMAIL,()=>MAIL_ID);
  assert.equal(r.status,403);
  assert.equal(t.getMail(),null);
  r=await handleAtlasAdmin(post(),t.env,admin,ADMIN_EMAIL,()=>MAIL_ID);
  assert.equal(r.status,200);
  assert.deepEqual(await data(r),{ok:true,id:MAIL_ID,created:true});
  assert.equal(t.getMail().sender,ATLAS_ADMIN_PREVIEW_SENDER);
  assert.equal(t.getMail().isPublished,0);
  assert.equal(t.getMail().title,ATLAS_INSTALL_LETTER);
  assert.match(t.getMail().content,/ATLAS/);
  r=await handleAtlasAdmin(post(),t.env,admin,ADMIN_EMAIL,()=>("c".repeat(32)));
  assert.deepEqual(await data(r),{ok:true,id:MAIL_ID,created:false});
  assert.equal(t.getInsertions(),1);
});
test("admin preview link unlocks ONLY after reading; ordinary player cannot install",async()=>{
  const t=boot();
  await handleAtlasAdmin(t.request("/api/admin/atlas/test-letter",{caseId:CASE_ID}),t.env,admin,ADMIN_EMAIL,()=>MAIL_ID);
  const status=()=>t.request("/api/player/atlas/status?caseId="+CASE_ID);
  const install=()=>t.request("/api/player/atlas/install",{caseId:CASE_ID,letterId:MAIL_ID});
  let r=await handleAtlasPlayer(status(),t.env,admin,true);
  assert.deepEqual(await data(r),{eligible:false,installed:false});
  r=await handleAtlasPlayer(install(),t.env,admin,true);
  assert.equal(r.status,403);
  t.setRead(true);
  r=await handleAtlasPlayer(status(),t.env,admin,true);
  assert.deepEqual(await data(r),{eligible:true,installed:false});
  r=await handleAtlasPlayer(status(),t.env,player,false);
  assert.deepEqual(await data(r),{eligible:false,installed:false});
  r=await handleAtlasPlayer(install(),t.env,player,false);
  assert.equal(r.status,403);
  r=await handleAtlasPlayer(install(),t.env,admin,true);
  assert.equal(r.status,200);
  assert.deepEqual(await data(r),{ok:true,installed:true});
  r=await handleAtlasPlayer(status(),t.env,admin,true);
  assert.deepEqual(await data(r),{eligible:true,installed:true});
  r=await handleAtlasPlayer(t.request("/api/player/atlas/files?caseId="+CASE_ID),t.env,player,false);
  assert.equal(r.status,403);
});
test("site shows marked admin preview email in mail UI without publishing it",()=>{
  const html=read("public/index.html");
  assert.match(html,/item\.is_admin_test_letter === 1/);
  assert.match(html,/iterum:admin-atlas-test-letter/);
  const client=read("public/atlas-program.js");
  assert.match(client,/\/api\/admin\/atlas\/test-letter/);
  assert.match(client,/adminPreviewSentFor/);
  assert.match(client,/item\.is_admin_test_letter===1/);
  const worker=read("src/index.js");
  assert.match(worker,/ATLAS_ADMIN_PREVIEW_SENDER/);
  assert.match(worker,/is_admin_test_letter/);
  assert.match(worker,/Тестовое письмо нельзя публиковать игрокам/);
  assert.match(worker,/handleAtlasPlayer\(request,env,user,Boolean\(user&&user\.email\.toLowerCase\(\)===ADMIN_EMAIL\)\)/);
  assert.doesNotMatch(client,/https?:\/\/|\.exe|\.gguf/);
});


test("administrator can manually retry test letter delivery without changing story trigger",()=>{
  const html=read("public/index.html");
  assert.match(html,/id="atlas-admin-send-test"/);
  const js=read("public/atlas-program.js");
  assert.match(js,/sendAdminTestLetter\(caseId,\{manual:true\}\)/);
  assert.match(js,/if\(!manual&&adminPreviewSentFor\.has\(caseId\)\)return null/);
  assert.match(js,/iterum:admin-atlas-test-letter/);
  assert.match(js,/Ошибка отправки:/);
  assert.doesNotMatch(js,/window\.location\.href\s*=\s*['"]https?:/);
});
