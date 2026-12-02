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
  let activeCase=null,requestVersion=0,adminLoaded=false;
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
    reader.append(
      text("span",file.file_code,"atlas-reader-code"),
      text("h3",file.title),
      text("p",file.classification,"atlas-reader-classification")
    );
    if(file.summary)reader.append(text("p",file.summary,"atlas-reader-summary"));
    const paper=text("div",file.content||"Содержимое этой записи отсутствует.","atlas-reader-paper");
    reader.append(paper,text("p","Копия архивного документа. Сопоставьте сведения с другими источниками.","atlas-reader-caution"));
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
      if(!result.files?.length){
        list.append(text("p","В полученной копии пока нет доступных записей.","atlas-program-empty"));
        reader.replaceChildren(text("p","Записи станут доступны после их публикации в деле. Пока архив остаётся неполным.","atlas-program-placeholder"));
        return;
      }
      result.files.forEach((f,i)=>{
        const el=button(f.file_code+"  /  "+f.title,()=>{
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
  async function installFromMail(caseId,letterId){
    if(!caseId||caseId!==window.iterumSelectedCaseId?.())throw Error("Сначала выбери дело.");
    const result=await api("/api/player/atlas/install",jsonOptions("POST",{caseId,letterId}));
    if(!result.installed)throw Error("Не удалось установить просмотрщик.");
    await refresh(caseId);
    if(caseId!==window.iterumSelectedCaseId?.())return;
    if(icon && !icon.hidden)icon.click();
  }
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
    void refresh(caseId);
    if(caseId)void sendAdminTestLetter(caseId);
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
