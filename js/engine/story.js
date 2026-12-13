"use strict";
/* ==================== 引擎 · 剧情系统 ==================== */
/* 生活事件、证据调查、承诺、篇章、重复检测与 NPC 主动性。 */

const LIFE_EVENT_LABELS = {
  death:"死亡",pregnancy:"怀孕",birth:"出生",pregnancy_end:"妊娠结束",illness:"生病",recovery:"病愈",
  marriage:"结婚",divorce:"离婚"
};

function readLifeEvents(items){
  if(!Array.isArray(items)) return [];
  const short = (s,n)=>typeof s==="string" ? s.trim().slice(0,n) : "";
  const names = value=>Array.isArray(value)
    ? [...new Set(value.map(n=>short(n,60)).filter(Boolean))].slice(0,12) : [];
  return items.slice(0,8).flatMap(e=>{
    if(typeof e?.kind!=="string" || !Object.hasOwn(LIFE_EVENT_LABELS,e.kind)) return [];
    const subject = short(e.subject,60);
    const detail = short(e.detail,220);
    if(!subject || !detail) return [];
    const related = names(e.related).filter(n=>n!==subject);
    const condition = short(e.condition,48) || "病情";
    return [{kind:e.kind,subject,detail,related,condition,knownBy:names(e.knownBy)}];
  });
}

function lifeMemoryContext(state,focus,target){
  const events = state.lifeEvents || [];
  if(!events.length) return [];
  const people = memoryPeople(state,focus,target);
  const selected = new Map();
  const relevant = knowledge=>Object.keys(knowledge||{}).some(n=>n!=="玩家" && people.has(n));
  const latestHealth = new Map();
  for(const event of events){
    if(relevant(event.knowledge)){
      if(event.kind==="illness" || event.kind==="recovery") latestHealth.set(event.subject+"\n"+event.condition,event);
      else selected.set(event.id,event);
    }
  }
  for(const event of latestHealth.values()) selected.set(event.id,event);
  const score = event=>{
    const subjects = [event.subject,...event.related].filter(name=>name && name!=="玩家");
    const mentioned = subjects.some(name=>focus.includes(name));
    const involved = event.subject==="玩家" || subjects.some(name=>people.has(name));
    return (mentioned ? 30 : 0)+(involved ? 12 : 0)
      +(event.kind==="death" ? 5 : 0)+tavernKeywordScore(focus,{summary:event.detail});
  };
  const ranked = [...selected.values()].map(event=>({event,score:score(event)}))
    .sort((a,b)=>b.score-a.score || b.event.turn-a.event.turn);
  const rows = [];
  let remaining = 4200;
  for(const {event:e} of ranked){
    const knows = Object.keys(e.knowledge);
    const text = [e.id,e.date,LIFE_EVENT_LABELS[e.kind],e.subject,e.related.join("、"),e.detail,
      "知情："+(knows.join("、")||"尚未记录知情者"),
      ...(e.updates||[]).filter(u=>relevant(u.knowledge)).map(u=>u.detail+"（仅 "+Object.keys(u.knowledge).join("、")+" 知道）")].filter(Boolean).join(" · ");
    if(text.length+1>remaining) continue;
    rows.push({turn:e.turn,text});
    remaining -= text.length+1;
  }
  const deaths = deadCharacterNames(state);
  return [
    ...(rows.length ? ["【重大事件档案】这些是本局事实，按发生顺序排列。孩子出生或妊娠结束后，不能延用同一段怀孕；病愈后保留病史。知情者才可在对话中表现知道，补充信息也有自己的知情范围。若新人物获知，用 lifeNews 记录。\n"+rows.sort((a,b)=>a.turn-b.turn).map(row=>row.text).join("\n")] : []),
    ...(deaths.size ? ["【本局已死亡】"+[...deaths].join("、")+"。这些人物不能在当下说话、行动或重新进场。"] : [])
  ];
}

function isStoryCommitment(loop){
  return Boolean(loop?.playerPromise || loop?.npcAction || /^(?:promise|commitment|承诺|约定)$/i.test(loop?.kind||""));
}

function promiseChoices(state){
  const present = new Set(state.present||[]);
  const dead = deadCharacterNames(state);
  const choices = [];
  for(const loop of (state.openLoops||[])){
    const p = loop.playerPromise;
    if(!p || dead.has(p.who)) continue;
    choices.push({text:"履行约定："+p.action,tradeoff:p.who+" · "+formatStoryTime(loop.dueMinute,state)+" 到期",promiseId:loop.id});
  }
  for(const loop of (state.loopHistory||[])){
    const p = loop.playerPromise;
    if(loop.promiseStatus==="kept" && !loop.opportunityUsed && p?.opportunity && present.has(p.who) && !dead.has(p.who)){
      choices.push({text:p.opportunity,tradeoff:"履约获得的机会 · "+p.who,promiseOpportunityId:loop.id});
    }
  }
  return choices.slice(0,4);
}

function promiseAllowsChoice(choice,closed){
  const text = choice.text;
  if(!text) return true;
  const last = (closed||[]).findLast(l=>{
    const offer = l.playerPromise?.opportunity;
    return offer && (text===offer || textSimilarity(text,offer)>=0.85);
  });
  return !last || last.promiseStatus==="kept";
}

function settlePlayerPromises(state,scene,choice,environment,cast,open,closed,turn,entries){
  const minute = environment.minute;
  const proof = new Map((scene.promiseDone||[]).map(p=>[p.id,p.beat]));
  const action = choice && !choice.idle ? choice : null;
  const present = new Set([...(state.present||[]),...(scene.entered||[]),...(scene.present||[])]);
  const confirmed = (id,who)=>{
    const beat = proof.get(id);
    return present.has(who) && Number.isSafeInteger(beat) && beat>0
      && !!(scene.lines||[]).filter(line=>line.who===who)[beat-1];
  };
  for(let i=open.length-1;i>=0;i--){
    const loop = open[i];
    const p = loop.playerPromise;
    if(!p || !Number.isFinite(loop.dueMinute)) continue;
    const npc = cast.find(c=>c.name===p.who);
    const kept = action && confirmed(loop.id,p.who)
      && (!action.promiseId || action.promiseId===loop.id) && minute<=loop.dueMinute;
    const status = npc?.dead ? "cancelled" : kept ? "kept" : minute>=loop.dueMinute ? "missed" : "";
    if(!status) continue;
    const outcome = status==="cancelled" ? "约定终止 · "+p.who+"已离世"
      : (status==="kept" ? "如期履约" : "约定逾期")+" · "+p.who+" · "+(status==="kept" ? p.kept : p.missed);
    if(status!=="cancelled"){
      const delta = status==="kept" ? 6 : -8;
      state.aff[p.who] = clamp((state.aff[p.who]||0)+delta,-100,100);
      if(npc){
        npc.lastAction = status==="kept" ? p.kept : p.missed;
        if(!npc.profileEdits?.attitude) npc.attitude = status==="kept" ? "愿意再与玩家合作，记得对方如期履约" : "对玩家的承诺有所保留，记得这次失约";
        if(!npc.profileEdits?.agenda && status==="missed") npc.agenda = p.missed;
      }
    }
    open.splice(i,1);
    closed.push({...loop,outcome,promiseStatus:status,resolvedTurn:turn,resolvedMinute:minute});
    entries.push({t:"sys",text:outcome});
  }
  const used = action?.promiseOpportunityId;
  if(used && proof.has(used)){
    const index = closed.findIndex(l=>l.id===used && l.promiseStatus==="kept" && !l.opportunityUsed);
    if(index>=0 && confirmed(used,closed[index].playerPromise.who)){
      closed[index] = {...closed[index],opportunityUsed:true};
    }
  }
}

const EVIDENCE_KINDS = {testimony:"证词",record:"记录",object:"物证",observation:"观察"};

const EVIDENCE_STATUS = {unverified:"待核查",verified:"内容已核实",disputed:"内容有出入"};

const INVESTIGATION_RESULTS = {verified:"内容已核实",supports:"相互佐证",contradicts:"有矛盾",
  inconclusive:"暂无法判断",admits:"承认",denies:"否认",deflects:"回避"};

function usesInvestigation(state){
  if(!state || !state.ai) return false;
  return state.genre==="悬疑" || Boolean(state.investigation?.clues?.length);
}

