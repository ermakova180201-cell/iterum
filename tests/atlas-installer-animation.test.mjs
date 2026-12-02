/* ITERUM: realistic installer animation, real server confirmation, and failure handling. */
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {runInNewContext,Script} from "node:vm";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=path=>readFileSync(join(root,path),"utf8");
function flow(){
  const context={window:{}};
  runInNewContext(read("public/atlas-install-flow.js"),context,{filename:"atlas-install-flow.js"});
  return context.window.iterumAtlasInstallFlow;
}

test("installation progresses in distinct phases and completes only after server confirmation",async()=>{
  const {run,stages}=flow();
  const updates=[],durations=[];
  const result=await run({
    install:async()=>({installed:true}),
    update:step=>updates.push({progress:step.progress,label:step.label,log:step.log}),
    sleep:async ms=>{durations.push(ms);}
  });
  assert.equal(result.installed,true);
  assert.ok(stages.length>=6);
  assert.deepEqual(updates.map(x=>x.progress),[6,14,27,41,56,72,83,92,97,100]);
  assert.ok(updates.every((x,i)=>i===0||x.progress>updates[i-1].progress));
  assert.match(updates[0].log,/BOOT/);
  assert.match(updates.at(-2).log,/CHECK/);
  assert.match(updates.at(-1).label,/завершена/);
  assert.ok(durations.every(x=>x>0));
});

test("failed server request stops the wizard before 100 percent",async()=>{
  const {run}=flow(),updates=[];
  await assert.rejects(run({
    install:async()=>{throw new Error("Сервер отклонил доступ.");},
    update:step=>updates.push(step.progress),
    sleep:async()=>{}
  }),/Сервер отклонил доступ/);
  assert.ok(updates.length>0);
  assert.ok(Math.max(...updates)<100);
});

test("missing affirmative server result never looks like a successful install",async()=>{
  const {run}=flow(),updates=[];
  await assert.rejects(run({
    install:async()=>({installed:false}),
    update:step=>updates.push(step.progress),
    sleep:async()=>{}
  }),/не подтвердил установку/);
  assert.ok(!updates.includes(100));
});

test("installer waits for pending authorization before final 100 percent",async()=>{
  const {run}=flow(),updates=[];
  let authorize;
  const authorization=new Promise(resolve=>{authorize=resolve;});
  const running=run({
    install:()=>authorization,
    update:step=>updates.push(step.progress),
    sleep:async()=>{}
  });
  for(let i=0;i<30;i++)await Promise.resolve();
  assert.ok(updates.includes(83));
  assert.equal(updates.at(-1),83);
  authorize({installed:true});
  await running;
  assert.equal(updates.at(-1),100);
});

test("aborting an installation prevents a complete progress state",async()=>{
  const {run}=flow(),updates=[];
  const controller=new AbortController();
  await assert.rejects(run({
    install:async()=>({installed:true}),
    update:step=>updates.push(step.progress),
    sleep:async()=>{
      if(updates.at(-1)===27)controller.abort();
    },
    signal:controller.signal
  }),{name:"AbortError"});
  assert.ok(!updates.includes(100));
});

