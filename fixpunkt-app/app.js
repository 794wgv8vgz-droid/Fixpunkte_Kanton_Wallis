"use strict";
const $=id=>document.getElementById(id), say=s=>$("status").textContent=s;
const colors={unknown:"#2563eb",present:"#15803d",missing:"#c52222"};
const names={unknown:"Unkontrolliert",present:"Vorhanden",missing:"Nicht mehr vorhanden"};
let base=[],points=[],states=new Map(),active=new Set(),selected=null,role=null,db=null,gpsMarker=null;
let manifest=[],loaded=new Map(),loading=new Map(),imported=[],searchIndex=null;
const localMode=!(window.FP_CONFIG?.url&&window.FP_CONFIG?.key), localKey="fp-wallis-local-v1";
let sharedReady=false,refreshSeq=0,openReady=false;try{localStorage.removeItem("fp-wallis-company-code")}catch{}
function readLocal(){try{const rows=JSON.parse(localStorage.getItem(localKey)||"[]");return new Map(rows.filter(x=>Array.isArray(x)&&x.length===2&&["present","missing","unknown"].includes(x[1]?.status)))}catch(e){say("Lokale Kontrollmeldungen konnten nicht gelesen werden.");return new Map()}}
if(localMode)states=readLocal();
const ident=p=>JSON.stringify([p.gemeinde,p.nummer]);
const revision=p=>JSON.stringify([p.gemeinde,p.nummer,Number(p.e).toFixed(3),Number(p.n).toFixed(3),p.h==null?"":Number(p.h).toFixed(3),String(p.code)]);
const state=p=>states.get(revision(p))||{status:"unknown",checked_at:null};
// Native LV95 map: Leaflet's LatLng fields carry northing/easting in metres,
// not geographic degrees. No datum transformation is applied to survey points.
const matrixIds=[14,15,16,17,18,19,20,21,22,23,25,26,27,28];
const resolutions=[650,500,250,100,50,20,10,5,2.5,2,1,.5,.25,.1,.05,.025];
const scaleAt=z=>{const i=Math.max(0,Math.min(resolutions.length-2,Math.floor(z)));return 1/(resolutions[i]*Math.pow(resolutions[i+1]/resolutions[i],z-i))};
const zoomAt=scale=>{const res=1/scale;let i=0;while(i<resolutions.length-2&&res<resolutions[i+1])i++;return i+Math.log(res/resolutions[i])/Math.log(resolutions[i+1]/resolutions[i])};
const lv95=L.extend({},L.CRS.Simple,{
 code:"EPSG:2056",infinite:false,
 projection:{project:ll=>L.point(ll.lng,ll.lat),unproject:p=>L.latLng(p.y,p.x),bounds:L.bounds([2420000,1030000],[2900000,1350000])},
 transformation:new L.Transformation(1,-2420000,-1,1350000),
 scale:scaleAt,zoom:zoomAt
});
const xy95=p=>[Number(p.n),Number(p.e)];
const map=L.map("map",{crs:lv95,minZoom:0,maxZoom:15,zoomSnap:0,preferCanvas:true,zoomAnimation:true,fadeAnimation:true,zoomDelta:.5,wheelPxPerZoomLevel:100}).setView([1125000,2630000],3);
const SwissTile=L.TileLayer.extend({getTileUrl:function(coords){
 const matrix=matrixIds[coords.z];return "https://wmts.geo.admin.ch/1.0.0/"+this.options.layerId+"/default/current/2056/"+matrix+"/"+coords.x+"/"+coords.y+".jpeg";
}});
const tile=(id,maxNativeZoom)=>new SwissTile("",{layerId:id,maxNativeZoom,maxZoom:15,noWrap:true,updateWhenIdle:true,updateWhenZooming:false,keepBuffer:2,attribution:"© swisstopo"});
const sat=tile("ch.swisstopo.swissimage",13).setZIndex(2).addTo(map), land=tile("ch.swisstopo.pixelkarte-farbe",11).setZIndex(1);
const municipalityOpacity=new Map();
const av=L.tileLayer.wms("https://wms.geo.admin.ch/",{layers:"ch.swisstopo-vd.amtliche-vermessung",format:"image/png",transparent:true,version:"1.3.0",opacity:.32,maxZoom:15,crs:lv95,updateWhenIdle:true,updateWhenZooming:false,keepBuffer:1,tileSize:512,zIndex:3,attribution:"© Amtliche Vermessung / swisstopo"});
function syncAV(){const enabled=$("avToggle").checked;const show=enabled&&map.getZoom()>=7;if(show&&!map.hasLayer(av))av.addTo(map);if(!show&&map.hasLayer(av))map.removeLayer(av);$("avHint").textContent=enabled&&!show?"Aktiv · erscheint beim Hineinzoomen":"";}
map.on("zoomend",syncAV);syncAV();
function syncBase(){
 for(const [id,layer] of [["satToggle",sat],["landToggle",land]]){if($(id).checked&&!map.hasLayer(layer))layer.addTo(map);if(!$(id).checked&&map.hasLayer(layer))map.removeLayer(layer)}
}
$("satToggle").onchange=syncBase;$("landToggle").onchange=syncBase;
$("avToggle").onchange=syncAV;
for(const [id,layer] of [["satOpacity",sat],["landOpacity",land],["avOpacity",av],["pointOpacity",null]]){
 const el=$(id);el.oninput=()=>{$(id+"Value").textContent=el.value+" %";if(layer)layer.setOpacity(Number(el.value)/100);else redraw()};
}
$("closePoint").onclick=()=>{selected=null;$("panel").hidden=true;redraw()};
$("municipalitySearch").oninput=filterMunicipalities;
function filterMunicipalities(){const q=$("municipalitySearch").value.toLowerCase().trim();for(const label of $("municipalities").children)label.hidden=!label.textContent.toLowerCase().includes(q)}
av.on("tileerror",()=>{if(!role)say("Open Data AV momentan nicht verfügbar; Hintergrundkarte bleibt nutzbar.")});
const canvas=document.createElement("canvas");canvas.className="fp-overlay";map.getContainer().appendChild(canvas);
const ctx=canvas.getContext("2d");let visible=[],redrawPending=false,zoomAnimating=false,drawnCenter=null,drawnZoom=null;
function draw(){
  redrawPending=false;if(zoomAnimating)return;const size=map.getSize(),ratio=Math.min(devicePixelRatio||1,2);drawnCenter=map.getCenter();drawnZoom=map.getZoom();
  if(canvas.width!==Math.round(size.x*ratio)||canvas.height!==Math.round(size.y*ratio)){canvas.width=Math.round(size.x*ratio);canvas.height=Math.round(size.y*ratio);canvas.style.width=size.x+"px";canvas.style.height=size.y+"px";canvas.style.left="0";canvas.style.top="0"}ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,size.x,size.y);
  const bounds=map.getBounds().pad(.02),z=map.getZoom(),radius=4.5;const pointAlpha=Number($("pointOpacity").value)/100;
  visible=[];const groups=new Map();
  for(const name of active)for(const p of (byMunicipality.get(name)||[])){if(!bounds.contains(xy95(p))||pointAlpha*(municipalityOpacity.get(name)??1)<=0)continue;const s=state(p).status;if(s==="missing"&&$("hideMissing").checked)continue;const xy=map.latLngToContainerPoint(xy95(p));const alpha=pointAlpha*(municipalityOpacity.get(name)??1),key=s+":"+alpha;if(!groups.has(key))groups.set(key,{s,alpha,items:[]});groups.get(key).items.push([p,xy]);visible.push([p,xy]);}
  for(const {s,alpha,items} of groups.values()){ctx.globalAlpha=alpha;ctx.fillStyle=colors[s];ctx.strokeStyle="white";ctx.lineWidth=1.15;ctx.beginPath();for(const [p,xy] of items){ctx.moveTo(xy.x+radius,xy.y);ctx.arc(xy.x,xy.y,radius,0,Math.PI*2);}ctx.fill();ctx.stroke();}ctx.globalAlpha=1;
  if(selected&&active.has(selected.gemeinde)&&pointAlpha*(municipalityOpacity.get(selected.gemeinde)??1)>0&&!document.body.classList.contains("printMode")){const xy=map.latLngToContainerPoint(xy95(selected));ctx.beginPath();ctx.arc(xy.x,xy.y,11,0,Math.PI*2);ctx.strokeStyle="#111";ctx.lineWidth=2;ctx.stroke();}
  // Punktnummern erst im Detailmassstab, mit Kollisionsschutz.
  if(document.body.classList.contains("printMode")?$("printLabels").checked:z>=10){
    ctx.font="600 12px Arial";ctx.textBaseline="middle";ctx.lineJoin="round";
    const occupied=new Set(), cell=18;
    const labelPoints=selected?[...visible].sort((a,b)=>(a[0]===selected?-1:0)-(b[0]===selected?-1:0)):visible;
    for(const [p,xy] of labelPoints){
      const text=p.nummer,x=xy.x+radius+4,y=xy.y-8,w=ctx.measureText(text).width;
      if(x<0||x+w>size.x||y<8||y>size.y-8)continue;
      const keys=[];
      for(let i=Math.floor((x-2)/cell);i<=Math.floor((x+w+2)/cell);i++)for(let j=Math.floor((y-8)/cell);j<=Math.floor((y+8)/cell);j++)keys.push(i+":"+j);
      if(keys.some(k=>occupied.has(k)))continue;
      keys.forEach(k=>occupied.add(k));ctx.globalAlpha=pointAlpha*(municipalityOpacity.get(p.gemeinde)??1)*(document.body.classList.contains("printMode")?1:Math.min(1,Math.max(0,(z-10)*2)));ctx.strokeStyle="white";ctx.lineWidth=3.5;ctx.strokeText(text,x,y);ctx.fillStyle="#16232b";ctx.fillText(text,x,y);
    }
  }
  ctx.globalAlpha=1;
  $("count").textContent=visible.length+" im Ausschnitt";
}
function redraw(){if(!redrawPending){redrawPending=true;requestAnimationFrame(draw)}}
map.on("move zoom resize",redraw);
canvas.style.transformOrigin="0 0";
map.on("zoomanim",e=>{
 if(drawnCenter===null)return;
 zoomAnimating=true;
 const k=map.getZoomScale(e.zoom,drawnZoom),sz=map.getSize();
 const delta=map.project(drawnCenter,e.zoom).subtract(map.project(e.center,e.zoom));
 const x=delta.x+(1-k)*sz.x/2,y=delta.y+(1-k)*sz.y/2;
 canvas.style.transition="transform 250ms cubic-bezier(0,0,.25,1)";
 canvas.style.transform="translate("+x+"px,"+y+"px) scale("+k+")";
});
map.on("zoomend",()=>{zoomAnimating=false;canvas.style.transition="none";canvas.style.transform="none";draw()});
map.on("click",ev=>{let nearest=null,best=14*14;for(const [p,xy] of visible){const d=(ev.containerPoint.x-xy.x)**2+(ev.containerPoint.y-xy.y)**2;if(d<best){best=d;nearest=p}}if(nearest)choose(nearest)});
function choose(p){
  selected=p;$("panel").hidden=false;$("pointTitle").textContent=p.nummer;
  const st=state(p);$("pointMunicipality").textContent=p.gemeinde.replace("_"," – ");$("pointState").textContent=names[st.status];$("pointState").style.color=colors[st.status];
  $("details").replaceChildren();
  for(const [label,value] of [["Ost (LV95)",p.e],["Nord (LV95)",p.n],["Höhe",p.h==null?"–":p.h+" m"],["Punktcode",p.code],["Letzte Kontrolle",st.checked_at?new Date(st.checked_at).toLocaleString("de-CH"):"–"]]){
    const cell=document.createElement("div"),k=document.createElement("small"),v=document.createElement("strong");k.textContent=label;v.textContent=value;cell.append(k,v);$("details").append(cell);
  }
  $("duplicateWarning").hidden=!p.duplicate;
  $("present").disabled=!localMode&&!(sharedReady&&openReady);$("missing").disabled=!localMode&&!(sharedReady&&openReady);$("reset").hidden=!localMode&&!(sharedReady&&openReady);
  $("editHint").hidden=!localMode&&sharedReady&&openReady;$("editHint").textContent=localMode?"Meldungen werden nur auf diesem Gerät gespeichert.":sharedReady?"Passwortfreie Bearbeitung noch nicht freigeschaltet (SQL-Schritt fehlt).":"Datenbank noch nicht erreichbar. Keine Meldungen möglich.";$("editLogin").hidden=true;
  redraw();
}
$("editLogin").onclick=()=>{$("login").hidden=false;$("email").focus()};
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
  const task=(async()=>{const res=await fetch(m.path);if(!res.ok)throw Error(name+": HTTP "+res.status);const rows=await res.json();loaded.set(name,rows);rebuild()})();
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
  const shown=$("activeMunicipalities");if(shown){shown.replaceChildren();for(const name of active){const label=document.createElement("label"),b=document.createElement("input");b.type="checkbox";b.checked=true;b.onchange=()=>activate(name,false);label.append(b,document.createTextNode(" "+name.replace("_"," – ")+(loading.has(name)?" · lädt …":"")));shown.append(label)}if(!active.size)shown.textContent="Keine Fixpunktgemeinden aktiviert.";else for(const [i,label] of [...shown.children].entries()){const name=[...active][i];const row=document.createElement("div");row.className="municipalitySlider";const range=document.createElement("input"),value=document.createElement("small");range.type="range";range.min=0;range.max=100;range.value=Math.round((municipalityOpacity.get(name)??1)*100);range.setAttribute("aria-label","Deckkraft "+name);value.textContent=range.value+" %";range.oninput=()=>{municipalityOpacity.set(name,Number(range.value)/100);value.textContent=range.value+" %";redraw()};row.append(range,value);label.after(row)}}
  filterMunicipalities();redraw();
}
$("all").onclick=async()=>{if(!confirm("Alle Gemeinden laden? Auf dem TDC oder Handy kann das länger dauern."))return;const list=namesOfMunicipalities();for(const n of list)active.add(n);municipalities();try{await loadMany(list)}catch(e){say(e.message)}municipalities()};
$("none").onclick=()=>{active.clear();selected=null;$("panel").hidden=true;municipalities()};$("hideMissing").onchange=redraw;
$("toggleFilters").onclick=()=>{$("filters").hidden=!$("filters").hidden;$("toggleFilters").setAttribute("aria-expanded",String(!$("filters").hidden));requestAnimationFrame(()=>map.invalidateSize())};$("print").onclick=()=>openPrint();
L.control.scale({imperial:false,position:"bottomleft"}).addTo(map);
let savedPrintView=null,printPageStyle=null,printFrame=0;
const printFormats={A5:[148,210],A4:[210,297],A3:[297,420],A2:[420,594],A1:[594,841],A0:[841,1189]};
function selectedScale(){return Number($("printScale").value==="custom"?$("customScale").value:$("printScale").value)}
function syncPrintZoom(){
 const scale=selectedScale(),fixed=scale>=100&&scale<=1000000;
 for(const k of ["scrollWheelZoom","doubleClickZoom","touchZoom","boxZoom"]){if(map[k]){if(fixed)map[k].disable();else map[k].enable()}}
 const zoom=map.zoomControl?.getContainer();if(zoom)zoom.style.display=fixed?"none":"";
}
function printLayout(){
 if(!savedPrintView)return;
 const [short,long]=printFormats[$("paper").value]||printFormats.A4,landscape=$("orientation").value==="landscape";
 const margin=Number($("printMargin").value),plain=$("printLayout").value==="map";
 const w=(landscape?long:short)-2*margin-2,h=(landscape?short:long)-2*margin-(plain?12:37);
 $("printHeading").hidden=plain;$("printFooter").hidden=plain;$("legend").hidden=!$("printLegend").checked;
 $("printNorthArrow").hidden=!$("printNorth").checked;
 $("printTitleText").textContent=$("printTitle").value.trim()||"Fixpunktplan Wallis";
 $("printProjectText").textContent=$("printProject").value.trim();
 $("printSheetSize").textContent=$("paper").value+" · "+(landscape?"Querformat":"Hochformat")+" · "+w+" × "+h+" mm Kartenfläche";
 document.body.style.setProperty("--paper-width",w+"mm");document.body.style.setProperty("--map-height",h+"mm");
 if(!printPageStyle){printPageStyle=document.createElement("style");document.head.append(printPageStyle)}
 printPageStyle.textContent="@page {size: "+$("paper").value+" "+$("orientation").value+"; margin: "+margin+"mm;}";
 cancelAnimationFrame(printFrame);
 const center=map.getCenter();
 printFrame=requestAnimationFrame(()=>{if(!savedPrintView)return;map.invalidateSize({pan:false});const scale=selectedScale();let z=map.getZoom();if(scale>=100&&scale<=1000000){const resolution=scale*.0254/96;z=Math.max(0,Math.min(15,zoomAt(1/resolution)))}map.setView(center,z,{animate:false});syncPrintZoom();redraw();updatePrintMeta()});
}
function updatePrintMeta(){if(!savedPrintView)return;const size=map.getSize();if(!size.x)return;const left=map.containerPointToLatLng([0,size.y/2]),right=map.containerPointToLatLng([size.x,size.y/2]);const scale=map.distance(left,right)/(size.x*.0254/96);$("printMeta").textContent="ca. 1:"+Math.round(scale).toLocaleString("de-CH")+" · "+new Date().toLocaleDateString("de-CH");$("printScaleActual").textContent="Aktueller Massstab ca. 1:"+Math.round(scale).toLocaleString("de-CH")}
function openPrint(){
 if(savedPrintView)return;
 savedPrintView={center:map.getCenter(),zoom:map.getZoom(),handlers:Object.fromEntries(["scrollWheelZoom","doubleClickZoom","touchZoom","boxZoom"].map(k=>[k,map[k]?.enabled()]))};
 $("results").hidden=true;$("printOptions").hidden=false;$("printHeading").hidden=false;
 $("workspace").prepend($("printOptions"));document.body.classList.add("printMode");printLayout();
}
for(const id of ["paper","orientation","printMargin","printLayout","printLegend","printNorth","printLabels"])$(id).onchange=printLayout;
$("printScale").onchange=()=>{$("customScaleWrap").hidden=$("printScale").value!=="custom";printLayout()};
$("customScale").onchange=printLayout;
$("printTitle").oninput=()=>{$("printTitleText").textContent=$("printTitle").value||"Fixpunktplan Wallis"};
$("printProject").oninput=()=>{$("printProjectText").textContent=$("printProject").value};
$("printClose").onclick=()=>{if(!savedPrintView)return;const v=savedPrintView;savedPrintView=null;cancelAnimationFrame(printFrame);document.body.classList.remove("printMode");$("printOptions").hidden=true;$("notice").before($("printOptions"));$("printHeading").hidden=true;$("printFooter").hidden=true;$("printNorthArrow").hidden=true;$("legend").hidden=false;if(printPageStyle)printPageStyle.textContent="";for(const [k,on] of Object.entries(v.handlers))if(map[k])on?map[k].enable():map[k].disable();if(map.zoomControl)map.zoomControl.getContainer().style.display="";requestAnimationFrame(()=>{map.invalidateSize({pan:false});map.setView(v.center,v.zoom,{animate:false});redraw()})};
$("printNow").onclick=()=>{const layers=[sat,land,av].filter(l=>map.hasLayer(l));if(layers.some(l=>l.isLoading())||[...active].some(n=>loading.has(n))){$("printFeedback").textContent="Kartendaten werden noch geladen. Bitte erst nach vollständiger Darstellung drucken.";return}if($("printScale").value==="custom"&&!(selectedScale()>=100&&selectedScale()<=1000000)){ $("printFeedback").textContent="Gültigen Massstab zwischen 1:100 und 1:1’000’000 eingeben.";return} $("printFeedback").textContent="";updatePrintMeta();draw();window.print()};
map.on("moveend zoomend",updatePrintMeta);

