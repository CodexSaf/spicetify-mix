// Mix for Spicetify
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
  async function pick(likes, search, {n,p,recent,repeat}, blocked) {
    const seeds = recent ? likes : shuffle(likes);
    const saved = new Set(likes.map(t=>t.uri));
    const used = new Set(blocked), artists = new Set(), result = [];
    function take(t) {
      if (!valid(t) || used.has(t.uri) || (!repeat && artists.has(artist(t)))) return;
      result.push(t);
      used.add(t.uri);
      artists.add(artist(t));
    }
    for (const t of seeds) {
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
  if (typeof window==='undefined') {module.exports={pick,quota};return;}
  function init() {
    const S=window.Spicetify;
    if (!S?.Topbar?.Button || !S.PopupModal || !S.CosmosAsync || !S.Platform?.LibraryAPI) return setTimeout(init,400);
    if (window.mixInstalled) return;
    window.mixInstalled=true;
    const icon='<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 32 32" fill="none" stroke-width="4" stroke-linecap="round"><path stroke="#bca3ff" d="M4 13v6M10 6v20M16 11v10"/><path stroke="#ff976f" d="M22 4v24M28 12v8"/></svg>';
    new S.Topbar.Button('Mix · Подбор музыки',icon,open);
    async function findTracks(name) {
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
      </style>
      <div class="deck">
      <div class="row"><div id="liked"></div><div id="fresh"></div></div>
      <div class="wave"><div aria-hidden="true" class="bars"></div>
      <input aria-label="Процент любимых" type="range" id="p" min="0" max="100"></div>
      <div class="row modes"><button data-p="0">Новые</button><button data-p="30">Микс</button><button data-p="100">Любимые</button></div>
      </div>
      <div class="row size"><strong>Треков</strong><input aria-label="Количество треков" type="range" min="10" max="100" id="n"><b id="total"></b></div>
      <label><input type="checkbox" id="history">Без песен из прошлых миксов</label>
      <label><input type="checkbox" id="recent">Сначала недавно добавленные</label>
      <label><input type="checkbox" id="repeat">Разрешить повтор исполнителей</label>
      <label><input type="checkbox" id="played">Исключить последние 50 прослушиваний</label>
      <output aria-live="polite"></output><ol></ol>
      <div class="row actions"><button id="preview">Подобрать</button><button class="primary" id="save">Создать плейлист</button></div>`;
      const $=q=>box.querySelector(q), msg=$('output'), list=$('ol');
      const key='mix.v1.'+(S.Platform.UserAPI?.getUser?.()?.username || S.Platform.username || 'local');
      const settings=JSON.parse(localStorage.getItem(key+'.options')||'{}');
      const opts={n:30,p:30,history:true,recent:false,repeat:true,played:false,...settings};
      let tracks=null, pending=null;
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
        msg.textContent='Новые — песни любимых исполнителей вне избранного.';
        localStorage.setItem(key+'.options',JSON.stringify(opts));
      }
      box.querySelectorAll('input').forEach(el=>{
        const flag=el.type==='checkbox';
        el[flag?'checked':'value']=opts[el.id];
        el.oninput=()=>{opts[el.id]=flag?el.checked:+el.value;update();};
      });
      box.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{$('#p').value=b.dataset.p;$('#p').oninput();});
      update();
      async function run(save){
        if(active) return;
        active=true;
        const controls=box.querySelectorAll('input,button');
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
            if (!likes.length) throw Error('В избранном нет доступных песен.');
            const blocked=new Set(opts.history?past:[]);
            if (opts.played) {
              const recent=await api('me/player/recently-played?limit=50');
              if(!recent?.items) throw Error('История недоступна. Отключи фильтр последних прослушиваний.');
              recent.items.forEach(row=>blocked.add(row.track?.uri));
            }
            tracks=await pick(likes,async name=>{
              if (!box.isConnected) throw Error('Подбор отменён');
              msg.textContent='Ищу песни · '+name;
              await new Promise(r=>setTimeout(r,220));
              return findTracks(name);
            },opts,blocked);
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
      S.PopupModal.display({title:'Mix by CODEXSAF',content:box});
    }
  }
  init();
})();
