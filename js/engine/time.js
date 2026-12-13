"use strict";
/* ==================== 引擎 · 时间与天气 ==================== */
/* 故事时钟、日期推算、天气与地点档案；纯计算，不读写存档。 */

function weekdayCn(date){
  return ["周日","周一","周二","周三","周四","周五","周六"][date.getUTCDay()] || "";
}

function formatStoryTime(minute,state){
  if(!Number.isSafeInteger(minute) || minute<0) return "";
  const hour = String(Math.floor(minute/60)%24).padStart(2,"0");
  const rest = String(minute%60).padStart(2,"0");
  const weekday = state ? (" "+weekdayCn(addMinutes(dateFromParts(startDateOf(state)),minute))) : "";
  return "第 "+(Math.floor(minute/1440)+1)+" 天"+weekday+" "+hour+":"+rest;
}

function validDateParts(p){
  if(!p) return false;
  const [year,month,day] = [p.year,p.month,p.day].map(Number);
  if(![year,month,day].every(Number.isInteger) || year<1 || year>9999 || month<1 || month>12 || day<1 || day>31) return false;
  const date = dateFromParts({year,month,day});
  return date.getUTCMonth()===month-1 && date.getUTCDate()===day;
}

/* 故事年份优先按原文里的明确年份/时代词/器物判断，不能一律用系统当前年份。
   导入小说和内置书都会走这里；判断不出来时才回退到现代/古代等题材关键词。 */
const STORY_ERA_KEYWORDS = [
  [/清末|光绪|宣统|辛亥|晚清/, 1905],
  [/清代|清朝|康熙|雍正|乾隆|贾府|大观园|荣国府|宁国府/, 1740],
  [/明代|明朝|嘉靖|万历|崇祯/, 1600],
  [/宋代|宋朝|北宋|南宋|汴京|临安|梁山|宋江/, 1100],
  [/唐代|唐朝|长安|天宝|贞观|唐僧|取经/, 750],
  [/汉代|汉朝|东汉|西汉|三国|魏蜀吴|曹操|刘备|孙权/, 220],
  [/民国初|民国|军阀|抗战|抗日|日据/, 1931],
  [/解放前|内战/, 1946],
  [/五十年代|建国初|土改|公社|大跃进/, 1956],
  [/六十年代|文革|知青|上山下乡/, 1968],
  [/七十年代|改革开放|恢复高考/, 1978],
  [/八十年代/, 1985],
  [/九十年代|下岗|下海|万元户/, 1995],
  [/2000年代|两千年代|千禧|非典/, 2005],
  [/2010年代|一零年代/, 2015],
  [/2020年代|二零年代/, 2021]
];
function yearFromEraText(text){
  const t=String(text||"");
  const decade=t.match(/(18|19|20)(\d0)\s*年代/);
  if(decade) return Number(decade[1]+decade[2])+5;
  const direct=t.match(/(?:18|19|20)\d{2}\s*年(?!代)/);
  if(direct){
    const y=Number(direct[0].replace(/\D/g,""));
    if(y>=1000&&y<=2200) return y;
  }
  for(const [re,year] of STORY_ERA_KEYWORDS) if(re.test(t)) return year;
  return null;
}
function explicitYearFromText(text){
  const t=String(text||"");
  const opening=t.slice(0,4000);
  const years=(opening.match(/(?:18|19|20)\d{2}\s*年(?!代)/g)||[])
    .map(s=>Number(s.replace(/\D/g,""))).filter(y=>y>=1800&&y<=2200);
  if(years.length) return Math.min(...years);
  const all=(t.match(/(?:18|19|20)\d{2}\s*年(?!代)/g)||[])
    .map(s=>Number(s.replace(/\D/g,""))).filter(y=>y>=1800&&y<=2200);
  return all.length?Math.min(...all):null;
}
function markerYearFromText(text){
  const t=String(text||"");
  const count=re=>(t.match(re)||[]).length;
  const modern=count(/微信|朋友圈|二维码|扫码|外卖|高铁|共享单车|滴滴|抖音|直播|健康码|核酸/g);
  const ten=count(/智能手机|短视频|移动支付|网购|网约车/g);
  const zero=count(/诺基亚|小灵通|网吧|QQ|非典|彩铃|博客|录像机|录音笔|翻盖手机/g);
  const nine=count(/传呼机|BP机|大哥大|录像厅|下岗|万元户|下海|磁带/g);
  const old=count(/粮票|供销社|生产队|知青|公社|露天电影/g);
  if(modern>=3) return 2020;
  if(ten>=2) return 2015;
  if(zero>=2) return 2006;
  if(nine>=2) return 1996;
  if(old>=3) return 1985;
  // 器物证据不足时才看时代词，避免把回忆里的「公社」当成故事开始年代
  return yearFromEraText(t);
}
function storyYearOf(state){
  const bible=state&&state.worldBible;
  const env=(state&&state.environment)||{};
  const text=[
    state&&state.worldSummary, env.era, env.background,
    bible&&bible.era, bible&&bible.background,
    String((state&&state.world)||"").slice(0,60000)
  ].filter(Boolean).join(" ");
  // 未来/星际题材不能被回忆里的抗战、文革年份拉回过去
  if(/黑暗森林|威慑纪元|掩体纪元|星环|曲率|光速飞船|太空舰队|外星舰队/.test(text)){
    return 2200 + (text.length % 60);
  }
  const explicit=explicitYearFromText(text);
  if(explicit) return explicit;
  const currentYear=new Date().getFullYear();
  const bibleYear=Number(bible&&bible.startYear);
  if(Number.isFinite(bibleYear)&&bibleYear>=1&&bibleYear<=2200&&bibleYear!==currentYear) return bibleYear;
  const marked=markerYearFromText(text);
  if(marked) return marked;
  if(Number.isFinite(bibleYear)&&bibleYear>=1&&bibleYear<=2200) return bibleYear;
  const envYear=Number(env.startYear);
  if(Number.isFinite(envYear)&&envYear>=1&&envYear<=2200&&envYear!==currentYear) return envYear;
  return null;
}

