"use strict";
/* ==================== 引擎 · 场景解析与校验 ==================== */
/* extractJSON / readScene / validate*：把模型输出变成可提交的场景对象。 */

// 选项性质：probe 打听/求证，risk 冒险/动手，wait 等待/离开/换目标。
// 模型应显式标注；缺失时按措辞兜底推断，避免老存档或散文解析的选项被误判。
const CHOICE_KINDS = ["probe","risk","wait"];
const CHOICE_KIND_LABELS = {probe:"打听/求证",risk:"冒险/动手",wait:"等待/离开/换目标"};

function choiceKindOf(choice){
  if(choice && CHOICE_KINDS.includes(choice.kind)) return choice.kind;
  const text = String(choice?.text||"");
  if(/问|打听|查|求证|确认|请教|询问|试探|套话|翻|找|看|观察|搜|核对|验/.test(text)) return "probe";
  if(/闯|潜|威胁|摊牌|逼|出手|打|抢|偷|付|买|赌|冲|追|砸|揭|亮|拦|押|夺|逃/.test(text)) return "risk";
  if(/等|离开|走|撤|留|放|休息|回去|准备|收|整理|先/.test(text)) return "wait";
  return "";
}

// 判断玩家是否真的选了「等待/离开/换目标」。
// 显式 kind 优先；缺 kind 时按措辞推断，但排除「收拾/照常/做完」这类日常动作，
// 否则「（收拾屋子）」会被误当成等待而强行推进时间。
const WAIT_ROUTINE_RE = /收拾|整理|打扫|照常|照旧|做完|忙完|洗衣|洗碗|散步|走回|回家|赶路|吃完|休息|睡|练|写|读/;
function isWaitChoice(choice){
  if(!choice || choice.idle) return false;
  if(choice.kind==="wait") return true;
  if(choice.kind) return false;
  if(choiceKindOf(choice)!=="wait") return false;
  return !WAIT_ROUTINE_RE.test(String(choice.text||""));
}

// 三个以上选项时：至少要有两种不同性质，并至少一项交代代价。
// 只有三条全是同一性质才重写；未标 kind 时按措辞推断，判断不出就不拦。
// 两条选项的局面（确实只有两条合理路）不强制凑满三种。
function choiceSetIssue(scene){
  if(!scene || scene.prose || scene.ending) return null;
  const choices = (scene.choices||[]).filter(c=>c && c.text && !isGenericChoice(c.text)).slice(0,4);
  if(choices.length<3) return null;
  const kinds = choices.map(choiceKindOf).filter(Boolean);
  const distinct = new Set(kinds);
  if(kinds.length>=2 && distinct.size<2){
    // 同性质但做法/对象明显不同时不再退回重写：三个「打听」如果分别问不同的人、
    // 用不同办法，玩家体验上仍是三条不同的路。只有措辞也高度相似才重写。
    let maxSim = 0;
    for(let i=0;i<choices.length;i++){
      for(let j=i+1;j<choices.length;j++){
        maxSim = Math.max(maxSim, textSimilarity(String(choices[i].text||""),String(choices[j].text||"")));
      }
    }
    if(maxSim>=0.55){
      const only = CHOICE_KIND_LABELS[[...distinct][0]] || "同一种";
      return "本幕三个选项的性质完全一样（都是「"+only+"」）。请至少把其中一项换成另一种性质——"
        +CHOICE_KINDS.filter(k=>k!==[...distinct][0]).map(k=>"「"+CHOICE_KIND_LABELS[k]+"」").join(" 或 ")
        +"——不要只换措辞。";
    }
  }
  const hasCost = choices.some(c=>c.cost
    || /花|付|费|钱|文|银|两|得罪|欠|人情|受伤|风险|代价|错过|失去|被记|暴露|惊动|消耗|拖到|迟到|违约|惹/.test(String(c.tradeoff||"")));
  if(!hasCost){
    return "三个选项都没有写清代价或风险。请至少给一项加上 cost（例如花多少钱、得罪谁、欠下什么人情、可能错过什么），让玩家看得见选它要付出什么。";
  }
  return null;
}

function extractJSON(text){
  let clean = String(text).trim();
  // 去掉可能存在的 markdown 围栏（开头/结尾，含流式未闭合的围栏）
  clean = clean.replace(/^```(?:json)?\s*/i,"").replace(/```\s*$/,"");
  const i = clean.indexOf("{"), j = clean.lastIndexOf("}");
  const body = i>=0 && j>i ? clean.slice(i,j+1) : clean;
  try{ return JSON.parse(body); }catch(e){}
  // 容错 1：去掉对象/数组内的尾逗号
  const noTrailing = body.replace(/,\s*([}\]])/g,"$1");
  try{ return JSON.parse(noTrailing); }catch(e){}
  // 容错 2：逐字符扫描，处理字符串截断与未闭合的括号/数组（按栈补全）
  function repair(src){
    let out = "";
    const stack = [];
    let inStr = false, esc = false;
    for(const ch of src){
      out += ch;
      if(inStr){
        if(esc){ esc = false; }
        else if(ch==="\\"){ esc = true; }
        else if(ch==="\""){ inStr = false; }
      }else{
        if(ch==="\""){ inStr = true; }
        else if(ch==="{"){ stack.push("}"); }
        else if(ch==="["){ stack.push("]"); }
        else if(ch==="}"||ch==="]"){ if(stack[stack.length-1]===ch) stack.pop(); }
      }
    }
    // 字符串未闭合：若结尾悬空反斜杠则先转义它自身，再补一个引号
    if(inStr){ if(esc) out += "\\"; out += "\""; }
    // 去掉末尾悬空的逗号/冒号（截断常见）
    out = out.replace(/[,\s]+$/,"").replace(/:\s*$/,'');
    // 按栈逆序补全括号
    while(stack.length) out += stack.pop();
    return out;
  }
  const repaired = repair(noTrailing);
  try{ return JSON.parse(repaired); }catch(e){}
  // 容错 2b：清理字符串内的非法转义（如 \U、\ 后跟非合法转义字符）
  const sanitize = s => s.replace(/\\(?!["\\/bfnrtu])/g,"\\\\");
  try{ return JSON.parse(sanitize(repaired)); }catch(e){}
  // 容错 3：对修复版再去一次尾逗号
  try{ return JSON.parse(sanitize(repaired).replace(/,\s*([}\]])/g,"$1")); }catch(e){}
  // 容错 4：尝试截到最后一个完整的对象/数组闭合处再补全
  try{
    const lastBrace = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
    if(lastBrace > 0){
      const partial = repair(body.slice(0, lastBrace+1));
      return JSON.parse(partial.replace(/,\s*([}\]])/g,"$1"));
    }
  }catch(e){}
  throw new Error("剧情格式无法解析，请重试");
}

