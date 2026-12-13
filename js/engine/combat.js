"use strict";
/* ==================== 引擎 · 战斗与体力 ==================== */
/* 武学、战斗判定、体力与声望。 */

const COMBAT_PROFILES = {
  "武侠": {id:"wuxia", power:"武力", energy:"内力", technique:"绝技"},
  "奇幻": {id:"fantasy", power:"法力", energy:"灵力", technique:"法术"},
  "科幻": {id:"scifi", power:"战力", energy:"能量", technique:"战术模块"},
  "末日": {id:"wasteland", power:"战力", energy:"行动力", technique:"生存技"}
};

const MARTIAL_PATHS = {forms:"招式",inner:"内功",movement:"身法"};

/* 各职业的被动：结算时读 CAREERS[state.career].passive，让开局选择一直有分量 */
const CAREER_PASSIVES = {
  mercenary:{label:"刀口讨生活", combatPower:5, staminaCost:0.9},
  scholar:{label:"博览群书", trainBonus:1, skillGain:1},
  rogue:{label:"手脚利落", staminaCost:0.85, escape:8},
  merchant:{label:"会算账", incomeBonus:0.1, tradeDiscount:0.95},
  cleric:{label:"安抚人心", affBonus:0.2, staminaCost:0.95},
  commoner:{label:"吃得苦", staminaRecover:0.15}
};

function careerPassive(state){
  const id = state?.career;
  return (id && CAREER_PASSIVES[id]) ? {id,...CAREER_PASSIVES[id]} : null;
}

const MARTIAL_CAPS = [40,70,100];
/* 练到瓶颈后一直没有机缘时，每隔这么多幕自动悟到一次 */
const MARTIAL_INSIGHT_INTERVAL = 6;

function martialRecord(state,path){
  const saved = state.martialTraining?.[path];
  const tier = Number.isInteger(saved?.tier) ? clamp(saved.tier,0,2) : 0;
  return {tier,points:clamp(saved?.points||0,0,MARTIAL_CAPS[tier]),minutes:saved?.minutes||0,
    opportunity:saved?.opportunity||null,used:saved?.used||[],readyTurns:saved?.readyTurns||0};
}

function martialTrainingText(state){
  return Object.entries(MARTIAL_PATHS).map(([path,label])=>{
    const record = martialRecord(state,path);
    const cap = MARTIAL_CAPS[record.tier];
    const status = record.points<cap ? "" : record.tier===2 ? "（此阶段已练至圆满）" : "（瓶颈）";
    return label+" "+record.points+"/"+cap+status+(record.opportunity ? " · 已有机缘："+record.opportunity.detail : "");
  }).join("；");
}

function martialActionPath(text){
  if(/身法|轻功|步法/.test(text)) return "movement";
  if(/内功|内力|心法|运功|调息/.test(text)) return "inner";
  if(/招式|剑法|刀法|拳法|掌法/.test(text)) return "forms";
  return "";
}