test("UI displays actual percent, log, error/retry and launch controls",()=>{
  const html=read("public/index.html");
  assert.match(html,/id="atlas-install-overlay"/);
  assert.match(html,/aria-modal="true"/);
  assert.match(html,/id="atlas-install-progress" role="progressbar"/);
  assert.match(html,/id="atlas-install-percent"/);
  assert.match(html,/id="atlas-install-log"/);
  assert.match(html,/id="atlas-install-retry"/);
  assert.match(html,/id="atlas-install-launch"/);
  assert.match(html,/atlas-install-flow\.js\?v=1/);
  const css=read("public/atlas-program.css");
  assert.match(css,/@keyframes atlas-install-stripes/);
  assert.match(css,/@keyframes atlas-install-sweep/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css,/#atlas-install-overlay\[hidden\]/);
  const client=read("public/atlas-program.js");
  assert.match(client,/window\.iterumAtlasInstallFlow\.run/);
  assert.match(client,/status\?caseId=/);
  assert.match(client,/if\(!status\.installed\)throw/);
  assert.match(client,/setupOverlay\.dataset\.state="error"/);
  assert.match(client,/setupOverlay\.dataset\.state="complete"/);
  assert.match(client,/closeInstallDialog\(\{force:true\}\)/);
  assert.doesNotMatch(client,/https?:\/\/|\.exe|\.gguf/);
});


test("installer and archive frontend JavaScript parse without errors",()=>{
  assert.doesNotThrow(()=>new Script(read("public/atlas-install-flow.js")));
  assert.doesNotThrow(()=>new Script(read("public/atlas-program.js")));
});


test("install click closes the mail before opening an already installed ATLAS program",async()=>{
  const sequence=[];
  const CASE="a".repeat(32),LETTER="b".repeat(32);
  const closeButton={click(){sequence.push("mail-close");mail.hidden=true;}};
  const mail={hidden:false,querySelector:selector=>{
    assert.equal(selector,'[data-close-window="mail-window"]');
    return closeButton;
  }};
  const icon={
    hidden:false,
    addEventListener(){},
    click(){sequence.push("open-atlas");assert.equal(mail.hidden,true);}
  };
  const wizard={hidden:true,addEventListener(){}};
  const document={
    getElementById:id=>({
      "mail-window":mail,"atlas-program-icon":icon,"atlas-install-overlay":wizard
    })[id]||null,
    addEventListener(){},
    querySelectorAll:()=>[],
    querySelector:()=>null
  };
  const window={
    iterumSelectedCaseId:()=>CASE,
    iterumAtlasInstallFlow:{run:async()=>({installed:true})},
    addEventListener(){}
  };
  runInNewContext(read("public/atlas-program.js"),{document,window,console},{filename:"atlas-program.js"});
  const result=await window.iterumAtlasProgram.installFromMail(CASE,LETTER);
  assert.equal(result.installed,true);
  assert.equal(result.alreadyInstalled,true);
  assert.deepEqual(sequence,["mail-close","open-atlas"]);
});

test("installing via letter delegates mail closure to workstation window manager",()=>{
  const code=read("public/atlas-program.js");
  assert.match(code,/function closeMailBeforeInstalling\(\)/);
  assert.match(code,/const close=mail\.querySelector\('\[data-close-window="mail-window"\]'\)/);
  assert.match(code,/if\(close\)close\.click\(\)/);
  assert.match(code,/closeMailBeforeInstalling\(\);\s*if\(installSession\?\.state==="pending"\)/);
  assert.match(code,/if\(target\?\.isConnected && !target\.closest\?\.\("\[hidden\]"\)/);
  const html=read("public/index.html");
  assert.match(html,/data-close-window="mail-window"/);
  assert.match(html,/if \(closer\) \{/);
  assert.match(html,/if \(runningApps\) runningApps\.replaceChildren\(\)/);
});


test("first installation closes mail before setup begins and keeps it closed through launch",async()=>{
  const sequence=[],CASE="a".repeat(32),LETTER="b".repeat(32);
  const el=()=>({
    hidden:true,dataset:{},style:{},children:[],textContent:"",isConnected:true,
    addEventListener(name,handler){this.listeners??={};this.listeners[name]=handler;},
    replaceChildren(...children){this.children=[...children];},
    append(node){this.children.push(node);},
    focus(){},
    setAttribute(){},
    closest(){return null;}
  });
  const mail=el();mail.hidden=false;
  const close=el();
  close.click=()=>{sequence.push("close-mail");mail.hidden=true;};
  mail.querySelector=()=>close;
  const icon=el();
  icon.click=()=>{assert.equal(mail.hidden,true);sequence.push("open-program");};
  const items={};
  for(const name of ["atlas-install-overlay","atlas-install-stage","atlas-install-percent",
    "atlas-install-progress","atlas-install-progress-fill","atlas-install-detail",
    "atlas-install-console-state","atlas-install-log","atlas-install-footer-status",
    "atlas-install-dismiss","atlas-install-retry","atlas-install-launch"]){
    items[name]=el();
  }
  items["atlas-install-overlay"].hidden=true;
  const document={
    activeElement:el(),
    getElementById:name=>name==="mail-window"?mail:
      name==="atlas-program-icon"?icon:items[name]||null,
    querySelectorAll:()=>[],
    querySelector:()=>null,
    createElement:()=>el(),
    addEventListener(){}
  };
  const window={
    iterumSelectedCaseId:()=>CASE,
    iterumAtlasInstallFlow:{run:async({install,update})=>{
      sequence.push("wizard-start");
      assert.equal(mail.hidden,true);
      update({progress:14,label:"Проверка",detail:"Тест",log:"[TEST] Проверка"});
      const result=await install();
      update({progress:100,label:"Готово",detail:"Тест",log:"[OK] Готово"});
      return result;
    }},
    addEventListener(){}
  };
  async function fetch(url){
    sequence.push(url.includes("/install")?"authorize-install":"verify-access");
    assert.equal(mail.hidden,true);
    return{ok:true,json:async()=>({installed:true})};
  }
  runInNewContext(read("public/atlas-program.js"),{window,document,fetch,AbortController,console},
    {filename:"atlas-program.js"});
  const result=await window.iterumAtlasProgram.installFromMail(CASE,LETTER);
  assert.equal(result.installed,true);
  assert.equal(icon.hidden,false);
  assert.equal(items["atlas-install-overlay"].hidden,false);
  assert.equal(items["atlas-install-launch"].hidden,false);
  assert.deepEqual(sequence,["close-mail","wizard-start","authorize-install","verify-access"]);
  items["atlas-install-launch"].listeners.click();
  assert.equal(items["atlas-install-overlay"].hidden,true);
  assert.equal(mail.hidden,true);
  assert.equal(sequence.at(-1),"open-program");
});