function parseProseScene(raw){
  let text = String(raw || "").trim();
  if(!text) return null;
  // 去掉 markdown 代码围栏
  text = text.replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/i, "").trim();
  // 定位「选项」区块（兼容 **选项：** / 选项: / 你可以： 等）
  const optMatch = text.match(/\n\s*(?:\*\*)?\s*(?:选项|可选|你的选择|你可以)\s*(?:\*\*)?\s*[:：]?/);
  let body = text, optBlock = "";
  if(optMatch && optMatch.index !== undefined){
    body = text.slice(0, optMatch.index).trim();
    optBlock = text.slice(optMatch.index + optMatch[0].length);
  } else {
    // 没有标题时，尝试从第一个「1.」编号行起切分
    const numStart = text.search(/\n\s*1[\.、．)]\s+\S/);
    if(numStart > 0){ body = text.slice(0, numStart).trim(); optBlock = text.slice(numStart); }
  }
  body = body.replace(/\*\*/g, "").trim();
  if(!body) return null;
  // 解析编号选项
  const choices = [];
  const lines = optBlock.split("\n");
  for(let line of lines){
    line = line.replace(/\*\*/g, "").trim();
    const m = line.match(/^\d+\s*[\.、．)]\s*(.+)$/);
    if(!m) continue;
    let t = m[1].trim();
    let tradeoff = "";
    const sep = t.split(/\s*[—–-]{1,2}\s*/);
    if(sep.length >= 2){ t = sep[0].trim(); tradeoff = sep.slice(1).join(" — ").trim(); }
    // 去掉可能的结尾标点
    t = t.replace(/[。；;]\s*$/, "");
    if(t) choices.push({ text: t.slice(0, 200), ...(tradeoff ? { tradeoff: tradeoff.slice(0, 120) } : {}) });
    if(choices.length >= 4) break;
  }
  if(!body && !choices.length) return null;
  return {
    narration: body.slice(0, 1200),
    choices: choices.length ? choices : [{ text: "继续" }],
    beats: [],
    present: undefined,
    characters: []
  };
}

function readCombatData(value){
  if(!value || typeof value!=="object" || Array.isArray(value)) return undefined;
  const power = Number.isFinite(value.power) ? clamp(Math.round(value.power),0,200) : undefined;
  const energyMax = Number.isFinite(value.energyMax) ? clamp(Math.round(value.energyMax),0,300) : undefined;
  const energy = Number.isFinite(value.energy) ? clamp(Math.round(value.energy),0,energyMax ?? 300) : undefined;
  const techniques = Array.isArray(value.techniques) ? value.techniques.slice(0,8).map(t=>({
    name:typeof t?.name==="string" ? t.name.trim().slice(0,60) : "",
    desc:typeof t?.desc==="string" ? t.desc.trim().slice(0,160) : "",
    cost:Number.isFinite(t?.cost) ? Math.max(0,Math.round(t.cost)) : 0,
    power:Number.isFinite(t?.power) ? Math.max(0,Math.round(t.power)) : 0
  })).filter(t=>t.name) : undefined;
  if(power===undefined && energy===undefined && !techniques?.length) return undefined;
  return {mode:typeof value.mode==="string" ? value.mode.trim().slice(0,30) || undefined : undefined,power,energy,energyMax,techniques};
}

