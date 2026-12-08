import {createWebCommerce} from './web-commerce.js?v=20261208-newest-catalog';
import {normalize, money, prepareIndex, filterIndex, telegramUrl, whatsappUrl, bannerUrl, languageLabel,catalogDataPath} from "./catalog-core.js?v=20261030-recent";
import {emptyCorrections,fetchCorrections,applyCorrections} from "./language-overrides.js?v=20261104-exclusions";
import {createWebAccount,webRequest} from "./web-account.js?v=20261208-cart-all-titles";
import {setupTitleRequests} from './title-requests.js?v=20261208-request-copy';
const $ = selector => document.querySelector(selector);
const BATCH = 36;
let index = null, byId = null, indexPromise = null, manifestPromise = null;
let matches = [], shown = 0, generation = 0, routeGeneration = 0, debounce = null;
let activePage = "home", indexVersion = "", catalogInitialized = false;
let channelFilter='all';
let webProducts=null, webProductsRequest=null;
const pages = new Map(),dataRoots=new Map();
const seriesDialog=$('#series-dialog');
let modalOrigin=null,restoreModal=true,lastScreenHash=null;
function closeSeries(restore=true){restoreModal=restore;if(seriesDialog.open){seriesDialog.close();restoreSeries();}}
function openSeries(id,opener=null){
  if(!seriesDialog.open&&modalOrigin)restoreSeries();
  if(!seriesDialog.open){
    modalOrigin={x:window.scrollX,y:window.scrollY,opener,hash:lastScreenHash||'#/catalogo',rootOverflow:document.documentElement.style.overflow,bodyOverflow:document.body.style.overflow};
    restoreModal=true;document.documentElement.style.overflow='hidden';document.body.style.overflow='hidden';
    seriesDialog.showModal();
    seriesDialog.scrollTop=0;
  }
  detail(id,++routeGeneration);
}
function restoreSeries(){
  const origin=modalOrigin;modalOrigin=null;
  if(!origin)return;
  ++routeGeneration;
  document.documentElement.style.overflow=origin.rootOverflow;document.body.style.overflow=origin.bodyOverflow;
  if(restoreModal){
    if(location.hash.startsWith('#/serie/'))history.replaceState(history.state,'',origin.hash);
    origin.opener?.isConnected&&origin.opener.focus({preventScroll:true});
    window.scrollTo({top:origin.y,left:origin.x,behavior:'instant'});
    document.title='Shortflix | Mini Séries';
  }
}
seriesDialog.addEventListener('close',()=>{if(!seriesDialog.open)restoreSeries();});
$('#close-series').onclick=()=>closeSeries();
seriesDialog.addEventListener('click',event=>{if(event.target===seriesDialog)closeSeries();});
document.addEventListener('click',event=>{
  const link=event.target.closest?.('a[href^="#/serie/"]');
  if(!link||event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  let id;try{id=decodeURIComponent(link.getAttribute('href').slice(8));}catch{return;}
  openSeries(id,link);
});
let metadataPromise=null;
function metadata(){
 if(!metadataPromise)metadataPromise=fetchCorrections("data/language-overrides.json").then(value=>{$("#language-notice").hidden=true;return value;}).catch(()=>{$("#language-notice").hidden=false;return emptyCorrections();});
 return metadataPromise;
}
async function json(path) {
  const response = await fetch(path, {cache:path.startsWith("data/manifest.json")?"no-store":"default"});
  if (!response.ok) throw new Error("Não foi possível carregar o catálogo. Verifique sua conexão e tente novamente.");
  return response.json();
}
async function manifest() {
  if (!manifestPromise) manifestPromise = json("data/manifest.json").then(info=>{dataRoots.set(info.version,catalogDataPath(info));return info;}).catch(error => {manifestPromise=null;throw error;});
  return manifestPromise;
}
async function ensureIndex() {
  if (index) return index;
  if (!indexPromise) indexPromise = (async () => {
    const info = await manifest(); indexVersion=info.version;
    const [data,corrections] = await Promise.all([
      json(`${dataRoots.get(info.version)}search-index.json?v=${encodeURIComponent(info.version)}`),
      metadata()
    ]);
    if (!Array.isArray(data.items) || data.items.length !== info.total) throw new Error("Catálogo incompleto. Tente novamente.");
    index=prepareIndex(applyCorrections(data.items,corrections)); byId=new Map(index.map(item=>[item.id,item]));
    populateFilters();
    return index;
  })().catch(error=>{indexPromise=null;throw error;});
  return indexPromise;
}
function populateFilters(){
  if($("#genre").disabled){$("#genre").value="all";return;}
  for(const [selector,values,emptyLabel] of [["#genre",index.flatMap(item=>item.genres||[]),"Nenhum gênero cadastrado"]]){
    const select=$(selector),selected=select.value,unique=new Map();
    for(const value of values)if(!unique.has(normalize(value)))unique.set(normalize(value),value);
    while(select.options.length>1)select.remove(1);
    for(const [key,label] of [...unique].sort((a,b)=>a[1].localeCompare(b[1],"pt-BR"))){const option=new Option(label,key);select.add(option);}
    if(!unique.size&&emptyLabel){const option=new Option(emptyLabel,"");option.disabled=true;select.add(option);}
    select.value=[...select.options].some(option=>option.value===selected)?selected:"all";
  }
}
async function page(number, version = indexVersion) {
  const key=version+":"+number;
  if (pages.has(key)) {const cached=pages.get(key); pages.delete(key);pages.set(key,cached);return cached;}
  const request=json(`${dataRoots.get(version)||"data/"}pages/${String(number).padStart(3,"0")}.json?v=${encodeURIComponent(version)}`).then(data=>data.items).catch(error=>{pages.delete(key);throw error;});
  pages.set(key,request);
  if (pages.size>10) pages.delete(pages.keys().next().value);
  return request;
}
async function resolveItems(entries) {
  const numbers=[...new Set(entries.map(item=>item.page))];
  const records=[];
  // Keep page requests bounded even for an alphabetically sorted result set.
  for(let offset=0;offset<numbers.length;offset+=4) {
    const batches=await Promise.all(numbers.slice(offset,offset+4).map(number=>page(number)));
    records.push(...batches.flat());
  }
  const map=new Map(records.map(item=>[item.id,item]));
  return entries.map(entry=>{const item=map.get(entry.id);if(!item)throw new Error("Título indisponível no catálogo.");return {...item,title:entry.title,originalTitle:item.title,aliases:entry.aliases,language:entry.language,previewUrl:entry.previewUrl,genres:entry.genres,origin:entry.origin};});
}
function poster(item, detailed=false) {
  const wrapper=document.createElement("div");wrapper.className="poster";
  const fallback=document.createElement("span");fallback.className="fallback";fallback.textContent=item.title;wrapper.append(fallback);
  const src=bannerUrl(item.banner);
  if(src){const image=document.createElement("img");image.alt=`Capa de ${item.title}`;image.loading=detailed?"eager":"lazy";image.decoding="async";image.src=src;
    image.addEventListener("load",()=>{fallback.hidden=true;},{once:true});image.addEventListener("error",()=>{image.remove();fallback.hidden=false;},{once:true});wrapper.append(image);}
  return wrapper;
}
function card(item) {
  const article=document.createElement("article");article.className="card";
  const link=document.createElement("a");link.className="card-link";link.href=`#/serie/${encodeURIComponent(item.id)}`;
  const body=document.createElement("div");body.className="card-body";
  const title=document.createElement("h2");title.textContent=item.title;
  const bottom=document.createElement("div");bottom.className="card-bottom";
  const availability=document.createElement("span");availability.className="card-availability";availability.dataset.productId=item.id;
  markAvailability(availability);
  const prices=document.createElement("div");prices.className="catalog-prices";
  for(const [channel,label,amount,symbol] of [
    ["site","No site:",6,"🛒\uFE0E"],
    ["telegram","Telegram:",5,"➤"]
  ]){
    const row=document.createElement("span");row.className=`catalog-price catalog-price--${channel}`;
    const icon=document.createElement("span");icon.className="catalog-price-icon";icon.setAttribute("aria-hidden","true");icon.textContent=symbol;
    const value=document.createElement("strong");value.textContent=money(amount);
    row.append(icon,document.createTextNode(label+" "),value);
    prices.append(row);
  }
  bottom.append(availability,prices);
  const cover=poster(item);
  if(item.language==="dublado"||item.language==="legendado"){
    const language=document.createElement("span");language.className="cover-language";
    language.textContent=languageLabel(item.language);
    cover.append(language);
  }
  body.append(title,bottom);link.append(cover,body);article.append(link);return article;
}
function markAvailability(label) {
  const enabled=webProducts?.has(label.dataset.productId);
  label.hidden=!webProducts;
  label.classList.toggle('available',enabled===true);
  label.textContent=enabled?'No site - assistir agora':'Ainda não está no site - Peça para colocar';
}
function loadWebProducts(){
  if(!webProductsRequest)webProductsRequest=webRequest('/products/web').then(data=>{
    if(!Array.isArray(data.product_ids)||data.product_ids.some(id=>!/^mini_[a-f0-9]{12}$/.test(id)))throw Error('Não foi possível consultar os títulos disponíveis no site.');
    webProducts=new Set(data.product_ids);
    document.querySelectorAll('.card-availability').forEach(markAvailability);
    if(activePage==='list')renderList();
    return webProducts;
  }).catch(error=>{webProductsRequest=null;throw error;});
  return webProductsRequest;
}
function message(text, retry=null) {
  const box=$("#catalog-message");box.replaceChildren();box.textContent=text;box.hidden=false;
  if(retry){const button=document.createElement("button");button.className="button secondary";button.textContent="Tentar novamente";button.onclick=retry;box.append(document.createElement("br"),button);}
}
function updateCount() {
  $("#result-count").textContent=`${matches.length.toLocaleString("pt-BR")} títulos encontrados · ${shown.toLocaleString("pt-BR")} exibidos`;
}
async function appendBatch(token=generation) {
  const button=$("#more");button.disabled=true;button.textContent="Carregando…";
  const start=shown;
  try {
    const items=await resolveItems(matches.slice(start,start+BATCH));
    if(token!==generation)return;
    const fragment=document.createDocumentFragment();items.forEach(item=>fragment.append(card(item)));$("#grid").append(fragment);
    shown+=items.length;$("#catalog-message").hidden=true;updateCount();
    if(!matches.length)message("Nenhuma minissérie encontrada. Tente outro nome ou limpe os filtros.");
  } catch(error) {if(token===generation)message(error.message,()=>appendBatch(generation));}
  finally {if(token===generation){button.disabled=false;button.hidden=shown>=matches.length;button.textContent=`Mostrar mais · ${Math.min(BATCH,matches.length-shown)} títulos`;}}
}
async function searchCatalog() {
  const token=++generation;
  shown=0;$("#grid").replaceChildren();$("#more").hidden=true;$("#catalog-message").hidden=true;$("#result-count").textContent="Buscando títulos…";
  try {
    await ensureIndex();if(token!==generation)return;
    $('[data-channel="all"]').textContent=`Todas · ${index.length.toLocaleString("pt-BR")} séries`;
    let candidates=index;
    if(channelFilter==='web'){
      const enabled=await loadWebProducts();if(token!==generation)return;
      candidates=index.filter(item=>enabled.has(item.id));
    }else loadWebProducts().catch(()=>{});
    matches=filterIndex(candidates,$("#search").value,$("#language").value,$("#genre").value);catalogInitialized=true;
    await appendBatch(token);
  } catch(error) {if(token===generation){$("#result-count").textContent="Catálogo indisponível";message(error.message,searchCatalog);}}
}
function externalLink(text,url,className) {
  const link=document.createElement("a");link.textContent=text;link.href=url;link.className=`button ${className}`;link.target="_blank";link.rel="noopener noreferrer";return link;
}
async function detail(id,token) {
  const content=$("#detail-content");content.textContent="Carregando título…";
  try {
    await ensureIndex();const entry=byId.get(id);
    if(!entry)throw new Error("Título não encontrado. Volte ao catálogo e escolha uma minissérie.");
    const [item]=await resolveItems([entry]);if(token!==routeGeneration)return;
    const layout=document.createElement("article");layout.className="detail";
    const body=document.createElement("div");body.className="series-info";
    const eyebrow=document.createElement("p");eyebrow.className="eyebrow";eyebrow.textContent="SHORTFLIX · MINI SÉRIES";
    const title=document.createElement("h2");title.id="series-heading";title.textContent=item.title;seriesDialog.setAttribute("aria-labelledby",title.id);
    const lang=document.createElement("span");lang.className="badge";lang.textContent=languageLabel(item.language);
    const price=document.createElement("strong");price.className="detail-price";price.textContent=money(6);
    const code=document.createElement("p");code.className="product-id";code.textContent=`ID da série: ${item.id}`;
    const actions=document.createElement("div");actions.className="actions";actions.append(externalLink("Comprar no Telegram - R$ 5,00 ↗",telegramUrl(item),"primary"),externalLink("Suporte pelo WhatsApp ↗",whatsappUrl(item),"whatsapp"));
    const requestSeries=document.createElement("button");requestSeries.type="button";requestSeries.className="button primary request-series-button";requestSeries.textContent="Solicitar para assistir no site - R$ 6,00";
    requestSeries.onclick=()=>window.dispatchEvent(new CustomEvent('shortflix:request-title',{detail:{opener:requestSeries,title:item.title,productId:item.id,referenceUrl:'https://shortflix.com.br/miniseries/#/serie/'+item.id}}));
    actions.insertBefore(requestSeries,actions.lastElementChild);
    if(item.previewUrl) actions.prepend(externalLink("Assistir prévia ↗",item.previewUrl,"secondary preview-button"));
    const genres=document.createElement("p");genres.className="muted detail-genres";genres.hidden=!item.genres?.length;genres.textContent=item.genres?.length?`Gêneros: ${item.genres.join(" · ")}`:"";
    const note=document.createElement("p");note.className="muted detail-note";note.textContent="No Telegram, a compra e a entrega são feitas pelo bot oficial. O WhatsApp é exclusivo para suporte. Os títulos habilitados para a Web aparecem em Assistir na Shortflix.";
    body.append(eyebrow,title,lang,genres,price,code,actions,note);layout.append(poster(item,true),body);content.replaceChildren(layout);document.title=`${item.title} | Shortflix`;$('#close-series').focus({preventScroll:true});addListAction(item,title);webAccount.enhance(item,actions,body);
  }catch(error){if(token!==routeGeneration)return;content.textContent=error.message;const retry=document.createElement("button");retry.className="button secondary";retry.textContent="Tentar novamente";retry.onclick=()=>detail(id,routeGeneration);content.append(document.createElement("br"),retry);}
}
function show(screen) {
  (screen==='home'?$('#home-catalog-results'):$('#catalog-screen')).append(catalogResults);
  for(const [id,name]of [["home","home"],["catalog-screen","catalog"],["support-screen","support"],["account-screen","account"],["list-screen","list"],["web-commerce-screen","web-commerce"]])$("#"+id).hidden=name!==screen;
  const navPage=screen==='web-commerce'?(location.hash.startsWith('#/minhas-compras')?'list':'home'):screen==='catalog'?'home':screen;
  document.querySelectorAll("[data-nav]").forEach(link=>{if(link.dataset.nav===navPage)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");});
  activePage=screen;window.scrollTo({top:0,behavior:"instant"});$("#main").focus({preventScroll:true});
}
function route() {
  const token=++routeGeneration;const raw=location.hash.slice(1)||"/";const [path,params]=raw.split("?");
  const query=new URLSearchParams(params||"");
  document.title="Shortflix | Mini Séries";
  if(path.startsWith('/conta/')){commerce.leave();closeSeries(false);show('account');webAccount.route(path,new URLSearchParams(params||''));return;}
  webAccount.leave();
  if(['/assistir','/minhas-compras','/checkout'].includes(path)){closeSeries(false);commerce.route(path,{focusSearch:path==='/assistir'&&new URLSearchParams(params).has('pesquisar')});return;}
  
  commerce.leave();
  if(path.startsWith("/serie/")){if(!lastScreenHash||activePage==='account'){show("catalog");if(!catalogInitialized)searchCatalog();lastScreenHash="#/catalogo";}let id;try{id=decodeURIComponent(path.slice(7));}catch{id="";}openSeries(id);return;}
  closeSeries(false);lastScreenHash=location.hash||"#/";
  if(path==="/minha-lista"){show("list");renderList();return;}
  if(path==="/"||path==="/catalogo"){
    const requestedChannel=query.get("disponibilidade")==="site"?"web":"all";
    if(channelFilter!==requestedChannel){
      channelFilter=requestedChannel;
      catalogInitialized=false;
      catalogResults.querySelectorAll('[data-channel]').forEach(button=>{
        button.setAttribute('aria-pressed',String(button.dataset.channel===channelFilter));
      });
    }
  }
  if(path==="/catalogo") {
    show("catalog");const requested=new URLSearchParams(params||"").get("idioma");
    if(requested&&["dublado","legendado","nao-informado"].includes(requested)){$("#language").value=requested;searchCatalog();}
    else if(!catalogInitialized)searchCatalog();
    if(new URLSearchParams(params||" ").has("pesquisar")) $("#search").focus({preventScroll:true});
    return;
  }
  show(path==="/suporte"?"support":"home");
  if(activePage === "home"&&!catalogInitialized)searchCatalog();
}
$("#filters").addEventListener("submit",event=>{event.preventDefault();clearTimeout(debounce);searchCatalog();});
$("#search").addEventListener("input",()=>{clearTimeout(debounce);++generation;debounce=setTimeout(searchCatalog,180);});
for(const selector of ["#language","#genre"])$(selector).addEventListener("change",()=>{clearTimeout(debounce);searchCatalog();});
$("#clear").onclick=()=>{clearTimeout(debounce);$("#search").value="";$("#language").value="all";$("#genre").value="all";searchCatalog();};
$("#more").onclick=()=>appendBatch(generation);
document.querySelector(".skip").addEventListener("click",event=>{event.preventDefault();$("#main").focus();});
const webAccount=createWebAccount({createPoster:poster,loadProduct:async id=>{
  await ensureIndex();const entry=byId.get(id);
  if(!entry)throw new Error('Título indisponível');
  return (await resolveItems([entry]))[0];
}});
const listPrefix='shortflix:shopping-list:';
let accountChecked=false;
function listKey(){
  const account=webAccount.accountKey();
  return account?listPrefix+account:null;
}
function readList(key){
  try{
    const items=JSON.parse(localStorage.getItem(key)||'[]');
    return Array.isArray(items)?items.filter(item=>/^mini_[a-f0-9]{12}$/.test(item?.id)&&typeof item.title==='string'):[];
  }catch{return [];}
}
function saveList(key,items){
  try{localStorage.setItem(key,JSON.stringify(items));return true;}
  catch{return false;}
}
function updateListAction(button){
  const key=listKey();
  button.textContent=key&&readList(key).some(entry=>entry.id===button.dataset.listAction)
    ?'Remover do carrinho':'Adicionar ao carrinho';
}
function addListAction(item,title){
  const button=document.createElement('button');
  button.type='button';button.className='button secondary';button.dataset.listAction=item.id;
  const status=document.createElement('p');status.className='muted';status.setAttribute('role','status');status.hidden=true;
  button.onclick=()=>{
    const key=listKey();
    if(!key){
      const login=document.createElement('a');login.href='#/conta/login';login.textContent='Entrar na minha conta';
      status.replaceChildren('Entre na sua conta para adicionar a série. ',login);
      status.hidden=false;
      return;
    }
    const items=readList(key),saved=items.some(entry=>entry.id===item.id);
    const next=saved?items.filter(entry=>entry.id!==item.id):[...items,{id:item.id,title:item.title}];
    status.hidden=false;
    status.textContent=saveList(key,next)?(saved?'Removida do carrinho.':'Adicionada ao carrinho. Veja em Minha lista.'):'Não foi possível atualizar seu carrinho neste navegador.';
    updateListAction(button);
  };
  title.after(button,status);
  updateListAction(button);
}
function renderList(){
  const key=listKey(),status=$('#list-status'),container=$('#list-items'),subtotal=$('#list-subtotal');
  container.replaceChildren();subtotal.hidden=true;
  $('#list-login').hidden=!!key||!accountChecked;
  if(!key){status.textContent=accountChecked?'Entre na sua conta para colocar séries no carrinho e comprá-las depois':'Consultando sua conta…';return;}
  const items=readList(key);
  status.textContent=items.length?'Seu carrinho fica salvo neste navegador.':'Seu carrinho está vazio. Abra uma série no catálogo para adicioná-la.';
  for(const item of items){
    const row=document.createElement('article');row.className='list-item';
    const cover=document.createElement('div');cover.className='list-cover';cover.append(poster(item));
    const content=document.createElement('div');content.className='list-item-content';
    const title=document.createElement('h2');title.textContent=item.title;
    const actions=document.createElement('div');actions.className='list-item-actions';
    const link=document.createElement('a');link.href=`#/serie/${item.id}`;link.className='button list-buy';
    link.textContent='Comprar';link.setAttribute('aria-label',`Comprar ${item.title}`);
    const remove=document.createElement('button');remove.type='button';remove.className='text-button';remove.textContent='Remover';
    remove.setAttribute('aria-label',`Remover ${item.title} do carrinho`);
    remove.onclick=()=>{
      if(key!==listKey())return;
      if(saveList(key,readList(key).filter(entry=>entry.id!==item.id))){renderList();container.querySelector('a')?.focus();}
      else status.textContent='Não foi possível remover o título neste navegador.';
    };
    actions.append(link,remove);content.append(title,actions);row.append(cover,content);container.append(row);
    ensureIndex().then(async()=>{
      const entry=byId.get(item.id);
      if(!entry||!row.isConnected)return;
      const [record]=await resolveItems([entry]);
      if(row.isConnected)cover.replaceChildren(poster(record));
    }).catch(()=>{});
  }
  if(items.length&&!webProducts)loadWebProducts().catch(()=>{});
  const webCount=items.filter(item=>webProducts?.has(item.id)).length;
  if(webCount){subtotal.hidden=false;subtotal.textContent=`Subtotal dos títulos disponíveis no site: ${money(webCount*6)}`;}
}
window.addEventListener('shortflix:account-change',()=>{
  if(activePage==='list')renderList();
  const action=$('[data-list-action]');
  if(action)updateListAction(action);
});
window.addEventListener('storage',event=>{if(activePage==='list'&&event.key===listKey())renderList();});
window.addEventListener('shortflix:checkout',()=>closeSeries(false));
window.addEventListener('shortflix:open-owned-purchase',()=>closeSeries(false));
const commerce=createWebCommerce({
 createCard:card,
 show,
 async orderProductIds(ids){
  await ensureIndex();
  return [...ids].sort((a,b)=>(byId.get(b)?.catalogOrder??0)-(byId.get(a)?.catalogOrder??0));
 },
 async loadProduct(id){
  await ensureIndex();const entry=byId.get(id);if(!entry)throw Error('Unavailable');return (await resolveItems([entry]))[0];
 }
});
let catalogRefresh=null,lastCatalogCheck=0;
function canRefreshCatalog(){
 return document.visibilityState!=='hidden'&&!seriesDialog.open&&
  (activePage==='home'||activePage==='catalog'||(activePage==='web-commerce'&&location.hash==='#/assistir'));
}
function checkCatalogUpdates(){
 if(!canRefreshCatalog()||catalogRefresh||Date.now()-lastCatalogCheck<15000)return catalogRefresh;
 lastCatalogCheck=Date.now();
 catalogRefresh=(async()=>{
  await ensureIndex();
  const current=await manifest(),info=await json('data/manifest.json?refresh='+Date.now());
  const corrections=await fetchCorrections('data/language-overrides.json?refresh='+Date.now());
  if(info.version===indexVersion&&JSON.stringify(corrections)===JSON.stringify(await metadata()))return;
  if(info.total<current.total)throw Error('Incomplete catalog update');
  const root=catalogDataPath(info),data=await json(root+'search-index.json?v='+encodeURIComponent(info.version));
  if(!Array.isArray(data.items)||data.items.length!==info.total)throw Error('Incomplete catalog update');
  const next=prepareIndex(applyCorrections(data.items,corrections));
  if(!canRefreshCatalog())return;
  ++generation;pages.clear();index=next;indexVersion=info.version;byId=new Map(next.map(item=>[item.id,item]));
  dataRoots.set(info.version,root);manifestPromise=Promise.resolve(info);indexPromise=Promise.resolve(next);metadataPromise=Promise.resolve(corrections);
  populateFilters();catalogInitialized=false;
  const hash=location.hash,x=window.scrollX,y=window.scrollY;
  if(activePage==='home'||activePage==='catalog'){
   await searchCatalog();
   if(location.hash===hash&&!seriesDialog.open)window.scrollTo({left:x,top:y,behavior:'instant'});
  }else if(hash==='#/assistir')await commerce.route('/assistir');
 })().catch(()=>{/* Keep the last complete catalog available when refresh fails. */}).finally(()=>{catalogRefresh=null;});
 return catalogRefresh;
}
window.addEventListener('focus',checkCatalogUpdates);
window.addEventListener('hashchange',checkCatalogUpdates);
document.addEventListener('visibilitychange',checkCatalogUpdates);
setInterval(checkCatalogUpdates,90000);
// One shared search/pagination DOM, moved rather than duplicated across routes.
const catalogResults=document.createElement('div');catalogResults.id='catalog-results';
for(const element of [...$('#catalog-screen').children])if(!element.classList.contains('section-heading'))catalogResults.append(element);
catalogResults.querySelectorAll('[data-channel]').forEach(button=>{
 button.onclick=()=>{
  if(button.dataset.channel===channelFilter)return;
  clearTimeout(debounce);
  const [path,params]=(location.hash.slice(1)||'/').split('?');
  const query=new URLSearchParams(params);
  if(button.dataset.channel==='web')query.set('disponibilidade','site');
  else query.delete('disponibilidade');
  history.pushState(history.state,'','#'+path+(query.size?'?'+query:''));
  route();
 };
});
setupTitleRequests(catalogResults,ensureIndex);
catalogResults.append(catalogResults.querySelector('.title-request-entry'));
catalogResults.querySelector('#catalog-tutorial').onclick=()=>$('#catalog-tutorial-dialog').showModal();
window.addEventListener("hashchange",route);route();
webAccount.start().finally(()=>{accountChecked=true;if(activePage==='list')renderList();});
