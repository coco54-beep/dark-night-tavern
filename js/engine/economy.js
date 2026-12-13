"use strict";
/* ==================== 引擎 · 经济与交易 ==================== */
/* 收入、支出、报价、债务、契约结算；只改传入的 state。 */

function incomePlanText(plan, fallback=0){
  const p = plan && typeof plan==="object" ? plan : {type:(fallback>0?"daily":"none"),amount:fallback||0,payday:1};
  const map = {daily:"日结",weekly:"周薪",monthly:"月薪",freelance:"自由职业/不固定",shared:"共同支配配偶收入",dependent:"靠家里/啃老",business:"经营收入",none:"无收入"};
  const label = map[p.type] || "无收入";
  const amount = Number(p.amount)||0;
  const day = Number(p.payday)||1;
  return label + (amount?(" "+amount):"") + (p.type==="weekly"||p.type==="dependent"||p.type==="shared" ? ("，每周第"+day+"天发") : (p.type==="monthly"||p.type==="business" ? ("，每月"+day+"日发") : "")) + (p.source?("，来源："+p.source):"") + (p.sharedWith?("，共同支配："+p.sharedWith):"");
}

function readExpensePlans(plans){
  if(!Array.isArray(plans)) return [];
  return plans.slice(0,6).flatMap(p=>{
    const name=typeof p?.name==="string" ? p.name.trim().slice(0,60) : "";
    if(!name || !["daily","weekly","monthly"].includes(p.type)
      || !Number.isSafeInteger(p.amount) || p.amount<=0 || p.amount>100000000) return [];
    const payday = Number.isSafeInteger(p.payday) ? clamp(p.payday,1,p.type==="weekly" ? 7 : 31) : 1;
    return [{name,type:p.type,amount:p.amount,payday}];
  });
}

function expensePlanText(plan,unit){
  const schedule = plan.type==="weekly" ? "每周第 "+plan.payday+" 天"
    : plan.type==="monthly" ? "每月 "+plan.payday+" 日" : "每天";
  return schedule+" "+plan.amount+" "+unit;
}

function timeSettlementText(state,period){
  const unit = " "+curName(state);
  return period.label+" · 收入 "+period.income+unit+" · 支出 "+period.expense+unit
    +(period.principal ? " · 本金净变动 "+(period.principal>0 ? "+" : "")+period.principal+unit : "")
    +" · 现金 "+period.before+" → "+period.after+unit
    +(period.unpaid ? " · 余额不足跳过 "+period.unpaid+" 笔" : "");
}

function assetsText(assets){
  const list = (assets||[]).slice(0,4).map(a=>a.name+(a.value?("（值 "+a.value+"）"):"")+(a.output&&(a.output.coin||a.output.food)?("，日产 "+[a.output.coin?("钱"+a.output.coin):"",a.output.food?("食物"+a.output.food):""].filter(Boolean).join("/")):""));
  return list.length ? list.join("；") : "无";
}

function moneyEntryText(state,entry){
  if(!entry.amount) return entry.detail;
  const unit = " "+curName(state);
  const amount = (entry.amount>0 ? "+" : "")+entry.amount+unit;
  return amount+" · "+entry.detail+(entry.transfer ? " · 本金变动" : "")+" · 余额 "+entry.balance+unit;
}

function contractText(state,contract){
  const next = formatDateParts(partsFromDate(new Date(contract.due)));
  return economicQuote(state,contract)+" · "+(contract.kind==="rent" ? "下次续租 " : "到期 ")+next;
}

function readEconomicOffer(value){
  const kind = ["barter","insurance","deposit","rent"].includes(value?.kind) ? value.kind : "purchase";
  const barterItem = typeof value?.barterItem==="string" ? value.barterItem.trim().slice(0,90) : "";
  return {
    kind,barterItem,
    quantity:Number.isSafeInteger(value?.quantity) ? clamp(value.quantity,1,99) : 1,
    days:Number.isSafeInteger(value?.days) ? clamp(value.days,1,366) : 30,
    risk:["injury","cargo","property"].includes(value?.risk) ? value.risk : "cargo"
  };
}