function readScene(raw){
  let obj, fromProse = false;
  try{
    obj = extractJSON(raw);
  }catch(parseErr){
    // 兜底：模型偶尔无视 JSON 要求，直接写散文 +「选项：1. 2. 3.」
    const prose = parseProseScene(raw);
    if(!prose) throw parseErr;
    obj = prose;
    fromProse = true;
  }
  if(!obj || typeof obj!=="object") throw new Error("剧情格式无效");
  const short = (value, max) => typeof value==="string" ? value.trim().slice(0,max) : "";
  const offers = Array.isArray(obj.offers) ? obj.offers.slice(0,5).map(o=>({
    id:short(o?.id,60), seller:short(o?.seller,60), item:short(o?.item,90), reason:short(o?.reason,120),
    price:o?.kind==="barter" ? 0 : Number.isSafeInteger(o?.price) && o.price>0 && o.price<=100000000 ? o.price : null,
    ...readEconomicOffer(o)
  })).filter(o=>o.id && o.seller && o.item && o.price!==null && (o.price>0 || o.barterItem)) : null;
  const economy = {unit:short(obj.economy?.unit,16),reference:short(obj.economy?.reference,240),
    mode:["ancient","modern","future","barter"].includes(obj.economy?.mode) ? obj.economy.mode : ""};
  const exertion = {
    kind:["walk","work","strenuous"].includes(obj.exertion?.kind) ? obj.exertion.kind : "",
    minutes:Number.isFinite(obj.exertion?.minutes) ? Math.max(0,Math.round(obj.exertion.minutes)) : 0,
    reason:short(obj.exertion?.reason,100), harsh:obj.exertion?.harsh===true
  };
  const reputation = {scope:short(obj.reputation?.scope,60),reason:short(obj.reputation?.reason,140)};
  const env = obj.environment;
  const environment = {
    time:short(env?.time,10), elapsedMinutes:env?.elapsedMinutes,
    datetime:validDateParts(env?.datetime) ? {year:Number(env.datetime.year),month:Number(env.datetime.month),day:Number(env.datetime.day),hour:Number(env.datetime.hour||0),minute:Number(env.datetime.minute||0),second:Number(env.datetime.second||0)} : null,
    era:short(env?.era,120), background:short(env?.background,320),
    place:short(env?.place,100), weather:short(env?.weather,80),
    conditions:typeof env?.conditions==="string" ? short(env.conditions,180) : undefined,
    location:{
      terrain:short(env?.location?.terrain,120),authority:short(env?.location?.authority,120),
      custom:short(env?.location?.custom,140),rule:short(env?.location?.rule,160),
      weatherMode:["local","none"].includes(env?.location?.weatherMode) ? env.location.weatherMode : ""
    }
  };
  const path = obj.training?.path;
  const training = Object.hasOwn(MARTIAL_PATHS,path) && Number.isSafeInteger(obj.training.minutes) && obj.training.minutes>0
    ? {path,minutes:obj.training.minutes} : null;
  const chance = obj.breakthroughOpportunity;
  const opportunity = chance && Object.hasOwn(MARTIAL_PATHS,chance.path) && ["teacher","manual","insight"].includes(chance.kind)
    ? {path:chance.path,kind:chance.kind,source:short(chance.source,80),detail:short(chance.detail,160)} : null;
  const present = Array.isArray(obj.present)
    ? [...new Set(obj.present.map(name=>short(name,60)).filter(n=>n && n!=="你" && n!=="玩家"))].slice(0,12) : null;
  const entered = Array.isArray(obj.entered)
    ? [...new Set(obj.entered.map(name=>short(name,60)).filter(n=>n && n!=="你" && n!=="玩家"))].slice(0,6) : [];
  const left = Array.isArray(obj.left)
    ? [...new Set(obj.left.map(name=>short(name,60)).filter(n=>n && n!=="你" && n!=="玩家"))].slice(0,6) : [];
  const plot = {
    goal:short(obj.plot?.goal,160),
    conflict:short(obj.plot?.conflict,160),
    next:short(obj.plot?.next,160)
  };
  const chapter = (obj.chapter && typeof obj.chapter==="object") ? {
    title:short(obj.chapter.title,80), goal:short(obj.chapter.goal,180),
    stakes:short(obj.chapter.stakes,180), next:short(obj.chapter.next,160),
    phase:Object.hasOwn(CHAPTER_PHASES,obj.chapter.phase) ? obj.chapter.phase : "",
    goalState:["impossible","dead","void","obsolete"].includes(obj.chapter.goalState) ? "impossible" : "",
    outcome:short(obj.chapter.outcome,240)
  } : null;
  const loopsAdd = Array.isArray(obj.loopsAdd) ? obj.loopsAdd.slice(0,4).map(l=>({
    id:short(l?.id,40), text:short(l?.text,180), kind:short(l?.kind,30),
    dueTurn:Number.isFinite(l?.dueTurn) ? clamp(Math.round(l.dueTurn),1,100000) : null,
    dueMinute:Number.isFinite(l?.dueMinute) ? clamp(Math.round(l.dueMinute),0,5256000) : null,
    dueInMinutes:Number.isFinite(l?.dueInMinutes) ? clamp(Math.round(l.dueInMinutes),0,5256000) : null,
    npcAction:l?.npcAction && short(l.npcAction.who,60) && short(l.npcAction.text,180)
      ? {who:short(l.npcAction.who,60),text:short(l.npcAction.text,180)} : null,
    playerPromise:l?.playerPromise ? {
      who:short(l.playerPromise.who,60),action:short(l.playerPromise.action,100),
      kept:short(l.playerPromise.kept,140),missed:short(l.playerPromise.missed,140),
      opportunity:short(l.playerPromise.opportunity,100)
    } : null,
    participants:Array.isArray(l?.participants) ? l.participants.map(n=>short(n,60)).filter(Boolean).slice(0,6) : [],
    knownBy:Array.isArray(l?.knownBy) ? [...new Set(l.knownBy.map(n=>short(n,60)).filter(Boolean))].slice(0,12) : []
  })).filter(l=>l.text || l.id) : [];
  const loopsDone = Array.isArray(obj.loopsDone)
    ? obj.loopsDone.map(id=>short(id,80)).filter(Boolean).slice(0,6) : [];
  const characters = (Array.isArray(obj.characters) ? obj.characters : []).slice(0,6).map(c=>({
    name:short(c?.name,60),
    background:short(c?.background,240),
    personality:short(c?.personality,120),
    agenda:short(c?.agenda,200),
    conviction:short(c?.conviction,140),
    dilemma:typeof c?.dilemma==="string" ? short(c.dilemma,180) : undefined,
    shift:short(c?.shift,220),
    hobby:short(c?.hobby,120),
    voice:short(c?.voice,160),
    goal:short(c?.goal,160),
    agenda:short(c?.agenda,160),
    attitude:short(c?.attitude,160),
    change:short(c?.change,200),
    knows:short(c?.knows,350),
    job:short(c?.job,120),
    identity:short(c?.identity,200),
    routine:short(c?.routine,200),
    age:Number.isFinite(c?.age) ? clamp(Math.round(c.age),0,200) : undefined,
    gender:short(c?.gender,10),
    species:short(c?.species,40),
    tie:short(c?.tie,80),
    appearance:short(c?.appearance,300),
    origin:short(c?.origin,120),
    outfit:short(c?.outfit,200),
    height:Number.isFinite(c?.height) ? clamp(Math.round(c.height),30,300) : undefined,
    weight:Number.isFinite(c?.weight) ? clamp(Math.round(c.weight),2,500) : undefined,
    combat:readCombatData(c?.combat),
    hp:Number.isFinite(c?.hp) ? clamp(Math.round(c.hp),0,100) : undefined,
    dead:(c?.dead===true || (Number.isFinite(c?.hp) && c.hp<=0)) ? true : undefined,
    wealth:short(c?.wealth,120),
    coin:Number.isFinite(c?.coin) ? Math.max(0,Math.round(c.coin)) : undefined,
    income:Number.isFinite(c?.income) ? Math.max(0,Math.round(c.income)) : undefined,
    birth:validDateParts(c?.birth) ? {year:Number(c.birth.year),month:Number(c.birth.month),day:Number(c.birth.day),hour:Number(c.birth.hour||0),minute:Number(c.birth.minute||0),second:Number(c.birth.second||0)} : undefined,
    incomePlan:(c?.incomePlan && typeof c.incomePlan==="object") ? {
      type:["daily","weekly","monthly","freelance","shared","dependent","business","none"].includes(c.incomePlan.type) ? c.incomePlan.type : "none",
      amount:Number.isFinite(c.incomePlan.amount) ? Math.max(0,Math.round(c.incomePlan.amount)) : 0,
      payday:Number.isFinite(c.incomePlan.payday) ? clamp(Math.round(c.incomePlan.payday),1,31) : 1,
      source:short(c.incomePlan.source,80),
      sharedWith:short(c.incomePlan.sharedWith,60)
    } : undefined,
    savings:Number.isFinite(c?.savings) ? Math.max(0,Math.round(c.savings)) : undefined,
    assets:Array.isArray(c?.assets) ? c.assets.slice(0,4).map(a=>({
      type:short(a?.type,30), name:short(a?.name,80),
      value:Number.isFinite(a?.value) ? Math.max(0,Math.round(a.value)) : 0,
      output:{coin:Number.isFinite(a?.output?.coin)?Math.max(0,Math.round(a.output.coin)):0,food:Number.isFinite(a?.output?.food)?Math.max(0,Math.round(a.output.food)):0},
      upkeep:{coin:Number.isFinite(a?.upkeep?.coin)?Math.max(0,Math.round(a.upkeep.coin)):0,food:Number.isFinite(a?.upkeep?.food)?Math.max(0,Math.round(a.upkeep.food)):0},
      location:short(a?.location,80)
    })).filter(a=>a.name) : undefined,
    rep:Number.isFinite(c?.rep) ? Math.round(c.rep) : undefined,
    moral:Number.isFinite(c?.moral) ? clamp(Math.round(c.moral),-100,100) : undefined,
    wanted:Number.isFinite(c?.wanted) ? clamp(Math.round(c.wanted),0,100) : undefined,
    adult:c?.adult===false ? false : (c?.adult===true ? true : undefined),
    kinks:Array.isArray(c?.kinks) ? c.kinks.map(k=>short(k,60)).filter(Boolean).slice(0,5) : undefined,
    intimacy:Number.isFinite(c?.intimacy) ? clamp(Math.round(c.intimacy),0,100) : undefined,
    desire:Number.isFinite(c?.desire) ? clamp(Math.round(c.desire),0,100) : undefined,
    links:(Array.isArray(c?.links) ? c.links.slice(0,5).map(l=>({
      name:short(l?.name,60), relation:short(l?.relation,30),
      aff:Number.isFinite(l?.aff) ? clamp(Math.round(l.aff),0,100) : undefined,
      desire:Number.isFinite(l?.desire) ? clamp(Math.round(l.desire),0,100) : undefined
    })).filter(l=>l.name) : undefined)
  })).filter(c=>c.name);
  const ending = obj.end && typeof obj.end==="object" && short(obj.end.text,1200)
    ? {good:obj.end.good===true,title:short(obj.end.title,80),text:short(obj.end.text,1200)} : null;
  const lines = [];
  if(short(obj.narration,1200)) lines.push(narr(short(obj.narration,1200)));
  const point = obj.decisionPoint;
  const dailyDecision = point && ["clue","relationship","choice"].includes(point.kind)
    && Number.isSafeInteger(point.beat) && point.beat>=0 && point.beat<=8
    ? {kind:point.kind,beat:point.beat} : null;
  const beats = Array.isArray(obj.beats) ? obj.beats : obj.dialogue;
  if(Array.isArray(beats)){
    for(const [index,beat] of beats.slice(0,8).entries()){
      const text = short(beat?.text,600);
      if(!text) continue;
      const who = short(beat.who,60);
      const order = (obj.lifeReactions?.length || obj.relationshipEvent || dailyDecision) ? {beat:index+1} : {};
      if(beat.kind==="action"){
        if(who) lines.push({t:"npc-action",who,text,...order});
      }else lines.push({...say(who||"？",text),to:short(beat.to,60),...order});
    }
  }
  if(!lines.length && !ending) throw new Error("AI 未返回有效的剧情，请重试");
  const seenChoices = new Set();
  const offeredChoices = (Array.isArray(obj.choices) ? obj.choices : []).slice(0,8).flatMap(c=>{
    const text = short(c?.text,200);
    const label = text.replace(/[\s\p{P}]/gu,"");
    if(!label || seenChoices.has(label)) return [];
    seenChoices.add(label);
    const effect = readEffects(c.effect);
    const tradeoff = short(c.tradeoff,120);
    const cost = short(c.cost,80);
    const rawKind = short(c.kind,12).toLowerCase();
    const kind = CHOICE_KINDS.includes(rawKind) ? rawKind : "";
    const attr = short(c.attr,24);
    const skill = short(c.skill,24);
    return [{text,tradeoff,...(kind ? {kind} : {}),...(cost ? {cost} : {}),
      ...(effect ? {effect} : {}),...(attr ? {attr} : {}),...(skill ? {skill} : {})}];
  });
  const specificChoices = offeredChoices.filter(c=>!isGenericChoice(c.text));
  const choices = (specificChoices.length>=2 ? specificChoices : offeredChoices).slice(0,4);
  const fact = short(obj.consequence?.fact,200);
  const ck = obj.check && typeof obj.check === "object" ? obj.check : null;
  const ckSkill = ck ? short(ck.skill,24) : "";
  const ckAttr = ck ? short(ck.attr,24) : "";
  const ckName = ckSkill || ckAttr || (ck ? short(ck.name,24) : "");
  const ckResult = ck && ["success","partial","fail"].includes(ck.result) ? ck.result : "";
  const check = (ck && ckName && ckResult) ? {
    name: ckName, kind: ckSkill ? "skill" : "attr", result: ckResult,
    note: ck ? short(ck.note ?? ck.text,200) : ""
  } : null;
  return {
    lines, ending, plot, chapter, loopsAdd, loopsDone, present, characters, environment, effects:readEffects(obj.effects),
    clockCheck:short(obj.clockCheck,20),
    dailyDecision, hasDailyDecision:point!=null,
    ...readNpcPlans(obj,short),
    promiseDone:Array.isArray(obj.promiseDone) ? obj.promiseDone.slice(0,6)
      .map(p=>({id:short(p?.id,80),beat:p?.beat}))
      .filter(p=>p.id && Number.isSafeInteger(p.beat) && p.beat>0) : [],
    lifeEvents:readLifeEvents(obj.lifeEvents),
    genreData:readGenreData(obj,short),
    evidenceAdd:Array.isArray(obj.evidenceAdd) ? obj.evidenceAdd.slice(0,2).map(e=>({
      id:short(e?.id,50),title:short(e?.title,65),claim:short(e?.claim,180),kind:short(e?.kind,24),
      source:short(e?.source,100),knownBy:Array.isArray(e?.knownBy) ? e.knownBy.map(n=>short(n,60)).filter(Boolean).slice(0,8) : []
    })).filter(e=>e.id && e.title && e.claim && e.source && Object.hasOwn(EVIDENCE_KINDS,e.kind)) : [],
    evidenceResult:obj.evidenceResult && {
      result:short(obj.evidenceResult.result,24),detail:short(obj.evidenceResult.detail,220),
      basis:short(obj.evidenceResult.basis,50)
    },
    lifeNews:Array.isArray(obj.lifeNews) ? obj.lifeNews.slice(0,12).map(n=>({
      eventId:short(n?.eventId,32),from:short(n?.from,60),to:short(n?.to,60)
    })).filter(n=>n.eventId && n.from && n.to) : [],
    lifeReactions:Array.isArray(obj.lifeReactions) ? obj.lifeReactions.slice(0,8).map(r=>({
      eventId:short(r?.eventId,32),who:short(r?.who,60),beat:r?.beat
    })).filter(r=>r.eventId && r.who && Number.isInteger(r.beat) && r.beat>=1 && r.beat<=8) : [],
    offers, economy, exertion, training, opportunity,
    payment:short(obj.payment,100),
    moneyMoves:Array.isArray(obj.moneyMoves) ? obj.moneyMoves.slice(0,8).map(move=>({
      amount:move?.amount,
      category:short(move?.category,24),
      detail:short(move?.detail,100),
      atMinute:Number.isSafeInteger(move?.atMinute) && move.atMinute>=0 ? move.atMinute : null
    })).filter(move=>Number.isSafeInteger(move.amount) && move.amount!==0
      && Math.abs(move.amount)<=100000000 && move.detail) : [],
    insuredEvent:["injury","cargo","property"].includes(obj.insuredEvent?.risk)
      ? {risk:obj.insuredEvent.risk,reason:short(obj.insuredEvent.reason,120),
        atMinute:Number.isSafeInteger(obj.insuredEvent.atMinute) && obj.insuredEvent.atMinute>=0 ? obj.insuredEvent.atMinute : null} : null,
    community:short(obj.community,60),
    reputation:reputation.scope && reputation.reason ? reputation : null,
    purchaseId:short(obj.purchaseId,60), purchaseDeclined:obj.purchaseDeclined===true,
    purchaseAtMinute:Number.isSafeInteger(obj.purchaseAtMinute) && obj.purchaseAtMinute>=0 ? obj.purchaseAtMinute : 0,
    debtAction:{kind:short(obj.debtAction?.kind,16),reason:short(obj.debtAction?.reason,100)},
    rested:obj.rested===true,
    restMode:["sleep","break","charge"].includes(obj.restMode) ? obj.restMode : "",
    restMinutes:Number.isSafeInteger(obj.restMinutes) && obj.restMinutes>=0 ? obj.restMinutes : null,
    restQuality:obj.restQuality==="poor" ? "poor" : "safe",
    rewardInEffects:Array.isArray(obj.rewardInEffects)
      ? obj.rewardInEffects.map(id=>short(id,80)).filter(Boolean).slice(0,5) : null,
    entered, left, prose:fromProse,
    worldProgress:Number.isFinite(obj.worldProgress) ? clamp(Math.round(obj.worldProgress),0,100) : null,
    choices:choices.length ? choices : [{text:"继续"}],
    scene:short(obj.scene,150), summary:short(obj.summary,1600),
    advance:short(obj.advance,200),
    intimacyStage:short(obj.intimacyStage,24),
    playerDesire:Number.isFinite(obj.playerDesire)?clamp(Math.round(obj.playerDesire),0,100):null,
    playerIncome:Number.isFinite(obj.playerIncome)?Math.max(0,Math.round(obj.playerIncome)):null,
    playerBirth:validDateParts(obj.playerBirth) ? {year:Number(obj.playerBirth.year),month:Number(obj.playerBirth.month),day:Number(obj.playerBirth.day),hour:Number(obj.playerBirth.hour||0),minute:Number(obj.playerBirth.minute||0),second:Number(obj.playerBirth.second||0)} : undefined,
    playerIncomePlan:(obj.playerIncomePlan && typeof obj.playerIncomePlan==="object") ? {
      type:["daily","weekly","monthly","freelance","shared","dependent","business","none"].includes(obj.playerIncomePlan.type) ? obj.playerIncomePlan.type : "none",
      amount:Number.isFinite(obj.playerIncomePlan.amount) ? Math.max(0,Math.round(obj.playerIncomePlan.amount)) : 0,
      payday:Number.isFinite(obj.playerIncomePlan.payday) ? clamp(Math.round(obj.playerIncomePlan.payday),1,31) : 1,
      source:short(obj.playerIncomePlan.source,80),
      sharedWith:short(obj.playerIncomePlan.sharedWith,60)
    } : undefined,
    playerSavings:Number.isFinite(obj.playerSavings)?Math.max(0,Math.round(obj.playerSavings)):undefined,
    playerExpensePlans:Array.isArray(obj.playerExpensePlans) ? readExpensePlans(obj.playerExpensePlans) : undefined,
    playerAssets:Array.isArray(obj.playerAssets) ? obj.playerAssets.slice(0,4).map(a=>({
      type:short(a?.type,30), name:short(a?.name,80),
      value:Number.isFinite(a?.value)?Math.max(0,Math.round(a.value)):0,
      output:{coin:Number.isFinite(a?.output?.coin)?Math.max(0,Math.round(a.output.coin)):0,food:Number.isFinite(a?.output?.food)?Math.max(0,Math.round(a.output.food)):0},
      upkeep:{coin:Number.isFinite(a?.upkeep?.coin)?Math.max(0,Math.round(a.upkeep.coin)):0,food:Number.isFinite(a?.upkeep?.food)?Math.max(0,Math.round(a.upkeep.food)):0},
      location:short(a?.location,80)
    })).filter(a=>a.name) : undefined,
    playerCoin:Number.isFinite(obj.playerCoin)?Math.max(0,Math.round(obj.playerCoin)):null,
    playerGender:short(obj.playerGender,10),
    playerSpecies:short(obj.playerSpecies,40),
    playerAge:Number.isFinite(obj.playerAge) ? clamp(Math.round(obj.playerAge),0,200) : undefined,
    playerHeight:Number.isFinite(obj.playerHeight) ? clamp(Math.round(obj.playerHeight),30,300) : undefined,
    playerWeight:Number.isFinite(obj.playerWeight) ? clamp(Math.round(obj.playerWeight),2,500) : undefined,
    playerAppearance:short(obj.playerAppearance,300),
    playerOrigin:short(obj.playerOrigin,120),
    playerOutfit:short(obj.playerOutfit,200),
    playerCombat:readCombatData(obj.playerCombat),
    playerDrives:(obj.playerDrives && typeof obj.playerDrives==="object" && !Array.isArray(obj.playerDrives)) ? (function(){
      const o={};
      for(const k of ["money","power","sex","people","items"]) if(Number.isFinite(obj.playerDrives[k])) o[k]=clamp(Math.round(obj.playerDrives[k]),0,100);
      return Object.keys(o).length ? o : null;
    })() : null,
    check,
    memory:(Array.isArray(obj.memoryAdd) ? obj.memoryAdd : []).slice(0,8).map(m=>short(m,160)).filter(Boolean),
    anchors:(Array.isArray(obj.anchorAdd) ? obj.anchorAdd : []).slice(0,6).map(a=>short(a,200)).filter(Boolean),
    relations:(Array.isArray(obj.relations) ? obj.relations : []).slice(0,8).map(r=>({
      name:short(r?.name,60), relation:short(r?.relation,40),
      aff:Number.isFinite(r?.aff) ? clamp(Math.round(r.aff),0,100) : undefined,
      intimacy:Number.isFinite(r?.intimacy) ? clamp(Math.round(r.intimacy),0,100) : undefined,
      desire:Number.isFinite(r?.desire) ? clamp(Math.round(r.desire),0,100) : undefined
    })).filter(r=>r.name),
    consequence:fact ? {fact,followUp:short(obj.consequence.followUp,180)} : null,
    avert:(Array.isArray(obj.avert) ? obj.avert : []).slice(0,3).map(event=>({
      id:short(event?.id,24),reason:short(event?.reason,180)
    })).filter(event=>event.id && event.reason),
    questAdd:(Array.isArray(obj.questAdd) ? obj.questAdd : []).slice(0,4).map(q=>({
      id:short(q?.id,60), title:short(q?.title,80), desc:short(q?.desc,240), secret:short(q?.secret,320),
      reward:(q?.reward && typeof q.reward==="object") ? {
        coin:Number.isFinite(q.reward.coin) ? Math.round(q.reward.coin) : undefined,
        rep:Number.isFinite(q.reward.rep) ? Math.round(q.reward.rep) : undefined
      } : undefined
    })).filter(q=>q.title),
    questDone:(Array.isArray(obj.questDone) ? obj.questDone : []).slice(0,4).map(id=>short(id,60)).filter(Boolean),
    questDrop:(Array.isArray(obj.questDrop) ? obj.questDrop : []).slice(0,4).map(id=>short(id,60)).filter(Boolean),
    items:(Array.isArray(obj.items) ? obj.items : []).slice(0,6).map(it=>{
      if(typeof it==="string"){ const n=short(it,80); return n?{name:n}:null; }
      if(it && typeof it==="object"){
        const name=short(it.name,80); if(!name) return null;
        const eff=readEffects(it.effect);
        return {name, desc:short(it.desc,160),
          value:Number.isFinite(it.value)?Math.max(0,Math.round(it.value)):undefined,
          effect:eff||undefined,
          consumable:(it.consumable===true)?true:(it.consumable===false?false:undefined),
          qty:Number.isFinite(it.qty)?Math.max(1,Math.round(it.qty)):undefined};
      }
      return null;
    }).filter(Boolean),
    abilities:(Array.isArray(obj.abilities) ? obj.abilities : []).slice(0,3).map(a=>short(a,80)).filter(Boolean),
    reports:(Array.isArray(obj.reports) ? obj.reports : []).slice(0,4).map(r=>({
      who:short(r?.who,60), reason:short(r?.reason,180), status:short(r?.status,40),
      place:short(r?.place,80), delayMinutes:Number.isFinite(r?.delayMinutes) ? clamp(Math.round(r.delayMinutes),0,10080) : undefined
    })).filter(r=>r.who || r.reason),
    foreshadowAdd:(Array.isArray(obj.foreshadowAdd) ? obj.foreshadowAdd : []).slice(0,3).map(f=>({
      hint:short(f?.hint,220), conflict:short(f?.conflict,180), basis:short(f?.basis,180),
      due:Number.isFinite(f?.due) ? clamp(Math.round(f.due),1,8) : 3
    })).filter(f=>f.hint),
    foreshadowDone:(Array.isArray(obj.foreshadowDone) ? obj.foreshadowDone : []).slice(0,4).map(x=>short(x,220)).filter(Boolean),
    hiddenQuest:(obj.hiddenQuest && typeof obj.hiddenQuest==="object" && (short(obj.hiddenQuest.title,120) || short(obj.hiddenQuest.status,20)))
      ? {
          title:short(obj.hiddenQuest.title,120),
          desc:short(obj.hiddenQuest.desc,300),
          stakes:short(obj.hiddenQuest.stakes,200),
          status:["active","done","failed"].includes(obj.hiddenQuest.status) ? obj.hiddenQuest.status : "active",
          reward:obj.hiddenQuest.reward && typeof obj.hiddenQuest.reward==="object" ? {
            coin:Number.isFinite(obj.hiddenQuest.reward.coin) ? Math.round(obj.hiddenQuest.reward.coin) : undefined,
            rep:Number.isFinite(obj.hiddenQuest.reward.rep) ? Math.round(obj.hiddenQuest.reward.rep) : undefined
          } : undefined,
          final:obj.hiddenQuest.final===true
        }
      : null
  };
}

