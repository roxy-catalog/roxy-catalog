const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const root='chrome-extension://test/';
const resources=new Set();
function read(url){
 const name=String(url).slice(root.length);
 assert.ok(String(url).startsWith(root)&&/^vendor\/[\w.-]+$/.test(name),String(url));
 resources.add(name);
 return fs.readFileSync(name);
}
const env={URL,Blob,File,setTimeout,clearTimeout,performance,console,Response,TextDecoder,TextEncoder,atob,btoa,queueMicrotask,
 fetch:async url=>new Response(read(url),{headers:{'Content-Type':String(url).endsWith('.wasm')?'application/wasm':'application/octet-stream'}})};
function create(obj){
 const ctx=vm.createContext({...env,...obj},{codeGeneration:{strings:false,wasm:true}});
 ctx.self=ctx;
 return ctx;
}
class Worker{
 constructor(url){
 const ctx=create({location:{href:url},WorkerGlobalScope:class {},postMessage:data=>queueMicrotask(()=>this.onmessage({data})),addEventListener:(name,fn)=>{if(name==='message')this.receive=fn},importScripts:url=>vm.runInContext(read(url).toString(),ctx)});
 vm.runInContext(read(url).toString(),ctx);
 }
 postMessage(data){queueMicrotask(()=>this.receive({data}))}
 terminate(){}
}
const main=create({Worker,location:{href:root+'popup.html'},chrome:{runtime:{getURL:n=>root+n}},createImageBitmap:async()=>({width:1,height:1,close(){}}),document:{createElement:()=>Object.assign(new Uint8Array(fs.readFileSync(process.argv[2])),{getContext:()=>({fillRect(){},drawImage(){}})})}});
main.window=main;
for(const f of ['vendor/tesseract.min.js','po-scan.js','po-reader.js'])vm.runInContext(fs.readFileSync(f,'utf8'),main);
(async()=>{
const timer=setTimeout(()=>{throw Error('OCR timeout')},30000);
const result=await main.readPOFile({name:'sample.png'},1);
console.log([...resources],result.note,result.body);
assert.ok(result.text.length);
clearTimeout(timer);
})();
