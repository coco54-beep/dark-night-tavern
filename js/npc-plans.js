"use strict";

const NPC_PLAN_CONDITIONS = new Set(["away","present","any","promiseMissed"]);
const NPC_PLAN_RULES = "【NPC 计划】重要人物有明确做法和时间时，写 npcPlans:[{id,who,place,action,inMinutes,when,promiseId,opens,closes}]。id 用稳定短英文，who 是既有人物，place 是他当前在的地方。inMinutes 从幕末起算，必须大于零。when 用 away（玩家离开这里）、present（玩家在这里）、any 或 promiseMissed（并填现有承诺 id）。action 写到时他自己能做的事情，opens/closes 各用一个字符串写事件开放的新行动和关闭的旧行动。已有计划时不要重建。程序负责判定时间和条件，未执行时只写计划。离场发生的结果只有亲历者和获知者知道。可靠消息用 npcPlanNews:[{id,from,beat}]，beat 是传话人当幕台词和动作从 1 起的编号。兑现计划开放的行动时用 npcPlanUsed:[id]。玩家声明某事已了结、该计划已无意义时，用 npcPlanCancel:[id] 取消待执行的计划。";

function readNpcPlans(obj,short){
  const validId = id=>typeof id==="string" && /^[a-z0-9_-]{1,40}$/i.test(id);
  const option = value=>Array.isArray(value) ? (value.map(item=>short(item,100)).find(Boolean)||"") : short(value,100);
  return {
    hasNpcPlanField:Array.isArray(obj.npcPlans),
    hasNpcPlanNewsField:Array.isArray(obj.npcPlanNews),
    npcPlans:Array.isArray(obj.npcPlans) ? obj.npcPlans.slice(0,3).map(p=>({
      id:short(p?.id,40),who:short(p?.who,60),place:short(p?.place,100),action:short(p?.action,180),
      inMinutes:p?.inMinutes,when:p?.when,promiseId:short(p?.promiseId,80),
      opens:option(p?.opens),closes:option(p?.closes)
    })).filter(p=>validId(p.id) && p.who && p.place && p.action && NPC_PLAN_CONDITIONS.has(p.when)
      && Number.isSafeInteger(p.inMinutes) && p.inMinutes>0 && p.inMinutes<=5256000) : [],
    npcPlanNews:Array.isArray(obj.npcPlanNews) ? obj.npcPlanNews.slice(0,5).map(n=>({
      id:short(n?.id,40),from:short(n?.from,60),beat:n?.beat
    })).filter(n=>validId(n.id) && n.from && Number.isSafeInteger(n.beat) && n.beat>0) : [],
    npcPlanUsed:Array.isArray(obj.npcPlanUsed) ? obj.npcPlanUsed.filter(validId).slice(0,5) : [],
    npcPlanCancel:Array.isArray(obj.npcPlanCancel) ? obj.npcPlanCancel.filter(validId).slice(0,6) : []
  };
}

function npcPlanRequest(state,choice,people){
  if(!choice || choice.idle) return "";
  const text = choice.text||"";
  const actors = (state.cast||[]).filter(c=>c && !c.dead && !c.transient && people.has(c.name));
  if((state.npcPlans||[]).some(p=>p.status==="done" && !p.knownBy?.includes("玩家")
    && p.knownBy?.some(name=>actors.some(c=>c.name===name)))
    && /消息|变动|变化|发生了什么|改了什么|到底改了|怎么安排/.test(text)) return "news";
  if(/打算|计划|安排|能否|决定|你会/.test(text) && /分钟|小时|时辰|半天|两天|明天|今晚|到期|期限/.test(text)
    && actors.some(c=>(state.present||[]).includes(c.name) && !(state.npcPlans||[]).some(p=>p.who===c.name && p.status==="pending"))){
    return "draft";
  }
  return "";
}

function npcPlanRequestReminder(request){
  if(request==="draft") return "玩家在问在场者带时限的打算。本幕 JSON 必须有 npcPlans 数组。角色同意独自执行时登记计划，包括延迟分钟数、条件和实际会做的事；角色拒绝或未决定时用 []。";
  if(request==="news") return "玩家在向知情者核实已发生的事。本幕 JSON 必须有 npcPlanNews 数组。当面告知时引用相关已完成计划的 id、发言人 from 和该人物的台词编号 beat；没有交代用 []。";
  return "";
}

