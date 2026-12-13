"use strict";
/* ==================== 引擎 · 剧情 UI 流程 ==================== */
/* 选项列表、开场、身份卡、闲置计时等直接操作 DOM 的部分。 */

let choicesExpanded = true;

let visibleChoiceCount = 0;

function syncChoiceList(count = visibleChoiceCount){
  visibleChoiceCount = count;
  const toggle = $("btn-choices");
  const box = $("choices");
  const log = $("log");
  const atEnd = log.scrollHeight-log.scrollTop-log.clientHeight<32;
  toggle.hidden = count===0;
  toggle.textContent = "行动选项 · "+count;
  toggle.setAttribute("aria-expanded",String(choicesExpanded));
  box.hidden = count>0 && !choicesExpanded;
  if(atEnd) log.scrollTop = log.scrollHeight;
}

function aiMessage(text, buttons){
  const box = $("choices");
  syncChoiceList(0);
  box.innerHTML = '<div class="choice stream-preview" id="stream-preview" role="status"></div>';
  $("stream-preview").textContent = text;
  for(const [label, action] of buttons){
    const btn = document.createElement("button");
    btn.className = "choice";
    btn.textContent = label;
    btn.onclick = action;
    box.appendChild(btn);
  }
}

function cancelTurn(){
  if(!activeTurn || activeTurn.committing) return;
  if(activeTurn.pending && typeof clearPendingTurn==="function") clearPendingTurn(activeTurn.pending);
  const {controller} = activeTurn;
  activeTurn = null;
  controller.abort();
}

function clearIdleTimer(){
  if(idleTimer){ clearTimeout(idleTimer); idleTimer = null; }
  if(idleRaf){ cancelAnimationFrame(idleRaf); idleRaf = null; }
  const bar = $("idle-bar");
  if(bar) bar.hidden = true;
}

function stopStoryForIdle(){
  if(!S || !S.ai || S.ending || S.idlePaused || !idleAutoEnabled()) return;
  clearIdleTimer();
  S.idlePaused = true;
  const entry = {t:"sys",text:"连续两次没有回应，故事已暂停。选择或输入一句话后继续。"};
  S.log = [...(S.log||[]),entry].slice(-120);
  try{ logToDOM(entry); }catch(e){}
  try{ showCurrentScene(); }catch(e){ refreshSide(); }
  saveProgress();
}

function armIdleTimer(){
  clearIdleTimer();
  if(!S.ai || S.ending || S.idlePaused || !idleAutoEnabled()) return;
  if(hasDailyPace(S) && S.dailyDecision) return;
  if((S.idleCount||0)>=2){
    stopStoryForIdle();
    return;
  }
  const secs = S.idleTimeout || 90;
  const duration = secs*1000;
  let remaining = duration;
  let lastTick = Date.now();
  const bar = $("idle-bar");
  const input = $("action-text");
  if(bar){ bar.hidden = false; }
  const tick = ()=>{
    const now = Date.now();
    const editingProfile = (playerEditMode || npcEditName) && !$("story-side").inert;
    const composing = editingProfile || document.activeElement===input || input.value.trim()!=="";
    // 跳过页面暂停或切到后台时经过的时间。
    const elapsed = Math.max(0, now-lastTick);
    if(!document.hidden && !composing && elapsed<=1000){
      remaining = Math.max(0,remaining-elapsed);
    }
    lastTick = now;
    const fill = $("idle-fill"), label = $("idle-label");
    if(fill) fill.style.width = (remaining/duration*100) + "%";
    if(label) label.textContent = composing ? "输入时暂停倒计时"
      : Math.ceil(remaining/1000) + " 秒后，剧情将自行推进……";
    if(remaining<=0){ clearIdleTimer(); triggerIdle(); return; }
    idleRaf = requestAnimationFrame(tick);
  };
  tick();
}

function triggerIdle(){
  if(!S.ai || S.ending || S.idlePaused || activeTurn) return;
  if(hasDailyPace(S) && S.dailyDecision) return;
  if((S.idleCount||0)>=1){ stopStoryForIdle(); return; }
  const choice = { text:"（沉默）", idle:true, speech:true };
  aiTurn(choice);
}

