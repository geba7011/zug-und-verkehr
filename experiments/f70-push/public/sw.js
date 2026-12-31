self.addEventListener("push",event=>{let data={title:"F70",body:"Test-Erinnerung"};try{if(event.data)data=event.data.json();}catch{}event.waitUntil(self.registration.showNotification(data.title,{body:data.body,tag:"f70-test"}));});
self.addEventListener("notificationclick",event=>{event.notification.close();event.waitUntil(clients.openWindow("/"));});