function defaultStartDate(state){
  const env = state && state.environment ? state.environment : {};
  const text = [state && state.genre,state && state.worldName,state && state.worldStart,state && state.worldSummary,
    env.era,env.background,state && state.worldBible && state.worldBible.era,
    String((state && state.world)||"").slice(0,4000)].filter(Boolean).join(" ");
  const h = weatherHash(text || String((state && state.worldName)||"tavern"));
  let year = storyYearOf(state);
  if(!year){
    if(/武侠|江湖|古代|王朝|镖局|门派|官府|修仙|仙侠|古风|架空|贾府|大观园|荣国府|宁国府|皇帝|王爷|太监|丫鬟|老爷|夫人|公子|小姐|银两|轿子|衙门|知县|知府|科举|乡试|会试|殿试|书院|梁山|宋江|曹操|刘备|孙权|唐僧|孙悟空|天庭|取经|三国|西游|水浒/.test(text)) year = 1024 + (h % 160);
    else if(/民国|近代|军阀/.test(text)) year = 1912 + (h % 38);
    else if(/末日|废土|灾变/.test(text)) year = 2070 + (h % 40);
    else if(/科幻|未来|星际|赛博|太空|飞船/.test(text)) year = 2180 + (h % 120);
    else if(/奇幻|魔法|精灵|巨龙|王国|骑士/.test(text)) year = 1200 + (h % 300);
    else year = new Date().getFullYear();
  }
  const month = 1 + (h % 12);
  const day = 1 + (Math.floor(h/12) % 28);
  return {year,month,day,hour:0,minute:0,second:0};
}

function dateFromParts(p){
  const date = new Date(0);
  date.setUTCFullYear(Number(p.year),Number(p.month)-1,Number(p.day));
  date.setUTCHours(Number(p.hour||0),Number(p.minute||0),Number(p.second||0),0);
  return date;
}

function addMinutes(date,min){ return new Date(date.getTime()+(Number(min)||0)*60000); }

function startDateOf(state){
  const d = state && state.environment && state.environment.startDate;
  return validDateParts(d) ? d : defaultStartDate(state);
}

function clockNow(state){
  const e = (state && state.environment) || {};
  const base = dateFromParts(startDateOf(state));
  const d = addMinutes(base, Number.isFinite(e.minute) ? e.minute : 8*60);
  if(Number.isFinite(e.second)) d.setUTCSeconds(d.getUTCSeconds() + clamp(Math.round(e.second),0,59));
  return d;
}

