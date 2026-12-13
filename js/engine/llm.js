"use strict";
/* ==================== 引擎 · LLM 调用与计量 ==================== */
/* callLLM / 流式解析 / token 估算 / 性能指标；不依赖具体 provider。 */

const MAX_MODEL_CONTENT = 40000;

const LLM_METRICS = [];

if(typeof window!=="undefined") window.llmMetrics = ()=>LLM_METRICS.slice();

function estimateTokens(text){
  const s = String(text||"");
  if(!s) return 0;
  const cjk = (s.match(/[\u3400-\u9fff]/g)||[]).length;
  return Math.max(1,Math.round(cjk/1.65+(s.length-cjk)/4));
}

function llmMetricsText(messages){
  return (messages||[]).map(message=>{
    const content = message?.content;
    return typeof content==="string" ? content : JSON.stringify(content||"");
  }).join("\n");
}

function recordLLMMetric(metric){
  const entry = {...metric,at:Date.now()};
  LLM_METRICS.push(entry);
  if(LLM_METRICS.length>40) LLM_METRICS.shift();
  if(typeof window!=="undefined") window.__llmMetrics = LLM_METRICS;
  try{
    console.info("[LLM]", {
      turn:entry.turn,label:entry.label,model:entry.model,
      promptTokens:entry.promptTokens,promptExact:entry.promptTokensExact,
      outputTokens:entry.outputTokens,outputExact:entry.outputTokensExact,
      firstTokenMs:entry.firstTokenMs,totalMs:entry.totalMs,error:entry.error
    });
  }catch(e){}
  return entry;
}

function modelContent(data,onProgress){
  const content = data?.choices?.[0]?.message?.content;
  if(typeof content!=="string" || !content.trim()) throw new Error("AI 未返回剧情，请重试");
  if(content.length>MAX_MODEL_CONTENT) throw new Error("AI 返回的内容过长");
  onProgress?.(content);
  return content;
}

function waitForModelRequest(request,signal){
  if(!signal) return request;
  return new Promise((resolve,reject)=>{
    const cancel = ()=>reject(signal.reason);
    signal.addEventListener("abort",cancel,{once:true});
    request.then(resolve,reject).finally(()=>signal.removeEventListener("abort",cancel));
    if(signal.aborted) cancel();
  });
}

function nativeLLMStream(plugin,url,headers,payload,signal,onProgress,onUsage){
  return new Promise(async (resolve,reject)=>{
    const requestId = "r"+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
    let text = "", settled = false, cleaned = false;
    const handles = [];
    const cleanup = ()=>{
      if(cleaned) return;
      cleaned = true;
      for(const handle of handles){ try{ handle && handle.remove && handle.remove(); }catch(e){} }
      if(signal) signal.removeEventListener("abort",abort);
    };
    const finish = (fn,value)=>{ if(settled) return; settled = true; cleanup(); fn(value); };
    const abort = ()=>{
      if(settled) return;
      try{ plugin.cancel({requestId}); }catch(e){}
      const err = new Error("已取消");
      err.name = "AbortError";
      finish(reject,err);
    };
    if(signal){
      if(signal.aborted){ abort(); return; }
      signal.addEventListener("abort",abort,{once:true});
    }
    try{
      handles.push(await plugin.addListener("chunk",data=>{
        if(!data || data.requestId!==requestId || settled) return;
        text += String(data.content||"");
        if(text.length>MAX_MODEL_CONTENT){ const err=new Error("AI 返回的内容过长"); finish(reject,err); try{plugin.cancel({requestId});}catch(e){} return; }
        if(onProgress) onProgress(text);
      }));
      handles.push(await plugin.addListener("done",data=>{
        if(!data || data.requestId!==requestId || settled) return;
        if(data.usage && onUsage) onUsage(data.usage);
        if(!text.trim()){ finish(reject,new Error("AI 未返回剧情，请重试")); return; }
        finish(resolve,text);
      }));
      handles.push(await plugin.addListener("error",data=>{
        if(!data || data.requestId!==requestId || settled) return;
        finish(reject,new Error(data.message || "AI 服务中断了这段剧情"));
      }));
      const started = await plugin.start({url,headers,body:JSON.stringify({...payload,stream:true}),requestId});
      if(!started || started.started===false) throw new Error("原生流式请求启动失败");
    }catch(e){
      finish(reject,e);
    }
  });
}

