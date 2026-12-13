"use strict";
/* ==================== 引擎 · 人物与数值 ==================== */
/* NPC 资料推断、去重、头像分配、effects 结算与任务奖励。 */

function readEffects(value){
  if(!value || typeof value!=="object" || Array.isArray(value)) return null;
  const effects = {};
  for(const key of ["coin","hp","rep","morality","wanted","stealth","coverUp","health","debt","desire","qi","combatPower"]){
    const raw = value[key];
    const delta = typeof raw==="string" && /^[+-]?\d+$/.test(raw.trim()) ? Number(raw) : raw;
    if(Number.isFinite(delta)){
      const limit = key==="coin" || key==="debt" ? 100000000 : 100;
      effects[key] = clamp(Math.round(delta),-limit,limit);
    }
  }
  if(value.drives && typeof value.drives==="object" && !Array.isArray(value.drives)){
    const dr = {};
    for(const k of ["money","power","sex","people","items"]){
      const raw = value.drives[k];
      const delta = typeof raw==="string" && /^[+-]?\d+$/.test(raw.trim()) ? Number(raw) : raw;
      if(Number.isFinite(delta)) dr[k] = clamp(Math.round(delta),-100,100);
    }
    if(Object.keys(dr).length) effects.drives = dr;
  }
  // 五项属性成长/损耗：单幕最多 ±5，常规只给 ±1~2
  if(value.attrs && typeof value.attrs==="object" && !Array.isArray(value.attrs)){
    const at = {};
    for(const k of ["iq","physique","charm","willpower","agility"]){
      const raw = value.attrs[k];
      const delta = typeof raw==="string" && /^[+-]?\d+$/.test(raw.trim()) ? Number(raw) : raw;
      if(Number.isFinite(delta)) at[k] = clamp(Math.round(delta),-5,5);
    }
    if(Object.keys(at).length) effects.attrs = at;
  }
  const aff = Object.entries(value.aff||{}).filter(([name,delta])=>Number.isFinite(delta) && typeof name==="string" && name.trim());
  if(aff.length) effects.aff = Object.fromEntries(aff.map(([name,delta])=>[name.trim().slice(0,60),clamp(Math.round(delta),-100,100)]));
  if(typeof value.coverUpWho==="string" && value.coverUpWho.trim()) effects.coverUpWho = value.coverUpWho.trim().slice(0,60);
  const intim = Object.entries(value.intimacy||{}).filter(([name,delta])=>Number.isFinite(delta) && typeof name==="string" && name.trim());
  if(intim.length) effects.intimacy = Object.fromEntries(intim.map(([name,delta])=>[name.trim().slice(0,60),clamp(Math.round(delta),-100,100)]));
  // 技能成长：{技能名: 增量}
  const skills = Object.entries(value.skills||{}).filter(([name,delta])=>Number.isFinite(delta) && typeof name==="string" && name.trim());
  if(skills.length) effects.skills = Object.fromEntries(skills.map(([name,delta])=>[name.trim().slice(0,40),clamp(Math.round(delta),-100,100)]));
  // 社会关系网新增/变更：[{name,relation,power,attitude}]
  if(Array.isArray(value.social)){
    effects.social = value.social.slice(0,4).map(r=>({
      name:typeof r?.name==="string" ? r.name.trim().slice(0,60) : "",
      relation:typeof r?.relation==="string" ? r.relation.trim().slice(0,40) : "",
      power:typeof r?.power==="string" ? r.power.trim().slice(0,40) : "",
      attitude:typeof r?.attitude==="string" ? r.attitude.trim().slice(0,40) : ""
    })).filter(r=>r.name);
  }
  return effects;
}

function avatarAgeGroup(age){
  const n = Number(age);
  if(!Number.isFinite(n)) return "";
  if(n < 30) return "young";
  if(n < 40) return "adult";
  if(n < 55) return "middle";
  if(n < 65) return "older";
  return "senior";
}