function economicOfferTerms(offer){
  if(offer.kind==="deposit"){
    // 每 30 日 0.5%，按期限单利，在到期时以最小货币单位结算。
    return {yield:Math.floor(offer.price*offer.days/6000)};
  }
  if(offer.kind==="insurance") return {payout:offer.price*4};
  return {};
}

function economicQuote(state,offer){
  const price = reputationAdjustedPrice(state,offer);
  const money = price+" "+curName(state);
  const terms = economicOfferTerms(offer);
  if(offer.kind==="barter") return offer.quantity+" × "+offer.barterItem;
  if(offer.kind==="deposit") return "存入 "+money+" · "+offer.days+" 天后返还本金及收益 "+terms.yield+" "+curName(state);
  if(offer.kind==="insurance") return "保费 "+money+" · 保 "+({injury:"受伤",cargo:"货物损失",property:"财物损失"}[offer.risk])+" "+offer.days+" 天 · 赔 "+terms.payout+" "+curName(state);
  if(offer.kind==="rent") return money+" · 每 "+offer.days+" 天续扣，余额不足到期结束";
  return money+(price!==offer.price ? "（口碑调价）" : "");
}

function canSettleOffer(state,offer){
  if(offer.kind==="barter"){
    return (state.items||[]).some(i=>i.name===offer.barterItem && (i.qty||1)>=offer.quantity);
  }
  return state.coin>=reputationAdjustedPrice(state,offer);
}

function sceneMoneyMoves(scene,offer){
  if(scene.moneyMoves?.length) return scene.moneyMoves;
  const amount = scene.effects?.coin;
  if(!amount || (offer && amount===-offer.price)) return [];
  return [{amount,detail:scene.payment||"本幕结算"}];
}

function debtMoves(state,scene,moves){
  const change = scene.effects?.debt || 0;
  const {kind,reason} = scene.debtAction || {};
  const tagged = moves.filter(move=>move.category==="debt" || move.category==="loan");
  if(!change) return tagged.length ? null : moves;
  if((state.debt||0)+change<0) return null;
  if(change<0 && kind==="waiver") return reason && !tagged.length ? moves : null;
  if(change>0 && kind==="credit") return reason && !tagged.length ? moves : null;
  if(change>0 && (kind!=="loan" || !reason)) return null;
  const label = change<0 ? "debt" : "loan";
  if(tagged.length){
    return tagged.every(move=>move.category===label && Math.sign(move.amount)===Math.sign(change))
      && tagged.reduce((sum,move)=>sum+move.amount,0)===change ? moves : null;
  }
  if(!scene.moneyMoves?.length && moves[0]?.amount===change) return [{...moves[0],category:label}];
  if(moves.some(move=>Math.sign(move.amount)===Math.sign(change))) return null;
  return [...moves,{amount:change,category:label,detail:reason||scene.payment||"偿还欠款"}];
}

function settleSceneMoney(state,move){
  const categories = {food:"餐饮",housing:"住宿",travel:"出行",medical:"医药",maintenance:"修缮",bill:"账单",pay:"报酬",debt:"还债",loan:"借款"};
  const category = Object.hasOwn(categories,move.category) ? categories[move.category]
    : move.amount>0 ? "剧情收入" : "剧情支出";
  return postMoney(state,move.amount,category,move.detail,undefined,move.category==="debt" || move.category==="loan");
}