function investigationChoice(state,request){
  if(!usesInvestigation(state)) return null;
  const clues = state.investigation?.clues||[];
  const clue = clues.find(c=>c.id===request.id);
  if(!clue) return null;
  if(request.kind==="compare"){
    const other = clues.find(c=>c.id===request.other && c.id!==clue.id);
    if(!other) return null;
    return {text:"比对「"+clue.title+"」和「"+other.title+"」，看看两者能否互相印证。",
      investigation:{kind:"compare",id:clue.id,other:other.id}};
  }
  const target = request.target||"";
  if(target && (!(state.present||[]).includes(target) || deadCharacterNames(state).has(target))) return null;
  if(request.kind==="confront" && target){
    return {text:"拿「"+clue.title+"」向"+target+"对质，请对方解释这条线索。",
      target,investigation:{kind:"confront",id:clue.id,target}};
  }
  if(request.kind==="verify"){
    return {text:target ? "请"+target+"帮我核查「"+clue.title+"」，说清哪些是亲眼所见。"
      : "核查「"+clue.title+"」，查看原件或找到独立佐证。",target,investigation:{kind:"verify",id:clue.id,target}};
  }
  return null;
}

function investigationMove(state,choice){
  if(!choice || choice.idle || !usesInvestigation(state)) return null;
  if(choice.investigation) return investigationChoice(state,choice.investigation)?.investigation || null;
  const text = choice.text||"";
  const mentioned = (state.investigation?.clues||[]).filter(clue=>text.includes(clue.title));
  if(!mentioned.length) return null;
  const target = choice.target || (state.present||[]).find(name=>text.includes(name));
  const kind = /对质/.test(text) ? "confront" : /比对|对照/.test(text) ? "compare" : /核查|核实|查验|看原件/.test(text) ? "verify" : "";
  return investigationChoice(state,{kind,id:mentioned[0].id,other:mentioned[1]?.id,target})?.investigation || null;
}

function investigationPrompt(state,move,focus,target){
  if(!usesInvestigation(state)) return "";
  const {clues=[],checks=[]} = state.investigation||{};
  const actor = target||move?.target;
  const relevant = clues.filter(c=>c.id===move?.id || c.id===move?.other || focus.includes(c.title));
  const familiar = actor ? clues.filter(c=>c.knownBy.includes(actor)).slice(-4) : [];
  const selected = [...new Map([...relevant,...familiar,...clues.slice(-8)].map(c=>[c.id,c])).values()].slice(0,12);
  const lines = selected.map(c=>c.id+" · "+c.title+" · "+c.claim+" · "+EVIDENCE_KINDS[c.kind]+"："+c.source
    +" · "+EVIDENCE_STATUS[c.status]+" · 已知："+c.knownBy.join("、"));
  const past = checks.filter(c=>selected.some(l=>l.id===c.id || l.id===c.other)).slice(-6);
  const rule = move ? {
    verify:"若亲查物品或现场，basis 写 inspection。若用另一条独立证据印证，basis 填该证据编号。只有真正核实才填 verified；发现内容有误填 contradicts；证人没亲见或无依据填 inconclusive。",
    compare:"只填写 supports、contradicts 或 inconclusive。指出两条线索实际相合或冲突之处，不能因为说法不同就判谁在撒谎。",
    confront:"让对方按其所知和立场回应。evidenceResult.result 用 admits、denies、deflects 或 inconclusive。只有对话实际发生才填。承认或否认是新的说法，不自动定案。对方可以在玩家出示后得知这条线索，不能把第一次听说当作亲历。"
  }[move.kind] : "";
  return "【证据簿】"+(lines.length ? "\n"+lines.join("\n") : "目前没有可查证的线索。")
    +(past.length ? "\n【已发生的查证】"+JSON.stringify(past) : "")
    +(move ? "\n【玩家要调查】"+JSON.stringify(move)+"。先演实际行动或回应，再填 evidenceResult:{result,detail,basis}。"+rule : "")
    +"\n用已知名单核对谁听过或亲眼见过。证据查证与人物反应不等于案件结论。";
}

function settleInvestigation(state,scene,move,environment,present,turn){
  const previous = state.investigation||{clues:[],checks:[]};
  if(!usesInvestigation(state)) return {book:previous,notices:[]};
  const clues = [...previous.clues];
  const checks = [...previous.checks];
  const notices = [];
  const witnesses = new Set([...(state.present||[]),...present,...(scene.entered||[]),...(scene.left||[])]);
  const eligibleLine = line=>!line.to || ["玩家","你",state.playerIdentity?.name,state.worldRole?.name].includes(line.to);
  const lines = scene.lines.filter(eligibleLine);
  const spoken = name=>witnesses.has(name) && lines.some(l=>l.t==="say" && l.who===name);
  const shown = phrase=>lines.some(l=>l.text.includes(phrase));
  const physical = name=>[...(state.items||[]),...(scene.items||[])].some(item=>(item?.name||item)===name);
  const visibleEvidence = clue=>shown(clue.title) || (clue.kind!=="testimony" && shown(clue.source));
  for(const draft of scene.evidenceAdd||[]){
    const exists = clues.some(c=>c.id===draft.id || (c.source===draft.source && (c.title===draft.title || c.claim===draft.claim)));
    if(exists) continue;
    const grounded = draft.kind==="testimony" ? spoken(draft.source)
      : draft.kind==="observation" ? (environment.place===draft.source || shown(draft.source) || shown(draft.title))
      : shown(draft.source) || (scene.items||[]).some(item=>(item?.name||item)===draft.source);
    if(!grounded) continue;
    const knownBy = ["玩家",...(draft.kind==="testimony" ? [draft.source] : [])];
    for(const name of draft.knownBy){
      if(witnesses.has(name) && spoken(name) && (name===draft.source || shown(draft.title))) knownBy.push(name);
    }
    clues.push({...draft,knownBy:[...new Set(knownBy)],status:"unverified",turn,place:environment.place});
    notices.push("线索入簿 · "+draft.title+"（"+EVIDENCE_KINDS[draft.kind]+"）");
  }
  const reply = scene.evidenceResult?.detail && Object.hasOwn(INVESTIGATION_RESULTS,scene.evidenceResult.result)
    ? scene.evidenceResult : {result:"inconclusive",detail:"本幕还没有可记录的查证结果。"};
  const first = previous.clues.find(c=>c.id===move?.id);
  if(first){
    let {result} = reply;
    let other = "";
    if(move.kind==="verify"){
      const inspected = reply.basis==="inspection" && first.kind!=="testimony"
        && ((first.kind==="observation" && environment.place===first.source && shown(first.title))
          || (first.kind!=="observation" && physical(first.source) && shown(first.source)));
      const corroborated = previous.clues.find(c=>c.id===reply.basis && c.id!==first.id && c.source!==first.source
        && c.status==="verified" && visibleEvidence(c));
      if(!["verified","contradicts","inconclusive"].includes(result) || (move.target && !spoken(move.target))) result = "inconclusive";
      if(result!=="inconclusive" && (!inspected && !corroborated)) result = "inconclusive";
      if(result!=="inconclusive"){
        clues[clues.indexOf(first)] = {...first,status:result==="verified" ? "verified" : "disputed"};
        other = corroborated?.id||"";
      }
    }else if(move.kind==="compare"){
      other = move.other;
      const second = previous.clues.find(c=>c.id===other);
      if(!second || !visibleEvidence(first) || !visibleEvidence(second) || !["supports","contradicts","inconclusive"].includes(result)
        || (first.source===second.source && result==="supports")) result = "inconclusive";
    }else if(move.kind==="confront"){
      if(!spoken(move.target) || !visibleEvidence(first)) result = "inconclusive";
      else clues[clues.indexOf(first)] = {...first,knownBy:[...new Set([...first.knownBy,move.target])]};
      if(!["admits","denies","deflects","inconclusive"].includes(result)) result = "inconclusive";
    }
    const detail = result===reply.result ? reply.detail : "本幕缺少独立佐证或有效回应，暂无法判断。";
    checks.push({turn,kind:move.kind,id:first.id,other,target:move.target||"",result,detail});
    notices.push("证据簿 · "+first.title+" · "+INVESTIGATION_RESULTS[result]+" · "+detail);
  }
  return {book:{clues,checks},notices};
}