function settleMartialTraining(state,scene,choice,elapsed,hpBefore){
  if(combatProfileFor(state)?.id!=="wuxia") return [];
  const readyBefore = readyMartialPaths(state);
  const records = {...state.martialTraining};
  const log = [];
  const chance = scene.opportunity;
  if(chance?.detail && chance.source){
    const teacherPresent = scene.lines.some(line=>line.who===chance.source && ["say","npc-action"].includes(line.t));
    const hasManual = (state.items||[]).some(item=>item.name===chance.source)
      && [scene.advance,...scene.lines.map(line=>line.text)].some(text=>text?.includes(chance.source));
    const hasInsight = scene.advance?.includes(chance.source);
    const grounded = chance.kind==="teacher" ? teacherPresent : chance.kind==="manual" ? hasManual : hasInsight;
    const record = martialRecord(state,chance.path);
    const key = JSON.stringify([chance.kind,chance.source.replace(/[\s\p{P}]/gu,"")]);
    if(grounded && record.tier<2 && !record.used.includes(key) && !record.opportunity){
      records[chance.path] = {...record,opportunity:{key,detail:chance.detail}};
      log.push(MARTIAL_PATHS[chance.path]+"机缘 · "+chance.detail);
    }
  }
  state.martialTraining = records;
  const action = choice && !choice.idle ? choice.text||"" : "";
  if(!action || /[？?]|怎么样|能否|可以吗|能不能|我想问|假如|如果|不练|放弃/.test(action)) return log;
  // 保底机缘：练到当前上限却一直等不到 AI 给的机缘，每 6 幕会自己遇上一次，避免卡死在瓶颈
  // 只给这一幕真正在练的那一门（练功、切磋或场景指定的修习），不替玩家选方向
  const explicit = martialActionPath(action);
  const practicing = explicit || (/[练修运]|打坐|闭关|试招|切磋|巩固|精进/.test(action) ? scene.training?.path||"" : "");
  if(!practicing) return log;
  for(const path of [practicing]){
    const record = martialRecord(state,path);
    const cap = MARTIAL_CAPS[record.tier];
    if(record.tier>=2 || record.opportunity) continue;
    const waited = record.points<cap ? 0 : (record.readyTurns||0)+1;
    if(waited<MARTIAL_INSIGHT_INTERVAL){ records[path] = {...record,readyTurns:waited}; continue; }
    const key = "insight:auto:"+path+":"+record.tier;
    records[path] = {...record,readyTurns:0,opportunity:{key,
      detail:"你在日常里偶然有所触动，自行悟到突破的门径（"+(record.tier+1)+" 阶段）"}};
    log.push(MARTIAL_PATHS[path]+"机缘 · 自行领悟（练满后等待 "+MARTIAL_INSIGHT_INTERVAL+" 幕的保底机缘）");
  }
  const path = martialActionPath(action);
  if(/(?:尝试|准备|我要|开始|^|借机)突破|冲破瓶颈/.test(action)){
    const chosen = path || (readyBefore.length===1 ? readyBefore[0] : "");
    if(!chosen || !readyBefore.includes(chosen)){
      log.push("突破条件未齐 · 需要练至当前上限，并获得对应机缘。");
      return log;
    }
    if(hpBefore<=0){ log.push("体力耗尽，暂时无法尝试突破。"); return log; }
    const record = martialRecord(state,chosen);
    records[chosen] = {...record,tier:record.tier+1,opportunity:null,used:[...record.used,record.opportunity.key]};
    log.push(MARTIAL_PATHS[chosen]+"突破 · "+record.opportunity.detail+" · 上限提升至 "+MARTIAL_CAPS[record.tier+1]);
    return log;
  }
  const practice = scene.training;
  if(!practice || hpBefore<=0 || !/(练|切磋|修习|修炼|打坐|运功|试招|闭关)/.test(action)
    || (path && path!==practice.path)) return log;
  const record = martialRecord(state,practice.path);
  const cap = MARTIAL_CAPS[record.tier];
  const label = MARTIAL_PATHS[practice.path];
  if(record.points===cap){
    log.push(label+(record.tier===2 ? "已经练至圆满。" : "已到瓶颈，继续练习只能巩固。"));
    return log;
  }
  const minutes = record.minutes+Math.min(elapsed,practice.minutes);
  const points = Math.min(cap,record.points+Math.floor(minutes/10));
  records[practice.path] = {...record,points,minutes:points===cap ? 0 : minutes%10};
  if(points===record.points) return log;
  // 学者等职业练得更快：修习收益按被动加成
  const passive = careerPassive(state);
  const gained = (points-record.points)*(passive?.trainBonus||1);
  state.skills = {...state.skills,[label]:clamp((state.skills?.[label]||0)+gained,0,100)};
  if(practice.path==="movement"){
    state.agility = clamp((state.agility??50)+Math.floor(points/10)-Math.floor(record.points/10),0,100);
  }else{
    ensureCombat(state);
    const gain = (Math.floor(points/5)-Math.floor(record.points/5))*(passive?.trainBonus||1);
    const key = practice.path==="inner" ? "energyMax" : "power";
    state.combat = {...state.combat,[key]:clamp(state.combat[key]+gain,0,200)};
  }
  log.push(label+"修习 "+points+"/"+cap+(points===cap && record.tier<2 ? " · 已达瓶颈" : "")+(passive?.trainBonus ? " · "+passive.label+"加成" : ""));
  return log;
}