async function callLLM(messages, signal, onProgress, opts = {}){
  const startedAt = performance.now();
  const promptText = llmMetricsText(messages);
  let firstTokenAt = 0;
  let usage = null;
  let streamHitLength = false;
  let metricModel = opts.model || "";
  const noteFirst = ()=>{ if(!firstTokenAt) firstTokenAt = performance.now(); };
  const progress = text => { noteFirst(); onProgress?.(text); };
  const finish = (text,error)=>{
    const endedAt = performance.now();
    const sections = {};
    for(const message of messages||[]){
      const label = message?.__metricLabel || "other";
      const content = typeof message?.content==="string" ? message.content : JSON.stringify(message?.content||"");
      sections[label] = (sections[label]||0) + estimateTokens(content);
    }
    recordLLMMetric({
      turn:Number.isFinite(opts.turn) ? opts.turn : null,
      label:opts.label || "",
      model:metricModel,
      promptChars:promptText.length,
      promptTokens:Number.isFinite(usage?.prompt_tokens) ? usage.prompt_tokens : estimateTokens(promptText),
      promptTokensExact:Number.isFinite(usage?.prompt_tokens),
      promptSections:sections,
      outputChars:String(text||"").length,
      outputTokens:Number.isFinite(usage?.completion_tokens) ? usage.completion_tokens : estimateTokens(text),
      outputTokensExact:Number.isFinite(usage?.completion_tokens),
      hitMaxTokens:streamHitLength || (Number.isFinite(usage?.completion_tokens) && Number.isFinite(opts.maxTokens) && usage.completion_tokens>=opts.maxTokens),
      firstTokenMs:firstTokenAt ? Math.round(firstTokenAt-startedAt) : null,
      totalMs:Math.round(endedAt-startedAt),
      maxTokens:opts.maxTokens ?? null,
      error:error ? (error.message || String(error)) : ""
    });
  };
  try{
    signal?.throwIfAborted();
    const provider = opts.provider || LLM_PROVIDER;
    let res;
    if(isSingleMode()){
      const cfg = singleLLMConfig();
      if(!cfg) throw new Error("单机模式还没配置 AI：请在首页点「我的 AI」，填写 API 地址、模型名和密钥。");
      metricModel = cfg.model;
      const url = cfg.base.replace(/\/$/, "") + "/chat/completions";
      const headers = {"Content-Type":"application/json",...(cfg.key ? {Authorization:"Bearer "+cfg.key} : {})};
      const payload = {model:cfg.model,messages,temperature:Number.isFinite(opts.temperature) ? opts.temperature : 0.95,
        max_tokens:Number.isFinite(opts.maxTokens) ? Math.max(512,Math.min(8192,Math.round(opts.maxTokens))) : 1800};
      const native = typeof window!=="undefined" && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
      const llmPlugin = native && window.Capacitor.Plugins && window.Capacitor.Plugins.NativeLLM;
      if(llmPlugin){
        const text = await nativeLLMStream(llmPlugin,url,headers,payload,signal,progress,value=>{ usage=value; });
        finish(text);
        return text;
      }
      const httpPlugin = native && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
      if(httpPlugin){
        // APK 内用原生 HTTP，绕过 WebView 的 CORS 限制；非流式
        let r;
        try{
          r = await waitForModelRequest(httpPlugin.request({
            url,method:"POST",headers,data:{...payload,stream:false},
            responseType:"json", connectTimeout:120000, readTimeout:120000
          }),signal);
        }catch(e){
          signal?.throwIfAborted();
          throw new Error("无法连接 AI 接口（检查「我的 AI」里的地址、密钥或网络）");
        }
        signal?.throwIfAborted();
        let data = r && r.data;
        if(typeof data==="string"){ try{ data=JSON.parse(data); }catch(e){} }
        if(!r || r.status<200 || r.status>=300){
          throw new Error("AI 服务返回错误（"+((r&&r.status)||"?")+"）"+(data?("："+String(JSON.stringify(data)).slice(0,120)):""));
        }
        usage = data?.usage || null;
        const content = modelContent(data,progress);
        finish(content);
        return content;
      }
      try{
        res = await fetch(url, {
          method:"POST",
          headers,
          body:JSON.stringify({...payload,stream:true}),
          signal
        });
      }catch(e){
        signal?.throwIfAborted();
        throw new Error("无法连接 AI 接口（检查「我的 AI」里的地址、密钥或网络/CORS）");
      }
      if(!res.ok){
        const text = await res.text().catch(()=> "");
        throw new Error("AI 服务返回错误（"+res.status+"）"+(text?("："+text.replace(/\s+/g," ").slice(0,120)):""));
      }
    } else {
      metricModel = provider || "";
      res = await fetch("/api/chat", {
        method:"POST",
        headers:{"Content-Type":"application/json", Authorization:"Bearer "+AUTH.token},
        body:JSON.stringify({ messages, ...(provider ? {provider} : {}), ...(Number.isFinite(opts.temperature) ? { temperature: opts.temperature } : {}), ...(Number.isFinite(opts.maxTokens) ? { maxTokens: opts.maxTokens } : {}) }),
        signal
      });
      if(!res.ok){
        const data = await res.json().catch(()=>({}));
        throw new Error(data.error || "AI 服务暂时不可用");
      }
    }
    if((res.headers.get("content-type")||"").includes("application/json")){
      const data = await res.json();
      signal?.throwIfAborted();
      usage = data?.usage || null;
      const content = modelContent(data,progress);
      finish(content);
      return content;
    }

    if(!res.body) throw new Error("AI 未返回剧情，请重试");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", full = "", complete = false, previewLength = 0;
    function consume(line){
      if(!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if(payload==="[DONE]"){ complete = true; return; }
      let item;
      try{ item = JSON.parse(payload); }catch(e){ return; }
      if(item.error) throw new Error("AI 服务中断了这段剧情");
      if(item.usage) usage = item.usage;
      const choice = item.choices?.[0];
      if(choice?.finish_reason==="length") streamHitLength = true;
      if(choice?.finish_reason==="stop") complete = true;
      const content = choice?.delta?.content;
      if(typeof content==="string"){
        full += content;
        if(full.length>MAX_MODEL_CONTENT) throw new Error("AI 返回的内容过长");
      }
    }
    try{
      while(!complete){
        const {done,value} = await reader.read();
        if(done){ consume(buffer + decoder.decode()); break; }
        const lines = (buffer + decoder.decode(value,{stream:true})).split("\n");
        buffer = lines.pop();
        for(const line of lines){
          consume(line);
          if(complete) break;
        }
        if(full.length!==previewLength){
          progress(full);
          previewLength = full.length;
        }
      }
    }finally{
      await reader.cancel().catch(()=>{});
    }
    if(!full.trim()) throw new Error("AI 未返回剧情，请重试");
    signal?.throwIfAborted();
    if(full.length!==previewLength) progress(full);
    finish(full);
    return full;
  }catch(error){
    finish("",error);
    throw error;
  }
}

function streamPreview(text){
  const match = text.slice(0,2500).match(/"narration"\s*:\s*"((?:\\.|[^"\\])*)/);
  const el = $("stream-preview");
  if(!el || !match?.[1]) return;
  const preview = match[1].replace(/\\n/g," ").replace(/\\"/g,'"').slice(0,160);
  if(el.textContent!==preview) el.textContent = preview;
}