function settleTurnMoney(state,scene,environment,choice){
  const funds = {
    ...state,environment:{...state.environment},
    cast:(state.cast||[]).filter(Boolean).map(person=>({...person}))
  };
  funds.debt = Number.isSafeInteger(funds.debt) ? Math.max(0,funds.debt) : 0;
  if(!state.turn){
    funds.economyMode = economicMode(state,scene);
    if(scene.economy?.unit) funds.currency = {...funds.currency,name:scene.economy.unit};
    funds.coin = scene.playerCoin ?? funds.coin;
    funds.assets = scene.playerAssets || funds.assets;
    funds.expensePlans = scene.playerExpensePlans || funds.expensePlans;
  }
  // 收入计划不是只在开场生效：换工作、接活、涨薪后都要能更新
  if(Number.isFinite(scene.playerIncome)) funds.incomePerDay = scene.playerIncome;
  if(scene.playerIncomePlan) funds.incomePlan = scene.playerIncomePlan;
  const openingCash = funds.coin;
  const skippedExpenses = new Map();
  const entries = [];
  const offer = (state.offers||[]).find(o=>o.id===scene.purchaseId);
  const moves = choice ? debtMoves(funds,scene,sceneMoneyMoves(scene,offer)) : [];
  if(!moves) return {error:"请写清借款、赊购、还款或债主免除的依据。实际还款与债务减少金额必须相同。"};
  if(economicMode(funds)==="barter" && (moves.length || (choice && scene.effects?.debt))){
    return {error:"这里使用以物易物，请按实际交付的物资结算。"};
  }
  const firstMinute = scene.fromMinute;
  const end = environment.minute;
  const events = moves.map(move=>({move,minute:Math.min(end,firstMinute+(move.atMinute ?? end-firstMinute))}));
  if(offer) events.unshift({offer,minute:Math.min(end,firstMinute+(scene.purchaseAtMinute||0))});
  if(scene.insuredEvent) events.push({loss:scene.insuredEvent,minute:Math.min(end,firstMinute+(scene.insuredEvent.atMinute ?? end-firstMinute))});
  events.sort((a,b)=>a.minute-b.minute);
  funds.environment = {...environment,minute:firstMinute};
  const advanceTo = minute=>{
    const oldMinute = funds.environment.minute;
    funds.environment = {...environment,minute};
    settleEconomy(funds,oldMinute,minute,entries,skippedExpenses);
  };
  for(const event of events){
    advanceTo(event.minute);
    if(event.loss){
      settleInsurance(funds,event.loss,state.contracts,entries);
      continue;
    }
    if(event.move){
      if(settleSceneMoney(funds,event.move)) continue;
      return {error:"这笔款到付款时余额不足。请改写为未成交、延期或其他可行安排。"};
    }
    const description = settleTrade(funds,offer,clockNow(funds));
    if(!description) return {error:"交易所需的现金或物资在成交时不足。请描写未成交或其他安排。"};
    const {id,seller,item,price,kind} = offer;
    funds.receipts = [...(funds.receipts||[]),{id,seller,item,price,kind,terms:economicQuote(funds,offer),
      place:marketPlace(state),minute:event.minute}].slice(-24);
    entries.push({t:"sys",text:description});
  }
  advanceTo(end);
  if(skippedExpenses.size){
    const names = [...skippedExpenses].map(([name,count])=>name+" "+count+" 笔").join("、");
    entries.push({t:"sys",text:"余额不足，以下定期开销未支付："+names+"。"});
  }
  const change = choice ? scene.effects?.debt || 0 : 0;
  funds.debt = (funds.debt||0)+change;
  if(change && scene.debtAction?.reason && ["credit","waiver"].includes(scene.debtAction.kind)){
    funds.moneyBook = [...(funds.moneyBook||[]),{amount:0,category:change>0 ? "赊账" : "债务免除",
      detail:scene.debtAction.reason+" · "+Math.abs(change)+" "+curName(funds),balance:funds.coin,date:formatClock(funds)}].slice(-120);
  }
  return {funds,entries,skippedExpenses,openingCash};
}

function settleTrade(state,offer,date){
  if(offer.kind==="barter"){
    const items = [...(state.items||[])];
    const index = items.findIndex(i=>i.name===offer.barterItem && (i.qty||1)>=offer.quantity);
    if(index<0) return "";
    const qty = (items[index].qty||1)-offer.quantity;
    if(qty) items[index]={...items[index],qty};
    else items.splice(index,1);
    state.items=items;
    state.moneyBook=[...(state.moneyBook||[]),{amount:0,category:"换物",detail:offer.item+" ← "+economicQuote(state,offer),
      balance:state.coin,date:formatDateParts(partsFromDate(date))}].slice(-120);
    return "用 "+economicQuote(state,offer)+" 交换「"+offer.item+"」。";
  }
  const labels = {insurance:"保费",deposit:"定期存入",rent:"租金",purchase:"购买"};
  const label = labels[offer.kind]||"购买";
  const paid = reputationAdjustedPrice(state,offer);
  const note = reputationTradeNote(state);
  if(!postMoney(state,-paid,label,offer.item+" · "+offer.seller,date,offer.kind==="deposit")) return "";
  if(["insurance","deposit","rent"].includes(offer.kind)){
    const start = date.getTime();
    state.contracts = [...(state.contracts||[]),{
      ...offer,...economicOfferTerms(offer),start,due:start+offer.days*86400000
    }];
  }
  return label+" · "+offer.item+" · "+economicQuote(state,offer)+(note ? " · "+note : "");
}

