/* Copy the browser inference engine into same-origin Cloudflare assets.
 * Keeps the Russian version of ITERUM independent from public JS CDNs.
 * The 491 MB model is NOT included: Cloudflare assets reject files >25 MiB.
 */
import {cp,copyFile,mkdir,readdir,rm,stat} from "node:fs/promises";
import {join,resolve} from "node:path";
const root=resolve(import.meta.dirname,"..");
const vendor=join(root,"public","vendor");
const source=join(root,"node_modules","@wllama","wllama","esm");
const wasm=join(source,"wasm","wllama.wasm");
const compat=join(root,"node_modules","@wllama","wllama-compat","wasm","wllama.wasm");
const maxFile=25*1024*1024;
for(const item of [join(source,"index.js"),wasm,compat]){
  const size=(await stat(item)).size;
  if(!size || size>maxFile)throw Error("Некорректный размер движка ИИ: "+item+" ("+size+")");
}
await mkdir(vendor,{recursive:true});
await rm(join(vendor,"wllama"),{recursive:true,force:true});
await cp(source,join(vendor,"wllama"),{recursive:true,filter:(p)=>!/\.(?:map|d\.ts|d\.cts)$/.test(p)});
await mkdir(join(vendor,"wllama-compat","wasm"),{recursive:true});
await copyFile(compat,join(vendor,"wllama-compat","wasm","wllama.wasm"));
console.log("ITERUM: локальные файлы движка привидения готовы к публикации.");
