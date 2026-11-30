/* ITERUM ghost memory: verified discoveries and player-authored theories.
 * This module stores no document text or hidden narrative content.
 * Entries are scoped by the server to the authenticated user and case.
 */
(() => {
  "use strict";
  let caseId=null, loadNumber=0, entries=[], loaded=false, pendingEraseCase=null;
  const pending=new Set();
  const validKinds=new Set(["mail","document","dossier","attachment","news","theory"]);
  function currentCase(){
    return typeof window.iterumSelectedCaseId==="function" ? window.iterumSelectedCaseId() : null;
  }
  function sanitize(item){
    if (!item || !validKinds.has(item.kind))return null;
    return {
      kind:item.kind,
      evidence_id:String(item.evidence_id||item.id||"").slice(0,100),
      title:String(item.title||"").slice(0,160),
      note:item.kind==="theory"?String(item.note||"").slice(0,500):"",
      opened_at:String(item.opened_at||"")
    };
  }
  function key(item){return item.kind+":"+item.evidence_id;}
  function store(item){
    const row=sanitize(item);
    if(!row||!row.evidence_id)return;
    const i=entries.findIndex(x=>key(x)===key(row));
    if(i>=0)entries.splice(i,1);
    entries.unshift(row);
    entries=entries.slice(0,120);
  }
  async function request(method,path,data){
    const res=await fetch(path,{method,credentials:"same-origin",
      ...(data?{headers:{"content-type":"application/json"},body:JSON.stringify(data)}:{})});
    const body=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(body.error||"Не удалось сохранить память.");
    return body;
  }
  async function load(selectedCase){
    const n=++loadNumber;
    caseId=selectedCase||null; entries=[];loaded=false;pending.clear();pendingEraseCase=null;
    if(!caseId)return;
    try{
      const data=await request("GET","/api/player/ghost-journal?caseId="+encodeURIComponent(caseId));
      if(n!==loadNumber||caseId!==currentCase())return;
      // Preserve entries saved during the in-flight GET.
      const justSaved=entries.slice();
      entries=[];
      for(const row of data.entries||[])store(row);
      for(const row of justSaved)store(row);
      loaded=true;
      document.dispatchEvent(new CustomEvent("iterum:assistant-memory-loaded",{
        detail:{caseId,entries:entries.map(x=>({...x}))}
      }));
    }catch(error){
      if(n!==loadNumber)return;
      // The helper remains useful when the database is temporarily offline.
      loaded=false;
    }
  }
  async function opened(detail){
    if(!detail || !detail.caseId || detail.caseId!==caseId ||
       detail.caseId!==currentCase() || detail.isPreview===true)return;
    const kind=String(detail.kind||"");
    const id=String(detail.id||"");
    if(!validKinds.has(kind)||kind==="theory"||!id)return;
    const idKey=kind+":"+id;
    if(pending.has(idKey))return;
    if(entries.some(x=>key(x)===idKey))return;
    pending.add(idKey);
    const saveCase=caseId;
    const saveEpoch=loadNumber;
    try{
      const data=await request("POST","/api/player/ghost-journal",{caseId:saveCase,kind,id});
      if(saveEpoch!==loadNumber || saveCase!==caseId || saveCase!==currentCase())return;
      store({kind:data.kind,evidence_id:data.id,title:data.title,note:""});
    }catch(error){
      // A refused/unavailable record is not silently marked as persistent.
    }finally{pending.delete(idKey);}
  }
  document.addEventListener("iterum:assistant-evidence-opened",event=>{void opened(event.detail);});
  function snapshot(selectedCase){
    if(!selectedCase || selectedCase!==caseId)return {loaded:false,entries:[],theories:[]};
    return {loaded,entries:entries.map(x=>({...x})),
      theories:entries.filter(x=>x.kind==="theory").map(x=>x.note)};
  }
  const norm=s=>String(s||"").trim().replace(/ё/g,"е").toLocaleLowerCase("ru-RU");
  async function answer(raw,ctx){
    const q=norm(raw);
    if(!ctx?.caseId||ctx.caseId!==currentCase())return null;
    if(/^подтверждаю очистку памяти$/.test(q)){
      if(pendingEraseCase!==ctx.caseId)return "Сначала попроси «очисти память привидения», если хочешь удалить историю этого дела.";
      try{
        await request("DELETE","/api/player/ghost-journal",{caseId:ctx.caseId,mode:"all"});
        if(ctx.caseId!==caseId)return "Дело изменилось.";
        ++loadNumber;
        entries=[];loaded=true;pendingEraseCase=null;pending.clear();
        window.iterumGhostEvidenceDialogue?.clear?.();
        document.dispatchEvent(new CustomEvent("iterum:assistant-memory-erased",{detail:{caseId}}));
        return "Память привидения для этого дела очищена: история находок и твои сохранённые версии удалены. Сами документы в деле не затронуты.";
      }catch(error){return "Не удалось очистить память: "+error.message;}
    }
    if(/^(?:очисти|удали|сотри) память привидения$/.test(q)){
      pendingEraseCase=ctx.caseId;
      return "Ты хочешь удалить всю историю находок и заметки привидения для этого дела. Сами документы останутся. Для подтверждения напиши: «Подтверждаю очистку памяти».";
    }
    if(/^(?:мои версии|какие у меня версии|что я предполагал|напомни мои версии|что ты помнишь о моих версиях)/.test(q)){
      const theories=entries.filter(x=>x.kind==="theory");
      return theories.length
        ? "Твои сохранённые версии:\n"+theories.slice(0,6).map((x,i)=>(i+1)+". "+x.note).join("\n")+
          (theories.length>6?"\nИ ещё "+(theories.length-6)+".":"")
        : "Пока нет сохранённых версий. Скажи «Запомни мою версию: …», и я внесу её в наш блокнот.";
    }
    const remember=String(raw||"").trim().match(/^(?:запомни|сохрани|запиши)\s+(?:мою\s+)?верси[юя]\s*[:—-]?\s*(.+)$/i);
    if(remember){
      const note=remember[1].trim().slice(0,500);
      if(note.length<6)return "Расскажи версию немного подробнее, чтобы было что сохранить.";
      try{
        const data=await request("POST","/api/player/ghost-journal",{caseId:ctx.caseId,kind:"theory",note});
        if(ctx.caseId!==caseId)return "Дело изменилось; версия осталась в прежнем деле.";
        store({kind:"theory",evidence_id:data.id,title:data.title,note:data.note});
        return "Записал твою версию: «"+data.note+"». Это пока гипотеза, не доказанный факт. Захочешь — проверим её по уликам.";
      }catch(error){return "Не удалось сохранить версию: "+error.message;}
    }
    if(/^(?:забудь|удали|очисти)\s+(?:все\s+)?(?:мои\s+)?верси[иий]/.test(q)){
      try{
        await request("DELETE","/api/player/ghost-journal",{caseId:ctx.caseId,mode:"theories"});
        if(ctx.caseId!==caseId)return "Дело переключилось.";
        entries=entries.filter(x=>x.kind!=="theory");
        return "Заметки с твоими версиями очищены для этого дела. Найденные материалы остались в истории.";
      }catch(error){return "Не удалось очистить версии: "+error.message;}
    }
    if(/^(?:что ты помнишь|что мы нашли раньше|помнишь прошлый раз|с чего мы остановились)/.test(q)){
      const saved=entries.filter(x=>x.kind!=="theory");
      if(!loaded && !saved.length)return "Проверяю прежние находки. Если записи ещё не загрузились, спроси через мгновение.";
      return saved.length?
        "Из прошлых посещений помню "+saved.length+" открытых материалов. Последние: "+
        saved.slice(0,5).map(x=>"«"+x.title+"»").join(", ")+". "+
        "Для обсуждения подробностей открой нужный документ снова — закрытые материалы я не читаю.":
        "Пока нет подтверждённых находок из предыдущих посещений. Открой первый документ, и я запомню его для этого дела.";
    }
    return null;
  }
  function clearSession(){
    ++loadNumber;caseId=null;entries=[];loaded=false;pending.clear();pendingEraseCase=null;
    document.dispatchEvent(new CustomEvent("iterum:assistant-memory-loaded",{detail:{caseId:null,entries:[]}}));
  }
  window.iterumGhostMemory={load,answer,snapshot,clearSession,
    debug:()=>({caseId,loaded,entries:entries.length})};
})();