function settleContracts(state,until,entries){
  const contracts = (state.contracts||[]).filter(c=>Number.isFinite(c.due) && Number.isSafeInteger(c.days) && c.days>=1);
  const priority = c=>c.kind==="deposit" ? 0 : 1;
  contracts.sort((a,b)=>a.due-b.due || priority(a)-priority(b));
  while(contracts.length && contracts[0].due<=until.getTime()){
    const contract = contracts.shift();
    const date = new Date(contract.due);
    if(contract.kind==="deposit"){
      postMoney(state,contract.price,"定期本金返还",contract.item,date,true);
      postMoney(state,contract.yield,"理财收益",contract.item,date);
      if(entries) entries.push({t:"sys",text:"定期到期 · "+contract.item+"，本金及收益已到账。"});
    }else if(contract.kind==="rent"){
      if(postMoney(state,-contract.price,"续期租金",contract.item,date)){
        contracts.push({...contract,due:contract.due+contract.days*86400000});
        contracts.sort((a,b)=>a.due-b.due || priority(a)-priority(b));
      }else if(entries) entries.push({t:"sys",text:"租约到期 · "+contract.item+"，余额不足，未续期。"});
    }
  }
  state.contracts = contracts;
}

function settleInsurance(state,loss,previousContracts,entries){
  if(!loss?.reason) return;
  const timestamp = clockNow(state).getTime();
  const contract = (state.contracts||[]).find(c=>c.kind==="insurance" && c.risk===loss.risk
    && c.start<timestamp && timestamp<c.due
    && (previousContracts||[]).some(p=>p.id===c.id && p.start===c.start));
  if(!contract || !postMoney(state,contract.payout,"保险赔付",contract.item+" · "+loss.reason)) return;
  state.contracts = state.contracts.filter(c=>c!==contract);
  entries.push({t:"sys",text:"保险赔付 · "+contract.item+" · "+contract.payout+" "+curName(state)});
}

function ensureEconomy(state){
  if(!state) return;
  state.environment = state.environment || {};
  if(!validDateParts(state.environment.startDate)) state.environment.startDate = defaultStartDate(state);
  const sd = state.environment.startDate;
  if(Number(sd.hour)||Number(sd.minute)||Number(sd.second)){
    const offset = (Number(sd.hour)||0)*60 + (Number(sd.minute)||0);
    state.environment.minute = (Number.isFinite(state.environment.minute)?state.environment.minute:0) + offset;
    if(Number(sd.second)) state.environment.second = (Number(state.environment.second)||0) + Number(sd.second);
    state.environment.startDate = {year:Number(sd.year),month:Number(sd.month),day:Number(sd.day),hour:0,minute:0,second:0};
  }
  ensureWeather(state);
  ensureCombat(state);
  const now = partsFromDate(clockNow(state));
  ensureBirth(state, now, "player:" + ((state.playerIdentity && state.playerIdentity.name) || "you"));
  syncAge(state, now);
  if(!state.incomePlan || typeof state.incomePlan!=="object"){
    state.incomePlan = {type:(state.incomePerDay>0?"daily":"none"),amount:state.incomePerDay||0,payday:1,source:"",sharedWith:""};
  }else if(state.incomePlan.type==="none" && state.incomePerDay>0){
    state.incomePlan = {...state.incomePlan,type:"daily",amount:state.incomePerDay};
  }
  if(!Array.isArray(state.assets)) state.assets = [];
  if(!Number.isFinite(state.food)) state.food = 0;
  state.cast = dedupeCast(state.cast||[]);
  for(const c of (state.cast||[])){
    if(!c || !c.name) continue;
    ensureNpcDefaults(c, state);
    ensureBirth(c, now, "npc:" + c.name);
    syncAge(c, now);
    if(!c.incomePlan && Number.isFinite(c.income) && c.income>0){
      c.incomePlan = {type:"daily",amount:c.income,payday:1,source:c.job||"",sharedWith:""};
    }
    if(!Array.isArray(c.assets)) c.assets = [];
    if(!Number.isFinite(c.savings)) c.savings = 0;
  }
}

