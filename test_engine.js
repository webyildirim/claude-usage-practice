const E=require('./engine.js');const assert=require('assert');
const day=E.DAY;const now=Date.UTC(2026,11,16,10);
// Leitner
let s=E.nextState(null,'right',now);assert.equal(s.box,2);assert.equal(s.due,now+1*day);
s=E.nextState(s,'right',now);assert.equal(s.box,3);assert.equal(s.due,now+3*day);
s=E.nextState(s,'wrong',now);assert.equal(s.box,1);assert.equal(s.due,now);assert.equal(s.hist.length,3);
for(let i=0;i<9;i++)s=E.nextState(s,'right',now);assert.equal(s.box,5);assert.equal(s.due,now+21*day);
assert.equal(E.nextState(s,'dk',now).box,1);
// weak concept
let c=E.nextConcept(null,'right');assert(!E.isWeak(c));c=E.nextConcept(c,'wrong');assert(E.isWeak(c));
c=E.nextConcept(c,'right');assert(E.isWeak(c));c=E.nextConcept(c,'right');assert(!E.isWeak(c));
// bank
const qs=[];['a','b','c'].forEach(t=>{for(let i=0;i<10;i++)qs.push({id:t+i,topic:t,concept:t+'.'+(i%3),level:'driver',status:'reviewed'})});
qs.push({id:'x',topic:'a',concept:'a.0',level:'driver',status:'draft'});
const rng=E.rngFrom(1);
let ids=E.buildRound({questions:qs,qstate:{},cstate:{},level:'driver',mode:'solo',size:8,now,rng});
assert.equal(ids.length,8);assert.equal(new Set(ids).size,8);assert(!ids.includes('x'));
// topic filter
ids=E.buildRound({questions:qs,qstate:{},cstate:{},level:'driver',topic:'b',mode:'solo',size:8,now,rng});
assert(ids.every(i=>i[0]==='b'));
// weak round: 3 other questions per weak concept, nothing else, never one answered right last time
const qstate={},cstate={'a.0':{last:['wrong']}};
qstate['a0']={box:1,due:now-1,lastDay:'1999-01-01',hist:['wrong'],tries:1,right:0};
ids=E.buildRound({questions:qs,qstate,cstate,level:'driver',mode:'weak',size:8,now,rng});
assert.equal(ids.length,3,'one weak concept gives 3 questions, got '+ids.length);
assert(ids.every(i=>qs.find(q=>q.id===i).concept==='a.0'));
qstate['a3']={box:2,due:now+day,lastDay:'1999-01-01',hist:['right'],tries:1,right:1};
for(let k=0;k<20;k++){ids=E.buildRound({questions:qs,qstate,cstate,level:'driver',mode:'weak',size:8,now,rng});assert(!ids.includes('a3'),'last answer right must not come back');assert.equal(ids.length,3);}
// not the same question the same day
qstate['a0'].lastDay=E.dayKey(now);
ids=E.buildRound({questions:qs,qstate,cstate,level:'driver',mode:'weak',size:8,now,rng});
assert(!ids.includes('a0'));
// two weak concepts give at most 6, and the cap is 15
cstate['b.1']={last:['wrong']};
ids=E.buildRound({questions:qs,qstate,cstate,level:'driver',mode:'weak',size:8,now,rng});assert.equal(ids.length,5,'a.0 has 2 usable (a0 seen today, a3 last right) + b.1 has 3');
const many={};['a.0','a.1','a.2','b.0','b.1','b.2','c.0','c.1','c.2'].forEach(k=>many[k]={last:['wrong']});
ids=E.buildRound({questions:qs,qstate:{},cstate:many,level:'driver',mode:'weak',size:8,now,rng});assert.equal(ids.length,15);
// weak concept where every variant was last answered right: still asks (oldest first), never an empty round
const allRight={};['a0','a3','a6','a9'].forEach((id,k)=>allRight[id]={box:2,due:now+k*day,lastDay:'1999-01-01',hist:['right'],tries:1,right:1});
ids=E.buildRound({questions:qs,qstate:allRight,cstate:{'a.0':{last:['wrong','right']}},level:'driver',mode:'weak',size:8,now,rng});
assert.equal(ids.length,3);assert(!ids.includes('a9'),'oldest first, the newest due is left out');
// a weak concept with a single variant still returns it (the round is never empty)
const one=[{id:'s1',topic:'a',concept:'s.0',level:'driver',status:'reviewed'}];
ids=E.buildRound({questions:one,qstate:{s1:{box:1,due:0,lastDay:'1999-01-01',hist:['wrong'],tries:1,right:0}},cstate:{'s.0':{last:['wrong']}},level:'driver',mode:'weak',size:8,now,rng});assert.deepEqual(ids,['s1']);
// hidden
ids=E.buildRound({questions:qs,qstate:{},cstate:{},level:'driver',mode:'solo',size:30,now,rng,hidden:{b0:1}});
assert(!ids.includes('b0'));assert.equal(ids.length,29);
// short bank
ids=E.buildRound({questions:qs.slice(0,3),qstate:{},cstate:{},level:'driver',mode:'solo',size:8,now,rng});assert.equal(ids.length,3);
// time left
assert.equal(E.ROUND_SIZE,8);
assert.equal(E.minutesLeft(40,0,0),null);assert.equal(E.minutesLeft(40,700,7),null,'7 timed answers: pace not measured');
assert.equal(E.minutesLeft(40,720,8),Math.ceil(40*90/60),'8 timed answers: pace measured');assert.equal(E.minutesLeft(40,600,10),40);
assert.equal(E.paceSec(0,0),null);assert.equal(E.paceSec(700,7),null);assert.equal(E.paceSec(720,8),90);
assert(!E.roundDone(0,0)&&!E.roundDone(7,3)&&E.roundDone(8,0)&&E.roundDone(2,8),'roundDone: timed answers or seen questions');
assert.equal(E.clampSec(900000),300);
// team threshold
const sh=[{topics:{a:{n:10,c:9}}},{topics:{a:{n:10,c:8}}}];
assert(!E.aggregate(sh,['a'],3).a.shown);
sh.push({topics:{a:{n:10,c:2}}});let ag=E.aggregate(sh,['a'],3).a;assert(ag.shown&&ag.band==='mid'&&ag.people===3);
assert.equal(E.distinctReporters({reporters:{x:1,y:2}}),2);
// mixed: spreads over groups, one per concept first
const mq=[];['newbie','driver','master'].forEach(l=>['t1','t2'].forEach(tp=>{for(let i=0;i<4;i++)mq.push({id:l+tp+i,level:l,topic:tp,concept:l+tp+(i%2),status:'reviewed'})}));
ids=E.buildRound({questions:mq,qstate:{},cstate:{},mode:'mixed',size:12,now,rng});
assert.equal(ids.length,12);assert.equal(new Set(ids).size,12);
const gs=new Set(ids.map(i=>mq.find(q=>q.id===i)).map(q=>q.level+q.topic));assert.equal(gs.size,6);
const cs=ids.map(i=>mq.find(q=>q.id===i).concept);assert.equal(new Set(cs).size,12);
ids=E.buildRound({questions:mq,qstate:{},cstate:{},mode:'mixed',size:24,now,rng});assert.equal(ids.length,24);
// alternatives and mistake card
const aq=[{id:'a',concept:'k',level:'driver',topic:'t',status:'live'},{id:'b',concept:'k',level:'driver',topic:'t',status:'live'},{id:'c',concept:'k',level:'driver',topic:'t',status:'live'},{id:'z',concept:'o',level:'driver',topic:'t',status:'live'}];
const ast={a:{tries:2,right:0,due:1}};
assert.deepEqual(E.alternatives({questions:aq,qstate:ast,concept:'k',rng}).slice(2),['a']);
assert.equal(E.alternatives({questions:aq,qstate:{a:{hist:['right'],tries:1,right:1}},concept:'k',rng}).includes('a'),false);
assert.equal(E.alternatives({questions:aq.concat(['d','e'].map(id=>({id,concept:'k',level:'driver',topic:'t',status:'live'}))),qstate:{},concept:'k',rng}).length,3);
let mc=E.mistakeCard(aq,ast,{k:{last:['wrong']}});assert.equal(mc.length,1);assert.equal(mc[0].wrong,2);assert(mc[0].weak);
// option order: the correct answer never sits where it sat last time, and the order stays a permutation
for (let c = 0; c < 3; c++) for (let last = 0; last < 3; last++) for (let n = 0; n < 200; n++) {
  const o = E.pickOrder(c, last, Math.random);
  assert.deepEqual(o.slice().sort(), [0, 1, 2]);
  assert.notEqual(o.indexOf(c), last, 'correct answer repeated its position');
}
assert.deepEqual(E.pickOrder(0, undefined, rng).slice().sort(), [0, 1, 2]);
const seen = new Set(); for (let n = 0; n < 200; n++) seen.add(E.pickOrder(1, 0, Math.random).join(''));
assert(seen.size >= 3, 'order should still vary');
// i18n completeness
const I=require('./i18n.js');const en=Object.keys(I.DICT.en);
['nl','tr'].forEach(l=>{const miss=en.filter(k=>!(k in I.DICT[l]));assert.deepEqual(miss,[],l+' missing');});
console.log('all engine + i18n tests passed');