function verifyNpcPlanNews(state,scene,strip){
  const news = scene.npcPlanNews||[];
  if(!news.length) return true;
  const present = new Set([...(scene.present ?? state.present ?? []),...(scene.entered||[])]);
  const dead = deadCharacterNames(state);
  const rejected = new Set();
  const checks = news.map(n=>{
    const person = (state.cast||[]).find(c=>c.name===n.from || c.profileAliases?.includes(n.from));
    const from = person?.name || n.from;
    const line = (scene.lines||[]).filter(l=>l.who===from)[n.beat-1];
    const plan = (state.npcPlans||[]).find(p=>p.id===n.id && p.status==="done");
    const valid = line?.t==="say" && present.has(from) && !dead.has(from) && plan?.knownBy?.includes(from);
    if(!valid && line) rejected.add(line);
    return {n,line,from,valid};
  });
  if(checks.every(item=>item.valid)) return true;
  if(strip){
    scene.lines = scene.lines.filter(line=>!rejected.has(line));
    scene.npcPlanNews = checks.filter(item=>item.valid && !rejected.has(item.line)).map(({n,line,from})=>({
      ...n,from,beat:scene.lines.filter(l=>l.who===from).indexOf(line)+1
    }));
  }
  return false;
}

function npcPlanPrompt(state,people,choice){
  const plans = state.npcPlans||[];
  const relevant = plans.filter(p=>p.status!=="cancelled" && (people.has(p.who)
    || (p.knownBy||[]).some(name=>people.has(name)) || (p.knownBy||[]).includes("玩家") && p.place===state.environment?.place))
    .slice(-6).map(({id,who,action,place,dueMinute,when,promiseId,status,opens,closes,knownBy,usedTurn})=>({
      id,who,action,place,dueMinute,when,promiseId,status,opens,closes,knownBy,usedTurn
    }));
  const taking = plans.find(p=>choice?.npcPlanId===p.id && p.status==="done" && !p.usedTurn);
  return NPC_PLAN_RULES+(relevant.length ? " 相关记录："+JSON.stringify(relevant)+"。" : "")
    +(taking ? " 玩家正在尝试已开放的行动「"+taking.opens+"」。有实际结果时填写 npcPlanUsed 中的 "+taking.id+"。" : "");
}