function investigationPanel(state,row){
  const {clues=[],checks=[]} = state.investigation||{};
  if(!clues.length) return '<div class="qd">找到证词、物证或现场线索后，会记录在这里。</div>';
  const options = clues.map(c=>'<option value="'+escapeHtml(c.id)+'">'+escapeHtml(c.title)+'</option>').join("");
  const dead = deadCharacterNames(state);
  const people = (state.present||[]).filter(name=>!dead.has(name));
  const names = people.map(n=>'<option value="'+escapeHtml(n)+'">'+escapeHtml(n)+'</option>').join("");
  const evidence = clues.slice().reverse().map(c=>row(c.title,c.claim)
    +row(EVIDENCE_KINDS[c.kind],c.source+" · "+EVIDENCE_STATUS[c.status]+" · 知道的人 "+c.knownBy.join("、"))).join("");
  const review = checks.slice(-8).reverse().map(c=>row(INVESTIGATION_RESULTS[c.result],
    (clues.find(l=>l.id===c.id)?.title||"")+(c.target ? " · "+c.target : "")+" · "+c.detail)).join("");
  return '<div class="evidence-controls"><label>线索<select id="evidence-primary">'+options+'</select></label>'
    +'<label>比对线索<select id="evidence-other"><option value="">选择第二条线索</option>'+options+'</select></label>'
    +'<label>在场人物<select id="evidence-target"><option value="">自己核查</option>'+names+'</select></label>'
    +'<div><button class="item-use" type="button" data-investigate="verify">核查</button> '
    +'<button class="item-use" type="button" data-investigate="compare"'+(clues.length<2?' disabled':'')+'>比对</button> '
    +'<button class="item-use" type="button" data-investigate="confront"'+(!people.length?' disabled':'')+'>对质</button></div>'
    +'<div class="qd" id="evidence-status" role="status"></div></div>'
    +'<details open><summary>已收集线索</summary>'+evidence+'</details>'
    +(review ? '<details><summary>查证记录</summary>'+review+'</details>' : "");
}

function witnessedStoryFacts(scene,choice,present,playerName){
  const people = new Set(present||[]);
  const normalize = n=>n==="你" || n===playerName ? "玩家" : n;
  const facts = (scene.lines||[]).flatMap(line=>{
    if(!people.has(line.who) || !line.text || !["say","npc-action"].includes(line.t)) return [];
    const to = normalize(line.to);
    return [{text:line.who+"："+line.text.slice(0,150),knownBy:[line.who,...((to==="玩家" || (to!==line.who && people.has(to))) ? [to] : [])]}];
  });
  const target = choice?.target || (people.size===1 ? [...people][0] : "");
  if(choice?.speech && !choice.idle && people.has(target)){
    facts.unshift({text:"玩家对"+target+"说："+choice.text.trim().slice(0,150),knownBy:["玩家",target]});
  }
  return facts;
}

function deadCharacterNames(state){
  return new Set([...(state.cast||[]).filter(c=>c?.dead).map(c=>c.name),
    ...(state.lifeEvents||[]).filter(e=>e.kind==="death").map(e=>e.subject)]);
}

function lifeReactionCandidates(state,choice,events=state.lifeEvents||[],present=state.present||[]){
  const priorPresent = state.present||[];
  const people = new Set(present);
  if(choice?.target) people.add(choice.target);
  for(const c of state.cast||[]){
    if(c.name && choice?.text?.includes(c.name)) people.add(c.name);
  }
  const dead = deadCharacterNames({...state,lifeEvents:events});
  const cast = new Map((state.cast||[]).map(c=>[c.name,c]));
  const reactions = new Map();
  for(const reaction of state.lifeReactions||[]){
    reactions.set(JSON.stringify([reaction.who,reaction.eventId]),reaction);
  }
  const candidates = [];
  for(const who of people){
    if(who==="玩家" || dead.has(who)) continue;
    const c = cast.get(who);
    const resolvedSubjects = new Map();
    for(let index=events.length-1;index>=0;index--){
      const event = events[index];
      if(!Object.hasOwn(event.knowledge,who)) continue;
      const knowledge = event.knowledge[who];
      let resolution = resolvedSubjects.get(event.subject);
      if(!resolution){
        resolution = {death:false,pregnancy:false,conditions:new Set()};
        resolvedSubjects.set(event.subject,resolution);
      }
      const resolved = resolution.death || (event.kind==="pregnancy" && resolution.pregnancy)
        || (event.kind==="illness" && resolution.conditions.has(event.condition));
      if(event.kind==="death") resolution.death = true;
      if(event.kind==="birth" || event.kind==="pregnancy_end") resolution.pregnancy = true;
      if(event.kind==="recovery") resolution.conditions.add(event.condition);
      if(resolved) continue;
      const involvesPlayer = event.subject==="玩家" || event.related.includes("玩家");
      const connected = involvesPlayer || event.subject===who || event.related.includes(who)
        || Object.hasOwn(event.knowledge,"玩家");
      if(!connected) continue;
      const updates = (event.updates||[]).filter(u=>Object.hasOwn(u.knowledge,who));
      const learned = Math.max(knowledge.turn,...updates.map(u=>u.knowledge[who].turn));
      const previous = reactions.get(JSON.stringify([who,event.id]));
      if(previous && (previous.learned>=learned || previous.turn>=state.turn+1)) continue;
      const affinity = state.aff?.[who]||0;
      const distant = affinity<0 || /敌对|戒备|仇敌|不信任|敌视/.test((c?.attitude||"")+" "+(c?.tie||""));
      const close = !distant && (affinity>=30 || /家人|伴侣|好友|挚友|亲人|盟友/.test(c?.tie||""));
      const reunion = !priorPresent.includes(who);
      const direct = choice?.target===who || Boolean(choice?.text?.includes(who));
      const shared = Object.hasOwn(event.knowledge,"玩家");
      const privateDetails = !shared || present.some(name=>name!==who && !Object.hasOwn(event.knowledge,name))
        || updates.some(u=>!Object.hasOwn(u.knowledge,"玩家") || present.some(name=>name!==who && !Object.hasOwn(u.knowledge,name)));
      const age = state.turn+1-learned;
      candidates.push({event,who,learned,close,distant,reunion,direct,shared,privateDetails,
        priority:(age<=1 ? 4 : 0)+(direct ? 3 : 0)+(reunion ? 2 : 0)+(involvesPlayer ? 2 : 0)+(close ? 1 : 0)});
      break;
    }
  }
  return candidates.sort((a,b)=>b.priority-a.priority);
}

function lifeReactionPrompt(state,choice,solo){
  if(solo || choice?.endingRequest) return "";
  const candidates = lifeReactionCandidates(state,choice).slice(0,4).map(({event,who,close,distant,reunion,privateDetails,shared})=>{
    const timing = reunion ? "如果本幕重逢" : "若当下有合适时机";
    const action = distant ? "保持礼貌或克制，做符合自身立场的事"
      : close ? "自然问候或主动做一件力所能及的小事"
      : "按性格和职责提出具体协助，或给对方空间";
    return who+" · "+event.id+" · "+timing+"，"+action
      +(privateDetails ? "；当前先用不泄露实情的举动，合适时再私下交谈" : "")
      +(!shared ? "；玩家未获知这件事，别当作双方的旧事" : "");
  });
  const focus = [choice?.target,choice?.text].filter(Boolean).join(" ");
  const people = new Set([...(state.present||[]),...(state.cast||[]).filter(c=>c.name && focus.includes(c.name)).map(c=>c.name)]);
  const past = (state.lifeReactions||[]).filter(r=>people.has(r.who)).slice(-8)
    .map(r=>r.who+"："+r.text);
  return [
    candidates.length ? "【可演出的人物反应】在确实相遇或获知时挑合适的一项，优先用行动。无需为此强行拉人物进场。\n"+candidates.join("\n") : "",
    past.length ? "【已发生的反应】后续可承接，勿原样重演。\n"+past.join("\n") : ""
  ].filter(Boolean).join("\n");
}

function recordLifeReactions(state,scene,lifeEvents,cast,present,date,turn,choice,solo){
  const previous = state.lifeReactions||[];
  if(solo || choice?.endingRequest) return {records:previous,lines:[]};
  const participants = [...new Set([...(state.present||[]),...present,...scene.entered,...scene.left])];
  const witnesses = new Set(participants);
  const eventById = new Map(lifeEvents.map(e=>[e.id,e]));
  const dead = deadCharacterNames({...state,cast,lifeEvents});
  const seen = new Set();
  const added = [];
  for(const reaction of scene.lifeReactions){
    const {who,eventId,beat} = reaction;
    const line = scene.lines.find(l=>l.beat===beat && l.who===who);
    const event = eventById.get(eventId);
    const knowledge = event && Object.hasOwn(event.knowledge,who) && event.knowledge[who];
    const key = JSON.stringify([who,eventId]);
    if(!knowledge || !line || !witnesses.has(who) || dead.has(who) || seen.has(key)) continue;
    const learned = Math.max(knowledge.turn,...(event.updates||[]).filter(u=>Object.hasOwn(u.knowledge,who)).map(u=>u.knowledge[who].turn));
    const last = previous.findLast(r=>r.who===who && r.eventId===eventId);
    if(last && last.learned>=learned) continue;
    seen.add(key);
    added.push({who,eventId,learned,turn,date,text:line.text.slice(0,240)});
  }
  const lines = [];
  if(!added.length){
    const context = {...state,cast};
    const candidate = lifeReactionCandidates(context,choice,lifeEvents,present).find(c=>
      present.includes(c.who) && c.shared && (c.reunion || c.learned===turn || c.direct)
      && (c.event.subject==="玩家" || c.event.related.includes("玩家")));
    if(candidate){
      const {who,event,learned,close,distant,privateDetails} = candidate;
      const person = cast.find(c=>c.name===who);
      const job = person?.job||"";
      const text = distant ? "朝你略一点头，往旁边让了让，继续做手头的事。"
        : privateDetails ? "先把话按下，只在你身旁留出一个空位，等你愿意开口。"
        : /医生|医师|大夫|护士|郎中/.test(job) && ["illness","pregnancy","birth"].includes(event.kind)
          ? "等你有空时才过来，问你愿不愿意坐下歇一会儿，有需要随时开口。"
          : close ? "走到你身边，压低声音问你最近过得怎么样，等你愿意开口。"
            : "停下手里的事，问你眼下有没有什么需要搭把手。";
      lines.push({t:"npc-action",who,text});
      added.push({who,eventId:event.id,learned,turn,date,text});
    }
  }
  return {records:added.length ? [...previous,...added] : previous,lines};
}

