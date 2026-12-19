const {pick,quota,balance,summarize}=require('./mix.js');
const assert=require('node:assert/strict');
const track=(name,i)=>({artists:[{name}],uri:'spotify:track:'+name+'-'+i});
const likes=Array.from({length:135},(_,i)=>track('artist'+i,0));
const search=async name=>[track(name,0),track(name,1),track(name,1),track(name,2)];
(async()=>{
  for(const n of [10,37,50,100]) for(const p of [0,30,49,100]) for(const repeat of [true,false]){
    const songs=await pick(likes,search,{n,p,repeat,recent:true},[likes[0].uri]);
    assert.equal(new Set(songs.map(t=>t.uri)).size,n);
    assert(!songs.includes(likes[0]));
    assert.equal(songs.filter(t=>likes.includes(t)).length,quota(n,p));
    if(!repeat) assert.equal(new Set(songs.map(t=>t.artists[0].name)).size,n);
  }
  await assert.rejects(pick([],search,{n:10,p:0},[]));
  const recent=[track('visitor',0),track('visitor',0),likes[15]];
  const mix=await pick(likes,search,{n:2,p:50,weight:100,repeat:true},[],recent);
  assert(mix.includes(likes[15]));
  assert(mix.some(t=>t.artists[0].name==='visitor'));
  assert.equal(balance(likes,[...Array(100).fill(likes[15]),likes[1]],100,true)[0],likes[15]);
  assert.deepEqual(balance(likes,recent,0,false),likes);
  const now=Date.now(),d=86400000;
  const events=[1,2,8,15].map(i=>({...likes[1],at:now-i*d+1,genre:'Jazz'}));
  assert.deepEqual(summarize(events,1,'genre',now),[['Jazz',1]]);
  assert.deepEqual(summarize(events,7,'language',now),[['Не определён',2]]);
  assert.deepEqual(summarize(events,14,'artist',now),[['artist1',3]]);
  assert.deepEqual(summarize([{...likes[0],at:now+1},likes[1]],14,'artist',now),[]);
  console.log('41 checks passed');
})();