function formatDateParts(p, withTime=true){
  if(!validDateParts(p)) return "";
  const pad = n=>String(n).padStart(2,"0");
  const date = p.year+"-"+pad(p.month)+"-"+pad(p.day);
  return withTime ? date+" "+pad(p.hour||0)+":"+pad(p.minute||0)+":"+pad(p.second||0) : date;
}

function formatClock(state){
  const d = clockNow(state);
  return formatDateParts(partsFromDate(d))+" "+weekdayCn(d);
}

function partsFromDate(d){
  return {year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate(),hour:d.getUTCHours(),minute:d.getUTCMinutes(),second:d.getUTCSeconds()};
}

/* ==================== 时刻一致性 ==================== */
/* 模型常把旁白写成夜里，却只推进几分钟。这里只认「当下环境」的时辰词：
   「入夜前」「守到天黑」这类未来说法不计，避免把正常台词当成时间错位。 */
const NIGHT_WORDS = /天黑|入夜|夜色|深夜|半夜|掌灯/g;
function hasAmbientNight(text){
  const line = String(text||"");
  NIGHT_WORDS.lastIndex = 0;
  let match;
  while((match = NIGHT_WORDS.exec(line))){
    const before = line.slice(Math.max(0,match.index-2),match.index);
    const after = line.slice(match.index+match[0].length,match.index+match[0].length+3);
    if(/[到等熬赶趁守坐聊]/.test(before)) continue;
    if(/前|之前/.test(after)) continue;
    return true;
  }
  return false;
}
// 模型的暗示写法：不写「入夜」，只写灯亮、打更、月色、收摊。
// 单个词容易误伤（白天也能点灯），所以强词一个就认，弱词要两个以上同时出现。
function hasSoftNight(text){
  const line = String(text||"");
  if(/打更|更鼓|宵禁|月色|星光|夜市|一弯月/.test(line)) return true;
  const marks = new Set();
  for(const match of line.matchAll(/掌灯|点灯|灯火|灯(?:一盏盏|次第|都)?亮|月亮|收摊|关了店门|上门板/g)){
    marks.add(match[0]);
  }
  return marks.size>=2;
}
function hasAmbientDawn(text){
  const line = String(text||"");
  return /天刚亮|天蒙蒙亮|蒙蒙亮|清晨|一大早|日出东方|鸡叫|鸡鸣|晨光|晨雾|天色发白|东方泛白/.test(line)
    && !/等到天亮|守到天亮|熬到天亮|天亮前/.test(line);
}
function hasAmbientDusk(text){
  const line = String(text||"");
  return /日头偏西|夕阳|黄昏|傍晚|日落西山|晚霞|归巢|暮色/.test(line)
    && !/等到(?:傍晚|黄昏|日落)|赶在(?:傍晚|黄昏|日落)前|(?:傍晚|黄昏|日落)前/.test(line);
}
const NEXT_DAY_RE = /(?:到了|已是)第二天|第二天一早|第二天早上|次日一早|次日清晨|隔天清晨|翌日清晨/;

function parseClockText(text){
  const s=String(text||"").trim();
  let m=/^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(s);
  if(m && Number(m[1])<24 && Number(m[2])<60) return Number(m[1])*60+Number(m[2]);
  m=/^(\d{1,2})\s*[点时]\s*(\d{1,2})?\s*分?$/.exec(s);
  if(m && Number(m[1])<24 && (m[2]===undefined || Number(m[2])<60)) return Number(m[1])*60+Number(m[2]||0);
  return null;
}

function clockCheckMismatch(scene,environment,state){
  const raw=String(scene?.clockCheck||"").trim();
  if(!raw) return "";
  const parsed=parseClockText(raw);
  if(parsed===null) return "";
  const minute=Number.isFinite(environment?.minute) ? environment.minute : null;
  if(minute===null) return "";
  const actual=((minute%1440)+1440)%1440;
  const diff=Math.abs(parsed-actual);
  const wrap=Math.min(diff,1440-diff);
  if(wrap<=30) return "";
  const add=((parsed-actual)+1440)%1440;
  const nowText=formatStoryTime(minute,state);
  return "你写的 clockCheck 是 "+raw+"，但环境时钟是 "+nowText+"。要么用 environment.elapsedMinutes 推进约 "+add
    +" 分钟到那个时刻，要么把 clockCheck 和旁白改回当前时刻";
}

