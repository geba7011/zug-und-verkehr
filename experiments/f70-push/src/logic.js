export function delayMs(value) {
 if (![0,30,60,120,300].includes(value)) throw new Error("Invalid delay");
 return Math.max(1000,value*1000);
}
export function validSubscription(s) {
 try {
 const u=new URL(s.endpoint);
 return u.protocol==="https:" && !u.username && !u.password && !u.port &&
 (u.hostname==="web.push.apple.com" || u.hostname.endsWith(".push.apple.com")) &&
 /^[A-Za-z0-9_-]{87}$/.test(s.keys.p256dh) && /^[A-Za-z0-9_-]{22}$/.test(s.keys.auth);
 } catch {return false;}
}
