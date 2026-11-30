/* ITERUM: smart, deterministic ghost regression checks. No external API. */
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {runInNewContext} from "node:vm";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");
const A="a".repeat(32), B="b".repeat(32);
function boot(){
  let current=A;
  const listeners=new Map();
  class CustomEvent{constructor(type,options={}){this.type=type;this.detail=options.detail;}}
  const doc={
    hidden:false,
    getElementById:()=>null,
    querySelectorAll:()=>[],
    addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,[]);listeners.get(name).push(fn);},
    dispatchEvent(evt){for(const fn of listeners.get(evt.type)||[])fn(evt);}
  };
  const win={iterumSelectedCaseId:()=>current};
  const globals={document:doc,window:win,CustomEvent,Date,console,Set,Map};
  for(const name of ["public/ghost-evidence-dialogue.js","public/ghost-contradictions.js",
    "public/ghost-investigator.js","public/ghost-intelligence.js"]){
    runInNewContext(read(name),globals,{filename:name});
  }
  return{
    win,doc,select:id=>{current=id;},
    open:(kind,id,title,text,extra={})=>doc.dispatchEvent(new CustomEvent("iterum:assistant-evidence-opened",{
      detail:{caseId:current,kind,id,title,text,...extra}
    })),
    ctx:()=>({caseId:current,app:"materials-window",
      openedApps:{"mail-window":1,"news-window":1,"search-window":1,"materials-window":1},unread:0}),
    ask:q=>win.iterumGhostBrain.answer(q,{caseId:current,app:"materials-window",
      openedApps:{"mail-window":1,"news-window":1,"search-window":1,"materials-window":1},unread:0})
  };
}
test("chronology is sorted and excludes impossible dates",()=>{
  const t=boot();
  t.open("document","r1","Справка","Дата нарушения: 12.02.2025. Нет события 31.02.2025.");
  t.open("document","r2","Протокол","Дата ДТП: 28.05.2025. Время ДТП: 19:20.");
  const answer=t.ask("Составь хронологию");
  assert.match(answer,/12\.02\.2025/);
  assert.match(answer,/28\.05\.2025/);
  assert.doesNotMatch(answer,/31\.02\.2025/);
  assert.ok(answer.indexOf("12.02.2025")<answer.indexOf("28.05.2025"));
  assert.match(answer,/не доказанная последовательность|НЕ доказан|упоминан/);
});

test("document mention search cites only opened material",()=>{
  const t=boot();
  t.open("document","r1","Справка сервиса","Проверяли тормоза 18.04.2025.");
  t.open("document","r2","Письмо","Увидимся завтра.");
  const answer=t.ask("Где упоминаются тормоза?");
  assert.match(answer,/Справка сервиса/);
  assert.doesNotMatch(answer,/Письмо/);
  assert.match(t.ask("Где упоминается паспорт?"),/не нашёл/);
});

test("natural follow-ups stick with the last opened text",()=>{
  const t=boot();
  t.open("document","r1","Справка","Сотрудник Иван выдал справку 14.05.2025.");
  t.open("document","r2","Протокол","Установлено время ДТП: 19:20. Романов Илья.");
  assert.match(t.ask("Что известно о протоколе?"),/Протокол/);
  assert.match(t.ask("а что это значит?"),/Протокол/);
  assert.equal(t.ask("Почему ты грустишь?"),null);
  assert.equal(t.ask("Сколько тебе лет?"),null);
});

test("compare them picks two opened sources without making up facts",()=>{
  const t=boot();
  t.open("document","r1","Первый протокол","Время ДТП: 19:20. Дата ДТП: 28.05.2025.");
  t.open("document","r2","Второй протокол","Время ДТП: 19:35. Дата ДТП: 28.05.2025.");
  const answer=t.ask("сравни их");
  assert.match(answer,/Первый протокол/);
  assert.match(answer,/Второй протокол/);
  assert.match(answer,/не доказывает/);
});

test("next step and hints use names of opened sources without spoiling",()=>{
  const t=boot();
  t.open("document","r1","Справка сервиса","Дата обращения: 18.04.2025.");
  t.open("document","r2","Письмо свидетеля","Сообщение отправлено 28.05.2025.");
  const next=t.ask("Что дальше?");
  assert.match(next,/Справка сервиса/);
  assert.match(next,/Письмо свидетеля/);
  const a=t.ask("дай подсказку"),b=t.ask("ещё подсказку"),c=t.ask("а еще подсказку");
  assert.match(a,/Подсказка 1\/3/);
  assert.match(b,/Подсказка 2\/3/);
  assert.match(c,/Подсказка 3\/3/);
  assert.doesNotMatch(c,/центр подстроил|андрей подстроил/i);
});

test("switching cases never exposes previously opened source text",()=>{
  const t=boot();
  t.open("document","r1","Личное письмо","Сведения доступны в личном деле. Дата 28.05.2025.");
  assert.match(t.ask("хронология"),/28\.05\.2025/);
  t.select(B);
  assert.doesNotMatch(t.ask("хронология"),/Личное письмо|28\.05\.2025/);
  assert.equal(t.win.iterumGhostEvidenceDialogue.opened().length,0);
  t.win.iterumGhostEvidenceDialogue.clear();
  t.select(A);
  assert.equal(t.win.iterumGhostEvidenceDialogue.opened().length,0);
});

test("the smarter assistant does not include any AI service",()=>{
  const html=read("public/index.html");
  assert.match(html,/\/ghost-investigator\.js\?v=1/);
  assert.doesNotMatch(html,/ghost-cloud-ai|ghost-local-ai|\.gguf|iterumGhostCloudAI/);
  const code=read("public/ghost-investigator.js");
  assert.doesNotMatch(code,/fetch\s*\(|https?:\/\//);
});