function pickAvatarFor(c, used){
  if(typeof AVATAR_LIB==="undefined" || !AVATAR_LIB || !c) return "";
  const species = String(c.species||"").trim();
  const speciesText = [c.species,c.identity,c.name,c.tie].filter(Boolean).join(" ");
  const humanLike = !species || /^(人类|人|human|humanoid|亚人|半人|精灵|吸血鬼)$/i.test(species);
  const entries = Object.entries(AVATAR_LIB);
  let pool;
  if(humanLike){
    const g = String(c.gender||"");
    const gender = /女|female|woman/i.test(g) ? "female" : /男|male|man/i.test(g) ? "male" : "";
    const group = avatarAgeGroup(c.age);
    pool = entries.filter(([id,v])=> !v.kind && (!gender || v.gender===gender) && (!group || v.age===group));
    if(!pool.length) pool = entries.filter(([id,v])=> !v.kind && (!gender || v.gender===gender));
    if(!pool.length) pool = entries.filter(([id,v])=> !v.kind);
  }else{
    pool = entries.filter(([id,v])=>{
      if(!v.kind) return false;
      const tokens = [v.species, ...(Array.isArray(v.match)?v.match:[]), ...(Array.isArray(v.tags)?v.tags:[])].filter(Boolean);
      return tokens.some(t=> speciesText.includes(String(t)));
    });
    if(!pool.length){
      const cat = /狗|犬|猫|狐|狼|鸦|鸟|蛇|马|虎|兽/.test(speciesText) ? "animal"
        : /机械|机器人|机甲|android|robot|ai|赛博/i.test(speciesText) ? "robot"
        : /外星|alien/i.test(speciesText) ? "alien"
        : /灵|鬼|spirit|ghost/i.test(speciesText) ? "spirit"
        : /魔|demon|devil|龙|dragon/i.test(speciesText) ? "monster" : "";
      pool = entries.filter(([id,v])=> v.kind && (!cat || v.kind===cat));
    }
    if(!pool.length) pool = entries.filter(([id,v])=> v.kind);
  }
  if(!pool.length) pool = entries;
  const free = pool.filter(([id])=> !used || !used.has(id));
  const list = free.length ? free : pool;
  let h = 0; const name = String(c.name||"");
  for(let i=0;i<name.length;i++) h = (h*31 + name.charCodeAt(i)) | 0;
  return list[Math.abs(h) % list.length][0];
}

function ensureAvatars(state){
  if(typeof AVATAR_LIB==="undefined" || !AVATAR_LIB || !state || !Array.isArray(state.cast)) return;
  const used = new Set(state.cast.map(c=>c && c.avatar).filter(Boolean));
  for(const c of state.cast){
    if(!c || !c.name || c.avatar || c.group) continue;
    const id = pickAvatarFor(c, used);
    if(id){ c.avatar = id; used.add(id); }
  }
}

