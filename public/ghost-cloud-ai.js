/* ITERUM hosted ghost dialogue: no model files, CDN or browser inference.
 * The existing deterministic case assistant remains authoritative.
 */
(() => {
  "use strict";
  const evidence=/авари|дтп|романов|иль[яиюе]|вер[аыуе]|андр[ею]|atlas|атлас|центр|эксперимент|винов|подозре|доказ|преступ|разгад|спойлер|секрет|следств|расслед|ули[кц]|досье|письм|почт|новост|газет|документ|архив|свидетел|материал|штраф|протокол|автомоб|машин|постановлен|провер|вложен|поиск данн|памят|верси|подсказ|факт|источник|официальн|происшеств|хронолог|время дтп|как пройти|скрытый|раскрой/i;
  const status=document.getElementById("ghost-ai-status");
  let caseId=null,chatHistory=[],generation=0;
  const normalize=s=>String(s||"").toLocaleLowerCase("ru-RU").replace(/ё/g,"е");
  function describe(value){if(status)status.textContent=value;}
  function clear(){generation++;caseId=null;chatHistory=[];describe("ИИ на сервере · без скачивания модели");}
  function isSafeQuestion(raw,ctx){
    if(!ctx?.caseId || !window.iterumSelectedCaseId?.())return false;
    return typeof raw==="string" && raw.trim().length>0 && raw.length<=180 && !evidence.test(normalize(raw));
  }
  async function answer(raw,ctx){
    if(!isSafeQuestion(raw,ctx))return null;
    if(ctx.caseId!==caseId){caseId=ctx.caseId;chatHistory=[];generation++;}
    const currentGeneration=generation;
    const message=raw.trim();
    const history=chatHistory.slice(-4);
    describe("Привидение думает…");
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),28000);
    try{
      const res=await fetch("/api/player/ghost-chat",{
        method:"POST",credentials:"same-origin",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({caseId:ctx.caseId,message,history}),
        signal:controller.signal
      });
      const data=await res.json().catch(()=>({}));
      if(currentGeneration!==generation || ctx.caseId!==window.iterumSelectedCaseId?.())return null;
      if(!res.ok){
        describe(data.error||"Серверный ИИ временно недоступен. Работает обычный помощник.");
        return null;
      }
      if(!data.handled || typeof data.reply!=="string" || !data.reply.trim()){
        describe("ИИ на сервере · без скачивания модели");
        return null;
      }
      const text=data.reply.trim().slice(0,540);
      chatHistory=[...history,{role:"user",content:message},{role:"assistant",content:text}].slice(-4);
      describe("ИИ отвечает через сайт · без скачивания");
      return text;
    }catch(error){
      if(currentGeneration===generation)describe("Сервер ИИ недоступен. Обычный помощник продолжает работать.");
      return null;
    }finally{clearTimeout(timer);}
  }
  document.addEventListener("iterum:assistant-memory-erased",clear);
  window.iterumGhostCloudAI={answer,clear,isSafeQuestion,debug:()=>({caseId,history:chatHistory.length})};
  describe("ИИ на сервере · без скачивания модели");
})();