function completeSceneChoices(choices,lines,present,place,plot){
  const specific = (choices||[]).filter(c=>c.text && !isGenericChoice(c.text));
  if(specific.length>=2) return specific;
  const names = new Set(present||[]);
  const people = [...new Map(lines.filter(l=>l.t==="say" && names.has(l.who)
    && (!l.to || l.to==="玩家" || l.to==="你")).map(l=>[l.who,l])).values()];
  for(const line of people.slice(0,2)){
    const clue = line.text.replace(/^[「“『]|[」”』]$/g,"").split(/[。！？；]/).map(t=>t.trim()).filter(Boolean)
      .find(t=>t.length>=5 && t.length<=22);
    const text = clue ? "请"+line.who+"说清「"+clue+"」涉及的条件"
      : "请"+line.who+"说说现在还能帮上什么忙";
    if(!specific.some(c=>c.text===text)) specific.push({text,kind:"probe",tradeoff:"可以问清当地的做法和风险"});
    if(specific.length>=2) return specific;
  }
  const next = plot?.next?.trim();
  if(next && !isGenericChoice(next) && !specific.some(c=>c.text.includes(next))){
    specific.push({text:"先弄清如何做到「"+next.slice(0,30)+"」",kind:"probe",tradeoff:"先确认条件，再决定是否行动"});
  }
  if(specific.length<2) specific.push({text:place ? "在"+place+"附近查看出入口和现场线索" : "环顾四周，看看附近有什么能用上的线索",
    kind:"probe",tradeoff:"先看清处境，会花一点时间"});
  if(specific.length<2) specific.push({text:"整理手头的线索和随身物品，看看能先做什么",kind:"wait",tradeoff:"可以独自准备下一步"});
  return specific;
}

