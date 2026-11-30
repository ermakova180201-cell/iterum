/* Player-scoped investigation memory for ITERUM ghost.
 * Only IDs of records the authenticated player can access are persisted.
 * Document bodies and unseen case files are never written to the journal.
 */
let tableReady=false;
async function ensureTable(env){
  if(tableReady)return;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS ghost_case_journal ("+
    "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,"+
    "case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,"+
    "kind TEXT NOT NULL,evidence_id TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',"+
    "note TEXT NOT NULL DEFAULT '',"+
    "opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),"+
    "PRIMARY KEY(user_id,case_id,kind,evidence_id))"
  ).run();
  tableReady=true;
}
async function allowed(env,user,caseId,kind,refId,options){
  const admin=user.email.toLowerCase()===options.adminEmail;
  if(kind==="news") return refId==="news:0"?{title:"Выставка детских рисунков «Мир глазами детей»"}:null;
  if(kind==="mail"||kind==="document"){
    if(!/^[a-f0-9]{32}$/.test(refId))return null;
    const r=await env.DB.prepare(
      "SELECT m.title,m.material_type,m.delivery_mode,m.is_published,c.status "+
      "FROM materials m JOIN cases c ON c.id=m.case_id "+
      "WHERE m.id=? AND m.case_id=?"
    ).bind(refId,caseId).first();
    if(!r||(kind==="mail")!==(r.material_type==="email"))return null;
    if(!admin){
      if(r.is_published!==1||r.status!=="active")return null;
      // Match /api/player/archive: only automatic materials or a
      // confirmed per-player unlock may appear in the ghost journal.
      if(r.delivery_mode!=="automatic"){
        const unlocked=await env.DB.prepare(
          "SELECT 1 FROM material_unlocks WHERE user_id=? AND material_id=? "+
          "AND unlocked_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')"
        ).bind(user.id,refId).first();
        if(!unlocked)return null;
      }
    }
    return {title:String(r.title||"Материал").slice(0,160)};
  }
  if(kind==="dossier"){
    const id=refId.startsWith("dossier:")?refId.slice(8):refId;
    if(!/^[a-f0-9]{32}$/.test(id))return null;
    const r=await env.DB.prepare(
      "SELECT d.full_name,d.is_published,c.status "+
      "FROM person_dossiers d JOIN cases c ON c.id=d.case_id "+
      "WHERE d.id=? AND d.case_id=?"
    ).bind(id,caseId).first();
    if(!r)return null;
    if(!admin){
      if(r.is_published!==1||r.status!=="active")return null;
      await options.ensureDossierDiscoveryTable(env);
      const found=await env.DB.prepare(
        "SELECT 1 FROM player_dossier_discoveries "+
        "WHERE user_id=? AND dossier_id=? AND case_id=?"
      ).bind(user.id,id,caseId).first();
      if(!found)return null;
    }
    return {title:String(r.full_name||"Досье").slice(0,160)};
  }
  if(kind==="attachment"){
    if(!/^[a-f0-9]{32}$/.test(refId))return null;
    await options.ensureDossierFilesTable(env);
    const r=await env.DB.prepare(
      "SELECT f.file_name,f.is_published,d.id AS dossier_id,"+
      "d.is_published AS dossier_published,c.status "+
      "FROM dossier_files f JOIN person_dossiers d ON d.id=f.dossier_id "+
      "JOIN cases c ON c.id=d.case_id WHERE f.id=? AND d.case_id=?"
    ).bind(refId,caseId).first();
    if(!r)return null;
    if(!admin){
      if(r.is_published!==1||r.dossier_published!==1||r.status!=="active")return null;
      await options.ensureDossierDiscoveryTable(env);
      const found=await env.DB.prepare(
        "SELECT 1 FROM player_dossier_discoveries "+
        "WHERE user_id=? AND dossier_id=? AND case_id=?"
      ).bind(user.id,r.dossier_id,caseId).first();
      if(!found)return null;
    }
    return {title:String(r.file_name||"Вложение").slice(0,160)};
  }
  return null;
}
export async function handleGhostJournal(request,env,user,options){
  const url=new URL(request.url);
  const json=options.json;
  if(!user)return json({error:"Требуется вход в аккаунт."},401);
  let body={};
  if(request.method!=="GET"){
    try{body=await request.json();}catch{return json({error:"Неверные данные."},400);}
  }
  const caseId=request.method==="GET"?url.searchParams.get("caseId"):body.caseId;
  if(!/^[a-f0-9]{32}$/.test(String(caseId||"")))return json({error:"Неверное дело."},400);
  const selected=await env.DB.prepare("SELECT status FROM cases WHERE id=?").bind(caseId).first();
  if(!selected||(selected.status!=="active"&&user.email.toLowerCase()!==options.adminEmail))
    return json({error:"Дело недоступно."},403);
  await ensureTable(env);
  if(request.method==="GET"){
    const results=await env.DB.prepare(
      "SELECT kind,evidence_id,title,note,opened_at FROM ghost_case_journal "+
      "WHERE user_id=? AND case_id=? ORDER BY opened_at DESC LIMIT 100"
    ).bind(user.id,caseId).all();
    const entries=[];
    for(const entry of results.results||[]){
      if(entry.kind==="theory"){entries.push(entry);continue;}
      const source=await allowed(env,user,caseId,entry.kind,entry.evidence_id,options);
      if(source)entries.push({...entry,title:source.title});
    }
    return json({caseId,entries});
  }
  if(request.method==="DELETE"){
    const kind=body.mode==="theories"?"theory":body.mode==="all"?null:"invalid";
    if(kind==="invalid")return json({error:"Неизвестный режим удаления."},400);
    if(kind)await env.DB.prepare(
      "DELETE FROM ghost_case_journal WHERE user_id=? AND case_id=? AND kind='theory'"
    ).bind(user.id,caseId).run();
    else await env.DB.prepare(
      "DELETE FROM ghost_case_journal WHERE user_id=? AND case_id=?"
    ).bind(user.id,caseId).run();
    return json({ok:true});
  }
  if(request.method!=="POST")return json({error:"Метод не поддерживается."},405);
  const kind=String(body.kind||"");
  if(kind==="theory"){
    const note=String(body.note||"").replace(/[\x00-\x1f]/g," ").trim().slice(0,500);
    if(note.length<6)return json({error:"Версия слишком короткая."},400);
    const count=await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM ghost_case_journal "+
      "WHERE user_id=? AND case_id=? AND kind='theory'"
    ).bind(user.id,caseId).first();
    if(Number(count?.n||0)>=12)return json({error:"Предел сохранённых версий — 12."},409);
    const id=crypto.randomUUID().replace(/-/g,"");
    await env.DB.prepare(
      "INSERT INTO ghost_case_journal(user_id,case_id,kind,evidence_id,title,note) "+
      "VALUES(?,?, 'theory',?, 'Версия игрока',?)"
    ).bind(user.id,caseId,id,note).run();
    return json({ok:true,kind,id,note,title:"Версия игрока"});
  }
  const id=String(body.id||"");
  if(!["mail","document","dossier","attachment","news"].includes(kind))
    return json({error:"Неподдерживаемый тип материала."},400);
  const source=await allowed(env,user,caseId,kind,id,options);
  if(!source)return json({error:"Материал недоступен."},403);
  await env.DB.prepare(
    "INSERT INTO ghost_case_journal(user_id,case_id,kind,evidence_id,title,note) "+
    "VALUES(?,?,?,?,?,'') ON CONFLICT(user_id,case_id,kind,evidence_id) "+
    "DO UPDATE SET title=excluded.title,opened_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')"
  ).bind(user.id,caseId,kind,id,source.title).run();
  return json({ok:true,kind,id,title:source.title});
}