function incomeForDay(plan, day){
  if(!plan || !day) return 0;
  const type = plan.type || "none";
  const amount = Math.max(0, Number(plan.amount)||0);
  if(!amount || type==="none") return 0;
  const weekday = ((day.getUTCDay()+6)%7)+1;
  const dom = day.getUTCDate();
  const lastDom = dateFromParts({year:day.getUTCFullYear(),month:day.getUTCMonth()+2,day:0}).getUTCDate();
  const payday = Number(plan.payday)||1;
  if(type==="daily" || type==="freelance") return amount;
  if(type==="weekly" || type==="dependent" || type==="shared") return weekday===clamp(payday,1,7) ? amount : 0;
  if(type==="monthly" || type==="business") return dom===Math.min(clamp(payday,1,31),lastDom) ? amount : 0;
  return 0;
}

function settleEconomy(state, oldMinute, newMinute, entries, skippedExpenses){
  if(!state) return;
  const oldM = Number.isFinite(oldMinute) ? oldMinute : 0;
  const newM = Number.isFinite(newMinute) ? newMinute : oldM;
  if(newM <= oldM) return;
  ensureEconomy(state);
  const base = dateFromParts(startDateOf(state));
  const seconds = clamp(Math.round(Number(state.environment.second)||0),0,59);
  const oldDate = new Date(base.getTime()+oldM*60000+seconds*1000);
  const newDate = new Date(base.getTime()+newM*60000+seconds*1000);
  let day = new Date(oldDate);
  day.setUTCHours(0,0,0,0);
  day = new Date(day.getTime()+86400000);
  const end = newDate.getTime();
  const cashEconomy = economicMode(state)!=="barter";
  const expenses = cashEconomy ? readExpensePlans(state.expensePlans) : [];
  let days = 0;
  while(day.getTime() <= end && days < 4000){
    settleContracts(state,new Date(day.getTime()-1),entries);
    const baseIncome = incomeForDay(state.incomePlan, day);
    // 职业被动：商人会经营，同样营生多赚一点
    const incomeBonus = careerPassive(state)?.incomeBonus || 0;
    const income = incomeBonus ? Math.round(baseIncome*(1+incomeBonus)) : baseIncome;
    if(cashEconomy) postMoney(state,income,"工资或经营收入",state.incomePlan?.source||"定期收入",day);
    for(const c of (state.cast||[])){
      if(!c || c.dead) continue;
      const plan = c.incomePlan || (Number.isFinite(c.income) && c.income>0 ? {type:"daily",amount:c.income,payday:1} : null);
      if(cashEconomy && plan) c.coin = (c.coin||0) + incomeForDay(plan, day);
      for(const a of (c.assets||[])){
        if(cashEconomy) c.coin = Math.max(0,(c.coin||0) + (a.output?.coin||0) - (a.upkeep?.coin||0));
        c.food = Math.max(0,(c.food||0) + (a.output?.food||0) - (a.upkeep?.food||0));
      }
    }
    for(const a of (state.assets||[])){
      const upkeep = a.upkeep?.coin||0;
      if(cashEconomy && upkeep>state.coin){
        if(entries && days===0) entries.push({t:"sys",text:a.name+" · 余额不足以支付维护，本期暂停产出。"});
        continue;
      }
      if(cashEconomy){
        postMoney(state,-upkeep,"资产维护",a.name,day);
        postMoney(state,a.output?.coin||0,"资产收入",a.name,day);
      }
      state.food = Math.max(0,state.food+(a.output?.food||0)-(a.upkeep?.food||0));
    }
    state.food = Math.max(0,state.food-1);
    settleContracts(state,day,entries);
    for(const plan of expenses){
      const amount = incomeForDay(plan,day);
      if(amount>0 && !postMoney(state,-amount,"定期开销",plan.name,day) && skippedExpenses){
        skippedExpenses.set(plan.name,(skippedExpenses.get(plan.name)||0)+1);
      }
    }
    day = new Date(day.getTime()+86400000);
    days++;
  }
  settleContracts(state,newDate,entries);
  const nowParts = partsFromDate(newDate);
  syncAge(state, nowParts);
  for(const c of (state.cast||[])) syncAge(c, nowParts);
}

