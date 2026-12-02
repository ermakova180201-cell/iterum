/* Fictional in-workstation installer flow. No operating-system installation
 * and no executable download. The actual authorization result gates 100%.
 */
(() => {
  "use strict";
  const stages=Object.freeze([
    {progress:6, duration:650, label:"Инициализация установщика", detail:"Загрузка параметров рабочего окружения…", log:"[BOOT] Запуск мастера установки"},
    {progress:14,duration:680, label:"Проверка источника", detail:"Проверка доступа по письму заказчика…", log:"[AUTH] Проверка разрешения на установку"},
    {progress:27,duration:830, label:"Подготовка компонентов", detail:"Формирование каталога приложения…", log:"[PKG] Подготовка пакета просмотра"},
    {progress:41,duration:780, label:"Развёртывание программы", detail:"Настройка экранов и обработчика архивных записей…", log:"[SYS] Развёртывание интерфейса"},
    {progress:56,duration:700, label:"Проверка целостности", detail:"Проверка структуры служебного архива…", log:"[CHK] Структура проверена"},
    {progress:72,duration:800, label:"Настройка рабочей станции", detail:"Связывание просмотрщика с делом…", log:"[SYNC] Привязка к текущему расследованию"},
    {progress:83,duration:650, label:"Регистрация приложения", detail:"Ожидание подтверждения сервера ITERUM…", log:"[AUTH] Ожидание подтверждения установки"}
  ]);
  const aborted=()=>Object.assign(new Error("Установка прервана."),{name:"AbortError"});
  async function run({install,update,sleep,signal}){
    if(typeof install!=="function"||typeof update!=="function"||typeof sleep!=="function")
      throw new TypeError("Недостаточно параметров установщика.");
    // Start the server request immediately, but do not claim success until
    // it confirms that the current player is allowed to install.
    const request=Promise.resolve().then(()=>install());
    let requestError=null;
    request.catch(error=>{requestError=error;});
    for(const step of stages){
      if(signal?.aborted)throw aborted();
      if(requestError)throw requestError;
      update(step);
      await sleep(step.duration,signal);
    }
    if(signal?.aborted)throw aborted();
    const response=await request;
    if(signal?.aborted)throw aborted();
    if(!response?.installed)throw new Error("Сервер не подтвердил установку.");
    const finalStages=[
      {progress:92,duration:560,label:"Создание ярлыка",detail:"Добавление приложения на рабочий стол ITERUM…",log:"[LINK] Создан ярлык «Слитые файлы»"},
      {progress:97,duration:400,label:"Завершение установки",detail:"Проверка доступности просмотрщика…",log:"[CHECK] Готовность к запуску"}
    ];
    for(const step of finalStages){
      if(signal?.aborted)throw aborted();
      update(step);
      await sleep(step.duration,signal);
    }
    if(signal?.aborted)throw aborted();
    update({progress:100,duration:0,label:"Установка завершена",detail:"Просмотрщик ATLAS готов к работе.",log:"[OK] Установка успешно завершена"});
    return response;
  }
  window.iterumAtlasInstallFlow={run,stages};
})();
