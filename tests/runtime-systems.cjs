const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

const element = {value:"", scrollTop:0, scrollHeight:0, classList:{add(){},contains(name){return name==="hidden";}}, remove(){}, focus(){}};
const storage = new Map();
const context = vm.createContext({
  assert, element, document:{getElementById:()=>element,addEventListener(){}}, window:{addEventListener(){}}, console,
  localStorage:{
    getItem:key=>storage.get(key)??null,
    setItem:(key,value)=>storage.set(key,String(value)),
    removeItem:key=>storage.delete(key)
  },
  AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, queueMicrotask,
  TextDecoder, TextEncoder, Response, ReadableStream, URL, URLSearchParams, performance,
  confirm:()=>true
});
const scripts = [...html.matchAll(/<script src="(js\/[^"]+)"\s*><\/script>/g)].map(match=>match[1]);
assert.deepEqual(scripts,["js/data.js","js/timeline.js","js/db.js","js/engine/time.js","js/engine/llm.js","js/engine/rules.js","js/engine/story.js","js/engine/combat.js","js/engine/cast.js","js/engine/economy.js","js/engine/scene.js","js/engine/prompt.js","js/engine/ui.js","js/npc-plans.js","js/genre-systems.js","js/turn.js","js/voice.js","js/qwen-workflow.js","js/game.js","js/backup.js","js/ui.js","js/boot.js"]);
for(const file of scripts){
  const script = new vm.Script(fs.readFileSync(path.join(root,file),"utf8"),{filename:file});
  if(!["js/voice.js","js/ui.js","js/boot.js"].includes(file)) script.runInContext(context);
}
context.books = process.env.TAVERN_TEST_BOOKS ? ["shuihuquan","pingfanfull","santifull","xiyouji"].map(name=>{
  const id = "novel_"+name;
  const source = path.join(process.env.TAVERN_TEST_BOOKS,id);
  const read = suffix=>JSON.parse(fs.readFileSync(source+suffix,"utf8").replace(/^\uFEFF/,""));
  return {id,book:read(".json"),bible:read(".bible.json")};
}) : [];