function inferLifeEvents(scene,subjects){
  const texts = [...(scene.lines||[]).filter(l=>l.t==="narr").map(l=>l.text),
    ...(scene.anchors||[]),scene.advance].filter(Boolean);
  const patterns = [
    ["death",/^(?:已经|已|突然|当场|因病|昨夜|今日|在昨夜|于昨夜)?\s*(?:病逝|去世|身亡|丧命|死了|断气|咽气|死亡)(?:了|。|，|；|！|\s|$)/],
    ["pregnancy",/^(?:已经|刚刚|证实|确认|检查发现|被诊出|被诊断为)?\s*(?:怀孕|有孕|怀了孕|有身孕)(?:了|。|，|；|！|\s|$)/],
    ["birth",/^(?:顺利|平安|已经|刚刚)?\s*(?:生下|产下|诞下)(?:了)?(?:一个)?(?:孩子|婴儿|女儿|儿子|男孩|女孩)/],
    ["illness",/^(?:今天|昨日|突然|已经|确诊)?\s*(?:生病了|病倒了|得了病|患病了|发高烧了|确诊患病)/],
    ["recovery",/^(?:已经|终于|完全)?\s*(?:病愈|痊愈|康复|病好了)(?:了|。|，|；|！|\s|$)/]
  ];
  const found = [];
  const ordered = [...subjects].sort((a,b)=>b.length-a.length);
  for(const text of texts){
    for(const raw of text.split(/[。！？；\n]+/)){
      const line = raw.trim();
      if(!line || /传闻|听说|据说|谣言|假死|误诊|梦见|梦里|如果|可能|差点|以为|临终前的话/.test(line)) continue;
      const label = ordered.find(name=>line.startsWith(name));
      if(!label) continue;
      const rest = line.slice(label.length).trimStart();
      const kind = patterns.find(([,re])=>re.test(rest))?.[0];
      if(kind) found.push({kind,subject:label==="你" ? "玩家" : label,detail:line.slice(0,220),related:[],
        condition:"病情",knownBy:(scene.lines||[]).some(l=>l.t==="narr" && l.text.includes(raw)) ? ["玩家"] : []});
    }
  }
  return found;
}

function playerLifeEvents(state,choice){
  const text = choice?.speech && !choice.idle ? choice.text.trim() : "";
  if(!text || /[？?]|(?:我)?(?:假装|谎称|骗|撒谎|梦见|希望|如果|假如|怀疑|听说|以为|差点)|没有怀孕|没死|不是真的/.test(text)) return [];
  const target = (state.present||[]).includes(choice.target) ? choice.target
    : state.present?.length===1 ? state.present[0] : "";
  const knownBy = ["玩家",...(target ? [target] : [])];
  const spouse = /(?:我(?:的)?(?:老公|丈夫|夫君)|(?:^|[，。；：]\s*)(?:老公|丈夫|夫君))(?:他)?\s*(?:(?:已经|昨晚|昨天|突然|先前|早就)\s*)*(?:死了|去世了?|病逝了?|身亡了?)\s*(?:[，。！、；,.!]|$)/.test(text);
  const partner = (state.cast||[]).find(c=>/^(?:丈夫|老公|夫君)$/.test(c.tie||""));
  const pregnant = /我(?:已经|刚|确认|确实)?(?:怀孕了?|有身孕了?|怀了(?:一对)?双胞胎)/.test(text);
  const twins = /双胞胎|双胎/.test(text);
  const separateFathers = twins && /两个爸爸|两个父亲|不同(?:的)?(?:爸爸|父亲)|父亲不是同一人|各有(?:各自)?(?:的)?父亲/.test(text);
  const ongoing = (state.lifeEvents||[]).findLast(e=>e.subject==="玩家" && ["birth","pregnancy","pregnancy_end"].includes(e.kind));
  const drafts = [];
  if(spouse) drafts.push({kind:"death",subject:partner?.name||"玩家的丈夫",related:["玩家"],condition:"",
    detail:"玩家的丈夫已经去世。",knownBy});
  const delivered = /我(?:已经|刚刚|昨天)?(?:生下|生了|产下)(?:了)?(?:一对|一个)?(?:双胞胎|孩子|小孩|女儿|儿子)[了，。！？!\s；]|我(?:已经|刚刚)?生孩子了(?:[，。！!\s；]|$)/.test(text+"。");
  if(delivered) drafts.push({kind:"birth",subject:"玩家",related:[],condition:"",
    detail:twins ? "玩家已经生下双胞胎。" : "玩家的孩子已经出生。",knownBy});
  if(!delivered && (pregnant || (ongoing?.kind==="pregnancy" && twins))){
    const paternity = /(?:第一个|大宝)的?(?:爸爸|父亲)(?:是|叫)([^，。；、]{1,24})[，；、]\s*(?:第二个|小宝)的?(?:爸爸|父亲)(?:是|叫)([^，。；、]{1,24})/.exec(text);
    drafts.push({kind:"pregnancy",subject:"玩家",related:[],condition:"",
      detail:"玩家怀孕。"+(twins ? "怀的是双胞胎。" : "")+(separateFathers || paternity ? "两个孩子的父亲不同。" : "")
        +(paternity ? "第一个孩子的父亲是"+paternity[1]+"，第二个孩子的父亲是"+paternity[2]+"。" : ""),knownBy,
      update:twins});
  }
  return drafts;
}

/* 玩家在自由输入里断言某事「已经办完/解决/送到/还清」时，把它当作既成事实。
   系统据此收回相关待办、跳过中间过程，并阻止 NPC 在之后继续追问或重提。 */
const CLAIM_STOP_CHARS = new Set("的了着过吗呢吧啊哦嗯我你他她它们这那哪什么怎为因所以但是而且如果要是就都也又很太更最会能想要被让给对向在是有没不上下里".split(""));
const CLAIM_GENERIC_BIGRAMS = new Set(["解决","处理","完成","搞定","了结","摆平","结束","收尾","事情","这件","那件","一件","已经","现在","方法","办法","所有","一切"]);
function claimKeywords(text){
  const s = String(text||"").replace(/[\s\p{P}]/gu,"");
  const out = new Set();
  for(let i=0;i<s.length-1;i++){
    const a = s[i], b = s[i+1];
    if(CLAIM_STOP_CHARS.has(a) || CLAIM_STOP_CHARS.has(b)) continue;
    const bigram = a+b;
    if(CLAIM_GENERIC_BIGRAMS.has(bigram)) continue;
    out.add(bigram);
  }
  return out;
}
function claimMatchScore(claim,candidate){
  const A = claimKeywords(claim), B = claimKeywords(candidate);
  if(!A.size || !B.size) return 0;
  let hits = 0;
  for(const bigram of B) if(A.has(bigram)) hits++;
  return hits;
}
function playerResolutionClaim(state,choice){
  const text = choice?.speech && !choice.idle ? String(choice.text||"").trim() : "";
  if(!text || /[？?]/.test(text)) return "";
  const V = "(?:解决|处理完|处理掉|处理|办完|办妥|办好|办成|办了|完成|搞定|了结|摆平|送到|交到|交给|还给|还清|还掉|还了|找回|找到|救出|说服|买好|买下|卖掉|修好|弄好|结束|收尾|脱身|通关)";
  const done = new RegExp("(?:已经|早就|早已|终于|总算|刚刚|刚才|先前|之前|昨天|昨夜|前天|前几天|上次|现在|眼下)[^，,]{0,24}?"+V
    +"|我[^，,]{0,24}?"+V+"[^，,]{0,14}?了"
    +"|"+V+"(?:了|掉|完|好|妥|清|成|到)");
  const negated = new RegExp("(?:还没|并没有|尚未|没有|没|未)[^，,]{0,10}?"+V);
  const future = new RegExp("(?:想要|要|打算|准备|将会?|会|去|待会|回头|稍后|明天|下次|以后)[^，,]{0,12}?"+V);
  const vague = /(?:假装|谎称|骗|撒谎|梦见|梦里|希望|盼望|如果|假如|要是|万一|可能|也许|或许|怀疑|听说|据说|传闻|以为|差点|未必)/;
  for(const raw of text.split(/[。！？；\n]+/)){
    const clause = raw.trim();
    if(!clause || !done.test(clause)) continue;
    if(negated.test(clause) || future.test(clause) || vague.test(clause)) continue;
    return clause.slice(0,140);
  }
  return "";
}