function timeOfDayMismatch(scene,environment,state){
  const lines = [];
  if(scene?.narration) lines.push(scene.narration);
  if(scene?.summary) lines.push(scene.summary);
  if(scene?.advance) lines.push(scene.advance);
  for(const line of (Array.isArray(scene?.lines) ? scene.lines : [])) if(line?.text) lines.push(line.text);
  const text = lines.join(" ");
  if(!text) return "";
  const minute = Number.isFinite(environment?.minute) ? environment.minute : null;
  const clock = clockNow({...(state||{}),environment});
  const hour = clock.getUTCHours();
  const dayMinute = minute!==null ? ((minute%1440)+1440)%1440 : hour*60;
  const jump = (minute!==null && Number.isFinite(state?.environment?.minute))
    ? minute-state.environment.minute : 0;
  const nowText = minute!==null ? formatStoryTime(minute,state) : "";
  const issues = [];
  const nightAmbient = hasAmbientNight(text) || hasSoftNight(text);
  if(nightAmbient && hour>=5 && hour<17){
    const add = ((20*60-dayMinute)+1440)%1440 || 60;
    issues.push("旁白已经写到入夜、掌灯、打更或月色这类夜色，但环境时钟还停在白天（"+nowText+"）。要么用 environment.elapsedMinutes 推进约 "+add
      +" 分钟到当晚，要么把旁白改回当前时刻");
  }
  if(hasAmbientDawn(text) && (hour>=17 || hour<4)){
    const add = hour>=17 ? ((420+1440-dayMinute)+1440)%1440 : Math.max(1,420-dayMinute);
    issues.push("旁白写成了清晨或天亮，但时钟是"+nowText+"。要么推进约 "+add+" 分钟到次日清晨，要么把旁白改回当前时刻");
  }
  if(hasAmbientDusk(text) && (hour<13 || hour>=22)){
    const add = hour>=22 ? ((1080+1440-dayMinute)+1440)%1440 : Math.max(1,1080-dayMinute);
    issues.push("旁白写成了傍晚或日头偏西，但时钟是"+nowText+"。要么推进约 "+add+" 分钟到傍晚，要么把旁白改回当前时刻");
  }
  if(NEXT_DAY_RE.test(text) && jump<300){
    issues.push("旁白已经写到第二天或次日，但只推进了 "+Math.max(0,jump)+" 分钟。请用 environment.elapsedMinutes 至少推进一夜，或把旁白改回当天");
  }
  return issues.join("；");
}

function computeAge(birth,now){
  if(!validDateParts(birth)) return null;
  const months = (now.year-birth.year)*12 + (now.month-birth.month) - (now.day < birth.day ? 1 : 0);
  if(months < 0) return {age:0,ageMonths:0};
  return {age:Math.floor(months/12),ageMonths:months%12};
}

function syncAge(obj, now){
  if(!obj || !validDateParts(obj.birth)) return;
  const c = computeAge(obj.birth, now);
  if(!c) return;
  obj.age = c.age;
  obj.ageMonths = c.ageMonths;
  if(!obj.group && obj.age >= 18 && obj.adult === false) obj.adult = true;
}

function ensureBirth(obj,now,seed){
  if(!obj || validDateParts(obj.birth)) return;
  if(obj.age===null || obj.age===undefined || obj.age==="" || !Number.isFinite(Number(obj.age))) return;
  let h=0; const s=String(seed||"");
  for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))|0;
  const month = 1 + (Math.abs(h) % Math.max(1, now.month));
  const maxDay = month === now.month ? Math.max(1, now.day) : 28;
  const day = 1 + (Math.abs(Math.floor(h/12)) % maxDay);
  const hour = Math.abs(Math.floor(h/336)) % 24;
  const minute = Math.abs(Math.floor(h/8064)) % 60;
  obj.birth = {year:Math.max(1, now.year-Number(obj.age)),month,day,hour,minute,second:0}; obj.birthAuto = true;
}

function cnNumber(text){
  const t = String(text||"");
  if(/^\d+$/.test(t)) return Number(t);
  const map = {"零":0,"一":1,"二":2,"两":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9};
  let total = 0, section = 0, number = 0;
  for(const ch of t){
    if(ch in map){ number = map[ch]; }
    else if(ch==="十" || ch==="百" || ch==="千"){
      const unit = ch==="十" ? 10 : ch==="百" ? 100 : 1000;
      if(number===0) number = 1;
      section += number*unit; number = 0;
    }
  }
  total = section + number;
  return total;
}

