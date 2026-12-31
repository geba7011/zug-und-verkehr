const $=id=>document.getElementById(id);
const show=s=>$("status").textContent=s;
let busy=false;
async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){show(e.message);}finally{busy=false;}}
async function api(method,body){const r=await fetch("/api/reminder",{method,headers:{"Content-Type":"application/json","X-F70":"1"},body:body?JSON.stringify(body):undefined});if(!r.ok)throw Error("Serverfehler "+r.status);return r.json();}
async function registration(){if(!("serviceWorker" in navigator)||!("PushManager" in window))throw Error("Bitte als Home-Bildschirm-App öffnen.");await navigator.serviceWorker.register("/sw.js");return navigator.serviceWorker.ready;}
$("enable").onclick=()=>run(async()=>{if(!("Notification" in window))throw Error("Push nicht verfügbar");if(await Notification.requestPermission()!=="granted")throw Error("Keine Berechtigung");const reg=await registration();const r=await fetch("/api/key");if(!r.ok)throw Error("Schlüssel fehlt");const {key}=await r.json();const bytes=Uint8Array.from(atob(key.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(key.length/4)*4,"=")),c=>c.charCodeAt(0));if(!await reg.pushManager.getSubscription())await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});show("Push aktiviert");});
$("plan").onclick=()=>run(async()=>{const sub=await (await registration()).pushManager.getSubscription();if(!sub)throw Error("Zuerst Push aktivieren");const {at}=await api("POST",{subscription:sub.toJSON(),delay:Number($("delay").value)});show("Geplant: "+new Date(at).toLocaleTimeString());});
$("cancel").onclick=()=>run(async()=>{await api("DELETE");show("Erinnerung gelöscht");});