function readyMartialPaths(state){
  return Object.keys(MARTIAL_PATHS).filter(path=>{
    const record=martialRecord(state,path);
    return record.opportunity && record.tier<2 && record.points>=MARTIAL_CAPS[record.tier];
  });
}

function combatProfileFor(state){
  if(isRomanceMode(state)) return null;
  const g = state.genre || state.worldRole?.genre || "";
  return COMBAT_PROFILES[g] || null;
}

function ensureCombat(state){
  if(!state) return;
  const profile = combatProfileFor(state);
  if(!profile){ return; }
  const physique = clamp(state.physique ?? 50,0,100);
  const agility = clamp(state.agility ?? 50,0,100);
  const basePower = clamp(Math.round(physique*0.65 + agility*0.35),10,140);
  const baseEnergy = clamp(Math.round(24 + physique*0.55),20,160);
  const current = state.combat && typeof state.combat==="object" ? state.combat : null;
  if(!current || current.mode !== profile.id){
    state.combat = {
      mode:profile.id, power:basePower,
      energy:baseEnergy, energyMax:baseEnergy,
      techniques:Array.isArray(current?.techniques) ? current.techniques.slice(0,8) : []
    };
  }else{
    state.combat.power = Number.isFinite(current.power) ? current.power : basePower;
    state.combat.energyMax = Number.isFinite(current.energyMax) ? current.energyMax : baseEnergy;
    state.combat.energy = Number.isFinite(current.energy) ? clamp(current.energy,0,state.combat.energyMax) : state.combat.energyMax;
    state.combat.techniques = Array.isArray(current.techniques) ? current.techniques.slice(0,8) : [];
  }
}

