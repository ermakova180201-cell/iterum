/* Evidence-based conversations for ITERUM ghost. No model/API calls.
 * Only material emitted after a player opens it is indexed.
 * In-memory only; cleared on case change and page reload.
 */
(() => {
  "use strict";
  let activeCase = null;
  let latestId = null;
  let focusId = null;
  let previousIds = [];
  let lastQuestion = "";
  let lastStatement = "";
  const records = new Map();
  const maxRecords = 90, maxText = 12000;
  const ignored = new Set("это этот эта эти того там тут где что какие какой какая как кто куда когда почему можно нужно мне тебе еще уже было есть меня тебя его ее они оно при про для под над без после перед между также более менее сам свое сами или либо все ведь только один одна две два три еще теперь потом если тогда которое который которая которых наш наша ваши ваше от из за по на к в с у о и не ли же а да мы вы ты я их он она то бы ни".split(" "));
  const aliases = {
    "авари":["дтп","столкновен","происшеств","катастроф"],
    "дтп":["авари","столкновен","происшеств"],
    "машин":["автомоб","транспорт","шкода","octavia"],
    "автомоб":["машин","шкода","octavia","транспорт"],
    "штраф":["постановлен","скорост","нарушен","гибдд","коап"],
    "скорост":["штраф","постановлен","превышен","км"],
    "тормоз":["колодк","диск","abs","диагност"],
    "ремонт":["автосервис","заказ","наряд","диагност","сервис"],
    "неисправн":["тормоз","колодк","люфт","диагност","автосервис"],
    "проверк":["диагност","осмотр","исследован"],
    "смерт":["погиб","умер","гибел"],
    "свидетел":["опрос","показан","протокол"],
    "работ":["должност","центр","атлас","atlas","лаборатор"],
    "документ":["материал","вложен","заключен","справк"],
    "дата":["числ","год","врем"],
    "иль":["романов"],
    "романов":["иль"],
  };
  function normalize(value) {
    return String(value || "").toLocaleLowerCase("ru-RU").replace(/ё/g,"е")
      .replace(/[\u200b-\u200f]/g,"").replace(/\s+/g," ").trim();
  }
  function clean(value, cap = maxText) {
    return String(value || "").replace(/<[^>]*>/g," ").replace(/[\x00-\x08\x0b-\x1f]/g," ")
      .replace(/\s+/g," ").trim().slice(0,cap);
  }
  function stem(word) {
    const w=normalize(word).replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu,"");
    if (w.length < 5) return w;
    return w.replace(/(иями|ями|ыми|ими|ости|остью|ением|ений|ение|ания|анием|ательный|ательная|ательными|ского|скому|ской|скими|ового|овыми|овых|ачей|ачам|ении|альных|альный|альна|ные|ных|ное|ном|ный|ного|ными|ыми|ами|ями|иях|иях|ах|ях|ов|ев|ам|ем|ия|ий|ие|ию|иям|а|я|ы|и|о|е|у|ю)$/u,"");
  }
  function tokens(input) {
    return [...new Set((normalize(input).match(/[\p{L}\d]+/gu)||[])
      .filter(w=>w.length>=3&&!ignored.has(w)).map(stem).filter(w=>w.length>=3))];
  }
  function expanded(words) {
    const group = new Set(words);
    for(const word of words){
      for(const [root,others] of Object.entries(aliases)){
        if(word.startsWith(root)||root.startsWith(word)) for(const extra of others) group.add(stem(extra));
      }
    }
    return [...group];
  }
  function contains(text,term) {
    if(!term)return false;
    return text.includes(term);
  }
  function score(text,terms) {
    const s=normalize(text);
    return terms.reduce((n,t)=>n+(contains(s,t)?1:0),0);
  }
  function resetCase(caseId) {
    if (caseId===activeCase) return;
    activeCase=caseId;
    records.clear(); latestId=null;focusId=null;previousIds=[];lastQuestion="";lastStatement="";
  }
  function add(detail) {
    const current=typeof window.iterumSelectedCaseId==="function"?window.iterumSelectedCaseId():null;
    if (!current || !detail || detail.caseId!==current || detail.isPreview===true || detail.id==null) return;
    resetCase(current);
    const id=String(detail.id);
    const old=records.get(id);
    // Restored history may contain only titles; never overwrite a live source.
    if(detail.restored===true && old?.text)return;
    const kind=["mail","document","dossier","news","attachment"].includes(detail.kind)?detail.kind:"document";
    const title=clean(detail.title||old?.title||"Материал",160);
    let text=clean(detail.text||"");
    const page=Number(detail.page);
    const segments=old?.pages?new Map(old.pages):new Map();
    if(Number.isInteger(page)&&page>=1&&page<=60) {
      segments.set(page,text);
      text=[...segments.entries()].sort((a,b)=>a[0]-b[0]).map(([,value])=>value).join(" ").slice(0,maxText);
    } else if(old && old.text && !text) text=old.text;
    const record = {
      id,kind,title,text,
      date:clean(detail.date||old?.date||"",80),
      meta:clean(detail.meta||old?.meta||"",600),
      pages:segments,
      openedAt:Date.now()
    };
    records.delete(id);records.set(id,record);
    if(records.size>maxRecords)records.delete(records.keys().next().value);
    latestId=id;
    // A genuinely opened item becomes the immediate conversational context.
    focusId=id;
  }
  document.addEventListener("iterum:assistant-evidence-opened", event => add(event.detail));
  document.addEventListener("iterum:assistant-memory-loaded", event => {
    const {caseId,entries=[]}=event.detail||{};
    resetCase(caseId||null);
    if(!caseId || caseId!==window.iterumSelectedCaseId?.())return;
    // Restore only server-validated titles. Source text requires reopening
    // the corresponding file; this event never triggers an extra save.
    for(const entry of [...entries].reverse()) {
      if(entry.kind==="theory")continue;
      add({caseId,kind:entry.kind,id:entry.evidence_id,
        title:entry.title,restored:true});
    }
  });

  function caption(r) { return "«"+r.title+"»"; }
  function passages(record) {
    const text=record.text||record.meta||"";
    if(!text)return [];
    const result=[];
    for(const piece of text.split(/(?<=[.!?;])\s+|\s*(?=Дата\s+(?:составления|нарушения|выдачи|приема|рождения|обращения)\s*:)/u)){
      const part=piece.trim();
      if(part.length<18)continue;
      if(part.length<=1250){result.push(part);continue;}
      // Some scanned or tabular PDFs contain no sentence punctuation;
      // index bounded text fragments rather than silently dropping the page.
      for(let pos=0;pos<part.length && result.length<150;pos+=300) {
        const chunk=part.slice(pos,pos+330).trim();
        if(chunk.length>=18)result.push(chunk);
      }
    }
    return result.slice(0,150);
  }
  function pick(record, words, fallback = true) {
    const pieces=passages(record);
    if(!pieces.length)return "";
    const weighted=pieces.map((p,index)=>({p,index,n:score(p,words)+(index===0?.05:0)}))
      .sort((a,b)=>b.n-a.n||a.index-b.index);
    const top=weighted[0];
    if(!top || (top.n<=0&&!fallback))return "";
    // Two specific observations are more informative than a boilerplate header.
    const chosen=weighted.filter(x=>x.n>0).slice(0,2);
    const passage=chosen.length ? chosen.sort((a,b)=>a.index-b.index).map(x=>x.p).join(" ") : pieces[0];
    return passage.length>310?passage.slice(0,307).replace(/\s+\S*$/,"")+"…":passage;
  }
  function scoreRecord(record,words) {
    return score(record.title,words)*3 + score(record.meta,words)*2 + score(record.text,words);
  }
  function recordMatches(query, count=2) {
    const words=expanded(tokens(query));
    return [...records.values()].map(r=>({r,n:scoreRecord(r,words)}))
      .filter(x=>x.n>0).sort((a,b)=>b.n-a.n||b.r.openedAt-a.r.openedAt)
      .slice(0,count).map(x=>x.r);
  }
  function findSpecific(query) {
    const words=tokens(query);
    if(!words.length)return null;
    const scored=[...records.values()].map(r=>({r,n:score(r.title,words)*3+score(r.meta,words)}))
      .sort((a,b)=>b.n-a.n);
    return scored[0]?.n>=2?scored[0].r:null;
  }
  function sourcesList() {
    return [...records.values()].reverse().slice(0,6).map(r=>caption(r));
  }
  function activeReference(query, preferLatest=false) {
    const explicit=findSpecific(query);
    if(explicit)return explicit;
    const matches=recordMatches(query,1);
    if(matches.length && !/^(а |а в |что там|а это|объясни|почему|и что|а какой|а если|это точно|доказывает)/.test(query)) return matches[0];
    return records.get(preferLatest?latestId:focusId)||records.get(latestId)||null;
  }
  function confirmEvidence(r,question) {
    const content=r.text||r.meta||"";
    if(!content)return "Документ "+caption(r)+" открыт, но пока доступно только название. Чтобы обсудить детали, открой страницу с его текстом.";
    const words=expanded(tokens(question).filter(w=>!["доказыв","виноват","причин","счит","можно","правд","верн"].some(x=>w.startsWith(x))));
    const statement=pick(r,words,true);
    if(statement)lastStatement=statement;
    return "Из открытого источника "+caption(r)+": "+(statement?"«"+statement+"»":"нет подходящей цитаты")+
      ". Это зафиксированное в документе сведение, но само по себе оно не доказывает причину аварии или чью-либо виновность.";
  }
  function interpret(r,question) {
    const words=expanded(tokens(question));
    const statement=pick(r,words,true);
    if(statement)lastStatement=statement;
    if(!statement) return "В открытом материале "+caption(r)+" пока есть только название, не содержание. Без текста я не стану придумывать детали.";
    return "В "+caption(r)+" указано: «"+statement+"». "+
      (/что это значит|объясни|поясни|почему|как понимать/.test(question)?
        "Это лучше считать сведением из одного источника. Следующий шаг — сверить формулировку, дату и независимое подтверждение.":
        "Если хочешь, спроси «это доказывает?» или «сравни с другим документом».");
  }
  function compare(first,second,question) {
    const terms=expanded(tokens(question));
    const a=pick(first,terms,true);
    const b=pick(second,terms,true);
    previousIds=[first.id,second.id]; focusId=second.id;
    const quoteA=a?"«"+a+"»":"текст пока недоступен";
    const quoteB=b?"«"+b+"»":"текст пока недоступен";
    const sharedDates=[...new Set((first.text.match(/\b\d{2}[.\/]\d{2}[.\/]\d{4}\b/g)||[]))]
      .filter(d=>second.text.includes(d));
    return "Сопоставим два открытых источника.\n"+
      "1. "+caption(first)+": "+quoteA+".\n"+
      "2. "+caption(second)+": "+quoteB+". "+
      (sharedDates.length?"В обоих встречается дата "+sharedDates[0]+". ":"")+
      "Это ещё не доказывает, что события связаны причинно. Проверь, относятся ли записи к одному автомобилю, человеку и периоду.";
  }
  function respond(raw,ctx) {
    const q=normalize(raw);
    resetCase(ctx.caseId);
    if (!ctx.caseId || !q) return null;
    const size=records.size;
    const questions=/^(?:расскажи|объясни|поясни|что (?:ты )?знаешь|что (?:там )?(?:написано|говорится|указано)|что в|а в|про что|о чем|когда|какая дата|кто |где |какие |сколько|что значит|что это значит|почему|это точно|это доказывает|доказывает ли|можно ли|правда ли|связаны ли|сравни|сопоставь|сравнение|какая связь|что общего|найди|что известно|напомни|а что|а как|и что|перечисли|какие улики)/u.test(q);
    const compareIntent=/сравни|сопостав|различ|отлич|что общего|связаны ли|какая связь|между (ними|документами)|а в другом|с другим/.test(q);
    const evidenceIntent=/документ|улики|улика|досье|письм|заключен|штраф|постановлен|ремонт|автосервис|тормоз|скорост|диагност|выписк|машин|автомоб|дтп|авари|романов|илья|вер[аыу]|андр[ею]|atlas|атлас|свидетел|отчет|показан|протокол|материал|стать[еяию]|публикац/.test(q);
    const followup=/^(а что|а в|а это|а как|а почему|почему|это точно|это доказывает|доказывает ли|что значит|объясни|поясни|и что|что там)/.test(q);
    // Do not mistake unrelated small talk ("сколько тебе лет?", "почему
    // грустишь?") for a question about the current evidence.
    const shortFollowup=/^(?:а )?(?:какая дата|когда это было|когда это произошло|что это значит|что там|а что|а как|а почему|почему|это точно|это доказывает|и что)[?!. ]*$/.test(q);
    const explicitDocument=/последн(?:ий|ем|юю)|только что открыт|этом документе|этой улике/.test(q);
    if(!evidenceIntent&&!compareIntent&&!explicitDocument&&!(shortFollowup&&focusId))return null;
    if(!questions&&!compareIntent&&!evidenceIntent&&!shortFollowup&&!explicitDocument)return null;
    if(/кто виноват|кто (на самом деле )?(убил|устроил)|дай (готовый )?ответ|раскрой разгадк/.test(q))
      return "Готовой разгадки я не раскрываю. Могу помочь проверить твою версию на основании уже открытых документов.";
    if(!size) return "Мы пока не открыли ни одной улики с доступным текстом. Сначала изучи письмо, документ или досье, затем спроси меня о нём.";
    if(/какие (у нас |я )?(есть |нашел|открыл|известны)? ?(документы|улики|материалы)|что я открыл|перечисли (улики|документы)/.test(q)) {
      return "В этой сессии доступны для обсуждения: "+sourcesList().join("; ")+". Я не вижу материалов, которые ты ещё не открывал.";
    }
    const explicit=findSpecific(q);
    const best=recordMatches(q,2);
    if(compareIntent){
      let pair=[];
      if(previousIds.length===2 && /сравни (их|эти|документы)|в другом/.test(q))
        pair=previousIds.map(id=>records.get(id)).filter(Boolean);
      if(pair.length!==2){
        if(best.length>=2)pair=best;
        else if(explicit && focusId && explicit.id!==focusId && records.has(focusId))pair=[records.get(focusId),explicit];
        else if(records.size>=2 && /с другим|в другом|сравни (их|эти|документы)|сопоставь (их|два)/.test(q))
          pair=[...records.values()].slice(-2);
      }
      if(pair.length!==2) return "Для сравнения нужны два открытых источника. Сейчас у меня есть "+records.size+". Открой ещё один или назови два документа, которые хочешь сопоставить.";
      return compare(pair[0],pair[1],q);
    }
    // Prefer a source matching named people or facts in the new question,
    // instead of blindly using the previous conversation's document.
    if (/другом документе|втором документе|первом документе/.test(q) && previousIds.length === 2) {
      const first=records.get(previousIds[0]);
      const second=records.get(previousIds[1]);
      if(first && second) {
        const chosen=/первом/.test(q) ? first : /втором/.test(q) ? second :
          focusId === first.id ? second : first;
        focusId=chosen.id;
        return interpret(chosen,q);
      }
    }
    const asksLatest=/последн|только что|эту улику|этот документ/.test(q);
    const contextual=shortFollowup && !evidenceIntent && focusId && records.has(focusId);
    const latestDocument=[...records.values()].reverse().find(r=>r.kind!=="mail");
    let record=(asksLatest ? latestDocument : null) || (contextual?records.get(focusId):null) ||
      explicit || best[0] || (followup?records.get(focusId):null) || records.get(latestId);
    if(!record)return "Не вижу этого материала среди уже открытых. Можешь открыть документ и затем задать вопрос по нему.";
    // If asked about a named subject absent from any opened document, don't
    // attach an unrelated source and pretend it answers the question.
    if(evidenceIntent && !followup && !asksLatest && !explicit && !best.length && !/^(что значит|что в последн|объясни последн|расскажи про документ)/.test(q))
      return "В уже открытых источниках я не нашёл подтверждённых сведений по этому вопросу. Проверь доступные материалы или открой нужный документ — предполагать не буду.";
    focusId=record.id;lastQuestion=q;
    if(/виноват|доказ|причин|можно ли довер|правда ли|это точно/.test(q)) return confirmEvidence(record,q);
    return interpret(record,q);
  }
  // Static public news is visible on the workstation. Record the article
  // only when the player explicitly chooses to discuss it.
  function setupNewsDiscussButtons() {
    document.querySelectorAll(".iterum-news-story").forEach((story,index) => {
      if (story.querySelector(".iterum-news-discuss")) return;
      const title=story.querySelector(".iterum-news-story-head h3")?.textContent?.trim() || "Публикация";
      const button=document.createElement("button");
      button.type="button";
      button.className="iterum-news-discuss";
      button.textContent="Обсудить публикацию с привидением";
      button.addEventListener("click", () => {
        const caseId=typeof window.iterumSelectedCaseId==="function"?window.iterumSelectedCaseId():null;
        if(!caseId)return;
        const visibleText=[
          story.querySelector(".iterum-news-lead")?.innerText || "",
          story.querySelector(".iterum-news-article-body")?.innerText || ""
        ].filter(Boolean).join(" ");
        const meta=story.querySelector(".iterum-news-meta")?.innerText || "";
        document.dispatchEvent(new CustomEvent("iterum:assistant-evidence-opened", {
          detail: {caseId,kind:"news",id:"news:"+index,title,text:visibleText,meta}
        }));
        const ghost=document.querySelector(".iterum-ghost-helper");
        const chat=document.getElementById("iterum-assistant-chat");
        if(ghost && chat?.hidden) ghost.click();
        const field=document.getElementById("assistant-chat-input");
        if(field) {
          field.value="Что говорится в статье о выставке?";
          field.focus();
        }
      });
      story.append(button);
    });
  }
  setupNewsDiscussButtons();
  window.iterumGhostEvidenceDialogue={
    respond,
    opened:()=>activeCase && activeCase===window.iterumSelectedCaseId?.() ? [...records.values()].filter(r=>!!r.text).map(r=>({
      id:r.id,kind:r.kind,title:r.title,text:r.text,meta:r.meta,date:r.date
    })) : [],
    clear:()=>resetCase(null),
    debug:()=>({caseId:activeCase,ids:[...records.keys()],focusId,amount:records.size})
  };
})();