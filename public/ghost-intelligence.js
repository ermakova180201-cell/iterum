/* ITERUM: session-only, spoiler-safe ghost assistant reasoning.
   Uses opened evidence and visible UI state, not hidden dossier content. */
(() => {
  "use strict";
  const evidence = {caseId:null,mail:new Set(),documents:new Set(),dossiers:new Set(),lastTitle:"",lastKind:""};
  const hints = {topic:null,level:0};
  document.addEventListener("iterum:assistant-memory-erased", event => {
    if(event.detail?.caseId === evidence.caseId) evidence.caseId=null;
  });
  const normalize = s => String(s||"").toLocaleLowerCase("ru-RU").replace(/ё/g,"е").replace(/[!?.,;:()«»"']/g," ").replace(/\s+/g," ").trim();
  const names = {"mail-window":"Почта","news-window":"Новости","search-window":"Поиск данных","materials-window":"Материалы дела","help-window":"Помощь"};
  function sync(caseId) {
    if (evidence.caseId === caseId) return;
    evidence.caseId=caseId;
    evidence.mail.clear(); evidence.documents.clear(); evidence.dossiers.clear();
    evidence.lastTitle=""; evidence.lastKind="";
    hints.topic=null; hints.level=0;
  }
  document.addEventListener("iterum:assistant-evidence-opened", event => {
    const d=event.detail || {};
    const caseId=typeof window.iterumSelectedCaseId==="function" ? window.iterumSelectedCaseId() : null;
    if (!caseId || d.caseId!==caseId || !d.id) return;
    sync(caseId);
    const kind=d.kind==="mail"?"mail":d.kind==="dossier"?"dossiers":"documents";
    evidence[kind].add(String(d.id));
    evidence.lastTitle=String(d.title||"").trim().slice(0,100);
    evidence.lastKind=kind;
  });
  const singular = (n,one,few,many) => n%10===1 && n%100!==11?one:n%10>=2&&n%10<=4&&!(n%100>=12&&n%100<=14)?few:many;
  function step(ctx) {
    sync(ctx.caseId);
    if (!ctx.caseId) return "Сначала выбери дело. Тогда я смогу подсказывать по доступным материалам.";
    const visited=ctx.openedApps||{};
    if (ctx.unread>0) return "В «Почте» ещё "+ctx.unread+" непрочитанных "+singular(ctx.unread,"письмо","письма","писем")+". Начни с них: проверь отправителя, дату и вложения.";
    if (!visited["mail-window"]) return "Начни с «Почты» и прочитай доступные письма. Обрати внимание на имена и даты.";
    if (!visited["news-window"]) return "Загляни в «Новости»: там могут встретиться имена и события из уже прочитанных писем.";
    if (!visited["search-window"]) return "Если узнал имя и фамилию человека, проверь их в «Поиске данных». Там нужны ОБА поля, не ключевые слова.";
    if (!visited["materials-window"]) return "Открой «Материалы дела». Сравни найденные досье с письмами и публикациями.";
    const opened=window.iterumGhostEvidenceDialogue?.opened?.()||[];
    if(opened.length>=2){
      const last=opened.slice(-2);
      return "Для следующей проверки сопоставь уже открытые «"+last[0].title+"» и «"+last[1].title+"». Спроси «сравни их» или «составь хронологию». Совпадение дат само по себе ещё не доказывает связь.";
    }
    if(opened.length===1)return "Ты открыл «"+opened[0].title+"». Проверь автора, дату и формулировку. Затем поищи независимое подтверждение в другом доступном источнике.";
    if (evidence.lastTitle) return "Вернись к последнему просмотренному материалу «"+evidence.lastTitle+"». Сверь дату и источник с другими уже открытыми материалами.";
    return "Проверь один известный факт по двум независимым источникам. Начни с самой ранней подтверждённой даты.";
  }
  function progress(ctx) {
    sync(ctx.caseId);
    if (!ctx.caseId) return "Дело ещё не выбрано.";
    const visited=Object.entries(ctx.openedApps||{}).filter(([,n])=>Number(n)>0).map(([k])=>names[k]).filter(Boolean);
    const memory=window.iterumGhostMemory?.snapshot(ctx.caseId);
    const archived=memory?.loaded ? memory.entries.filter(x=>x.kind!=="theory") : [];
    const current=[
      ...[...evidence.mail].map(id=>({kind:"mail",evidence_id:id})),
      ...[...evidence.documents].map(id=>({kind:"document",evidence_id:id})),
      ...[...evidence.dossiers].map(id=>({kind:"dossier",evidence_id:id}))
    ];
    const merged=new Map([...archived,...current].map(x=>[x.kind+":"+x.evidence_id,x]));
    const all=[...merged.values()];
    const count=kind=>all.filter(x=>x.kind===kind).length;
    const tally=memory?.loaded ?
      "За все посещения сохранено: "+count("mail")+" "+singular(count("mail"),"письмо","письма","писем")+", "+
      (count("document")+count("attachment"))+" "+singular(count("document")+count("attachment"),"документ","документа","документов")+" и "+
      count("dossier")+" досье." :
      "В этой сессии открыто: "+evidence.mail.size+" "+singular(evidence.mail.size,"письмо","письма","писем")+", "+
      evidence.documents.size+" "+singular(evidence.documents.size,"документ","документа","документов")+" и "+
      evidence.dossiers.size+" досье. Журнал прошлых посещений пока не загружен.";
    const recent=evidence.lastTitle || archived[0]?.title || "";
    const theories=memory?.theories?.length||0;
    return (visited.length?"Ты посещал разделы: "+visited.join(", ")+". ":"Основные разделы ещё не открывались. ")+
      tally+" Непрочитанных доступных писем: "+(ctx.unread||0)+". "+
      (recent?"Последний отмеченный материал — «"+recent+"». ":"")+
      (theories?"В блокноте сохранено "+theories+" "+singular(theories,"версия","версии","версий")+". ":"")+
      "Открытие материала не означает, что он прочитан полностью.";
  }
  function topicFor(q,app) {
    if (/почт|письм|отправител/.test(q))return "mail";
    if (/поиск|фамил|имя|досье|персон/.test(q))return "search";
    if (/новост|газет|публикац/.test(q))return "news";
    if (/материал|документ|архив|вложен|файл/.test(q))return "materials";
    return app==="mail-window"?"mail":app==="search-window"?"search":app==="materials-window"?"materials":app==="news-window"?"news":"investigation";
  }
  const banks={
    mail:[
      "В открытом письме проверь отправителя и точное время. Чем это подтверждается?",
      "Сопоставь содержание письма с вложением, если оно есть. Где факт, а где чьё-то утверждение?",
      "Ищи второй независимый источник с той же датой или именем. Есть расхождения?"
    ],
    search:[
      "Поиск работает по имени И фамилии человека. Найди их в уже доступных письмах или новостях.",
      "Введи имя в первое поле, фамилию — во второе; отчество не требуется.",
      "Если досье не найдено, проверь написание и вернись к прочитанным материалам: возможно, у тебя ещё нет полного имени."
    ],
    news:[
      "Проверь дату публикации: она не всегда совпадает с датой события.",
      "Поищи в уже прочитанных новостях упоминания людей или места, встречавшиеся в документах.",
      "Сверь опубликованное описание с другим доступным источником. Чего газета не могла знать наверняка?"
    ],
    materials:[
      "Возьми последний открытый документ. Кто его составил и с какой целью?",
      "Отдели наблюдения от предположений автора. Обе категории важны, но не равны.",
      "Найди второй источник, который подтвердит или опровергнет одну конкретную запись."
    ],
    investigation:[
      "Выбери один проверенный факт, а не предположение о виновнике.",
      "Составь короткую хронологию из дат открытых материалов. Различай дату события и дату документа.",
      "Сопоставь два независимых свидетельства и ищи не объяснённое ими противоречие."
    ]
  };
  function hint(ctx,q) {
    const topic=/^(?:а )?(?:еще|еще одну|еще подсказку|следующую подсказку|другую подсказку|давай дальше)$/.test(q)&&hints.topic
      ? hints.topic : topicFor(q,ctx.app);
    if(hints.topic!==topic){hints.topic=topic;hints.level=0;}
    hints.level=Math.min(3,hints.level+1);
    const opened=window.iterumGhostEvidenceDialogue?.opened?.()||[];
    let advice=banks[topic][hints.level-1];
    if((topic==="materials"||topic==="investigation")&&opened.length){
      if(hints.level===1){
        advice="Начни с «"+opened[opened.length-1].title+"»: выпиши только то, что действительно утверждает документ, и его дату.";
      }else if(hints.level===2 && opened.length>=2){
        const pair=opened.slice(-2);
        advice="Сопоставь «"+pair[0].title+"» и «"+pair[1].title+"». Отмечай подтверждения и расхождения, но не угадывай мотив.";
      }else if(hints.level===3){
        advice="Составь хронологию дат из уже открытых документов. Для этого спроси «хронология». Затем проверь, что означает каждая дата.";
      }
    }
    return "Подсказка "+hints.level+"/3. "+advice+
      (hints.level===3?" Чтобы получить новые намёки, выбери другую тему.":"");
  }
  function navigate(ctx,q){
    const command=q.match(/^(?:открой|покажи|перейди (?:в|к)|зайди в) (почту|письма|новости|поиск|поиск данных|материалы|материалы дела|помощь)$/);
    if(!command)return null;
    const map={"почту":"mail-window","письма":"mail-window","новости":"news-window","поиск":"search-window","поиск данных":"search-window","материалы":"materials-window","материалы дела":"materials-window","помощь":"help-window"};
    const key=map[command[1]];
    if(!ctx.caseId)return "Сначала открой дело.";
    const button=[...document.querySelectorAll("[data-open-window]")].find(b=>b.dataset.openWindow===key && b.getClientRects().length);
    if(!button)return "Не вижу этот раздел на текущем рабочем столе.";
    button.click();
    return "Открыл «"+names[key]+"». "+(key==="search-window"?"Введи имя и фамилию человека в разные поля.":"Можешь осмотреть доступное содержимое.");
  }
  function answer(raw,ctx) {
    const q=normalize(raw);
    if(!q)return null;
    sync(ctx.caseId);
    const navigation=navigate(ctx,q);
    if(navigation)return navigation;
    if(/спойлер|скажи (кто|виновн|ответ|разгадк)|кто (убил|виноват)|раскрой (тайн|сюжет)|реши (дело|за меня)/.test(q))
      return "Готовую разгадку я не выдаю. Могу подсказать способ проверки уже известных фактов — скажи «дай подсказку».";
    if(/прогресс|где остановились|что я уже изуч|что я уже смотрел|что мы открывали|что я сделал|какие документы я открыл/.test(q))
      return progress(ctx)+" "+step(ctx);
    if(/^(?:а )?(?:еще|еще одну|еще подсказку|следующую подсказку|другую подсказку|давай дальше)$/.test(q)&&hints.topic)
      return hint(ctx,q);
    if(/подсказ|намек|застрял|не могу разобраться|не получается понять/.test(q))
      return hint(ctx,q);
    // Only the player's opened sources can be used to build a timeline
    // or locate a precise mention. No hidden-case data or online model.
    const investigativeAnswer=window.iterumGhostInvestigator?.answer(raw,ctx);
    if(investigativeAnswer)return investigativeAnswer;
    // Ground answers in text that the player personally opened. The separate
    // dialogue layer cannot access archive materials or hidden case documents.
    const contradictions = window.iterumGhostContradictions?.analyse(raw,ctx);
    if(contradictions) return contradictions;
    const evidenceAnswer = window.iterumGhostEvidenceDialogue?.respond(raw,ctx);
    if(evidenceAnswer) return evidenceAnswer;
    if(/что дальше|с чего начать|следующий шаг|куда идти|куда смотреть|как продолжить|что делать/.test(q))
      return step(ctx);
    if(/сколько (еще )?писем|непрочитанн|есть ли письма/.test(q))
      return ctx.caseId ? "В текущем деле "+ctx.unread+" непрочитанных "+singular(ctx.unread,"писем","писем","писем")+". "+step(ctx) : "Сначала выбери дело.";
    if(/что умеешь|что можешь/.test(q))
      return "Могу находить упоминания в открытых материалах, строить хронологию их дат, сравнивать две улики, помнить разговор, открывать разделы, напоминать прогресс и давать три уровня подсказок. Скрытые материалы мне недоступны.";
    if(/где я|какой раздел|что открыто/.test(q))
      return (names[ctx.app]?"Открыто приложение «"+names[ctx.app]+"». ":"Ты на рабочем столе. ")+step(ctx);
    if(/не (могу )?(найти|получается найти)|поиск не работает|ничего не находит/.test(q))
      return "Для «Поиска данных» нужны точные имя и фамилия в отдельных полях. По номеру, одному слову или только фамилии досье не найдётся.";
    if(/проверь (мою )?верси|я думаю что|мне кажется что|я подозреваю|моя теория/.test(q))
      return "Сформулируй проверку: какая открытая улика поддерживает твою версию, какая ей противоречит и что могло бы её опровергнуть? Я не выдумываю содержание документов и не знаю ответа заранее. "+step(ctx);
    if(/в какой последовательност|даты событий/.test(q))
      return "Составь временную линию: отдельно запиши дату события, дату документа и дату публикации. В случае несоответствий проверь первичный источник.";
    if(/почт|письм/.test(q))return "В «Почте» "+(ctx.unread>0?"есть непрочитанные сообщения ("+ctx.unread+"). ":"пока нет непрочитанных доступных сообщений. ")+"Проверь отправителя, дату и вложения.";
    if(/искать|поиск данных|досье|фамил/.test(q))return "«Поиск данных» ищет людей только по имени и фамилии — по одному ключевому слову он не работает.";
    if(/новост|газет/.test(q))return "Сопоставь даты публикаций и событий с открытыми документами. Газета сама по себе не доказывает версию.";
    if(/материал|документ|вложен/.test(q))return "Посмотри дату, автора и предмет последнего открытого материала. Что из этого подтверждается другим источником?";
    return null; // Existing humorous conversation remains active for casual messages.
  }
  function addActions() {
    const chat=document.getElementById("iterum-assistant-chat");
    const compose=document.getElementById("assistant-chat-compose");
    const input=document.getElementById("assistant-chat-input");
    if(!chat||!compose||!input||chat.querySelector(".iterum-assistant-quick-actions"))return;
    const row=document.createElement("div");
    row.className="iterum-assistant-quick-actions";
    row.setAttribute("aria-label","Быстрые вопросы помощнику");
    for(const [label,query] of [["Что дальше?","что дальше"],["Подсказка","дай подсказку"],["Обсудить улику","расскажи о последнем документе"],["Хронология","хронология"],["Мой прогресс","мой прогресс"],["Мои версии","мои версии"]]){
      const button=document.createElement("button");
      button.type="button";button.textContent=label;
      button.addEventListener("click",()=>{input.value=query;compose.requestSubmit();});
      row.append(button);
    }
    compose.before(row);
  }
  addActions();
  window.iterumGhostBrain={
    answer,step,progress,
    clear:()=>{evidence.caseId=null; evidence.mail.clear(); evidence.documents.clear(); evidence.dossiers.clear(); evidence.lastTitle="";evidence.lastKind="";hints.topic=null;hints.level=0;},
    debugCounts:()=>({mail:evidence.mail.size,documents:evidence.documents.size,dossiers:evidence.dossiers.size})
  };
})();
