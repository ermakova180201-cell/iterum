/* Explain verifiable disagreements between facts from records actually opened.
 * No global case knowledge, no hidden documents, no guesswork about guilt.
 */
(() => {
  "use strict";
  const norm=s=>String(s||"").replace(/ё/g,"е").toLocaleLowerCase("ru-RU");
  const fieldPatterns=[
    ["Дата ДТП", "crashDate",/(?:дата\s*(?:дтп|аварии|происшествия)|дтп\s+произошло)\s*[:—-]?\s*([0-3]?\d[./][01]?\d[./](?:20)?\d{2})/i],
    ["Время ДТП", "crashTime",/(?:время\s*(?:дтп|аварии|происшествия))\s*[:—-]?\s*([0-2]?\d:[0-5]\d)/i],
    ["Дата рождения", "birthDate",/(?:дата\s+рождения)\s*[:—-]?\s*([0-3]?\d[./][01]?\d[./](?:19|20)?\d{2})/i],
    ["Госномер", "plate",/(?:гос(?:ударственный)?[. ]?\s*номер|рег(?:истрационный)?[. ]?\s*знак|госномер)\s*[:—-]?\s*([АВЕКМНОРСТУХABEKMHOPCTYX]\s*\d{3}\s*[АВЕКМНОРСТУХABEKMHOPCTYX]{2}\s*\d{2,3})/i],
    ["VIN", "vin",/(?:\bVIN\b)\s*[:—-]?\s*([A-HJ-NPR-Z0-9]{17})/i],
    ["Номер заказ-наряда", "orderId",/(?:заказ[-\s]?наряд)\s*(?:№|N|номер)?\s*([А-ЯA-Z0-9-]{7,30})/i],
    ["Номер постановления", "fineId",/(?:постановление|по\s+делу)[^\n]{0,35}?(?:№|N|номер)\s*(\d{15,22})/i],
    ["Сумма к оплате", "total",/(?:итого\s*(?:к оплате)?|сумма\s+к\s+оплате)\s*[:—-]?\s*(\d{1,3}(?:[ \u00a0]?\d{3})*(?:[.,]\d{2})?)/i],
    ["Размер штрафа", "fineAmount",/(?:размер\s+штрафа|штраф\s+в\s+размере|назначен\s+штраф)\s*[:—-]?\s*(\d[\d \u00a0]*(?:[.,]\d{2})?)\s*(?:руб|₽)/i]
  ];
  function fields(record){
    const text=String(record.text||"")+" "+String(record.meta||"");
    const result={};
    for(const [label,key,regex] of fieldPatterns){
      const m=text.match(regex);
      if(m)result[key]={value:m[1].replace(/\s+/g," ").trim().toUpperCase(),label};
    }
    const names=(text.match(/(?:Романов\s+Илья|Илья\s+Романов|Андрей\s+[А-ЯЁ][а-яё]+|Вера\s+Романова)/gi)||[])
      .map(x=>norm(x));
    result.persons=[...new Set(names)];
    result.repairDone=/(?:ремонт(?:ные\s+работы)?\s+(?:выполнен|проведен)|произведен\s+ремонт|выполнен[аы]?\s+ремонтные\s+работы)/i.test(text);
    result.repairNotDone=/(?:ремонт(?:ные\s+работы)?\s+не\s+(?:выполнял|проводил)|ремонтные\s+работы\s+не\s+выполнял|ремонт\s+не\s+проводил)/i.test(text);
    return result;
  }
  function samePerson(a,b){
    return a.persons.some(person=>b.persons.includes(person));
  }
  function sameContext(a,b,subject){
    if(subject==="accident")return true; // both explicitly identify an accident
    if(subject==="person")return samePerson(a,b);
    if(subject==="order")return !!(a.orderId&&b.orderId&&a.orderId.value===b.orderId.value);
    if(subject==="fine")return !!(a.fineId&&b.fineId&&a.fineId.value===b.fineId.value);
    return false;
  }
  function compare(a,b,fa,fb){
    const alerts=[];
    const put=(label,key,context,qualifier)=>{
      if(!fa[key]||!fb[key]||fa[key].value===fb[key].value||!sameContext(fa,fb,context))return;
      alerts.push({label,values:[fa[key].value,fb[key].value],reason:qualifier});
    };
    put("Даты аварии","crashDate","accident",
      "В двух источниках названы разные даты ДТП. Уточни, идёт ли речь об одном событии.");
    if((!fa.crashDate||!fb.crashDate||fa.crashDate.value===fb.crashDate.value))
      put("Время аварии","crashTime","accident",
        "Время указано по-разному. Сверь часовой пояс, момент фиксации и способ определения времени.");
    put("Даты рождения","birthDate","person",
      "При одинаково названном человеке указаны разные даты рождения.");
    put("Регистрационные знаки","plate","order",
      "В документах с одним номером заказ-наряда разные номера машины. Проверь первичный учёт.");
    put("VIN","vin","order",
      "В документах по одному заказ-наряду различаются VIN автомобиля.");
    put("Итоговые суммы","total","order",
      "Суммы одного заказ-наряда различаются. Проверь, есть ли дополнительный счёт или исправление.");
    put("Размеры штрафа","fineAmount","fine",
      "Один номер постановления, но разные размеры штрафа.");
    if(sameContext(fa,fb,"order") &&
       ((fa.repairDone&&fb.repairNotDone)||(fb.repairDone&&fa.repairNotDone))){
      alerts.push({label:"Статус ремонта",values:[
        fa.repairDone?"Ремонт отмечен как выполненный":"Ремонт не выполнялся",
        fb.repairDone?"Ремонт отмечен как выполненный":"Ремонт не выполнялся"
      ],reason:"В сведениях об одном заказе расходится факт выполнения ремонта."});
    }
    return alerts.map(x=>({...x,a:a.title,b:b.title}));
  }
  function analyse(raw,ctx){
    if(!ctx?.caseId)return null;
    const q=norm(raw);
    if(!/(?:противореч|несостыков|не\s+сход|разные\s+(?:даты|время|суммы)|расхожден|не\s+совпад|проверь\s+логик|найди\s+ошибк)/.test(q))return null;
    const sources=window.iterumGhostEvidenceDialogue?.opened?.()||[];
    const opened=sources.filter(x=>x.text && x.text.length>=20).slice(-32);
    if(opened.length<2)return "Чтобы проверить противоречия, нужно открыть хотя бы два содержательных документа. Пока у меня недостаточно источников.";
    const detected=[];
    for(let i=0;i<opened.length;i++)for(let j=i+1;j<opened.length;j++){
      const a=opened[i],b=opened[j],factsA=fields(a),factsB=fields(b);
      for(const x of compare(a,b,factsA,factsB))detected.push(x);
    }
    if(!detected.length){
      return "В открытых текстах я пока не обнаружил прямых расхождений в сопоставимых полях (даты и время ДТП, идентификаторы, реквизиты одного заказа). "+
        "Это НЕ доказывает, что история непротиворечива. Разные даты штрафа и обслуживания машины сами по себе не ошибка. "+
        "Для более сложных противоречий нужно сравнивать смысл показаний и происхождение источников.";
    }
    return "Есть "+detected.length+" "+(detected.length===1?"расхождение":"расхождения")+" для проверки:\n"+
      detected.slice(0,5).map((x,i)=>
        (i+1)+". "+x.label+": в «"+x.a+"» — "+x.values[0]+
        ", в «"+x.b+"» — "+x.values[1]+". "+x.reason
      ).join("\n")+
      "\nЭто сигналы для проверки, а не доказательство чьей-либо вины.";
  }
  window.iterumGhostContradictions={analyse,fields,debugCompare:compare};
})();