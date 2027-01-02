export const LEADS=Object.freeze([1,5,10,15]);
export function planReminder({direction,departureMs,leadMinutes=5,atDeparture=false,now=Date.now()}){
 if(!["outbound","return"].includes(direction)||!Number.isSafeInteger(departureMs)||!Number.isSafeInteger(now)||!LEADS.includes(leadMinutes)||typeof atDeparture!=="boolean")throw new Error("INVALID_REMINDER");
 if(departureMs<=now)return [];
 const warning=departureMs-leadMinutes*60000;
 const events=[];
 if(warning>now)events.push({direction,kind:"warning",at:warning});
 if(atDeparture)events.push({direction,kind:"departure",at:departureMs});
 return events;
}