function localCombatResolution(state, action, turn){
  if(!state || !state.combat || !action) return null;
  if(!/(攻击|杀|砍|刺|劈|打(?!听|招|扮|量|开|算|探|电|字|扫|哈)|揍|交手|动手|出招|拔剑|拔刀|开枪|开火|偷袭|格斗|迎战|挑战|追打)/.test(action)) return null;
  const player = String(state.playerIdentity?.name || state.worldRole?.name || "").trim();
  const present = (state.present||[]).filter(n=>n && n!==player);
  let targetName = present.find(n=>action.includes(n));
  if(!targetName && present.length===1) targetName = present[0];
  if(!targetName) return null;
  const c = (state.cast||[]).find(x=>x && x.name===targetName && !x.dead);
  if(!c) return null;
  const technique = (state.combat.techniques||[]).find(t=>t.name && action.includes(t.name));
  const skillNames = Object.keys(state.skills||{}).filter(Boolean);
  const skillName = skillNames.find(name=>action.includes(name))
    || (technique?.name && action.includes(technique.name) ? technique.name : "")
    || "格斗";
  const skillValue = clamp(Number(state.skills?.[skillName])||0,0,100);
  const attrKey = /(身法|轻功|闪避|躲|避让|速度)/.test(action) ? "agility"
    : /(硬接|格挡|扛|挨打|硬拼|站稳)/.test(action) ? "physique" : "agility";
  const attrLabel = {agility:"敏捷",physique:"体质",iq:"智商",charm:"魅力",willpower:"意志"}[attrKey];
  const attrValue = clamp(state[attrKey]??50,0,100);
  const cost = Math.min(Number(technique?.cost)||0, state.combat.energy||0);
  // 行动方式加成：选对路子给小额加成，选错路子扣分，让「怎么打」有意义
  const stance = /(闪|躲|避开|游走|绕|退|拉开距离|撤|周旋)/.test(action) ? {key:"evade",power:-4,loss:-3,label:"游走闪避"}
    : /(格挡|招架|架住|挡|护|硬接|扛)/.test(action) ? {key:"guard",power:-2,loss:-5,label:"格挡招架"}
    : /(偷袭|突袭|背后|暗算|偷袭|先手)/.test(action) ? {key:"ambush",power:6,loss:0,label:"偷袭先手"}
    : /(猛攻|全力|拼命|死斗|冲上去|硬拼|硬碰)/.test(action) ? {key:"allout",power:6,loss:5,label:"全力猛攻"}
    : null;
  const hpBefore = clamp(state.hp ?? state.hpMax ?? 100, 0, state.hpMax||100);
  const lowHp = hpBefore <= (state.hpMax||100)*0.25;
  const energyMax = state.combat.energyMax||100;
  const energyNow = clamp(state.combat.energy||0,0,energyMax);
  const drained = energyNow <= energyMax*0.2;
  const passive = careerPassive(state);
  const playerPower = (Number(state.combat.power)||50)
    + (technique ? Math.round((Number(technique.power)||0)*0.35) : 0)
    + Math.round(skillValue*0.22+(attrValue-50)*0.12)
    + (stance?.power||0)
    + (passive?.combatPower||0)
    + (stance?.key==="evade" ? (passive?.escape||0) : 0);
  const opponentPower = Number.isFinite(c.combat?.power) ? c.combat.power : 50;
  // 真随机：同一句行动不再给出固定结果，避免反复重试同一句话刷结果
  const roll = Math.round((Math.random()*20-10));
  // 力竭与重伤：内力见底时出手打折，重伤时更容易被打倒
  const exhaustion = drained ? -Math.round(playerPower*0.25) : 0;
  const diff = playerPower - opponentPower + roll + exhaustion;
  const outcome = diff>=30 ? "压倒性胜利" : diff>=10 ? "胜利" : diff>=-10 ? "惨胜/僵持" : "失败";
  const energyAfter = clamp(energyNow-cost,0,energyMax);
  const baseLoss = outcome==="压倒性胜利" ? 0 : outcome==="胜利" ? 2 : outcome==="惨胜/僵持" ? 8 : 15;
  const defense = Math.round((attrValue-50)*0.12+skillValue*0.08);
  const stanceLoss = stance?.loss||0;
  const lowHpPenalty = lowHp && outcome!=="压倒性胜利" ? 4 : 0;
  // 职业被动：耐打的行当挨打少一些
  const passiveLoss = passive?.staminaCost ? Math.round((baseLoss-defense+stanceLoss+lowHpPenalty)*(1-passive.staminaCost)) : 0;
  const hpLoss = clamp(baseLoss-defense+stanceLoss+lowHpPenalty-passiveLoss,0,25);
  const notes = [stance ? "行动「"+stance.label+"」" : "", drained ? "内力将尽（武力 "+exhaustion+"）" : "", lowHp ? "重伤在身（更容易被击中）" : "",
    passive ? ("职业「"+passive.label+"」"+(passive.combatPower?(" 武力 +"+passive.combatPower):"")+(passiveLoss?(" 减伤 "+passiveLoss):"")) : ""].filter(Boolean).join("；");
  const prompt = "【本地战斗结算（必须遵守）】玩家「"+(player||"你")+"」对「"+targetName+"」出手：玩家武力 "+playerPower+"（含"+attrLabel+" "+attrValue+"、技能「"+skillName+"」"+skillValue+(stance?("、"+stance.label):"")+(passive?("、职业 "+passive.label):"")+"），对方武力 "+opponentPower+"，随机修正 "+roll+(exhaustion?("，力竭修正 "+exhaustion):"")+"，结果「"+outcome+"」，本幕玩家体力损失 "+hpLoss+" 点，消耗"+(cost?(" "+cost+" 点内力"):"少量体力")+"，剩余内力 "+energyAfter+(notes?("。注意："+notes):"")+"。本幕必须按这个结果描写，不能写成平手、反向胜负或让对方无代价获胜；低手不能靠一句气氛描写抵消武力差距，也不能无视属性与技能差异。";
  return {prompt, targetName, outcome, energyAfter, hpLoss, skillName, skillValue, attrKey, attrLabel, attrValue, stance:stance?.key||"", drained, lowHp, passive:passive?.label||""};
}

function staminaLabel(state){
  const fraction = state.hp/(state.hpMax||100);
  if(fraction<=0) return "力竭";
  if(fraction<=0.25) return "疲惫";
  if(fraction<=0.65) return "有些乏力";
  return "精力充足";
}