function repairChoicesFromScene(scene,state){
  scene.choices = (scene.choices||[]).map(c=>{
    if(!c || c.kind) return c;
    const kind = typeof choiceKindOf==="function" ? choiceKindOf(c) : "";
    return kind ? {...c, kind} : c;
  });
  if(!state.turn || storyDetailFull() || scene.prose || scene.ending
    || scene.choices.filter(c=>!isGenericChoice(c.text)).length>=2) return;
  const possible = (scene.present||state.present||[]).concat(scene.entered||[]);
  const present = possible.filter(name=>!(scene.left||[]).includes(name));
  const hasSpokenLead = scene.lines.some(l=>l.t==="say" && present.includes(l.who)
    && (!l.to || l.to==="玩家" || l.to==="你"));
  if(!hasSpokenLead && (!scene.plot.next || isGenericChoice(scene.plot.next))) return;
  scene.choices=completeSceneChoices(scene.choices,scene.lines,present,scene.environment.place||state.environment.place,scene.plot);
}

/* 每幕校验：返回错误文案或 null。放宽松，避免正常开场被误判为失败；
   失败时会由 turn.js 的 aiTurn 自动重试一次，而不是直接弹错。 */

function validateSceneForTurn(scene, state){
  if(!scene || scene.prose) return null;
  if(!state.turn){
    const hasPlot = scene.plot.goal && (scene.plot.conflict || scene.plot.next);
    const hasSubstance = hasPlot || scene.lines.some(l=>l.t==="say" || l.t==="npc-action");
    const hasChoices = Array.isArray(scene.choices) && scene.choices.length>=1 && !scene.ending;
    if(!hasSubstance || !hasChoices) return "这次开场缺少完整的主线或互动，请重试。";
  }
  if(state.infiniteMode && scene.hiddenQuest && scene.hiddenQuest.status==="active"
    && (!state.hiddenQuest || state.hiddenQuest.status!=="active")
    && !(scene.foreshadowAdd && scene.foreshadowAdd.length)){
    return "新篇章必须同时留下至少一条伏笔：写清 hint（具体细节）、conflict（会引发什么冲突）、basis（建立在哪个已发生事实/人物/地点上）。";
  }
  if(!scene.ending && scene.choices.filter(c=>!isGenericChoice(c.text)).length<2){
    return "请给出至少两条根据本幕人物、线索和当前限制能够尝试的选项，各写取舍；不要只写「继续」。";
  }
  const choiceIssue = choiceSetIssue(scene);
  if(choiceIssue) return choiceIssue;
  if(state.turn && Array.isArray(state.choices) && state.choices.length && scene.choices.length){
    const dup = scene.choices.filter(c=>state.choices.some(p=>textSimilarity(c.text,p.text)>=0.82)).length;
    if(dup>=Math.min(2,scene.choices.length) && dup>=scene.choices.length-1){
      return "本幕选项与上一幕几乎重复。请换一种推进方式：改变地点、时间、参与者或冲突形式，给出真正不同的做法，不要重复上一幕的追问和试探。";
    }
  }
  if(scene.advance){
    const repeated = (state.sceneHistory||[]).slice(-3).filter(h=>h && h.advance && textSimilarity(h.advance,scene.advance)>=0.85).length;
    if(repeated>=2) return "本幕的 advance 与最近几幕几乎一样，说明主线在原地打转。请让局势发生新的实质变化，或跳一段时间直接切到下一个事件。";
  }
  if(!scene.ending){
    const motifs = typeof sceneMotifs==="function" ? sceneMotifs(scene) : [];
    const repeatedMotif = motifs.find(m=>(state.sceneHistory||[]).slice(-4).filter(h=>(h.motifs||[]).includes(m)).length>=3);
    if(repeatedMotif) return "本幕又一次使用了「"+motifLabel(repeatedMotif)+"」这个桥段，最近几幕已经反复出现。请换一种推进：换地点、换人物、换冲突形式或直接跳时间，不要再用同一种试探/追问/门外脚步/端茶沉默。";
    if(!state.intimateActive && !(state.afterglow>0)){
      const totalText = (scene.lines||[]).reduce((n,l)=>n+String(l.text||"").length,0);
      if(totalText<110) return "本幕文本过短，信息量不足。请补充具体的动作、对话和环境细节，让这一场至少有实质内容。";
    }
  }
  const openingIssue = typeof openingGenreIssue==="function" ? openingGenreIssue(scene,state) : "";
  if(openingIssue) return openingIssue;
  return validateSceneConsistency(scene,state);
}

