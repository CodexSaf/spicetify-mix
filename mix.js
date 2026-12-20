// Mix by CODEXSAF 1.3.0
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
  const normalize=s=>String(s||'').trim().toLowerCase();
  function dna(rows){
    const counts=new Map();
    for(const t of rows.filter(valid)) counts.set(artist(t),(counts.get(artist(t))||0)+1);
    const entries=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,30);
    const sum=entries.reduce((s,x)=>s+x[1],0);
    return {format:'MixDNA1',artists:entries.map(([a,n])=>[a,+(n/sum).toFixed(6)])};
  }
  function compare(a,b){
    function weights(d){
      if(d?.format!=='MixDNA1'||!Array.isArray(d.artists)||!d.artists.length||d.artists.length>30)throw Error('Нужен непустой профиль Mix DNA.');
      const m=new Map();let total=0;
      for(const row of d.artists){
        if(!Array.isArray(row)||typeof row[0]!=='string'||!normalize(row[0])||row[0].length>256||!(row[1]>0&&row[1]<=1)||!Number.isFinite(row[1]))throw Error('Повреждён профиль DNA.');
        const key=normalize(row[0]);if(m.has(key))throw Error('Дубли в профиле DNA.');
        m.set(key,row[1]);total+=row[1];
      }
      return new Map([...m].map(([k,v])=>[k,v/total]));
    }
    const x=weights(a),y=weights(b),shared=[...x.keys()].filter(k=>y.has(k));
    return {percent:Math.round(shared.reduce((s,k)=>s+Math.min(x.get(k),y.get(k)),0)*100),shared};
  }
  function earlySkip({elapsed,duration,seek,paused,ended}){
    return !seek&&!paused&&!ended&&duration>30000&&elapsed>=3000&&elapsed<Math.min(30000,duration*.35);
  }
  function smartOrder(items){
    const pool=shuffle(items),out=[];
    while(pool.length){
      const prev=out.at(-1),cost=t=>(prev&&artist(prev)===artist(t)?1000:0)+
        (prev?.bpm&&t.bpm?Math.abs(t.bpm-prev.bpm):0)+(prev?.genre&&prev.genre===t.genre?0:1);
      let i=0;for(let j=1;j<pool.length;j++)if(cost(pool[j])<cost(pool[i]))i=j;
      out.push(pool.splice(i,1)[0]);
    }
    return out;
  }
  async function pick(likes, search, options, blocked,plays=[]) {
    const {n,p,recent,repeat,weight=0,top=false,avoid=[],must=[],forgot=false,experiment=0,brain={},ordered=false,roulette=false}=options;
    const forbidden=new Set(avoid.map(normalize)),required=new Set(must.map(normalize));
    const skip=t=>forbidden.has(normalize(t.name))||forbidden.has(normalize(t.uri))||forbidden.has(normalize(t.genre||'__'))||t.artists.some(a=>forbidden.has(normalize(a.name)));
    const learned=t=>brain[t.uri]||{};
    const artistVotes=new Map();
    for(const v of Object.values(brain)){
      if(v.artist)artistVotes.set(v.artist,(artistVotes.get(v.artist)||0)+(v.vote||0)*2+Math.min(3,v.full||0)-Math.max(0,(v.skips||0)-1));
    }
    const score=t=>{
      const v=learned(t);
      return (v.vote||0)*6+Math.min(4,v.full||0)-Math.max(0,(v.skips||0)-1)*2+Math.max(-2,Math.min(2,(artistVotes.get(artist(t))||0)/4));
    };
    const sort=list=>roulette?shuffle(list):list.map(t=>[t,score(t)*(1-experiment/100)+Math.random()*experiment/10])
      .sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
    const heard=new Set(plays.map(t=>t.uri));
    const pool=(recent?likes:shuffle(likes)).filter(t=>!skip(t)&&(!forgot||!heard.has(t.uri)));
    const favorites=sort(balance(pool,plays,weight,top));
    const artistsByName=new Map();
    for(const t of [...pool,...(weight?plays:[])]) if(!artistsByName.has(artist(t))) artistsByName.set(artist(t),t);
    const seeds=sort(balance([...artistsByName.values()],plays,weight,top));
    for(const name of required)if(!artistsByName.has(name))seeds.unshift({artists:[{name}]});
    const saved = new Set(likes.map(t=>t.uri));
    const used = new Set(blocked), artists = new Set(), result = [];
    function take(t) {
      if (!valid(t) || skip(t) || used.has(t.uri) || (!repeat && artists.has(artist(t)))) return;
      result.push(t);
      used.add(t.uri);
      artists.add(artist(t));
    }
    const target=quota(n,p);
    if(required.size>n) throw Error('Обязательных артистов больше, чем мест.');
    for(const key of required){
      if(forbidden.has(key)) throw Error('Исполнитель в обоих списках: '+key);
      if(result.length<target) {
        const t=favorites.find(x=>artist(x)===key&&!used.has(x.uri));
        if(t)take(t);
      }
    }
    for (const t of favorites) {
      if (result.length===target) break;
      take(t);
    }
    if (result.length<quota(n,p)) throw Error('Не хватает любимых песен. Уменьши их долю или ослабь фильтры.');
    for(const key of required)if(!artists.has(key)){
      if(result.length===n) throw Error('Нет места для '+key+'. Измени пропорции.');
      const candidates=sort(shuffle(await search(key)).filter(t=>valid(t)&&artist(t)===key&&!saved.has(t.uri)));
      for(const t of candidates){take(t);if(artists.has(key))break;}
      if(!artists.has(key)) throw Error('Не нашёл доступный трек: '+key);
    }
    const seen = new Set(), pools = [];
    for (const seed of seeds) {
      if (result.length===n || seen.size>=Math.min(n,15)) break;
      const key = artist(seed);
      if (seen.has(key) || (!repeat && artists.has(key))) continue;
      seen.add(key);
      const pool = sort(shuffle(await search(seed.artists[0].name)).filter(t=>valid(t) && artist(t)===key && !saved.has(t.uri))).reverse();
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
        for (const t of sort(shuffle(await search(seed.artists[0].name)).filter(valid))) {
          if (valid(t) && artist(t)===key && !saved.has(t.uri)) take(t);
          if (result.length===n) break;
        }
      }
    }
    if (result.length<n) throw Error('Нашлось '+result.length+' из '+n+'. Уменьши размер или ослабь фильтры.');
    return ordered?smartOrder(result):shuffle(result);
  }
  if (typeof window==='undefined') {module.exports={pick,quota,balance,summarize,dna,compare,earlySkip,smartOrder};return;}
  function init() {
    const S=window.Spicetify;
    if (!S?.Topbar?.Button || !S.PopupModal || !S.CosmosAsync || !S.Platform?.LibraryAPI) return setTimeout(init,400);
    if (window.mixInstalled) return;
    window.mixInstalled=true;
    const standalone=S.mixFile;
    const user=()=>S.Platform.UserAPI?.getUser?.()?.username || S.Platform.username;
    const prefix=()=> 'mix.v1.'+(user()||'local');
    const read=(suffix,fallback={})=>JSON.parse(localStorage.getItem(prefix()+suffix)||'null')??fallback;
    const write=(suffix,data)=>localStorage.setItem(prefix()+suffix,JSON.stringify(data));
    function learn(t,field,value){
      const brain=read('.brain'),v=brain[t.uri]||{};
      v[field]=value??Math.min(12,(v[field]||0)+1);
      if(field==='full')v.skips=Math.max(0,(v.skips||0)-1);
      v.at=Date.now();v.artist=artist(t);brain[t.uri]=v;
      write('.brain',Object.fromEntries(Object.entries(brain).sort((a,b)=>b[1].at-a[1].at).slice(0,2000)));
    }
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
      let prev,owner,seek,paused,ended,duration,full;
      function reset(){ uri=null;prev=null; }
      S.Player.addEventListener('songchange',()=>{
        const next=S.Player.data?.item;
        if(prev&&owner===prefix()&&valid(next)&&next.uri!==uri&&Date.now()-stamp<3500&&
           localStorage.getItem(owner+'.pause')!=='1'&&earlySkip({elapsed,duration,seek,paused,ended}))learn(prev,'skips');
        reset();
      });
      setInterval(async()=>{
        const item=S.Player.data?.item,meta=item?.metadata;
        const t=valid(item)?item:{uri:item?.uri,name:meta?.title,artists:[{name:meta?.artist_name,uri:meta?.artist_uri}]};
        const now=Date.now(),pos=S.Player.getProgress?.();
        if(!valid(t)||!Number.isFinite(pos)) {reset();return;}
        if(t.uri!==uri || owner!==prefix() || (pos<2000 && progress>30000&&ended)){
          uri=t.uri;elapsed=0;done=false;prev=t;owner=prefix();
          duration=S.Player.getDuration?.()||t.duration?.milliseconds||0;
          seek=pos>4500;ended=false;full=false;
        }else if(S.Player.isPlaying() && pos>progress && pos-progress<5000){
          elapsed+=Math.min(now-stamp,pos-progress);
        }else if(pos<progress-1000||pos-progress>=5000)seek=true;
        paused=!S.Player.isPlaying();
        ended=duration>0&&pos>=duration-3000;
        if(localStorage.getItem(owner+'.pause')==='1'){reset();return;}
        if(!full&&duration>0&&elapsed>=duration*.8){
          full=true;learn(t,'full');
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
    const autoKey=()=>prefix()+'.autoOpen';
    let opened=false;
    if(!standalone) setTimeout(()=>{
      if(!opened && localStorage.getItem(autoKey())!=='0' && !document.querySelector('.mix-panel')) open();
    },4500);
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
    const library=async()=>((await S.Platform.LibraryAPI.getTracks({limit:9999999}))?.items||[]).map(t=>t.track||t).filter(t=>valid(t)&&t.isPlayable!==false);
    async function prepared(opts,feedback=()=>{}){
      const likes=await library(),history=opts.weight||opts.played||opts.forgot?await readHistory():[];
      if(!likes.length&&(!opts.weight||quota(opts.n,opts.p)))throw Error('Нет избранного. Выбери «Новые» и «История».');
      if((opts.weight||opts.played||opts.forgot)&&!history.length)throw Error('Недостаточно истории для этого режима.');
      const blocked=new Set(opts.history?read('.past',[]):[]);
      if(opts.played)history.slice(0,50).forEach(t=>blocked.add(t.uri));
      const played=standalone?standalone.events:log(),meta=new Map(played.map(t=>[t.uri,t]));
      const genres=new Map(played.filter(t=>t.genre).map(t=>[artist(t),t.genre]));
      const decorate=t=>({...t,genre:t.genre||meta.get(t.uri)?.genre||genres.get(artist(t)),bpm:t.bpm||meta.get(t.uri)?.bpm});
      const search=async name=>{
        feedback(name);
        if(!standalone)await new Promise(r=>setTimeout(r,220));
        return (await findTracks(name)).map(decorate);
      };
      const brain=read('.brain');
      const tracks=await pick(likes.map(decorate),search,{...opts,brain},blocked,
        opts.forgot?[...history,...played]:history.slice(0,100));
      return {tracks,likes,brain,history};
    }
    let refreshing=false;
    async function scheduled(){
      const job=read('.job',null),id=prefix();
      if(!job||standalone||active||refreshing||Date.now()<job.next||job.error)return;
      refreshing=true;
      try{
        const {tracks}=await prepared(job.options);
        const api=S.Platform.PlaylistAPI;
        const items=(await api.getContents(job.uri,{limit:500})).items;
        const same=x=>job.ids.includes(x.uid);
        const old=items.filter(same).map(t=>({uri:t.uri||t.track?.uri,uid:t.uid}));
        if(id!==prefix()||read('.job',null)?.next!==job.next)return;
        if(old.length!==job.ids.length||old.some(x=>!x.uri))throw Error('Плейлист изменён. Автообновление остановлено.');
        const uris=tracks.map(t=>t.uri);
        await api.add(job.uri,uris,{before:'start'});
        const added=(await api.getContents(job.uri,{limit:500})).items.slice(0,uris.length);
        if(added.length!==uris.length||added.some((t,i)=>!t.uid||same(t)||(t.uri||t.track?.uri)!==uris[i]))throw Error('Проверь добавленные песни. Старые сохранены.');
        if(id!==prefix()||read('.job',null)?.next!==job.next)return;
        if(!old.length||old.some(x=>!x.uid)||new Set(old.map(x=>x.uid)).size!==old.length)throw Error('Не удалось проверить прошлую подборку.');
        await api.remove(job.uri,old);
        write('.job',{...job,ids:added.map(t=>t.uid),next:Date.now()+job.days*day});
        write('.past',[...new Set([...read('.past',[]),...uris])]);
        S.showNotification('Mix · плейлист обновлён');
      }catch(e){if(id===prefix()&&read('.job',null)?.next===job.next){write('.job',{...job,error:e.message});S.showNotification('Mix · '+e.message,true);}}
      finally{refreshing=false;}
    }
    if(!standalone)setInterval(scheduled,60000);
    function open() {
      opened=true;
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
      .mix-panel .tools{padding:10px 0}
      .mix-panel .tools p,.mix-panel details p{font-size:13px;color:#d4cbdf}
      .mix-panel .tools h3{margin:8px 0 12px;font-size:19px}
      .mix-panel .tools input,.mix-panel select,.mix-panel textarea{width:100%;border:1px solid #676071;border-radius:10px;background:#282431;color:white;padding:9px;font:inherit;margin:5px 0;resize:vertical}
      .mix-panel .tools input[type=checkbox]{width:34px;padding:3px}
      .mix-panel select{width:auto;max-width:100%}
      .mix-panel .helix{background:linear-gradient(125deg,#332548,#1d1929 55%,#412a2a);border-radius:16px;padding:16px}
      .mix-panel .helix svg{display:block;width:100%}
      .mix-panel .helix strong{font-size:20px;overflow-wrap:anywhere}
      .mix-panel .tabs{position:sticky;top:0;z-index:2;background:#242127;border-radius:12px;padding:3px}
      .mix-panel .tabs button{padding:8px 4px;min-width:52px;font-size:12px}
      .mix-panel .vote{padding:4px 8px;flex-shrink:0}
      .mix-panel li span{flex:1}
      .mix-panel .actions{position:static}
      .mix-panel .tools #experiment{appearance:auto;accent-color:var(--lilac);padding:0}
      .mix-panel summary{cursor:pointer;padding:9px 0;color:var(--lilac)}
      .mix-panel .tools button{font-size:13px}
      </style>
      <div class="tabs"><button id="builder" aria-pressed="true">Подбор</button><button id="stats">Аналитика</button><button id="dna">DNA</button><button id="prefs">Вкус</button><button id="dj">Толик</button></div>
      <section class="tools" hidden></section>
      <section class="analytics" hidden></section>
      <section class="editor">
      <div class="deck">
      <div class="row"><div id="liked"></div><div id="fresh"></div></div>
      <div class="wave"><div aria-hidden="true" class="bars"></div>
      <input aria-label="Процент любимых" type="range" id="p" min="0" max="100"></div>
      <div class="row modes"><button data-p="0">Новые</button><button data-p="30">Микс</button><button data-p="100">Любимые</button></div>
      </div>
      <div class="row size"><strong>Треков</strong><input aria-label="Количество треков" type="range" min="10" max="100" id="n"><b id="total"></b></div>
      <div class="choices"><button id="spin">Рулетка</button><button id="lost">Забытые любимые</button></div>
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
      const defaults={n:30,p:30,history:true,recent:false,repeat:true,played:false,weight:0,top:false,experiment:0,ordered:true,avoid:[],must:[],days:0};
      const opts={...defaults,...read('.options')};
      let profile=read('.profile','Основной');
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
      const tools=$('.tools');
      function preferences(){
        tools.innerHTML=`<h3>Мои настройки</h3><div class="row">Профиль<select id="profile"><option>Основной</option><option>Работа</option><option>Отдых</option><option>Вечеринка</option></select></div>
        <div class="row">Эксперименты <b id="percent"></b></div><input id="experiment" aria-label="Эксперименты" type="range" min="0" max="100">
        <p>Чем выше, тем меньше влияют твои оценки и привычный порядок артистов.</p>
        <label><input id="ordered" type="checkbox">Плавный порядок песен</label>
        <p>Разношу повторы артистов, сближаю жанры и темп, когда они известны.</p>
        <strong>Обязательные исполнители</strong><textarea id="must" rows="2" placeholder="По одному имени на строку"></textarea>
        <strong>Чёрный список</strong><textarea id="avoid" rows="3" placeholder="Артист, трек, URI или известный жанр"></textarea>
        <p>Каждое значение с новой строки. Совпадение по полному названию. Чёрный список важнее.</p>
        <div id="schedule"><label>Открывать Mix при запуске Spotify<input type="checkbox" id="autoMix"></label><strong>Следующий новый плейлист</strong><select id="days"><option value="0">Без расписания</option><option value="1">Каждый день</option><option value="7">Раз в неделю</option><option value="14">Раз в две недели</option></select>
        <p>Обновление при открытом Spotify заменяет песни Mix в последнем созданном по расписанию плейлисте. Сохраняет добавленные вручную песни. Одно расписание на аккаунт.</p>
        <p id="job"></p><button id="stop">Остановить расписание</button></div>
        <p id="learned"></p><button id="forget">Сбросить обучение</button>`;
        $('#profile').value=profile;
        $('#profile').onchange=e=>{
          profile=e.target.value;write('.profile',profile);
          Object.assign(opts,defaults,read('.preset.'+profile));
          $('.editor').querySelectorAll('input').forEach(el=>el[el.type==='checkbox'?'checked':'value']=opts[el.id]);
          update();preferences();
        };
        for(const k of ['avoid','must']){
          const el=$('#'+k);el.value=opts[k].join('\n');
          el.oninput=()=>{opts[k]=[...new Set(el.value.split('\n').map(normalize).filter(Boolean))];update();};
        }
        $('#ordered').checked=opts.ordered;
        $('#ordered').onchange=e=>{opts.ordered=e.target.checked;update();};
        $('#experiment').value=opts.experiment;
        $('#percent').textContent=opts.experiment+'%';
        $('#experiment').oninput=e=>{opts.experiment=+e.target.value;$('#percent').textContent=opts.experiment+'%';update();};
        $('#autoMix').checked=localStorage.getItem(autoKey())!=='0';
        $('#autoMix').onchange=e=>localStorage.setItem(autoKey(),e.target.checked?'1':'0');
        $('#schedule').hidden=!!standalone;$('#days').value=opts.days;
        $('#days').onchange=e=>{opts.days=+e.target.value;update();};
        const job=read('.job',null);
        $('#stop').hidden=!job;
        $('#job').textContent=job?(job.error||'Следующее обновление · '+new Date(job.next).toLocaleString('ru')):'';
        $('#stop').onclick=()=>{write('.job',null);opts.days=0;update();preferences();};
        const brain=Object.values(read('.brain'));
        $('#learned').textContent='Ранних пропусков с учётом восстановления: '+brain.reduce((n,x)=>n+(x.skips||0),0)+' · Оценок: '+brain.filter(x=>x.vote).length;
        $('#forget').onclick=()=>{if($('#forget').textContent==='Подтвердить сброс'){write('.brain',{});preferences();}else $('#forget').textContent='Подтвердить сброс';};
      }
      async function renderDNA(){
        tools.innerHTML='<p>Собираю профиль…</p>';
        const node=tools.firstChild;
        const plays=await readHistory();
        const data=dna(plays.length?plays.slice(0,100):await library());
        if(!node.isConnected)return;
        if(!data.artists.length){node.textContent='Для DNA нужны прослушивания или избранное.';return;}
        tools.innerHTML=`<div class="helix"><small>Music DNA · CODEXSAF</small><svg viewBox="0 0 400 112" aria-label="Музыкальный профиль"></svg><strong></strong><p></p></div>
        <p>Профиль содержит до 30 имён артистов и их относительные доли. В нём нет логина, названий песен и дат. Скопируй код и передай другу.</p>
        <textarea id="mine" rows="2" readonly aria-label="Мой код"></textarea><button id="copy">Выделить код</button>
        <h3>Совместимость</h3><textarea id="friend" rows="2" placeholder="Вставь код друга"></textarea><button class="primary" id="compare">Сравнить</button><output id="resultDNA"></output>
        <p>Складываю меньшую из двух долей каждого общего артиста. 100% означает совпадение распределений, 0% — общих артистов нет.</p><div id="ranks"></div>`;
        const rows=data.artists,svg=$('.helix svg');
        const seed=Array.from(JSON.stringify(rows)).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,7);
        for(let i=0;i<42;i++){
          const x=8+i*9.35,y=36*Math.sin(i*.32+(seed%13))*(.6+rows[i%rows.length][1]*.6),a=56-y,b=56+y;
          svg.insertAdjacentHTML('beforeend','<path stroke="#b19cce" stroke-width="2" opacity=".6" d="M'+x+' '+a+'V'+b+'"/><circle fill="#c6a9ff" r="3.7" cx="'+x+'" cy="'+a+'"/><circle fill="#ffae87" r="3.7" cx="'+x+'" cy="'+b+'"/>');
        }
        $('.helix strong').textContent=rows[0][0]+' · '+Math.round(rows[0][1]*100)+'%';
        $('.helix p').textContent=(plays.length?'Последние прослушивания · '+Math.min(plays.length,100):'Избранное')+' · Топ '+rows.length;
        $('#mine').value=JSON.stringify(data);$('#copy').onclick=()=>{$('#mine').select();$('#copy').textContent='Скопируй через Ctrl+C';};
        $('#compare').onclick=()=>{
          try{
            const str=$('#friend').value;if(str.length>18000)throw Error();
            const result=compare(data,JSON.parse(str));
            $('#resultDNA').textContent=result.percent+'% · Общих артистов: '+result.shared.length+' '+result.shared.slice(0,6).join(', ');
          }catch{$('#resultDNA').textContent='Проверь код Mix DNA друга.';}
        };
        for(const [name,v] of rows){
          const el=document.createElement('p');el.textContent=name+' · '+(v*100).toFixed(1)+'%';$('#ranks').append(el);
        }
      }
      function dj(){
        tools.innerHTML=`<div class="helix"><strong>Привет, Толик</strong><p>Голосовой диджей для Spotify в Windows</p></div>
        <p>Запусти Tolik.cmd из папки Mix. В отдельном окне нажми «Включить микрофон». Скажи «Привет, Толик», затем команду.</p>
        <p>«Что играет», «Следующая», «Назад», «Пауза», «Продолжай», «Представляй песни», «Тихий режим».</p>
        <p>Распознавание локальное. Закрытие окна Толика останавливает микрофон.</p>
        <button id="manual">Открыть инструкцию</button>`;
        $('#manual').onclick=()=>window.open('https://github.com/CodexSaf/spicetify-mix#толик','_blank','noopener');
      }
      function switchTab(tab){
        $('.editor').hidden=tab!=='builder';$('.analytics').hidden=tab!=='stats';
        tools.hidden=['builder','stats'].includes(tab);
        tools.replaceChildren();
        box.querySelectorAll('.tabs button').forEach(b=>b.setAttribute('aria-pressed',b.id===tab));
        if(tab==='stats')analytics();
        if(tab==='dna')renderDNA().catch(()=>tools.textContent='Не удалось прочитать музыкальный профиль.');
        if(tab==='prefs')preferences();
        if(tab==='dj')dj();
        box.scrollTop=0;
      }
      box.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>switchTab(b.id));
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
        write('.preset.'+profile,opts);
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
      let chosen;
      async function run(save,mode='mix'){
        if(active||refreshing) {S.showNotification('Дождись завершения обновления Mix.');return;}
        active=true;
        const controls=$('.editor').querySelectorAll('input,button');
        controls.forEach(el=>el.disabled=true);
        try {
          const past=JSON.parse(localStorage.getItem(key+'.past')||'[]');
          if (!tracks || !save) {
            tracks=null;
            list.replaceChildren();
            msg.textContent='Читаю избранное…';
            chosen={...opts};
            if(mode==='lost')Object.assign(chosen,{p:100,forgot:true,recent:false,weight:0});
            if(mode==='spin')Object.assign(chosen,{roulette:true,recent:false});
            const info=await prepared(chosen,name=>{
              if (!box.isConnected) throw Error('Подбор отменён');
              msg.textContent='Ищу песни · '+name;
            });
            tracks=info.tracks;
            const {likes,brain}=info;
            const known=new Set(likes.map(t=>t.uri));
            for(const t of tracks){
              const li=document.createElement('li');
              li.dataset.kind=known.has(t.uri)?'Любимое':'Новое';
              const details=document.createElement('details'),title=document.createElement('summary');
              title.textContent=t.artists[0].name+' — '+t.name;
              const times=info.history.slice(0,100).filter(x=>artist(x)===artist(t)).length;
              const why=[known.has(t.uri)?'Из избранного':'Другая песня исполнителя',chosen.must.includes(artist(t))?'Обязательный исполнитель':'',chosen.forgot?'Нет в доступной недавней истории':'',chosen.roulette?'Случайный выбор':'',times?'В истории у исполнителя: '+times:'',brain[t.uri]?.vote?'Учтена оценка':'',brain[t.uri]?.full?'Дослушиваний: '+brain[t.uri].full:''].filter(Boolean);
              details.append(title,why.join(' · '));li.append(details);details.style.flex='1';
              const votes=[];
              for(const [label,v] of [['+ ',1],['−',-1]]){
                const button=document.createElement('button');button.className='vote';button.textContent=label;
                button.title=v>0?'Больше таких':'Реже предлагать';button.setAttribute('aria-label',button.title);
                button.setAttribute('aria-pressed',brain[t.uri]?.vote===v);
                button.onclick=()=>{
                  const value=read('.brain')[t.uri]?.vote===v?0:v;
                  learn(t,'vote',value);votes.forEach(([b,n])=>b.setAttribute('aria-pressed',n===value));
                };
                votes.push([button,v]);li.append(button);
              }
              list.append(li);
            }
            msg.textContent=(chosen.forgot?'Забытые любимые':chosen.roulette?'Рулетка':'Готово')+' · '+tracks.length+' треков. Нажми на название, чтобы узнать причину.';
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
            if(chosen.days){
              try{
                const entries=(await PlaylistAPI.getContents(uri,{limit:100})).items;
                if(entries.length!==uris.length||entries.some((x,i)=>!x.uid||(x.uri||x.track?.uri)!==uris[i]))throw Error();
                write('.job',{uri,days:chosen.days,next:Date.now()+chosen.days*day,ids:entries.map(x=>x.uid),options:chosen});
              }catch{S.showNotification('Плейлист готов, расписание не подключено. Проверь доступ к песням.',true);}
            }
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
      $('#spin').onclick=()=>run(false,'spin');
      $('#lost').onclick=()=>run(false,'lost');
      $('#save').onclick=()=>run(true);
      S.PopupModal.display({title:'Mix by CODEXSAF · 1.3',content:box});
    }
  }
  init();
})();