function marketPlace(state,scene){
  return scene?.environment.place || state.environment.place || scene?.scene || state.scene;
}

function tradeProblem(scene,state,choice){
  const acceptedOffer = (state.offers||[]).find(o=>o.id===scene.purchaseId);
  const moves = sceneMoneyMoves(scene,acceptedOffer);
  const hasExpense = moves.some(move=>move.amount<0);
  if(isPaymentInquiry(choice) && (scene.purchaseId || hasExpense || scene.effects?.debt || scene.rested)){
    return "玩家只询问价格或条件，尚未成交或住宿。请先给出具体方案和取舍，等待玩家确认，不得付款、记债或恢复休息体力。";
  }
  if(!state.turn && scene.economy.unit && scene.economy.unit!==curName(state)
    && (scene.playerCoin===null || scene.playerIncome===null)){
    return "改用原文的货币单位时，请用同一单位给出开场随身金额和每日收入。无固定收入填 0。";
  }
  const place = marketPlace(state,scene);
  const mode = economicMode(state,scene);
  const ids = new Set();
  for(const offer of scene.offers||[]){
    if(mode==="barter" && offer.kind!=="barter") return "这里按物资交换，请用 barter 报价，不引入现金或金融产品。";
    if(offer.kind==="deposit" && mode!=="modern" && mode!=="future") return "这个世界没有定期理财服务，请提供符合背景的货物、工钱或其他选择。";
    if(ids.has(offer.id)) return "本幕不同报价的 id 必须各不相同。";
    ids.add(offer.id);
    const quoted = (state.marketPrices||[]).find(o=>o.place===place && o.seller===offer.seller && o.id===offer.id);
    if(quoted && (quoted.price!==offer.price || quoted.item!==offer.item
      || ["kind","days","risk","barterItem","quantity"].some(k=>readEconomicOffer(quoted)[k]!==readEconomicOffer(offer)[k]))){
      return "该报价已确定为「"+quoted.item+"」"+quoted.price+" "+curName(state)+"。请沿用，或为不同商品另报新编号。";
    }
    const lastPrice = (state.marketPrices||[]).findLast(o=>o.place===place && o.seller===offer.seller && o.item===offer.item);
    if(lastPrice && lastPrice.price!==offer.price && !offer.reason){
      return "同一卖家的价格变化需要剧情依据。请沿用已有价格，或用新报价编号和 reason 说明为何调整。";
    }
  }
  if(choice?.offerId && choice.offerId!==scene.purchaseId && (!scene.purchaseDeclined || scene.purchaseId)){
    return "请明确本次购买是否成交：返回所选 purchaseId，或用 purchaseDeclined:true 描写为何未成交。";
  }
  if(mode==="barter" && moves.length) return "这里不用现金交易，请按实际交付的物资结算。";
  if(scene.purchaseId){
    if(!choice || choice.idle || scene.purchaseDeclined || !acceptedOffer
      || (mode==="barter" && acceptedOffer.kind!=="barter") || (acceptedOffer.kind==="deposit" && !["modern","future"].includes(mode))){
      return "这次没有可支付的有效报价，不能写成交或交付。可重新报价、议价、换物，或说明无法成交。";
    }
    if(hasExpense && !scene.moneyMoves?.length){
      return "已报价的款项由游戏扣除。此回合请只结算已报价的支出，其他付款留待后续处理。";
    }
  }
  if(choice?.offerId && scene.purchaseDeclined && hasExpense){
    return "未成交的购买不要扣款，也不要自动赊账。";
  }
  return "";
}

function updateMarket(state,scene,place,present){
  const stayed = place===marketPlace(state);
  const offers = scene.offers || (stayed ? state.offers||[] : []);
  const previous = state.marketPrices||[];
  const quoted = scene.offers||[];
  const retained = previous.filter(p=>!quoted.some(o=>p.place===place && p.seller===o.seller && p.id===o.id));
  return {
    offers:offers.filter(o=>!scene.left.includes(o.seller) && !(Array.isArray(present)
      && state.present?.includes(o.seller) && !present.includes(o.seller))),
    marketPrices:[...retained,...quoted.map(o=>({...o,place}))].slice(-80)
  };
}
