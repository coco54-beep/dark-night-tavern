"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");

test("static delivery and revalidation", {timeout:15000}, async t=>{
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"tavern-static-"));

  for(const folder of ["js","models"]) fs.mkdirSync(path.join(dir,folder));
  for(const file of ["serve.js","qwen-images.js","js/qwen-workflow.js"]){
    fs.copyFileSync(path.join(__dirname,"..",file),path.join(dir,file));
  }
  const html = "hello".repeat(50000);
  const index = path.join(dir,"index.html");
  fs.writeFileSync(index,html);
  const model = Buffer.alloc(2**21,127);
  fs.writeFileSync(path.join(dir,"models/test.onnx"),model);
  const child = spawn(process.execPath,["serve.js"],{
    cwd:dir,env:{...process.env,TAVERN_PORT:"0",TAVERN_DATA_DIR:path.join(dir,"data")},
    stdio:["ignore","pipe","inherit"]
  });
  t.after(async ()=>{
    if(child.exitCode===null && !child.signalCode){
      const exit = once(child,"exit");
      child.kill();
      await exit;
    }
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const [line] = await once(child.stdout,"data",{signal:AbortSignal.timeout(5000)});
  const base = "http://127.0.0.1:"+String(line).match(/localhost:(\d+)/)[1];
  const first = await fetch(base);
  assert.equal(first.headers.get("content-encoding"),"gzip");
  assert.equal(await first.text(),html);
  const tag = first.headers.get("etag");
  assert.ok(tag);
  const headers = {"If-None-Match":tag};
  assert.equal((await fetch(base,{headers})).status,304);
  fs.writeFileSync(index,html+"!");
  const changed = await fetch(base,{headers:{...headers,"Accept-Encoding":"gzip;q=0"}});
  assert.equal(changed.status,200);
  assert.equal(changed.headers.get("content-encoding"),null);
  assert.equal(await changed.text(),html+"!");
  const url = base+"/models/test.onnx";
  const head = await fetch(url,{method:"HEAD"});
  assert.equal(head.headers.get("content-length"),String(model.length));
  assert.equal(await head.text(),"");
  const binary = await fetch(url);
  assert.equal(binary.headers.get("content-encoding"),null);
  assert.deepEqual(Buffer.from(await binary.arrayBuffer()),model);
});
