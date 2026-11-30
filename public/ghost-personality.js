/* Ghost personality: subtle varied reactions, never fabricated case facts.
 * Does not touch the 3D model, animations, emotion sprites or hidden clues.
 */
(() => {
  "use strict";
  let caseId=null, lastReaction=0, replyCounter=0;
  const reacted=new Set();
  const reactions={
    mail:[
      ["curious","Письмо пришло… интересно, о чём умолчал отправитель."],
      ["thinking","Слова — это хорошо. А дата и вложения ещё лучше."]
    ],
    document:[
      ["thinking","Хм… Давай не торопиться с выводами."],
      ["curious","У этой бумаги есть история. С чего начнём?"]
    ],
    dossier:[
      ["shy","Новые лица! Надеюсь, они не страшнее меня."],
      ["curious","Важнее всего то, что подтверждается документами."]
    ],
    attachment:[
      ["thinking","Вот бы у каждого документа была сноска «что здесь важно»…"],
      ["curious","Цифры любят порядок. Проверим, не разбежались ли?"]
    ],
    news:[
      ["happy","О, газетные новости! Любопытно…"],
      ["thinking","Газета рассказывает историю, но не всегда всю."]
    ]
  };
  const normalize=s=>String(s||"").toLocaleLowerCase("ru-RU").replace(/ё/g,"е");
  function reset(newCase){
    if(caseId===newCase)return;
    caseId=newCase;lastReaction=0;replyCounter=0;reacted.clear();
  }
  document.addEventListener("iterum:assistant-evidence-opened",event=>{
    const d=event.detail||{};
    const selected=window.iterumSelectedCaseId?.();
    if(!selected||d.caseId!==selected)return;
    reset(selected);
    const id=String(d.kind||"")+":"+String(d.id||"");
    if(reacted.has(id))return;
    reacted.add(id);
    if(document.hidden||Date.now()-lastReaction<80000)return;
    const chat=document.getElementById("iterum-assistant-chat");
    if(!chat?.hidden)return;
    const variants=reactions[d.kind]||reactions.document;
    const index=(reacted.size + selected.length)%variants.length;
    const [mood,phrase]=variants[index];
    lastReaction=Date.now();
    document.dispatchEvent(new CustomEvent("iterum:ghost-personality",{
      detail:{caseId:selected,mood,phrase}
    }));
  });
  function decorate(response,question){
    const text=String(response||"");
    const q=normalize(question);
    if(!text)return text;
    ++replyCounter;
    // Keep quotes, citations and source comparisons unaltered.
    if(text.includes("Из открытого источника") || text.includes("Сопоставим два открытых") ||
       text.includes("расхождения для проверки") || text.includes("Твои сохранённые версии"))
      return text;
    // A restrained, non-repeating character accent on occasional turns.
    if(replyCounter%5!==0)return text;
    if(/спасибо|благодар/.test(q))return "Всегда рад. Ну, почти всегда. "+text;
    if(/подсказ|сложно|запутал/.test(q))return "У меня есть одна призрачная мысль. "+text;
    if(/виноват|доказ|противореч/.test(q))return "Здесь я бы не спешил. "+text;
    if(/привет|вернул/.test(q))return "А вот и ты! "+text;
    return "Хм. "+text;
  }
  function mood(question,response){
    const q=normalize(question),r=normalize(response);
    if(/противореч|расхожден|не совпад|разные даты/.test(q))return /есть \d+/.test(r)?"surprised":"thinking";
    if(/ошибка|сломал|не работает/.test(q))return "grumpy";
    if(/верси|подозрев|винов|доказ|сравни|сопостав/.test(q))return "thinking";
    if(/подсказ|что дальше|когда|почему/.test(q))return "curious";
    if(/спасибо|привет|отлично|ура/.test(q))return "happy";
    return null;
  }
  function welcome(selected){
    reset(selected);
    const memory=window.iterumGhostMemory?.snapshot(selected);
    if(!memory?.loaded)return null;
    const clues=memory.entries.filter(x=>x.kind!=="theory");
    const theories=memory.theories.length;
    if(!clues.length&&!theories)return null;
    const last=clues[0];
    return "О, снова ты! Я помню "+clues.length+" открытых "+
      (clues.length===1?"материал":"материалов")+
      (last?" — последний был «"+last.title+"».":"")+
      (theories?" И "+theories+" "+(theories===1?"твою версию":"твои версии")+".":"")+
      " Продолжим расследование? Могу напомнить, где мы остановились.";
  }
  window.iterumGhostPersona={
    decorate,mood,welcome,
    clear:()=>{caseId=null;lastReaction=0;replyCounter=0;reacted.clear();},
    debug:()=>({caseId,reacted:reacted.size})
  };
})();