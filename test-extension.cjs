const {pick,quota}=require('./mix.js');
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
  console.log('33 checks passed');
})();