function formatDuration(minutes){
  const m = Math.max(0, Math.round(Number(minutes)||0));
  const y = Math.floor(m/525600), mo = Math.floor((m%525600)/43200), d = Math.floor((m%43200)/1440), h = Math.floor((m%1440)/60);
  if(y) return y+" 年"+(mo?(" "+mo+" 个月"):"");
  if(mo) return mo+" 个月"+(d?(" "+d+" 天"):"");
  if(d) return d+" 天"+(h?(" "+h+" 小时"):"");
  if(h) return h+" 小时";
  return m+" 分钟";
}

function parseDurationText(input){
  const re = /^(\d+|[零一二两三四五六七八九十百千]+|半)\s*(?:个\s*)?(小时|钟头|分钟|年|月|周|星期|天|日)(?:\s*(?:又|零|加)\s*)?/;
  const units = {小时:60,钟头:60,分钟:1,周:10080,星期:10080,天:1440,日:1440};
  let remaining = String(input||"").trim();
  let months = 0, minutes = 0, match;
  while((match = re.exec(remaining))){
    const count = match[1]==="半" ? 0.5 : cnNumber(match[1]);
    const unit = match[2];
    if(unit==="年" || unit==="月") months += unit==="年" ? count*12 : count;
    else minutes += count*units[unit];
    remaining = remaining.slice(match[0].length).trimStart();
  }
  if(remaining.startsWith("半") && /(小时|钟头)/.test(input)) minutes+=30;
  if(months%1) minutes+=21600;
  months = Math.min(120,Math.floor(months));
  return {months,minutes:Math.min(5256000,Math.round(minutes)),remaining};
}

function clockTarget(state,hour,minute=0,days=0){
  const now = clockNow(state);
  const target = new Date(now);
  target.setUTCHours(hour,minute,0,0);
  if(days) target.setUTCDate(target.getUTCDate()+days);
  if(target<=now){
    if(!days && hour>=18) target.setTime(now.getTime()+120*60000);
    else target.setUTCDate(target.getUTCDate()+1);
  }
  return target;
}

function weekdayTarget(state,weekday){
  const now = clockNow(state);
  const target = new Date(now);
  let delta = (weekday - target.getUTCDay() + 7) % 7;
  if(delta===0) delta = 7;
  target.setUTCDate(target.getUTCDate()+delta);
  target.setUTCHours(6,0,0,0);
  return target;
}

function targetSkip(state,target){
  if(!state || !target) return null;
  const diff = Math.min(5270400, Math.max(0, Math.round((target-clockNow(state))/60000)));
  return diff ? {months:0,minutes:diff} : null;
}

