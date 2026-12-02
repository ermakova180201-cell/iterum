/* ITERUM: fictional in-workstation installer and archived ATLAS file viewer.
 * No downloads, executable files, real device permissions or outside requests.
 */
(() => {
  "use strict";
  const INSTALL_TITLE="Доступ к архиву ATLAS";
  const icon=document.getElementById("atlas-program-icon");
  const list=document.getElementById("atlas-program-list");
  const reader=document.getElementById("atlas-program-reader");
  const adminCase=document.getElementById("atlas-admin-case");
  const adminMessage=document.getElementById("atlas-admin-message");
  const adminFiles=document.getElementById("atlas-admin-files");
  const adminForm=document.getElementById("atlas-admin-form");
  const setupOverlay=document.getElementById("atlas-install-overlay");
  const setupStage=document.getElementById("atlas-install-stage");
  const setupPercent=document.getElementById("atlas-install-percent");
  const setupProgress=document.getElementById("atlas-install-progress");
  const setupFill=document.getElementById("atlas-install-progress-fill");
  const setupDetail=document.getElementById("atlas-install-detail");
  const setupConsoleState=document.getElementById("atlas-install-console-state");
  const setupLog=document.getElementById("atlas-install-log");
  const setupFooterStatus=document.getElementById("atlas-install-footer-status");
  const setupDismiss=document.getElementById("atlas-install-dismiss");
  const setupRetry=document.getElementById("atlas-install-retry");
  const setupLaunch=document.getElementById("atlas-install-launch");
  let activeCase=null,requestVersion=0,adminLoaded=false;
  let installSession=null;
  const adminPreviewSentFor=new Set();
  const message=text=>{if(adminMessage)adminMessage.textContent=text;};
  const text=(tag,content,className="")=>{
    const el=document.createElement(tag);el.textContent=String(content||"");
    if(className)el.className=className;
    return el;
  };
  const button=(label,action)=>{
    const el=document.createElement("button");el.type="button";el.textContent=label;
    el.addEventListener("click",action);return el;
  };
  async function api(url,options){
    const res=await fetch(url,{credentials:"same-origin",...options});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(data.error||"Не удалось получить данные.");
    return data;
  }
  const jsonOptions=(method,payload)=>({
    method,headers:{"content-type":"application/json"},body:JSON.stringify(payload)
  });
  const isInstallLetter=item=>item?.material_type==="email"&&item.title===INSTALL_TITLE&&
    (!item.is_preview||item.is_admin_test_letter===1);
  async function refresh(caseId){
    const version=++requestVersion;
    activeCase=caseId||null;
    if(icon)icon.hidden=true;
    if(!caseId)return;
    try{
      const data=await api("/api/player/atlas/status?caseId="+encodeURIComponent(caseId));
      if(version!==requestVersion||window.iterumSelectedCaseId?.()!==caseId)return;
      if(icon)icon.hidden=!data.installed;
    }catch{if(version===requestVersion&&icon)icon.hidden=true;}
  }
  function showFile(file){
    if(!reader)return;
    reader.replaceChildren();
    const isDraft=file.is_published!==1&&file.is_published!==true;
    reader.append(
      text("span",file.file_code,"atlas-reader-code"),
      text("h3",file.title),
      text("p",file.classification,"atlas-reader-classification")
    );
    if(file.is_sample){
      reader.append(text("p","ОБРАЗЕЦ — ЕЩЁ НЕ ДОБАВЛЕН В ДЕЛО","atlas-reader-preview"));
    }else if(isDraft){
      reader.append(text("p","ЧЕРНОВИК — ПРЕДПРОСМОТР АДМИНИСТРАТОРА","atlas-reader-preview"));
    }
    if(file.summary)reader.append(text("p",file.summary,"atlas-reader-summary"));
    const paper=text("div",file.content||"Содержимое этой записи отсутствует.","atlas-reader-paper");
    reader.append(paper,text("p","Копия архивного документа. Сопоставьте сведения с другими источниками.","atlas-reader-caution"));
    if(!isDraft && window.iterumSelectedCaseId?.()){
      // The ghost can discuss this source only after the actual player opens
      // its published text, never from an admin-only draft preview.
      document.dispatchEvent(new CustomEvent("iterum:assistant-evidence-opened",{
        detail:{
          caseId:window.iterumSelectedCaseId(),kind:"document",
          id:"atlas:"+file.file_code,title:file.title,
          text:file.content||"",meta:"Копия служебного архива ATLAS; "+file.classification
        }
      }));
    }
  }
  async function open(){
    const caseId=window.iterumSelectedCaseId?.();
    if(!caseId||caseId!==activeCase)return;
    if(list)list.replaceChildren(text("p","Загрузка каталога…"));
    if(reader)reader.replaceChildren(text("p","Выбери запись слева.","atlas-program-placeholder"));
    try{
      const result=await api("/api/player/atlas/files?caseId="+encodeURIComponent(caseId));
      if(caseId!==activeCase||window.iterumSelectedCaseId?.()!==caseId)return;
      list.replaceChildren();
      if(result.canImport && result.sampleCount>0){
        const notice=document.createElement("section");
        notice.className="atlas-import-banner";
        notice.append(text("strong","ЧЕТЫРЕ ФАЙЛА ATLAS ГОТОВЫ К ДОБАВЛЕНИЮ"),
          text("p","Ниже — образцы только для администратора. Их ещё нет в базе выбранного дела. Добавь их одним нажатием, чтобы сохранить как черновики."));
        const importBtn=button("ДОБАВИТЬ 4 ФАЙЛА В ЭТО ДЕЛО",async()=>{
          if(importBtn.disabled)return;
          if(!window.confirm("Добавить четыре документа ATLAS в открытое дело как неопубликованные черновики?"))return;
          importBtn.disabled=true;
          importBtn.textContent="ДОБАВЛЯЕМ ДОКУМЕНТЫ…";
          try{
            const info=await api("/api/admin/atlas/starter-files",
              jsonOptions("POST",{caseId}));
            if(window.iterumSelectedCaseId?.()!==caseId)return;
            await open();
            if(reader && info.added>0){
              const confirm=text("p","Сохранено в деле: "+info.added+
                " файл(а). Они видны только администратору, пока не опубликованы.",
                "atlas-import-success");
              reader.prepend(confirm);
            }
          }catch(error){
            if(window.iterumSelectedCaseId?.()===caseId){
              importBtn.disabled=false;
              importBtn.textContent="ПОПРОБОВАТЬ ЕЩЁ РАЗ";
              notice.append(text("p",error.message||"Не удалось сохранить записи.",
                "atlas-program-error"));
            }
          }
        });
        importBtn.className="atlas-import-button";
        notice.append(importBtn);
        list.append(notice);
      }
      if(!result.files?.length){
        list.append(text("p","В полученной копии пока нет доступных записей.","atlas-program-empty"));
        reader.replaceChildren(text("p","Записи станут доступны после их публикации в деле. Пока архив остаётся неполным.","atlas-program-placeholder"));
        return;
      }
      result.files.forEach((f,i)=>{
        const isDraft=f.is_published!==1&&f.is_published!==true;
        const label=f.is_sample?"[ОБРАЗЕЦ]  ":(isDraft?"[ЧЕРНОВИК]  ":"");
        const el=button(label+f.file_code+"  /  "+f.title,()=>{
          list.querySelectorAll("button").forEach(b=>b.classList.remove("is-selected"));
          el.classList.add("is-selected");showFile(f);
        });
        el.className="atlas-program-file";
        el.append(text("small",f.classification));
        list.append(el);
        if(i===0){el.classList.add("is-selected");showFile(f);}
      });
    }catch(error){
      if(caseId===activeCase)list.replaceChildren(text("p",error.message,"atlas-program-error"));
    }
  }
  function appendInstallLog(line){
    if(!setupLog)return;
    const entry=text("div",line);
    setupLog.append(entry);
    while(setupLog.children.length>7)setupLog.firstElementChild.remove();
    setupLog.scrollTop=setupLog.scrollHeight;
  }
  function updateInstallStep(step){
    const percent=Math.max(0,Math.min(100,Number(step.progress)||0));
    setupStage.textContent=step.label;
    setupDetail.textContent=step.detail;
    setupPercent.textContent=percent+"%";
    setupFill.style.width=percent+"%";
    setupProgress.setAttribute("aria-valuenow",String(percent));
    if(step.log)appendInstallLog(step.log);
  }
  function installDelay(ms,signal){
    return new Promise((resolve,reject)=>{
      if(signal?.aborted)return reject(Object.assign(new Error("Установка прервана."),{name:"AbortError"}));
      let timer=null;
      function done(){
        signal?.removeEventListener("abort",abort);
        resolve();
      }
      function abort(){
        window.clearTimeout(timer);
        signal?.removeEventListener("abort",abort);
        reject(Object.assign(new Error("Установка прервана."),{name:"AbortError"}));
      }
      timer=window.setTimeout(done,ms);
      signal?.addEventListener("abort",abort,{once:true});
    });
  }
  function closeInstallDialog({force=false}={}){
    const session=installSession;
    if(session?.state==="pending"&&!force)return;
    if(session?.state==="pending")session.controller.abort();
    installSession=null;
    if(setupOverlay)setupOverlay.hidden=true;
    const target=session?.returnFocus;
    // After launching from a letter the mail window has closed. Avoid
    // moving keyboard focus back into that hidden application.
    if(target?.isConnected && !target.closest?.("[hidden]") && typeof target.focus==="function"){
      target.focus();
    }else{
      const desktop=document.querySelector(".desktop-area");
      if(desktop && typeof desktop.focus==="function"){
        if(!desktop.hasAttribute("tabindex"))desktop.setAttribute("tabindex","-1");
        desktop.focus();
      }
    }
  }
  function resetInstallDialog(){
    setupOverlay.hidden=false;
    setupOverlay.dataset.state="installing";
    setupDismiss.hidden=true;
    setupRetry.hidden=true;
    setupLaunch.hidden=true;
    setupConsoleState.textContent="СЕАНС АКТИВЕН";
    setupFooterStatus.textContent="Не закрывайте вкладку во время установки";
    setupLog.replaceChildren();
    updateInstallStep({progress:0,label:"Подготовка установки",
      detail:"Проверяем среду и разрешения доступа…",log:"[INIT] Запуск мастера установки…"});
    setupOverlay.focus();
  }
  function closeMailBeforeInstalling(){
    const mail=document.getElementById("mail-window");
    if(!mail||mail.hidden)return;
    // Use the workstation's existing close action: it also clears the
    // selected desktop shortcut and the running-app taskbar entry.
    const close=mail.querySelector('[data-close-window="mail-window"]');
    if(close)close.click();
    else{
      mail.hidden=true;
      document.querySelectorAll('[data-open-window="mail-window"]').forEach(shortcut=>{
        shortcut.classList.remove("is-selected");
      });
      document.getElementById("taskbar-running-apps")?.replaceChildren();
    }
  }
  async function installFromMail(caseId,letterId){
    if(!caseId||caseId!==window.iterumSelectedCaseId?.())throw Error("Сначала выбери дело.");
    if(!setupOverlay||!window.iterumAtlasInstallFlow)
      throw Error("Компонент установки не загрузился. Обнови страницу.");
    // Close the mail window before showing the installation wizard, even
    // when the application is already installed and will open directly.
    closeMailBeforeInstalling();
    if(installSession?.state==="pending"){
      if(installSession.caseId===caseId && installSession.letterId===letterId)
        return installSession.promise;
      throw Error("Другая установка уже выполняется.");
    }
    // Returning players open the already installed app without repeating the wizard.
    if(icon&&!icon.hidden){
      if(setupOverlay.hidden)icon.click();
      return {installed:true,alreadyInstalled:true};
    }
    const previous=installSession?.returnFocus;
    if(installSession)installSession.controller.abort();
    const session={caseId,letterId,returnFocus:previous||document.activeElement,
      controller:new AbortController(),state:"pending",promise:null};
    installSession=session;
    resetInstallDialog();
    session.promise=(async()=>{
      try{
        const result=await window.iterumAtlasInstallFlow.run({
          signal:session.controller.signal,
          sleep:installDelay,
          update:step=>{
            if(installSession===session && window.iterumSelectedCaseId?.()===caseId)updateInstallStep(step);
          },
          install:async()=>{
            const response=await api("/api/player/atlas/install",{
              ...jsonOptions("POST",{caseId,letterId}),
              signal:session.controller.signal
            });
            if(!response.installed)throw Error("Сервер отклонил установку.");
            // A second independent read verifies that access actually persists
            // before the progress bar is allowed to reach 100%.
            const status=await api("/api/player/atlas/status?caseId="+encodeURIComponent(caseId),{
              signal:session.controller.signal
            });
            if(!status.installed)throw Error("Сервер не подтвердил доступ к архиву.");
            return response;
          }
        });
        if(installSession!==session || window.iterumSelectedCaseId?.()!==caseId)
          throw Object.assign(new Error("Дело изменилось во время установки."),{name:"AbortError"});
        session.state="complete";
        if(icon)icon.hidden=false;
        setupOverlay.dataset.state="complete";
        setupConsoleState.textContent="ГОТОВО";
        setupFooterStatus.textContent="Установка выполнена в игровой системе ITERUM";
        setupDismiss.hidden=false;
        setupLaunch.hidden=false;
        setupLaunch.focus();
        document.querySelectorAll(".atlas-mail-install-link").forEach(link=>{
          link.textContent="УСТАНОВЛЕНО ✓ ОТКРЫТЬ ПРОГРАММУ";
        });
        return result;
      }catch(error){
        if(installSession!==session || session.controller.signal.aborted)throw error;
        session.state="error";
        setupOverlay.dataset.state="error";
        setupStage.textContent="Установка не завершена";
        setupDetail.textContent=String(error?.message||"Ошибка подключения к серверу ITERUM.");
        setupConsoleState.textContent="ОШИБКА";
        appendInstallLog("[ERROR] "+String(error?.message||"Ошибка соединения.").slice(0,180));
        setupFooterStatus.textContent="Программа не установлена. Проверь доступ и повтори.";
        setupDismiss.hidden=false;
        setupRetry.hidden=false;
        setupRetry.focus();
        throw error;
      }
    })();
    return session.promise;
  }
  setupDismiss?.addEventListener("click",()=>closeInstallDialog());
  setupRetry?.addEventListener("click",()=>{
    if(!installSession || installSession.state!=="error")return;
    const {caseId,letterId}=installSession;
    void installFromMail(caseId,letterId).catch(()=>{});
  });
  setupLaunch?.addEventListener("click",()=>{
    if(!installSession || installSession.state!=="complete")return;
    const sameCase=window.iterumSelectedCaseId?.()===installSession.caseId;
    closeInstallDialog();
    if(sameCase && icon&&!icon.hidden)icon.click();
  });
  setupOverlay?.addEventListener("keydown",event=>{
    if(event.key==="Escape"){
      if(installSession?.state==="pending"){event.preventDefault();return;}
      closeInstallDialog();
      return;
    }
    if(event.key!=="Tab" || !installSession)return;
    const actions=[setupRetry,setupLaunch,setupDismiss].filter(el=>el&&!el.hidden&&!el.disabled);
    if(!actions.length){event.preventDefault();setupOverlay.focus();return;}
    const current=actions.indexOf(document.activeElement);
    const next=event.shiftKey?(current<=0?actions.length-1:current-1)
      :(current<0||current===actions.length-1?0:current+1);
    event.preventDefault();
    actions[next].focus();
  });
  async function sendAdminTestLetter(caseId,{manual=false}={}){
    if(!caseId || document.getElementById("admin-panel")?.hidden!==false){
      if(manual)throw Error("Войди под администраторским аккаунтом и выбери дело.");
      return null;
    }
    if(!manual&&adminPreviewSentFor.has(caseId))return null;
    adminPreviewSentFor.add(caseId);
    try{
      const data=await api("/api/admin/atlas/test-letter",jsonOptions("POST",{caseId}));
      if(window.iterumSelectedCaseId?.()===caseId){
        document.dispatchEvent(new CustomEvent("iterum:admin-atlas-test-letter",{detail:{caseId}}));
      }
      return data;
    }catch(error){
      adminPreviewSentFor.delete(caseId);
      if(manual)throw error;
      console.warn("ITERUM: не удалось подготовить тестовое письмо",String(error?.message||"").slice(0,160));
      return null;
    }
  }
  document.addEventListener("iterum:case-selected",event=>{
    const caseId=event.detail?.caseId||null;
    if(installSession && installSession.caseId!==caseId)
      closeInstallDialog({force:true});
    void refresh(caseId);
    if(caseId)void sendAdminTestLetter(caseId);
  });
  window.addEventListener("pagehide",()=>{
    if(installSession)closeInstallDialog({force:true});
  });
  icon?.addEventListener("click",()=>{void open();});

  async function loadAdminCases(){
    const data=await api("/api/admin/overview");
    const previous=adminCase.value;
    adminCase.replaceChildren();
    const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Выберите дело";
    adminCase.append(placeholder);
    for(const c of data.cases||[]){
      const option=document.createElement("option");option.value=c.id;
      option.textContent=c.title+(c.status==="draft"?" (черновик)":"");
      adminCase.append(option);
    }
    adminCase.value=[...adminCase.options].some(o=>o.value===previous)?previous:"";
    if(!adminCase.value){
      const current=window.iterumSelectedCaseId?.();
      if([...adminCase.options].some(o=>o.value===current))adminCase.value=current;
      else if(adminCase.options.length===2)adminCase.selectedIndex=1;
    }
    adminLoaded=true;
  }
  async function loadAdminFiles(){
    if(!adminCase?.value){message("Сначала выбери дело.");return;}
    const caseId=adminCase.value;
    const data=await api("/api/admin/atlas/files?caseId="+encodeURIComponent(caseId));
    if(caseId!==adminCase.value)return;
    adminFiles.replaceChildren();
    if(!data.files.length){
      adminFiles.append(text("p","В этом деле пока нет записей ATLAS. Они не появятся у игроков до публикации."));return;
    }
    for(const f of data.files){
      const row=document.createElement("div");row.className="atlas-admin-file";
      row.append(text("strong",f.file_code+" — "+f.title),
        text("small",f.is_published?"ОПУБЛИКОВАН":"ЧЕРНОВИК"));
      row.append(text("p",f.summary||f.content.slice(0,170)));
      row.append(button(f.is_published?"Снять публикацию":"Опубликовать",async()=>{
        if(!f.is_published && !window.confirm("Этот файл станет доступен игрокам, установившим программу. Продолжить?"))return;
        try{
          await api("/api/admin/atlas/files/"+f.id,jsonOptions("PATCH",{isPublished:!f.is_published}));
          message("Статус файла обновлён.");await loadAdminFiles();
        }catch(error){message(error.message);}
      }));
      row.append(button("Удалить",async()=>{
        if(!window.confirm("Удалить файл из архива без возможности восстановления?"))return;
        try{
          await api("/api/admin/atlas/files/"+f.id,jsonOptions("DELETE",{}));
          message("Файл удалён.");await loadAdminFiles();
        }catch(error){message(error.message);}
      }));
      adminFiles.append(row);
    }
  }
  document.getElementById("atlas-admin-starters")?.addEventListener("click",async event=>{
    const control=event.currentTarget;
    if(!control||control.disabled)return;
    control.disabled=true;
    try{
      if(!adminLoaded)await loadAdminCases();
      const caseId=adminCase?.value||"";
      if(!caseId)throw Error("Сначала выбери дело, в котором происходит расследование Ильи.");
      const caseTitle=adminCase.selectedOptions?.[0]?.textContent||"выбранное дело";
      if(!window.confirm("Добавить четыре архивных файла ATLAS в дело «"+caseTitle+"»? Они сохранятся как черновики и будут видны в установленной программе только администратору."))return;
      const result=await api("/api/admin/atlas/starter-files",jsonOptions("POST",{caseId}));
      if(caseId!==adminCase.value)return;
      await loadAdminFiles();
      message("Файлы ATLAS готовы: добавлено "+result.added+
        ", уже существовало "+result.existing+
        ". Они видны в предпросмотре программы администратора. Для игроков понадобится отдельная публикация.");
    }catch(error){message("Не удалось добавить файлы: "+(error.message||"Неизвестная ошибка."));}
    finally{control.disabled=false;}
  });
  document.getElementById("atlas-admin-refresh")?.addEventListener("click",async()=>{
    try{if(!adminLoaded)await loadAdminCases();await loadAdminFiles();message("Архив ATLAS загружен.");}
    catch(error){message(error.message);}
  });
  adminCase?.addEventListener("change",()=>{void loadAdminFiles().catch(error=>message(error.message));});
  adminForm?.addEventListener("submit",async event=>{
    event.preventDefault();
    if(!adminCase.value){message("Сначала выбери дело.");return;}
    const data=Object.fromEntries(new FormData(adminForm).entries());
    try{
      await api("/api/admin/atlas/files",jsonOptions("POST",{caseId:adminCase.value,...data}));
      adminForm.reset();message("Запись сохранена как черновик, игрокам она пока недоступна.");
      await loadAdminFiles();
    }catch(error){message(error.message);}
  });
  document.getElementById("atlas-admin-send-test")?.addEventListener("click",async event=>{
    const control=event.currentTarget;
    if(!control||control.disabled)return;
    control.disabled=true;
    message("Создаём тестовое письмо только для твоего аккаунта…");
    try{
      if(!adminLoaded)await loadAdminCases();
      const caseId=adminCase.value;
      if(!caseId)throw Error("Выбери дело в поле выше и нажми кнопку снова.");
      const result=await sendAdminTestLetter(caseId,{manual:true});
      if(!result?.ok)throw Error("Не удалось создать письмо.");
      if(caseId===window.iterumSelectedCaseId?.()){
        message(result.created
          ?"Тестовое письмо создано. Открой «Почту» в этом деле — там появится «Доступ к архиву ATLAS»."
          :"Тестовое письмо уже существует. Открой «Почту» в выбранном деле.");
      }else{
        message("Тестовое письмо готово. Перейди в дело и открой «Почту» — оно доступно только администратору.");
      }
    }catch(error){
      message("Ошибка отправки: "+(error?.message||"Нет связи с сервером.")+
        " Убедись, что новая версия сайта опубликована.");
    }finally{
      control.disabled=false;
    }
  });
  document.getElementById("atlas-admin-draft")?.addEventListener("click",async()=>{
    if(!adminLoaded){try{await loadAdminCases();}catch(error){message(error.message);return;}}
    if(!adminCase.value){message("Сначала выбери дело.");return;}
    const body={
      caseId:adminCase.value,type:"email",title:INSTALL_TITLE,
      summary:"Позднее письмо с доступом к извлечённой копии служебного архива.",
      content:"Вы достаточно далеко продвинулись. Я сохранил часть файлов ATLAS в отдельной копии. На вашем рабочем столе появится просмотрщик после перехода по ссылке установки в этом письме. Это не подключение к действующей сети. Не все записи сохранились полностью. О том, кто я, поговорим позже.",
      senderName:"Анонимный заказчик",senderAddress:"unknown@relay.invalid",
      sentAt:"",releaseOrder:80,deliveryMode:"automatic",triggerMaterialId:null,
      deliveryDelaySeconds:null,isSearchable:false
    };
    try{
      await api("/api/admin/materials",jsonOptions("POST",body));
      message("Черновик письма создан. ОБЯЗАТЕЛЬНО открой его в разделе «Материалы», поставь «После прочтения материала», выбери триггер и задержку. Только потом публикуй.");
    }catch(error){message(error.message);}
  });
  window.iterumAtlasProgram={isInstallLetter,installFromMail,refresh,open,
    debug:()=>({caseId:activeCase,installed:icon?!icon.hidden:false})};
})();