function showCurrentScene(draft){
  refreshStats();
  refreshSide();
  syncUndoButton();
  syncStoryPace();
  if(S.ending){ clearIdleTimer(); showEndingAI(S.ending); return; }
  const scenePlace = S.environment?.place || S.scene || S.chapter?.title || "";
  showSpeechInput(draft);
  const waitForDawn = isTwoDayTrial(S) && S.environment.minute<1440
    ? [{text:"在当前地点等到次日 06:30",tradeoff:"会错过今晚剩下的机会",waitUntil:1830}] : [];
  const REST_TEXT = "先停下来休息一会儿，喝水、坐下或找地方睡一觉，恢复体力";
  const autoRest = S.hp<=25 ? {text:REST_TEXT,tradeoff:"会耽误时间，但总比硬撑好"} : null;
  S.choices = (S.choices||[]).filter(c=>c && c.text!==REST_TEXT);
  if(S.turn>0 && S.choices.filter(c=>!isGenericChoice(c.text)).length<2){
    const last = S.history?.findLast(m=>m.role==="assistant");
    let lines = [];
    try{ if(last) lines = readScene(last.content).lines; }catch{}
    S.choices = completeSceneChoices(S.choices,lines,S.present,scenePlace,S.plot);
  }
  if(autoRest) S.choices = [autoRest,...S.choices];
  const planChoices = npcPlanChoices(S);
  const choices = [
    ...planChoices,
    ...promiseChoices(S),
    ...S.choices.filter(choice=>promiseAllowsChoice(choice,S.loopHistory) && npcPlanAllowsChoice(choice,S.npcPlans)
      && !planChoices.some(option=>option.text===choice.text || textSimilarity(option.text,choice.text)>=0.85)),
    ...(combatProfileFor(S)?.id==="wuxia" ? readyMartialPaths(S).map(path=>({
      text:"借已有机缘尝试突破"+MARTIAL_PATHS[path],
      tradeoff:"消耗这次机缘，打开下一阶段的修习上限"
    })) : []),
    ...(S.offers||[]).map(o=>({text:(o.kind==="barter"?"交换":o.kind==="insurance"?"投保":o.kind==="deposit"?"办理定期":o.kind==="rent"?"签订租约":"购买")+"「"+o.item+"」",
      tradeoff:o.seller+" · "+economicQuote(S,o)+(o.reason?" · "+o.reason:""),offerId:o.id,
      offerUnavailable:!canSettleOffer(S,o),effect:{coin:-o.price}})),
    ...waitForDawn
  ];
  if(choices.length) renderAIChoices(choices);
  else aiMessage("可以直接对角色说话，也可以先生成开场。", [["生成开场",()=>aiTurn()]]);
  armIdleTimer();
}

function showSpeechInput(draft, busy = false){
  const form = $("custom-action"), input = $("action-text");
  if(draft!==undefined) input.value = draft;
  input.setCustomValidity("");
  form.querySelector("button").disabled = busy;
  form.hidden = false;
  renderTalkTarget();
}

function syncStoryPace(busy = false){
  $("story-pace").hidden = !S.ai || Boolean(S.ending);
  const pace = $("story-pace-mode");
  pace.value = dailyPaceMode(S);
  pace.disabled = busy;
}

function renderTalkTarget(){
  const box = $("talk-target");
  if(!box) return;
  if(!S.ai){ box.innerHTML = ""; box.hidden = true; return; }
  const present = (Array.isArray(S.present) ? S.present : []).filter(Boolean);
  if(present.length===0){ box.innerHTML = ""; box.hidden = true; return; }
  box.hidden = false;
  // 校正：若当前对象已不在场，清空
  if(S.talkTarget && !present.includes(S.talkTarget)) S.talkTarget = "";
  const select = document.createElement("select");
  select.id = "talk-person";
  select.setAttribute("aria-label","对谁说话");
  for(const name of ["",...present]){
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name || "不限";
    select.appendChild(option);
  }
  select.value = S.talkTarget || "";
  select.onchange = ()=>{ S.talkTarget = select.value; };
  box.replaceChildren(select);
}

function showCareerPicker(){
  const box = $("choices");
  box.innerHTML = '<div class="stream-preview">先选择你的身份。这决定了你的能力、社会处境与旁人的眼光。</div>';
  for(const c of Object.values(CAREERS)){
    const btn = document.createElement("button");
    btn.className = "choice";
    btn.innerHTML = '<b>'+c.emoji+' '+escapeHtml(c.name)+'</b>　'+escapeHtml(c.desc);
    btn.onclick = ()=>{ applyCareer(c.id); refreshStats(); refreshSide(); S.ai ? aiTurn() : goNode("start"); };
    box.appendChild(btn);
  }
}

/* 按所选剧本类型，让 AI 生成契合类型的身份卡（替代通用职业选择） */

