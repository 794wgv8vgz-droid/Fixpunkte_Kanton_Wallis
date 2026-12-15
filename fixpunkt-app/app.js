"use strict";
const $=id=>document.getElementById(id), say=s=>$("status").textContent=s;
const colors={unknown:"#2563eb",present:"#15803d",missing:"#c52222"};
const names={unknown:"Unkontrolliert",present:"Vorhanden",missing:"Nicht mehr vorhanden"};
let base=[],points=[],states=new Map(),active=new Set(),selected=null,role=null,db=null,gpsMarker=null;
let manifest=[],loaded=new Map(),loading=new Map(),imported=[],searchIndex=null;
const ident=p=>JSON.stringify([p.gemeinde,p.nummer]);
const revision=p=>JSON.stringify([p.gemeinde,p.nummer,Number(p.e).toFixed(3),Number(p.n).toFixed(3),p.h==null?"":Number(p.h).toFixed(3),String(p.code)]);
const state=p=>states.get(revision(p))||{status:"unknown",checked_at:null};
const map=L.map("map",{maxZoom:21,preferCanvas:true}).setView([46.28,7.85],10);
const tile=id=>L.tileLayer("https://wmts.geo.admin.ch/1.0.0/"+id+"/default/current/3857/{z}/{x}/{y}.jpeg",{maxNativeZoom:18,maxZoom:21,attribution:"© swisstopo"});
const sat=tile("ch.swisstopo.swissimage").addTo(map), land=tile("ch.swisstopo.pixelkarte-farbe");
const av=L.tileLayer.wms("https://wms.geo.admin.ch/",{layers:"ch.swisstopo-vd.amtliche-vermessung",format:"image/png",transparent:true,version:"1.3.0",opacity:.32,maxZoom:21,attribution:"© Amtliche Vermessung / swisstopo"}).addTo(map);
function background(useSat){if(useSat){map.removeLayer(land);sat.addTo(map);sat.bringToBack()}else{map.removeLayer(sat);land.addTo(map);land.bringToBack()}$("baseSat").setAttribute("aria-pressed",String(useSat));$("baseLand").setAttribute("aria-pressed",String(!useSat));}
$("baseSat").onclick=()=>background(true);$("baseLand").onclick=()=>background(false);
$("avToggle").onchange=()=>{$("avToggle").checked?av.addTo(map):map.removeLayer(av)};
$("closePoint").onclick=()=>{selected=null;$("panel").hidden=true;redraw()};
$("municipalitySearch").oninput=filterMunicipalities;
function filterMunicipalities(){const q=$("municipalitySearch").value.toLowerCase().trim();for(const label of $("municipalities").children)label.hidden=!label.textContent.toLowerCase().includes(q)}
av.on("tileerror",()=>{if(!role)say("Open Data AV momentan nicht verfügbar; Hintergrundkarte bleibt nutzbar.")});
const canvas=document.createElement("canvas");canvas.className="fp-overlay";map.getContainer().appendChild(canvas);
const ctx=canvas.getContext("2d");let visible=[],redrawPending=false;
function draw(){
  redrawPending=false;const size=map.getSize(),ratio=devicePixelRatio||1;
  canvas.width=size.x*ratio;canvas.height=size.y*ratio;canvas.style.width=size.x+"px";canvas.style.height=size.y+"px";canvas.style.left="0";canvas.style.top="0";ctx.scale(ratio,ratio);
  const bounds=map.getBounds().pad(.02),z=map.getZoom(),radius=z<10?2.8:z<13?4:5.5;
  visible=[];const groups={unknown:[],present:[],missing:[]};
  for(const name of active)for(const p of (byMunicipality.get(name)||[])){if(!bounds.contains([p.lat,p.lon]))continue;const s=state(p).status;if(s==="missing"&&$("hideMissing").checked)continue;const xy=map.latLngToContainerPoint([p.lat,p.lon]);groups[s].push([p,xy]);visible.push([p,xy]);}
  for(const s of ["unknown","present","missing"]){ctx.fillStyle=colors[s];ctx.strokeStyle="white";ctx.lineWidth=.8;ctx.beginPath();for(const [p,xy] of groups[s]){ctx.moveTo(xy.x+radius,xy.y);ctx.arc(xy.x,xy.y,radius,0,Math.PI*2);}ctx.fill();ctx.stroke();}
  if(selected&&active.has(selected.gemeinde)){const xy=map.latLngToContainerPoint([selected.lat,selected.lon]);ctx.beginPath();ctx.arc(xy.x,xy.y,11,0,Math.PI*2);ctx.strokeStyle="#111";ctx.lineWidth=2;ctx.stroke();}
  // Punktnummern erst im Detailmassstab, mit Kollisionsschutz.
  if(z>=17){
    ctx.font="600 12px Arial";ctx.textBaseline="middle";ctx.lineJoin="round";
    const occupied=new Set(), cell=18;
    const labelPoints=selected?[...visible].sort((a,b)=>(a[0]===selected?-1:0)-(b[0]===selected?-1:0)):visible;
    for(const [p,xy] of labelPoints){
      const text=p.nummer,x=xy.x+radius+4,y=xy.y-8,w=ctx.measureText(text).width;
      if(x<0||x+w>size.x||y<8||y>size.y-8)continue;
      const keys=[];
      for(let i=Math.floor((x-2)/cell);i<=Math.floor((x+w+2)/cell);i++)for(let j=Math.floor((y-8)/cell);j<=Math.floor((y+8)/cell);j++)keys.push(i+":"+j);
      if(keys.some(k=>occupied.has(k)))continue;
      keys.forEach(k=>occupied.add(k));ctx.strokeStyle="white";ctx.lineWidth=3.5;ctx.strokeText(text,x,y);ctx.fillStyle="#16232b";ctx.fillText(text,x,y);
    }
  }
  $("count").textContent=visible.length+" im Ausschnitt";
}
function redraw(){if(!redrawPending){redrawPending=true;requestAnimationFrame(draw)}}
map.on("move zoom resize",redraw);
map.on("click",ev=>{let nearest=null,best=14*14;for(const [p,xy] of visible){const d=(ev.containerPoint.x-xy.x)**2+(ev.containerPoint.y-xy.y)**2;if(d<best){best=d;nearest=p}}if(nearest)choose(nearest)});
function choose(p){selected=p;$("panel").hidden=false;$("pointTitle").textContent=p.nummer;const s=state(p);$("details").textContent=p.gemeinde.replace("_"," – ")+" · E "+p.e+" / N "+p.n+" · H "+(p.h??"–")+" · "+names[s.status]+(p.duplicate?" · ACHTUNG: Punktnummer mehrfach vorhanden, Koordinaten prüfen":"")+(s.checked_at?" · "+new Date(s.checked_at).toLocaleString("de-CH"):"");$("present").disabled=!role;$("missing").disabled=!role;$("reset").hidden=role!=="admin";redraw()}
let byMunicipality=new Map();
function rebuild(){
  base=[...loaded.values()].flat();
  const replacements=new Map(imported.map(p=>[ident(p),p]));
  const ambiguous=new Set(base.filter(p=>p.duplicate).map(ident));
  points=base.filter(p=>p.duplicate||!replacements.has(ident(p))).concat(imported.filter(p=>!ambiguous.has(ident(p))).map(project));
  byMunicipality=new Map();
  for(const p of points){if(!byMunicipality.has(p.gemeinde))byMunicipality.set(p.gemeinde,[]);byMunicipality.get(p.gemeinde).push(p)}
  redraw();
}
function namesOfMunicipalities(){return [...new Set([...manifest.map(m=>m.name),...imported.map(p=>p.gemeinde)])].sort()}
async function loadMunicipality(name){
  if(loaded.has(name))return;
  if(loading.has(name))return loading.get(name);
  const m=manifest.find(m=>m.name===name);
  if(!m){loaded.set(name,[]);rebuild();return}
  const task=(async()=>{const res=await fetch(m.path,{cache:"no-cache"});if(!res.ok)throw Error(name+": HTTP "+res.status);const rows=await res.json();loaded.set(name,rows);rebuild()})();
  loading.set(name,task);
  try{await task}finally{loading.delete(name)}
}
async function loadMany(list){for(let i=0;i<list.length;i+=6)await Promise.all(list.slice(i,i+6).map(loadMunicipality))}
async function activate(name,on){
  if(!on){active.delete(name);if(selected?.gemeinde===name){selected=null;$("panel").hidden=true}municipalities();return}
  active.add(name);municipalities();
  try{const task=loadMunicipality(name);municipalities();await task;municipalities()}catch(e){active.delete(name);municipalities();say("Gemeinde konnte nicht geladen werden: "+e.message)}
}
function municipalities(){
  const list=namesOfMunicipalities(),el=$("municipalities");el.replaceChildren();
  for(const name of list){const label=document.createElement("label"),b=document.createElement("input");b.type="checkbox";b.checked=active.has(name);b.onchange=()=>activate(name,b.checked);const m=manifest.find(m=>m.name===name);label.append(b,document.createTextNode(" "+name.replace("_"," – ")+(loading.has(name)?" · lädt …":m?" ("+m.count+")":"")));el.append(label)}
  const shown=$("activeMunicipalities");if(shown){shown.replaceChildren();for(const name of active){const label=document.createElement("label"),b=document.createElement("input");b.type="checkbox";b.checked=true;b.onchange=()=>activate(name,false);label.append(b,document.createTextNode(" "+name.replace("_"," – ")+(loading.has(name)?" · lädt …":"")));shown.append(label)}if(!active.size)shown.textContent="Keine Fixpunktgemeinden aktiviert."}
  filterMunicipalities();redraw();
}
$("all").onclick=async()=>{if(!confirm("Alle Gemeinden laden? Auf dem TDC oder Handy kann das länger dauern."))return;const list=namesOfMunicipalities();for(const n of list)active.add(n);municipalities();try{await loadMany(list)}catch(e){say(e.message)}municipalities()};
$("none").onclick=()=>{active.clear();selected=null;$("panel").hidden=true;municipalities()};$("hideMissing").onchange=redraw;
$("toggleFilters").onclick=()=>{$("filters").hidden=!$("filters").hidden;$("toggleFilters").setAttribute("aria-expanded",String(!$("filters").hidden));requestAnimationFrame(()=>map.invalidateSize())};$("print").onclick=()=>window.print();
$("gps").onclick=()=>{if(!navigator.geolocation)return say("GPS nicht verfügbar");navigator.geolocation.getCurrentPosition(p=>{const pos=[p.coords.latitude,p.coords.longitude];if(gpsMarker)gpsMarker.remove();gpsMarker=L.circleMarker(pos,{radius:8,color:"#fff",fillColor:"#0084ff",fillOpacity:1}).addTo(map).bindTooltip("Dein Standort");map.setView(pos,16)},e=>say("Standort nicht verfügbar. Bitte Standortzugriff im Browser erlauben: "+e.message),{enableHighAccuracy:true,timeout:15000})};
let searchSeq=0;
$("search").oninput=async()=>{
  const seq=++searchSeq,q=$("search").value.toLowerCase().trim(),el=$("results");el.replaceChildren();el.hidden=!q;if(!q)return;
  const addResult=(label,action)=>{const b=document.createElement("button");b.textContent=label;b.onclick=action;el.append(b)};
  try{
    const matching=namesOfMunicipalities().filter(n=>n.toLowerCase().includes(q));
    for(const name of matching.slice(0,20))addResult(name.replace("_"," – ")+" · Gemeinde öffnen",async()=>{await activate(name,true);const rows=byMunicipality.get(name)||[];if(rows.length)map.fitBounds(L.latLngBounds(rows.map(p=>[p.lat,p.lon])),{maxZoom:16});el.hidden=true});
    if(/^\d{5,}$/.test(q)){
      if(!searchIndex){el.textContent="Punktnummer wird gesucht …";const res=await fetch("suche.json",{cache:"no-cache"});if(!res.ok)throw Error("Suchindex nicht verfügbar");searchIndex=await res.json()}
      if(seq!==searchSeq)return;el.replaceChildren();
      const matched=searchIndex.filter(x=>x[0].startsWith(q));const ns=[...new Set(matched.map(x=>x[1]))].slice(0,12);
      await loadMany(ns);if(seq!==searchSeq)return;
      const found=points.filter(p=>p.nummer.startsWith(q));
      for(const p of found.slice(0,30))addResult(p.nummer+" · "+p.gemeinde+(p.duplicate?" · E "+p.e+" / N "+p.n:"")+" · "+names[state(p).status],async()=>{await activate(p.gemeinde,true);$("hideMissing").checked=false;map.setView([p.lat,p.lon],18);choose(p);el.hidden=true});
      if(found.length>30||new Set(matched.map(x=>x[1])).size>12){const t=document.createElement("p");t.textContent="Weitere Treffer – Punktnummer genauer eingeben.";el.append(t)}
    }
    if(!el.childElementCount)el.textContent="Keine Treffer";
  }catch(e){if(seq===searchSeq)el.textContent=e.message}
};
function project(p){const y=(Number(p.e)-2600000)/1e6,x=(Number(p.n)-1200000)/1e6;return {...p,lat:(16.9023892+3.238272*x-.270978*y*y-.002528*x*x-.0447*y*y*x-.0140*x*x*x)*100/36,lon:(2.6779094+4.728982*y+.791484*y*x+.1306*y*x*x-.0436*y*y*y)*100/36}}
async function allRows(table,order){let result=[];for(let from=0;;from+=500){let q=db.from(table).select("*");for(const k of order)q=q.order(k);const {data,error}=await q.range(from,from+499);if(error)throw error;result.push(...data);if(data.length<500)return result}}
async function refresh(){if(!role)return;const [imports,reports]=await Promise.all([allRows("fp_imports",["gemeinde","nummer"]),allRows("fp_state",["point_key"])]);imported=imports;states=new Map(reports.map(s=>[s.point_key,s]));rebuild();municipalities();if(selected){const p=points.find(p=>revision(p)===revision(selected))||points.find(p=>ident(p)===ident(selected)&&!p.duplicate);if(p)choose(p);else{selected=null;$("panel").hidden=true}}}
async function prepareExport(){say("Alle Gemeinden für Export laden …");await loadMany(manifest.map(m=>m.name));await refresh();}
function authUi(){const yes=!!role;$("account").textContent=yes?"Konto":"Anmelden";$("admin").hidden=role!=="admin";$("logout").hidden=!yes;$("loginForm").hidden=yes;$("notice").textContent=yes?"Gemeinsamer Kontrollstand · "+(role==="admin"?"Administration":"Mitarbeiter"):"Nur Ansicht – für Kontrollmeldungen anmelden.";if(selected)choose(selected)}
async function session(){const {data,error}=await db.auth.getUser();if(error||!data.user){role=null;states.clear();imported=[];rebuild();municipalities();authUi();return}const a=await db.from("fp_members").select("role").eq("user_id",data.user.id).maybeSingle();if(a.error)throw a.error;role=a.data?.role||null;if(!role){states.clear();imported=[];rebuild();municipalities();authUi();say("Dieses Konto ist noch nicht freigeschaltet.");return}await refresh();authUi();$("login").hidden=true;}
$("account").onclick=()=>{$("login").hidden=!$("login").hidden};
$("loginForm").onsubmit=async e=>{e.preventDefault();if(!db)return say("Datenbank noch nicht eingerichtet.");try{const {error}=await db.auth.signInWithPassword({email:$("email").value,password:$("password").value});if(error)throw error;$("password").value="";await session();say("")}catch(err){say(err.message)}};
$("logout").onclick=async()=>{await db.auth.signOut();await session();$("login").hidden=true;};
async function report(s){if(!db||!role||!selected)return;const p=selected;if(s==="missing"&&!confirm("Ist die Versicherung nachweislich nicht mehr vorhanden?"))return;for(const id of ["present","missing","reset"])$(id).disabled=true;try{const {error}=await db.rpc("fp_report",{p_key:revision(p),p_status:s});if(error)throw error;await refresh();say("Meldung gespeichert: "+p.nummer+" · "+names[s])}catch(err){say("Nicht gespeichert / bitte prüfen: "+err.message)}finally{if(selected)choose(selected);$("reset").disabled=false}}
$("present").onclick=()=>report("present");$("missing").onclick=()=>report("missing");$("reset").onclick=()=>report("unknown");
function download(name,content,type="text/plain"){const a=document.createElement("a"),u=URL.createObjectURL(new Blob([content],{type}));a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
function cell(v){let s=String(v??"");if(/^[=+@]/.test(s)||(/^-/ .test(s)&&!/^-[0-9.]+$/.test(s)))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
function csv(rows){return rows.map(row=>row.map(cell).join(",")).join("\r\n")}
function adminOnly(){if(role!=="admin"){say("Nur für Administratoren.");return false}return true}
$("export").onclick=async()=>{if(!adminOnly())return;try{await prepareExport();download("Fixpunkte_Alle.csv","\ufeff"+csv([["Gemeinde","Punktname","E_LV95","N_LV95","Hoehe","Code","Kontrollzustand","Kontrolldatum"],...points.map(p=>[p.gemeinde,p.nummer,p.e,p.n,p.h,p.code,names[state(p).status],state(p).checked_at])]),"text/csv;charset=utf-8")}catch(e){say(e.message)}};
$("civil").onclick=async()=>{if(!adminOnly())return;try{await prepareExport();const sorted=points.slice().sort((a,b)=>ident(a).localeCompare(ident(b)));let i=0;const files={unknown:[],present:[],missing:[]};for(const p of sorted){i++;if(p.h==null)continue;const s=state(p).status;files[s].push([i,p.e,p.n,p.h,"FP_"+p.nummer+"_"+p.code+"_"+s].join(","))}for(const s of Object.keys(files))download("Civil3D_PENZD_"+s+".txt",files[s].join("\r\n"));say("PENZD: separate Dateien je Zustand, Originalnummer in Beschreibung. Punkte ohne Höhe ausgelassen.")}catch(e){say(e.message)}};
$("dxf").onclick=async()=>{if(!adminOnly())return;try{await prepareExport();const layers={unknown:["FP_UNKONTROLLIERT",5],present:["FP_VORHANDEN",3],missing:["FP_NICHT_VORHANDEN",1]};const a=[];const put=(...v)=>a.push(...v);put(0,"SECTION",2,"HEADER",9,"$ACADVER",1,"AC1009",0,"ENDSEC",0,"SECTION",2,"TABLES",0,"TABLE",2,"LAYER",70,3);for(const [l,c] of Object.values(layers))put(0,"LAYER",2,l,70,0,62,c,6,"CONTINUOUS");put(0,"ENDTAB",0,"ENDSEC",0,"SECTION",2,"ENTITIES");for(const p of points){if(p.h==null)continue;const l=layers[state(p).status][0];put(0,"POINT",8,l,10,p.e,20,p.n,30,p.h,0,"TEXT",8,l,10,p.e,20,p.n,30,p.h,40,.5,1,p.nummer)}put(0,"ENDSEC",0,"EOF");download("Fixpunkte_Wallis.dxf",a.join("\r\n")+"\r\n");say("DXF: LV95, Punkte ohne Höhe ausgelassen; Höhenbezug vor Vermessung prüfen.")}catch(e){say(e.message)}};
$("history").onclick=async()=>{if(!adminOnly())return;try{const rows=await allRows("fp_history",["id"]);download("Kontrollverlauf.csv","\ufeff"+csv([["Gemeinde","Punktnummer","E","N","H","Code","Zustand","Datum","Mitarbeiter-ID"],...rows.map(r=>[...JSON.parse(r.point_key),names[r.status],r.checked_at,r.reported_by])]),"text/csv;charset=utf-8")}catch(e){say(e.message)}};
$("import").onclick=async()=>{if(!adminOnly())return;const files=[...$("files").files];if(!files.length)return say("Bitte TXT-Dateien wählen.");$("import").disabled=true;let saved=0;try{const rows=new Map();for(const f of files){const gemeinde=f.name.replace(/\.txt$/i,"");if(!/^[0-9]{4}_.+/.test(gemeinde)||gemeinde.length>150)throw Error("Dateiname muss mit Gemeindenummer_ beginnen: "+f.name);await loadMunicipality(gemeinde);let bytes=await f.arrayBuffer(),txt;try{txt=new TextDecoder("utf-8",{fatal:true}).decode(bytes)}catch{txt=new TextDecoder("windows-1252").decode(bytes)}for(const [i,line] of txt.split(/\r?\n/).entries()){if(!line.trim())continue;const a=line.split(",").map(x=>x.trim());const [nummer,e,n,h,code]=a;if(a.length!==5||!/^\d{1,30}$/.test(nummer)||!e||!n||!(Number(e)>=2400000&&Number(e)<=2900000&&Number(n)>=1000000&&Number(n)<=1400000)|| (h!==""&&!(Number(h)>=-1000&&Number(h)<=10000))||code.length>30)throw Error(f.name+" Zeile "+(i+1)+": ungültig");const p={gemeinde,nummer,e:Number(e),n:Number(n),h:h===""?null:Number(h),code};const k=ident(p);if(base.some(b=>b.duplicate&&ident(b)===k))throw Error("Mehrdeutige Originalpunktnummer – vor Import fachlich klären: "+k);if(rows.has(k))throw Error("Doppelter Punkt: "+k);rows.set(k,p)}}if(!rows.size)return say("Keine Punkte in den Dateien.");if(!confirm(rows.size+" Punkte importieren oder aktualisieren? Bestehende Punkte werden nicht gelöscht."))return;const list=[...rows.values()];for(let i=0;i<list.length;i+=250){const part=list.slice(i,i+250);const {error}=await db.from("fp_imports").upsert(part,{onConflict:"gemeinde,nummer"});if(error)throw error;saved+=part.length}await refresh();say(saved+" Punkte importiert. Neue oder geänderte Punkte sind unkontrolliert.")}catch(e){say("Import: "+saved+" gespeichert; "+e.message)}finally{$("import").disabled=false}};
async function init(){try{const res=await fetch("manifest.json",{cache:"no-cache"});if(!res.ok)throw Error("Gemeindeliste nicht verfügbar (HTTP "+res.status+"). Bitte Seite neu laden.");manifest=await res.json();municipalities();if(window.FP_CONFIG?.url&&window.FP_CONFIG?.key){db=supabase.createClient(FP_CONFIG.url,FP_CONFIG.key);await session();window.addEventListener("focus",()=>{if(role)refresh().catch(e=>say(e.message))});setInterval(()=>{if(role&&!document.hidden)refresh().catch(e=>say(e.message))},60000)}else{$("notice").textContent="Gemeinde auswählen, um Fixpunkte zu laden. Kontrollmeldungen noch nicht freigeschaltet."}redraw()}catch(e){$("notice").textContent="Fehler: "+e.message}}
init();