$("gps").onclick=()=>{if(!navigator.geolocation)return say("GPS nicht verfügbar");navigator.geolocation.getCurrentPosition(p=>{const pos=gpsToLV95(p.coords.latitude,p.coords.longitude);if(gpsMarker)gpsMarker.remove();gpsMarker=L.circleMarker(pos,{radius:8,color:"#fff",fillColor:"#0084ff",fillOpacity:1}).addTo(map).bindTooltip("Dein Standort (GNSS, angenähert in LV95)");map.setView(pos,10)},e=>say("Standort nicht verfügbar. Bitte Standortzugriff im Browser erlauben: "+e.message),{enableHighAccuracy:true,timeout:15000})};
let searchSeq=0,searchTimer=null,searchAbort=null,indexPromise=null,placeMarker=null;
function runSearch(){
  clearTimeout(searchTimer);if(searchAbort)searchAbort.abort();
  const seq=++searchSeq,q=$("search").value.trim(),mode=$("searchMode").value,el=$("results");
  el.replaceChildren();el.hidden=!q;if(!q)return;
  const norm=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  const term=norm(q);
  const section=(title)=>{const t=document.createElement("p");t.className="resultType";t.textContent=title;el.append(t)};
  const addResult=(label,action)=>{const b=document.createElement("button");b.textContent=label;b.onclick=async()=>{el.hidden=true;try{await action()}catch(e){say(e.message)}};el.append(b)};
  if(mode==="all"||mode==="place"){
    const matches=namesOfMunicipalities().filter(n=>norm(n).includes(term)).slice(0,8);
    if(matches.length){section("Fixpunktgemeinden");for(const name of matches)addResult(name.replace("_"," – "),async()=>{await activate(name,true);const rows=byMunicipality.get(name)||[];if(rows.length)map.fitBounds(L.latLngBounds(rows.map(p=>xy95(p))),{maxZoom:10})})}
  }
  const numeric=/^\d{4,}$/.test(q);
  const doPoints=(mode==="point"||mode==="all"&&numeric)&&q.length>=3;
  const doRemote=mode!=="point"&&q.length>=2;
  if(!doPoints&&!doRemote){if(!el.childElementCount)el.textContent="Mindestens zwei Zeichen eingeben.";return}
  const pending=document.createElement("p");pending.textContent="Suche …";el.append(pending);
  searchTimer=setTimeout(async()=>{
    try{
      if(doPoints){
        if(!searchIndex){
          if(!indexPromise)indexPromise=fetch("suche.json",{cache:"no-cache"}).then(res=>{if(!res.ok)throw Error("Suchindex nicht verfügbar");return res.json()}).catch(e=>{indexPromise=null;throw e});
          searchIndex=await indexPromise;
        }
        if(seq!==searchSeq)return;
        const matches=[...new Map([...searchIndex,...imported.map(p=>[p.nummer,p.gemeinde])].filter(x=>x[0].startsWith(q)).map(x=>[JSON.stringify(x),x])).values()];
        if(matches.length){section("Fixpunkte");for(const [number,name] of matches.slice(0,12))addResult(number+" · "+name.replace("_"," – "),async()=>{await activate(name,true);$("hideMissing").checked=false;const rows=(byMunicipality.get(name)||[]).filter(p=>p.nummer===number);if(rows.length===1){map.setView(xy95(rows[0]),12);choose(rows[0])}else if(rows.length){map.fitBounds(L.latLngBounds(rows.map(p=>xy95(p))),{maxZoom:12});el.replaceChildren();section("Mehrere Punkte – Koordinaten wählen");for(const p of rows)addResult(p.nummer+" · E "+p.e+" / N "+p.n,()=>{map.setView(xy95(p),12);choose(p)});el.hidden=false}})}
      }
      if(doRemote){
        searchAbort=new AbortController();
        const parcel=mode==="parcel"||/^(parzelle|parcel|parcelle|ch\d)/i.test(q)||/\d/.test(q);
        const origins=mode==="parcel"?"parcel":mode==="place"?"gg25,zipcode,gazetteer,address":parcel?"parcel,gg25,gazetteer,address":"gg25,zipcode,gazetteer,address";
        const params=new URLSearchParams({searchText:q,type:"locations",origins,lang:"de",sr:"2056",limit:"15"});
        const res=await fetch("https://api3.geo.admin.ch/rest/services/ech/SearchServer?"+params,{signal:searchAbort.signal});
        if(!res.ok)throw Error("GeoAdmin-Suche: HTTP "+res.status);
        const data=await res.json();if(seq!==searchSeq)return;
        const results=(data.results||[]).map(x=>x.attrs).filter(x=>Number(x.x)>=1030000&&Number(x.x)<=1350000&&Number(x.y)>=2420000&&Number(x.y)<=2900000);
        if(results.length){section(mode==="parcel"?"Parzellen":"GeoAdmin – Orte, Adressen und Parzellen");
          for(const x of results){const parsed=new DOMParser().parseFromString(String(x.label||x.detail||"Suchtreffer"),"text/html");const label=parsed.body.textContent||"Suchtreffer";addResult((x.origin==="parcel"?"Parzelle · ":"")+label,()=>{selected=null;$("panel").hidden=true;const pos=[Number(x.x),Number(x.y)];if(placeMarker)placeMarker.remove();placeMarker=L.circleMarker(pos,{radius:10,color:"#c88700",weight:3,fillOpacity:.12}).addTo(map);const tooltip=document.createElement("span");tooltip.textContent=label;placeMarker.bindTooltip(tooltip).openTooltip();map.setView(pos,x.origin==="parcel"?12:9);if(x.origin==="parcel"){$("avToggle").checked=true;syncAV()}say(label)})}
        }
      }
    }catch(e){if(seq===searchSeq&&e.name!=="AbortError"){const p=document.createElement("p");p.textContent=e.message;el.append(p)}}finally{if(seq===searchSeq){pending.remove();if(!el.childElementCount)el.textContent="Keine Treffer – bei Parzellen Gemeinde und Nummer eingeben."}}
  },300);
}
$("search").oninput=runSearch;$("searchMode").onchange=()=>{$("search").placeholder=$("searchMode").value==="parcel"?"Gemeinde und Parzellennummer / EGRID":"Ort, Parzelle oder Punktnummer suchen";runSearch()};
$("search").onkeydown=e=>{if(e.key==="Escape"){$("results").hidden=true;clearTimeout(searchTimer);searchSeq++;if(searchAbort)searchAbort.abort()}else if(e.key==="Enter"){const b=$("results").querySelector("button");if(b&&!$("results").hidden){e.preventDefault();b.click()}}};
document.addEventListener("click",e=>{if(!e.target.closest("#results, #search, #searchMode"))$("results").hidden=true});
// Only the browser GPS is WGS84. Swiss approximation is sufficient for orientation,
// not for centimetre GNSS surveying. Fixpoints and search results are native LV95.
function gpsToLV95(lat,lon){const a=(lat*3600-169028.66)/10000,b=(lon*3600-26782.5)/10000;
 const e=2600072.37+211455.93*b-10938.51*b*a-.36*b*a*a-44.54*b*b*b;
 const n=1200147.07+308807.95*a+3745.25*b*b+76.63*a*a-194.56*b*b*a+119.79*a*a*a;
 return [n,e];
}
function project(p){return p}
async function allRows(table,order){let result=[];for(let from=0;;from+=500){let q=db.from(table).select("*");for(const k of order)q=q.order(k);const {data,error}=await q.range(from,from+499);if(error)throw error;result.push(...data);if(data.length<500)return result}}
async function refresh(){if(!db)return;const seq=++refreshSeq;const [imports,reports,ready]=await Promise.all([allRows("fp_imports",["gemeinde","nummer"]),allRows("fp_state",["point_key"]),db.rpc("fp_open_ready")]);if(seq!==refreshSeq)return;sharedReady=true;openReady=!ready.error&&ready.data===true;imported=imports;states=new Map(reports.map(s=>[s.point_key,s]));rebuild();municipalities();if(selected){const p=points.find(p=>revision(p)===revision(selected))||points.find(p=>ident(p)===ident(selected)&&!p.duplicate);if(p)choose(p);else{selected=null;$("panel").hidden=true}}}
async function prepareExport(){say("Alle Gemeinden für Export laden …");await loadMany(manifest.map(m=>m.name));await refresh();}
function authUi(){const yes=!!role;$("account").textContent=yes?"Konto":"Anmelden";$("admin").hidden=role!=="admin";$("logout").hidden=!yes;$("loginForm").hidden=yes;$("notice").textContent=yes?"Gemeinsamer Kontrollstand · "+(role==="admin"?"Administration":"Mitarbeiter"):"Nur Ansicht – für Kontrollmeldungen anmelden.";if(selected)choose(selected)}
async function session(){const {data,error}=await db.auth.getUser();if(error||!data.user){role=null;states.clear();imported=[];rebuild();municipalities();authUi();return}const a=await db.from("fp_members").select("role").eq("user_id",data.user.id).maybeSingle();if(a.error)throw a.error;role=a.data?.role||null;if(!role){states.clear();imported=[];rebuild();municipalities();authUi();say("Dieses Konto ist noch nicht freigeschaltet.");return}await refresh();authUi();$("login").hidden=true;}
$("account").onclick=()=>{if(!db){say("Anmeldung noch nicht eingerichtet. Die Karte ist im Ansichtsmodus.");return}$("login").hidden=!$("login").hidden};
$("loginForm").onsubmit=async e=>{e.preventDefault();if(!db)return say("Datenbank noch nicht eingerichtet.");try{const {error}=await db.auth.signInWithPassword({email:$("email").value,password:$("password").value});if(error)throw error;$("password").value="";await session();say("")}catch(err){say(err.message)}};
$("logout").onclick=async()=>{await db.auth.signOut();await session();$("login").hidden=true;};
async function report(s){if(!selected)return;const p=selected;if(localMode){if(s==="missing"&&!confirm("Ist die Versicherung nachweislich nicht mehr vorhanden?"))return;try{const next=readLocal();next.set(revision(p),{status:s,checked_at:new Date().toISOString()});localStorage.setItem(localKey,JSON.stringify([...next]));states=next;choose(p);say("Lokal gespeichert: "+p.nummer+" · "+names[s]);}catch(e){say("Nicht gespeichert: "+e.message)}return}if(!db||!sharedReady||!openReady)return;if(s==="missing"&&!confirm("Ist die Versicherung nachweislich nicht mehr vorhanden?"))return;
 for(const id of ["present","missing","reset"])$(id).disabled=true;
 try{const {error}=await db.rpc("fp_report_open",{p_key:revision(p),p_status:s,p_only_new:false});if(error)throw error;
 refreshSeq++;states.set(revision(p),{status:s,checked_at:new Date().toISOString()});if(selected)choose(selected);say("Zentral gespeichert: "+p.nummer+" · "+names[s]);await refresh().catch(e=>say("Gespeichert; Aktualisierung fehlgeschlagen: "+e.message));
 }catch(err){say("Nicht gespeichert: "+err.message)}finally{if(selected)choose(selected);$("reset").disabled=false}}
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
function sharedStatus(){
 $("notice").textContent=sharedReady?(openReady?"Gemeinsamer Kontrollstand · automatisch synchronisiert · ohne Anmeldung":"Gemeinsamer Kontrollstand · Bearbeitung wartet auf SQL-Freischaltung"): "Gemeinsame Datenbank noch nicht erreichbar · Meldungen deaktiviert";
 $("migrateLocal").hidden=!sharedReady||!openReady||!readLocal().size;
}
async function syncShared(){try{await refresh();sharedStatus()}catch(e){sharedReady=false;sharedStatus();if(selected)choose(selected);say("Synchronisierung fehlgeschlagen; letzter bekannter Stand: "+e.message)}}
async function init(){try{const res=await fetch("manifest.json",{cache:"no-cache"});if(!res.ok)throw Error("Gemeindeliste nicht verfügbar (HTTP "+res.status+"). Bitte Seite neu laden.");manifest=await res.json();municipalities();if(!localMode){await new Promise((resolve,reject)=>{const script=document.createElement("script");script.src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js";script.onload=resolve;script.onerror=()=>reject(Error("Datenbankdienst konnte nicht geladen werden"));document.head.append(script)});db=supabase.createClient(FP_CONFIG.url,FP_CONFIG.key);await syncShared();window.addEventListener("focus",syncShared);setInterval(()=>{if(!document.hidden)syncShared()},15000)}else{$("notice").textContent="Gemeinde wählen oder Fixpunkt suchen · Meldungen werden lokal auf diesem Gerät gespeichert."}redraw()}catch(e){$("notice").textContent="Fehler: "+e.message}}
$("migrateLocal").onclick=async()=>{
 if(!sharedReady||!openReady)return;
 const rows=[...readLocal()].filter(([k,v])=>v.status!=="unknown");if(!rows.length){say("Keine lokalen Kontrollmeldungen vorhanden.");return}
 if(!confirm(rows.length+" lokale Meldungen übernehmen? Bereits zentral gespeicherte Meldungen werden nicht überschrieben."))return;
 const b=$("migrateLocal");b.disabled=true;let saved=0,skipped=0,failed=0;
 try{for(const [k,v] of rows){const {data,error}=await db.rpc("fp_report_open",{p_key:k,p_status:v.status,p_only_new:true});if(error){failed++}else if(data)saved++;else skipped++}await syncShared();say("Übernahme: "+saved+" neu, "+skipped+" bereits zentral vorhanden, "+failed+" Fehler. Lokale Kopie bleibt erhalten.")}catch(e){say("Übernahme unterbrochen: "+saved+" gespeichert · "+e.message)}finally{b.disabled=false}
};
// Einfacher Gemeindeexport – Originaldaten, niemals Kartenkoordinaten.
let exportSeq=0,exportRows=[],exportReady=false;
const exportStates={all:"Alle",present:"Vorhanden",notmissing:"Ohne_Fehlende",missing:"Nicht_Vorhanden",unknown:"Unkontrolliert"};
function exportFilter(p,filter){const s=state(p).status;return filter==="all"||filter==="notmissing"&&s!=="missing"||s===filter}
function currentExportRows(){return exportRows.filter(p=>exportFilter(p,$("exportStatus").value))}
function hasHeight(p){return p.h!==null&&p.h!==undefined&&String(p.h).trim()!==""&&Number.isFinite(Number(p.h))}
function exportCount(){
 const rows=currentExportRows(),n=rows.filter(hasHeight).length,missing=rows.length-n;
 $("exportCount").textContent=exportReady?rows.length.toLocaleString("de-CH")+" ausgewählte Fixpunkte"+(missing?" · "+missing+" ohne Höhe (nur CSV)":""):"Gemeindedaten werden geladen …";
 $("simpleDownload").disabled=!exportReady||!n;
 $("rawControlExport").disabled=!exportReady||!rows.length;
}
async function loadExport(){
 const seq=++exportSeq,name=$("exportMunicipality").value;
 exportReady=false;exportRows=[];$("exportMessage").textContent="";exportCount();
 if(!name){$("exportCount").textContent="Keine Gemeinde verfügbar.";return}
 try{
   await loadMunicipality(name);if(!localMode){await refresh();if(!sharedReady)throw Error("Gemeinsamer Kontrollstand nicht erreichbar")}if(seq!==exportSeq)return;
   if(localMode)states=readLocal();
   exportRows=(byMunicipality.get(name)||[]).slice().sort((a,b)=>a.nummer.localeCompare(b.nummer,"de",{numeric:true})||Number(a.e)-Number(b.e)||Number(a.n)-Number(b.n));
   exportReady=true;exportCount();
 }catch(e){if(seq===exportSeq){$("exportCount").textContent="Gemeindedaten konnten nicht geladen werden.";$("exportMessage").textContent=e.message}}
}
function openExport(){
 const dialog=$("simpleExport"),select=$("exportMunicipality"),names=namesOfMunicipalities(),preferred=selected?.gemeinde||[...active][0]||select.value;
 select.replaceChildren();
 for(const name of names){const o=document.createElement("option");o.value=name;o.textContent=name.replace("_"," – ");select.append(o)}
 if(names.includes(preferred))select.value=preferred;
 $("exportScope").textContent=localMode?"Kontrollzustände dieses Geräts. Noch keine gemeinsame Speicherung.":"Kontrollzustände aus der gemeinsamen Datenbank.";
 if(!dialog.open)dialog.showModal();loadExport();
}
$("localExport").hidden=false;
$("localExport").onclick=openExport;
$("exportClose").onclick=()=>{$("simpleExport").close();exportSeq++};
$("exportMunicipality").onchange=loadExport;$("exportStatus").onchange=()=>{$("exportMessage").textContent="";exportCount()};
function exportFilename(){return $("exportMunicipality").value.replace(/[<>:"/\\|?*\x00-\x1f]/g,"_")+"_"+exportStates[$("exportStatus").value]}
function makeDxf(rows){
 const layers={unknown:["FP_UNKONTROLLIERT",5],present:["FP_VORHANDEN",3],missing:["FP_NICHT_VORHANDEN",1]},a=[];
 const put=(...v)=>a.push(...v);
 put(0,"SECTION",2,"HEADER",9,"$ACADVER",1,"AC1009",0,"ENDSEC",0,"SECTION",2,"TABLES",0,"TABLE",2,"LTYPE",70,1,0,"LTYPE",2,"CONTINUOUS",70,0,3,"Solid line",72,65,73,0,40,0,0,"ENDTAB",0,"TABLE",2,"LAYER",70,3);
 for(const [l,color] of Object.values(layers))put(0,"LAYER",2,l,70,0,62,color,6,"CONTINUOUS");
 put(0,"ENDTAB",0,"ENDSEC",0,"SECTION",2,"ENTITIES");
 for(const p of rows){const l=layers[state(p).status][0];put(0,"POINT",8,l,10,p.e,20,p.n,30,p.h,0,"TEXT",8,l,10,p.e,20,p.n,30,p.h,40,.5,1,String(p.nummer).replace(/[\r\n]/g," "))}
 put(0,"ENDSEC",0,"EOF");return a.join("\r\n")+"\r\n";
}
$("simpleExportForm").onsubmit=e=>{
 e.preventDefault();if(!exportReady)return;
 if(localMode)states=readLocal();
 const rows=currentExportRows(),valid=rows.filter(hasHeight),filename=exportFilename(),format=new FormData(e.currentTarget).get("simpleFormat");
 if(!valid.length){exportCount();return}
 try{
  if(format==="dxf"){download(filename+".dxf",makeDxf(valid));}
  else{
   const numbers=new Map(exportRows.map((p,i)=>[p,i+1]));
   const txt=valid.map(p=>[numbers.get(p),p.e,p.n,p.h,("FP_"+p.nummer+"_"+p.code+"_"+state(p).status).replace(/[,\"\r\n]/g,"_")].join(",")).join("\r\n")+"\r\n";
   download(filename+".txt",txt);
  }
  $("exportMessage").textContent=valid.length+" Punkte exportiert (LV95)."+(rows.length>valid.length?" "+(rows.length-valid.length)+" ohne Höhe ausgelassen; diese sind in CSV enthalten.":"")+(format==="txt"?" PENZD: Originalnummer in der Beschreibung.":"");
 }catch(err){$("exportMessage").textContent="Export fehlgeschlagen: "+err.message}
};
$("rawControlExport").onclick=()=>{
 if(!exportReady)return;if(localMode)states=readLocal();
 const rows=currentExportRows();if(!rows.length)return;
 download(exportFilename()+".csv","\ufeff"+csv([["Gemeinde","Punktnummer","E_LV95","N_LV95","Hoehe","Code","Zustand","Kontrolldatum"],...rows.map(p=>[p.gemeinde,p.nummer,p.e,p.n,p.h,p.code,names[state(p).status],state(p).checked_at])]),"text/csv;charset=utf-8");
 $("exportMessage").textContent=rows.length+" Punkte als Kontrollliste exportiert.";
};
window.addEventListener("storage",e=>{if(localMode&&e.key===localKey){states=readLocal();if(selected)choose(selected);redraw()}});
init();
