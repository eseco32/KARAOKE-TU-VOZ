const $=id=>document.getElementById(id);
const media=$('media'),bgVideo=$('bgVideo'),screen=$('screen'),ctx=screen.getContext('2d',{alpha:false});
const defaults={font:'Segoe UI',fontSize:40,activeColor:'#ffe45e',inactiveColor:'#ffffff',borderColor:'#091326',borderWidth:2,bgMode:'color',bgColor:'#07162b',fxName:'Partículas luminosas',fxColor:'Azul',fxSpeed:100,fxDensity:42,fxBrightness:75,videoSpeed:1,eco:true};
const getJSON=(key,def)=>{try{return JSON.parse(localStorage.getItem(key))??def}catch{return def}};
const setJSON=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value))}catch{}};
let appearance={...defaults,...getJSON('tuvoz.appearance',{})}, tuningMap=getJSON('tuvoz.tuning',{}), prefs={volume:85,autoplay:true,rememberTuning:true,...getJSON('tuvoz.prefs',{})};
let tracks=[],current=null,lyricsIndex=new Map(),pendingList=[],currentUrl=null,bgUrl=null,bgFile=null,bgImage=null,displayWindow=null,displayStream=null,dirty=false,ready=false;
let pitch=0,tempo=100,offset=0,audioCtx=null,gain=null,pitchNode=null,enginePromise=null,pitchAvailable=true;
let seekDragging=false,lastFrame=0,anim=0,prevFrame=0,lastStatus='',deferredInstall=null,confirmAction=null;
const audioExt=/\.(mp3|flac|wav|m4a|aac|ogg|oga|opus|wma|aiff)$/i,videoExt=/\.(mp4|m4v|webm|mov|mkv|avi|mpeg|mpg|ogv|wmv)$/i;
const nameOf=f=>f.name.replace(/\.[^.]+$/,'');
const norm=s=>String(s).replace(/\\/g,'/').normalize('NFC').toLocaleLowerCase('es');
const stem=s=>norm(s).replace(/\.[^.\/]+$/,'');
const relative=f=>f.webkitRelativePath||f.name;
const keyOf=f=>norm(relative(f))+'|'+f.size;
const isVideo=f=>f.type.startsWith('video/')||videoExt.test(f.name);
const isMedia=f=>isVideo(f)||f.type.startsWith('audio/')||audioExt.test(f.name);
const fmt=s=>Number.isFinite(s)?String(Math.floor(Math.max(s,0)/60)).padStart(2,'0')+':'+String(Math.floor(Math.max(s,0)%60)).padStart(2,'0'):'00:00';
const clamp=(v,l,h)=>Math.min(h,Math.max(l,Number(v)||0));
const setStatus=msg=>{if(lastStatus!==msg){$('status').textContent=msg;lastStatus=msg}};
const markDirty=()=>{dirty=true;$('storageInfo').textContent='Hay cambios sin guardar en la biblioteca.'};
function parseLrc(raw){
 const result=[];const text=raw.replace(/^\uFEFF/,'');const off=Number(text.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1]||0)/1000;
 const re=/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
 for(const line of text.split(/\r?\n/)){
  const matches=[...line.matchAll(re)],words=line.replace(re,'').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g,'').trim();
  for(const m of matches)result.push({time:Math.max(0,+m[1]*60 + +m[2]+(m[3]?+m[3]/10**m[3].length:0)+off),text:words});
 }
 return result.sort((a,b)=>a.time-b.time);
}
async function readText(file){
 const bytes=await file.arrayBuffer();const u=new Uint8Array(bytes);
 if(u[0]===255&&u[1]===254)return new TextDecoder('utf-16le').decode(bytes);
 if(u[0]===254&&u[1]===255)return new TextDecoder('utf-16be').decode(bytes);
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return new TextDecoder('windows-1252').decode(bytes)}
}
function applyLyrics(track,raw){track.lrc=raw;track.lines=parseLrc(raw);}
function findLrc(track){
 if(lyricsIndex.has(stem(track.path)))return lyricsIndex.get(stem(track.path));
 const base=stem(track.name);const matches=[...lyricsIndex].filter(([k])=>k.split('/').pop()===base);
 return matches.length===1?matches[0][1]:null;
}
// Read media and all companion lyrics first so loading order never matters.
async function addFiles(files){
 const selected=[...files];if(!selected.length)return;
 let count=0,matched=0;
 for(const f of selected.filter(f=>/\.lrc$/i.test(f.name))){
  try{lyricsIndex.set(stem(relative(f)),await readText(f))}catch{setStatus('No se pudo leer '+f.name)}
 }
 for(const f of selected.filter(isMedia)){
  const id=keyOf(f);if(tracks.find(t=>t.id===id))continue;
  const track={id,name:f.name,path:relative(f),file:f,kind:isVideo(f)?'video':'audio',lrc:'',lines:[],fav:false};
  const pending=pendingList.find(t=>t.id===id||(!t.id&&norm(t.name)===norm(f.name))||norm(t.path||'')===norm(track.path));
  if(pending){track.fav=!!pending.fav;if(typeof pending.lrc==='string')applyLyrics(track,pending.lrc);if(pending.tuning)tuningMap[id]=pending.tuning;}
  tracks.push(track);count++;
 }
 for(const t of tracks.filter(t=>t.kind==='audio'&&!t.lrc)){
  const lrc=findLrc(t);if(lrc!=null){applyLyrics(t,lrc);matched++}
 }
 if(pendingList.length)reorderByPending();
 setJSON('tuvoz.tuning',tuningMap);
 if(tracks.length&&!current)selectTrack(tracks[0]);
 renderList();markDirty();updateControls();setStatus(count+' archivo(s) agregado(s) · '+matched+' LRC vinculado(s).');
}
function reorderByPending(){
 const order=t=>{let rank=pendingList.findIndex(p=>p.id===t.id||norm(p.path||'')===norm(t.path)||norm(p.name)===norm(t.name));return rank<0?999999:rank};
 tracks.sort((a,b)=>order(a)-order(b));
}
function selectTrack(t,auto=false){
 if(!t)return;
 if(current===t){if(auto)play();return;}
 media.pause();media.removeAttribute('src');media.load();
 if(currentUrl)URL.revokeObjectURL(currentUrl);
 current=t;currentUrl=URL.createObjectURL(t.file);media.src=currentUrl;media.load();
 const saved=prefs.rememberTuning?tuningMap[t.id]:null;
 pitch=clamp(saved?.pitch??0,-12,12);tempo=clamp(saved?.tempo??100,50,150);offset=clamp(saved?.offset??0,-15,15);
 setPitch(pitch);setTempo(tempo);setOffset(offset);updateTuningInfo();updateControls();renderList();setStatus('Seleccionada: '+nameOf(t.file));
 if(auto)play();
}
function unload(){media.pause();media.removeAttribute('src');media.load();if(currentUrl)URL.revokeObjectURL(currentUrl);currentUrl=null;current=null;updateControls();renderList();}
function renderList(){
 const query=$('search').value.trim().toLocaleLowerCase('es'),filter=$('filter').value;
 const visible=tracks.filter(t=>(!query||nameOf(t.file).toLocaleLowerCase('es').includes(query))&&(filter==='all'||filter===t.kind||(filter==='fav'&&t.fav)));
 $('count').textContent=tracks.length+' '+(tracks.length===1?'canción':'canciones');$('songs').replaceChildren();
 if(!visible.length){const empty=document.createElement('div');empty.className='empty';empty.textContent=tracks.length?'No hay canciones que coincidan.':'Agregá tus canciones o arrastrá archivos aquí.';if(!tracks.length){const sm=document.createElement('small');sm.textContent='MP3 · FLAC · WAV · MP4 · LRC';empty.append(sm)}$('songs').append(empty);}
 for(const t of visible){
  const row=document.createElement('div');row.className='song-row'+(t===current?' selected':'');row.setAttribute('role','option');row.setAttribute('aria-selected',t===current);row.tabIndex=0;
  const label=document.createElement('div'),name=document.createElement('div'),sub=document.createElement('small');name.textContent=nameOf(t.file);name.className='name';sub.textContent=t.kind==='video'?'Video karaoke':(t.lines.length?'Letra LRC vinculada':'Sin LRC');label.append(name,sub);
  const kind=document.createElement('span');kind.className='kind';kind.textContent=t.kind==='video'?'VIDEO':'AUDIO';
  const fav=document.createElement('button');fav.className='fav'+(t.fav?' on':'');fav.textContent=t.fav?'★':'☆';fav.title=t.fav?'Quitar de favoritas':'Agregar a favoritas';fav.setAttribute('aria-label',fav.title);
  fav.onclick=e=>{e.stopPropagation();t.fav=!t.fav;renderList();markDirty()};
  row.append(label,kind,fav);row.onclick=()=>selectTrack(t);row.ondblclick=()=>selectTrack(t,true);row.onkeydown=e=>{if(e.target===row&&e.key==='Enter'){e.preventDefault();selectTrack(t,true)}};
  $('songs').append(row);
 }
}
function updateControls(){
 const enabled=!!current;for(const id of ['play','pause','stop','attachLrc','editLrc','saveTuning','remove','up','down','seek'])$(id).disabled=!enabled;
 for(const id of ['previous','next','clear','sort','exportList'])$(id).disabled=!tracks.length;
 $('songTitle').textContent=current?nameOf(current.file):'Seleccioná una canción';
 $('songType').textContent=current?(current.kind==='video'?'Video karaoke':(current.lines.length?'Audio + LRC':'Audio sin LRC')):'Audio + LRC / Video';
 $('playState').textContent=!current?'Listo':media.paused?'En pausa':'Reproduciendo';
 $('count').textContent=tracks.length+' '+(tracks.length===1?'canción':'canciones');
 updateTime();
}
function updateTime(){
 const dur=Number.isFinite(media.duration)?media.duration:0;
 $('elapsed').textContent=fmt(media.currentTime);$('duration').textContent=fmt(dur);
 if(!seekDragging){$('seek').value=media.currentTime||0;$('seek').max=dur||1;}
}
function setPitch(value){
 pitch=pitchAvailable?Math.round(clamp(value,-12,12)):0;$('pitch').value=pitch;$('pitchValue').textContent=pitch>0?'+'+pitch:String(pitch);
 if(pitchNode)try{pitchNode.parameters.get('semitones').setTargetAtTime(pitch,audioCtx.currentTime,.025)}catch{}
}
function setTempo(value){tempo=Math.round(clamp(value,50,150));$('tempo').value=tempo;$('tempoValue').textContent=tempo+'%';media.preservesPitch=true;media.webkitPreservesPitch=true;media.playbackRate=tempo/100;}
function setOffset(value){offset=Math.round(clamp(value,-15,15)*10)/10;$('offset').value=offset;$('offsetValue').textContent=(offset>0?'+':'')+offset.toFixed(1)+' s';}
function setVolume(v){prefs.volume=clamp(v,0,100);$('volume').value=prefs.volume;$('volumeValue').textContent=prefs.volume+'%';if(gain){media.volume=1;gain.gain.value=prefs.volume/100}else media.volume=prefs.volume/100;setJSON('tuvoz.prefs',prefs)}
function updateTuningInfo(){const saved=current&&tuningMap[current.id];$('tuningInfo').textContent=saved?'Guardado: '+(saved.pitch>0?'+':'')+saved.pitch+' st · '+saved.tempo+'%':'Sin ajuste guardado para esta canción';}
function saveTuning(){if(!current)return;tuningMap[current.id]={pitch,tempo,offset};setJSON('tuvoz.tuning',tuningMap);updateTuningInfo();markDirty();setStatus('Ajustes guardados para '+nameOf(current.file));}
function pitchUnsupported(){pitchAvailable=false;setPitch(0);for(const id of ['pitch','pitchUp','pitchDown','pitchReset'])$(id).disabled=true;setStatus('Este navegador no permite cambiar el tono. El tempo sigue disponible.');}
function initEngine(){
 if(enginePromise){audioCtx?.resume().catch(()=>{});return enginePromise}
 const AC=window.AudioContext||window.webkitAudioContext;
 if(!AC){pitchUnsupported();enginePromise=Promise.resolve();return enginePromise}
 try{
  audioCtx=new AC();audioCtx.resume().catch(()=>{});
  const source=audioCtx.createMediaElementSource(media);gain=audioCtx.createGain();source.connect(gain);gain.connect(audioCtx.destination);setVolume(prefs.volume);
  if(!audioCtx.audioWorklet||!window.AudioWorkletNode){pitchUnsupported();enginePromise=Promise.resolve();return enginePromise}
  enginePromise=audioCtx.audioWorklet.addModule('./pitch-worklet.js').then(()=>{
   const worklet=new AudioWorkletNode(audioCtx,'tu-voz-pitch',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2]});
   source.disconnect(gain);source.connect(worklet);worklet.connect(gain);pitchNode=worklet;setPitch(pitch);
  }).catch(()=>pitchUnsupported());
 }catch{pitchUnsupported();enginePromise=Promise.resolve()}
 return enginePromise;
}
async function play(){
 if(!current&&tracks.length)selectTrack(tracks[0]);if(!current)return;
 initEngine();try{if(media.ended)media.currentTime=0;await media.play();if(bgFile&&appearance.bgMode==='video')bgVideo.play().catch(()=>{});setStatus('Reproduciendo: '+nameOf(current.file));}
 catch(e){setStatus('No se pudo reproducir. Verificá el formato o tocá Reproducir nuevamente.');}
}
function stop(){if(!current)return;media.pause();try{media.currentTime=0}catch{};updateControls();setStatus('Reproducción detenida.')}
function step(delta){if(!tracks.length)return;const i=tracks.indexOf(current);const nextIndex=i+delta;if(nextIndex<0||nextIndex>=tracks.length){setStatus(delta>0?'Fin de la lista.':'Inicio de la lista.');return}selectTrack(tracks[nextIndex],true)}
function download(text,name,type){const blob=new Blob([text],{type});const link=document.createElement('a');const url=URL.createObjectURL(blob);link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function playlistEntries(){return tracks.map(t=>({id:t.id,name:t.name,path:t.path,kind:t.kind,fav:t.fav,lrc:t.lrc,tuning:tuningMap[t.id]||null}))}
async function importPlaylist(file){
 if(!file)return;
 try{
  const text=await readText(file);
  if(/\.json$/i.test(file.name)){
   const parsed=JSON.parse(text);if(!Array.isArray(parsed.tracks))throw Error('Formato no válido');
   pendingList=parsed.tracks.filter(x=>x&&typeof x.name==='string');
  }else pendingList=text.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#')).map(path=>({path,name:path.replace(/\\/g,'/').split('/').pop()}));
  for(const t of tracks){const p=pendingList.find(x=>x.id===t.id||norm(x.path||'')===norm(t.path)||norm(x.name)===norm(t.name));if(p){if('fav'in p)t.fav=!!p.fav;if(typeof p.lrc==='string')applyLyrics(t,p.lrc);if(p.tuning)tuningMap[t.id]=p.tuning;}}
  reorderByPending();renderList();updateControls();setJSON('tuvoz.tuning',tuningMap);markDirty();setStatus('Lista abierta. Agregá los archivos faltantes desde tu dispositivo; el navegador no puede abrir rutas automáticamente.');
 }catch{setStatus('No se pudo abrir la lista. Elegí un archivo JSON, M3U o M3U8 válido.')}
}
function openDatabase(){
 return new Promise((resolve,reject)=>{const req=indexedDB.open('KaraokeTuVozPWA',1);req.onupgradeneeded=()=>req.result.createObjectStore('library');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
}
async function saveLibrary(){
 const button=$('saveLibrary');button.disabled=true;button.textContent='Guardando…';
 try{
  const db=await openDatabase();const entries=playlistEntries();
  const snapshot={tracks:tracks.map((t,i)=>({...entries[i],file:t.file})),background:bgFile,backgroundMode:appearance.bgMode,savedAt:Date.now()};
  await new Promise((resolve,reject)=>{const tx=db.transaction('library','readwrite');tx.objectStore('library').put(snapshot,'snapshot');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Cancelado'))});db.close();
  dirty=false;$('storageInfo').textContent=tracks.length+' canción(es) guardadas para usar offline.';setStatus('Biblioteca guardada en este dispositivo.');
  navigator.storage?.persist?.().catch(()=>{});
 }catch(e){setStatus('No se pudo guardar la biblioteca. Puede faltar espacio disponible.');$('storageInfo').textContent='Guardado no completado. Los originales están intactos.'}
 finally{button.disabled=false;button.textContent='Guardar'}
}
async function restoreLibrary(){
 try{
  const db=await openDatabase();const data=await new Promise((resolve,reject)=>{const req=db.transaction('library').objectStore('library').get('snapshot');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});db.close();
  if(!data)return;
  if(tracks.length)return;
  tracks=(data.tracks||[]).filter(t=>t.file instanceof Blob).map(t=>{const file=t.file instanceof File?t.file:new File([t.file],t.name,{type:t.file.type});const item={...t,file,lines:parseLrc(t.lrc||'')};if(t.tuning&&!tuningMap[t.id])tuningMap[t.id]=t.tuning;return item});
  if(data.background&&['image','video'].includes(appearance.bgMode))loadBackground(data.background,false);
  if(tracks.length)selectTrack(tracks[0]);$('storageInfo').textContent=tracks.length+' canción(es) guardadas para usar offline.';renderList();updateControls();dirty=false;setStatus('Biblioteca recuperada de este dispositivo.');
 }catch{setStatus('No se pudo recuperar una biblioteca guardada. Podés abrir archivos normalmente.')}
}
function showConfirm(title,text,action){$('confirmTitle').textContent=title;$('confirmText').textContent=text;confirmAction=action;$('confirmDialog').showModal();}
function removeCurrent(){if(!current)return;const i=tracks.indexOf(current);tracks.splice(i,1);unload();if(tracks.length)selectTrack(tracks[Math.min(i,tracks.length-1)]);markDirty();setStatus('Canción quitada de la lista. Archivo original conservado.')}
function moveCurrent(delta){const i=tracks.indexOf(current),j=i+delta;if(i<0||j<0||j>=tracks.length)return;[tracks[i],tracks[j]]=[tracks[j],tracks[i]];renderList();markDirty()}
function loadBackground(file,store=true){
 if(!file)return;if(bgUrl)URL.revokeObjectURL(bgUrl);bgVideo.pause();bgVideo.removeAttribute('src');bgVideo.load();bgImage=null;
 bgFile=file;bgUrl=URL.createObjectURL(file);
 if(isVideo(file)){appearance.bgMode='video';bgVideo.src=bgUrl;bgVideo.muted=true;bgVideo.playbackRate=appearance.videoSpeed;bgVideo.play().catch(()=>{$('bgInfo').textContent='Tocá Reproducir para activar el video de fondo.'});}
 else {appearance.bgMode='image';bgImage=new Image();bgImage.src=bgUrl;bgImage.onerror=()=>setStatus('No se pudo abrir la imagen de fondo.');}
 $('bgInfo').textContent=(file.name||'Fondo guardado')+' · Sin audio';syncAppearance();if(store){saveAppearance();markDirty();}
}
// Fuentes 1.1: las listas del sistema y archivos seleccionados nunca salen del dispositivo.
const builtInFonts=['Segoe UI','Arial','Verdana','Tahoma','Trebuchet MS','Georgia','Impact','sans-serif'];
const genericFonts=new Set(['serif','sans-serif','monospace','cursive','fantasy','system-ui','ui-serif','ui-sans-serif','ui-monospace']);
let localFontNames=[];
try{const saved=getJSON('tuvoz.localFonts',[]);if(Array.isArray(saved))localFontNames=saved.filter(n=>typeof n==='string'&&n.trim()).slice(0,3000);}catch{}
const importedFonts=new Map();
let lastFontMessage='';
function fontMessage(msg){lastFontMessage=msg;$('fontInfo').textContent=msg;}
function fontFamilyCSS(name=appearance.font){
 const family=String(name||defaults.font).replace(/[\u0000-\u001f\u007f]/g,' ');
 if(genericFonts.has(family))return family;
 return '"'+family.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'", sans-serif';
}
function uniqueFontNames(names){
 const result=new Map();
 for(const value of names){if(typeof value!=='string')continue;const name=value.trim().slice(0,200);if(name&&!result.has(name.toLocaleLowerCase()))result.set(name.toLocaleLowerCase(),name)}
 return [...result.values()].sort((a,b)=>a.localeCompare(b,'es',{sensitivity:'base'}));
}
function makeFontOption(value,label=value){
 const option=document.createElement('option');option.value=value;option.textContent=label;return option;
}
function refreshFontOptions(){
 const select=$('font'),seen=new Set();select.replaceChildren();
 const groups=[['Habituales',builtInFonts.map(name=>[name,name])],['Fuentes del equipo',localFontNames.map(name=>[name,name])],['Importadas',Array.from(importedFonts,([id,entry])=>[id,entry.label]).sort((a,b)=>a[1].localeCompare(b[1],'es',{sensitivity:'base'}))]];
 for(const [label,values] of groups){
  const group=document.createElement('optgroup');group.label=label;let count=0;
  for(const [value,name] of values){const key=value.toLocaleLowerCase();if(seen.has(key))continue;seen.add(key);group.append(makeFontOption(value,name));count++}
  if(count)select.append(group);
 }
 if(!seen.has(String(appearance.font).toLocaleLowerCase())){
  const previousLabel=getJSON('tuvoz.fontLabel',null);
  const label=appearance.font.startsWith('tuvoz-font-')?(previousLabel||'Fuente importada (guardada)'):appearance.font;
  select.append(makeFontOption(appearance.font,label));
 }
 select.value=appearance.font;
 // No se solicita permiso automáticamente; el usuario puede actualizar la lista con un clic.
 $('detectFonts').disabled=typeof window.queryLocalFonts!=='function';
 if(!lastFontMessage){
  fontMessage(typeof window.queryLocalFonts!=='function'?'En este navegador, importá una fuente TTF, OTF, WOFF o WOFF2.':localFontNames.length?localFontNames.length+' fuentes del equipo detectadas.':'Detectá fuentes de Windows o importá un archivo de fuente.');
  lastFontMessage='';
 }
}
async function detectLocalFonts(){
 if(typeof window.queryLocalFonts!=='function'){fontMessage('Este navegador no permite detectar fuentes. Podés importarlas.');return;}
 const button=$('detectFonts');button.disabled=true;fontMessage('Esperando autorización del navegador…');
 try{
  // La llamada tiene lugar directamente a partir del clic, requisito de Local Font Access.
  const result=await window.queryLocalFonts();
  localFontNames=uniqueFontNames(result.map(face=>face.family));setJSON('tuvoz.localFonts',localFontNames);refreshFontOptions();fontMessage(localFontNames.length+' fuentes del equipo disponibles. Elegí una en Tipografía.');
 }catch(error){
  fontMessage(error?.name==='NotAllowedError'?'No se autorizó el acceso. Podés volver a intentarlo o importar una fuente.':'No se pudieron detectar las fuentes. Podés importar un archivo TTF u OTF.');
 }finally{button.disabled=false}
}
function openFontDatabase(){
 return new Promise((resolve,reject)=>{const request=indexedDB.open('KaraokeTuVozFonts',1);request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('fonts'))request.result.createObjectStore('fonts',{keyPath:'id'})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Base de fuentes bloqueada'))});
}
async function readFonts(){
 const db=await openFontDatabase();
 try{return await new Promise((resolve,reject)=>{const request=db.transaction('fonts','readonly').objectStore('fonts').getAll();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}finally{db.close()}
}
async function putFont(entry){
 const db=await openFontDatabase();
 try{await new Promise((resolve,reject)=>{const tx=db.transaction('fonts','readwrite');tx.objectStore('fonts').put(entry);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Guardado cancelado'))})}finally{db.close()}
}
async function registerImportedFont(entry){
 if(importedFonts.has(entry.id))return;
 const bytes=await entry.file.arrayBuffer();
 const face=new FontFace(entry.id,bytes);
 await face.load();
 document.fonts.add(face);
 importedFonts.set(entry.id,{label:entry.label,face});
}
async function restoreImportedFonts(){
 try{
  const entries=await readFonts();let restored=0;
  for(const entry of entries){try{await registerImportedFont(entry);restored++}catch{}}
  refreshFontOptions();syncAppearance();
  if(restored&&appearance.font.startsWith('tuvoz-font-')&&importedFonts.has(appearance.font))fontMessage('Fuente importada recuperada y lista para usar sin conexión.');
  else if(appearance.font.startsWith('tuvoz-font-')&&!importedFonts.has(appearance.font))fontMessage('No se encontró la fuente importada. Volvé a elegir su archivo.');
 }catch{if(appearance.font.startsWith('tuvoz-font-'))fontMessage('No se pudo recuperar la fuente guardada. Volvé a importarla.');}
}
async function importFontFiles(files){
 const button=$('importFonts');button.disabled=true;
 let ok=0,failed=0,unsaved=0,last=null;
 for(const file of files){
  try{
   if(!/\.(ttf|otf|woff2?)$/i.test(file.name)||file.size===0||file.size>25*1024*1024)throw Error('Formato o tamaño no válido');
   const bytes=await file.arrayBuffer();
   const hash=await crypto.subtle.digest('SHA-256',bytes);
   const id='tuvoz-font-'+Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('').slice(0,32);
   const entry={id,label:file.name.replace(/\.[^.]+$/,'').slice(0,150),file};
   await registerImportedFont(entry);ok++;last=entry;
   try{await putFont(entry)}catch{unsaved++}
  }catch{failed++}
 }
 if(last){appearance.font=last.id;setJSON('tuvoz.fontLabel',last.label);refreshFontOptions();saveAppearance();}
 fontMessage(ok?(ok+' fuente(s) importada(s).'+(unsaved?' '+unsaved+' no se pudieron guardar; disponibles en esta sesión.':' Guardadas para usar sin conexión.')+(failed?' '+failed+' archivo(s) no compatibles.':'')):'No se pudo importar. Elegí archivos TTF, OTF, WOFF o WOFF2 válidos (hasta 25 MB).');
 button.disabled=false;
}
$('detectFonts').onclick=detectLocalFonts;
$('importFonts').onclick=()=>$('fontFile').click();
$('fontFile').onchange=e=>{const files=[...e.target.files];e.target.value='';if(files.length)importFontFiles(files)};

const appearanceFields=Object.keys(defaults);
function syncAppearance(){
 for(const id of appearanceFields){const el=$(id);if(!el)continue;if(el.type==='checkbox')el.checked=!!appearance[id];else el.value=appearance[id];}
 for(const [id,suffix] of [['fontSize',' px'],['borderWidth',''],['fxSpeed','%'],['fxDensity',''],['fxBrightness','%'],['videoSpeed','×']])$(id+'Value').textContent=appearance[id]+suffix;
 const preview=document.querySelector('.appearance-preview');preview.style.background=appearance.bgColor;preview.style.fontFamily=fontFamilyCSS();preview.style.fontSize=Math.min(32,appearance.fontSize*.65)+'px';
 for(const [selector,color] of [['.preview-line',appearance.inactiveColor],['.preview-active',appearance.activeColor]]){const el=preview.querySelector(selector);el.style.color=color;el.style.webkitTextStroke=appearance.borderWidth/2+'px '+appearance.borderColor;el.style.paintOrder='stroke fill';}
}
function saveAppearance(){setJSON('tuvoz.appearance',appearance);syncAppearance();}
for(const id of appearanceFields){
 const el=$(id);if(!el)continue;
 el.addEventListener('input',()=>{appearance[id]=el.type==='checkbox'?el.checked:el.type==='range'?Number(el.value):el.value;
 if(id==='bgMode'){if(['video','image'].includes(appearance.bgMode)&&(!bgFile||(appearance.bgMode==='video')!==isVideo(bgFile)))$('bgFile').click();if(appearance.bgMode==='video'&&bgFile)bgVideo.play().catch(()=>{});else bgVideo.pause();}
 if(id==='videoSpeed')bgVideo.playbackRate=appearance.videoSpeed;
 if(id.startsWith('fx')&&id!=='fxSpeed')appearance.bgMode='fx';
 if(id==='font')setJSON('tuvoz.fontLabel',importedFonts.get(appearance.font)?.label||appearance.font);
 saveAppearance();});
}
function cover(image,w,h,contain=false){
 const iw=image.videoWidth||image.naturalWidth||image.width,ih=image.videoHeight||image.naturalHeight||image.height;if(!iw||!ih)return;
 const ratio=contain?Math.min(w/iw,h/ih):Math.max(w/iw,h/ih),dw=iw*ratio,dh=ih*ratio;ctx.drawImage(image,(w-dw)/2,(h-dh)/2,dw,dh);
}
const rand=Array.from({length:100},(_,i)=>({x:(Math.sin(i*127.1)*43758.5453%1+1)%1,y:(Math.sin(i*311.7)*12764.2%1+1)%1,r:.4+(Math.sin(i*49.3)*331.4%1+1)%1,ph:i*2.39}));
const fxColors={Azul:[30,150,235],Rojo:[240,45,70],Verde:[40,210,120],Violeta:[175,75,245],Dorado:[245,185,45]};
function fxColor(i,a){const rgb=fxColors[appearance.fxColor]||[0,1,2].map(k=>Math.round(135+110*Math.sin(i*2.1+k*2.09)));return 'rgba('+rgb.join(',')+','+clamp(a*appearance.fxBrightness/100,0,1)+')'}
function drawBackground(w,h){
 ctx.fillStyle=appearance.bgColor;ctx.fillRect(0,0,w,h);
 if(appearance.bgMode==='video'&&bgVideo.readyState>=2){cover(bgVideo,w,h);return}
 if(appearance.bgMode==='image'&&bgImage?.complete&&bgImage.naturalWidth){cover(bgImage,w,h);return}
 if(appearance.bgMode!=='fx')return;
 const name=appearance.fxName;
 if(name==='Degradado dinámico'){const g=ctx.createLinearGradient(0,0,w,h);for(let j=0;j<6;j++)g.addColorStop(j/5,fxColor(j,.3+.25*Math.sin(anim*.8+j*.6)));ctx.fillStyle=g;ctx.fillRect(0,0,w,h);return}
 if(name==='Ondas luminosas'||name==='Aurora boreal'){
  for(let j=0;j<6;j++){ctx.beginPath();for(let k=0;k<=60;k++){const x=w*k/60,y=h*(.32+j*.075)+h*.14*Math.sin(k*.13+anim*.65+j*.65);if(k===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)}ctx.strokeStyle=fxColor(j,.38+j*.06);ctx.lineWidth=name==='Aurora boreal'?h*.038:2.5;ctx.stroke()}return
 }
 for(let i=0;i<appearance.fxDensity;i++){const p=rand[i],x=((p.x*w+Math.sin(anim*.5+p.ph)*w*.05)%w+w)%w,y=((p.y*h+(name==='Lluvia dorada'?1:-1)*anim*p.r*h*.05)%h+h)%h,r=Math.max(1,h*.006*p.r);ctx.fillStyle=fxColor(i,.45+.35*Math.sin(anim+p.ph)**2);ctx.strokeStyle=fxColor(i,.7);ctx.beginPath();
  if(name==='Lluvia dorada'){ctx.moveTo(x,y);ctx.lineTo(x-2,y-h*.035);ctx.lineWidth=2;ctx.stroke();continue}
  if(name==='Luces difusas'){const radius=r*8,g=ctx.createRadialGradient(x,y,0,x,y,radius);g.addColorStop(0,fxColor(i,.8));g.addColorStop(1,fxColor(i,0));ctx.fillStyle=g;ctx.arc(x,y,radius,0,Math.PI*2)}
  else if(name==='Burbujas flotantes'){ctx.arc(x,y,r*4.5,0,Math.PI*2);ctx.lineWidth=2;ctx.stroke();continue}
  else ctx.arc(x,y,r*(name==='Campo de estrellas'?.45:name==='Partículas de fuego'?1.8:1),0,Math.PI*2);ctx.fill();
 }
}
function wrapText(text,maxWidth){const words=text.split(/\s+/),lines=[];let line='';for(const word of words){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>maxWidth){lines.push(line);line=word}else line=next}if(line)lines.push(line);return lines}
function paintText(text,y,size,color,bold=false){
 if(!text)return;const w=screen.width,h=screen.height;let fontSize=size;let lines;
 ctx.textAlign='center';ctx.textBaseline='middle';
 do{ctx.font=(bold?'bold ':'')+fontSize+'px '+fontFamilyCSS();lines=wrapText(text,w*.88);if(lines.length<=2&&lines.every(l=>ctx.measureText(l).width<=w*.92))break;fontSize-=2;}while(fontSize>16);
 const lineH=fontSize*1.16;for(let i=0;i<lines.length;i++){const line=lines[i],yy=y+(i-(lines.length-1)/2)*lineH;ctx.lineJoin='round';ctx.lineWidth=appearance.borderWidth*2;ctx.strokeStyle=appearance.borderColor;ctx.fillStyle=color;if(appearance.borderWidth>0)ctx.strokeText(line,w/2,yy,w*.94);ctx.fillText(line,w/2,yy,w*.94)}
}
function currentLine(lines,time){let lo=0,hi=lines.length-1,result=-1;while(lo<=hi){const mid=(lo+hi)>>1;if(lines[mid].time<=time){result=mid;lo=mid+1}else hi=mid-1}return result}
function draw(now){
 requestAnimationFrame(draw);const interval=appearance.eco?50:33;
 if(now-lastFrame<interval)return;lastFrame=now;
 if(prevFrame)anim+=Math.min((now-prevFrame)/1000,.1)*appearance.fxSpeed/100;prevFrame=now;
 const w=screen.width,h=screen.height;
 if(current?.kind==='video'){
  ctx.fillStyle='#000';ctx.fillRect(0,0,w,h);if(media.readyState>=2&&media.videoWidth)cover(media,w,h,true);
  else paintText('Video karaoke',h*.5,28,'#c2d8eb',true);
 }else{
  drawBackground(w,h);
  if(!current){
   paintText('KARAOKE',h*.34,24,'#a6d9ef');paintText('TU VOZ',h*.49,68,appearance.activeColor,true);paintText('Seleccioná una canción para comenzar',h*.68,25,appearance.inactiveColor); 
  }else{
   ctx.font='18px "Segoe UI",sans-serif';ctx.fillStyle='#a6d9ef';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(nameOf(current.file),w/2,h*.08,w*.88);
   const lines=current.lines||[],at=currentLine(lines,(media.currentTime||0)+offset);
   if(!lines.length)paintText('Sin letra LRC',h*.5,30,appearance.inactiveColor);
   else{
    if(at<0){paintText('Prepará tu voz…',h*.34,Math.max(24,appearance.fontSize-10),appearance.inactiveColor);paintText(lines[0].text,h*.58,appearance.fontSize,appearance.inactiveColor,true);if(lines[1])paintText(lines[1].text,h*.79,Math.max(24,appearance.fontSize-10),appearance.inactiveColor);}
    else {if(lines[at-1])paintText(lines[at-1].text,h*.29,Math.max(24,appearance.fontSize-10),appearance.inactiveColor);paintText(lines[at].text,h*.52,appearance.fontSize,appearance.activeColor,true);if(lines[at+1])paintText(lines[at+1].text,h*.76,Math.max(24,appearance.fontSize-10),appearance.inactiveColor);}
   }
  }
 }
 updateTime();
}
async function fullStage(){const s=$('stage');if(document.fullscreenElement){await document.exitFullscreen();return}if(s.classList.contains('pseudo-full')){s.classList.remove('pseudo-full');return}try{if(s.requestFullscreen){await s.requestFullscreen();return}}catch{}s.classList.add('pseudo-full')}
function openSinger(){
 if(displayWindow&&!displayWindow.closed){displayWindow.focus();return}
 if(!screen.captureStream){setStatus('La pantalla independiente no está disponible en este navegador. Usá Pantalla completa.');return}
 displayWindow=window.open('./cantante.html','tuvozSinger','popup,width=1024,height=640');if(!displayWindow){setStatus('El navegador bloqueó la ventana. Permití ventanas emergentes para este sitio.');return}
 displayStream?.getTracks().forEach(t=>t.stop());displayStream=screen.captureStream(appearance.eco?20:30);let tries=0;const timer=setInterval(()=>{if(displayWindow.closed||++tries>100){clearInterval(timer);displayStream?.getTracks().forEach(t=>t.stop());return}
  try{if(typeof displayWindow.connectStage==='function'){displayWindow.connectStage(displayStream);clearInterval(timer);setStatus('Pantalla cantante abierta. Arrastrala al segundo monitor.')}}catch{}
 },100);
}
function help(install=false){
 const el=$('helpText');el.replaceChildren();
 const items=install?['Para instalar en Windows o Android: abrí la aplicación en Chrome o Edge desde una dirección HTTPS y elegí Instalar aplicación (o Agregar a pantalla de inicio).','En iPhone/iPad: abrí en Safari, tocá Compartir y elegí Agregar a pantalla de inicio.','Una vez que aparezca “Listo sin conexión”, podés cerrar y abrir la aplicación sin Internet. Los archivos se eligen desde el dispositivo o se guardan en la biblioteca local.']:['Agregá archivos MP3/FLAC/WAV con sus LRC y videos MP4/WebM. Para vincular automáticamente un LRC, agregá ambos archivos o la carpeta; deben tener el mismo nombre.','Seleccioná una canción y presioná Reproducir. En PC también podés hacer doble clic. Usá Pitch, Tempo y Sincronía LRC; guardá los ajustes individuales.','Guardar lista exporta nombres, orden y letras/ajustes (no audio ni video). Guardar en biblioteca almacena una copia privada en este navegador, sujeto a espacio y permisos.','Pantalla cantante abre una ventana sin audio adicional; arrastrala al segundo monitor y elegí Pantalla completa. En teléfonos usá la pantalla completa del escenario.','El cambio de tono usa procesamiento granular local y puede tener pequeñas variaciones de calidad o latencia; el navegador determina los formatos de audio y video compatibles.'];
 for(const item of items){const p=document.createElement('p');p.textContent=item;el.append(p)}$('helpDialog').showModal();
}
// UI wiring
$('add').onclick=()=>$('files').click();$('folder').onclick=()=>$('folderFiles').click();
for(const id of ['files','folderFiles'])$(id).onchange=async e=>{const files=[...e.target.files];e.target.value='';await addFiles(files)};
$('songs').ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'};$('songs').ondrop=e=>{e.preventDefault();addFiles(e.dataTransfer.files)};
$('search').oninput=renderList;$('filter').onchange=renderList;
$('play').onclick=play;$('pause').onclick=()=>media.pause();$('stop').onclick=stop;$('next').onclick=()=>step(1);$('previous').onclick=()=>step(-1);
$('remove').onclick=removeCurrent;$('up').onclick=()=>moveCurrent(-1);$('down').onclick=()=>moveCurrent(1);
$('sort').onclick=()=>{tracks.sort((a,b)=>a.name.localeCompare(b.name,'es',{numeric:true}));renderList();markDirty()};
$('clear').onclick=()=>showConfirm('Vaciar lista','¿Quitar todas las canciones de la lista? Los archivos originales no se borrarán. Para actualizar la biblioteca guardada, pulsá Guardar después.',()=>{tracks=[];unload();pendingList=[];markDirty();setStatus('Lista vaciada.')});
$('cancelConfirm').onclick=()=>{$('confirmDialog').close();confirmAction=null};$('okConfirm').onclick=()=>{$('confirmDialog').close();confirmAction?.();confirmAction=null};
$('exportList').onclick=()=>$('exportDialog').showModal();
$('exportJson').onclick=()=>{download(JSON.stringify({app:'Karaoke TU VOZ PWA',version:1,tracks:playlistEntries()},null,2),'TU_VOZ_Lista.json','application/json');$('exportDialog').close()};
$('exportM3u').onclick=()=>{download('#EXTM3U\n'+tracks.map(t=>t.path.replace(/[\r\n]/g,'')).join('\n')+'\n','TU_VOZ_Lista.m3u8','audio/x-mpegurl');$('exportDialog').close()};
$('importList').onclick=()=>$('playlistFile').click();$('playlistFile').onchange=e=>{importPlaylist(e.target.files[0]);e.target.value=''};
$('saveLibrary').onclick=saveLibrary;
$('attachLrc').onclick=()=>$('lrcFile').click();$('lrcFile').onchange=async e=>{const t=current,f=e.target.files[0];e.target.value='';if(!t||!f)return;applyLyrics(t,await readText(f));renderList();updateControls();markDirty();setStatus('Letra vinculada: '+f.name)};
$('editLrc').onclick=()=>{if(current){$('lrcText').value=current.lrc||'';$('lrcDialog').showModal()}};
$('insertTime').onclick=()=>{const s=media.currentTime||0,ms=Math.floor((s%1)*100),input=$('lrcText'),mark='['+fmt(s)+'.'+String(ms).padStart(2,'0')+']';const p=input.selectionStart;input.setRangeText(mark,p,input.selectionEnd,'end');input.focus()};
$('applyLrc').onclick=()=>{if(current){applyLyrics(current,$('lrcText').value);markDirty();renderList();updateControls();setStatus(current.lines.length+' línea(s) sincronizada(s).')}$('lrcDialog').close()};
$('downloadLrc').onclick=()=>{if(current)download($('lrcText').value,nameOf(current.file)+'.lrc','text/plain;charset=utf-8')};
$('pitch').oninput=e=>setPitch(e.target.value);$('pitchDown').onclick=()=>setPitch(pitch-1);$('pitchUp').onclick=()=>setPitch(pitch+1);$('pitchReset').onclick=()=>setPitch(0);
$('tempo').oninput=e=>setTempo(e.target.value);$('tempoDown').onclick=()=>setTempo(tempo-5);$('tempoUp').onclick=()=>setTempo(tempo+5);$('tempoReset').onclick=()=>setTempo(100);
$('offset').oninput=e=>setOffset(e.target.value);$('offsetDown').onclick=()=>setOffset(offset-.1);$('offsetUp').onclick=()=>setOffset(offset+.1);$('offsetReset').onclick=()=>setOffset(0);
$('volume').oninput=e=>setVolume(e.target.value);$('saveTuning').onclick=saveTuning;
for(const id of ['autoplay','rememberTuning']){$(id).checked=prefs[id];$(id).onchange=e=>{prefs[id]=e.target.checked;setJSON('tuvoz.prefs',prefs)}}
$('seek').onpointerdown=()=>seekDragging=true;$('seek').oninput=e=>{if(current&&Number.isFinite(media.duration)){media.currentTime=+e.target.value;$('elapsed').textContent=fmt(media.currentTime)}};$('seek').onchange=()=>seekDragging=false;$('seek').onpointerup=()=>seekDragging=false;$('seek').onpointercancel=()=>seekDragging=false;
for(const ev of ['loadedmetadata','loadeddata','play','pause','durationchange','emptied'])media.addEventListener(ev,()=>{updateControls();for(const track of media.textTracks)track.mode='disabled'});
media.addEventListener('ended',()=>{if(prefs.autoplay&&tracks.indexOf(current)<tracks.length-1)step(1);else{updateControls();setStatus('Canción finalizada.')}});
media.addEventListener('error',()=>{if(current&&media.error)setStatus('Formato no compatible con este navegador: '+current.name+'. Probá MP4 H.264/AAC, MP3 o WAV.')});
$('appearance').onclick=()=>{syncAppearance();$('appearanceDialog').showModal()};$('smaller').onclick=()=>{appearance.fontSize=clamp(appearance.fontSize-2,24,72);saveAppearance()};$('larger').onclick=()=>{appearance.fontSize=clamp(appearance.fontSize+2,24,72);saveAppearance()};
$('chooseBackground').onclick=()=>$('bgFile').click();$('bgFile').onchange=e=>{loadBackground(e.target.files[0]);e.target.value=''};
$('resetAppearance').onclick=()=>{appearance={...defaults};bgVideo.pause();saveAppearance();setStatus('Apariencia restablecida.')};
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).close());
$('fullscreen').onclick=fullStage;$('exitFull').onclick=fullStage;$('singer').onclick=openSinger;
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('stage').classList.remove('pseudo-full');if(['INPUT','TEXTAREA','SELECT','BUTTON'].includes(document.activeElement.tagName)||document.querySelector('dialog[open]'))return;if(e.code==='Space'){e.preventDefault();media.paused?play():media.pause()}if(e.key==='ArrowRight'&&e.altKey)step(1);if(e.key==='ArrowLeft'&&e.altKey)step(-1)});
$('help').onclick=()=>help(false);
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('install').textContent='↓ Instalar app'});
$('install').onclick=async()=>{if(deferredInstall){await deferredInstall.prompt();await deferredInstall.userChoice;deferredInstall=null}else help(true)};
window.addEventListener('appinstalled',()=>{$('install').textContent='App instalada';$('install').disabled=true});
if(matchMedia('(display-mode: standalone)').matches||navigator.standalone){$('install').textContent='App instalada';$('install').disabled=true}
if('serviceWorker'in navigator){
 const checkOffline=async()=>{try{
  const cache=await caches.open('tu-voz-pwa-1.1.0');
  if(await cache.match('./app-1.1.js')&&await cache.match('./style-1.1.css')&&await cache.match('./index.html')){
   ready=true;$('offlineStatus').textContent='● Listo sin conexión';$('offlineStatus').classList.add('ready');
  }else if(!ready)$('offlineStatus').textContent='Actualizando modo offline…';
 }catch{$('offlineStatus').textContent='No se pudo preparar el modo offline'}};
 navigator.serviceWorker.addEventListener('controllerchange',checkOffline);
 navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(checkOffline).catch(()=>$('offlineStatus').textContent='Abrí con HTTPS o localhost para instalar');
}else $('offlineStatus').textContent='Modo offline no disponible aquí';
refreshFontOptions();syncAppearance();setVolume(prefs.volume);setPitch(0);setTempo(100);setOffset(0);renderList();updateControls();restoreLibrary();restoreImportedFonts();requestAnimationFrame(draw);