function readTimeSkip(text,state){
  const s = String(text||"").trim();
  if(!s || /[？?]|可以吗|行吗|好吗|要不要|能不能|会不会|什么时候|多久/.test(s)) return null;
  if(/^(?:我\s*)?(?:(?:向|对)[^。，；]{1,20})?(?:说|告诉|问|承诺|答应|商量|约定)/.test(s)
    || /(?:\d+|[一二两三四五六七八九十百千]+)\s*(?:个)?(?:年|月|周|天|日|小时|分钟)(?:以?前|之前)/.test(s)) return null;
  const command = /^(?:我(?:决定|选择)?\s*)?(?:原地|在原地)?\s*(?:把时间(?:直接)?(?:推进|跳过)|(?:直接)?(?:推进(?:时间)?|跳过|快进|跳到)|时间(?:直接)?(?:推进|跳过)|等(?:待|了)?(?:到)?|再等|睡(?:了|到)?|休息|闭关|养伤|修炼|冬眠|充电|赶路|再过|又过|过了)\s*/.exec(s);
  const startsWithTime = /^(?:我(?:决定|选择)?\s*)?(?:等到|待到|到了|第二天|次日|明天|明日|明早|明晨|明晚|后天|大后天|天亮|清晨|早上|早晨|上午|中午|正午|下午|午后|傍晚|晚上|夜里|今晚|凌晨|下周|下星期)/.test(s);
  const target = command ? s.slice(command[0].length) : s;
  if(command){
    const parsed = parseDurationText(target);
    if((parsed.months || parsed.minutes) && /^(?:半|后|之后|以后|再|就|左右|[，。！!、,.]|$)/.test(parsed.remaining)){
      return {months:parsed.months,minutes:parsed.minutes};
    }
  }
  if(state && (command || startsWithTime)){
    const wm = /(下周|下星期)\s*([一二三四五六日天])/.exec(s);
    if(wm){
      const map = {一:1,二:2,三:3,四:4,五:5,六:6,日:0,天:0};
      if(map[wm[2]]!==undefined) { const skip = targetSkip(state,weekdayTarget(state,map[wm[2]])); if(skip) return skip; }
    }
    let dayOffset = null, targetHour = null;
    if(/大后天/.test(s)) dayOffset = 3;
    else if(/后天/.test(s)) dayOffset = 2;
    else if(/明天|明日|明早|明晨|明晚|第二天|次日/.test(s)) dayOffset = 1;
    else if(/今晚|今天晚上/.test(s)) dayOffset = 0;
    if(/天亮|清晨|早上|早晨|明早|明晨/.test(s)) targetHour = 6;
    else if(/上午/.test(s)) targetHour = 9;
    else if(/中午|正午/.test(s)) targetHour = 12;
    else if(/下午|午后/.test(s)) targetHour = 15;
    else if(/傍晚/.test(s)) targetHour = 18;
    else if(/晚上|夜里|今晚|明晚/.test(s)) targetHour = 20;
    else if(/凌晨/.test(s)) targetHour = 3;
    if(dayOffset!==null || targetHour!==null){
      const skip = targetSkip(state,clockTarget(state,targetHour===null?6:targetHour,0,dayOffset===null?0:dayOffset));
      if(skip) return skip;
    }
    if(/下周|下星期/.test(s)){ const skip = targetSkip(state,clockTarget(state,6,0,7)); if(skip) return skip; }
  }
  const fallback = /(?:等(?:了|到)?|待(?:了|到)?|过了?|又过|再过|修炼|休息|养伤|闭关|睡(?:了|到)?|赶路|走了?|隔了?|花了|花费了|用了|耗费了)\s*(\d+|[零一二两三四五六七八九十百千]+|半)\s*(?:个\s*)?(小时|钟头|分钟|天|日|周|星期|个月|月|年)(?:\s*(?:后|之后|以后|再|整|左右))?/.exec(s)
    || /(\d+|[零一二两三四五六七八九十百千]+|半)\s*(?:个\s*)?(小时|钟头|分钟|天|日|周|星期|个月|月|年)\s*(?:后|之后|以后|再|过去了?|整|左右)/.exec(s);
  if(fallback){
    const start = fallback[0].search(/\d|[零一二两三四五六七八九十百千]|半/);
    const parsed = parseDurationText(fallback[0].slice(Math.max(0,start)));
    if(parsed.months || parsed.minutes) return {months:parsed.months,minutes:parsed.minutes};
  }
  return null;
}

/* 玩家明确要求跳过/结束眼前这一场景、快进到下一个会议或事件。
   与 readTimeSkip 不同：这里不需要具体时长，只要求「别在这一场继续绕」。 */
function readSceneCut(text){
  const s = String(text||"").trim();
  if(!s) return "";
  if(/(?:跳过|略过|快进)[^。，；！？]{0,12}(?:这段|这个场景|这一?场|这场会|这个会|会议|环节|场景|剧情|过程|谈判|争执|争论)/.test(s)) return "cut";
  if(/(?:结束|收尾|了结|过掉|带过|离开)[^。，；！？]{0,8}(?:这个会|这场会|会议|话题|场景|环节|谈判|对话|争执)/.test(s)) return "cut";
  if(/(?:进入|跳到|转到|切到|换到|直接到)[^。，；！？]{0,8}(?:下一个|下一场|下一幕|下个|下一阶段|另一个)/.test(s)) return "cut";
  if(/(?:快进|跳过|略过)(?:到|至)(?:下|另一|别的|后面)/.test(s)) return "cut";
  if(/(?:别再|不要再|不想再|懒得再)(?:纠结|纠缠|争论|谈|讨论|扯|绕)/.test(s)) return "cut";
  return "";
}

function timeSkipMinutes(skip,date){
  if(!skip) return 0;
  const target = new Date(date);
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth()+skip.months);
  const monthEnd = new Date(target);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth()+1,0);
  target.setUTCDate(Math.min(day,monthEnd.getUTCDate()));
  return Math.min(Math.round((target-date)/60000)+skip.minutes,5270400);
}