function validateSceneConsistency(scene,state){
  if(!scene || scene.prose || !state) return null;
  const dead = deadCharacterNames(state);
  const deadLine = (scene.lines||[]).find(l=>l && l.who && dead.has(l.who));
  if(deadLine) return "「"+deadLine.who+"」已经死亡，不能在本幕说话或行动；请改用在世人物、旁白或明确的回忆。";
  const deadChar = (scene.characters||[]).find(ch=>ch && ch.name && dead.has(ch.name));
  if(deadChar) return "「"+deadChar.name+"」已经死亡，不能再更新其档案或让其出场。";
  const present = new Set([...(state.present||[]),...(scene.entered||[])]);
  const known = new Set((state.cast||[]).map(c=>c && c.name).filter(Boolean));
  if(present.size){
    const absentSay = (scene.lines||[]).find(l=>l && l.t==="say" && l.who && known.has(l.who)
      && !present.has(l.who) && !(scene.left||[]).includes(l.who));
    if(absentSay) return "「"+absentSay.who+"」本幕不在场，却直接说话了。若要让 TA 发言，先用 entered 让其进场，或改成旁白/传话。";
  }
  if(!scene.environment?.longSkip){
    for(const ch of (scene.characters||[])){
      if(!ch || !ch.name || !Number.isFinite(Number(ch.age))) continue;
      const c = (state.cast||[]).find(x=>x && x.name && (x.name===ch.name || sameNpcName(x.name,ch.name)));
      if(!c || c.ageInferred || !Number.isFinite(Number(c.age))) continue;
      if(Math.abs(Number(c.age)-Number(ch.age))>2){
        return "「"+ch.name+"」的年龄（"+ch.age+"）与已有档案（"+c.age+"）冲突。除非发生时间跳跃，否则请沿用原年龄。";
      }
    }
  }
  return null;
}

