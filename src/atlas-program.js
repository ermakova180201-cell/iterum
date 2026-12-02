/* ITERUM: fictional ATLAS archive viewer. No executable files are downloaded.
 * Private archive content lives in D1, never in public site assets.
 * A published, delivered, READ anonymous email is the sole installation key.
 */
import {ATLAS_STARTER_FILES,validateAtlasStarterFiles} from "./atlas-starter-files.js";
export const ATLAS_INSTALL_LETTER="Доступ к архиву ATLAS";
export const ATLAS_ADMIN_PREVIEW_SENDER="atlas-preview@iterum.invalid";
const ATLAS_ADMIN_PREVIEW_CONTENT=[
  "Есть сведения, которые не попали в официальный архив.",
  "Я сохранил копию некоторых внутренних файлов ATLAS. Часть записей повреждена, поэтому не спешите связывать их между собой.",
  "Для просмотра понадобится отдельная программа. Установите её по ссылке ниже — она появится на рабочем столе ITERUM.",
  "Сначала изучите документы. К моему имени мы вернёмся позже.",
  "Анонимный заказчик"
].join("\n\n");
const idPattern=/^[a-f0-9]{32}$/;
const reply=(data,status=200)=>new Response(JSON.stringify(data),{
  status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store"}
});
export async function ensureAtlasTables(env){
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS atlas_installs ("+
    "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,"+
    "case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,"+
    "letter_id TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,"+
    "installed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),"+
    "PRIMARY KEY(user_id,case_id))").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS atlas_files ("+
    "id TEXT PRIMARY KEY,case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,"+
    "file_code TEXT NOT NULL,title TEXT NOT NULL,classification TEXT NOT NULL DEFAULT 'СЛУЖЕБНЫЙ',"+
    "summary TEXT NOT NULL DEFAULT '',content TEXT NOT NULL DEFAULT '',"+
    "sort_order INTEGER NOT NULL DEFAULT 0,"+
    "is_published INTEGER NOT NULL DEFAULT 0 CHECK(is_published IN (0,1)),"+
    "created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))").run();
}
async function liveLetter(env,userId,caseId,letterId="",isAdmin=false){
  const row=await env.DB.prepare(
    "SELECT m.id FROM materials m JOIN cases c ON c.id=m.case_id "+
    "JOIN player_material_reads r ON r.material_id=m.id AND r.user_id=? "+
    "WHERE m.case_id=? AND c.status='active' AND m.is_published=1 "+
    "AND m.material_type='email' AND m.title=? "+
    "AND (m.delivery_mode='automatic' OR EXISTS("+
    "SELECT 1 FROM material_unlocks u WHERE u.user_id=? AND u.material_id=m.id "+
    "AND u.unlocked_at<=strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) "+
    "AND (?='' OR m.id=?) ORDER BY m.created_at DESC LIMIT 1"
  ).bind(userId,caseId,ATLAS_INSTALL_LETTER,userId,letterId,letterId).first();
  if(row)return row;
  if(!isAdmin)return null;
  // A separate unpublished, server-marked test letter is visible ONLY to
  // the administrator. It must never unlock the program for ordinary players.
  return env.DB.prepare(
    "SELECT m.id FROM materials m JOIN cases c ON c.id=m.case_id "+
    "JOIN player_material_reads r ON r.material_id=m.id AND r.user_id=? "+
    "WHERE m.case_id=? AND c.status IN ('active','draft') AND m.is_published=0 "+
    "AND m.material_type='email' AND m.title=? AND m.sender_address=? "+
    "AND m.delivery_mode='automatic' AND (?='' OR m.id=?) LIMIT 1"
  ).bind(userId,caseId,ATLAS_INSTALL_LETTER,ATLAS_ADMIN_PREVIEW_SENDER,letterId,letterId).first();
}
async function installed(env,userId,caseId){
  return env.DB.prepare("SELECT letter_id FROM atlas_installs WHERE user_id=? AND case_id=?")
    .bind(userId,caseId).first();
}
export async function handleAtlasPlayer(request,env,user,isAdmin=false){
  if(!user)return reply({error:"Требуется вход в аккаунт."},401);
  const url=new URL(request.url);
  if(!["GET","POST"].includes(request.method))return reply({error:"Метод недоступен."},405);
  if(request.method==="POST"){
    const origin=request.headers.get("origin");
    if(origin && origin!==url.origin)return reply({error:"Недопустимый источник."},403);
    if(!request.headers.get("content-type")?.includes("application/json"))
      return reply({error:"Ожидается JSON."},415);
  }
  let body={};
  if(request.method==="POST"){
    try{body=await request.json();}catch{return reply({error:"Некорректный запрос."},400);}
  }
  const caseId=request.method==="GET"?url.searchParams.get("caseId"):body.caseId;
  if(!idPattern.test(String(caseId||"")))return reply({error:"Неверное дело."},400);
  const state=await env.DB.prepare("SELECT status FROM cases WHERE id=?").bind(caseId).first();
  if(!state||(state.status!=="active"&&!(isAdmin&&state.status==="draft")))return reply({error:"Дело недоступно."},403);
  await ensureAtlasTables(env);
  const install=await installed(env,user.id,caseId);
  const eligibleLetter=await liveLetter(env,user.id,caseId,"",isAdmin);
  // Respect the exact letter used for this installation even if another
  // letter with the same title is published later.
  const installationLetter=install
    ? await liveLetter(env,user.id,caseId,install.letter_id,isAdmin) : null;
  const canOpen=Boolean(install&&installationLetter&&install.letter_id===installationLetter.id);
  if(request.method==="GET"&&url.pathname==="/api/player/atlas/status")
    return reply({eligible:!!eligibleLetter,installed:canOpen});
  if(request.method==="POST"&&url.pathname==="/api/player/atlas/install"){
    const letterId=String(body.letterId||"");
    if(!idPattern.test(letterId)||!await liveLetter(env,user.id,caseId,letterId,isAdmin))
      return reply({error:"Сначала открой письмо с доступом от анонимного заказчика."},403);
    await env.DB.prepare("INSERT INTO atlas_installs(user_id,case_id,letter_id) VALUES(?,?,?) "+
      "ON CONFLICT(user_id,case_id) DO UPDATE SET letter_id=excluded.letter_id")
      .bind(user.id,caseId,letterId).run();
    return reply({ok:true,installed:true});
  }
  if(request.method==="GET"&&url.pathname==="/api/player/atlas/files"){
    if(!canOpen)return reply({error:"Программа ещё не установлена или доступ отозван."},403);
    // Administrators may preview unpublished archive records after installing
    // the in-game program. Ordinary players never receive a draft.
    const rows=await env.DB.prepare(
      "SELECT file_code,title,classification,summary,content,is_published FROM atlas_files "+
      "WHERE case_id=? "+(isAdmin?"":"AND is_published=1 ")+
      "ORDER BY sort_order,created_at,id"
    ).bind(caseId).all();
    const files=rows.results||[];
    if(!isAdmin)return reply({files});
    // The author always sees the four prepared ATLAS examples, even before
    // pressing Import. Samples are returned to this authenticated admin only;
    // they are NOT saved, published, or accessible to ordinary players.
    const existing=new Set(files.map(item=>item.file_code));
    const samples=ATLAS_STARTER_FILES.filter(item=>!existing.has(item.fileCode))
      .map(item=>({
        file_code:item.fileCode,title:item.title,classification:item.classification,
        summary:item.summary,content:item.content,is_published:0,is_sample:true
      }));
    return reply({files:[...files,...samples],canImport:samples.length>0,
      sampleCount:samples.length});
  }
  return reply({error:"Не найдено."},404);
}
export async function handleAtlasAdmin(request,env,user,adminEmail,randomToken){
  if(!user)return reply({error:"Требуется вход в аккаунт."},401);
  if(user.email.toLowerCase()!==adminEmail)return reply({error:"Доступ запрещён."},403);
  const url=new URL(request.url);
  if(request.method!=="GET"){
    const origin=request.headers.get("origin");
    if(origin && origin!==url.origin)return reply({error:"Недопустимый источник."},403);
    if(!request.headers.get("content-type")?.includes("application/json"))
      return reply({error:"Ожидается JSON."},415);
  }
  await ensureAtlasTables(env);
  if(request.method==="POST"&&url.pathname==="/api/admin/atlas/test-letter"){
    let data;
    try{data=await request.json();}catch{return reply({error:"Некорректный запрос."},400);}
    const caseId=String(data?.caseId||"");
    if(!idPattern.test(caseId))return reply({error:"Неверное дело."},400);
    const existsCase=await env.DB.prepare("SELECT id FROM cases WHERE id=? AND status IN ('active','draft')")
      .bind(caseId).first();
    if(!existsCase)return reply({error:"Дело недоступно."},404);
    const found=await env.DB.prepare(
      "SELECT id FROM materials WHERE case_id=? AND material_type='email' "+
      "AND title=? AND sender_address=? AND is_published=0 LIMIT 1"
    ).bind(caseId,ATLAS_INSTALL_LETTER,ATLAS_ADMIN_PREVIEW_SENDER).first();
    if(found)return reply({ok:true,id:found.id,created:false});
    const id=randomToken(16);
    const sentAt=new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO materials (id,case_id,material_type,title,summary,content,release_order,"+
      "is_published,delivery_mode,trigger_material_id,delivery_delay_seconds,is_searchable,"+
      "sender_name,sender_address,sent_at) "+
      "SELECT ?,?,'email',?,?,?,80,0,'automatic',NULL,NULL,0,?,?,? "+
      "WHERE NOT EXISTS(SELECT 1 FROM materials WHERE case_id=? AND material_type='email' "+
      "AND title=? AND sender_address=? AND is_published=0)"
    ).bind(id,caseId,ATLAS_INSTALL_LETTER,
      "Тест для администратора. Не публикуется для игроков.",
      ATLAS_ADMIN_PREVIEW_CONTENT,"Анонимный заказчик",ATLAS_ADMIN_PREVIEW_SENDER,sentAt,
      caseId,ATLAS_INSTALL_LETTER,ATLAS_ADMIN_PREVIEW_SENDER).run();
    const actual=await env.DB.prepare(
      "SELECT id FROM materials WHERE case_id=? AND material_type='email' "+
      "AND title=? AND sender_address=? AND is_published=0 LIMIT 1"
    ).bind(caseId,ATLAS_INSTALL_LETTER,ATLAS_ADMIN_PREVIEW_SENDER).first();
    return reply({ok:true,id:actual?.id||id,created:true});
  }
  if(request.method==="POST"&&url.pathname==="/api/admin/atlas/starter-files"){
    let data;
    try{data=await request.json();}catch{return reply({error:"Некорректный запрос."},400);}
    const caseId=String(data?.caseId||"");
    if(!idPattern.test(caseId))return reply({error:"Неверное дело."},400);
    const existsCase=await env.DB.prepare("SELECT id FROM cases WHERE id=? AND status IN ('active','draft')")
      .bind(caseId).first();
    if(!existsCase)return reply({error:"Выбранное дело не найдено."},404);
    validateAtlasStarterFiles();
    let added=0;
    for(const file of ATLAS_STARTER_FILES){
      const id=randomToken(16);
      const result=await env.DB.prepare(
        "INSERT INTO atlas_files(id,case_id,file_code,title,classification,summary,content,sort_order,is_published) "+
        "SELECT ?,?,?,?,?,?,?,?,0 "+
        "WHERE NOT EXISTS (SELECT 1 FROM atlas_files WHERE case_id=? AND file_code=?)"
      ).bind(id,caseId,file.fileCode,file.title,file.classification,file.summary,
        file.content,file.sortOrder,caseId,file.fileCode).run();
      added+=Number(result.meta?.changes||0);
    }
    return reply({ok:true,added,existing:ATLAS_STARTER_FILES.length-added,
      codes:ATLAS_STARTER_FILES.map(file=>file.fileCode)});
  }
  if(request.method==="GET"&&url.pathname==="/api/admin/atlas/files"){
    const caseId=url.searchParams.get("caseId");
    if(!idPattern.test(String(caseId||"")))return reply({error:"Неверное дело."},400);
    const rows=await env.DB.prepare(
      "SELECT id,file_code,title,classification,summary,content,sort_order,is_published "+
      "FROM atlas_files WHERE case_id=? ORDER BY sort_order,created_at,id"
    ).bind(caseId).all();
    return reply({files:rows.results||[]});
  }
  if(request.method==="POST"&&url.pathname==="/api/admin/atlas/files"){
    let data;
    try{data=await request.json();}catch{return reply({error:"Некорректный запрос."},400);}
    const caseId=String(data.caseId||"");
    const fileCode=String(data.fileCode||"").trim();
    const title=String(data.title||"").trim();
    const classification=String(data.classification||"СЛУЖЕБНЫЙ").trim();
    const summary=String(data.summary||"").trim();
    const content=String(data.content||"").trim();
    const sortOrder=Number(data.sortOrder??0);
    if(!idPattern.test(caseId)||!fileCode||fileCode.length>40||
       !title||title.length>160||classification.length>60||
       summary.length>600||content.length>25000||
       !Number.isInteger(sortOrder)||sortOrder<0||sortOrder>10000)
      return reply({error:"Проверь поля файла ATLAS."},400);
    const exists=await env.DB.prepare("SELECT id FROM cases WHERE id=?").bind(caseId).first();
    if(!exists)return reply({error:"Дело не найдено."},404);
    const id=randomToken(16);
    await env.DB.prepare(
      "INSERT INTO atlas_files(id,case_id,file_code,title,classification,summary,content,sort_order,is_published) "+
      "VALUES(?,?,?,?,?,?,?,?,0)"
    ).bind(id,caseId,fileCode,title,classification,summary,content,sortOrder).run();
    return reply({ok:true,id,published:false});
  }
  const item=url.pathname.match(/^\/api\/admin\/atlas\/files\/([a-f0-9]{32})$/);
  if(item&&["PATCH","DELETE"].includes(request.method)){
    const row=await env.DB.prepare("SELECT id FROM atlas_files WHERE id=?").bind(item[1]).first();
    if(!row)return reply({error:"Файл не найден."},404);
    if(request.method==="DELETE"){
      await env.DB.prepare("DELETE FROM atlas_files WHERE id=?").bind(item[1]).run();
      return reply({ok:true});
    }
    let body;
    try{body=await request.json();}catch{return reply({error:"Некорректный запрос."},400);}
    if(typeof body.isPublished!=="boolean")return reply({error:"Укажи статус публикации."},400);
    await env.DB.prepare("UPDATE atlas_files SET is_published=? WHERE id=?")
      .bind(body.isPublished?1:0,item[1]).run();
    return reply({ok:true});
  }
  return reply({error:"Не найдено."},404);
}