vm.runInContext(`
(async()=>{
  const requestModel=callLLM;
  const advanceWhenIdle=triggerIdle;
  enterStory=()=>{}; clearIdleTimer=()=>{}; armIdleTimer=()=>{}; showSpeechInput=()=>{};
  aiMessage=()=>{}; logToDOM=()=>null; limitLog=()=>{}; showCurrentScene=()=>{};
  saveProgress=()=>{}; ensureAvatars=()=>{};
  let passed=0; const failures=[];
  const check=async(label,test)=>{
    try{await test(); passed++; console.log("通过 · "+label);}
    catch(error){console.error("失败 · "+label,error.message); failures.push(label);}
  };
  const fresh=(cfg={})=>{
    const {minute=480,year=2024,month=1,day=1,place="驿站",...rest}=cfg;
    const units={ancient:"文",modern:"元",future:"信用点",barter:"物资"};
    return {...DEFAULT_STATE(),ai:true,turn:1,career:"commoner",coin:60,hp:50,
      currency:{name:units[rest.economyMode||"ancient"]},environment:{minute,place,startDate:{year,month,day}},...rest};
  };
  const scene=(extra={})=>({narration:"按照当下条件行动。",plot:{goal:"走到下一处",conflict:"还要做准备",next:"打听路线"},
    choices:[{text:"向附近的人打听消息"},{text:"整理随身物品再动身"}],...extra});
  const action=text=>({speech:true,text});
  const dailyReply=(elapsedMinutes,extra={})=>scene({
    narration:"窗外的雨细了些，楼下修车铺拉起了卷闸门。林姨提着一壶刚烧好的水过来，把电费单压在茶盘下。她看了看已经空出来的书架，把此前搁在窗台上的那盆茉莉搬到最亮的一格。街角路过的周叔听见响动，停在门口问今天能不能借空房开个短会。林姨没替你回答，只把钥匙放在桌上。",
    advance:"空房收拾出来，街坊因此有了借用的机会。",
    environment:{elapsedMinutes},
    ...extra
  });
  const move=(amount,category,detail,atMinute)=>({amount,category,detail,atMinute});
  const span=elapsedMinutes=>({environment:{elapsedMinutes}});
  const parseTimeSkip=(text,date=dateFromParts(defaultStartDate()))=>timeSkipMinutes(readTimeSkip(text),date);
  const offer=(kind,price,rest={})=>({id:kind,seller:"商人",item:"约定项目",kind,price,days:1,...rest});
  const choose=o=>({offerId:o.id,text:"按已报条件办理"});
  const run=async(state,reply,choice=action("继续处理眼前的事。"))=>{
    S=state;
    const before={minute:S.environment.minute,hp:S.hp,coin:S.coin};
    let attempts=0;
    let prompt;
    let pacePrompt;
    let allMessages;
    delete window.__lastTurnError;
    callLLM=async messages=>{
      allMessages=messages;
      prompt=messages[0].content;
      pacePrompt=messages.find(message=>/^【(?:日常|剧情节奏)/.test(message.content))?.content;
      const next=Array.isArray(reply) ? reply[Math.min(attempts,reply.length-1)] : reply;
      attempts++;
      return JSON.stringify(next);
    };
    await aiTurn(choice);
    return {minutes:S.environment.minute-before.minute,hp:S.hp-before.hp,coin:S.coin-before.coin,
      attempts,error:window.__lastTurnError?.message,prompt,pacePrompt,messages:allMessages};
  };

  await check("日常调速区分自动、细致和快进，长动作能分段写",async()=>{
    const choice=action("（收拾屋子）");
    const older=fresh({genre:"日常"});
    delete older.dailyPace;
    assert.equal(dailyPaceMode(older),"natural");
    const slow=await run(fresh({genre:"日常",dailyPace:"slow"}),[dailyReply(45),dailyReply(20)],choice);
    assert.deepEqual([slow.attempts,slow.minutes],[2,20]);
    assert.match(slow.pacePrompt,/小段/);
    const natural=await run(older,dailyReply(80),choice);
    assert.deepEqual([natural.attempts,natural.minutes],[1,80]);
    assert.match(natural.pacePrompt,/四到五轮/);
    assert.ok(natural.messages.some(m=>/【此刻时间】/.test(String(m.content||""))));
    const fast=await run(fresh({genre:"日常",dailyPace:"fast"}),dailyReply(110),choice);
    assert.deepEqual([fast.attempts,fast.minutes],[1,110]);
    assert.match(fast.pacePrompt,/重复活动或转场/);
    assert.equal(S.dailyPace,"fast");
  });
  await check("所有 AI 题材支持三档，明确跳时和关键动作仍按实际场景处理",async()=>{
    const ordinary=action("（整理随身行装）");
    for(const genre of ["悬疑","武侠","科幻","恋爱","奇幻","恐怖","末日","随机",""]){
      const start=fresh({genre});
      assert.match(genrePaceDirective(start,ordinary,false,false),/剧情节奏：自动/);
      assert.match(genrePaceDirective({...start,dailyPace:"slow"},ordinary,false,false),/剧情节奏：细致/);
      assert.match(genrePaceDirective({...start,dailyPace:"fast"},ordinary,false,false),/剧情节奏：快进/);
    }
    const book=fresh({genre:"",dailyPace:"fast",worldSource:"paste"});
    const fast=await run(book,dailyReply(45),ordinary);
    assert.equal(fast.minutes,45);
    assert.match(fast.pacePrompt,/剧情节奏：快进/);
    const clue=await run(fresh({genre:"悬疑",dailyPace:"fast"}),dailyReply(5),action("（核对新出现的关键线索）"));
    assert.match(clue.pacePrompt,/剧情节奏：细致/);
    const combat=await run(fresh({genre:"武侠",dailyPace:"fast"}),dailyReply(5),action("（准备和对方交锋）"));
    assert.match(combat.pacePrompt,/剧情节奏：细致/);
    const wait=await run({...book,dailyPace:"slow"},dailyReply(5),action("（等两小时）"));
    assert.equal(wait.minutes,120);
    assert.match(wait.pacePrompt,/指定跳时/);
  });
  await check("日常快进保留自由对话、重要决定和到期约定",async()=>{
    const fast=fresh({genre:"日常",dailyPace:"fast",present:["小林"]});
    const talk=await run(fast,[scene(span(90)),scene(span(6))],{...action("收拾好了吗？"),target:"小林"});
    assert.deepEqual([talk.attempts,talk.minutes],[2,6]);
    assert.match(talk.pacePrompt,/具体回答/);
    const important=await run(fast,[scene(span(90)),scene(span(15))],action("（收拾行李，跟小林告别）"));
    assert.deepEqual([important.attempts,important.minutes],[2,15]);
    assert.match(important.pacePrompt,/保留细致节奏/);
    assert.doesNotMatch(important.pacePrompt,/四到五轮/);
    const clue=await run(fast,[dailyReply(90),dailyReply(12)],action("（核对周叔留下的线索）"));
    assert.deepEqual([clue.attempts,clue.minutes],[2,12]);
    assert.match(clue.pacePrompt,/发现与核实/);
    const promised={...fast,openLoops:[{id:"p1",text:"按时去驿站",playerPromise:{who:"小林",action:"去驿站"},dueMinute:510}]};
    const beforeDeadline=await run(promised,[dailyReply(30),dailyReply(20)],action("（收拾屋子）"));
    assert.deepEqual([beforeDeadline.attempts,beforeDeadline.minutes],[2,20]);
    assert.match(beforeDeadline.pacePrompt,/约定将/);
    // 明显的大跳交给玩家确认，不再被日常节奏直接打回；小超时仍会重写
    const longNarr="窗外的雨声忽然密了起来，楼下的卷闸门被风撞得一响。你把桌上的东西收进箱子，抬头看一眼墙上的钟，才发现已经过了这么久。林姨在门口催了一声，说再不走就赶不上末班车了，街口的灯也一盏盏亮了起来。";
    const bigJump=await run(fast,scene({narration:longNarr,
      beats:[
        {who:"林姨",kind:"say",text:"你这一走，空房我就先给你留着。周叔那边要是问起来，我替你挡一句，别让你回来了没地方住。"},
        {who:"周叔",kind:"say",text:"车已经在巷口等着了，再晚一步就赶不上。路上别惦记这边，到了记得捎个信，也好让林姨放心。"}
      ],
      environment:{time:"20:00"}}),{...action("我想和你谈谈。"),target:"小林"});
    assert.deepEqual([bigJump.attempts,bigJump.minutes],[1,720],
      JSON.stringify((window.__turnRetryLog||[]).slice(-4)));
    const overLimit=await run(fast,[scene(span(20)),scene(span(10))],{...action("我想和你谈谈。"),target:"小林"});
    assert.deepEqual([overLimit.attempts,overLimit.minutes],[2,10]);
    assert.ok((S.turnStats||[]).at(-1)?.retryReasons?.some(r=>r.kind==="pace")
      || window.__turnRetryLog?.some(r=>r.kind==="pace"));
  });
  await check("日常选项的不同做法留下不同后果，供后续继续使用",async()=>{
    const state=fresh({genre:"日常"});
    const openDoor={text:"把空房借给周叔开会",tradeoff:"能打听街坊的安排，但暂时不能独自在家写作"};
    const keepQuiet={text:"谢绝借用空房，留下来写作",tradeoff:"保住自己的时间，周叔会另找地方"};
    const loanFact="周叔把空房当作会场，让玩家能参与街坊讨论。";
    const declineFact="周叔另找会场，玩家保留了写作时间。";
    // 漏写 consequence 时用 advance 兜底，不再为一句字段重写整幕
    const accepted=await run(state,dailyReply(25),openDoor);
    assert.equal(accepted.attempts,1);
    assert.match(accepted.pacePrompt,/不同结果/);
    assert.match(String(S.consequences.at(-1).fact),/空房收拾出来/);
    assert.match(S.log.at(-1).text,/^本轮影响 · 空房收拾出来/);
    const explicit=await run(state,dailyReply(25,{consequence:{fact:loanFact}}),openDoor);
    assert.equal(explicit.attempts,1);
    assert.equal(S.consequences.at(-1).fact,loanFact);
    const declined=await run(state,dailyReply(20,{consequence:{fact:declineFact}}),keepQuiet);
    assert.equal(declined.attempts,1);
    assert.equal(S.consequences.at(-1).fact,declineFact);
  });
  await check("日常途中发现关键线索时自动停在现场，读档后等玩家决定怎么查",async()=>{
    const choice=action("（照常看店，等林姨来换班）");
    const choices=[
      {text:"当面请林姨核对账本的这一页",tradeoff:"能马上听她解释，她也会知道你发现了缺项"},
      {text:"抄下这一页，稍后自己比对昨日底单",tradeoff:"可以暂时保密，核实需要额外时间"}
    ];
    const pointText="林姨翻开账本：你看，这一笔没有签名。";
    const atClue=dailyReply(75,{
      beats:[{kind:"say",who:"林姨",text:pointText}],decisionPoint:{kind:"clue",beat:1},choices
    });
    const overrun={...atClue,beats:[...atClue.beats,{kind:"action",who:"你",text:"当面指责林姨做假账。"}]};
    const state=fresh({genre:"日常",dailyPace:"fast",present:["林姨"],cast:[{name:"林姨"}]});
    const revision=await run(state,[overrun,atClue],choice);
    assert.deepEqual([revision.attempts,revision.minutes],[1,75],revision.error);
    assert.equal(S.dailyDecision.kind,"clue");
    assert.equal(S.dailyDecision.text,pointText);
    assert.deepEqual(S.choices.map(c=>c.text),choices.map(c=>c.text));
    assert.equal(S.log.some(line=>line.text.includes("做假账")),false);
    const reloaded={...DEFAULT_STATE(),...JSON.parse(JSON.stringify(pruneStateForSave(S)))};
    const beforeIdle=S.turn;
    const originalAiTurn=aiTurn;
    let ranIdle=false;
    aiTurn=()=>{ranIdle=true;};
    try{ advanceWhenIdle(); }finally{ aiTurn=originalAiTurn; }
    assert.equal(ranIdle,false);
    assert.equal(S.turn,beforeIdle);
    const question=await run(reloaded,dailyReply(5,{advance:"",beats:[{kind:"say",who:"林姨",text:"缺的是昨晚那一笔。"}]}),action("您刚才说的是哪一笔？"));
    assert.match(question.pacePrompt,/承接上幕留给玩家的停点/);
    assert.doesNotMatch(question.pacePrompt,/四到五轮/);
    assert.equal(S.dailyDecision.text,pointText);
    const answered=await run(S,dailyReply(8,{consequence:{fact:"玩家先把缺项抄下，林姨暂时不知道玩家打算核对底单。"}}),choices[1]);
    assert.equal(answered.minutes,8);
    assert.equal(S.dailyDecision,null);
    assert.match(S.consequences.at(-1).fact,/暂时不知道/);
  });
  await check("decisionPoint 放错位置或替玩家行动时自动截到停点，不再整幕失败",async()=>{
    const choices=[{text:"当场问林姨这一笔",tradeoff:"她会知道你发现了缺项"},
      {text:"先记下来，之后再核对",tradeoff:"需要额外时间"}];
    const reply=dailyReply(30,{beats:[
      {kind:"say",who:"林姨",text:"这一笔没有签名。"},
      {kind:"say",who:"林姨",text:"你怎么看？"},
      {kind:"action",who:"你",text:"我把账本合上了。"}
    ],decisionPoint:{kind:"clue",beat:1},choices});
    const state=fresh({genre:"日常",dailyPace:"fast",present:["林姨"],cast:[{name:"林姨"}]});
    const turn=await run(state,reply,action("（照常看店）"));
    assert.equal(turn.error,undefined);
    assert.equal(turn.attempts,1);
    assert.equal(S.dailyDecision.text,"这一笔没有签名。");
    assert.equal(S.log.some(line=>line.text.includes("你怎么看")),false);
    assert.equal(S.log.some(line=>line.text.includes("我把账本合上了")),false);
  });
  await check("快进缺少进展、转折选项缺少不同取舍时不会写入进度",async()=>{
    const state=fresh({genre:"日常",dailyPace:"fast"});
    const actionText=action("（收拾房间）");
    const noProgress=await run(state,dailyReply(30,{advance:""}),actionText);
    assert.deepEqual([noProgress.attempts,noProgress.minutes],[2,0]);
    assert.match(noProgress.error,/看得见的进展/);
    const badChoices=await run(state,dailyReply(30,{decisionPoint:{kind:"choice",beat:0},
      choices:[{text:"把钥匙留下",tradeoff:"等晚点再处理"},{text:"把钥匙带走",tradeoff:"等晚点再处理"}]}),actionText);
    assert.deepEqual([badChoices.attempts,badChoices.minutes],[2,0]);
    assert.match(badChoices.error,/行动与取舍都不同/);
    assert.equal(S.dailyDecision,null);
    const filled=await run(state,dailyReply(30),{text:"把钥匙带走",tradeoff:"今晚自己来锁门"});
    assert.deepEqual([filled.attempts,filled.minutes],[1,30]);
    assert.match(String(S.consequences.at(-1).fact),/空房收拾出来/);
    assert.match(S.log.at(-1).text,/本轮影响/);
  });
  await check("快进命中 max_tokens 时会压缩重写，而不是接受截断的半幕",async()=>{
    const state=fresh({genre:"日常",dailyPace:"fast"});
    S=state;
    const savedMetrics=window.__llmMetrics;
    window.__llmMetrics=[];
    const calls=[];
    const original=callLLM;
    try{
      callLLM=async (messages,signal,onDelta,options={})=>{
        const index=calls.length;
        calls.push({options,messages});
        if(index===0){
          window.__llmMetrics.push({turn:state.turn+1,label:"scene",hitMaxTokens:true,maxTokens:options.maxTokens,completion_tokens:options.maxTokens});
          return JSON.stringify({narration:"被截断的半幕",plot:{goal:"g",conflict:"c",next:"n"},
            choices:[{text:"a",tradeoff:"x"},{text:"b",tradeoff:"y"}]});
        }
        window.__llmMetrics.push({turn:state.turn+1,label:"retry",hitMaxTokens:false,maxTokens:options.maxTokens,completion_tokens:200});
        return JSON.stringify(dailyReply(30,{advance:"压缩后的完整一幕，已收拾出三堆杂物"}));
      };
      delete window.__lastTurnError;
      await aiTurn(action("（收拾屋子）"));
      assert.ok(calls.length>=2);
      assert.equal(calls[1].options.maxTokens,8192);
      assert.ok(calls[1].messages.some(m=>/上一段输出因达到长度上限被截断/.test(m.content||"")));
      assert.equal(window.__lastTurnError,undefined);
    }finally{
      callLLM=original;
      window.__llmMetrics=savedMetrics;
    }
  });
  await check("日常大步快进可取消，明确等候仍按原时间和规则结算",async()=>{
    const oldConfirm=confirm;
    const confirmations=[];
    confirm=message=>{ confirmations.push(message); return false; };
    try{
      const daily=fresh({genre:"日常",dailyPace:"fast",economyMode:"modern"});
      const declined=await run(daily,dailyReply(120,{effects:{coin:-10}}),action("（收拾屋子）"));
      assert.deepEqual([declined.minutes,declined.coin],[0,0]);
      assert.equal(confirmations.length,1);
      confirm=message=>{ confirmations.push(message); return true; };
      const asked=await run({...daily,dailyPace:"slow"},scene(span(5)),action("（等两小时）"));
      assert.equal(asked.minutes,120);
      assert.match(asked.pacePrompt,/玩家指定/);
      assert.equal(confirmations.length,2);
    }finally{ confirm=oldConfirm; }
  });

  await check("安卓版停止生成后立即结束等待，并忽略迟到的模型回复",async()=>{
    const originalConfig=singleLLMConfig;
    const originalCapacitor=window.Capacitor;
    let finish, requests=0, updates=0;
    singleLLMConfig=()=>({base:"https://test.invalid/v1",model:"test"});
    window.Capacitor={isNativePlatform:()=>true,Plugins:{CapacitorHttp:{request(){
      requests++;
      return new Promise(resolve=>{finish=resolve;});
    }}}};
    try{
      const controller=new AbortController();
      const pending=requestModel([],controller.signal,()=>updates++);
      controller.abort();
      const deadline=Symbol();
      const result=await Promise.race([pending.catch(e=>e.name),new Promise(resolve=>setTimeout(()=>resolve(deadline),100))]);
      assert.equal(result,"AbortError");
      finish({status:200,data:{choices:[{message:{content:"迟到的结果"}}]}});
      await Promise.resolve();
      assert.equal(updates,0);
      await assert.rejects(requestModel([],controller.signal),{name:"AbortError"});
      assert.equal(requests,1);
    }finally{
      singleLLMConfig=originalConfig;
      window.Capacitor=originalCapacitor;
    }
  });
  await check("网页流式返回可跨块拼接中文，同批数据只刷新一次预览",async()=>{
    const originalConfig=singleLLMConfig;
    const originalFetch=globalThis.fetch;
    const newline=String.fromCharCode(10);
    const makeLine=content=>"data: "+JSON.stringify({choices:[{delta:{content}}]})+newline;
    singleLLMConfig=()=>({base:"https://test.invalid/v1",model:"test"});
    try{
      const data=makeLine("暗夜")+makeLine("酒馆")+"data: [DONE]"+newline+makeLine("忽略");
      const bytes=new TextEncoder().encode(data);
      const split=bytes.findIndex(n=>n>=128)+1;
      globalThis.fetch=async()=>new Response(new ReadableStream({start(stream){
        stream.enqueue(bytes.slice(0,split)); stream.enqueue(bytes.slice(split)); stream.close();
      }}),{headers:{"content-type":"text/event-stream"}});
      const previews=[];
      assert.equal(await requestModel([],undefined,preview=>previews.push(preview)),"暗夜酒馆");
      assert.deepEqual(previews,["暗夜酒馆"]);
      globalThis.fetch=async()=>new Response(JSON.stringify({choices:[{message:{content:"  "}}]}),
        {headers:{"content-type":"application/json"}});
      await assert.rejects(requestModel([]),/AI 未返回剧情/);
    }finally{
      singleLLMConfig=originalConfig;
      globalThis.fetch=originalFetch;
    }
  });

  await check("短对话耗时五分钟，精力和现金不变",async()=>{
    const turn=await run(fresh(),scene(span(5)),action("向店家问路。"));
    assert.equal(turn.minutes,5);
    assert.equal(turn.hp,0);
    assert.equal(turn.coin,0);
  });
  await check("雨中步行耗精力，伤员搬运更吃力",async()=>{
    const walking=await run(fresh({physique:75}),scene({...span(120),exertion:{kind:"walk",minutes:120,harsh:true}}));
    const load=scene({...span(120),exertion:{kind:"work",minutes:120}});
    const injured=await run(fresh({health:40,physique:30}),load);
    const healthy=await run(fresh({physique:80}),load);
    assert.equal(walking.minutes,120);
    assert.ok(walking.hp<0 && injured.hp<healthy.hp && healthy.hp<0);
  });
  await check("钟面冲突以实际耗时为准，旧回合缺耗时可用钟面",async()=>{
    const turn=await run(fresh({minute:1200}),scene({environment:{time:"02:00",elapsedMinutes:5}}));
    assert.equal(turn.minutes,5);
    const clockOnly=await run(fresh({minute:720}),scene({environment:{time:"12:12"}}));
    assert.equal(clockOnly.minutes,12);
  });
  await check("讨论交货日期不会跳时",async()=>{
    const turn=await run(fresh(),scene(span(5)),action("我对他说：三天后交货可以吗？"));
    assert.equal(turn.minutes,5);
    assert.equal(parseTimeSkip("等三天可以吗？"),0);
    assert.equal(parseTimeSkip("我睡了三天前买来的旧床。"),0);
    assert.equal(readTimeSkip("我告诉掌柜明天还钱。",S),null);
    assert.equal(readTimeSkip("我问他下周一见。",S),null);
    assert.ok(readTimeSkip("等到明天早上。",S).minutes>0);
  });
  await check("约定、次日行动、付款、撤销和重新读档各自只结算一次",async()=>{
    const initial=fresh({economyMode:"modern",minute:720,debt:15,coin:80,cast:[{name:"掌柜"}],present:["掌柜"]});
    const plan={id:"job",text:"掌柜答应留差事",kind:"promise",dueInMinutes:600,participants:["掌柜"],
      npcAction:{who:"掌柜",text:"把明早的搬货差事留给你。"}};
    await run(initial,scene({...span(5),loopsAdd:[plan]}),action("我告诉掌柜明天还钱。"));
    assert.equal(S.environment.minute,725);
    assert.equal(S.openLoops[0].id,"job");
    await run(S,scene({...span(5),loopsDone:["job"]}),action("问一声收工时间。"));
    assert.equal(S.openLoops[0].id,"job");
    await run(S,scene(),action("等到明天早上。"));
    assert.equal(S.openLoops.length,0);
    assert.equal(S.loopHistory.find(l=>l.id==="job").outcome,"掌柜 · 把明早的搬货差事留给你。");
    const before=JSON.parse(JSON.stringify(S));
    await run(S,scene({effects:{debt:-15,coin:-15},payment:"还钱"}),action("我现在还钱。"));
    assert.equal(S.coin,65);
    assert.equal(S.debt,0);
    renderLog=()=>{};
    imageToast=()=>{};
    undoStory();
    assert.equal(S.coin,80);
    assert.equal(S.debt,15);
    assert.equal(S.environment.minute,before.environment.minute);
    assert.deepEqual(S.moneyBook,before.moneyBook);
    const oldApi=api;
    try{
      api=async route=>route.startsWith("/api/save") ? {save:JSON.parse(JSON.stringify(S))} : {world:{name:"约定",text:""}};
      await loadWorld("repay",()=>true);
      assert.equal(S.debt,15);
      assert.equal(S.loopHistory.filter(l=>l.id==="job").length,1);
    }finally{api=oldApi;}
  });
  await check("保存失败只重试写盘，待处理标记在成功提交后删除",async()=>{
    const originalSave=saveProgress, originalMessage=aiMessage, originalModel=callLLM;
    const state=fresh({worldId:"retry-fixture",timelineId:"main"});
    let requests=0, saves=0, retrySave;
    try{
      S=state;
      aiMessage=(message,actions)=>{
        if(message.includes("保存失败")) retrySave=actions[0][1];
      };
      callLLM=async()=>{
        requests++;
        return JSON.stringify(scene({environment:{elapsedMinutes:5}}));
      };
      saveProgress=async(manual,options)=>{
        saves++;
        assert.equal(S,state);
        assert.equal(options.state.turn,state.turn+1);
        assert.ok(readPendingTurn());
        if(saves===1) throw Error("模拟写入失败");
      };
      await aiTurn(action("拒绝这项请求。"));
      assert.equal(S,state);
      assert.equal(state.noNagUntil,0);
      assert.ok(readPendingTurn());
      assert.equal(readPendingTurn().retryable,false);
      const generated=requests;
      await retrySave();
      assert.equal(requests,generated);
      assert.equal(saves,2);
      assert.equal(S.turn,state.turn+1);
      assert.equal(readPendingTurn(),null);
    }finally{saveProgress=originalSave;aiMessage=originalMessage;callLLM=originalModel;clearPendingTurn();}
  });
  await check("断线后仅在原时间线续跑，失败回合不留下部分状态",async()=>{
    const originalModel=callLLM;
    const state=fresh({worldId:"offline-fixture",timelineId:"main",cast:[{name:"掌柜"}]});
    let disconnected=true, requests=0;
    try{
      S=state;
      callLLM=async()=>{
        requests++;
        if(disconnected) throw new Error("网络中断");
        return JSON.stringify(scene({environment:{elapsedMinutes:5}}));
      };
      await aiTurn(action("拒绝这项请求。"));
      const pending=readPendingTurn();
      assert.ok(pending?.retryable);
      assert.equal(S,state);
      assert.equal(state.noNagUntil,0);
      S={...state,timelineId:"fork"};
      const earlier=requests;
      await retryPendingTurn();
      assert.equal(requests,earlier);
      S=state;
      disconnected=false;
      await retryPendingTurn();
      assert.ok(requests>earlier);
      assert.equal(S.turn,state.turn+1);
      assert.equal(readPendingTurn(),null);
    }finally{callLLM=originalModel;clearPendingTurn();}
  });
  await check("拒绝委托后冷却期不再下发任务，已放弃的委托不会被重新塞回",async()=>{
    const state=fresh({cast:[{name:"掌柜"}],present:["掌柜"]});
    const quest={id:"lost-letter",title:"寻回遗失的信",desc:"替掌柜找回一封丢失的信",secret:"信在码头"};
    await run(state,scene({questAdd:[quest]}),action("打听一下最近有什么要帮忙的。"));
    assert.ok(S.quests.some(x=>x.id==="lost-letter"));
    const refusedAt=S.turn;
    await run(S,scene({questDrop:["lost-letter"]}),action("这件事我不想接。"));
    assert.ok(S.noNagUntil>=refusedAt+6);
    assert.match(S.rejectedRequest,/不想接/);
    assert.equal(S.quests.find(x=>x.id==="lost-letter").abandoned,true);
    const duringCooldown=await run(S,scene({questAdd:[{...quest,id:"lost-letter-2"}]}),action("我继续做自己的事。"));
    assert.equal(duringCooldown.error,undefined);
    assert.equal(S.quests.some(x=>x.id==="lost-letter-2"),false);
    S={...S,noNagUntil:0};
    await run(S,scene({questAdd:[{...quest,id:"lost-letter-3"}]}),action("继续处理手头的事。"));
    assert.equal(S.quests.some(x=>x.id==="lost-letter-3"),false);
  });
  await check("玩家声明某事已了结时按既成事实收回待办",async()=>{
    assert.ok(playerResolutionClaim({},action("我已经把信送到渡口了。")));
    assert.ok(playerResolutionClaim({},action("我花了两天把这件事处理完了。")));
    assert.equal(playerResolutionClaim({},action("我还没解决。")),"");
    assert.equal(playerResolutionClaim({},action("我会解决的。")),"");
    assert.equal(playerResolutionClaim({},action("如果解决了就好了。")),"");
    assert.ok(claimMatchScore("我已经把信送到渡口了","把信送到渡口")>0);
    assert.equal(parseTimeSkip("我花了两天把这件事处理完了。"),2880);
    const loopState=fresh({cast:[{name:"掌柜"},{name:"茶客"}],present:["掌柜"],
      openLoops:[{id:"letter",text:"把信送到渡口",kind:"thread",knownBy:["掌柜"]},
        {id:"promise-tea",text:"给茶客带话",playerPromise:{who:"茶客",action:"带话",kept:"茶客收到",missed:"茶客久等"},dueMinute:900}]});
    const claimed=await run(loopState,scene({environment:{elapsedMinutes:120}}),action("我已经把信送到渡口了。"));
    assert.ok(claimed.messages.some(m=>m.role==="system" && /知情范围：所有人/.test(m.content||"")));
    assert.equal(S.openLoops.some(l=>l.id==="letter"),false);
    const closed=S.loopHistory.find(l=>l.id==="letter");
    assert.match(closed.outcome,/玩家已了结/);
    assert.ok(closed.knownBy.includes("所有人"));
    const claim=S.playerClaims.at(-1);
    assert.deepEqual(claim.knownBy,["所有人"]);
    assert.ok(S.openLoops.some(l=>l.id==="promise-tea"),"承诺仍要承诺对象确认后才算完成");
    const ctx=buildMemoryContext(S,[],"");
    assert.match(ctx,/玩家已声明：我已经把信送到渡口了.*知情：所有人/);
    const questState=fresh({cast:[{name:"掌柜"}],present:["掌柜"],
      quests:[{id:"q-letter",title:"寻回遗失的信",desc:"替掌柜找回丢失的信",reward:{coin:5},done:false,abandoned:false,addedTurn:1}]});
    await run(questState,scene(),action("我已经把信找回，交还给掌柜了。"));
    assert.equal(S.quests.find(q=>q.id==="q-letter").done,true);
  });
  await check("识别跳过场景/会议，且不会把普通进入会议当成跳过",()=>{
    assert.equal(readSceneCut("直接快进到下一个会议。"),"cut");
    assert.equal(readSceneCut("跳过这个会，别再纠结了。"),"cut");
    assert.equal(readSceneCut("结束这场会议吧。"),"cut");
    assert.equal(readSceneCut("我们直接进入会议。"),"");
    assert.equal(readSceneCut("跳过这个话题吧。"),"");
  });
  await check("只有明确悬疑或已有线索时才启用证据簿",()=>{
    assert.equal(usesInvestigation(fresh({genre:"悬疑"})),true);
    assert.equal(usesInvestigation(fresh({genre:""})),false);
    assert.equal(usesInvestigation(fresh({genre:"",storyTemplate:{id:"寻物"}})),false);
    assert.equal(genreConflictProfile(fresh({genre:"",storyTemplate:{id:"寻物"}})).label,"本故事");
    assert.equal(usesInvestigation(fresh({genre:"",investigation:{clues:[{id:"c1"}],checks:[]}})),true);
  });
  await check("玩家要求快进到下一场时按跳过场景处理，而不是继续原地开会",async()=>{
    const state=fresh({genre:"日常",cast:[{name:"掌柜"}],present:["掌柜"],
      openLoops:[{id:"meeting",text:"说服掌柜签字",kind:"thread"}]});
    const result=await run(state,scene({environment:{elapsedMinutes:30},advance:"会议暂时休会，众人改到下一场再谈。"}),action("直接快进到下一个会议。"));
    assert.equal(result.error,undefined);
    assert.match(result.pacePrompt,/跳过当前场景/);
    assert.equal(S.cutScene,false);
  });
  await check("同一场景连续多幕会被判定为拖太久",()=>{
    const hist=Array.from({length:5},(_,i)=>({turn:i+1,place:"会议室",
      scene:"双方为签字僵持",advance:"对方仍拒绝签字",motifs:["deal","probe"]}));
    assert.ok(sceneOverstayTurns(fresh({sceneHistory:hist}))>=5);
    assert.equal(sceneOverstayTurns(fresh({sceneHistory:hist.slice(-2)})),0);
  });
  const eventCursor = rows=>async(db,store,mode,work)=>{
    const req={};
    let index=0;
    const next=()=>{
      req.result=index<rows.length ? {value:rows[index++],continue:()=>queueMicrotask(next)} : null;
      req.onsuccess();
    };
    const result=work({index:()=>({openCursor:()=>req})});
    queueMicrotask(next);
    return result;
  };
  await check("早期关键事件可跨越 500 幕召回，结构化档案完整保存",async()=>{
    const oldOpen=tavernDbOpen, oldStore=tavernDbStore;
    const state=fresh({turn:501,worldId:"long",present:["掌柜"]});
    const rows=Array.from({length:500},(_,i)=>({turn:i+2,knownBy:["掌柜"],summary:"例行盘点",importance:2}));
    rows.push({turn:1,knownBy:["掌柜"],summary:"旧城钥匙和药方封在屋顶",importance:4});
    try{
      tavernDbOpen=async()=>({});
      tavernDbStore=eventCursor(rows);
      const recall=await retrieveRelevantMemory(state,"找掌柜取屋顶钥匙和药方");
      assert.match(recall,/第1幕.*旧城钥匙/);
      assert.doesNotMatch(await retrieveRelevantMemory({...state,present:["旅客"]},"屋顶钥匙"),/旧城钥匙/);
      const lifeEvents=Array.from({length:100},(_,i)=>({id:"life-"+i,kind:i===0?"death":"illness"}));
      assert.equal(pruneStateForSave({...state,lifeEvents}).lifeEvents.length,100);
      assert.equal(pruneStateForSave({...state,lifeEvents}).lifeEvents[0].kind,"death");
    }finally{tavernDbOpen=oldOpen;tavernDbStore=oldStore;}
  });
  await check("同一个承诺分成守约和失约两条路线，十五幕后仍有不同机会和关系",async()=>{
    const npc="许掌柜";
    const narr="河边的湿木板开始发亮。掌柜拿出油布包着的信，对岸的渡船正在放下一块窄跳板，等最后一批客人上船。几名商客靠墙护着装账本的包袱。屋里灯芯噼啪作响，有人问今天还会再开船吗，船工摇头，把长篙靠在栏杆上。";
    const pledge={who:npc,action:"把信交到渡口",kept:"亲手把渡船担保交给玩家",missed:"改托脚夫送信并撤回担保",opportunity:"向掌柜领取渡船担保"};
    const prompt=scene({narration:narr,present:[npc],environment:{elapsedMinutes:5},beats:[{who:npc,text:"好，半小时内送到，我给你渡船担保。"}],
      loopsAdd:[{id:"ferry-letter",kind:"promise",text:"半小时内送信",dueInMinutes:30,playerPromise:pledge}]});
    const initial=fresh({present:[npc],cast:[{name:npc}],aff:{[npc]:20}});
    await run(initial,prompt,action("我答应半小时内把信交到渡口。"));
    assert.equal(S.openLoops.find(l=>l.id==="ferry-letter").playerPromise.who,npc);
    const fork=snapshotState(S);
    const choice=promiseChoices(S).find(c=>c.promiseId==="ferry-letter");
    await run(S,scene({narration:narr,present:[npc],environment:{elapsedMinutes:10},
      beats:[{who:npc,text:"信已收到，我会照约给你担保。"}],promiseDone:[{id:"ferry-letter",beat:1}]}),choice);
    const kept=snapshotState(S);
    assert.equal(kept.aff[npc],26);
    assert.equal(kept.loopHistory.find(l=>l.id==="ferry-letter").promiseStatus,"kept");
    await run(fork,scene({narration:narr,present:[npc],environment:{elapsedMinutes:35},
      loopsDone:["ferry-letter"],promiseDone:[{id:"ferry-letter",beat:1}]}),action("在驿站坐一会。"));
    const missed=snapshotState(S);
    assert.equal(missed.aff[npc],12);
    assert.match(missed.cast.find(c=>c.name===npc).lastAction,/脚夫/);
    for(const [status,initialBranch,aff] of [["kept",kept,26],["missed",missed,12]]){
      S=initialBranch;
      for(let i=0;i<15;i++){
        await run(S,scene({narration:narr,present:[npc],environment:{elapsedMinutes:5}}),action("观察渡口的动静。"));
      }
      assert.equal(S.turn,initialBranch.turn+15);
      assert.equal(S.aff[npc],aff);
      assert.equal(S.loopHistory.filter(l=>l.id==="ferry-letter").length,1);
      assert.equal(promiseChoices(S).some(c=>c.promiseOpportunityId==="ferry-letter"),status==="kept");
      assert.equal(promiseAllowsChoice({text:pledge.opportunity},S.loopHistory),status==="kept");
    }
  });
  await check("角色固定资料保留，解除锁定的态度和衣着可随剧情改变",()=>{
    const npc={name:"掌柜",origin:"江南",outfit:"蓝袍",attitude:"警惕",profileEdits:{origin:true,attitude:true,outfit:true}};
    const updates=[{name:"掌柜",origin:"草原",outfit:"灰衣",attitude:"信任"}];
    const locked=updateCast([npc],updates,[])[0];
    assert.equal(locked.attitude,"警惕");
    element.checked=false;
    const locks=editedProfileLocks("ne",npc.profileEdits,{},["attitude","outfit"]);
    const dynamic=updateCast([{...npc,profileEdits:locks}],updates,[])[0];
    assert.equal(dynamic.attitude,"信任");
    assert.equal(dynamic.outfit,"灰衣");
    assert.equal(dynamic.origin,"江南");
  });
  await check("留守与离开码头两天触发不同安排，知情者传话后才开放新路线",async()=>{
    const who="许掌柜", place="北岸码头";
    const oldChoice="去找柳船工搭早班渡船", newChoice="拿货签去西栈房找沈船工";
    const change="把本来的小船交回柳船工，改由西栈房的沈船工接送";
    const draft={id:"dock-plan",who,place,action:change,inMinutes:60,when:"away",
      opens:newChoice,closes:oldChoice};
    const state=fresh({place,cast:[{name:who,agenda:"保证药材按时登船"}, {name:"茶客"}],present:[who]});
    await run(state,scene({environment:{place,elapsedMinutes:5},present:[who],
      beats:[{who,text:"我得先顾好药材的船。"}],npcPlans:[{...draft,opens:[newChoice],closes:[oldChoice]}]}));
    assert.equal(S.npcPlans[0].status,"pending");
    const starting=snapshotState(S);
    await run(S,scene({environment:{place,elapsedMinutes:20},present:[who]}),action("我原地等两天。"));
    assert.equal(S.npcPlans[0].status,"pending");
    assert.equal(npcPlanAllowsChoice({text:oldChoice},S.npcPlans),true);
    assert.equal(npcPlanChoices(S).length,0);

    S={...starting,timelineId:"tl_away"};
    await run(S,scene({environment:{place:"内陆客栈",elapsedMinutes:5},
      beats:[{who,text:"路上小心，我留在码头。"}]}),action("我离开码头，去内陆客栈。"));
    assert.ok(!S.present.includes(who));
    assert.equal(S.cast.find(c=>c.name===who).lastSeenPlace,place);
    await run(S,scene({environment:{place:"内陆客栈",elapsedMinutes:5},present:[]}),action("我在这里等两天。"));
    const when=S.npcPlans[0].resolvedTurn;
    assert.equal(S.npcPlans[0].status,"done");
    assert.deepEqual(S.npcPlans[0].knownBy,[who]);
    assert.doesNotMatch(S.log.map(row=>row.text).join(" "),/西栈房/);
    assert.equal(npcPlanChoices(S).length,0);
    S=JSON.parse(JSON.stringify(pruneStateForSave(S)));
    await run(S,scene({environment:{place,elapsedMinutes:10},present:["茶客"],entered:["茶客"],
      beats:[{who:"茶客",to:"你",text:"我听说渡船安排变动了。"}],
      npcPlanNews:[{id:draft.id,from:"茶客",beat:1}]}),action("我回码头，向茶客打听消息。"));
    assert.deepEqual(S.npcPlans[0].knownBy,[who]);
    assert.equal(npcPlanChoices(S).length,0);
    assert.doesNotMatch(S.log.map(row=>row.text).join(" "),/我听说渡船安排变动了/);

    await run(S,scene({environment:{place,elapsedMinutes:3},present:[who],entered:[who],
      beats:[{who,to:"你",text:change+"。你拿货签去西栈房。"}],
      npcPlanNews:[{id:draft.id,from:who,beat:1}],
      choices:[{text:oldChoice},{text:"问问码头还有哪家货船"}]}),{...action("我问许掌柜渡船怎么安排。"),target:who});
    assert.equal(S.npcPlans[0].resolvedTurn,when);
    assert.equal(S.npcPlans.length,1);
    assert.ok(S.npcPlans[0].knownBy.includes("玩家"));
    assert.equal(npcPlanAllowsChoice({text:oldChoice},S.npcPlans),false);
    const option=npcPlanChoices(S)[0];
    assert.equal(option.text,newChoice);
    await run(S,scene({environment:{place:"西栈房",elapsedMinutes:3},present:["沈船工"],entered:["沈船工"],left:[who],
      beats:[{who:"沈船工",text:"货签对了，我载你过去。"}],npcPlanUsed:[draft.id]}),option);
    assert.equal(npcPlanChoices(S).length,0);
    assert.equal(S.npcPlans[0].resolvedTurn,when);
  });
  await check("NPC 计划检验承诺结果、所在地点和私下传话对象",()=>{
    const who="掌柜", plan={id:"after-breach",who,place:"码头",action:"让伙计把欠条收起来",when:"promiseMissed",
      promiseId:"letter",status:"pending",dueMinute:510,knownBy:[who]};
    const state=fresh({place:"客栈",cast:[{name:who,lastSeenPlace:"码头"},{name:"伙计"}],npcPlans:[plan]});
    const end={place:"客栈",minute:540};
    const missed={id:"letter",playerPromise:{who},promiseStatus:"missed",resolvedMinute:520};
    const unresolved=settleNpcPlans(state,{},end,state.cast,[],[],null,2);
    assert.equal(unresolved.plans[0].status,"pending");
    const kept=settleNpcPlans(state,{},end,state.cast,[],[{...missed,promiseStatus:"kept"}],null,2);
    assert.equal(kept.plans[0].status,"cancelled");
    const away=settleNpcPlans(state,{},end,state.cast,[],[missed],null,2);
    assert.equal(away.plans[0].resolvedMinute,520);
    assert.deepEqual(away.facts[0].knownBy,[who]);
    assert.equal(away.entries.length,0);
    const quiet=settleNpcPlans({...state,npcPlans:away.plans},{lines:[{t:"say",who,to:"伙计",text:"收好了。"}],
      npcPlanNews:[{id:plan.id,from:who,beat:1}]},end,state.cast,[who,"伙计"],[],null,3);
    assert.equal(quiet.entries.length,0);
    assert.deepEqual(quiet.plans[0].knownBy,[who,"伙计"]);
  });
  await check("召回过滤已撤销幕与其他分支，迟到的语义向量无法复活旧记录",async()=>{
    const oldOpen=tavernDbOpen, oldStore=tavernDbStore;
    const rows=[{turn:2,knownBy:["掌柜"],summary:"有效共同记忆"},{turn:3,knownBy:["掌柜"],summary:"撤销的还钱",timelineId:"fork"},
      {turn:2,knownBy:["掌柜"],summary:"另一个分支",timelineId:"other"}];
    const state=fresh({turn:2,worldId:"scope",present:["掌柜"],timelineId:"fork",
      timelines:[{id:"main"},{id:"fork",parentId:"main",branchTurn:2}]});
    try{
      tavernDbOpen=async()=>({}); tavernDbStore=eventCursor(rows);
      const recall=await retrieveRelevantMemory(state,"找掌柜");
      assert.match(recall,/有效共同记忆/);
      assert.doesNotMatch(recall,/撤销的还钱|另一个分支/);
      const stale={id:"id",revision:"first",createdAt:1,summary:"旧幕"};
      let current={...stale,revision:"second"},writes=0;
      tavernDbStore=async(db,store,mode,work)=>{
        const req={result:current};
        work({get:()=>req,put(value){current=value; writes++;}});
        req.onsuccess();
      };
      await attachMemoryVector(null,stale,[1]);
      assert.equal(writes,0);
      await attachMemoryVector(null,current,[2]);
      assert.equal(writes,1);
      assert.deepEqual(current.vector,[2]);
    }finally{tavernDbOpen=oldOpen;tavernDbStore=oldStore;}
  });
  await check("续写漏选项时从有依据的台词本地补齐，只请求模型一次",async()=>{
    const result=await run(fresh({cast:[{name:"许掌柜"},{name:"老船工"}],present:["许掌柜","老船工"]}),
      scene({choices:undefined,narration:"河风刮过驿站门前的灯笼，雨从檐角成串落下。许掌柜把账册挪开，在木桌上铺平一张没写字的纸。老船工脱下湿透的斗笠，朝上游指了指。天黑前，渡口只剩最后一班船，赶去桥边查看也还有些时间。",beats:[{who:"许掌柜",text:"我可以替你写一份路引。"},
        {who:"老船工",text:"上游石桥的桥板已经松了。"}]}));
    assert.equal(result.error,undefined);
    assert.equal(result.attempts,1);
    assert.equal(S.choices.length,2);
    assert.ok(S.choices.every(c=>!isGenericChoice(c.text)));
    assert.match(S.choices.map(c=>c.text).join(" "),/许掌柜.*路引.*老船工.*石桥/);
  });
  await check("四百幕前的承诺优先，私话只写给听者，旧摘要不会冒充人物记忆",async()=>{
    const cast=[{name:"许掌柜"},{name:"老船工"}];
    const beginning=fresh({cast,present:cast.map(c=>c.name)});
    await run(beginning,scene({summary:"旁白秘密是石桥下埋了药。",
      beats:[{who:"许掌柜",to:"你",text:"我答应替你写路引。"}],
      loopsAdd:[{id:"permit",kind:"promise",text:"许掌柜答应写一份路引",knownBy:["玩家","许掌柜"]}]
    }),{...action("我的暗号是青灯。"),target:"许掌柜"});
    const own=S.cast.find(c=>c.name==="许掌柜").memories.map(m=>m.text).join(" ");
    assert.match(own,/青灯/);
    assert.doesNotMatch(own,/石桥下埋了药/);
    assert.ok(!S.cast.find(c=>c.name==="老船工").memories?.some(m=>/青灯|路引/.test(m.text)));
    const oldOpen=tavernDbOpen, oldStore=tavernDbStore;
    try{
      const unrelated=Array.from({length:320},(_,i)=>({turn:i+3,knownBy:["许掌柜"],summary:"近日的例行事务".repeat(20),importance:4}));
      tavernDbOpen=async()=>({}); tavernDbStore=eventCursor([{turn:2,knownBy:["玩家","许掌柜"],summary:"玩家的暗号是青灯。"},
        {turn:2,participants:["老船工"],summary:"旧摘要把秘密乱发"},...unrelated]);
      const returning={...S,turn:405,present:["许掌柜"]};
      const remembered=await retrieveRelevantMemory(returning,"上次说能帮我过河的东西还在吗？","许掌柜");
      assert.match(remembered,/^【先找回相关旧承诺】.*路引/);
      assert.ok(remembered.length<=(memoryFirstForState(returning) ? 2200 : 1600));
      const outsider=await retrieveRelevantMemory({...returning,present:["老船工"]},"回去找老船工");
      assert.doesNotMatch(outsider,/青灯|路引|旧摘要/);
      const addressed=await retrieveRelevantMemory({...returning,present:["许掌柜","老船工"]},"询问暗号","老船工");
      assert.doesNotMatch(addressed,/青灯|路引|旧摘要/);
    }finally{tavernDbOpen=oldOpen;tavernDbStore=oldStore;}
  });
  await check("跨周期压缩只去除整段重复摘要，保留相似旧事实",async()=>{
    const state=fresh({turn:12,longTerm:"船工未到岸",summary:"到岸"});
    compactLongRunState(state);
    state.turn=24;
    compactLongRunState(state);
    assert.equal(state.longTerm,"船工未到岸\\n到岸");
    const prompt=buildMemoryContext(state);
    assert.ok(prompt.includes("【长期摘要】船工未到岸"));
    assert.ok(!prompt.includes("船工未到岸\\n到岸"));
  });
  await check("换设备后可召回私话，排除未来与异线，合并本地重复记录",async()=>{
    const state=fresh({turn:20,present:["掌柜"],cast:[{name:"掌柜"},{name:"船工"}]});
    rememberWitnessedEvents(state,3,[{text:"暗号是青灯",knownBy:["玩家","掌柜"]},{text:"旁白秘密",knownBy:[]}]);
    const saved=JSON.parse(JSON.stringify(pruneStateForSave(state)));
    assert.equal(saved.witnessedEvents.length,1);
    const fact=saved.witnessedEvents[0];
    saved.witnessedEvents.push({...fact,turn:21,summary:"未来消息"},{...fact,timelineId:"other",summary:"异线消息"});
    const oldOpen=tavernDbOpen,oldStore=tavernDbStore;
    try{
      tavernDbOpen=async()=>{throw Error("offline")};
      const memory=await retrieveRelevantMemory(saved,"暗号","掌柜");
      assert.match(memory,/青灯/);
      assert.doesNotMatch(memory,/未来消息|异线消息/);
      assert.doesNotMatch(await retrieveRelevantMemory(saved,"暗号","船工"),/青灯/);
      tavernDbOpen=async()=>({}); tavernDbStore=eventCursor([fact]);
      assert.equal((await retrieveRelevantMemory(saved,"暗号","掌柜")).split("青灯").length,2);
      for(let i=21;i<130;i++) rememberWitnessedEvents(saved,i,[{text:"消息"+i,knownBy:["掌柜"]}]);
      assert.equal(saved.witnessedEvents.length,96);
    }finally{tavernDbOpen=oldOpen;tavernDbStore=oldStore;}
  });
  await check("明确等候可跳过分钟、小时和天",async()=>{
    assert.equal(parseTimeSkip("我原地等两个小时。"),120);
    assert.equal(parseTimeSkip("原地等待二十五分钟。"),25);
    assert.equal(parseTimeSkip("我等了三天，再去银行。"),4320);
    assert.equal(parseTimeSkip("我在原地等半小时。"),30);
    const turn=await run(fresh(),scene(span(5)),action("我原地等两个小时。"));
    assert.equal(turn.minutes,120);
    assert.equal(turn.hp,0);
  });
  await check("公元 8 年跨月和闰日校验",async()=>{
    const turn=await run(fresh({year:8,month:2,day:28,minute:1435}),scene(span(10)));
    assert.equal(turn.minutes,10);
    assert.equal(formatClock(S),"8-02-29 00:05:00 周五");
    assert.equal(validDateParts({year:9,month:2,day:29}),false);
  });
  await check("通宵无恢复，明确未睡时无睡眠收益",async()=>{
    const state=()=>fresh({minute:1320,hp:35,economyMode:"modern"});
    const vigil=await run(state(),scene(span(240)),action("我通宵盯监控，四个小时不睡。"));
    const falseRest=await run(state(),scene({...span(240),rested:true,restMode:"sleep",effects:{hp:20}}),action("不睡，继续值班。"));
    assert.ok(vigil.hp<0 && falseRest.hp<0);
  });
  await check("安全睡眠、雨中露宿、睡五小时恢复量有区别",async()=>{
    const state=()=>fresh({minute:1320,hp:10});
    const bed=(minutes,restQuality)=>scene({...span(minutes),rested:true,restMode:"sleep",restQuality});
    const full=await run(state(),bed(480,"safe"));
    const partial=await run(state(),bed(300,"safe"));
    const outdoors=await run(state(),bed(480,"poor"));
    assert.ok(full.hp>partial.hp && full.hp>outdoors.hp && outdoors.hp>0);
  });
  await check("短休只算实际发生的分钟，明确净体力值只结算一次",async()=>{
    const short=await run(fresh(),scene({...span(120),rested:true,restMode:"break",restMinutes:10}));
    const treatment=await run(fresh(),scene({...span(120),rested:true,restMode:"sleep",effects:{hp:8}}));
    assert.equal(short.hp,1);
    assert.equal(treatment.hp,8);
  });
  await check("机器人接电才能恢复，无电待机不会恢复",async()=>{
    const bot=()=>fresh({minute:1320,hp:10,species:"维修机器人",economyMode:"future"});
    const noPower=await run(bot(),scene({...span(480),rested:true}),action("不接电源，在原地待机八小时。"));
    const charged=await run(bot(),scene({...span(120),rested:true,restMode:"charge"}),action("接电充电两小时。"));
    assert.equal(noPower.hp,0);
    assert.ok(charged.hp>0);
  });
  await check("力竭独处继续故事，休整后才恢复",async()=>{
    const exhausted=await run(fresh({hp:0,present:[],desires:{people:65}}),scene(span(5)));
    assert.equal(S.hp,0);
    assert.equal(S.turn,2);
    assert.equal(exhausted.error,undefined);
    const rested=await run(S,scene({...span(30),rested:true,restMode:"break"}));
    assert.ok(rested.hp>0);
  });
  await check("领当班工资再坐公交，收入和支出分开入账",async()=>{
    const turn=await run(fresh({economyMode:"modern",coin:0}),scene({...span(20),
      moneyMoves:[move(180,"pay","工资"),move(-6,"travel","公交车费")]}),action("先领工钱，再买公交票。"));
    assert.equal(turn.coin,174);
    assert.deepEqual(S.moneyTotals,{income:180,expense:6});
  });
  await check("无现金询价及余额不足的成交会退回重试",async()=>{
    const good=scene(span(5));
    const bad=scene({...span(5),moneyMoves:[move(-15,"housing","付房费")]});
    for(const text of ["只问下客房多少钱？","付房费。"]){
      const turn=await run(fresh({coin:0}),[bad,good],action(text));
      assert.equal(turn.attempts,2);
      assert.equal(turn.error,undefined);
      assert.equal(S.turn,2);
      assert.equal(S.moneyBook.length,0);
    }
  });
  await check("闰年月末工资只发一次，先到账才能在零点后付款",async()=>{
    const employee=fresh({economyMode:"modern",month:2,day:28,minute:1435,coin:0,
      incomePlan:{type:"monthly",amount:30,payday:31}});
    const purchase=await run(employee,scene({...span(15),moneyMoves:[move(-15,"travel","零点后付车费")]}));
    assert.equal(purchase.error,undefined);
    assert.deepEqual(S.moneyBook.map(e=>[e.date,e.balance]),[["2024-02-29 00:00:00",30],["2024-02-29 00:10:00",15]]);
    const again=await run(S,scene(span(5)));
    assert.equal(again.coin,0);
  });
  await check("显式交易时刻按时间排序，到款前花钱不能透支",async()=>{
    const good=scene({...span(15),moneyMoves:[move(-3,"travel","车钱",10),move(8,"pay","工钱",1)]});
    const result=await run(fresh({coin:0}),good);
    assert.equal(result.error,undefined);
    assert.deepEqual(S.moneyBook.map(e=>e.balance),[8,5]);
    const bad=scene({...span(15),moneyMoves:[move(-3,"travel","车钱",1),move(8,"pay","工钱",10)]});
    const failed=await run(fresh({coin:0}),bad);
    assert.ok(failed.error);
    assert.equal(S.moneyBook.length,0);
  });
  await check("绝对时间和秒数影响合同到期，工资先于同刻租金",async()=>{
    const due=dateFromParts({year:2024,month:1,day:2,hour:0,second:25}).getTime();
    const worker=fresh({minute:1435,coin:0,economyMode:"modern",incomePlan:{type:"daily",amount:30},
      contracts:[{...offer("rent",25),start:due-86400000,due}]});
    worker.environment.second=30;
    await run(worker,scene(span(5)));
    assert.equal(S.coin,5);
    assert.equal(S.contracts.length,1);
    assert.deepEqual(S.moneyBook.map(e=>e.date),["2024-01-02 00:00:00","2024-01-02 00:00:25"]);
  });
  await check("换物世界扣物资，NPC 不凭空收到货币工资",async()=>{
    const swap=offer("barter",0,{item:"零件",barterItem:"干粮",quantity:2});
    const turn=await run(fresh({minute:1435,coin:0,economyMode:"barter",species:"翼人",
      offers:[swap],items:[{name:"干粮",qty:3}],cast:[{name:"工匠",coin:0,incomePlan:{type:"daily",amount:5}}]}),
      scene({...span(10),purchaseId:swap.id,items:[{name:"零件",qty:1}]}),choose(swap));
    assert.equal(turn.error,undefined);
    assert.equal(S.coin,0);
    assert.equal(S.cast[0].coin,0);
    assert.deepEqual(S.items.map(i=>[i.name,i.qty]),[["干粮",1],["零件",1]]);
  });
  await check("信用点存入、到期返还本金及收益",async()=>{
    const deposit=offer("deposit",6000,{days:2});
    await run(fresh({economyMode:"future",coin:6500,minute:1380,offers:[deposit]}),
      scene({...span(15),purchaseId:deposit.id}),choose(deposit));
    assert.equal(S.coin,500);
    await run(S,scene(),action("我等了三天，再去银行。"));
    assert.equal(S.coin,6502);
    assert.deepEqual(S.moneyTotals,{income:2,expense:0});
  });
  await check("推进三个月按日历处理工资、租金、生活费和定期到期",async()=>{
    const initial=fresh({year:2024,month:1,day:31,minute:600,coin:8000,economyMode:"modern",
      incomePlan:{type:"monthly",amount:3000,payday:31},
      expensePlans:[{name:"伙食",type:"daily",amount:10,payday:1},
        {name:"水电",type:"monthly",amount:100,payday:5}]});
    const start=clockNow(initial).getTime();
    initial.contracts=[
      {...offer("rent",500,{days:30}),start,due:start+30*86400000},
      {...offer("deposit",6000,{days:60}),start,due:start+60*86400000,yield:60}
    ];
    const turn=await run(initial,scene(),action("推进时间三个月。"));
    assert.equal(turn.error,undefined);
    assert.equal(formatClock(S),"2024-04-30 10:00:00 周二");
    assert.equal(S.coin,20360);
    assert.deepEqual(S.moneyTotals,{income:9060,expense:2700});
    assert.equal(S.contracts.length,1);
    assert.deepEqual(S.lastTimeSettlement,{label:"3 个月",before:8000,after:20360,income:9060,expense:2700,unpaid:0,principal:6000});
    assert.ok(S.log.some(line=>line.text.includes("期间收支")));
  });
  await check("长期跳时中收入不足时跳过开销，未付笔数留在账本摘要",async()=>{
    const period=await run(fresh({economyMode:"modern",coin:12,expensePlans:[{name:"热饭",type:"daily",amount:5,payday:1}]}),
      scene(),action("把时间推进三个月。"));
    assert.equal(period.error,undefined);
    assert.equal(S.coin,2);
    assert.equal(S.lastTimeSettlement.expense,10);
    assert.equal(S.lastTimeSettlement.unpaid,89);
    assert.equal(S.debt,0);
  });
  await check("定期开销变更从幕末生效，换物世界只消耗已有口粮",async()=>{
    const plans=[{name:"伙食",type:"daily",amount:5,payday:1}];
    await run(fresh({coin:30}),scene({playerExpensePlans:plans}),action("推进三天。"));
    assert.equal(S.coin,30);
    await run(S,scene({playerExpensePlans:[]}),action("再等三天。"));
    assert.equal(S.coin,15);
    assert.equal(S.expensePlans.length,0);
    await run(fresh({economyMode:"barter",coin:3,food:5,expensePlans:plans}),scene(),action("时间推进三天。"));
    assert.equal(S.coin,3);
    assert.equal(S.food,2);
    assert.equal(S.moneyBook.length,0);
  });
  await check("在保时损失按发生时刻赔付，期满后的损失不赔",async()=>{
    const policy=offer("insurance",10,{risk:"cargo"});
    const buy=async()=>{
      await run(fresh({offers:[policy]}),scene({...span(5),purchaseId:policy.id}),choose(policy));
      assert.equal(S.coin,50);
    };
    const loss=atMinute=>({insuredEvent:{risk:"cargo",reason:"渡船进水",atMinute}});
    await buy();
    const covered=await run(S,scene(loss(1430)),action("快进两天。"));
    assert.equal(covered.coin,40);
    const repeated=await run(S,scene(loss(0)));
    assert.equal(repeated.coin,0);
    await buy();
    const expired=await run(S,scene(loss(1440)),action("快进两天。"));
    assert.equal(expired.coin,0);
  });
  await check("余额不足无法凭空还清债务",async()=>{
    const reply=scene({effects:{debt:-50}});
    const refused=await run(fresh({economyMode:"modern",coin:5,debt:50}),[reply,scene()],action("现在还债。"));
    assert.equal(refused.attempts,2);
    assert.equal(S.debt,50);
    assert.equal(S.coin,5);
    assert.equal(S.moneyBook.length,0);
  });
  await check("还款、借款、赊购和免债分别记账，重复付款不扣第二次",async()=>{
    const base=()=>fresh({economyMode:"modern",coin:80,debt:50});
    await run(base(),scene({effects:{debt:-50,coin:-50},payment:"还清店主欠款"}));
    assert.equal(S.debt,0);
    assert.equal(S.coin,30);
    assert.equal(S.moneyBook[0].category,"还债");
    assert.equal(S.moneyBook.length,1);
    await run(base(),scene({effects:{debt:-10},moneyMoves:[move(-10,"debt","部分还款")]}));
    assert.equal(S.debt,40);
    assert.equal(S.coin,70);
    await run(base(),scene({effects:{debt:20},debtAction:{kind:"loan",reason:"朋友同意借钱"}}));
    assert.equal(S.debt,70);
    assert.equal(S.coin,100);
    assert.equal(S.moneyBook[0].category,"借款");
    await run(base(),scene({effects:{debt:10},debtAction:{kind:"credit",reason:"店家同意赊账"}}));
    assert.equal(S.debt,60);
    assert.equal(S.coin,80);
    assert.equal(S.moneyBook[0].category,"赊账");
    await run(base(),scene({effects:{debt:-50},debtAction:{kind:"waiver",reason:"债主免除旧债"}}));
    assert.equal(S.debt,0);
    assert.equal(S.coin,80);
    assert.equal(S.moneyBook[0].category,"债务免除");
  });
  await check("固定剧本实际过夜时才到次日、回复体力并记录工钱",async()=>{
    S={...fresh({minute:1320,hp:30,coin:15}),ai:false};
    addLog=()=>{};
    NODES.lyra_warm.choices.find(c=>c.go==="rest_early").do();
    assert.equal(S.hp,30);
    NODES.rest_early.choices[0].do();
    assert.equal(S.environment.minute,1800);
    assert.ok(S.hp>30);
    assert.equal(S.coin,25);
    assert.equal(S.moneyBook[0].date,"2024-01-02 06:00:00");
  });
  await check("旧版固定剧本存档不会重复获得睡眠恢复",async()=>{
    const go = goNode;
    goNode=()=>{};
    try{
      startClassic({node:"rest_early",hp:50,coin:15});
      assert.equal(S.environment.minute,1320);
      NODES.rest_early.choices[0].do();
      assert.equal(S.environment.minute,1800);
      assert.equal(S.hp,50);
    }finally{
      goNode=go;
    }
  });
  await check("读入非人角色保留物种，跨秒到期时间准确",async()=>{
    assert.equal(journeyRole({name:"维修机器人",species:"机械生命"}).species,"机械生命");
    const due=dateFromParts({year:2024,month:1,day:2,second:7}).getTime();
    const state=fresh({minute:1435,coin:10,contracts:[{...offer("rent",5),start:due-86400000,due}]});
    state.environment.second=7;
    await run(state,scene(span(5)));
    assert.equal(S.coin,5);
    assert.equal(S.moneyBook[0].date,"2024-01-02 00:00:07");
  });
  await check("无限模式保留丈夫去世和双胞胎各自的父亲，跨 56 幕和读档",async()=>{
    const cast=["顾叔","陈婶","阿青","梁生","赵生"].map(name=>({name}));
    const declaration=await run(fresh({infiniteMode:true,cast,present:["顾叔"],worldId:"life-events"}),
      scene(),{...action("我老公死了。我怀孕了，是双胞胎，第一个的父亲是梁生，第二个的父亲是赵生。"),target:"顾叔"});
    assert.equal(declaration.error,undefined);
    const [death,pregnancy]=S.lifeEvents;
    assert.equal(death.subject,"玩家的丈夫");
    assert.match(pregnancy.detail,/双胞胎.*父亲不同.*梁生.*赵生/);
    assert.ok(pregnancy.knowledge["顾叔"]);
    assert.equal(pregnancy.knowledge["陈婶"],undefined);
    for(let i=0;i<56;i++){
      await run(S,scene({present:[],memoryAdd:["琐事 "+i],anchorAdd:["街头消息 "+i]}));
    }
    assert.equal(S.lifeEvents.length,2);
    assert.equal(S.cast.find(c=>c.name==="顾叔").offstage,true);
    const saved=JSON.parse(JSON.stringify(S));
    const oldApi=api;
    try{
      api=async route=>route.startsWith("/api/save") ? {save:saved} : {world:{name:"记忆测试",text:"",infiniteMode:true}};
      await loadWorld("life-events",()=>true);
    }finally{api=oldApi;}
    const prompt=buildMemoryContext(S,[],"回去找顾叔");
    assert.match(prompt,/玩家的丈夫已经去世/);
    assert.match(prompt,/两个孩子的父亲不同/);
    assert.match(prompt,/知情：玩家、顾叔/);
    await run(S,scene({present:["顾叔","陈婶","阿青"],entered:["顾叔","陈婶","阿青"],lifeNews:[
      {eventId:pregnancy.id,from:"阿青",to:"陈婶"},
      {eventId:death.id,from:"顾叔",to:"陈婶"}
    ]}),action("我去找顾叔。"));
    assert.equal(S.lifeEvents[1].knowledge["陈婶"],undefined);
    assert.equal(S.lifeEvents[0].knowledge["陈婶"].from,"顾叔");
  });
  await check("先说怀孕再私下告知双胞胎，旧听众仅知道原先消息",async()=>{
    const cast=["甲","乙"].map(name=>({name}));
    await run(fresh({infiniteMode:true,cast,present:["甲"]}),scene(),action("我怀孕了。"));
    const pregnancy=S.lifeEvents[0];
    await run({...S,present:["乙"]},scene(),action("双胞胎是两个爸爸。"));
    const updated=S.lifeEvents[0];
    assert.equal(pregnancy.id,updated.id);
    assert.deepEqual(Object.keys(updated.knowledge).sort(),["乙","玩家","甲"]);
    assert.equal(updated.updates.length,2);
    assert.ok(updated.updates.every(u=>u.knowledge["乙"] && !u.knowledge["甲"]));
    await run({...S,present:["甲","乙"]},scene({lifeNews:[{eventId:pregnancy.id,from:"乙",to:"甲"}]}));
    assert.ok(S.lifeEvents[0].updates.every(u=>u.knowledge["甲"].from==="乙"));
    await run(S,scene(),action("我生下双胞胎了。"));
    assert.equal(S.lifeEvents.at(-1).kind,"birth");
    assert.match(S.lifeEvents.at(-1).detail,/双胞胎/);
  });
  await check("重逢按知情、关系与隐私有不同动作，读档后不重复",async()=>{
    const cast=[{name:"顾叔",tie:"好友"},{name:"陈婶",attitude:"戒备"},{name:"孙掌柜",job:"掌柜"}];
    for(const [who,expected] of [["顾叔",/压低声音/],["陈婶",/继续做手头的事/]]){
      const start=fresh({cast,infiniteMode:true,present:[]});
      start.lifeEvents=recordLifeEvents(start,{lifeEvents:[{kind:"death",subject:"玩家的丈夫",related:["玩家"],
        detail:"玩家的丈夫已经去世。",condition:"",knownBy:["玩家",who]}]},formatClock(start),1);
      const result=await run(start,scene({present:[who],entered:[who]}),{...action("去找"+who),target:who});
      assert.equal(result.error,undefined);
      assert.equal(S.lifeReactions.length,1);
      assert.match(S.lifeReactions[0].text,expected);
      assert.ok(S.log.some(l=>l.t==="npc-action" && l.who===who && expected.test(l.text)));
      const restored=JSON.parse(JSON.stringify(S));
      restored.present=[];
      await run(restored,scene({present:[who],entered:[who]}),action("再次去找"+who));
      assert.equal(S.lifeReactions.length,1);
      assert.match(lifeReactionPrompt(S,action("去找"+who),false),/已发生的反应/);
    }
    const start=fresh({cast,infiniteMode:true,present:[]});
    start.lifeEvents=recordLifeEvents(start,{lifeEvents:[{kind:"pregnancy",subject:"玩家",related:[],
      detail:"玩家怀孕。两个孩子的父亲不同。",condition:"",knownBy:["玩家","顾叔"]}]},formatClock(start),1);
    await run(start,scene({present:["孙掌柜"],entered:["孙掌柜"]}),action("找孙掌柜说话。"));
    assert.equal(S.lifeReactions.length,0);
    await run(S,scene({present:["孙掌柜","顾叔"],entered:["顾叔"]}),action("去找顾叔。"));
    assert.equal(S.lifeReactions[0].who,"顾叔");
    assert.match(S.lifeReactions[0].text,/把话按下/);
    assert.doesNotMatch(S.lifeReactions[0].text,/怀孕|父亲/);
  });
  await check("模型动作写入人物反应，未知情者与伪造动作不入档",async()=>{
    const start=fresh({cast:[{name:"李医师",job:"医师"},{name:"过客"}],present:["李医师","过客"]});
    start.lifeEvents=recordLifeEvents(start,{lifeEvents:[{kind:"illness",subject:"玩家",related:[],detail:"玩家病了。",
      condition:"病情",knownBy:["玩家","李医师"]}]},formatClock(start),1);
    const eventId=start.lifeEvents[0].id;
    await run(start,scene({beats:[{who:"李医师",kind:"action",text:"把候诊处一张干净的凳子挪到你身旁。"},
      {who:"过客",kind:"action",text:"把窗户推开透气。"}],lifeReactions:[
      {eventId,who:"李医师",beat:2},{eventId,who:"过客",beat:2},{eventId,who:"李医师",beat:1}
    ]}),{...action("找李医师。"),target:"李医师"});
    assert.equal(S.lifeReactions.length,1);
    assert.equal(S.lifeReactions[0].text,"把候诊处一张干净的凳子挪到你身旁。");
  });
  await check("双胞胎分别建档，病愈保留历史，已死亡角色不能复出",async()=>{
    const cast=[{name:"周氏"},{name:"医师"}];
    const draft=(kind,subject,detail,extra={})=>({kind,subject,detail,knownBy:["玩家"],...extra});
    await run(fresh({infiniteMode:true,cast,present:["周氏","医师"]}),scene({lifeEvents:[
      draft("pregnancy","周氏","周氏怀有双胎。"),
      draft("illness","周氏","周氏确诊患伤寒。",{condition:"伤寒"})
    ]}));
    await run(S,scene({lifeEvents:[
      draft("birth","周氏","长女出生。",{related:["长女阿荷","林生"]}),
      draft("birth","周氏","次子出生。",{related:["次子阿风","苏生"]}),
      draft("recovery","周氏","伤寒已痊愈。",{condition:"伤寒"})
    ]}));
    for(const name of ["长女阿荷","次子阿风"]){
      const child=S.cast.find(c=>c.name===name);
      assert.equal(child.age,0);
      assert.equal(child.adult,false);
      assert.ok(child.birth);
    }
    const restored=JSON.parse(JSON.stringify(S));
    restored.cast=restored.cast.filter(c=>c.name!=="次子阿风");
    restoreLifeEvents(restored);
    S=restored;
    await run(S,scene(),action("推进两年。"));
    assert.deepEqual(S.cast.find(c=>c.name==="长女阿荷").parents,["周氏","林生"]);
    assert.deepEqual(S.cast.find(c=>c.name==="次子阿风").parents,["周氏","苏生"]);
    assert.equal(S.cast.find(c=>c.name==="次子阿风").age,2);
    await run(S,scene({lifeEvents:[draft("death","周氏","周氏已经去世。")],present:["周氏","医师"]}));
    const count=S.lifeEvents.length;
    await run(S,scene({present:["周氏","医师"],entered:["周氏"],beats:[{who:"周氏",text:"我回来了。"}],
      characters:[{name:"周氏",dead:false,hp:100}],lifeEvents:[draft("birth","周氏","次子出生。",{related:["次子阿风","苏生"]})]}));
    assert.equal(S.lifeEvents.length,count);
    assert.equal(S.cast.find(c=>c.name==="周氏").dead,true);
    assert.equal(S.present.includes("周氏"),false);
    assert.equal(S.log.some(l=>l.text==="我回来了。"),false);
    assert.equal(S.lifeEvents.filter(e=>e.kind==="birth").length,2);
    assert.ok(S.lifeEvents.some(e=>e.kind==="recovery" && e.condition==="伤寒"));
  });
  await check("传闻与明确假话不当作重大事实，旧档可找回近期玩家声明",async()=>{
    const cast=[{name:"陆生"}];
    await run(fresh({cast,present:["陆生"]}),scene({narration:"陆生听说他夫君死了。"}),
      action("我假装我怀孕了。"));
    assert.equal(S.lifeEvents.length,0);
    S.log=[{t:"speech",who:"你",text:"我老公死了。"},
      {t:"speech",who:"你",text:"我怀孕了，双胞胎是两个爸爸。"}];
    restoreLifeEvents(S);
    assert.equal(S.lifeEvents.length,2);
    assert.match(S.lifeEvents[1].detail,/双胞胎.*父亲不同/);
    assert.equal(S.lifeEvents[1].knowledge["陆生"],undefined);
  });

  await check("人物抉择、封渡规矩和线索在篇章中串成因果",async()=>{
    await run(fresh({place:"北渡口",cast:[{name:"许掌柜"}],present:["许掌柜"]}),scene({
      environment:{elapsedMinutes:5,location:{terrain:"山洪冲刷的渡口",authority:"河防营",custom:"船户可为客人作保",rule:"水位警戒时封渡"}},
      chapter:{title:"封渡",goal:"把救急药送过河",stakes:"药不能久放",phase:"setup"},
      loopsAdd:[{id:"whistle",text:"老船工知道上游石桥的位置"}],
      characters:[{name:"许掌柜",conviction:"守过的诺要兑现",dilemma:"答应护送药材，又怕牵连船户"}]
    }));
    const start=S.chapter.startedTurn;
    const result=await run(S,scene({
      chapter:{phase:"reversal"},
      beats:[{who:"许掌柜",kind:"action",text:"把渡船钥匙放回柜里，转身找老船工。"}],
      characters:[{name:"许掌柜",shift:"封渡后决定带药绕上游。"}],
      advance:"许掌柜决定绕路送药。"
    }));
    assert.equal(S.chapter.title,"封渡");
    assert.equal(S.chapter.goal,"把救急药送过河");
    assert.equal(S.chapter.startedTurn,start);
    assert.deepEqual(S.cast.find(c=>c.name==="许掌柜").turningPoints,["封渡后决定带药绕上游。"]);
    assert.match(buildMemoryContext(S),/水位警戒时封渡/);
    await run(S,scene({chapter:{phase:"aftermath",outcome:"药送到了，许掌柜与船户仍需商量未来的作保办法。"},
      loopsDone:["whistle"],advance:"许掌柜照老船工指的路过了石桥，把救急药送到对岸。"}));
    assert.equal(S.chapterHistory.length,1);
    assert.deepEqual(S.chapterHistory[0].callbacks,["老船工知道上游石桥的位置"]);
    assert.match(buildMemoryContext(S),/已收束篇章的结果/);
    await run(S,scene({chapter:{title:"船户的约定",phase:"setup"}}));
    assert.equal(S.chapter.outcome,undefined);
    assert.equal(S.chapterHistory[0].title,"封渡");
    assert.equal(result.error,undefined);
  });
  await check("篇章目标在篇章内锁定，只有换篇章才重新立目标",async()=>{
    await run(fresh({place:"北渡口"}),scene({
      chapter:{title:"封渡",goal:"把救急药送过河",stakes:"药不能久放",phase:"setup"}
    }));
    assert.equal(S.chapter.goal,"把救急药送过河");
    // 同一篇章里模型改写 goal 也不生效，避免剧情页「当前目标」逐幕漂移
    await run(S,scene({chapter:{title:"封渡",goal:"改去查账本",phase:"complication"}}));
    assert.equal(S.chapter.goal,"把救急药送过河");
    assert.match(chapterLoopPrompt(S).content,/先判断当前篇章目标/);
    assert.match(chapterLoopPrompt(S).content,/goalState:'impossible'/);
    // 换篇章才允许立新目标
    await run(S,scene({chapter:{title:"查账",goal:"查清账本去向",phase:"setup"}}));
    assert.equal(S.chapter.goal,"查清账本去向");
    assert.equal(S.chapter.title,"查账");
  });
  await check("旧篇章目标确定不可能时可改道，但不会逐幕漂移",async()=>{
    await run(fresh({place:"临河镇码头"}),scene({
      chapter:{title:"码头守夜",goal:"拿到码头守夜的活儿",stakes:"错过就没了下处",phase:"setup"}
    }));
    assert.equal(S.chapter.goal,"拿到码头守夜的活儿");
    // 没标记不可能：即便给了新目标也继续锁定
    await run(S,scene({chapter:{title:"码头守夜",goal:"拿到渡口夜里看船的活儿",phase:"complication"}}));
    assert.equal(S.chapter.goal,"拿到码头守夜的活儿");
    // 只标记不可能但没给新目标：不改
    await run(S,scene({chapter:{title:"码头守夜",goalState:"impossible",phase:"reversal"}}));
    assert.equal(S.chapter.goal,"拿到码头守夜的活儿");
    // 标记不可能但新目标只是换个说法：不算改道
    await run(S,scene({chapter:{title:"码头守夜",goal:"拿到码头守夜的活儿！",goalState:"impossible",phase:"reversal"}}));
    assert.equal(S.chapter.goal,"拿到码头守夜的活儿");
    assert.equal(S.chapter.previousGoal,undefined);
    // 标记不可能 + 实质不同的新目标：允许改道并留档旧目标
    const before=S.turn;
    await run(S,scene({chapter:{title:"码头守夜",goal:"拿到渡口夜里看船的活儿",goalState:"impossible",phase:"reversal"}}));
    assert.equal(S.chapter.goal,"拿到渡口夜里看船的活儿");
    assert.equal(S.chapter.previousGoal,"拿到码头守夜的活儿");
    assert.equal(S.chapter.goalChangedTurn,before+1);
    assert.equal(S.chapter.title,"码头守夜");
    assert.equal(S.chapter.goalState,undefined);
    assert.match(chapterLoopPrompt(S).content,/goalState:'impossible'/);
    // 紧接着再改一次：冷却期内仍锁定，避免逐幕漂移
    await run(S,scene({chapter:{title:"码头守夜",goal:"回镇上找别的营生",goalState:"impossible",phase:"climax"}}));
    assert.equal(S.chapter.goal,"拿到渡口夜里看船的活儿");
    // 冷却结束后可再改道
    S.chapter.goalChangedTurn = S.turn - CHAPTER_GOAL_COOLDOWN_TURNS;
    await run(S,scene({chapter:{title:"码头守夜",goal:"回镇上找别的营生",goalState:"impossible",phase:"climax"}}));
    assert.equal(S.chapter.goal,"回镇上找别的营生");
    assert.equal(S.chapter.previousGoal,"拿到渡口夜里看船的活儿");
    const mem=buildMemoryContext(S);
    assert.match(mem,/goalState:'impossible'/);
    assert.doesNotMatch(mem,/不要改写 chapter\.goal/);
    // 换标题仍然直接开新篇章并立新目标
    await run(S,scene({chapter:{title:"回镇营生",goal:"在镇上找个稳定营生",phase:"setup"}}));
    assert.equal(S.chapter.title,"回镇营生");
    assert.equal(S.chapter.goal,"在镇上找个稳定营生");
  });
  await check("玩家明确放弃旧目标时，模型漏标也能改道",async()=>{
    await run(fresh({place:"临河镇码头"}),scene({
      chapter:{title:"码头守夜",goal:"拿到码头守夜的活儿，在临河镇落下脚",stakes:"错过就没下处",phase:"setup"}
    }));
    // 「放弃休息，继续打听」不算放弃篇章目标
    await run(S,scene({
      chapter:{title:"码头守夜",phase:"complication"},
      plot:{goal:"先去渡口问看船的活儿",conflict:"活儿还没定",next:"找老陈"},
      advance:"玩家不再休息，继续打听。"
    }),action("我不再休息了，继续打听码头守夜的活儿。"));
    assert.equal(S.chapter.goal,"拿到码头守夜的活儿，在临河镇落下脚");
    assert.equal(S.chapter.goalChangedReason,undefined);
    // 明确说旧活儿作废并给出新的 plot.goal：即使模型没写 goalState 也允许改道
    await run(S,scene({
      chapter:{title:"码头守夜",phase:"reversal"},
      plot:{goal:"今晚八点到渡口船上开工，跟老陈学看船规矩",conflict:"还没找落脚处",next:"先找住处"},
      advance:"码头守夜的活儿作废，渡口夜里看船的活儿定下。"
    }),action("码头守夜的活儿已经被人接走了，我不再等它，改跟老陈看船。"));
    assert.equal(S.chapter.goal,"今晚八点到渡口船上开工，跟老陈学看船规矩");
    assert.equal(S.chapter.previousGoal,"拿到码头守夜的活儿，在临河镇落下脚");
    assert.equal(S.chapter.goalChangedReason,"abandoned");
    assert.ok(Number.isFinite(S.chapter.goalChangedTurn));
  });
  await check("模型没写 chapter 时，旧目标作废仍能改道",async()=>{
    await run(fresh({place:"临河镇码头"}),scene({
      chapter:{title:"码头守夜",goal:"拿到码头守夜的活儿，在临河镇落下脚",phase:"setup"}
    }));
    // 模型这一轮完全省略 chapter，只写了新的 plot.goal 和 summary
    await run(S,scene({
      plot:{goal:"守着这条船到天亮，别让铁皮箱里的货出事",conflict:"夜长人少",next:"决定怎么守"},
      summary:"码头守夜的活儿作废，玩家按约八点上了渡口的船。",
      advance:"入夜守船正式开始。"
    }),action("码头守夜的事已经黄了，我不再等它，就按今晚八点去渡口看船。"));
    assert.equal(S.chapter.title,"码头守夜");
    assert.equal(S.chapter.goal,"守着这条船到天亮，别让铁皮箱里的货出事");
    assert.equal(S.chapter.previousGoal,"拿到码头守夜的活儿，在临河镇落下脚");
    assert.equal(S.chapter.goalChangedReason,"abandoned");
    assert.equal(S.chapter.phase,"setup");
    // 改道后旧目标的下一步/筹码作废，换成本幕的下一步与阻力
    assert.equal(S.chapter.next,"决定怎么守");
    assert.equal(S.chapter.stakes,"夜长人少");
    // 改道后的下一幕模型仍没写 chapter，筹码/下一步继续跟随 plot，不再回到旧安排
    await run(S,scene({
      plot:{goal:"守着这条船到天亮",conflict:"箱子藏好了，灯还亮着",next:"坐定后留意堤面"},
      advance:"玩家把铁皮箱挪进舱内。"
    }),action("我把箱子挪进舱里，坐在舱口守着。"));
    assert.equal(S.chapter.goal,"守着这条船到天亮，别让铁皮箱里的货出事");
    assert.equal(S.chapter.next,"坐定后留意堤面");
    assert.equal(S.chapter.stakes,"箱子藏好了，灯还亮着");
  });
  await check("「放弃休息」「生意算了」这类话不会误判成放弃篇章目标",async()=>{
    await run(fresh({place:"临河镇码头"}),scene({
      chapter:{title:"码头守夜",goal:"拿到码头守夜的活儿，在临河镇落下脚",phase:"setup"}
    }));
    await run(S,scene({
      chapter:{title:"码头守夜",phase:"complication"},
      plot:{goal:"先去渡口问看船的活儿",conflict:"活儿还没定",next:"找老陈"}
    }),action("我放弃休息，继续打听码头守夜的活儿。"));
    assert.equal(S.chapter.goal,"拿到码头守夜的活儿，在临河镇落下脚");
    await run(S,scene({
      chapter:{title:"码头守夜",phase:"complication"},
      plot:{goal:"换一家问问价钱",conflict:"身上钱不多",next:"去东市"}
    }),action("这单生意算了，改去别处看看。"));
    assert.equal(S.chapter.goal,"拿到码头守夜的活儿，在临河镇落下脚");
    assert.equal(S.chapter.goalChangedReason,undefined);
  });
  await check("旧目标作废时，绑在旧目标上的未了事项会一起收回",async()=>{
    const state=fresh({place:"临河镇码头",openLoops:[
      {id:"boss_guarantee",text:"请老板娘亲口向周管事作保，今夜戌时上工",kind:"promise",dueMinute:886,createdTurn:1,createdMinute:526},
      {id:"ferry",text:"今晚八点到渡口船上开工，老陈等不超过九点",kind:"promise",dueMinute:1213,createdTurn:1,createdMinute:617},
      {id:"debt",text:"掌柜欠你一次人情，日后可以来讨",kind:"favor",createdTurn:1,createdMinute:530}
    ]});
    await run(state,scene({
      chapter:{title:"码头守夜",goal:"拿到码头守夜的活儿，在临河镇落下脚",stakes:"作保落空就白等一夜，仓里出事还要担责",phase:"setup"}
    }));
    await run(S,scene({
      plot:{goal:"今晚八点到渡口船上开工，跟老陈学看船规矩",conflict:"还没找落脚处",next:"先找住处"},
      summary:"码头守夜的活儿作废，玩家改去渡口看船。"
    }),action("码头守夜的活儿已经被人接走了，我不再多等。"));
    assert.deepEqual(S.openLoops.map(l=>l.id).sort(),["debt","ferry"]);
    const closed=S.loopHistory.find(l=>l.id==="boss_guarantee");
    assert.ok(closed);
    assert.match(String(closed.outcome||""),/旧篇章目标已作废/);
    assert.equal(S.chapter.goalCleanupTurn,S.chapter.goalChangedTurn);
    // 同一目标版本只清理一次，不重复动其他线索
    const before=S.loopHistory.length;
    const follow=await run(S,scene({
      plot:{goal:"盯着船帮外的动静",conflict:"夜里看不清",next:"再走一圈"},
      summary:"玩家继续守船。"
    }),action("我沿着船帮再看一圈。"));
    assert.equal(S.loopHistory.length,before);
    assert.deepEqual(S.openLoops.map(l=>l.id).sort(),["debt","ferry"]);
    // 剩下的线索与新目标相关或无关，都不该再被点名收回
    assert.equal(follow.messages.some(m=>/旧目标遗留/.test(String(m.content||""))),false);
  });
  await check("改道后的篇章提示会点名改道前留下的未了事项",async()=>{
    const st=fresh({minute:620,place:"临河镇码头",openLoops:[
      {id:"boss_guarantee",text:"请老板娘亲口向周管事作保",kind:"promise",createdTurn:2,createdMinute:600},
      {id:"ferry",text:"今晚八点到渡口船上开工",kind:"promise",createdTurn:2,createdMinute:600},
      {id:"debt",text:"掌柜欠你一次人情",kind:"favor",createdTurn:2,createdMinute:600}
    ]});
    st.chapter={title:"码头守夜",goal:"守住这条船",previousGoal:"拿到码头守夜的活儿",
      previousStakes:"作保落空就白等一夜",goalChangedTurn:5,goalChangedMinute:600,phase:"setup"};
    const prompt=goalChangePrompt(st);
    assert.ok(prompt);
    assert.match(prompt,/旧目标遗留/);
    assert.match(prompt,/boss_guarantee/);
    assert.match(prompt,/请老板娘亲口向周管事作保/);
    assert.match(prompt,/loopsDone/);
    assert.doesNotMatch(prompt,/今晚八点到渡口船上开工/);
    assert.doesNotMatch(prompt,/掌柜欠你一次人情/);
  });
  await check("旁白时刻与环境时钟对不上时会被指出，未来说法不算",async()=>{
    const day=fresh({minute:673});
    assert.match(timeOfDayMismatch({narration:"入夜，堤上已经没有人。"},{minute:673},day),/夜色/);
    assert.equal(timeOfDayMismatch({narration:"入夜前必须赶到渡口。"},{minute:673},day),"");
    assert.equal(timeOfDayMismatch({narration:"守到天黑再说。"},{minute:673},day),"");
    assert.equal(timeOfDayMismatch({narration:"入夜，堤上已经没有人。"},{minute:1200},fresh({minute:1200})),"");
    assert.match(timeOfDayMismatch({narration:"日头偏西，渡口起了风。"},{minute:678},day),/傍晚或日头偏西/);
    // 软信号：打更一个就认，收摊+上门板两个也认，单独一盏灯不认
    assert.match(timeOfDayMismatch({narration:"打更声从巷口传来，远处灯笼一盏盏亮起。"},{minute:678},day),/夜色/);
    assert.match(timeOfDayMismatch({narration:"店家上门板，收摊了。"},{minute:678},day),/夜色/);
    assert.equal(timeOfDayMismatch({narration:"他点了一盏灯，屋里亮了些。"},{minute:678},day),"");
    assert.equal(timeOfDayMismatch({narration:"清晨的寒气还没散，草叶上挂着露水。"},{minute:480},fresh({minute:480})),"");
    assert.match(timeOfDayMismatch({narration:"到了第二天一早，雨停了。"},{minute:680},day),/第二天或次日/);
    assert.equal(timeOfDayMismatch({narration:"到了第二天一早，雨停了。"},{minute:2000},fresh({minute:673})),"");
  });
  await check("旁白写成夜里时，先补足时间，再由玩家确认这次大跳",async()=>{
    const narr="入夜以后，堤上只剩水声和远处一盏昏黄的灯。你把马灯往船头挪了挪，风从河面上压下来，吹得灯芯直晃，船帮外的绳子也被水带得一下一下地敲着木板。";
    const beats=[
      {who:"老陈",kind:"say",text:"夜里冷，船头那盏灯别灭。真有动静先喊我，别一个人往水里探手，这条河不认人。"},
      {who:"你",kind:"action",text:"应了一声，把灯芯拧小，背靠船舱坐下，眼睛盯着堤上的暗处。"}
    ];
    const state=fresh({genre:"日常",dailyPace:"slow",minute:673,place:"临河镇·河下渡口"});
    const first=scene({narration:narr,beats,plot:{goal:"守住船",conflict:"夜里看不清",next:"盯住堤面"},choices:[
      {text:"伏在船帮边看水里",kind:"risk",cost:"可能暴露"},
      {text:"叫醒老陈",kind:"wait",cost:"耽搁片刻"}
    ],environment:{elapsedMinutes:5}});
    const second=scene({narration:narr,beats,plot:{goal:"守住船",conflict:"夜里看不清",next:"盯住堤面"},choices:[
      {text:"伏在船帮边看水里",kind:"risk",cost:"可能暴露"},
      {text:"叫醒老陈",kind:"wait",cost:"耽搁片刻"}
    ],environment:{elapsedMinutes:527}});
    const turn=await run(state,[first,second],{text:"我守到入夜，坐定下来。",kind:"risk"});
    assert.equal(turn.error,undefined);
    assert.equal(turn.attempts,2);
    assert.equal(turn.minutes,527);
    assert.ok((S.turnStats||[]).at(-1)?.retryReasons?.some(r=>r.kind==="time-of-day"));
  });
  await check("玩家拒绝大跳后，模型会先把旁白改回白天，而不是停在不走字的夜里",async()=>{
    const nightNarr="入夜以后，堤上只剩水声和远处一盏昏黄的灯。你把马灯往船头挪了挪，风从河面上压下来，吹得灯芯直晃，船帮外的绳子也被水带得一下一下地敲着木板。";
    const dayNarr="日头还挂在堤上，河面泛着白光。你把马灯往船头挪了挪，风从河面上压下来，吹得灯芯直晃，船帮外的绳子也被水带得一下一下地敲着木板。";
    const beats=[
      {who:"老陈",kind:"say",text:"这会儿还早，船头那盏灯先别点。真有动静先喊我，别一个人往水里探手，这条河不认人。"},
      {who:"你",kind:"action",text:"应了一声，把灯芯拧小，背靠船舱坐下，眼睛盯着堤上的暗处。"}
    ];
    const makeReply=(narr,elapsed)=>scene({narration:narr,beats,
      plot:{goal:"守住船",conflict:"堤上有人走动",next:"盯住堤面"},choices:[
        {text:"伏在船帮边看水里",kind:"risk",cost:"可能暴露"},
        {text:"叫醒老陈",kind:"wait",cost:"耽搁片刻"}
      ],environment:{elapsedMinutes:elapsed}});
    const state=fresh({genre:"日常",dailyPace:"slow",minute:673,place:"临河镇·河下渡口"});
    const originalConfirm=confirm;
    confirm=()=>false;
    let turn;
    try{
      turn=await run(state,[makeReply(nightNarr,499),makeReply(nightNarr,6),makeReply(dayNarr,6)],
        {text:"我守到入夜，坐定下来。",kind:"risk"});
    }finally{
      confirm=originalConfirm;
    }
    assert.equal(turn.error,undefined);
    assert.equal(turn.attempts,3);
    assert.equal(turn.minutes,6);
    const reasons=(S.turnStats||[]).at(-1)?.retryReasons?.map(r=>r.kind)||[];
    assert.ok(reasons.includes("jump-cancel"));
    assert.ok(reasons.includes("time-of-day"));
    assert.match(String((S.sceneHistory||[]).at(-1)?.narration||""),/日头还挂在堤上/);
  });
  await check("没有篇章时强制本轮建立篇章目标",async()=>{
    const empty=fresh({});
    const prompt=chapterLoopPrompt(empty);
    assert.match(prompt.content,/本轮必须用 chapter/);
    assert.match(prompt.content,/goal 写玩家眼下真正要达成的核心目标/);
  });
  await check("规则随地点分别保留，密闭环境不生成地表天气",async()=>{
    await run(fresh({place:"北渡口"}),scene({environment:{elapsedMinutes:5,location:{rule:"警戒水位封渡",terrain:"河港"}}}));
    await run(S,scene({environment:{elapsedMinutes:5,place:"星舰走廊",location:{weatherMode:"none",rule:"分区门受船长管辖"}}}));
    assert.equal(S.environment.weather,"");
    assert.equal(S.weatherState.kind,"none");
    assert.equal(locationProfile(S).rule,"分区门受船长管辖");
    await run(JSON.parse(JSON.stringify(S)),scene({environment:{elapsedMinutes:5,place:"北渡口"}}));
    assert.equal(locationProfile(S).rule,"警戒水位封渡");
    assert.ok(S.environment.weather);
    assert.doesNotMatch(buildMemoryContext(S),/分区门受船长管辖/);
  });

  await check("武侠练到上限须有机缘，再主动突破且机缘不可重复用",async()=>{
    const opening=fresh({genre:"武侠",cast:[{name:"师父"}],present:["师父"],skills:{旁门:12},
      combat:{mode:"wuxia",power:50,energy:30,energyMax:55,techniques:[]}});
    const practice=scene({...span(400),training:{path:"forms",minutes:400},
      playerCombat:{mode:"wuxia",power:190,energyMax:190},effects:{combatPower:60,skills:{招式:80}}});
    await run(opening,practice,action("我练习招式。"));
    assert.equal(martialRecord(S,"forms").points,40);
    assert.equal(S.combat.power,58);
    assert.equal(S.combat.energyMax,55);
    assert.equal(S.skills.招式,40);
    assert.equal(S.skills.旁门,12);
    await run(S,practice,action("我继续练习招式。"));
    await run(S,scene(),action("尝试突破招式。"));
    assert.equal(martialRecord(S,"forms").tier,0);
    assert.equal(S.combat.power,58);
    const breakthroughOpportunity={path:"forms",kind:"teacher",source:"师父",detail:"师父当面指出了发力的破绽。"};
    await run(S,scene({breakthroughOpportunity}),action("向师父求教。"));
    assert.equal(martialRecord(S,"forms").opportunity,null);
    await run(S,scene({breakthroughOpportunity,beats:[{who:"师父",kind:"action",text:"演示怎样修正发力。"}]}),action("向师父求教。"));
    assert.ok(martialRecord(S,"forms").opportunity);
    await run(JSON.parse(JSON.stringify(S)),scene(),action("尝试突破招式。"));
    assert.equal(martialRecord(S,"forms").tier,1);
    assert.equal(martialRecord(S,"forms").opportunity,null);
    await run(S,practice,action("练习招式。"));
    assert.equal(martialRecord(S,"forms").points,70);
    await run(S,scene({breakthroughOpportunity:{...breakthroughOpportunity,detail:"同一位师父再教一遍。"},
      beats:[{who:"师父",text:"记住我先前给你的指点。"}]}),action("尝试突破招式。"));
    assert.equal(martialRecord(S,"forms").tier,1);
    assert.equal(martialRecord(S,"forms").opportunity,null);
  });
  await check("内功和身法分别积累，只用实际耗时且询问不算训练",async()=>{
    const inner=scene({...span(25),training:{path:"inner",minutes:120}});
    await run(fresh({genre:"武侠",combat:{mode:"wuxia",power:50,energy:30,energyMax:55}}),inner,action("我要练内功。"));
    assert.equal(martialRecord(S,"inner").points,2);
    assert.equal(martialRecord(S,"inner").minutes,5);
    const before=S.agility??50;
    const movement=scene({...span(100),training:{path:"movement",minutes:100}});
    await run(S,movement,action("我能不能练身法？"));
    assert.equal(martialRecord(S,"movement").points,0);
    await run(S,movement,action("我练习身法。"));
    assert.equal(martialRecord(S,"movement").points,10);
    assert.equal(S.agility,before+1);
    assert.equal(martialRecord(S,"inner").points,2);
  });

  await check("悬疑证据簿可收集、核查、比对、对质，结果随存档保留",async()=>{
    const receipt={id:"receipt",title:"收据时间",claim:"收据上写昨晚九点签收",kind:"record",source:"渡船收据",knownBy:["许掌柜"]};
    const statement={id:"statement",title:"伙计的说法",claim:"伙计说昨晚七点就签收了",kind:"testimony",source:"伙计",knownBy:["伙计","许掌柜"]};
    const hidden={id:"hidden",title:"隐秘交易",claim:"证人说暗号是青灯",kind:"testimony",source:"账房",knownBy:["伙计"]};
    await run(fresh({genre:"悬疑",place:"渡口",cast:["伙计","许掌柜","账房"].map(name=>({name})),present:["伙计","许掌柜","账房"]}),
      scene({narration:"你看到渡船收据，抄录了收据时间。",items:[{name:"渡船收据"}],
        beats:[{who:"伙计",to:"你",text:"我记得七点签收。"},{who:"账房",to:"伙计",text:"暗号是青灯。"}],
        evidenceAdd:[receipt,statement,hidden,{...receipt,id:"duplicate"}]}));
    assert.deepEqual(S.investigation.clues.map(c=>c.id),["receipt","statement"]);
    assert.deepEqual(S.investigation.clues[1].knownBy,["玩家","伙计"]);
    assert.match(investigationPanel(S,(label,value)=>label+value),/data-investigate="compare"/);
    assert.equal(investigationChoice(S,{kind:"compare",id:"receipt",other:"receipt"}),null);
    assert.equal(investigationChoice(S,{kind:"confront",id:"receipt",target:"未到场的证人"}),null);

    await run(S,scene({narration:"你翻开渡船收据，确认收据时间是九点。",evidenceResult:{result:"verified",basis:"inspection",detail:"原件标着九点。"}}),
      investigationChoice(S,{kind:"verify",id:"receipt"}));
    assert.equal(S.investigation.clues[0].status,"verified");
    const comparison=await run(S,scene({narration:"你把收据时间和伙计的说法并排对照。",evidenceResult:{result:"contradicts",detail:"相差两小时。"}}),
      action("我比对收据时间和伙计的说法。"));
    assert.equal(comparison.error,undefined);
    assert.equal(S.investigation.checks.at(-1).result,"contradicts");
    assert.equal(S.investigation.clues[1].status,"unverified");

    await run(S,scene({narration:"你把渡船收据递到许掌柜面前。",beats:[{who:"许掌柜",to:"你",text:"我没有看到是谁签收的。"}],
      evidenceResult:{result:"deflects",detail:"许掌柜称没看见签收人。"}}),investigationChoice(S,{kind:"confront",id:"receipt",target:"许掌柜"}));
    const before=JSON.parse(JSON.stringify(S.investigation));
    assert.equal(before.checks.at(-1).result,"deflects");
    assert.deepEqual(before.clues[0].knownBy,["玩家","许掌柜"]);
    assert.match(investigationPrompt(S,null,"询问收据时间","许掌柜"),/相差两小时/);

    const oldApi=api;
    try{
      api=async route=>route.startsWith("/api/save") ? {save:JSON.parse(JSON.stringify(S))} : {world:{name:"渡船失踪案",text:""}};
      await loadWorld("wharf-case",()=>true);
      assert.deepEqual(S.investigation,before);
    }finally{api=oldApi;}
  });
  await check("无独立依据的证词仍待核查，非悬疑开场不创建证据簿线索",async()=>{
    const draft={id:"say",kind:"testimony",title:"守卫证词",claim:"守卫说他见过钥匙",source:"守卫"};
    const initial=genre=>fresh({genre,present:["守卫"],cast:[{name:"守卫"}]});
    const clueScene=scene({evidenceAdd:[draft],beats:[{who:"守卫",text:"我好像见过那把钥匙。"}]});
    await run(initial("武侠"),clueScene);
    assert.equal(S.investigation.clues.length,0);
    await run(initial("悬疑"),clueScene);
    await run(S,scene({evidenceResult:{result:"verified",basis:"say",detail:"守卫重复了自己的话。"},
      beats:[{who:"守卫",text:"我好像见过那把钥匙。"}]}),investigationChoice(S,{kind:"verify",id:"say",target:"守卫"}));
    assert.equal(S.investigation.clues[0].status,"unverified");
    assert.equal(S.investigation.checks.at(-1).result,"inconclusive");
  });

  await check("恋爱只按人物保存边界和私话，守约能打开新的互动",async()=>{
    const names=["阿棠","小顾"];
    const event=(who,kind,detail,text,extra={})=>scene({
      beats:[{who,to:"你",text}],
      relationshipEvent:{who,kind,detail,beat:1,...extra}
    });
    await run(fresh({genre:"恋爱",present:names,cast:names.map(name=>({name}))}),
      event("阿棠","private","阿棠私下说想念故乡。","我想念故乡。请不要当众谈起我的家事。",{boundary:"不要当众谈起我的家事"}));
    assert.deepEqual(S.genreGame.people[0].boundaries,["不要当众谈起我的家事"]);
    assert.equal(S.genreGame.people[0].trust,0);
    await run(S,event("阿棠","kept","你如约带来了旧曲谱。","你真的按约带来了，谢谢。"),action("把约定好的曲谱交给阿棠。"));
    assert.equal(S.genreGame.people[0].trust,2);
    assert.ok(genreChoices(S).some(o=>o.genreMove.kind==="invite" && o.target==="阿棠"));
    const privateContext=genreSystemContext(S,null,{target:"小顾",text:"聊一会儿"});
    assert.doesNotMatch(privateContext,/故乡|曲谱/);
    await run(S,event("阿棠","kept","你如约带来了旧曲谱。","曲谱我记得。"),action("提起曲谱。"));
    assert.equal(S.genreGame.people[0].trust,2);
    await run(S,event("阿棠","crossed","你在众人面前谈起家事。","我已经说过不想在这里谈。"),action("当众谈起家事。"));
    assert.equal(S.genreGame.people[0].trust,-1);
    assert.equal(genreChoices(S).length,0);
    assert.match(renderGenrePanel(S,(heading,content)=>heading+content,(label,value)=>label+value),/信任与共同经历/);
  });
  await check("科幻能源可预留返程，改装消耗零件并开启路线",async()=>{
    const space=fresh({genre:"科幻",place:"母舰"});
    await run(space,scene({genreSetup:{name:"勘探车",energy:8,parts:1,route:"冷却隧道"}}));
    const pick=kind=>genreChoices(S).find(o=>o.genreMove.kind===kind);
    assert.equal(pick("cross"),undefined);
    const blocked=await run(S,[scene({genreDone:true,environment:{elapsedMinutes:5,place:"冷却隧道"}}),scene()],
      action("进入冷却隧道。"));
    assert.equal(blocked.attempts,2);
    assert.equal(S.environment.place,"母舰");
    await run(S,scene({genreDone:true}),pick("reserve"));
    assert.equal(S.genreGame.energy,5);
    assert.equal(S.genreGame.reserve,3);
    await run(S,scene({genreDone:true}),pick("signal"));
    await run(S,scene({genreDone:true}),pick("upgrade"));
    assert.equal(S.genreGame.energy,1);
    assert.equal(S.genreGame.parts,0);
    assert.equal(S.genreGame.reserve,3);
    await run(S,scene({genreDone:true,environment:{elapsedMinutes:10,place:"冷却隧道"}}),pick("cross"));
    assert.equal(S.genreGame.energy,0);
    await run(S,scene({genreDone:true,environment:{elapsedMinutes:10,place:"母舰"}}),pick("return"));
    assert.equal(S.genreGame.reserve,0);
    assert.equal(S.genreGame.returned,true);
    await run(S,scene({genreDone:true}),action("我改装勘探车。"));
    assert.equal(S.genreGame.energy,0);
    assert.match(S.log.at(-1).text,/条件不足/);
  });
  await check("末日分工要当面确定，离营跨日后人员自行行动并消耗资源",async()=>{
    const names=["阿佑","苏工","陈医师"];
    await run(fresh({genre:"末日",place:"地铁站",present:names,cast:names.map(name=>({name,hp:name==="阿佑"?50:100}))}),
      scene({genreSetup:{name:"地铁避难所",rations:4,medicine:2,shelter:60,members:names}}));
    assert.equal(S.genreGame.members[0].job,"forage");
    const change=genreChoices(S).find(o=>o.genreMove.subject==="苏工" && o.genreMove.kind==="care");
    await run(S,scene({genreDone:true,beats:[{who:"苏工",text:"好，我去帮着照料病员。"}]}),change);
    assert.equal(S.genreGame.members.find(m=>m.name==="苏工").job,"care");
    await run(S,scene({environment:{elapsedMinutes:10,place:"废弃站台"},present:[]}),action("离开地铁站。"));
    await run(S,scene({present:[]}),action("等五天。"));
    assert.equal(S.environment.place,"废弃站台");
    assert.equal(S.genreGame.medicine,1);
    assert.equal(S.genreGame.shelter,50);
    assert.equal(S.cast.find(c=>c.name==="阿佑").hp,58);
    assert.match(S.genreGame.history.at(-1).text,/优先外出搜寻/);
    assert.ok(S.genreGame.rations>=0);
    assert.equal(genreChoices(S).length,0);
  });
  await check("奇幻能力按种类结算魔力、契约和势力注意",async()=>{
    await run(fresh({genre:"奇幻"}),scene({genreSetup:{energy:5,powers:[
      {name:"微光术",effect:"照亮暗处",kind:"energy",cost:3},
      {name:"借影",effect:"借出一条近路",kind:"favor",party:"守夜人",obligation:"替他送回灯笼"},
      {name:"唤风术",effect:"驱散雾气",kind:"notice",party:"风塔"}
    ]}}));
    const pick=subject=>genreChoices(S).find(o=>o.genreMove.subject===subject);
    await run(S,scene({genreDone:false}),pick("微光术"));
    assert.equal(S.genreGame.energy,5);
    await run(S,scene({genreDone:true}),action("施展微光术。"));
    assert.equal(S.genreGame.energy,2);
    assert.equal(pick("微光术"),undefined);
    await run(S,scene({genreDone:true}),pick("借影"));
    assert.equal(S.genreGame.contracts[0].paid,false);
    assert.equal(pick("借影"),undefined);
    await run(S,scene({genreDone:true}),pick("唤风术"));
    assert.deepEqual(S.genreGame.attention,[{party:"风塔",count:1}]);
    await run(JSON.parse(JSON.stringify(S)),scene({genreDone:true}),pick(S.genreGame.contracts[0].id));
    assert.equal(S.genreGame.contracts[0].paid,true);
    assert.ok(pick("借影"));
  });

  await check("科幻返程预留和解除在本地完成，撤销不删除本幕记忆",async()=>{
    const initial=fresh({genre:"科幻",place:"母舰"});
    await run(initial,scene({genreSetup:{name:"探测车",energy:8,parts:1,route:"冷却隧道"}}));
    const turn=S.turn,minute=S.environment.minute;
    const history=S.history.length;
    const originalDelete=dbDeleteTurn;
    let deletions=0;
    dbDeleteTurn=async()=>{deletions++;};
    try{
      const hold=genreChoices(S).find(o=>o.genreMove.kind==="reserve");
      const allocated=await run(S,scene(),hold);
      assert.equal(allocated.attempts,0);
      assert.equal(S.genreGame.energy,5);
      assert.equal(S.genreGame.reserve,3);
      assert.equal(S.turn,turn);
      assert.equal(S.environment.minute,minute);
      assert.equal(S.history.length,history);
      const released=await run(S,scene(),action("解除返程能源预留。"));
      assert.equal(released.attempts,0);
      assert.equal(S.genreGame.energy,8);
      undoStory();
      assert.equal(S.genreGame.reserve,3);
      undoStory();
      assert.equal(S.genreGame.reserve,0);
      assert.equal(deletions,0);
    }finally{dbDeleteTurn=originalDelete;}
  });
  await check("精简上下文先删旧回合，保留最近对话、规则和玩家完整指令",async()=>{
    const system={role:"system",content:"保留已成立的规则"};
    const history=["旧问题","旧回答","最新问题","最新回答"].map((text,index)=>({
      role:index%2 ? "assistant":"user",content:text.repeat(250)
    }));
    const action={role:"user",content:"眼前的完整行动".repeat(120)};
    const messages=trimStoryMessages([system,...history,action],history,1000);
    assert.deepEqual(messages,[system,...history.slice(-2),action]);
    assert.equal(messages.at(-1).content,action.content);
    const state=fresh({present:["掌柜"],cast:[{name:"掌柜",voice:"慢条斯理"},{name:"路人"}]});
    assert.match(npcProfilePrompt(state,action),/掌柜.*appearance/);
    assert.doesNotMatch(npcProfilePrompt(state,action),/路人|voice/);
  });

  const roles=[
    ["水浒传","鲁智深","行脚僧","ancient","文",1118,18,55,15,4,"买碗热粥，喝完再打听路。"],
    ["平凡的世界","孙少平","务工青年","modern","元",1984,17,45,15,1,"下工后从零钱里买张车票。"],
    ["三体","汪淼","纳米材料研究员","modern","元",2007,22,0,360,0,"继续熬夜观察设备六小时，不睡。"],
    ["西游记","孙悟空","取经行者","ancient","文",632,11,0,120,0,"步行探明前面的山路。"]
  ];
  for(const [index,book] of books.entries()){
    const [title,name,identity,mode,unit,year,hour,minute,minutes,price,text]=roles[index];
    await check("小说入口 · 《"+title+"》 "+name,async()=>{
      startJourney({id:book.id,builtinId:book.id,name:title,source:"upload",text:book.book.text,bible:book.bible,
        role:{name,identity,species:index===3?"石猴":""}},false);
      assert.ok(S.world && S.worldBible && S.cast.length);
      const opening=await run(S,scene({environment:{datetime:{year,month:6,day:5,hour,minute},place:"临时歇脚处"},
        economy:{mode,unit},playerCoin:20,playerIncome:0}),null);
      assert.equal(opening.error,undefined);
      assert.ok(opening.prompt.includes(name));
      assert.equal(S.environment.minute,hour*60+minute);
      assert.equal(curName(S),unit);
      S.hp=30;
      const turn=await run(S,scene({...span(minutes),moneyMoves:price ? [move(-price,"other","实际花费")] : [],
        exertion:index===3 ? {kind:"walk",minutes:120} : undefined}),action(text));
      assert.equal(turn.error,undefined);
      assert.equal(turn.minutes,minutes);
      assert.equal(S.coin,20-price);
      assert.ok(index<2 ? turn.hp===0 : turn.hp<0);
    });
  }
  await check("选项规则要求至少两种性质且至少一项写明代价",async()=>{
    const prompt=buildSystemPrompt(fresh({}),true);
    assert.match(prompt,/打听\\/求证/);
    assert.match(prompt,/冒险\\/动手/);
    assert.match(prompt,/等待\\/离开\\/换目标/);
    assert.match(prompt,/至少要有两种不同性质/);
    assert.match(prompt,/代价或风险/);
    assert.match(prompt,/不要三个选项都是向同一个人问同一个问题/);
    const opening=buildStateContext(fresh({turn:0}),false);
    assert.match(opening,/三种不同性质/);
    assert.match(opening,/至少要有两种不同性质/);
    assert.match(opening,/代价或风险/);
  });
  await check("最近三幕的桥段在生成前就被写进提示",async()=>{
    const hist=[
      {place:"酒馆",advance:"问出账本线索",goal:"查清账本",motifs:["probe","silence"]},
      {place:"酒馆",advance:"继续追问账本",goal:"查清账本",motifs:["probe","tea"]},
      {place:"酒馆",advance:"又问账本",goal:"查清账本",motifs:["probe","doorstep"]}
    ];
    const state=fresh({present:["掌柜"],sceneHistory:hist});
    const guard=motifGuardPrompt(state);
    assert.match(guard.content,/本幕先避开/);
    assert.match(guard.content,/试探\\/追问（3 次）/);
    assert.match(guard.content,/地点都在/);
    const turn=await run(state,scene(),action("我继续追问账本的事。"));
    assert.equal(turn.error,undefined);
    assert.ok(turn.messages.some(m=>/本幕先避开/.test(m.content)));
  });
  await check("判定失败会扣 NPC 信任并记入未了事项",async()=>{
    const state=fresh({present:["掌柜"],cast:[{name:"掌柜",voice:"短句"}],aff:{"掌柜":10}});
    const turn=await run(state,scene({
      check:{kind:"attr",name:"魅力",result:"fail",note:"掌柜摇头，把抹布一摔。"},
      present:["掌柜"],
      beats:[{who:"掌柜",text:"这事你别问了。"}],
      advance:"套话失败，掌柜起了戒心。"
    }),{speech:true,text:"我压低声音向掌柜套话。",target:"掌柜"});
    assert.equal(turn.error,undefined);
    assert.equal(S.aff["掌柜"],5);
    assert.ok((S.openLoops||[]).some(l=>l.kind==="setback" && /掌柜/.test(l.text)));
    assert.ok((S.log||[]).some(e=>e.t==="check" && /试探落空/.test(e.text)));
  });
  await check("判定勉强成功只轻扣信任，同样留痕",async()=>{
    const state=fresh({present:["掌柜"],cast:[{name:"掌柜"}],aff:{"掌柜":10}});
    await run(state,scene({
      check:{kind:"skill",name:"交涉",result:"partial",note:"掌柜只说了一半。"},
      present:["掌柜"],
      beats:[{who:"掌柜",text:"我只能告诉你这么多。"}],
      advance:"勉强问出半句，掌柜留了心眼。"
    }),{speech:true,text:"我试着和掌柜交涉。",target:"掌柜"});
    assert.equal(S.aff["掌柜"],8);
    assert.ok((S.openLoops||[]).some(l=>l.kind==="setback" && /勉强/.test(l.text)));
  });
  await check("三个选项至少两种性质并写明代价",async()=>{
    const sameKind={ending:false,choices:[
      {text:"向掌柜打听账本",kind:"probe",cost:"欠掌柜一个人情"},
      {text:"问伙计账本在哪",kind:"probe",tradeoff:"能问出线索"},
      {text:"向船工打听账本",kind:"probe",tradeoff:"先保住退路"}
    ]};
    assert.match(choiceSetIssue(sameKind),/性质完全一样/);
    const noCost={ending:false,choices:[
      {text:"向掌柜打听账本",kind:"probe",tradeoff:"能问出线索"},
      {text:"把账本拍在桌上逼掌柜改口",kind:"risk",tradeoff:"能逼出真话"},
      {text:"先去渡口问末班船",kind:"wait",tradeoff:"先保住退路"}
    ]};
    assert.match(choiceSetIssue(noCost),/代价或风险/);
    // 两种性质就放行，不强制凑满三种
    const twoKinds={ending:false,choices:[
      {text:"向掌柜打听账本",kind:"probe",cost:"欠一个人情"},
      {text:"问伙计账本在哪",kind:"probe",tradeoff:"能问出线索"},
      {text:"把账本拍在桌上逼掌柜改口",kind:"risk",tradeoff:"能逼出真话"}
    ]};
    assert.equal(choiceSetIssue(twoKinds),null);
    // 未标 kind 时按措辞推断，不整幕重写
    const inferred={ending:false,choices:[
      {text:"向掌柜打听账本",tradeoff:"能问出线索",cost:"欠一个人情"},
      {text:"把账本拍在桌上逼掌柜改口",tradeoff:"能逼出真话"},
      {text:"先去渡口问末班船",tradeoff:"先保住退路"}
    ]};
    assert.equal(choiceSetIssue(inferred),null);
    const good={ending:false,choices:[
      {text:"向掌柜打听账本",kind:"probe",tradeoff:"能问出线索",cost:"欠掌柜一个人情"},
      {text:"把账本拍在桌上逼掌柜改口",kind:"risk",tradeoff:"能逼出真话",cost:"得罪掌柜"},
      {text:"先去渡口问末班船",kind:"wait",tradeoff:"先保住退路",cost:"错过今晚对账"}
    ]};
    assert.equal(choiceSetIssue(good),null);
    // 只有两条合理路时不强制凑满三种
    const two={ending:false,choices:[{text:"向掌柜打听账本"},{text:"整理随身物品"}]};
    assert.equal(choiceSetIssue(two),null);
    assert.equal(choiceSetIssue({ending:true,choices:sameKind.choices}),null);
  });
  await check("解析选项的 kind 与 cost，非法 kind 不保留",async()=>{
    const parsed=readScene(JSON.stringify({narration:"雨停了。",beats:[{who:"掌柜",text:"坐。"}],
      choices:[
        {text:"向掌柜打听账本",kind:"probe",cost:"欠一个人情"},
        {text:"把借据拍在桌上",kind:"RISK",cost:"得罪掌柜"},
        {text:"先去渡口",kind:"wait"},
        {text:"再看看",kind:"unknown"}
      ],environment:{elapsedMinutes:2}}));
    assert.equal(parsed.choices[0].kind,"probe");
    assert.equal(parsed.choices[0].cost,"欠一个人情");
    assert.equal(parsed.choices[1].kind,"risk");
    assert.equal(parsed.choices[2].kind,"wait");
    assert.equal(parsed.choices[3].kind,undefined);
  });
  await check("三个选项同质时自动重写一次",async()=>{
    const narr="掌柜把账本压在灯下，窗外的雨还没停，门边的渡工正准备出门，伙计蹲在灶台边添柴。"
      +"屋里一时只剩雨声和柴火的噼啪声，谁也没先开口。柜台上那只旧算盘缺了两颗珠子，掌柜用手指拨了一下，又把账本往你这边推了推。"
      +"他抬眼看你，像是在等你先说明来意，渡工把斗笠上的水甩了甩，脚步却没有动。";
    const state=fresh({present:["掌柜"],cast:[{name:"掌柜"}],choices:[]});
    const bad=scene({narration:narr,choices:[
      {text:"向掌柜打听账本",kind:"probe",cost:"欠一个人情"},
      {text:"向伙计打听账本",kind:"probe",tradeoff:"可能问不出"},
      {text:"向船工打听账本",kind:"probe",tradeoff:"可能错过船"}
    ]});
    const good=scene({narration:narr,choices:[
      {text:"向掌柜打听账本",kind:"probe",cost:"欠一个人情"},
      {text:"把账本拍在桌上逼掌柜改口",kind:"risk",cost:"得罪掌柜"},
      {text:"先去渡口问末班船",kind:"wait",cost:"账目拖到明天"}
    ]});
    const turn=await run(state,[bad,good],action("我盯着账本看。"));
    assert.equal(turn.error,undefined);
    assert.equal(turn.attempts,2);
    assert.deepEqual(S.choices.map(c=>c.kind),["probe","risk","wait"]);
    assert.ok((S.turnStats||[]).at(-1).retryReasons?.some(r=>/性质完全一样/.test(r.detail))
      || window.__turnRetryLog?.some(r=>/性质完全一样/.test(r.detail)));
  });
  await check("同性质但做法不同的三个选项不再退回重写",async()=>{
    const distinct=scene({choices:[
      {text:"照实告诉掌柜货单的事",kind:"probe",cost:"被怀疑"},
      {text:"反问掌柜‘陈记’是什么来头",kind:"probe",cost:"惹他不快"},
      {text:"下船去找老陈问清楚",kind:"probe",cost:"箱货脱手"}
    ]});
    assert.equal(choiceSetIssue(distinct),null);
    const similar=scene({choices:[
      {text:"向掌柜打听账本",kind:"probe",cost:"欠一个人情"},
      {text:"向伙计打听账本",kind:"probe",cost:"可能问不出"},
      {text:"向船工打听账本",kind:"probe",cost:"可能错过船"}
    ]});
    assert.match(choiceSetIssue(similar),/性质完全一样/);
  });
  await check("三种性质齐全时仍只要求两种，避免多一次重写",async()=>{
    const narr="掌柜把账本压在灯下，窗外的雨还没停，门边的渡工正准备出门，伙计蹲在灶台边添柴。"
      +"屋里一时只剩雨声和柴火的噼啪声，谁也没先开口。柜台上那只旧算盘缺了两颗珠子，掌柜用手指拨了一下，又把账本往你这边推了推。"
      +"他抬眼看你，像是在等你先说明来意，渡工把斗笠上的水甩了甩，脚步却没有动。";
    const state=fresh({present:["掌柜"],cast:[{name:"掌柜"}],choices:[]});
    const reply=scene({narration:narr,choices:[
      {text:"向掌柜打听账本",kind:"probe",cost:"欠一个人情"},
      {text:"问伙计账本在哪",kind:"probe",tradeoff:"可能问不出"},
      {text:"把账本拍在桌上逼掌柜改口",kind:"risk",cost:"得罪掌柜"}
    ]});
    const turn=await run(state,reply,action("我盯着账本看。"));
    assert.equal(turn.error,undefined);
    assert.equal(turn.attempts,1);
  });
  await check("等待类选项会推进时间并让 NPC 自行行动",async()=>{
    const narr="掌柜把账本压在灯下，窗外的雨还没停，门边的渡工正准备出门，伙计蹲在灶台边添柴。"
      +"屋里一时只剩雨声和柴火的噼啪声，谁也没先开口。柜台上那只旧算盘缺了两颗珠子，掌柜用手指拨了一下，又把账本往你这边推了推。"
      +"他抬眼看你，像是在等你先说明来意，渡工把斗笠上的水甩了甩，脚步却没有动。";
    const state=fresh({present:["掌柜"],cast:[{name:"掌柜"}],choices:[]});
    const turn=await run(state,scene({narration:narr,environment:{elapsedMinutes:2},
      beats:[{who:"掌柜",kind:"action",text:"把账本收进柜里，起身去后堂交代伙计。"}],
      advance:"掌柜趁你等着，先去后堂交代伙计。"}),
      {text:"先在柜台边等着，看看掌柜忙什么。",kind:"wait"});
    assert.equal(turn.error,undefined);
    assert.ok(turn.minutes>=15);
    assert.ok(turn.messages.some(m=>/【玩家选择等待/.test(m.content)));
    const pace=dailyPaceFor(fresh({present:["掌柜"]}),{text:"先在柜台边等着。",kind:"wait",idle:false},false);
    assert.equal(pace.maxMinutes,60);
    assert.match(pace.prompt,/等待的后果/);
  });
  await check("到期后果不再强制整幕完整规则，优惠/技能/期限仍强制",async()=>{
    setStoryDetailFull(false);
    const st=fresh({turn:10,consequences:[{status:"pending",due:11,fact:"某件事将在下一幕到期"}]});
    assert.equal(requiresFullTurnContext(st,{text:"继续聊两句"}),false);
    assert.equal(requiresFullTurnContext(st,{text:"谈谈价钱",offerId:"offer-1"}),true);
    assert.equal(requiresFullTurnContext(st,{text:"用潜行过去",skill:"潜行"}),true);
    assert.equal(requiresFullTurnContext({...st,plot:{goal:"离开",conflict:"打烊前必须走",next:"动身"}},{text:"等一等"}),true);
  });
  await check("clockCheck 会解析并与环境时钟对照",async()=>{
    assert.equal(parseClockText("21:30"),21*60+30);
    assert.equal(parseClockText("9点5分"),9*60+5);
    assert.equal(parseClockText("9点"),9*60);
    assert.equal(parseClockText("不是时间"),null);
    const st=fresh({minute:690});
    assert.match(clockCheckMismatch({clockCheck:"21:30"},{minute:690},st),/clockCheck/);
    assert.equal(clockCheckMismatch({clockCheck:"11:35"},{minute:695},st),"");
    assert.equal(clockCheckMismatch({clockCheck:""},{minute:690},st),"");
    const parsed=readScene(JSON.stringify({narration:"日头还亮着，渡口有人走动。",clockCheck:"11:18",
      plot:{goal:"守住船",conflict:"有人靠近",next:"看住船头"},
      choices:[{text:"看向堤面",kind:"probe",cost:"分神"},{text:"叫醒老陈",kind:"wait",cost:"耽搁"}]}));
    assert.equal(parsed.clockCheck,"11:18");
    assert.match(buildSystemPrompt(fresh({}),false),/clockCheck/);
  });
  await check("模型回填的 clockCheck 与环境时钟不一致时会改写",async()=>{
    const narr="日头挂在堤上，河面泛着白光。你把马灯往船头挪了挪，风从河面上压下来，吹得灯芯直晃，船帮外的绳子也被水带得一下一下地敲着木板。";
    const beats=[
      {who:"老陈",kind:"say",text:"这会儿还早，船头那盏灯先别点。真有动静先喊我，别一个人往水里探手，这条河不认人。"},
      {who:"你",kind:"action",text:"应了一声，把灯芯拧小，背靠船舱坐下，眼睛盯着堤上的暗处。"}
    ];
    const reply=clock=>scene({narration:narr,beats,clockCheck:clock,
      plot:{goal:"守住船",conflict:"堤上有人走动",next:"盯住堤面"},choices:[
        {text:"伏在船帮边看水里",kind:"risk",cost:"可能暴露"},
        {text:"叫醒老陈",kind:"wait",cost:"耽搁片刻"}
      ],environment:{elapsedMinutes:5}});
    const state=fresh({genre:"日常",dailyPace:"slow",minute:673,place:"临河镇·河下渡口"});
    const turn=await run(state,[reply("21:30"),reply("11:18")],{text:"我坐在船头守着。",kind:"risk"});
    assert.equal(turn.error,undefined);
    assert.equal(turn.attempts,2);
    assert.equal(turn.minutes,5);
    assert.ok((S.turnStats||[]).at(-1)?.retryReasons?.some(r=>r.kind==="clock-check"));
  });
  await check("纯对话选项不再强制 consequence 重写，动作选项仍要求结果",async()=>{
    const speech=dailyPaceFor(fresh({}),{text:"照实说：我只是替人押船",tradeoff:"被怀疑"},false);
    assert.equal(speech.expectOutcome,false);
    const waitPace=dailyPaceFor(fresh({}),{text:"留下守着箱，等老陈出来",tradeoff:"耗时间"},false);
    assert.equal(waitPace.expectOutcome,false);
    const actionPace=dailyPaceFor(fresh({}),{text:"把箱子搬到舱里",tradeoff:"费体力"},false);
    assert.equal(actionPace.expectOutcome,true);
  });
  await check("类型开场约束会拦住日常命案与恋爱旧案",async()=>{
    const daily=fresh({genre:"日常",turn:0});
    assert.match(openingGenreIssue({narration:"酒馆里很安静，桌上压着一张纸，写着死者的名字。",chapter:{goal:"弄清死者名字"},choices:[{text:"问掌柜"}]},daily),/日常开场不能/);
    assert.equal(openingGenreIssue({narration:"雨落在窗上，掌柜端来热茶，邻居在桌边闲聊。",chapter:{goal:"把空房收拾出来"},choices:[{text:"请邻居喝茶"}]},daily),"");
    const romance=fresh({genre:"恋爱",turn:0});
    assert.match(openingGenreIssue({narration:"他追查十年前的旧案。",chapter:{goal:"找到凶手"},choices:[{text:"去问柳七"}]},romance),/恋爱开场必须/);
    assert.equal(openingGenreIssue({narration:"她抬眼看他，目光停了一瞬，心跳有点快，像一次重逢。",chapter:{goal:"弄清她为什么回来"},choices:[{text:"问她这些年过得如何"}]},romance),"");
    assert.match(openingGenreIssue({narration:"他抬眼，目光落在她身上，两人靠得很近。",chapter:{goal:"接下东堤守夜的差事，站稳脚跟"},choices:[{text:"应下差事"}]},romance),/恋爱开场必须/);
    assert.match(openingGenreIssue({narration:"酒馆里很安静，桌上摆着热茶，掌柜在擦杯子。",chapter:{goal:"弄清沈青禾这桩送货买卖的底细"},choices:[{text:"接下送货的活"}]},daily),/日常开场不要/);
    assert.match(openingGenreIssue({narration:"酒馆里很安静，桌上摆着热茶，掌柜在擦杯子。",chapter:{goal:"替病着的母亲送还三十文，再找一份浆洗活计"},choices:[{text:"去问掌柜"}]},daily),/日常开场不要/);
    const notOpening=fresh({genre:"日常",turn:1});
    assert.equal(openingGenreIssue({narration:"死者",chapter:{goal:"死者"}},notOpening),"");
  });
  await check("类型开场提示只在第一幕出现",async()=>{
    assert.match(buildSystemPrompt(fresh({genre:"日常",turn:0}),false),/【类型开场】/);
    assert.doesNotMatch(buildSystemPrompt(fresh({genre:"日常",turn:1}),false),/【类型开场】/);
  });
  await check("类型开场提示会出现在动作前的规则里",async()=>{
    const state=fresh({genre:"恋爱",turn:0});
    const reply=scene({
      narration:"她抬眼看他，目光停了一瞬，心跳有点快，像一次重逢。她把杯子往他面前推了推，问他这些年到底去了哪里。",
      beats:[{who:"她",kind:"say",text:"你回来得正好，我还以为这辈子都见不到你了。"},{who:"她",kind:"action",text:"指尖在杯沿停了一下，又慢慢收回去。"}],
      chapter:{title:"重逢",goal:"弄清她为什么回来",stakes:"问不清就又要错过",next:"问她这些年怎么过",phase:"setup"},
      choices:[{text:"问她这些年过得如何",kind:"probe",cost:"可能触到旧伤"},{text:"先坐下陪她把茶喝完",kind:"wait",cost:"错过追问的时机"}],
      environment:{elapsedMinutes:5}
    });
    const turn=await run(state,reply);
    assert.ok(turn.messages.some(m=>/chapter\.goal 必须写成关系目标/.test(String(m.content||""))));
  });
  await check("长期篇章会按幕数提醒推进，旧线索按幕数过期",async()=>{
    const base=fresh({minute:600,turn:14});
    base.chapter={title:"旧木匣",goal:"护住木匣",stakes:"丢了要赔",next:"等人",phase:"complication",startedTurn:2,startedMinute:480,titleMinute:480};
    assert.match(chapterLoopPrompt(base).content,/开启新篇章/);
    const mid=fresh({minute:600,turn:10});
    mid.chapter={...base.chapter,startedTurn:2};
    assert.match(chapterLoopPrompt(mid).content,/主目标还没有结果/);
    const aged=fresh({minute:730,turn:5});
    aged.chapter={...base.chapter,startedTurn:4,startedMinute:480};
    assert.match(chapterLoopPrompt(aged).content,/开启新篇章/);
    const loopState=fresh({minute:600,turn:20,openLoops:[{id:"old",text:"旧线索",kind:"threat",createdTurn:5,createdMinute:480}]});
    loopState.chapter={title:"新篇",goal:"护住木匣",stakes:"x",next:"y",phase:"setup",startedTurn:18,startedMinute:600,titleMinute:600};
    assert.match(chapterLoopPrompt(loopState).content,/loopsDone/);
  });
  await check("篇章拖过 12 幕仍不推进时会硬提醒",async()=>{
    const mk=()=>{
      const st=fresh({turn:14});
      st.chapter={title:"旧案",goal:"查清旧案",stakes:"x",next:"y",phase:"complication",startedTurn:2,startedMinute:480,titleMinute:480};
      return st;
    };
    const same={narration:"他继续问。",chapter:{title:"旧案",phase:"complication"},choices:[{text:"继续问"}]};
    assert.match(chapterStallIssue(same,mk()),/必须/);
    assert.equal(chapterStallIssue({...same,chapter:{title:"新篇",goal:"新目标",phase:"setup"}},mk()),"");
    assert.equal(chapterStallIssue({...same,chapter:{title:"旧案",phase:"reversal"}},mk()),"");
    const cooled=mk(); cooled.chapter.stallNudgeTurn=14;
    assert.equal(chapterStallIssue(same,cooled),"");
  });
  await check("过旧的未了事项会被硬提醒收回",async()=>{
    const mk=()=>fresh({turn:15,minute:600,openLoops:[{id:"old",text:"旧线索",kind:"threat",createdTurn:3,createdMinute:480}]});
    assert.match(loopStallIssue({loopsDone:[]},mk()),/loopsDone/);
    assert.equal(loopStallIssue({loopsDone:["old"]},mk()),"");
    const promiseState=fresh({turn:15,minute:600,openLoops:[{id:"p",text:"承诺",kind:"promise",playerPromise:{who:"甲",action:"还钱"}}]});
    assert.equal(loopStallIssue({loopsDone:[]},promiseState),"");
    const cooled=mk(); cooled.loopStallNudgeTurn=15;
    assert.equal(loopStallIssue({loopsDone:[]},cooled),"");
  });
  await check("过旧线索未收回时会重写一次并允许 loopsDone 收回",async()=>{
    const state=fresh({turn:15,minute:600,openLoops:[{id:"old",text:"旧线索",kind:"threat",createdTurn:3,createdMinute:480}]});
    const beats=[
      {who:"掌柜",kind:"say",text:"这事拖得太久了，今晚必须有个说法。你要是还拿不定主意，我就自己去找陈九问清楚，出了事你别怪我没提醒你。"},
      {who:"你",kind:"action",text:"你点头，把桌上的纸条折好收进袖里，又把账本推回掌柜手边，示意他先别急，等你把最后一处对一遍。"},
      {who:"掌柜",kind:"action",text:"把灯芯拨亮，坐回柜台后，等你的答复。"}
    ];
    const base={narration:"掌柜把账本合上，屋外的雨还在下。你把刚才听到的话在心里过了一遍，决定先把最要紧的那条线弄清楚。",
      beats,plot:{goal:"查清旧线索",conflict:"时间拖得久",next:"继续问"},choices:[
        {text:"继续追问掌柜",kind:"probe",cost:"耗时间"},
        {text:"先去后院看看",kind:"risk",cost:"可能惊动别人"}
      ],environment:{elapsedMinutes:5}};
    const turn=await run(state,[scene(base),scene({...base,loopsDone:["old"]})],action("我把纸条收好，继续问。"));
    assert.equal(turn.error,undefined);
    assert.equal(turn.attempts,2);
    assert.ok((S.turnStats||[]).at(-1)?.retryReasons?.some(r=>r.kind==="loop-stall"));
    assert.ok(!(S.openLoops||[]).some(l=>l.id==="old"));
    assert.ok((S.loopHistory||[]).some(l=>l.id==="old"));
  });
  await check("每幕动作前都有 JSON 输出硬提醒",async()=>{
    const state=fresh({turn:5});
    const turn=await run(state,scene({narration:"掌柜把账本合上，屋外的雨还在下。你把刚才听到的话在心里过了一遍，决定先把最要紧的那条线弄清楚。"}),action("我继续问。"));
    assert.ok(turn.messages.some(m=>/【输出格式】/.test(String(m.content||""))));
  });
  await check("模型漏写 kind 时会按措辞补齐",async()=>{
    const state=fresh({turn:5});
    const reply=scene({narration:"掌柜把账本压在灯下，屋外的雨还没停。他把账本往你这边推了推，抬眼看你，等你先说明来意。",
      choices:[{text:"向掌柜打听账本",cost:"欠一个人情"},{text:"把账本拍在桌上逼他改口",cost:"得罪掌柜"}],
      environment:{elapsedMinutes:5}});
    await run(state,reply,action("我盯着账本看。"));
    assert.deepEqual(S.choices.map(c=>c.kind),["probe","risk"]);
  });
  await check("选定的原文起点不会被模型的进度估计拉回开头",async()=>{
    const full="甲".repeat(10000);
    const state={world:full,worldWindow:5000,turn:1,worldSummary:"测试"};
    assert.equal(advanceWorldWindow(state,2,10),4800);
    assert.equal(advanceWorldWindow(state,2,55),5500);
    assert.equal(advanceWorldWindow(state,2,100),6500);
    assert.equal(advanceWorldWindow(state,2),5000);
    assert.equal(advanceWorldWindow({...state,turn:0},1,10),5000);
    assert.ok(worldWindowText({...state,turn:1},true).includes("【进入点：从这里开始】"));
  });
  await check("导入文件会自动识别 UTF-8 与 GBK 编码",async()=>{
    const utf8=new TextEncoder().encode("你好，世界").buffer;
    assert.equal(decodeFileBuffer(utf8),"你好，世界");
    const gbk=Uint8Array.from([0xC4,0xE3,0xBA,0xC3,0xA3,0xAC,0xCA,0xC0,0xBD,0xE7]).buffer;
    assert.equal(decodeFileBuffer(gbk),"你好，世界");
    const bom=Uint8Array.from([0xEF,0xBB,0xBF,0x41]).buffer;
    assert.equal(decodeFileBuffer(bom),"A");
  });
  await check("上传小说会按章回标题生成进入位置",async()=>{
    const nl=String.fromCharCode(10);
    const text=["第一章 初见","内容一","","第二章 再会","内容二","","第九章此刻正文和章名粘在一起，这一行很长，不能整段当成章名。","内容三"].join(nl);
    const chapters=detectChapters(text);
    assert.equal(chapters.length,3);
    assert.deepEqual(chapters.map(c=>c.title),["第一章 初见","第二章 再会","第九章"]);
    assert.ok(chapters[0].offset===0&&chapters[1].offset>0&&chapters[2].offset>chapters[1].offset);
    const numbered=detectChapters(["1","甲","2","乙","3","丙","4","丁","5","戊"].join(nl));
    assert.equal(numbered.length,5);
    assert.equal(numbered[4].title,"第5章");
    assert.equal(detectChapters(["年份 1980","1980","1981","1980","1981","1980"].join(nl)).length,0);
  });
  await check("导入别名会清掉描述性称呼和别人的姓名",async()=>{
    const cleaned=importCleanAliases(["刘勇","小吴","你小子","袁景碧（树叶题字中）","远景","爆丸小子","老王"],"袁景");
    assert.deepEqual(cleaned.sort(),["爆丸小子","远景"].sort());
    assert.deepEqual(importCleanAliases(["王子丹","子丹"],"子弹").sort(),["子丹","王子丹"].sort());
    assert.deepEqual(importCleanAliases(["陈辉","老陈"],"老陈"),["陈辉"]);
  });
  await check("故事年份按原文时代推断，不默认使用当前年份",async()=>{
    assert.equal(defaultStartDate({genre:"都市",worldSummary:"故事发生在2005年春天",world:""}).year,2005);
    assert.equal(defaultStartDate({genre:"都市",worldSummary:"2000年代中国南方小城",world:""}).year,2005);
    assert.equal(defaultStartDate({genre:"都市",worldSummary:"",world:"他掏出一部诺基亚手机，桌上放着录像机和录音笔。"}).year,2006);
    assert.equal(defaultStartDate({genre:"都市",worldSummary:"",world:"微信、扫码、外卖和高铁都很方便。"}).year,2020);
    assert.ok(defaultStartDate({genre:"古代",worldSummary:"江湖门派",world:""}).year<2000);
    assert.ok(defaultStartDate({genre:"",worldSummary:"《红楼梦》以贾府由盛而衰的家族史为主线",world:""}).year<2000);
    assert.ok(defaultStartDate({genre:"科幻",worldSummary:"面壁计划与黑暗森林威慑",world:""}).year>2100);
    const state={genre:"都市",worldSummary:"2000年代",environment:{minute:null}};
    const env=advanceEnvironment(state.environment,{datetime:{year:2026,month:3,day:2,hour:8,minute:0,second:0},elapsedMinutes:0},false,state);
    assert.equal(env.startDate.year,2005);
    assert.equal(env.startDate.month,3);
    const meta=normalizeStoryEra({era:"2000年代中国南方",startYear:2026},"");
    assert.equal(meta.startYear,2005);
    assert.equal(storyBibleForState({summary:"x",era:"2000年代",startYear:2005},0).startYear,2005);
  });
  await check("同一人优先用完整姓名做角色卡",async()=>{
    const list=[
      {name:"王致远",age:26,identity:"打工的年轻男子",aliases:["致远","小王"]},
      {name:"致远",age:26,identity:"老陈的租客"},
      {name:"小王",age:26,identity:"水果店兼职店员"}
    ];
    const text="小王在店里忙，大家都叫小王。";
    const out=normalizeImportedCharacters(list,text,"",{windowStart:0});
    assert.equal(out.length,1);
    assert.equal(out[0].name,"王致远");
    const fixed=applyImportCharacterFix(list,[{name:"小王",aliases:["致远","王致远"],age:26}],0,text);
    assert.equal(fixed.length,1);
    assert.equal(fixed[0].name,"王致远");
    const bullet=applyImportCharacterFix([
      {name:"子弹",age:23,identity:"袁景的同学"},
      {name:"王子丹",age:23,identity:"袁景的同学"}
    ],[{name:"子弹",aliases:["王子丹"],age:23}],0,"子弹和王子丹是同一个人");
    assert.equal(bullet[0].name,"子弹");
  });
  await check("全书时间轴年龄按位置取样且不回退",async()=>{
    assert.deepEqual(normalizeTimelineAges([23,22,30,29,null]),[23,23,30,30,undefined]);
    const chars=[{name:"王远",age:22},{name:"陈岩",age:48}];
    applyTimelineAges(chars,[{name:"王远",ages:[22,24,26,28,30]},{name:"陈岩",ages:[48,48,49,50,52]}],100000);
    assert.equal(chars[0].ageSamples.length,5);
    assert.equal(importAgeAt([chars[0]],50000,22),26);
    assert.equal(importAgeAt([chars[0]],99000,22),30);
  });
  await check("导入小说会合并同一人的别名与称呼",async()=>{
    const list=[
      {name:"王致远",age:26,identity:"外地来此打工的年轻男子，老陈的恋人兼店员"},
      {name:"致远",age:27,identity:"老陈的租客与暧昧对象，后成为其爱人"},
      {name:"老陈",age:48,identity:"中年水果店老板，独生子，无子嗣，王致远的恋人"},
      {name:"陈辉",age:61,identity:"水果店老板，离异无子，老陈"},
      {name:"老王",age:57,identity:"水果店熟客，独居老年男子"},
      {name:"老陈母亲",age:75,identity:"老陈的母亲，盼孙心切"},
      {name:"陈莹",age:30,identity:"老陈堂哥的女儿，老陈的侄女"},
      {name:"陈莹父亲",age:58,identity:"老陈的堂哥，陈莹的父亲"},
      {name:"李涛",age:25,identity:"王致远的网友，约他参加聚会",aliases:["涛哥"]}
    ];
    const text="老陈把水果摊收了，致远帮他搬箱子。老王在门口看着。";
    const out=normalizeImportedCharacters(list,text,"",{windowStart:0});
    assert.equal(out.length,7);
    const wang=out.find(c=>c.aliases?.includes("王致远")||c.name==="王致远");
    assert.ok(wang&&wang.age===27);
    assert.ok(wang.aliases.includes("王致远")||wang.name==="王致远");
    assert.ok(!(wang.aliases||[]).includes("老王"));
    const chen=out.find(c=>c.name==="老陈"||c.aliases?.includes("老陈"));
    assert.ok(chen&&chen.age===48,"年龄不应沿用后文的 61 岁");
    assert.ok(out.some(c=>c.name==="老王"));
    assert.ok(out.some(c=>c.name==="老陈母亲"));
    assert.ok(out.some(c=>c.name==="陈莹"));
    assert.ok(out.some(c=>c.name==="陈莹父亲"));
    const li=out.find(c=>c.name==="李涛");
    assert.ok(li&&li.aliases.includes("涛哥"));
  });
  await check("导入小说的年龄按起点取对应阶段",async()=>{
    const chars=[{name:"致远",age:27,ageSamples:[{at:0,age:27},{at:80000,age:60}]}];
    assert.equal(importAgeAt(chars,1000),27);
    assert.equal(importAgeAt(chars,50000),27);
    assert.equal(importAgeAt(chars,90000),60);
    assert.equal(scanAgeFromText("致远今年35岁，刚从厂里回来。",["致远"]),35);
    assert.equal(scanAgeFromText("那个40岁的致远还在忙。",["致远"]),40);
  });
  await check("人物校对会改用起点附近真正使用的称呼",async()=>{
    const list=[{name:"陈辉",age:48,identity:"水果店老板"},{name:"老陈",age:48,identity:"水果店老板"}];
    const text=("老陈把水果摊收了，老陈喊致远搬箱子。"+ "老陈又去进货。").repeat(2);
    const fixed=applyImportCharacterFix(list,[{name:"陈辉",aliases:["老陈"],age:48}],0,text);
    assert.equal(fixed.length,1);
    assert.equal(fixed[0].name,"老陈");
    assert.deepEqual(fixed[0].aliases,["陈辉"]);
  });
  await check("模型把已合并的别名又单列时不会产生重复人物",async()=>{
    const list=[
      {name:"王致远",age:26,identity:"打工的年轻男子，老陈的恋人"},
      {name:"致远",age:26,identity:"老陈的租客，后成为爱人"},
      {name:"小王",age:26,identity:"水果店兼职店员，租住老陈家"}
    ];
    const text="王致远在水果店帮忙，致远喊老陈，小王也在。";
    const fixed=applyImportCharacterFix(list,[
      {name:"王致远",aliases:["致远","小王"],age:26},
      {name:"小王",age:26}
    ],0,text);
    assert.equal(fixed.length,1);
    assert.equal(fixed[0].name,"王致远");
    assert.ok(fixed[0].aliases.includes("小王")&&fixed[0].aliases.includes("致远"));
  });
  await check("规则要求每个选项写 kind 和代价",async()=>{
    assert.match(buildSystemPrompt(fresh({}),false),/每个选项必须写 kind/);
  });
  await check("界面主题可切换并持久化，未知主题回退默认",async()=>{
    assert.ok(THEMES.length>=4);
    assert.equal(themeById("nope").id,"tavern");
    applyTheme("moon");
    assert.equal(currentTheme(),"moon");
    assert.equal(localStorage.getItem("tavern_theme_v1"),"moon");
    S=fresh({});
    showSettings();
    assert.match(element.innerHTML,/id="theme-moon"/);
    assert.match(element.innerHTML,/id="theme-forest"/);
    assert.match(element.innerHTML,/class="theme-btn active"|theme-btn active/);
    applyTheme("tavern");
    assert.equal(currentTheme(),"tavern");
  });
  await check("旅途背景键会进入备份并在缺图时移除",async()=>{
    const state={backgroundKey:"background:w1",avatarKey:"avatar:1",sceneImageKey:"scene:1",cast:[],log:[]};
    assert.deepEqual(backupImageKeys(state),["avatar:1","scene:1","background:w1"]);
    removeMissingBackupImages([state],{});
    assert.equal(state.backgroundKey,undefined);
    const kept={backgroundKey:"background:w1",cast:[],log:[]};
    removeMissingBackupImages([kept],{"background:w1":"data:image/jpeg;base64,AA=="});
    assert.equal(kept.backgroundKey,"background:w1");
  });
  await check("Qwen 剧情图工作流会接上角色参考图",()=>{
    const graph = QwenWorkflow.create("p","n","scene",1,{...QwenWorkflow.defaults,useLora:false},["a.jpg","b.jpg"]);
    assert.deepEqual(graph["4"].inputs.images,{image_1:["ref1",0],image_2:["ref2",0]});
    assert.deepEqual(graph["4"].inputs.vae,["3",0]);
    assert.equal(graph["ref1"].inputs.image,"a.jpg");
    assert.equal(graph["ref2"].inputs.image,"b.jpg");
    const plain = QwenWorkflow.create("p","n","scene",1,{...QwenWorkflow.defaults,useLora:false});
    assert.equal(plain["4"].inputs.images,undefined);
  });
  await check("单人场景只画主角，背景避开店面招牌",()=>{
    S=fresh({worldName:"体面",genre:"都市",present:[]});
    assert.match(scenePeopleClause(),/protagonist alone/);
    assert.match(backgroundSettingHint("顾帆家小区楼下，车外","都市"),/no shops/);
    assert.match(backgroundSettingHint("河边村口",""),/rural landscape/);
    S=fresh({worldName:"盲证锁心",genre:"悬疑",minute:510,place:"临山街道盲人按摩店外"});
    S.environment.era="2000年代中国江州市";
    assert.match(backgroundSettingHint("临山街道盲人按摩店外","悬疑"),/urban commercial street/);
  });
  await check("背景图按实际时间和场景决定光线，不强制暗色",()=>{
    S=fresh({worldName:"体面",genre:"都市",scene:"小区楼下",minute:480,present:[]});
    const morning=journeyBackgroundPrompt("test");
    assert.match(morning,/Time of day: morning/);
    assert.match(morning,/soft morning daylight/);
    assert.ok(!/Time of day: night/.test(morning));
    S=fresh({worldName:"体面",genre:"都市",scene:"小区楼下",minute:1200,present:[]});
    const night=journeyBackgroundPrompt("test");
    assert.match(night,/Time of day: night/);
    assert.match(night,/street lights/);
    S=fresh({worldName:"江湖",genre:"古代",scene:"客栈",minute:1200,present:[]});
    assert.match(journeyBackgroundPrompt("test"),/warm lantern light/);
  });
  await check("场景图使用最新动作而不是旧场景摘要",()=>{
    S=fresh({worldName:"体面",genre:"都市",present:[],scene:"袁景坐上顾帆的车",place:"小区楼下"});
    S.log=[{t:"npc-action",who:"顾帆",text:"顾帆下车，转身往单元门走。"}];
    const prompt=finalizeScenePrompt("cinematic");
    assert.match(prompt,/current visible beat/);
    assert.ok(!/story moment: 袁景坐上顾帆的车/.test(prompt));
  });
  await check("通用工作流会替换提示词/种子/尺寸/参考图占位符",()=>{
    const graph = fillWorkflow({
      "1":{inputs:{seed:"{{seed}}",text:"{{prompt}}",steps:"{{steps}}",note:"seed {{seed}}"}},
      "2":{inputs:{image:"{{ref1}}"}}
    },{seed:42,prompt:"hello",steps:8,ref1:"a.png"});
    assert.equal(graph["1"].inputs.seed,42);
    assert.equal(graph["1"].inputs.text,"hello");
    assert.equal(graph["1"].inputs.steps,8);
    assert.equal(graph["1"].inputs.note,"seed 42");
    assert.equal(graph["2"].inputs.image,"a.png");
    const g = genericWorkflowGraph({mode:"generic",workflow:JSON.stringify({seed:"{{seed}}",text:"{{prompt}}",ref:"{{ref1}}"}),steps:8},"p","n","scene",7,["r1"]);
    assert.equal(g.seed,7);
    assert.equal(g.text,"p");
    assert.equal(g.ref,"r1");
    assert.equal(imageSupportsRefs({mode:"generic",workflow:"{{ref1}}"}),true);
    assert.equal(imageSupportsRefs({mode:"generic",workflow:"{}"}),false);
    assert.throws(()=>genericWorkflowGraph({mode:"generic",workflow:"{}"},"p","n","avatar",1,[]),/头像.*背景工作流/);
    const avatarGraph = genericWorkflowGraph({mode:"generic",workflowAvatar:JSON.stringify({seed:"{{seed}}"})},"p","n","avatar",7,[]);
    assert.equal(avatarGraph.seed,7);
    assert.throws(()=>genericWorkflowGraph({mode:"generic",workflowAvatar:JSON.stringify({image:"{{ref1}}"})},"p","n","avatar",1,[]),/不能包含/);
    assert.throws(()=>genericWorkflowGraph({mode:"generic",workflow:JSON.stringify({image:"{{ref1}}"})},"p","n","scene",1,[]),/需要参考图/);
    const fallback = genericWorkflowGraph({
      mode:"generic",
      workflow:JSON.stringify({image:"{{ref1}}"}),
      workflowAvatar:JSON.stringify({seed:"{{seed}}"})
    },"p","n","scene",9,[]);
    assert.equal(fallback.seed,9);
    assert.equal(fallback.image,undefined);
  });
  await check("生图预设可被占位符填充",()=>{
    for(const [key,preset] of Object.entries(IMAGE_WORKFLOW_PRESETS)){
      const filled = fillWorkflow(preset,{prompt:"p",negative:"n",seed:7,width:1024,height:704,steps:20,model:"my-model.safetensors"});
      const text = JSON.stringify(filled);
      assert.ok(text.includes("1024") && text.includes('"seed":7'), key+" 未正确填充");
      assert.ok(!text.includes("{{prompt}}") && !text.includes("{{seed}}"), key+" 占位符残留");
    }
  });
  await check("通用工作流检查器能识别占位符、加载器和输出节点",()=>{
    const info = inspectWorkflow(JSON.stringify({
      "1":{class_type:"CheckpointLoaderSimple",inputs:{ckpt_name:"{{model}}"}},
      "2":{class_type:"CLIPTextEncode",inputs:{text:"{{prompt}} {{negative}}"}},
      "3":{class_type:"SaveImage",inputs:{images:["2",0]}}
    }));
    assert.deepEqual(info.placeholders.sort(),["model","negative","prompt"]);
    assert.deepEqual(info.models,["ckpt_name: {{model}}"]);
    assert.deepEqual(info.outputs,["SaveImage"]);
  });
  await check("剧情参考图尊重玩家/角色开关和数量上限",async()=>{
    const oldCfg=imageCfg, oldGet=imageGet;
    try{
      imageCfg=()=>({refs:true,refLimit:2});
      imageGet=async()=>"data";
      S=fresh({avatarKey:"p",refImage:false,present:["A","B","C"],
        cast:[{name:"A",avatarKey:"a"},{name:"B",avatarKey:"b"},{name:"C",avatarKey:"c"}]});
      const refs=await sceneReferenceImages();
      assert.deepEqual(refs.map(r=>r.key),["a","b"]);
      S.refImage=true;
      S.cast[0].refImage=false;
      const refs2=await sceneReferenceImages();
      assert.deepEqual(refs2.map(r=>r.key),["p","b"]);
    }finally{ imageCfg=oldCfg; imageGet=oldGet; }
  });
  if(failures.length) throw new Error(failures.length+" 项失败，"+passed+" 项通过");
  console.log("全部通过 · "+passed+" 组");
})()
`,context,{filename:"runtime-systems"}).catch(error=>{
  console.error(error);
  process.exitCode=1;
});