function timeSkipText(skip){
  if(!skip.months) return formatDuration(skip.minutes);
  const years = Math.floor(skip.months/12);
  const months = skip.months%12;
  return [years && years+" 年",months && months+" 个月",skip.minutes && formatDuration(skip.minutes)].filter(Boolean).join(" ");
}

function applyAge(state, minutes){
  const months = Math.floor((Number(minutes)||0)/43200);
  if(months <= 0) return 0;
  const bump = (obj)=>{
    if(!obj || !Number.isFinite(Number(obj.age))) return;
    obj.ageMonths = (Number(obj.ageMonths)||0) + months;
    obj.age = Number(obj.age) + Math.floor(obj.ageMonths/12);
    obj.ageMonths %= 12;
    if(!obj.group && obj.age >= 18 && obj.adult === false) obj.adult = true;
  };
  bump(state);
  for(const c of (state.cast||[])) bump(c);
  return months;
}

function weatherHash(text){
  let h=0; const s=String(text||"");
  for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))|0;
  return Math.abs(h);
}

function weatherForState(state, now){
  const place = String(state.environment?.place || "");
  const profile = locationProfile(state);
  const setting = [state.worldName,state.environment?.era,state.environment?.background,place,profile.terrain].filter(Boolean).join(" ");
  const month = Number(now?.month) || 1;
  const season = month<=2||month===12 ? "冬" : month<=5 ? "春" : month<=8 ? "夏" : "秋";
  if(profile.weatherMode==="none" || (profile.weatherMode!=="local" && /(?:星舰|飞船|空间站|太空舱|轨道站|舰桥)(?:内部|内|驾驶舱|走廊|大厅|医务室|控制室)?$/.test(place))){
    return {weather:"",kind:"none",season:""};
  }
  const wet = /(江南|水乡|河|渡|港|海|湖|泽|岛|雨|湿)/.test(setting);
  const dry = /(沙漠|荒漠|草原|高原|戈壁|北境|雪原)/.test(setting);
  const cold = /(北境|雪原|高原|冰|寒)/.test(setting) || (season==="冬" && !wet);
  const r = (weatherHash((now?.year||0)+"-"+(now?.month||0)+"-"+(now?.day||0)+"|"+place) % 1000) / 1000;
  let weather = "晴", kind = "clear";
  if(cold && r < 0.55){ weather = r < 0.2 ? "大雪" : "小雪"; kind = "snow"; }
  else if(wet && r < 0.62){ weather = r < 0.18 ? "雷雨" : r < 0.42 ? "细雨" : "阴雨"; kind = "rain"; }
  else if(dry && r < 0.7){ weather = r < 0.22 ? "沙尘" : r < 0.48 ? "大风" : "晴燥"; kind = r < 0.22 ? "dust" : "wind"; }
  else if(season==="春" && r < 0.32){ weather = "小雨"; kind = "rain"; }
  else if(season==="夏" && r < 0.28){ weather = "雷雨"; kind = "rain"; }
  else if(season==="夏" && r > 0.86){ weather = "闷热"; kind = "heat"; }
  else if(season==="秋" && r < 0.24){ weather = "大风"; kind = "wind"; }
  else if(r < 0.12){ weather = "薄雾"; kind = "fog"; }
  return {weather,kind,season};
}

function ensureWeather(state){
  if(!state) return;
  state.environment = state.environment || {};
  const now = partsFromDate(clockNow(state));
  const place = state.environment.place || "";
  const profile = locationProfile(state);
  const key = [now.year,now.month,now.day,place,profile.terrain,profile.weatherMode].join("|");
  if(state.weatherState && state.weatherState.key === key){
    state.environment.weather = state.weatherState.weather;
    return;
  }
  const w = weatherForState(state, now);
  state.weatherState = {key, place, weather:w.weather, kind:w.kind, season:w.season};
  state.environment.weather = w.weather;
}

function locationProfile(state,place=state.environment?.place){
  return (state.locations||[]).find(l=>l.place===place) || {};
}