function recordLifeEvents(state,scene,date,turn,choice){
  const old = (state.lifeEvents||[]).map(e=>({...e,knowledge:Object.assign(Object.create(null),e.knowledge),
    updates:(e.updates||[]).map(u=>({...u,knowledge:Object.assign(Object.create(null),u.knowledge)}))}));
  const people = new Set(["玩家","你",...(state.cast||[]).map(c=>c.name),...(state.present||[]),
    ...(scene.present||[]),...(scene.entered||[]),...(scene.left||[]),...(scene.characters||[]).map(c=>c.name)]);
  const normalizeName = n=>n==="你" || (n && (n===state.playerIdentity?.name || n===state.worldRole?.name)) ? "玩家" : n;
  const add = draft=>{
    const subject = normalizeName(draft.subject);
    const related = [...new Set(draft.related.map(normalizeName))].filter(n=>n!==subject);
    const family = ["pregnancy","pregnancy_end","birth"];
    const health = ["illness","recovery"];
    const marriage = ["marriage","divorce"];
    const group = family.includes(draft.kind) ? family : health.includes(draft.kind) ? health
      : marriage.includes(draft.kind) ? marriage : ["death"];
    const last = old.findLast(e=>e.subject===subject && group.includes(e.kind)
      && (!health.includes(draft.kind) || e.condition===draft.condition)
      && (!marriage.includes(draft.kind) || e.related[0]===related[0]));
    const sameChild = draft.kind==="birth" && related[0] ? old.find(e=>e.kind==="birth" && e.subject===subject
      && e.related[0]===related[0]) : null;
    const duplicate = sameChild || (last?.kind===draft.kind && (draft.kind!=="birth" || !related[0]) ? last : null);
    if(duplicate && draft.update && draft.kind==="pregnancy"){
      for(const detail of draft.detail.split("。").filter(s=>s && s!=="玩家怀孕")){
        if(duplicate.detail.includes(detail)) continue;
        let update = duplicate.updates.find(u=>u.detail===detail);
        if(!update) duplicate.updates.push(update={detail,knowledge:Object.create(null)});
        for(const raw of draft.knownBy){
          const name = normalizeName(raw);
          update.knowledge[name] ||= {turn,from:"玩家"};
        }
      }
    }
    if(duplicate){
      if(draft.playerStatement){
        for(const raw of draft.knownBy){
          const n = normalizeName(raw);
          if(!Object.hasOwn(duplicate.knowledge,n)) Object.defineProperty(duplicate.knowledge,n,{
            value:{turn,from:"玩家"},enumerable:true,writable:true,configurable:true
          });
        }
      }
      return;
    }
    if(draft.kind!=="death" && old.some(e=>e.kind==="death" && e.subject===subject)) return;
    const knowledge = Object.create(null);
    for(const raw of draft.knownBy){
      if(!people.has(raw) && !people.has(normalizeName(raw))) continue;
      knowledge[normalizeName(raw)] = {turn,from:"亲历或获知"};
    }
    if(draft.kind==="birth" && related[0] && !knowledge[subject]) knowledge[subject] = {turn,from:"亲历"};
    old.push({id:"life-"+turn+"-"+(old.length+1),kind:draft.kind,subject,related,condition:draft.condition,updates:[],
      detail:draft.detail,date,turn,knowledge});
  };
  const authored = playerLifeEvents(state,choice).map(e=>({...e,playerStatement:true}));
  const explicit = scene.lifeEvents||[];
  const merged = new Set();
  for(const draft of authored){
    const modeled = explicit.find(e=>e.kind===draft.kind && (normalizeName(e.subject)===draft.subject
      || (draft.subject==="玩家的丈夫" && e.related.some(n=>normalizeName(n)==="玩家"))));
    if(!modeled){ add(draft); continue; }
    merged.add(modeled);
    const existing = old.find(e=>e.kind==="death" && e.subject===draft.subject);
    if(existing && draft.subject==="玩家的丈夫" && modeled.subject!==draft.subject
      && !old.some(e=>e.kind==="death" && e.subject===modeled.subject)) existing.subject = modeled.subject;
    add({...draft,subject:modeled.subject,related:[...new Set(draft.kind==="birth"
      ? [...modeled.related,...draft.related] : [...draft.related,...modeled.related])],
      knownBy:[...draft.knownBy,...modeled.knownBy]});
  }
  for(const draft of explicit) if(!merged.has(draft)) add(draft);
  for(const draft of inferLifeEvents(scene,people)){
    if(![...explicit,...authored].some(e=>e.kind===draft.kind && normalizeName(e.subject)===normalizeName(draft.subject))) add(draft);
  }
  for(const c of [...(state.cast||[]),...(scene.characters||[])]){
    if(!c?.dead || normalizeName(c.name)==="玩家") continue;
    add({kind:"death",subject:c.name,detail:c.name+" 已死亡",related:[],condition:"",knownBy:[]});
  }
  const byId = new Map(old.map(e=>[e.id,e]));
  const dead = new Set(old.filter(e=>e.kind==="death").map(e=>e.subject));
  const active = new Set(["玩家",...(state.present||[]),...(scene.present||[]),...(scene.entered||[]),...(scene.left||[])]);
  const transmitted = (scene.lines||[]).some(l=>/送信|带话|捎信|传话|写信|告知|告诉|电话|消息/.test(l.text||""));
  for(const note of scene.lifeNews||[]){
    const e = byId.get(note.eventId);
    const from = normalizeName(note.from), to = normalizeName(note.to);
    if(e && e.turn<turn && from!==to && !dead.has(from) && !dead.has(to)
      && (transmitted || (active.has(from) && active.has(to)))
      && Object.hasOwn(e.knowledge,from) && (people.has(note.to) || people.has(to))){
      e.knowledge[to] ||= {turn,from};
      for(const update of e.updates){
        if(Object.hasOwn(update.knowledge,from)) update.knowledge[to] ||= {turn,from};
      }
    }
  }
  return old;
}

function applyLifeEvents(cast,events){
  const people = new Map(cast.map(c=>[c.name,c]));
  for(const event of events){
    const {subject,related,kind} = event;
    if(kind==="birth" && related[0]){
      const child = people.get(related[0]) || {name:related[0],background:"",knows:"",changes:[]};
      const birth = /^(\d+)-(\d+)-(\d+) (\d+):(\d+):(\d+)(?: 周[一二三四五六日天])?$/.exec(event.date)?.slice(1).map(Number);
      if(birth){
        const [year,month,day,hour,minute,second] = birth;
        const parents = [...new Set([subject,...related.slice(1)])].filter(name=>name!==child.name);
        const profile = {...child,parents,birth:{year,month,day,hour,minute,second},birthAuto:false};
        if(!child.birth || child.birthAuto) Object.assign(profile,{age:0,ageMonths:0,adult:false,kinks:[],intimacy:0});
        people.set(child.name,profile);
      }
    }
    if(kind==="death" && people.has(subject)){
      people.set(subject,{...people.get(subject),dead:true,hp:0});
    }
  }
  return [...people.values()];
}

function restoreLifeEvents(state){
  const legacy = [...(state.keyFacts||[]),...(state.anchors||[])].filter(text=>
    typeof text==="string" && /已死亡|已去世|怀孕|身孕|生下|产下|病倒|生病|病愈|痊愈/.test(text));
  if(!state.lifeEvents?.length){
    state.lifeEvents = recordLifeEvents(state,{anchors:legacy,lines:state.log||[]},formatClock(state),state.turn);
    for(const line of state.log||[]){
      if(line.t!=="speech") continue;
      state.lifeEvents = recordLifeEvents({...state,present:[]},{},formatClock(state),state.turn,
        {speech:true,text:line.text});
    }
  }
  state.cast = applyLifeEvents(state.cast||[],state.lifeEvents);
  const dead = deadCharacterNames(state);
  if(Array.isArray(state.present)) state.present = state.present.filter(name=>!dead.has(name));
}