function nightMinutesBetween(startMinute, totalMinutes){
  const total = Math.max(0,Math.round(Number(totalMinutes)||0));
  if(!total) return 0;
  const start = Number.isFinite(startMinute) ? startMinute : 8*60;
  const end = start+total;
  let covered = 0;
  const firstDay = Math.floor(start/1440)*1440 - 1440;
  for(let day=firstDay; day<=end; day+=1440){
    const nightStart = day+22*60;
    const nightEnd = day+1440+6*60;
    covered += Math.max(0,Math.min(end,nightEnd)-Math.max(start,nightStart));
  }
  return covered;
}

function settleStamina(scene,state,minutes,choice){
  const {kind,reason,harsh} = scene.exertion || {};
  const fitness = clamp(state.physique ?? 50,0,100);
  const health = clamp(state.health ?? 100,0,100);
  const rates = {walk:0.03,work:0.07,strenuous:0.16};
  const weatherText = String(state.environment?.weather || "");
  const weatherFactor = /(雷雨|暴雨|大雪|沙尘)/.test(weatherText) ? 1.12
    : /(雨|雪|大风|寒|闷热|薄雾)/.test(weatherText) ? 1.06 : 1;
  const action = choice?.text || "";
  const mechanical = /机器人|机械(?:生命|人)|仿生人|无人机|人造智能|人工智能|^AI$/i.test(state.species||"");
  const noSleep = /(?:不|没|未)(?:有)?睡|熬夜|通宵|彻夜|连夜|守夜|值班|警戒|守灵|赶路|赶车|赶船|赶飞机|赶火车|开车/.test(action);
  const noCharge = /(?:不|没|未)(?:有)?(?:接电|充电|补能)|断开电源/.test(action);
  const restIntent = /(?:睡|休息|等到|天亮|明天|次日|第二天|过夜|歇|养伤|闭关|躺)/.test(action);
  const nightMinutes = minutes>=180 ? nightMinutesBetween(state.environment.minute,minutes) : 0;
  const overnight = !mechanical && !noSleep && !noCharge && minutes>=180 && nightMinutes>=120;
  const activeMinutes = kind ? Math.min(minutes,scene.exertion.minutes,overnight ? Math.max(0,minutes-nightMinutes) : minutes) : 0;
  const fatigue = activeMinutes && rates[kind]
    ? Math.min(45,Math.round(activeMinutes*rates[kind]*(1.15-fitness/250)*(harsh ? 1.35 : 1)*(1+(100-health)/300)*weatherFactor)) : 0;
  const implicitRest = !noSleep && !noCharge && (
    (restIntent && minutes>=180)
    || (!kind && minutes>=180)
    || (minutes>=300 && (minutes-activeMinutes)>=180)
    || overnight
  );
  const mode = scene.restMode || (mechanical && /充电|补能/.test(action) ? "charge" : minutes<60 ? "break" : "sleep");
  const canRecover = (scene.rested || implicitRest) && (mechanical ? mode==="charge" && !noCharge : mode!=="charge" && !(mode==="sleep" && noSleep));
  // 本幕体力由结算决定：明确休整（rested）时用恢复量覆盖 AI 增量；
  // 其余情况保留 AI 的体力增量（受伤/治疗），与本地疲劳/恢复叠加
  const aiHp = Number.isFinite(scene.effects?.hp) ? scene.effects.hp : 0;
  if(scene.effects && Number.isFinite(scene.effects.hp)) delete scene.effects.hp;
  if(!scene.rested && aiHp) (scene.effects ||= {}).hp = aiHp;
  const availableRest = Math.max(0,minutes-activeMinutes);
  const restMinutes = canRecover ? Math.min(overnight ? Math.max(availableRest,scene.restMinutes ?? 0) : (scene.restMinutes ?? minutes),availableRest) : 0;
  const quality = scene.restQuality==="poor" ? 0.55 : 1;
  const recoverBonus = 1 + (careerPassive(state)?.staminaRecover||0);
  const recovery = Math.round(Math.min(mode==="break" ? 20 : 70,
    restMinutes*(mode==="break" ? 0.10 : 0.145))*quality*(mechanical ? 1 : 0.75+health/400)*recoverBonus);
  const nightAwake = mechanical || minutes>1440 ? 0 : Math.max(0,
    nightMinutes-restMinutes);
  const nightFatigue = nightAwake>=120 ? Math.min(15,Math.round(nightAwake*0.035)) : 0;
  const delta = recovery-fatigue-nightFatigue+(scene.effects?.hp||0);
  // 本幕没有任何体力变化（无活动、无恢复、无 AI 增量）时不写结算结果
  if(!delta && !(scene.effects && "hp" in scene.effects)) return false;
  (scene.effects ||= {}).hp = delta;
  scene.staminaReason = [fatigue ? (reason || "活动") : "",nightFatigue ? "夜间久未休息" : "",recovery
    ? (mode==="charge" ? "充电" : scene.restQuality==="poor" ? "勉强休息" : "休整") : ""].filter(Boolean).join("、");
  return true;
}