function npcTextHash(text){
  let h = 0;
  for(const ch of String(text||"")) h = (h*31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}

function inferNpcAge(c){
  const text = [c?.name,c?.identity,c?.job,c?.background,c?.personality,c?.tie].filter(Boolean).join(" ");
  const h = npcTextHash(text);
  if(/老|翁|婆|爷|奶|长老|前辈|祖|太君/.test(text)) return 55 + h%12;
  if(/少年|少女|孩童|孩子|小厮|丫头|学徒|幼|童|小娘/.test(text)) return 13 + h%6;
  if(/青年|公子|姑娘|小姐|书生|学生|新兵|初出茅庐/.test(text)) return 19 + h%8;
  if(/中年|掌柜|管事|夫人|大叔|大婶|父亲|母亲|师父|老板娘|老爷/.test(text)) return 36 + h%12;
  if(/兵|侠|商|捕|盗|医|匠|农|船|车|仆|僧|道|官|差|镖|猎|工|护卫|佣兵/.test(text)) return 27 + h%13;
  return 24 + h%18;
}

function inferNpcGender(c){
  const name = String(c?.name||"");
  if(/妻|母|婆|娘|姑|姐|妹|嫂|婶|妇|女|小姐|夫人|太太|丫头|侍女|丫鬟|太后|公主|皇后/.test(name)) return "女";
  if(/夫|父|爷|哥|弟|叔|伯|公|郎|少爷|先生|和尚|道士|小厮|伙计|小二|艄公|船夫|车夫|脚夫|樵夫|渔夫|猎户|货郎/.test(name)) return "男";
  const text = [c?.identity,c?.background,c?.personality,c?.tie,c?.appearance].filter(Boolean).join(" ");
  if(/她|姑娘|小姐|夫人|婆|母|姐|妹|女|娘|妇|婶|嫂|太后|公主|皇后|丫鬟|侍女/.test(text)) return "女";
  if(/他|先生|公子|爷|兄|弟|父|叔|男|郎|少爷|王爷|皇帝|和尚|道士/.test(text)) return "男";
  return "";
}

function isGenericNpcName(name){
  const n = String(name||"").trim();
  if(!n) return false;
  return /^(?:(?:水果|杂货|杂货铺|布庄|药铺|茶摊|茶馆|茶楼|酒楼|酒馆|客栈|粮店|肉铺|书店|当铺|铁匠铺|米铺|南货|北货|码头|渡口|街口|巷口|邻桌|柜台|门口|院里|船上)?(?:店|铺|摊)?)?(?:老板|老板娘|掌柜|伙计|小二|跑堂|摊主|小贩|店员|守卫|士兵|衙役|差役|更夫|厨子|车夫|船夫|脚夫|路人|行人|看客|客人|商贩|算命先生)$/.test(n);
}

function inferNpcJob(c){
  const name = String(c?.name||"");
  const rules = [
    [/掌柜/,"掌柜"], [/跑堂|小二/,"跑堂"], [/镖师/,"镖师"], [/艄公|船夫/,"船夫"],
    [/车夫/,"车夫"], [/脚夫/,"脚夫"], [/伙计/,"伙计"], [/管事/,"管事"],
    [/郎中|大夫/,"郎中"], [/账房/,"账房"], [/更夫/,"更夫"], [/厨/,"厨子"],
    [/丫鬟|侍女/,"侍女"], [/小厮/,"小厮"], [/师父|师傅/,"师父"], [/捕快|差役|衙役/,"差役"],
    [/兵|卒/,"兵"], [/货郎/,"货郎"], [/猎户/,"猎户"], [/渔夫/,"渔夫"]
  ];
  for(const [re,job] of rules) if(re.test(name)) return job;
  return "";
}

function isGroupName(name){
  const text = String(name||"").trim();
  if(!text) return false;
  return /^(?:两名|三人|两人|几人|数名|一群|一队|众人|人群|路人|行人)/.test(text)
    || /(?:骑队|追兵|守卫们|士兵们|衙役|差役|手下|喽啰|家丁|打手|商队|船队|车队|巡逻队|巡夜人|黑衣人|蒙面人|众人|人群|路人|行人)$/.test(text)
    || /[两三四五六七八九十\d]+(?:人|名|骑|个|位)$/.test(text)
    || /们$/.test(text);
}

function sameNpcName(a,b){
  const A = String(a||"").replace(/\s/g,"");
  const B = String(b||"").replace(/\s/g,"");
  if(!A || !B || A===B || A.length<2 || B.length<2) return false;
  const relationTail = /^(之)?(妻|夫|母|父|子|女|兄|弟|姐|妹|夫人|相公|娘子|儿子|女儿|妻子|丈夫|父亲|母亲)$/;
  if(A.includes(B)){
    const extra = A.slice(A.indexOf(B)+B.length);
    return !relationTail.test(extra);
  }
  if(B.includes(A)){
    const extra = B.slice(B.indexOf(A)+A.length);
    return !relationTail.test(extra);
  }
  const suffix = /(妻|夫|母|父|子|女|兄|弟|姐|妹|掌柜|管事|老板|先生|姑娘|小姐|大人|将军|老爷|夫人|公|婆)$/;
  const sa = A.match(suffix)?.[0], sb = B.match(suffix)?.[0];
  return !!(sa && sa===sb && A[0]===B[0] && Math.min(A.length,B.length)<=3);
}

function preferNpcName(a,b){
  if(!a) return b;
  if(!b) return a;
  if(b.length>a.length && (b.includes(a) || sameNpcName(a,b))) return b;
  return a;
}

function canonicalProfileNames(scene,state){
  const cast = state.cast||[];
  const player = state.playerIdentity?.name || state.worldRole?.name;
  const current = new Set([player,...cast.map(c=>c?.name)]);
  const aliases = new Map((state.playerProfileAliases||[]).map(name=>[name,player]));
  for(const c of cast){
    for(const alias of (c?.profileAliases||[])) aliases.set(alias,c.name);
  }
  if(!aliases.size) return scene;
  const nameOf = name=>current.has(name) ? name : aliases.get(name) || name;
  for(const key of ["present","entered","left"]){
    if(Array.isArray(scene[key])) scene[key] = [...new Set(scene[key].map(nameOf))];
  }
  for(const line of scene.lines){
    if(line.who) line.who = nameOf(line.who);
    if(line.to) line.to = nameOf(line.to);
  }
  for(const character of scene.characters){
    character.name = nameOf(character.name);
    for(const link of (character.links||[])) link.name = nameOf(link.name);
  }
  for(const relation of (scene.relations||[])) relation.name = nameOf(relation.name);
  for(const key of ["aff","intimacy"]){
    if(scene.effects?.[key]){
      scene.effects[key] = Object.fromEntries(Object.entries(scene.effects[key]).map(([name,value])=>[nameOf(name),value]));
    }
  }
  return scene;
}

function dedupeCast(cast){
  const out = [];
  for(const c of (cast||[])){
    if(!c || !c.name) continue;
    const hit = out.find(x=>!x.profileAliases?.length && !c.profileAliases?.length && sameNpcName(x.name,c.name));
    if(!hit){ out.push(c); continue; }
    const name = preferNpcName(hit.name,c.name);
    const merged = {...hit,...c,name};
    merged.changes = [...(hit.changes||[]),...(c.changes||[])].slice(-4);
    const links = new Map([...(hit.links||[]),...(c.links||[])].filter(l=>l&&l.name).map(l=>[l.name,l]));
    merged.links = [...links.values()].slice(-8);
    merged.hp = Number.isFinite(c.hp) ? c.hp : hit.hp;
    merged.desire = Number.isFinite(c.desire) ? Math.max(c.desire,hit.desire||0) : hit.desire;
    merged.intimacy = Number.isFinite(c.intimacy) ? Math.max(c.intimacy,hit.intimacy||0) : hit.intimacy;
    out[out.indexOf(hit)] = merged;
  }
  return out;
}

function ensureNpcDefaults(c, state){
  if(!c || !c.name) return c;
  c.group = c.group===true || isGroupName(c.name);
  if(c.group){
    c.adult = false;
    c.kinks = [];
    c.desire = 0;
    c.intimacy = 0;
  }
  if(c.transient===undefined){
    const bonded = !!(c.tie || (c.links&&c.links.length) || c.core || c.recurring || c.antagonist || c.nemesis
      || (state?.aff?.[c.name]||0)>=30 || (state?.intimacy?.[c.name]||0)>=15
      || (state?.anchors||[]).some(a=>String(a).includes(c.name)));
    c.transient = !bonded && isGenericNpcName(c.name);
  }
  if(c.transient && !isGenericNpcName(c.name) && !c.tie && !c.core && !c.recurring){
    // 有具体姓名、关系或长期用途的角色，不按临时路人处理
    if((state?.aff?.[c.name]||0)>=30 || (state?.aff?.[c.name]||0)<=-10 || (state?.intimacy?.[c.name]||0)>=15) c.transient = false;
  }
  if(!c.job && !c.profileEdits?.job) c.job = inferNpcJob(c) || c.identity || "";
  if(!c.identity && !c.profileEdits?.identity) c.identity = c.job;
  c.attrs = inferRoleAttrs(c);
  if(!Number.isFinite(Number(c.age)) || Number(c.age) <= 0){ c.age = inferNpcAge(c); c.ageInferred = true; }
  c.age = Math.max(1, Math.round(Number(c.age)));
  if(!c.gender){ c.gender = inferNpcGender(c); if(c.gender) c.genderInferred = true; }
  if(!c.species) c.species = "人类";
  if(c.adult===undefined) c.adult = c.age>=18;
  if(c.age<18) c.adult = false;
  if(!Number.isFinite(c.hp)) c.hp = 100;
  if(!Number.isFinite(c.coin)) c.coin = 0;
  if(!Number.isFinite(c.rep)) c.rep = 0;
  if(!Number.isFinite(c.moral)) c.moral = 0;
  if(!Number.isFinite(c.wanted)) c.wanted = 0;
  if(!Number.isFinite(c.desire)) c.desire = 0;
  if(!Number.isFinite(c.intimacy)) c.intimacy = 0;
  if(!Array.isArray(c.links)) c.links = [];
  if(!Array.isArray(c.changes)) c.changes = [];
  if(!Array.isArray(c.memories)) c.memories = [];
  if(!c.attitude) c.attitude = "态度未明";
  if(!c.agenda) c.agenda = c.goal || "";
  if(!c.wealth) c.wealth = c.job && c.job!=="身份未明" ? ("靠"+c.job+"谋生") : "未有记录";
  if(!c.combat && typeof combatProfileFor==="function"){
    const profile = combatProfileFor(state);
    if(profile){
      const power = clamp(Math.round((c.attrs.physique||50)*0.65 + (c.attrs.agility||50)*0.35),10,140);
      const energy = clamp(Math.round(24 + (c.attrs.physique||50)*0.55),20,160);
      c.combat = {mode:profile.id,power,energy,energyMax:energy,techniques:[]};
    }
  }
  return c;
}

function npcProfilePrompt(state,choice){
  const names=memoryPeople(state,choice?.text||"",choice?.target);
  const keys=["appearance","outfit","voice","routine","personality","background"];
  const profiles=(state.cast||[]).filter(c=>c?.name && names.has(c.name) && !c.dead && !c.group && !c.transient)
    .map(c=>({name:c.name,fields:keys.filter(key=>!c.profileEdits?.[key] && !String(c[key]||"").trim())}))
    .filter(c=>c.fields.length).slice(0,2);
  if(!profiles.length) return "";
  return "【本幕顺手补齐人物档案】只补本幕能观察到或有剧情依据的空白字段："+JSON.stringify(profiles)
    +"。随本幕 characters 一起填写。";
}

function updateCast(cast, updates, lines){
  const people = new Map(cast.map(c=>[c.name,c]));
  for(const {name,background,personality,conviction,dilemma,shift,hobby,voice,goal,agenda,attitude,change,knows,job,identity,routine,age,gender,species,tie,appearance,origin,outfit,height,weight,combat,attrs,hp,dead,wealth,coin,income,incomePlan,savings,assets,birth,rep,moral,wanted,adult,kinks,intimacy,desire,links,memories,group,transient} of updates){
    const alias = people.has(name) ? name : [...people.values()].find(person=>person.profileAliases?.includes(name)
      || sameNpcName(person.name,name))?.name || name;
    const person = people.get(alias) || people.get(name) || {name,background:"",goal:"",attitude:"",knows:"",changes:[]};
    const finalName = person.profileEdits?.name ? person.name : (person.profileAliases?.length ? person.name : preferNpcName(alias, name));
    const nextAge = Number.isFinite(Number(age)) && Number(age)>0 ? Math.round(Number(age)) : undefined;
    const minor = person.profileEdits?.age ? person.age<18
      : adult===false || (nextAge!==undefined && nextAge<18);
    const prevChanges = Array.isArray(person.changes) ? person.changes : [];
    const changes = change && change!==prevChanges.at(-1)
      ? [...prevChanges,change].slice(-4) : prevChanges;
    let mergedLinks = person.links;
    if(Array.isArray(links) && links.length){
      const m = new Map((person.links||[]).map(l=>[l.name,l]));
      for(const l of links){ if(!l || !l.name) continue; m.set(l.name, {...(m.get(l.name)||{}), ...l}); }
      mergedLinks = [...m.values()].slice(-8);
    }
    const mergedMemories = Array.isArray(memories)
      ? [...(person.memories||[]),...memories].filter(m=>m && (m.text||m.event)).slice(-8)
      : person.memories;
    people.delete(alias);
    people.delete(name);
    const merged = {
      ...person, name:finalName, background:background||person.background,
      goal:person.profileEdits?.goal ? person.goal : (goal||person.goal),
      agenda:person.profileEdits?.agenda ? person.agenda : (agenda||person.agenda),
      group:group===true || person.group===true || isGroupName(finalName),
      transient:transient===true ? true : (transient===false ? false : person.transient),
      personality:person.personality||personality, hobby:person.hobby||hobby, voice:person.voice||voice,
      conviction:shift ? (conviction||person.conviction) : (person.conviction||conviction),
      dilemma:dilemma ?? person.dilemma,
      turningPoints:shift && !(person.turningPoints||[]).includes(shift)
        ? [...(person.turningPoints||[]),shift].slice(-8) : person.turningPoints,
      attitude:person.profileEdits?.attitude ? person.attitude : (attitude||person.attitude),
      knows:knows||person.knows||"", changes,
      job:job||person.job, identity:identity||person.identity, routine:routine||person.routine,
      age:(Number(person.age)>0 && !person.ageInferred) ? person.age : (nextAge!==undefined ? nextAge : (Number(person.age)>0 ? person.age : undefined)),
      ageInferred:(nextAge!==undefined ? false : person.ageInferred),
      gender:gender||person.gender,
      species:species||person.species,
      tie:person.profileEdits?.tie ? person.tie : (tie||person.tie),
      appearance:appearance||person.appearance,
      origin:origin||person.origin,
      outfit:person.profileEdits?.outfit ? person.outfit : (outfit||person.outfit),
      height:height!==undefined ? height : person.height,
      weight:weight!==undefined ? weight : person.weight,
      combat:combat||person.combat,
      attrs:normalizeStartAttrs(attrs)||person.attrs,
      hp:hp!==undefined ? hp : person.hp,
      dead:dead===true ? true : person.dead,
      wealth:wealth||person.wealth,
      coin:coin!==undefined ? coin : person.coin,
      income:income!==undefined ? income : person.income,
      incomePlan:incomePlan||person.incomePlan,
      savings:savings!==undefined ? savings : person.savings,
      assets:assets||person.assets,
      birth:person.birth||birth,
      incomeClock:person.incomeClock,
      rep:rep!==undefined ? rep : person.rep,
      moral:moral!==undefined ? moral : person.moral,
      wanted:wanted!==undefined ? wanted : person.wanted,
      adult:minor ? false : (adult!==undefined ? adult : person.adult),
      kinks:minor ? [] : (kinks!==undefined ? kinks : person.kinks),
      intimacy:minor ? 0 : (intimacy!==undefined ? intimacy : person.intimacy),
      desire:minor ? 0 : (desire!==undefined ? desire : person.desire),
      links:mergedLinks,
      memories:mergedMemories
    };
    for(const field of Object.keys(person.profileEdits||{})) merged[field] = person[field];
    if(person.profileEdits?.age){
      merged.birth = person.birth;
      merged.ageInferred = false;
      merged.adult = person.adult;
    }
    people.set(finalName,merged);
  }
  for(const line of lines){
    if(!line || !line.who) continue;
    let key = line.who;
    if(!people.has(key)){
      const match = [...people.keys()].find(name=>sameNpcName(name,line.who));
      if(match) key = match;
    }
    const person = people.get(key);
    if(line.t==="npc-action" && person) people.set(key,{...person,lastAction:line.text});
  }
  return [...people.values()];
}

function applyEffect(state,e,calculatedStamina=false){
  if(!e) return [];
  // 数值护栏：限制单轮剧变，避免模型一句「大额」把平衡打崩
  e = {...e};
  const issues = [];
  if(Number.isFinite(e.hp) && !calculatedStamina && !e.staminaSettled) e.hp = clamp(e.hp, -35, 45);
  if(Number.isFinite(e.rep)) e.rep = clamp(e.rep, -25, 25);
  if(Number.isFinite(e.morality)) e.morality = clamp(e.morality, -20, 20);
  if(Number.isFinite(e.wanted)) e.wanted = clamp(e.wanted, -25, 25);
  if(Number.isFinite(e.stealth)) e.stealth = clamp(e.stealth, -25, 25);
  if(Number.isFinite(e.health)) e.health = clamp(e.health, -20, 20);
  if(Number.isFinite(e.desire)) e.desire = clamp(e.desire, -100, 100);
  if(Number.isFinite(e.coin) && e.coin && !postMoney(state,e.coin,e.coin>0 ? "剧情收入" : "剧情支出",e.payment||"本幕结算")){
    // 金币入账失败（以物易物，或余额不足以支付）：不再静默丢弃，交给调用方提示玩家
    issues.push({kind:"coin",amount:e.coin});
  }
  if(Number.isFinite(e.hp)) state.hp = clamp(state.hp + e.hp, 0, state.hpMax||100);
  if(Number.isFinite(e.rep)) state.rep += e.rep;
  if(Number.isFinite(e.morality)) state.morality = clamp((state.morality||0) + e.morality, -100, 100);
  if(Number.isFinite(e.wanted)) state.wanted = clamp((state.wanted||0) + e.wanted, 0, 100);
  if(Number.isFinite(e.stealth)) state.concealment = clamp((state.concealment||0) + e.stealth, 0, 100);
  if(Number.isFinite(e.health)) state.health = clamp((state.health??100) + e.health, 0, 100);
  if(e.attrs && typeof e.attrs==="object"){
    for(const key of ["iq","physique","charm","willpower","agility"]){
      const delta = e.attrs[key];
      if(Number.isFinite(delta) && delta) state[key] = clamp((state[key]??50) + delta, 0, 100);
    }
    if(Number.isFinite(e.attrs.physique) && e.attrs.physique){
      state.hpMax = clamp(Math.round(80 + (state.physique??50)*0.4), 40, 140);
      state.hp = clamp(state.hp??state.hpMax, 0, state.hpMax);
    }
  }
  if(state.combat){
    if(Number.isFinite(e.qi)) state.combat.energy = clamp((state.combat.energy||0) + e.qi, 0, state.combat.energyMax||100);
    if(Number.isFinite(e.combatPower)) state.combat.power = clamp((state.combat.power||0) + e.combatPower, 0, 200);
  }
  const dv = ensureDrives(state);
  if(Number.isFinite(e.desire)) dv.sex = clamp(dv.sex + e.desire, 0, 100);
  if(e.drives && typeof e.drives==="object"){
    for(const k of DRIVE_KEYS) if(Number.isFinite(e.drives[k])) dv[k] = clamp(dv[k] + clamp(e.drives[k],-100,100), 0, 100);
  }
  state.desire = dv.sex;
  if(e.skills){
    state.skills = state.skills || {};
    for(const [k,v] of Object.entries(e.skills)){
      if(Number.isFinite(v)) state.skills[k] = clamp((state.skills[k]||0) + v, 0, 100);
    }
  }
  if(e.social && e.social.length){
    state.social = state.social || [];
    for(const r of e.social){
      const idx = state.social.findIndex(s=>s.name===r.name);
      if(idx>=0) state.social[idx] = {...state.social[idx],...r};
      else state.social.push(r);
    }
    state.social = state.social.slice(-16);
  }
  if(Number.isFinite(e.coverUp) && e.coverUp>0){
    // 灭口/销毁证据/施压：按强度压下去，越强的掩盖能压下越难查的报警
    // coverUp 值 1~100 视作掩盖力度；报警的"难度"由是否已受理、延迟越短越难压
    const power = clamp(e.coverUp, 1, 100);
    const target = e.coverUpWho; // 可选：只针对某人/某条报警
    for(const r of (state.reports||[])){
      if(r.status==="closed" || r.status==="suppressed") continue;
      if(target && r.who!==target) continue;
      // 难度：已受理更难压；延迟越短越难
      const hard = (r.status==="已受理" ? 40 : 10) + (Number.isFinite(r.delayMinutes) ? Math.max(0, 30-(r.delayMinutes||0)) : 0);
      if(power >= hard){
        r.status = "suppressed";
        r.suppressedBy = power;
      }else{
        // 力度不足：报警仍在，但被拖延，due 推后
        if(Number.isFinite(r.due)) r.due += 1;
        r.status = r.status || "已受理";
        r.partialCover = true;
      }
    }
  }
  const romantic = isRomanceMode(state);
  const affCap = romantic ? 14 : 8; // 好感单幕增幅上限，避免见几面就成恋人
  // 神职等职业善于安抚人心：正向好感小幅加成
  const affBonus = 1 + (careerPassive(state)?.affBonus||0);
  for(const [k,v] of Object.entries(e.aff||{})){
    if(Number.isFinite(v)){
      const base = v > 0 ? Math.min(romantic ? Math.round(v*1.6) : v, affCap) : v;
      const add = base > 0 ? Math.round(base*affBonus) : base;
      state.aff[k] = clamp((state.aff[k]||0) + add, -100, 100);
    }
  }
  if(e.intimacy){
    state.intimacy = state.intimacy || {};
    const nonAdult = new Set((state.cast||[]).filter(c=>c && (c.adult===false || (Number.isFinite(c.age) && c.age<18))).map(c=>c.name));
    for(const [k,v] of Object.entries(e.intimacy)){
      if(!Number.isFinite(v) || nonAdult.has(k)) continue;
      // 程序侧软约束：按当前好感+亲密度对应的层级，限制单幕亲密度增幅
      const curAff = state.aff?.[k] ?? 0;
      const curIntim = state.intimacy[k] || 0;
      const tier = intimacyTier(curAff, curIntim);
      // 恋爱/日常类型允许更快升温，其余类型维持克制节奏
      const caps = romantic ? [12,18,26,34,40] : [6,10,15,20,30];
      const cap = caps[tier] || caps[0];
      const add = v>0 ? Math.min(v, cap) : v;
      state.intimacy[k] = clamp(curIntim + add, 0, 100);
    }
  }
  if(issues.length){
    state._effectIssues = [...(state._effectIssues||[]), ...issues].slice(-8);
  }
  return issues;
}

function describeStatChanges(before,after,coinName){
  return [["coin",coinName||"金币"],["rep","声望"],["hp","体力"],["morality","道德"],["wanted","通缉"]].flatMap(([key,label])=>{
    const delta = (after[key]||0)-(before[key]||0);
    return delta ? [label+" "+(delta>0 ? "+" : "")+delta] : [];
  }).join(" · ");
}

function settleQuestRewards(state,scene,rewards,hasPlayerInput){
  if(!rewards.length) return;
  const included = scene.rewardInEffects;
  const effects = hasPlayerInput ? {...scene.effects} : null;
  if(effects && scene.moneyMoves?.length){
    effects.coin = scene.moneyMoves.filter(move=>move.amount>0).reduce((sum,move)=>sum+move.amount,0);
  }
  // 兼容没声明奖励来源的回合：数额与本轮奖励总和完全相同时只入账一次。
  const alreadyPaid = new Set(["coin","rep"].filter(key=>{
    if(included) return false;
    const total = rewards.reduce((sum, {reward})=>sum+(reward[key]||0),0);
    return total>0 && effects?.[key]===total;
  }));
  for(const {id,reward} of rewards){
    const accounted = included?.includes(id);
    applyEffect(state,{
      coin:alreadyPaid.has("coin") || (accounted && Number.isFinite(effects?.coin)) ? 0 : reward.coin,
      rep:!scene.reputation || alreadyPaid.has("rep") || (accounted && Number.isFinite(effects?.rep)) ? 0 : reward.rep
    });
  }
}