async function showIdentityCards(genre){
  const box = $("choices");
  box.innerHTML = '<div class="stream-preview">正在为「'+escapeHtml(genre)+'」剧本准备可扮演的身份……</div>';
  const token = AUTH.token;
  const here = ()=>AUTH.token===token && S && !S.career;
  const _identCur = currencyForGenre(genre);
  const sys = `你是文字冒险游戏的身份设计助手。玩家要玩一个「${genre}」类型的故事，请为玩家设计若干契合该类型的、可扮演的身份/职业选项。请只返回 JSON，不要任何多余文字，格式：
{"identities":[{"name":"身份名称（简短，如 剑客、镖师、门派弟子、赏金猎人、学生、自由记者）","identity":"一句话说明身份与处境","desc":"一句话说明该身份的能力侧重、社会地位与可能遇到的麻烦","species":"人类/动物/外星人/妖怪/机械等（人类可省略）","bonus":{"iq":0,"physique":0,"charm":0,"willpower":0,"agility":0},"skills":{"技能名":数值},"income":每日净收入（整数）,"coin":初始资金（整数）}}]}
要求：
- 本世界货币为「${_identCur.name}」，物价参考：${_identCur.scale}income（每日净收入）与 coin（初始资金）都按这个货币给合理数值；不同身份收入差别要明显。
- 给出 4 到 6 个身份，必须高度契合「${genre}」类型的世界观与基调，而不是通用的佣兵/学者那套。
- 身份可以是人类，也可以是非人类（动物、外星人、妖怪、机械、AI、植物等），只要契合类型；非人类要写清 species、形态与交流方式。
- 每个身份的 name 要具体、有画面感，贴合该类型常见的人物身份。
- identity 与 desc 要写出该身份在这个类型世界里意味着什么、别人怎么看、会遇到什么。
- bonus 是对五项属性的加减（每项 -20~+25，总和大致平衡），skills 给出 2~4 项相关技能及熟练度（0~60）。
- 各身份之间要有差异，让玩家能体验到不同玩法。`;
  try{
    const content = await callLLM([
      { role:"system", content:sys },
      { role:"user", content:"请为「"+genre+"」剧本生成可扮演的身份。" }
    ], AbortSignal.timeout(60000));
    if(!here()) return;
    const obj = extractJSON(content);
    const list = Array.isArray(obj?.identities) ? obj.identities.filter(x=>x && x.name) : [];
    if(!list.length){ box.innerHTML = '<div class="stream-preview">身份生成失败。</div>'; return; }
    box.innerHTML = '<div class="stream-preview">选择你要扮演的身份。这决定了你的能力、社会处境与旁人的眼光。</div>';
    let chosenGender = "";
    const gwrap = document.createElement("div");
    gwrap.className = "gender-row";
    const glabel = document.createElement("span");
    glabel.textContent = "扮演性别：";
    gwrap.appendChild(glabel);
    [["","不指定"],["男","男"],["女","女"]].forEach(([val,text])=>{
      const gb = document.createElement("button");
      gb.type = "button";
      gb.className = "gender-btn" + (val==="" ? " active" : "");
      gb.textContent = text;
      gb.onclick = ()=>{
        chosenGender = val;
        gwrap.querySelectorAll(".gender-btn").forEach(x=>x.classList.remove("active"));
        gb.classList.add("active");
      };
      gwrap.appendChild(gb);
    });
    box.appendChild(gwrap);
    list.slice(0,6).forEach(it=>{
      const btn = document.createElement("button");
      btn.className = "choice";
      btn.innerHTML = '<b>'+escapeHtml(String(it.name))+'</b>　'+escapeHtml(String(it.identity||""))
        + (it.desc ? '<br><span style="color:var(--muted);font-size:12.5px">'+escapeHtml(String(it.desc))+'</span>' : "");
      btn.onclick = ()=>{
        applyCareer("commoner");
        const base = { iq:50, physique:50, charm:50, willpower:50, agility:50 };
        const bonus = it.bonus && typeof it.bonus==="object" ? it.bonus : {};
        for(const k of Object.keys(base)){
          const v = Number(bonus[k]);
          if(Number.isFinite(v)) S[k] = clamp((S[k]??base[k]) + v, 0, 100);
        }
        if(it.skills && typeof it.skills==="object"){
          const sk = {};
          for(const [k,v] of Object.entries(it.skills)){
            const n = Number(v);
            if(Number.isFinite(n)) sk[String(k)] = clamp(Math.round(n), 0, 100);
          }
          if(Object.keys(sk).length) S.skills = {...S.skills, ...sk};
        }
        S.hpMax = clamp(Math.round(80 + (S.physique||50)*0.4), 40, 140);
        S.hp = S.hpMax;
        if(chosenGender) S.gender = chosenGender;
        S.playerIdentity = { name:String(it.name), identity:String(it.identity||""), desc:String(it.desc||""), species:String(it.species||"") };
        if(it.species) S.species = String(it.species);
        if(Number.isFinite(Number(it.income))) S.incomePerDay = Math.max(0, Math.round(Number(it.income)));
        if(Number.isFinite(Number(it.coin))) S.coin = Math.max(0, Math.round(Number(it.coin)));
        refreshStats(); refreshSide();
        aiTurn();
      };
      box.appendChild(btn);
    });
  }catch(e){
    if(!here()) return;
    box.innerHTML = '<div class="stream-preview">身份生成失败：'+escapeHtml(e.message)+'</div>';
    const retry = document.createElement("button");
    retry.className = "choice";
    retry.innerHTML = '<b>重试</b>';
    retry.onclick = ()=>showIdentityCards(genre);
    box.appendChild(retry);
  }
}