function recentStoryMessages(history){
  const recent = history.slice(-8);
  const latestScene = recent.findLastIndex(message=>message.role==="assistant");
  return recent.map((message,index)=>{
    if(message.role!=="assistant") return message;
    try{
      const scene = readScene(message.content);
      const latest = index===latestScene;
      const narration = scene.lines.filter(line=>line.t==="narr").map(line=>line.text).join("\n").slice(0,latest ? 560 : 220);
      const beats = scene.lines.filter(line=>line.who).slice(0,latest ? 6 : 4).map(line=>({
        kind:line.t==="npc-action" ? "action" : "say",
        who:line.who,text:line.text.slice(0,latest ? 260 : 160),...(line.to ? {to:line.to} : {})
      }));
      const choices = latest ? scene.choices.map(({text,tradeoff})=>({text,tradeoff})) : undefined;
      return {role:"assistant",content:JSON.stringify({narration,beats,scene:scene.scene,advance:scene.advance,choices})};
    }catch{
      return {role:"assistant",content:JSON.stringify({narration:message.content.slice(0,400)})};
    }
  });
}

function fullContextMessages(history){
  const tail = history.slice(-8);
  const older = history.slice(0,-8);
  return [...recentStoryMessages(older), ...tail];
}

function attrValueOf(state, check){
  if(!check) return null;
  if(check.kind==="skill") return Number.isFinite(state.skills?.[check.name]) ? state.skills[check.name] : null;
  if(check.name==="武力") return Number.isFinite(state.combat?.power) ? state.combat.power : null;
  if(check.name==="内力") return Number.isFinite(state.combat?.energy) ? state.combat.energy : null;
  const map = {智商:"iq",体质:"physique",魅力:"charm",意志:"willpower",敏捷:"agility"};
  const key = map[check.name] || check.name;
  return Number.isFinite(state[key]) ? state[key] : null;
}