function settleNpcPlans(state,scene,environment,cast,present,closedPromises,choice,turn){
  const plans = (state.npcPlans||[]).map(p=>({...p,knownBy:[...(p.knownBy||[])]}));
  const entries = [];
  const facts = [];
  const place = environment.place;
  const previousPlace = state.environment?.place;
  const now = environment.minute;
  const before = state.environment?.minute ?? now;
  const nearby = new Set(present);
  const personFor = name=>cast.find(c=>c.name===name || c.profileAliases?.includes(name));
  const report = (text,witnesses)=>{
    facts.push({text,knownBy:witnesses});
    if(witnesses.includes("玩家")) entries.push({t:"sys",text});
  };
  const cancels = new Set(scene.npcPlanCancel||[]);
  for(const plan of plans){
    if(plan.status==="pending" && cancels.has(plan.id)){
      plan.status = "cancelled";
      continue;
    }
    if(plan.status!=="pending" || plan.dueMinute>now) continue;
    const npc = personFor(plan.who);
    const promise = closedPromises.find(l=>l.id===plan.promiseId && l.playerPromise?.who===npc?.name);
    if(!npc || npc.dead || (plan.when==="promiseMissed" && promise && promise.promiseStatus!=="missed")){
      plan.status = "cancelled";
      continue;
    }
    if(npc.lastSeenPlace && npc.lastSeenPlace!==plan.place) continue;
    const atPlace = place===plan.place;
    if((plan.when==="away" && atPlace) || (plan.when==="present" && !atPlace)
      || (plan.when==="promiseMissed" && promise?.promiseStatus!=="missed")) continue;
    plan.status = "done";
    plan.who = npc.name;
    plan.resolvedTurn = turn;
    const moved = previousPlace && place!==previousPlace && (plan.when==="away" || plan.when==="present");
    plan.resolvedMinute = moved ? now : Math.max(plan.dueMinute,before,promise?.resolvedMinute||0);
    const observed = atPlace && place===previousPlace && nearby.has(npc.name) && (state.present||[]).includes(npc.name);
    plan.knownBy = observed ? [npc.name,"玩家"] : [npc.name];
    report("人物行动 · "+npc.name+"："+plan.action,[...plan.knownBy]);
    if(observed) npc.lastAction = plan.action;
  }
  for(const news of (scene.npcPlanNews||[])){
    const plan = plans.find(p=>p.id===news.id && p.status==="done" && p.resolvedTurn<turn);
    const source = personFor(news.from);
    if(!plan || !source || source.dead || !nearby.has(source.name) || !plan.knownBy.includes(source.name)) continue;
    const line = (scene.lines||[]).filter(l=>l.who===source.name)[news.beat-1];
    if(line?.t!=="say") continue;
    const target = personFor(line.to);
    const directToPlayer = line.to==="玩家" || line.to==="你" || !line.to
      || line.to===state.playerIdentity?.name || line.to===state.worldRole?.name;
    const recipient = directToPlayer ? "玩家" : target && !target.dead && nearby.has(target.name) ? target.name : "";
    if(!recipient || plan.knownBy.includes(recipient)) continue;
    plan.knownBy.push(recipient);
    report("得知"+plan.who+"的行动 · "+plan.action,[source.name,recipient]);
    if(recipient==="玩家"){
      const npc = personFor(plan.who);
      if(npc) npc.lastAction = plan.action;
    }
  }
  const used = plans.find(p=>p.id===choice?.npcPlanId && npcPlanChoiceAvailable(p,state));
  if(used && (scene.npcPlanUsed||[]).includes(used.id) && (scene.advance || scene.lines?.some(l=>l.text))){
    used.usedTurn = turn;
  }
  for(const draft of (scene.npcPlans||[])){
    const npc = personFor(draft.who);
    if(!npc || npc.dead || npc.group || npc.transient || plans.some(p=>p.id===draft.id
      || p.who===npc.name && (p.status==="pending" || p.action===draft.action && p.place===draft.place))) continue;
    const witnessed = (nearby.has(npc.name) || (state.present||[]).includes(npc.name))
      && (scene.lines||[]).some(line=>line.who===npc.name);
    const knownLocation = npc.lastSeenPlace===draft.place || witnessed && (draft.place===place || draft.place===previousPlace);
    if(!knownLocation || !(npc.goal || npc.agenda || witnessed)) continue;
    if(draft.when==="promiseMissed" && ![...(state.openLoops||[]),...closedPromises]
      .some(l=>l.id===draft.promiseId && l.playerPromise?.who===npc.name)) continue;
    plans.push({...draft,who:npc.name,createdTurn:turn,dueMinute:now+draft.inMinutes,status:"pending",knownBy:[npc.name]});
  }
  return {plans,entries,facts};
}

function npcPlanChoiceAvailable(plan,state){
  return plan.status==="done" && !plan.usedTurn && !!plan.opens && plan.place===state.environment?.place
    && plan.knownBy?.includes("玩家");
}

function npcPlanChoices(state){
  return (state.npcPlans||[]).filter(p=>npcPlanChoiceAvailable(p,state))
    .filter(p=>npcPlanAllowsChoice({text:p.opens},state.npcPlans)).slice(-3).reverse()
    .map(p=>({text:p.opens,tradeoff:p.who+"改过安排后开放的行动",npcPlanId:p.id}));
}

function npcPlanAllowsChoice(choice,plans){
  if(!choice.text) return true;
  const match = text=>text && (choice.text===text || textSimilarity(choice.text,text)>=0.85);
  let latest = null;
  for(const plan of (plans||[])){
    if(plan.status!=="done" || !plan.knownBy?.includes("玩家") || !(match(plan.closes) || match(plan.opens))) continue;
    if(!latest || plan.resolvedMinute>latest.resolvedMinute
      || plan.resolvedMinute===latest.resolvedMinute && plan.resolvedTurn>=latest.resolvedTurn) latest = plan;
  }
  return !latest || (match(latest.opens) && !latest.usedTurn);
}
