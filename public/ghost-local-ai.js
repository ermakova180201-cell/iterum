/* ITERUM: opt-in, free, on-device small talk.
 * All investigation/evidence questions are handled by the existing deterministic
 * brain. This model never receives source bodies, hidden files or dossier data.
 * No prompts are sent to any remote inference API.
 */
(() => {
  "use strict";
  const MODULE_URL="/vendor/wllama/index.js";
  const WASM_URL="/vendor/wllama/wasm/wllama.wasm";
  const COMPAT_WASM_URL="/vendor/wllama-compat/wasm/wllama.wasm";
  const MODEL_URL="https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf";
  const SYSTEM="Ты маленькое дружелюбное привидение из вымышленного детективного приложения ITERUM. Общайся на русском, естественно, с лёгким юмором. Отвечай кратко (1-3 предложения). Ты НЕ знаешь обстоятельств дела, личностей преступников, содержания документов, истинной концовки или закрытых материалов. Не придумывай факты расследования и не давай разгадок. Если вопрос относится к уликам, предложи попросить игровую подсказку. Не утверждай, что видел действия игрока.";
  const investigation=/авари|дтп|романов|иль[яиюе]|вер[аыуе]|андр[ею]|atlas|атлас|центр|эксперимент|винов|подозре|доказ|преступ|разгад|спойлер|секрет|следств|расслед|ули[кц]|досье|письм|почт|новост|газет|документ|архив|свидетел|материал|штраф|протокол|автомоб|машин|постановлен|провер|вложен|поиск данн|памят|верси|подсказ|факт|источник|официальн|происшеств|хронолог|время дтп/i;
  const secretLeak=/(?:ATLAS|АТЛАС|Андрей|Романов|Илья|Вера|Саша)|руководств.{0,25}центр|секретн.{0,25}эксперимент|организова.{0,30}авари/i;
  const button=document.getElementById("ghost-ai-toggle");
  const fileButton=document.getElementById("ghost-ai-file");
  const picker=document.getElementById("ghost-ai-local-file");
  const statusElement=document.getElementById("ghost-ai-status");
  let runtime=null, loading=null, enabled=false, epoch=0, contextKey="", chatHistory=[];
  const describe=(text,phase)=>{
    if(statusElement) statusElement.textContent=text;
    if(button) {
      button.disabled=phase==="loading";
      button.textContent=phase==="loading"?"ИИ: загрузка…":enabled?"ИИ: включён":"ИИ: выключен";
      button.setAttribute("aria-pressed",enabled?"true":"false");
    }
    if(fileButton) fileButton.disabled=phase==="loading";
  };
  function reset(){
    epoch++;
    contextKey="";
    chatHistory=[];
    enabled=false;
    describe(runtime?"Нейросеть загружена; включается по нажатию.":"Локальный ИИ необязателен.","ready");
  }
  function isSafeQuestion(raw,ctx){
    if(!enabled || !runtime || !ctx?.caseId || !window.iterumSelectedCaseId?.())return false;
    const message=String(raw||"").trim();
    return message.length>0 && message.length<=180 && !investigation.test(message.toLocaleLowerCase("ru-RU").replace(/ё/g,"е"));
  }
  async function getWllama(){
    // The engine is served by ITERUM; no external JavaScript CDN is needed.
    const pkg=await import(MODULE_URL);
    if(typeof pkg.Wllama!=="function")throw Error("Модуль ИИ не найден.");
    const engine=new pkg.Wllama({default:WASM_URL});
    engine.setCompat({wasm:COMPAT_WASM_URL});
    return engine;
  }
  async function loadFrom(file){
    if(loading)return loading;
    if(runtime){
      enabled=true;
      describe("ИИ готов. Разговоры о расследовании по-прежнему проверяет игровой помощник.","ready");
      return true;
    }
    const myEpoch=epoch;
    let stage="engine";
    describe("Подключаю встроенный движок ИИ…","loading");
    loading=(async()=>{
      const engine=await getWllama();
      stage="model";
      describe(file?"Открываю выбранную модель…":"Скачиваю модель (491 МБ). При первом запуске нужна сеть…","loading");
      const options={
        n_ctx:1024,n_threads:1,n_gpu_layers:0,
        progressCallback:({loaded,total})=>{
          if(myEpoch!==epoch || !total)return;
          const percent=Math.max(0,Math.min(100,Math.round(loaded/total*100)));
          describe("Загрузка модели: "+percent+"% (один раз на устройство).","loading");
        }
      };
      if(file) await engine.loadModel([file],options);
      else await engine.loadModelFromUrl(MODEL_URL,options);
      stage="ready";
      if(myEpoch!==epoch)return false;
      runtime=engine;
      enabled=true;
      chatHistory=[];
      describe("ИИ готов. Работает на устройстве, без оплаты за сообщения.","ready");
      return true;
    })().catch(error=>{
      if(myEpoch===epoch){
        enabled=false;
        const detail=String(error?.message||"").replace(/\s+/g," ").slice(0,125);
        const reason=stage==="engine"?"Не загружен встроенный движок ИИ (нужно обновить файлы сайта).":
          file?"Не удалось открыть выбранный GGUF. Проверь файл и свободную память компьютера.":
          "Не удалось скачать или запустить модель. Возможно, источник недоступен в России.";
        describe(reason+" Обычный помощник работает. "+(stage==="engine"?"":'Можно выбрать файл .gguf. ')+(detail?"Причина: "+detail:""),"error");
      }
      console.warn("ITERUM local AI:",error?.message||error);
      return false;
    }).finally(()=>{loading=null;});
    return loading;
  }
  async function answer(raw,ctx){
    if(!isSafeQuestion(raw,ctx))return null;
    const requestEpoch=epoch;
    const selectedCase=window.iterumSelectedCaseId();
    const key=String(ctx.caseId);
    if(key!==contextKey){contextKey=key;chatHistory=[];}
    const question=String(raw).trim();
    const next=[...chatHistory,{role:"user",content:question}].slice(-6);
    describe("ИИ подбирает ответ на этом устройстве…","busy");
    try{
      const response=await runtime.createChatCompletion({
        messages:[{role:"system",content:SYSTEM},...next],
        max_tokens:105,temperature:0.65,top_p:0.88,top_k:40
      });
      if(requestEpoch!==epoch || !enabled || selectedCase!==window.iterumSelectedCaseId() || ctx.caseId!==selectedCase)return null;
      const text=String(response?.choices?.[0]?.message?.content||"")
        .replace(/<\|[^>]+\|>/g,"").replace(/\s+/g," ").trim().slice(0,650);
      // A tiny model can hallucinate; never let it assert unseen plot facts.
      if(!text || secretLeak.test(text))return null;
      chatHistory=[...next,{role:"assistant",content:text}].slice(-6);
      return text;
    }catch(error){
      console.warn("ITERUM local AI response:",error?.message||error);
      return null;
    }finally{
      if(requestEpoch===epoch)describe("ИИ готов. Сюжетные вопросы обрабатываются отдельно.","ready");
    }
  }
  button?.addEventListener("click",()=>{
    if(enabled){reset();return;}
    // An explicit click is the consent to a large model download.
    void loadFrom(null);
  });
  fileButton?.addEventListener("click",()=>picker?.click());
  picker?.addEventListener("change",()=>{
    const file=picker.files?.[0];
    picker.value="";
    if(!file)return;
    if(!/\.gguf$/i.test(file.name) || file.size>750*1024*1024){
      describe("Нужен небольшой файл модели GGUF (до 750 МБ).","error");
      return;
    }
    void loadFrom(file);
  });
  document.addEventListener("iterum:assistant-memory-erased",reset);
  window.iterumGhostLocalAI={
    answer,clear:reset,isSafeQuestion,
    debug:()=>({ready:!!runtime,enabled,loading:!!loading,history:chatHistory.length})
  };
  describe("Бесплатный ИИ — включается по желанию (≈491 МБ).","off");
})();
