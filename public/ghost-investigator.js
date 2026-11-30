/* Local investigation tools. Only the player's already opened sources are read. */
(() => {
  "use strict";
  const evidence=()=>window.iterumGhostEvidenceDialogue?.opened?.()||[];
  const normal=s=>String(s||"").toLocaleLowerCase("ru-RU").replace(/ё/g,"е");
  const datePattern=/\b([0-3]?\d)[.\/]([01]?\d)[.\/](20\d{2}|19\d{2})\b/g;
  function chronology(ctx){
    if(!ctx?.caseId)return "Сначала выбери дело.";
    const rows=[],unique=new Set();
    for(const doc of evidence()){
      const text=String(doc.text||"").slice(0,12000);
      for(const match of text.matchAll(datePattern)){
        const day=+match[1],month=+match[2],year=+match[3];
        const d=new Date(Date.UTC(year,month-1,day));
        if(d.getUTCFullYear()!==year||d.getUTCMonth()!==month-1||d.getUTCDate()!==day)continue;
        const key=year+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");
        const id=String(doc.id)+":"+key;
        if(unique.has(id))continue;
        unique.add(id);
        const a=Math.max(0,match.index-28),b=Math.min(text.length,match.index+match[0].length+55);
        // Quote only the sentence around this date, not the next unrelated
        // sentence (which might even contain an invalid date).
        let quote=text.slice(a,b).replace(/\s+/g," ").trim();
        const dateEnd=match.index-a+match[0].length;
        const sentenceEnd=quote.indexOf(". ",dateEnd);
        if(sentenceEnd>=0)quote=quote.slice(0,sentenceEnd+1);
        rows.push({key,date:String(day).padStart(2,"0")+"."+String(month).padStart(2,"0")+"."+year,
          title:String(doc.title||"Материал").slice(0,110),
          quote:(a?"…":"")+quote+(b<text.length?"…":"")});
        if(rows.length>=70)break;
      }
    }
    if(!rows.length)return "В открытых текстах пока не нашёл проверяемых дат. Открой документ с текстом и спроси снова.";
    rows.sort((a,b)=>a.key.localeCompare(b.key)||a.title.localeCompare(b.title));
    return "Даты, упомянутые в уже открытых материалах:\n"+
      rows.slice(0,7).map((x,i)=>(i+1)+". "+x.date+" — «"+x.title+"»: "+x.quote).join("\n")+
      (rows.length>7?"\nИ ещё "+(rows.length-7)+" дат.":"")+
      "\nЭто упоминания, а не доказанная последовательность событий. Уточни смысл каждой даты.";
  }
  const common=new Set("где каких каком какое какие кто что есть меня тебе нам мне можно пожалуйста скажи покажи найди упоминается упоминаются упоминали встречается встречаются говорится написано указано именно слова слово документ документах материалах источниках это этот такая таких данной статье".split(" "));
  function mentions(raw,ctx){
    if(!ctx?.caseId)return "Сначала выбери дело.";
    const q=normal(raw);
    const exacts=q.match(/\b(?:[0-2]?\d:[0-5]\d|[0-3]?\d[.\/][01]?\d[.\/](?:19|20)\d{2})\b/g)||[];
    const words=(q.match(/[а-яa-z]{4,}/g)||[]).filter(w=>!common.has(w)&&
      !/^(?:упомин|встреча|докумен|источник|материал|напис|покаж|найди|говор)/.test(w))
      .map(w=>w.length>6?w.slice(0,-2):w);
    const terms=[...new Set([...exacts,...words])].slice(0,5);
    if(!terms.length)return "Укажи конкретное слово, имя или дату — проверю их в открытых материалах.";
    const hits=[];
    for(const doc of evidence()){
      const text=String(doc.text||"")+" "+String(doc.meta||"");
      const low=normal(text);
      const scores=terms.filter(t=>low.includes(t));
      if(!scores.length)continue;
      const at=low.indexOf(scores[0]);
      hits.push({title:String(doc.title||"Материал").slice(0,110),score:scores.length,
        quote:text.slice(Math.max(0,at-20),Math.min(text.length,at+105)).replace(/\s+/g," ").trim()});
    }
    hits.sort((a,b)=>b.score-a.score);
    if(!hits.length)return "В открытых текстах не нашёл упоминаний по этому запросу. Неизученные документы мне недоступны.";
    return "В открытых источниках нашлись упоминания:\n"+
      hits.slice(0,5).map((x,i)=>(i+1)+". «"+x.title+"»: «"+x.quote+"»").join("\n")+
      "\nСовпадение слов ещё не доказывает связь событий.";
  }
  function answer(raw,ctx){
    if(!ctx?.caseId)return null;
    const q=normal(raw);
    if(/хронолог|времен(?:ная|ную|ной) лини|даты по порядку|по порядку дат/.test(q))return chronology(ctx);
    if(/(?:где|в каких).*?(?:упомина|встреча|написан|говорит)|(?:найди|покажи) упоминан/.test(q))
      return mentions(raw,ctx);
    return null;
  }
  window.iterumGhostInvestigator={answer,chronology,mentions,clear:()=>{},
    debug:()=>({sourceCount:evidence().length})};
})();