function updateLocationProfiles(state,place,patch){
  const profiles = state.locations||[];
  const updates = Object.fromEntries(Object.entries(patch||{}).filter(([,value])=>value));
  if(!place || !Object.keys(updates).length) return profiles;
  return [...profiles.filter(l=>l.place!==place),{...locationProfile(state,place),...updates,place}];
}

function elapsedForTurn(change,hasPlayerInput){
  return Number.isInteger(change.elapsedMinutes)
    ? clamp(change.elapsedMinutes,0,change.longSkip ? 5270400 : 720) : (hasPlayerInput ? 5 : 0);
}

function sceneStartMinute(current,change,next,hasPlayerInput){
  if(Number.isFinite(current.minute)) return current.minute;
  if(!hasPlayerInput) return next.minute;
  return Math.max(0,next.minute-elapsedForTurn(change,true));
}

function advanceEnvironment(current,change,hasPlayerInput,state){
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(change.time);
  const clock = time && Number(time[1])<24 && Number(time[2])<60
    ? Number(time[1])*60+Number(time[2]) : null;
  const clockSecond = time && time[3]!==undefined && Number(time[3])<60 ? Number(time[3]) : null;
  const elapsed = elapsedForTurn(change,hasPlayerInput);
  const place = change.place||current.place;
  const canSetStart = !Number.isFinite(current.minute) && !current.startDateExplicit;
  let newStart = (canSetStart && validDateParts(change.datetime)) ? change.datetime : null;
  if(newStart){
    // 故事年份由原文/时代推断，模型给的 2026 之类的系统年份不能覆盖它
    const fixedYear = storyYearOf(state||{environment:current});
    const fallbackYear = fixedYear || defaultStartDate(state||{environment:current}).year;
    if(Number.isFinite(fallbackYear) && fallbackYear>=1 && fallbackYear<=9999){
      newStart = {...newStart,year:fallbackYear};
    }
  }
  const startDate = newStart ? {year:newStart.year,month:newStart.month,day:newStart.day,hour:0,minute:0,second:0} : (validDateParts(current.startDate) ? current.startDate : defaultStartDate(state||{environment:current}));
  const startDateExplicit = !!(current.startDateExplicit || newStart);
  let minute;
  let second = Number.isFinite(current.second) ? current.second : 0;
  if(!Number.isFinite(current.minute)){
    if(newStart){
      minute = Number(newStart.hour||0)*60 + Number(newStart.minute||0) + (hasPlayerInput ? elapsed : 0);
      second = clamp(Math.round(Number(newStart.second)||0),0,59);
    }else{
      minute = clock===null ? 8*60+elapsed : change.longSkip ? clock+elapsed
        : hasPlayerInput && clock<elapsed ? clock+1440 : clock;
      if(clockSecond!==null) second = clockSecond;
    }
  }else{
    const now = current.minute;
    let step = elapsed;
    if(clock!==null && !change.longSkip && !Number.isInteger(change.elapsedMinutes)){
      const delta = (clock - (now % 1440) + 1440) % 1440;
      if(delta>=0 && delta<=720){ step = delta; if(clockSecond!==null) second = clockSecond; }
    }
    minute = Math.max(now,now+step);
  }
  return {
    minute, second, startDate, startDateExplicit,
    era:current.era||change.era, background:current.background||change.background,
    place, weather:change.weather||current.weather,
    conditions:change.conditions??(place===current.place ? current.conditions : "")
  };
}

function advanceConsequences(records,scene,turn,choice,minute){
  const prevented = new Map(choice ? scene.avert.map(event=>[event.id,event.reason]) : []);
  const next = records.map(c=>{
    if(c.status!=="pending") return c;
    const due = Number.isFinite(c.dueMinute) && Number.isFinite(minute) ? c.dueMinute<=minute : c.due<=turn;
    if(due) return {...c,status:"happened"};
    if(prevented.has(c.id)) return {...c,status:"averted",avertedReason:prevented.get(c.id)};
    return c;
  });
  const change = scene.consequence;
  if(choice && change && !next.some(c=>c.fact===change.fact)){
    const followUp = scene.ending ? "" : change.followUp;
    next.push({
      id:"c"+turn,turn,decision:choice.text.trim().slice(0,140),fact:change.fact,followUp,
      status:followUp ? "pending" : "recorded",due:followUp ? turn+2 : null,
      dueMinute:followUp && Number.isFinite(minute) ? minute + 240 + Math.floor(Math.random()*121) : null
    });
  }
  return next;
}