/* 体力结算的唯一入口：AI 给出的正负体力都会先被本地的疲劳/恢复计算替换。
   否则 applyEffect 会在结算前把 AI 的体力增量直接扣上，结算时又按「体力<=0」静默丢弃，导致恢复失效。 */
function resolveTurnStamina(scene,state,minutes,choice){
  const aiHp = Number(scene?.effects?.hp);
  if(scene?.effects && Number.isFinite(aiHp)) delete scene.effects.hp;
  // 非休整幕保留 AI 的体力增量（受伤/治疗），与结算叠加；
  // 明确休整时只有 AI 的负增量（如「没睡好」）参与结算，正的净体力值由调用方直接采用
  if(Number.isFinite(aiHp) && aiHp!==0 && (!scene?.rested || aiHp<0)) (scene.effects ||= {}).hp = aiHp;
  const ok = settleStamina(scene,state,minutes,choice);
  if(!ok && Number.isFinite(aiHp) && aiHp!==0){
    (scene.effects ||= {}).hp = aiHp;
    if(!scene.staminaReason) scene.staminaReason = "本幕体力变化";
  }
  return ok;
}

function localReputation(state){
  const scope = state.reputationScope || state.environment?.place || "";
  const entry = (state.reputations||[]).find(r=>r.scope===scope);
  const score = entry?.score || 0;
  if(score>=6) return {scope,score,reason:entry.reason,label:"口碑不错",guide:"听说过你的人更愿意给消息、作保或介绍活计。"};
  if(score<=-6) return {scope,score,reason:entry.reason,label:"风评欠佳",guide:"听说过你的人可能要求押金、证人或先看看你怎么做。"};
  return {scope,score,reason:entry?.reason,label:score ? "略有耳闻" : "尚无名声",guide:"多数人会按见闻和与你的交情来判断你。"};
}

/* 口碑对买卖的实际影响：好名声能少花一点，坏名声要多付；只影响报价，不改成交后的账目 */
function reputationPriceFactor(state){
  const score = Number(localReputation(state).score) || 0;
  const careerDiscount = careerPassive(state)?.tradeDiscount || 1;
  let factor = 1;
  if(score>=15) factor = 0.9;
  else if(score>=6) factor = 0.95;
  else if(score<=-15) factor = 1.15;
  else if(score<=-6) factor = 1.08;
  // 商人的砍价本事只在别人愿意谈的时候生效，坏名声不会因此变便宜
  return factor>=1 ? factor : factor*careerDiscount;
}
function reputationAdjustedPrice(state,offer){
  const price = Number(offer?.price);
  if(!Number.isFinite(price) || price<=0) return price;
  return Math.max(1, Math.round(price*reputationPriceFactor(state)));
}
function reputationTradeNote(state){
  const score = Number(localReputation(state).score) || 0;
  const passive = careerPassive(state);
  if(score>=6) return "凭你的口碑，对方让了价。";
  if(score<=-6) return "对方听说过你的风评，报价更硬。";
  if(passive?.tradeDiscount) return "你算得清账，把价钱压了下来。";
  return "";
}
