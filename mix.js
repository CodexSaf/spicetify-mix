// Mix by CODEXSAF 1.1.0
(() => {
  const shuffle = list => {
    const out = [...list];
    for (let i=out.length-1;i>0;i--) {
      const j = Math.floor(Math.random()*(i+1));
      [out[i],out[j]] = [out[j],out[i]];
    }
    return out;
  };
  const quota = (n,p) => Math.round(n*p/100);
  const valid = t => t?.uri?.startsWith('spotify:track:') && t.artists?.[0]?.name && t.is_playable !== false;
  const artist = t => t.artists[0].name.toLowerCase();
  const day=86400000;
  function summarize(events,days,field,now=Date.now()){
    const counts=new Map();
    for(const t of events){
      if(!(t.at>now-day*days && t.at<=now)) continue;
      const name=(field==='artist'?t.artists[0].name:t[field])||'Не определён';
      counts.set(name,(counts.get(name)||0)+1);
    }
    return [...counts].sort((a,b)=>b[1]-a[1]);
  }
  function balance(pool,plays,weight,top){
    if(!weight) return pool;
    const scores=new Map();
    plays.slice(0,100).forEach((t,i)=>{
      const a=artist(t);
      scores.set(a,(scores.get(a)||0)+(top?1:1/(1+i/25)));
    });
    const ranked=pool.filter(t=>scores.has(artist(t))).sort((a,b)=>scores.get(artist(b))-scores.get(artist(a)));
    const seen=new Set(),out=[];
    let a=0,b=0;
    for(let i=1;i<=pool.length;i++){
      while(a<ranked.length && seen.has(ranked[a])) a++;
      while(b<pool.length && seen.has(pool[b])) b++;
      const t=quota(i,weight)>quota(i-1,weight)?ranked[a]||pool[b]:pool[b];
      if(!t) break;
      seen.add(t);out.push(t);
    }
    return out;
  }
  async function pick(likes, search, {n,p,recent,repeat,weight=0,top=false}, blocked,plays=[]) {
    const pool=recent ? likes : shuffle(likes);
    const favorites=balance(pool,plays,weight,top);
    const artistsByName=new Map();
    for(const t of [...pool,...(weight?plays:[])]) if(!artistsByName.has(artist(t))) artistsByName.set(artist(t),t);
    const seeds=balance([...artistsByName.values()],plays,weight,top);
    const saved = new Set(likes.map(t=>t.uri));
    const used = new Set(blocked), artists = new Set(), result = [];
    function take(t) {
      if (!valid(t) || used.has(t.uri) || (!repeat && artists.has(artist(t)))) return;
      result.push(t);
      used.add(t.uri);
      artists.add(artist(t));
    }
    for (const t of favorites) {
      if (result.length===quota(n,p)) break;
      take(t);
    }
    if (result.length<quota(n,p)) throw Error('Не хватает любимых песен. Уменьши их долю или ослабь фильтры.');
    const seen = new Set(), pools = [];
    for (const seed of seeds) {
      if (result.length===n || seen.size>=Math.min(n,15)) break;
      const key = artist(seed);
      if (seen.has(key) || (!repeat && artists.has(key))) continue;
      seen.add(key);
      const pool = shuffle(await search(seed.artists[0].name)).filter(t=>valid(t) && artist(t)===key && !saved.has(t.uri));
      pools.push(pool);
      for (let i=0;i<2 && pool.length && result.length<n;i++) take(pool.pop());
    }
    for (const pool of pools) while (pool.length && result.length<n) take(pool.pop());
    if (result.length<n) {
      for (const seed of seeds) {
        if (result.length===n || seen.size>=120) break;
        const key = artist(seed);
        if (seen.has(key) || (!repeat && artists.has(key))) continue;
        seen.add(key);
        for (const t of shuffle(await search(seed.artists[0].name))) {
          if (valid(t) && artist(t)===key && !saved.has(t.uri)) take(t);
          if (result.length===n) break;
        }
      }
    }
    if (result.length<n) throw Error('Нашлось '+result.length+' из '+n+'. Уменьши размер или ослабь фильтры.');
    return shuffle(result);
  }
  if (typeof window==='undefined') {module.exports={pick,quota,balance,summarize};return;}
  function init() {
    const S=window.Spicetify;
    if (!S?.Topbar?.Button || !S.PopupModal || !S.CosmosAsync || !S.Platform?.LibraryAPI) return setTimeout(init,400);
    if (window.mixInstalled) return;
    window.mixInstalled=true;
    const standalone=S.mixFile;
    const user=()=>S.Platform.UserAPI?.getUser?.()?.username || S.Platform.username;
    const prefix=()=> 'mix.v1.'+(user()||'local');
    let sessionLog=[];
    function log(){
      return user()?JSON.parse(localStorage.getItem(prefix()+'.listens')||'[]'):sessionLog;
    }
    function storeLog(rows){
      const recent=rows.filter(t=>t.at>Date.now()-14*day).slice(0,12000);
      if(user()) localStorage.setItem(prefix()+'.listens',JSON.stringify(recent));
      else sessionLog=recent;
    }
    function clean(t,at){
      const a=t.artists[0];
      return {at,uri:t.uri,name:t.name,artists:[{name:a.name,id:a.id||a.uri?.split(':').pop()}],
        genre:t.genre||a.genres?.[0],language:t.language};
    }
    async function enrich(t){
      const id=t.artists[0].id;
      if(!t.genre && /^[a-zA-Z0-9]{22}$/.test(id||'')){
        try { t.genre=(await api('artists/'+id)).genres?.[0]; } catch {}
      }
      if(!t.language){
        try {
          const res=await S.CosmosAsync.get('https://spclient.wg.spotify.com/color-lyrics/v2/track/'+t.uri.split(':').pop()+'?format=json&market=from_token');
          const code=res?.lyrics?.language;
          if(code && !['und','zxx','unknown'].includes(code))
            t.language=new Intl.DisplayNames(['ru'],{type:'language'}).of(code);
        } catch {}
      }
    }
    if(!standalone && S.Player?.addEventListener){
      let uri,progress,elapsed=0,done=false,stamp=0;
      function reset(){ uri=null; }
      S.Player.addEventListener('songchange',reset);
      setInterval(async()=>{
        const t=S.Player.data?.item,now=Date.now(),pos=S.Player.getProgress?.();
        if(!valid(t)||!Number.isFinite(pos)) {reset();return;}
        if(t.uri!==uri || (pos<2000 && progress>30000)){
          uri=t.uri;elapsed=0;done=false;
        }else if(S.Player.isPlaying() && pos>progress && pos-progress<5000){
          elapsed+=Math.min(now-stamp,pos-progress);
        }
        progress=pos;stamp=now;
        if(done||elapsed<30000||localStorage.getItem(prefix()+'.pause')==='1') return;
        done=true;
        const account=user(), row=clean(t,now);
        try{
          const old=log();
          row.genre ||=old.find(x=>artist(x)===artist(row)&&x.genre)?.genre;
          row.language ||=old.find(x=>x.uri===row.uri&&x.language)?.language;
          storeLog([row,...old]);
          await enrich(row);
          if(user()===account) storeLog(log().map(x=>x.at===now?row:x));
        }catch { S.showNotification('Mix · не удалось сохранить историю',true); }
      },1500);
    }
    async function readHistory(){
      if(standalone) return standalone.events;
      let rows=[];
      try { rows=(await S.Platform.PlayHistoryAPI.getContents()).items.map(t=>t.track||t).filter(valid); } catch {}
      const timed=log();
      if(!rows.length) return timed.slice(0,100);
      const index=timed.findIndex(t=>t.uri===rows[0].uri);
      if(index===1 && timed[0].uri===S.Player?.data?.item?.uri) rows.unshift(timed[0]);
      const end=timed.findIndex(t=>t.uri===rows.at(-1).uri);
      if(end>=0) rows.push(...timed.slice(end+1));
      return rows.slice(0,100);
    }
    const icon='<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 32 32" fill="none" stroke-width="4" stroke-linecap="round"><path stroke="#bca3ff" d="M4 13v6M10 6v20M16 11v10"/><path stroke="#ff976f" d="M22 4v24M28 12v8"/></svg>';
    new S.Topbar.Button('Mix · Подбор музыки',icon,open);
    async function findTracks(name) {
      if(standalone) return standalone.events.filter(t=>artist(t)===name.toLowerCase());
      const def=S.GraphQL.Definitions.searchTracks || {
        name:'searchTracks',operation:'query',
        sha256Hash:'b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751'
      };
      const response=await S.GraphQL.Request(def,{
        searchTerm:name,offset:0,limit:40,numberOfTopResults:20,
        includePreReleases:false,includeAlbumPreReleases:false,
        includeAudiobooks:false,includeArtistHasConcertsField:false,includeLocalConcertsField:false
      }).catch(()=>null);
      const group=response?.data?.searchV2?.tracksV2;
      const rows=group?.items || group?.itemsV2;
      if (rows) return rows.map(row=>{
        const t=row.item?.data || row.track || row;
        return {name:t.name,uri:t.uri,artists:t.artists?.items?.map(a=>a.profile||a)};
      });
      const data=await api('search?type=track&limit=10&q='+encodeURIComponent('artist:"'+name+'"'));
      if (!data?.tracks?.items) throw Error('Поиск недоступен · '+(response?.errors?.[0]?.message||Object.keys(data).join(', ')));
      return data.tracks.items;
    }
    async function api(path,body) {
      const url='https://api.spotify.com/v1/'+path;
      const r=await (body ? S.CosmosAsync.post(url,body) : S.CosmosAsync.get(url));
      if (!r || r.error) throw Error('Spotify · '+(r?.code||'нет ответа')+' · '+path.split('?')[0]+(r?.code===429?' · Повтори позже.':''));
      return r;
    }
    let active=false;
    function open() {
      if(active) return S.showNotification('Mix уже работает. Дождись завершения.');
      const box=document.createElement('div');
      box.className='mix-panel';
      box.innerHTML=`<style>
      .mix-panel{--lilac:#c4acff;--peach:#ffab87;--ratio:30%;font:14px/1.35 "Segoe UI",sans-serif;max-height:70vh;overflow:auto;scrollbar-width:thin;padding:0 6px 6px;color:#f6f3ff;font-variant-numeric:tabular-nums}
      .mix-panel *{box-sizing:border-box}
      .mix-panel .row,.mix-panel label{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .mix-panel .deck{background:linear-gradient(125deg,#332548,#1d1929 55%,#412a2a);border-radius:18px;padding:15px 18px 12px}
      .mix-panel .deck strong{font-size:25px;letter-spacing:-.7px;font-weight:800}
      .mix-panel #liked{color:var(--lilac)}
      .mix-panel #fresh{color:var(--peach);text-align:right}
      .mix-panel .wave{height:64px;position:relative;margin:4px 0}
      .mix-panel .bars{display:flex;align-items:center;gap:2px;height:100%;background:linear-gradient(90deg,var(--lilac) var(--ratio),var(--peach) var(--ratio));clip-path:inset(0 round 5px)}
      .mix-panel .bars i{flex:1;background:currentColor;border-radius:4px}
      .mix-panel .bars{background:none}
      .mix-panel input[type=range]{appearance:none;display:block;margin:0;width:100%;height:20px;cursor:pointer;background:transparent}
      .mix-panel #p{position:absolute;inset:0;height:100%}
      .mix-panel input::-webkit-slider-thumb{appearance:none;width:15px;height:15px;background:white;border-radius:50%;box-shadow:0 1px 5px #0007}
      .mix-panel #p::-webkit-slider-thumb{width:5px;height:62px;border-radius:5px;box-shadow:0 0 0 2px #191323}
      .mix-panel #n{background:linear-gradient(90deg,var(--lilac) var(--size),#59545f var(--size)) left center/100% 4px no-repeat;flex:1;min-width:60px}
      .mix-panel .size{margin:16px 2px 12px;gap:14px}
      .mix-panel #total{font-size:18px;min-width:32px;text-align:right}
      .mix-panel button{cursor:pointer;background:#39363f;color:white;border:0;border-radius:24px;padding:11px 15px;font:inherit;font-weight:650}
      .mix-panel .modes{gap:4px;padding-top:5px}
      .mix-panel .modes button{flex:1;background:transparent;padding:7px 3px;color:#e5deef;font-size:13px}
      .mix-panel .modes button.on{background:#ffffff24;color:white;box-shadow:inset 0 0 0 1px #ffffff36}
      .mix-panel button.primary{background:var(--lilac);color:#201331;flex:1}
      .mix-panel button:hover{filter:brightness(1.13);text-decoration:underline}
      .mix-panel :focus-visible{outline:2px solid white;outline-offset:2px}
      .mix-panel button:disabled{opacity:.55;cursor:wait}
      .mix-panel label{flex-direction:row-reverse;padding:6px 1px;cursor:pointer;text-align:left}
      .mix-panel input[type=checkbox]{appearance:none;cursor:pointer;margin:0;background:#55515c;width:34px;flex-shrink:0;height:20px;border-radius:15px;padding:3px}
      .mix-panel input[type=checkbox]:before{display:block;content:"";width:14px;height:14px;background:white;border-radius:50%}
      .mix-panel input:checked{background:var(--lilac)}
      .mix-panel input:checked:before{transform:translateX(14px);background:#241932}
      .mix-panel output{display:block;color:#cbc6d1;margin:10px 0 12px;font-size:13px}
      .mix-panel ol{padding:0;max-height:132px;overflow:auto;scrollbar-width:thin;margin:8px 0 14px;list-style:none}
      .mix-panel ol:empty{display:none}
      .mix-panel li{padding:6px 0;overflow-wrap:anywhere;display:flex;gap:8px;align-items:baseline}
      .mix-panel li:before{content:attr(data-kind);color:var(--peach);min-width:70px;font-size:12px}
      .mix-panel li[data-kind="Любимое"]:before{color:var(--lilac)}
      .mix-panel .actions{position:sticky;bottom:0;background:var(--spice-card,#242424);border-radius:24px;flex-wrap:wrap}
      .mix-panel .tabs,.mix-panel .choices{display:flex;gap:4px;margin:0 0 10px;flex-wrap:wrap}
      .mix-panel .tabs button,.mix-panel .choices button{flex:1;padding:7px 8px;font-size:13px;border-radius:10px}
      .mix-panel button[aria-pressed=true]{background:#cfbaff;color:#21192c}
      .mix-panel .basis{padding:10px 12px;background:#ffffff09;border-radius:12px;margin:6px 0}
      .mix-panel .basis .choices{margin:8px 0 3px}
      .mix-panel #weight{appearance:auto;accent-color:#ffab87}
      .mix-panel small{color:#d4cbdf;font-size:12px}
      .mix-panel [hidden]{display:none!important}
      .mix-panel li[data-kind]:before{color:#ceafff;font-weight:650}
      .mix-panel li[data-kind="Любимое"]:before{color:#68e59f}
      .mix-panel li[data-kind="Любимое"]{border-left:3px solid #68e59f}
      .mix-panel li{padding-left:8px;border-left:3px solid #be9bff}
      .mix-panel .ring{position:relative;width:172px;margin:14px auto}
      .mix-panel .ring svg{display:block;width:100%;transform:rotate(-90deg)}
      .mix-panel .ring circle{cursor:pointer;transition:stroke-width .18s}
      .mix-panel .ring circle:hover,.mix-panel .ring circle:focus{stroke-width:20}
      .mix-panel .ring div{position:absolute;inset:23%;text-align:center;display:grid;align-content:center;pointer-events:none;overflow-wrap:anywhere;font-size:12px}
      .mix-panel .ring b{font-size:23px}
      .mix-panel .metric{display:flex;gap:8px;align-items:center;text-align:left;width:100%;padding:7px 9px;margin:4px 0;border-radius:7px;font-size:13px;color:white;background:linear-gradient(90deg,var(--tone) var(--share),#ffffff09 var(--share))}
      .mix-panel .metric span{flex:1;overflow-wrap:anywhere}
      .mix-panel .metric:before{content:"";background:var(--ink);height:9px;width:9px;border-radius:50%}
      .mix-panel .metric:hover{filter:brightness(1.25)}
      .mix-panel .analytics p{font-size:13px;color:#ccc;margin:10px 0}
      @media(prefers-reduced-motion:reduce){.mix-panel *{transition:none!important}}
      </style>
      <div class="tabs"><button id="builder" aria-pressed="true">Подбор</button><button id="stats" aria-pressed="false">Аналитика</button></div>
      <section class="analytics" hidden></section>
      <section class="editor">
      <div class="deck">
      <div class="row"><div id="liked"></div><div id="fresh"></div></div>
      <div class="wave"><div aria-hidden="true" class="bars"></div>
      <input aria-label="Процент любимых" type="range" id="p" min="0" max="100"></div>
      <div class="row modes"><button data-p="0">Новые</button><button data-p="30">Микс</button><button data-p="100">Любимые</button></div>
      </div>
      <div class="row size"><strong>Треков</strong><input aria-label="Количество треков" type="range" min="10" max="100" id="n"><b id="total"></b></div>
      <div class="basis">
      <div class="row"><strong>Основа подбора</strong><small id="count"></small></div>
      <div class="choices"><button data-w="0">Избранное</button><button data-w="100">История</button><button data-w="top">Частые</button><button data-w="70">Смешать</button></div>
      <input id="weight" type="range" min="0" max="100" step="5" aria-label="Влияние истории">
      <div class="row"><small id="lib"></small><small id="plays"></small></div></div>
      <label><input type="checkbox" id="history">Без песен из прошлых миксов</label>
      <label><input type="checkbox" id="recent">Сначала недавно добавленные</label>
      <label><input type="checkbox" id="repeat">Разрешить повтор исполнителей</label>
      <label><input type="checkbox" id="played">Исключить последние 50 прослушиваний</label>
      <output aria-live="polite"></output><ol></ol>
      <div class="row actions"><button id="preview">Подобрать</button><button class="primary" id="save">Создать плейлист</button></div></section>`;
      const $=q=>box.querySelector(q), msg=$('output'), list=$('ol');
      const key=prefix();
      const settings=JSON.parse(localStorage.getItem(key+'.options')||'{}');
      const opts={n:30,p:30,history:true,recent:false,repeat:true,played:false,weight:0,top:false,...settings};
      let tracks=null, pending=null;
      let days=7,metric='artist',cached;
      const history=()=>cached ||=readHistory().then(rows=>{
        $('#count').textContent='История · '+Math.min(rows.length,100)+' из 100';
        return rows.slice(0,100);
      });
      function analytics(){
        const area=$('.analytics'), events=standalone?standalone.events:log();
        area.innerHTML=`<div class="choices"><button data-days="1">24 часа</button><button data-days="7">7 дней</button><button data-days="14">14 дней</button></div>
        <div class="choices"><button data-field="artist">Исполнители</button><button data-field="genre">Жанры</button><button data-field="language">Языки</button></div>
        <div class="ring"><svg viewBox="0 0 120 120"></svg><div><b></b><span></span></div></div>
        <p class="summary"></p><div class="metrics"></div><p class="note"></p>`;
        for(const b of area.querySelectorAll('button')){
          b.setAttribute('aria-pressed',+b.dataset.days===days||b.dataset.field===metric);
          b.onclick=()=>{if(b.dataset.days) days=+b.dataset.days;else metric=b.dataset.field;analytics();};
        }
        const data=summarize(events,days,metric);
        const total=data.reduce((sum,[,n])=>sum+n,0);
        $('.ring').hidden=!total;
        $('.summary').textContent=total?'Прослушиваний за период · '+total:'Нет записей с датой за выбранный период.';
        $('.note').textContent=standalone?'Источник — загруженные файлы. Учитываются записи от 30 секунд.':'Только на этом устройстве с момента установки Mix 1.1. Учитывается 30 секунд воспроизведения. История без даты в отчёт не входит.';
        if(metric!=='artist') $('.note').textContent+=metric==='genre'?' Жанр указан по основному исполнителю, если он известен.':' Язык берётся из метаданных песни или её текста.';
        if(!standalone){
          const pause=document.createElement('button'),clear=document.createElement('button');
          const stopped=localStorage.getItem(key+'.pause')==='1';
          pause.textContent=stopped?'Включить учёт':'Приостановить';
          pause.onclick=()=>{localStorage.setItem(key+'.pause',stopped?'0':'1');analytics();};
          clear.textContent='Очистить данные';
          clear.onclick=()=>{if(clear.textContent==='Удалить историю Mix?'){storeLog([]);cached=null;analytics();}else clear.textContent='Удалить историю Mix?';};
          area.append(pause,clear);
        }
        const colors=['#c2a3ff','#ffae88','#67dfb2','#8ecaff','#ef92be','#e9d477','#a2a3ba'];
        const slices=data.length<=7?data:[...data.slice(0,6),['Остальные',data.slice(6).reduce((s,[,n])=>s+n,0)]];
        let start=0;
        const pct=n=>(100*n/total).toLocaleString('ru',{maximumFractionDigits:1})+'%';
        const show=(name,n)=>{
          $('.ring b').textContent=pct(n);
          $('.ring span').textContent=(name.length>27?name.slice(0,26)+'…':name)+' · '+n;
        };
        slices.forEach(([name,n],i)=>{
          const el=document.createElementNS('http://www.w3.org/2000/svg','circle');
          const size=n*100/total;
          for(const [k,v] of Object.entries({cx:60,cy:60,r:48,fill:'none',stroke:colors[i],'stroke-width':16,pathLength:100,'stroke-dasharray':size+' '+(100-size),'stroke-dashoffset':-start,tabindex:0,'aria-label':name+' '+pct(n)+' · '+n}))el.setAttribute(k,v);
          start+=size;
          el.onmouseenter=el.onfocus=el.onclick=()=>show(name,n);
          $('.ring svg').append(el);
        });
        if(total) show(...data[0]);
        data.forEach(([name,n],i)=>{
          const row=document.createElement('button'),label=document.createElement('span');
          const color=colors[Math.min(i,6)];
          row.className='metric';row.style.setProperty('--ink',color);row.style.setProperty('--tone',color+'35');row.style.setProperty('--share',n*100/total+'%');
          label.textContent=name;row.append(label,n+' · '+pct(n));
          row.title=name+' · '+n+' из '+total+' · '+pct(n);
          row.onmouseenter=row.onfocus=row.onclick=()=>show(name,n);
          $('.metrics').append(row);
        });
      }
      function switchTab(stats){
        $('.editor').hidden=stats;$('.analytics').hidden=!stats;
        $('#builder').setAttribute('aria-pressed',!stats);$('#stats').setAttribute('aria-pressed',stats);
        if(stats) analytics();
        box.scrollTop=0;
      }
      $('#builder').onclick=()=>switchTab(false);
      $('#stats').onclick=()=>switchTab(true);
      if(standalone) $('#save').textContent='Скачать список';
      for(let i=0;i<64;i++){
        const bar=document.createElement('i');
        bar.style.height=(9+Math.abs(Math.sin(i*.22)*Math.cos(i*.13))*36+Math.sin(i*12.7)**2*15)+'px';
        $('.bars').append(bar);
      }
      function update(){
        tracks=null;
        const k=quota(opts.n,opts.p);
        $('#total').textContent=opts.n;
        $('#liked').innerHTML='<strong>'+k+'</strong> любимых · '+opts.p+'%';
        $('#fresh').innerHTML='<strong>'+(opts.n-k)+'</strong> новых · '+(100-opts.p)+'%';
        box.style.setProperty('--size',(opts.n-10)/.9+'%');
        $('.bars').querySelectorAll('i').forEach((bar,i)=>bar.style.color=(i+.5)/64<opts.p/100?'var(--lilac)':'var(--peach)');
        box.querySelectorAll('[data-p]').forEach(b=>b.classList.toggle('on',+b.dataset.p===(opts.p===0?0:opts.p===100?100:30)));
        list.replaceChildren();
        const mode=opts.top?'top':opts.weight===100?'100':opts.weight?'70':'0';
        box.querySelectorAll('[data-w]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.w===mode));
        $('#lib').textContent='Избранное '+(100-opts.weight)+'%';
        $('#plays').textContent='История '+opts.weight+'%';
        if(opts.weight||opts.played) history();
        msg.textContent=opts.top?'Приоритет у самых частых исполнителей.':opts.weight?'Учитываю частоту и давность до 100 прослушиваний.':'Новые — песни любимых исполнителей вне избранного.';
        localStorage.setItem(key+'.options',JSON.stringify(opts));
      }
      box.querySelectorAll('input').forEach(el=>{
        const flag=el.type==='checkbox';
        el[flag?'checked':'value']=opts[el.id];
        el.oninput=()=>{opts[el.id]=flag?el.checked:+el.value;if(el.id==='weight')opts.top=false;update();};
      });
      box.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{$('#p').value=b.dataset.p;$('#p').oninput();});
      box.querySelectorAll('[data-w]').forEach(b=>b.onclick=()=>{
        opts.top=b.dataset.w==='top';
        opts.weight=opts.top?100:+b.dataset.w;
        $('#weight').value=opts.weight;update();
      });
      update();
      let checking=false;
      const watch=setInterval(async()=>{
        if(!box.isConnected){clearInterval(watch);return;}
        if(!tracks||checking||active||standalone||!S.Platform.LibraryAPI.contains) return;
        checking=true;
        const batch=tracks;
        try {
          const flags=await S.Platform.LibraryAPI.contains(...batch.map(t=>t.uri));
          if(tracks!==batch||flags?.length!==batch.length) return;
          let changed=false;
          [...list.children].forEach((el,i)=>{
            const kind=flags[i]?'Любимое':'Новое';
            changed ||= el.dataset.kind!==kind;
            el.dataset.kind=kind;
          });
          if(changed) msg.textContent='Избранное изменилось. Нажми «Подобрать», чтобы восстановить пропорцию.';
        }catch{}finally{checking=false;}
      },3500);
      async function run(save){
        if(active) return;
        active=true;
        const controls=$('.editor').querySelectorAll('input,button');
        controls.forEach(el=>el.disabled=true);
        try {
          const past=JSON.parse(localStorage.getItem(key+'.past')||'[]');
          if (!tracks || !save) {
            tracks=null;
            list.replaceChildren();
            msg.textContent='Читаю избранное…';
            const library=await S.Platform.LibraryAPI.getTracks({limit:9999999});
            if (!library?.items) throw Error('Не удалось прочитать избранное');
            const likes=library.items.map(t=>t.track||t).filter(t=>valid(t)&&t.isPlayable!==false);
            if (!likes.length && (!opts.weight || quota(opts.n,opts.p))) throw Error('В избранном нет доступных песен. Выбери «Новые» и «История».');
            const blocked=new Set(opts.history?past:[]);
            const plays=opts.weight||opts.played?await history():[];
            if((opts.weight||opts.played)&&!plays.length) throw Error('Нет истории. Выбери «Избранное» и отключи фильтр прослушиваний.');
            if(opts.played) plays.slice(0,50).forEach(t=>blocked.add(t.uri));
            tracks=await pick(likes,async name=>{
              if (!box.isConnected) throw Error('Подбор отменён');
              msg.textContent='Ищу песни · '+name;
              if(!standalone) await new Promise(r=>setTimeout(r,220));
              return findTracks(name);
            },opts,blocked,plays);
            const known=new Set(likes.map(t=>t.uri));
            for(const t of tracks){
              const li=document.createElement('li');
              li.dataset.kind=known.has(t.uri)?'Любимое':'Новое';
              li.textContent=t.artists[0].name+' — '+t.name;
              list.append(li);
            }
            msg.textContent='Готово · '+tracks.length+' треков. В избранном доступно '+likes.length+'.';
          }
          if(save && box.isConnected){
            if(standalone){
              standalone.save(tracks);
              localStorage.setItem(key+'.past',JSON.stringify([...new Set([...past,...tracks.map(t=>t.uri)])]));
              return;
            }
            msg.textContent='Сохраняю приватный плейлист…';
            const {RootlistAPI,PlaylistAPI,PlaylistPermissionsAPI}=S.Platform;
            if (!PlaylistPermissionsAPI?.setBasePermission || !PlaylistAPI?.add || !RootlistAPI?.createPlaylist)
              throw Error('Клиент не поддерживает приватное сохранение.');
            const title='Mix · '+new Date().toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
            pending ||= await RootlistAPI.createPlaylist(title,{before:'start'});
            const uri=pending?.uri || pending;
            if (!uri?.startsWith('spotify:playlist:')) throw Error('Не получен адрес плейлиста');
            await PlaylistPermissionsAPI.setBasePermission(uri,'BLOCKED');
            const uris=tracks.map(t=>t.uri);
            await PlaylistAPI.add(uri,uris,{before:'start'});
            pending=null;
            localStorage.setItem(key+'.past',JSON.stringify([...new Set([...past,...uris])]));
            tracks=null;
            if(box.isConnected) S.PopupModal.hide();
            S.Platform.History.push('/playlist/'+uri.split(':').pop());
            S.showNotification('Mix · плейлист создан');
          }
        } catch(e) {
          msg.textContent=(pending?'Плейлист создан. Проверь содержимое перед повтором. ':'')+e.message;
          if (!box.isConnected && save) S.showNotification(msg.textContent,true);
        } finally {
          active=false;
          controls.forEach(el=>el.disabled=false);
        }
      }
      $('#preview').onclick=()=>run(false);
      $('#save').onclick=()=>run(true);
      S.PopupModal.display({title:'Mix by CODEXSAF · 1.1',content:box});
    }
  }
  init();
})();