function npcAgencyPrompt(state){
  if(!state || !state.turn || state.turn % 6 !== 0) return null;
  if(state.intimateActive || (state.afterglow||0)>0) return null;
  const present = new Set(state.present||[]);
  const cast = (state.cast||[]).filter(c=>c && !c.dead && !c.group && !c.transient
    && c.lastSeenPlace && !present.has(c.name) && (c.agenda || c.goal)
    && !(state.npcPlans||[]).some(p=>p.who===c.name && p.status==="pending"));
  if(!cast.length) return null;
  const pick = cast[Math.floor(state.turn/3) % cast.length];
  return {role:"system",content:"【离场人物】若剧情需要，可为「"+pick.name+"」在「"+pick.lastSeenPlace+"」安排一项计划。目标："+(pick.goal||"未记录")+"；打算："+(pick.agenda||"未记录")+"。用 npcPlans 写入，等程序结算后再通过知情者交代结果。"};
}

function characterVoicePrompt(state){
  if(!state || state.intimateActive || (state.afterglow||0)>0) return null;
  const names = (state.present||[]).filter(Boolean).slice(0,4);
  if(names.length<2) return null;
  const rows = names.map(name=>{
    const c = (state.cast||[]).find(x=>x && x.name===name);
    if(!c) return name;
    return name+"：语气="+(c.voice||"未记录")+"；性格="+(c.personality||"未记录")+"；长期目标="+(c.goal||"未记录")+"；眼下打算="+(c.agenda||"未记录")+"；对玩家态度="+(c.attitude||"未记录")+"；关系="+(c.tie||"未记录");
  });
  return {role:"system",content:"【本幕人物声线】在场人物的说话方式必须明显不同，不要让所有人用同一种短句、同一种试探或同一种沉默反应。按各自的声音与动机回应同一件事："+rows.join("；")+"。至少让两个不同人物对同一话题给出不同立场或不同动作。"};
}

const CHAPTER_PHASES = {setup:"开端",complication:"发展",reversal:"反转",climax:"高潮",aftermath:"余波"};

// 篇章目标默认锁定，但旧目标确实不可能达成时要允许改道，否则剧情页会一直挂着
// 一件已经黄了的事。模型显式标记 goalState:"impossible"，或玩家/旁白明确说旧目标
// 作废时都可改道；新旧目标不能只差措辞，同一篇章内两次改写至少隔 6 幕，防止逐幕漂移。
const CHAPTER_GOAL_COOLDOWN_TURNS = 6;
function normalizeChapterGoal(text){
  return String(text||"").replace(/[\s，。；、,.!?！？：:“”"'‘’（）()《》【】\[\]—-]/g,"");
}
function sameChapterGoal(a,b){
  const x=normalizeChapterGoal(a),y=normalizeChapterGoal(b);
  return !x || !y || x===y || x.includes(y) || y.includes(x);
}
// 玩家或旁白明确说旧目标作废时，即使模型漏了 goalState 也能改道。
// 强作废词直接认；「放弃/不再等」必须直接作用在目标上，
// 避免把「放弃休息，继续打听码头守夜的活儿」这类话误判成放弃篇章目标。
const CHAPTER_GOAL_ABANDON_RE = /作废|黄了|没戏|泡汤|吹了|落空|不干了|被.{0,8}接走|被人接走|被抢/;
const CHAPTER_GOAL_DROP_RE = /放弃|不再等|不等了|另谋|改做别的/;
function chapterGoalMentioned(text,goal,title){
  const line=String(text||"");
  const titleText=String(title||"").trim();
  if(titleText.length>=2 && line.includes(titleText)) return true;
  const clean=normalizeChapterGoal(goal);
  if(!clean) return false;
  const generic=new Set(["拿到","的活","活儿","在临","河镇","落下","下脚","在镇","镇上","落脚","一个","这个","那个","自己","眼下","真正","达成","核心","目标","事情","地方","办法"]);
  for(let i=0;i+4<=clean.length;i++){
    const seg=clean.slice(i,i+4);
    if(!generic.has(seg) && line.includes(seg)) return true;
  }
  return false;
}
function chapterGoalAbandoned(text,goal,title){
  return String(text||"").split(/[。；;！!？?\n，,]/).some(clause=>{
    if(!chapterGoalMentioned(clause,goal,title)) return false;
    if(CHAPTER_GOAL_ABANDON_RE.test(clause)) return true;
    const match=CHAPTER_GOAL_DROP_RE.exec(clause);
    if(!match) return false;
    const tail=clause.slice(match.index+match[0].length,match.index+match[0].length+8);
    return chapterGoalMentioned(tail,goal,title);
  });
}
// 目标改道后，把明显绑在旧目标上的未了事项一起收回，避免旧承诺继续挂在面板和提示里。
// 只认至少两个字、且不在新目标里出现的词组；标题单独匹配一次。
const GOAL_STOP_SEGS = new Set(["的活","活儿","拿到","一个","这个","那个","自己","我们","你们","他们","玩家","事情","地方","办法","目标","核心","真正","眼下","现在","已经","需要","必须","开始","继续","什么","怎么","为了","因为","所以","但是","然后","如果","可以","不能","不要","还是","就是","只是","这样","那样","以后","之前","之后","时候","东西","一些","有点","可能","应该","知道","看到","觉得","心里","身上","面前","身边","于是","接着","终于","突然","马上","立刻","慢慢","悄悄","直接","一起","一点","一夜","几分","几幕","在临","临河","河镇","落下","下脚","落脚","码头","守夜"]);
function goalBigrams(text){
  const clean=normalizeChapterGoal(text);
  const set=new Set();
  for(let i=0;i+2<=clean.length;i++){
    const seg=clean.slice(i,i+2);
    if(!GOAL_STOP_SEGS.has(seg)) set.add(seg);
  }
  return set;
}
function goalBinding(chapter){
  const previous=String(chapter?.previousGoal||"").trim();
  if(!previous) return null;
  const oldText=[previous,chapter.previousStakes || chapter.stakes,chapter.title].filter(Boolean).join(" ");
  const newText=[chapter.goal,chapter.next].filter(Boolean).join(" ");
  return {previous,oldText,newText,
    oldSegs:goalBigrams(oldText),newSegs:goalBigrams(newText),
    title:String(chapter.title||"").trim()};
}
function loopBoundToGoal(loop,binding){
  if(!loop || !binding) return false;
  const text=String(loop.text||"");
  if(binding.title.length>=2 && text.includes(binding.title) && !binding.newText.includes(binding.title)) return true;
  return [...binding.oldSegs].some(seg=>!binding.newSegs.has(seg) && text.includes(seg));
}
function resolveGoalBoundLoops(openLoops,loopHistory,chapter,turn,minute){
  const binding=goalBinding(chapter);
  if(!binding) return null;
  const closed=[],keep=[];
  for(const loop of (openLoops||[])){
    if(!loop) continue;
    if(!loopBoundToGoal(loop,binding)){ keep.push(loop); continue; }
    const record={...loop,resolvedTurn:turn,resolvedMinute:minute,
      outcome:"旧篇章目标已作废，随旧目标收回"};
    if(loop.playerPromise) record.promiseStatus="cancelled";
    closed.push(record);
  }
  if(!closed.length) return null;
  return {open:keep,history:[...(loopHistory||[]),...closed],closed};
}

function settleChapter(state,scene,loopHistory,environment,turn,playerText){
  const previous = state.chapter;
  const update = Object.fromEntries(Object.entries(scene.chapter||{}).filter(([key,value])=>value && key!=="outcome" && key!=="goalState"));
  const title = update.title || previous?.title;
  if(!title) return {chapter:previous,chapterHistory:state.chapterHistory||[]};
  const continues = previous?.title===title;
  const chapter = {...(continues ? previous : {}),...update,title,
    startedTurn:continues ? previous.startedTurn : turn,
    startedMinute:continues ? previous.startedMinute : environment.minute,
    titleMinute:continues ? previous.titleMinute ?? previous.startedMinute : environment.minute};
  // 篇章目标锁定：同一篇章内不随每幕改写，避免剧情页「当前目标」逐幕漂移。
  // 本幕的子目标与下一步只写进 plot.goal / plot.next，换篇章时才重新立目标。
  // 例外：模型明确标记旧目标已不可能（活儿被抢、关键人物死亡或离开、路线彻底改变、
  // 期限已过）并给出实质不同的新目标时，允许当前篇章内改道，同时留档旧目标。
  if(continues && previous?.goal){
    const nextGoal = update.goal || "";
    const plotGoal = scene.plot?.goal || "";
    const explicitGoal = !sameChapterGoal(nextGoal,previous.goal) ? nextGoal : "";
    const abandoned = chapterGoalAbandoned(
      [playerText,scene.advance,scene.summary].filter(Boolean).join("。"),
      previous.goal,previous.title);
    // plot.goal 通常只是本幕子目标，只在玩家/旁白明确放弃旧目标时兜底使用；
    // 模型只写 goalState:'impossible' 却没给新 goal 时仍保留旧目标，等下一轮补。
    const fallbackGoal = abandoned && !sameChapterGoal(plotGoal,previous.goal) ? plotGoal : "";
    const candidate = explicitGoal || fallbackGoal;
    const impossible = scene.chapter?.goalState==="impossible";
    const cooled = !Number.isFinite(previous.goalChangedTurn) || (turn - previous.goalChangedTurn) >= CHAPTER_GOAL_COOLDOWN_TURNS;
    if((impossible || abandoned) && candidate && cooled){
      chapter.goal = candidate;
      chapter.previousGoal = previous.goal;
      chapter.previousStakes = previous.stakes || "";
      chapter.goalChangedTurn = turn;
      chapter.goalChangedMinute = environment.minute;
      chapter.goalChangedReason = impossible ? "impossible" : "abandoned";
      // 改道后旧目标的筹码/下一步已作废，模型没给新值就换成本幕的阻力与下一步，
      // 免得篇章卡片还挂着「请老板娘作保」这类已经黄了的旧安排。
      if(!update.next && scene.plot?.next) chapter.next = scene.plot.next;
      if(!update.stakes && scene.plot?.conflict) chapter.stakes = scene.plot.conflict;
    } else {
      chapter.goal = previous.goal;
    }
  }
  // 篇章目标改写过（previousGoal 存在）后，旧目标的筹码与下一步已作废。
  // 模型没给新值时跟随本幕 plot，避免篇章卡片和提示里长期挂着旧安排。
  if(continues && previous?.previousGoal && !update.next && scene.plot?.next) chapter.next = scene.plot.next;
  if(continues && previous?.previousGoal && !update.stakes && scene.plot?.conflict) chapter.stakes = scene.plot.conflict;
  // 标题沿用超过两天时，用本幕推进点强制换一个阶段标题，避免几十天还叫同一个篇章
  if(continues && Number.isFinite(chapter.titleMinute) && environment.minute - chapter.titleMinute >= 2880){
    const rawTitle = String(scene.advance || scene.scene || "").trim();
    const nextTitle = (rawTitle.split(/[，。；、]/)[0].trim() || rawTitle).slice(0,16);
    if(nextTitle && nextTitle!==chapter.title){
      chapter.title = nextTitle;
      chapter.startedTurn = turn;
      chapter.startedMinute = environment.minute;
      chapter.titleMinute = environment.minute;
    }
  }
  const history = state.chapterHistory||[];
  if(chapter.outcome){
    chapter.phase = "aftermath";
    return {chapter,chapterHistory:history};
  }
  const callbacks = loopHistory.filter(l=>l.resolvedTurn===turn && l.createdTurn<turn).map(l=>l.outcome||l.text).filter(Boolean);
  if(chapter.phase!=="aftermath" || !scene.chapter?.outcome || (!scene.advance && !scene.ending && !callbacks.length)){
    return {chapter,chapterHistory:history};
  }
  chapter.outcome = scene.chapter.outcome;
  const record = {title,outcome:chapter.outcome,turn,minute:environment.minute,callbacks};
  return {chapter,chapterHistory:[...history,record].slice(-20)};
}

function chapterStallIssue(scene,state){
  const ch=state?.chapter;
  if(!ch || !Number.isFinite(ch.startedTurn) || scene?.ending || scene?.prose) return "";
  if(ch.outcome || scene?.chapter?.outcome) return "";
  const turns=(state.turn||0)-ch.startedTurn;
  if(turns<12) return "";
  if(Number.isFinite(ch.stallNudgeTurn) && (state.turn||0)-ch.stallNudgeTurn<3) return "";
  const sameTitle=!scene?.chapter?.title || scene.chapter.title===ch.title;
  const phase=scene?.chapter?.phase;
  const progressed=phase==="reversal"||phase==="climax"||phase==="aftermath";
  if(!sameTitle || progressed) return "";
  ch.stallNudgeTurn=(state.turn||0)+1;
  return "当前篇章已经持续 "+(turns+1)+" 幕，主目标还没有结果。本幕必须在 chapter 里给出新 title 开启新篇章，或把 phase 推进到 reversal/climax/aftermath 并写 outcome；只换措辞继续拖同一件事会被退回。";
}

function staleOrdinaryLoops(state){
  const loops = (state.openLoops||[]).filter(l=>l && !isStoryCommitment(l));
  const nowMinute = Number.isFinite(state.environment?.minute) ? state.environment.minute : 0;
  const turn = state.turn||0;
  return loops.filter(l=>{
    const byTurn = Number.isFinite(l.createdTurn) && turn-l.createdTurn>=10;
    const byMinute = Number.isFinite(l.createdMinute) && nowMinute-l.createdMinute>=480;
    return byTurn || byMinute;
  });
}
function loopStallIssue(scene,state){
  if(!scene || scene.prose || scene.ending || !state) return "";
  if(Number.isFinite(state.loopStallNudgeTurn) && (state.turn||0)-state.loopStallNudgeTurn<3) return "";
  const stale = staleOrdinaryLoops(state);
  if(!stale.length) return "";
  const done = new Set((scene.loopsDone||[]).map(String));
  if(stale.some(l=>done.has(String(l.id)) || done.has(String(l.text)))) return "";
  state.loopStallNudgeTurn = (state.turn||0)+1;
  return "当前有 "+stale.length+" 条未了事项已经持续超过 10 幕（"+stale.slice(0,4).map(l=>"「"+String(l.text||"").slice(0,24)+"」").join("、")+"）。本幕必须用 loopsDone 收回其中至少一条已经过时或已解决的线索（写 id 或原文），或让它在剧情里明确出结果；只换说法继续挂着会被退回。";
}

function chapterLoopPrompt(state){
  if(state.intimateActive || (state.afterglow||0)>0) return null;
  const loops = (state.openLoops||[]).filter(l=>!isStoryCommitment(l));
  const env = state.environment || {};
  const nowMinute = Number.isFinite(env.minute) ? env.minute : 0;
  const chapterAge = state.chapter && Number.isFinite(state.chapter.startedMinute)
    ? nowMinute - state.chapter.startedMinute : null;
  const chapterTurns = state.chapter && Number.isFinite(state.chapter.startedTurn)
    ? Math.max(0,(state.turn||0)-(state.chapter.startedTurn||0)) : null;
  const stale = loops.filter(l=>{
    if(!l) return false;
    const byMinute = Number.isFinite(l.createdMinute) && Number.isFinite(env.minute)
      && nowMinute - l.createdMinute >= 480;
    const byTurn = Number.isFinite(l.createdTurn) && (state.turn||0) - l.createdTurn >= 10;
    return byMinute || byTurn;
  });
  const needsChapter = !state.chapter || (chapterAge!==null && chapterAge>=240)
    || (chapterTurns!==null && chapterTurns>=12);
  const chapterStalled = !needsChapter && state.chapter?.goal
    && ((chapterAge!==null && chapterAge>=120) || (chapterTurns!==null && chapterTurns>=8));
  const parts = [];
  if(state.chapter?.outcome) parts.push("当前篇章已经有结果。后续从余波和玩家行动自然发展，新篇章要接住旧结果");
  if(state.chapter?.goal && !needsChapter) parts.push("先判断当前篇章目标「"+state.chapter.goal+"」现在还做不做得到：如果还做得到，不要改写，本幕的子目标写进 plot.goal，下一步写进 plot.next，阻力写进 plot.conflict；如果已经不可能达成（活儿被别人接走、关键人物死亡或离开、地点与路线彻底改变、期限已过），本轮必须在 chapter 里带上 goalState:'impossible' 并给出实质不同的新 goal 改写当前篇章目标，或直接换 chapter.title 开启新篇章，同时用 loopsDone 收回绑在旧目标上、已经作废的承诺与未了事项");
  if(!state.chapter) parts.push("本轮必须用 chapter:{title,goal,stakes,next,phase} 建立当前篇章：title 写简短标题，goal 写玩家眼下真正要达成的核心目标（此后本篇章内默认锁定；旧目标确定不可能时用 goalState:'impossible' 改写），stakes 写失败或拖延的代价，next 写眼前能做的下一步，phase 用 setup");
  else if(needsChapter) parts.push("当前篇章已持续较久，故事时间或目标确实推进时，用 chapter:{title,goal,stakes,next,phase} 开启新篇章并接住旧结果；连续对话或同一场景里不要仅因为幕数增加就换篇章。phase 用 setup/complication/reversal/climax/aftermath 之一");
  if(chapterStalled) parts.push("当前篇章已经持续"+(chapterTurns!==null ? " "+chapterTurns+" 幕" : "较长时间")+(chapterAge!==null ? "（约 "+Math.max(1,Math.round(chapterAge/60))+" 小时）" : "")+"，主目标还没有结果：本幕必须让它发生实质变化（达成、失败、暂缓、换条件或明确期限），或在本幕结束时把 phase 推进到 complication/reversal；不要只换措辞继续拖同一件事");
  if(state.chapter?.previousGoal && Number.isFinite(state.chapter.goalChangedMinute)
    && nowMinute-state.chapter.goalChangedMinute<=360){
    parts.push("篇章目标刚改道：绑在旧目标上、如今已无意义的承诺和未了事项，用 loopsDone 收回，不要继续挂在面板里");
  }
  if(!loops.length) parts.push("用 loopsAdd 新增 1~2 条真正有后果的未了事项（承诺、欠债、期限、仇怨、失踪、伏笔）");
  if(loops.length>=7 || stale.length) parts.push("用 loopsDone 收回至少一条过旧或已解决的未了事项，不要无限堆积");
  else if(loops.length && (!Number.isFinite(state.lastLoopNudgeMinute) || nowMinute-state.lastLoopNudgeMinute>=240)){
    parts.push("让一条 openLoops 出结果或回收；不要换一种说法继续拖同一件事");
    state.lastLoopNudgeMinute = nowMinute;
  }
  if(!parts.length) return null;
  return {role:"system",content:"【篇章与未了事项】"+parts.join("；")+"。不要为了凑数硬造无关线索，未了事项必须接在已发生的人物、地点或承诺上。"};
}

function goalChangePrompt(state){
  const chapter=state?.chapter;
  if(!chapter?.previousGoal || !Number.isFinite(chapter.goalChangedMinute)) return null;
  const now=Number.isFinite(state.environment?.minute)?state.environment.minute:0;
  if(now-chapter.goalChangedMinute>360) return null;
  const binding=goalBinding(chapter);
  if(!binding) return null;
  // 只点名「改道前就存在、且确实和旧目标/旧筹码/旧标题有词面关联」的线索，
  // 避免模型顺手把仍在生效的营生或长期关系一起关掉。
  const pending=(state.openLoops||[]).filter(l=>l && !l.playerPromise
    && (!Number.isFinite(l.createdTurn) || !Number.isFinite(chapter.goalChangedTurn) || l.createdTurn<chapter.goalChangedTurn)
    && loopBoundToGoal(l,binding)).slice(-4);
  if(!pending.length) return null;
  return "【旧目标遗留】篇章目标已在第 "+(chapter.goalChangedTurn||"?")+" 幕从「"+String(chapter.previousGoal).slice(0,60)
    +"」改为「"+String(chapter.goal||"").slice(0,60)+"」。逐条判断这些改道前留下的未了事项："
    +pending.map(l=>"「"+String(l.text||"").slice(0,30)+"」(id "+l.id+")").join("、")
    +"。已经随旧目标作废的，本轮用 loopsDone 收回；仍有效的保留，不要继续拖着旧承诺。";
}

function pendingNpcActions(loops,cast,minute){
  const dead = new Set((cast||[]).filter(c=>c.dead).map(c=>c.name));
  return (loops||[]).filter(l=>l.npcAction && Number.isFinite(l.dueMinute) && l.dueMinute<=minute
    && !dead.has(l.npcAction.who));
}

const STORY_MOTIFS = [
  {key:"doorstep",label:"门外脚步/敲门",re:/门外|脚步|敲门|门口|窗边.{0,6}影|巷口/},
  {key:"probe",label:"试探/追问",re:/试探|追问|盘问|打听|套话|反问/},
  {key:"silence",label:"沉默/半晌",re:/沉默|半晌|没说话|安静/},
  {key:"tea",label:"端茶/茶碗",re:/茶碗|茶壶|斟茶|端茶/},
  {key:"warning",label:"压低声音/警告",re:/压低声音|别多问|警告|小心/},
  {key:"deal",label:"谈价/交易",re:/价钱|报酬|交易|买|卖|押金/}
];

function sceneMotifs(scene){
  const text = [scene?.scene,scene?.summary,...((scene?.lines||[]).map(l=>l.text||""))].filter(Boolean).join(" ");
  return STORY_MOTIFS.filter(m=>m.re.test(text)).map(m=>m.key);
}

function motifLabel(key){
  return (STORY_MOTIFS.find(m=>m.key===key)||{}).label || key;
}

// 前置去重：在生成之前把最近三幕用过的手法写进提示，让模型主动避开，
// 而不是等生成后才发现重复再整幕重写。
function motifGuardPrompt(state){
  if(!state || state.intimateActive || (state.afterglow||0)>0) return null;
  const hist = (state.sceneHistory||[]).slice(-3).filter(Boolean);
  if(hist.length<2) return null;
  const counts = {};
  for(const h of hist) for(const m of (h.motifs||[])) counts[m] = (counts[m]||0)+1;
  const used = Object.entries(counts).sort((a,b)=>b[1]-a[1]);
  if(!used.length) return null;
  const usedLabels = used.map(([key,n])=>motifLabel(key)+(n>1?"（"+n+" 次）":""));
  const hot = used.filter(([,n])=>n>=2).map(([key])=>motifLabel(key));
  const places = [...new Set(hist.map(h=>h.place).filter(Boolean))];
  const advances = [...new Set(hist.map(h=>h.advance).filter(a=>typeof a==="string" && a.length>=6))];
  const goals = [...new Set(hist.map(h=>h.goal).filter(Boolean))];
  const context = [];
  if(hist.length>=3 && places.length===1) context.push("地点都在「"+places[0]+"」");
  if(advances.length) context.push("推进方式相近");
  if(hist.length>=3 && goals.length===1) context.push("目标仍是「"+goals[0]+"」");
  return {role:"system",content:"【本幕先避开】最近三幕用过的手法："+usedLabels.join("、")+"。"
    +(hot.length ? "其中「"+hot.join("」「")+"」已经反复出现，本幕不要再用它们开场、转折或收尾。" : "本幕不要再用这些桥段。")
    +(context.length ? "另外，" + context.join("、") + "。" : "")
    +"直接给出新的信息、新的动作或让局面发生变化：换地点、换在场的人、换时间，或让当前事情出结果（成、败、暂缓、放弃、改由他人接手）。"
    +"不要为了避开旧桥段而硬造无关的新人物或新阴谋。"};
}

function repetitionPrompt(state){
  if(!state || state.intimateActive || (state.afterglow||0)>0) return null;
  const hist = (state.sceneHistory||[]).slice(-4);
  if(hist.length<3) return null;
  const last = hist[hist.length-1];
  const samePlace = last.place && hist.filter(h=>h.place===last.place).length>=3;
  const sameScene = last.scene && hist.filter(h=>h.scene===last.scene).length>=2;
  const sameAdvance = last.advance && hist.filter(h=>h.advance===last.advance).length>=2;
  const sameGoal = last.goal && hist.filter(h=>h.goal && textSimilarity(h.goal,last.goal)>=0.7).length>=3;
  const counts = {};
  for(const h of hist) for(const m of (h.motifs||[])) counts[m] = (counts[m]||0)+1;
  const hot = Object.entries(counts).filter(([,n])=>n>=3).map(([k])=>k);
  if(!sameScene && !sameAdvance && !sameGoal && !hot.length) return null;
  return {role:"system",content:"【反重复/反执念】最近几幕反复围绕"+(samePlace ? "同一地点「"+last.place+"」" : "同一类场景")
    +(sameScene ? "、同一种场面" : "")+(sameAdvance ? "、同一种推进方式" : "")
    +(sameGoal ? "、同一个目标" : "")
    +(hot.length ? "；桥段重复："+hot.map(motifLabel).join("、") : "")
    +"。本幕不能换一种说法继续磨同一件事：必须让当前事情出结果（成、败、暂缓、放弃或改由他人接手），并换目标、地点、对手或时间之一，直接进入下一件不同的事。不要只换冲突形式，也不要用新漏洞、新条件、上级不同意或再确认来延长。新人物、新证据、新阴谋必须接在已发生的事实和人物动机上，不能凭空发明来解围。"};
}
