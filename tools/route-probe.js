// Assert the CLI selects the generated route without using a real provider or credentials.
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';

export async function localRoute(){
  const seen=[];
  const server=http.createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    if(req.method==='GET'){
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({object:'list',data:[{id:'modelcfg-test',object:'model'}]}));
      return;
    }
    const {model,stream}=JSON.parse(body||'{}');
    seen.push({path:req.url,model,auth:req.headers.authorization});
    const reply={id:'chatcmpl-fixture',created:1,model,choices:[{index:0,finish_reason:'stop'}]};
    const message={role:'assistant',content:'OK'};
    if(stream){
      reply.object='chat.completion.chunk';
      reply.choices[0].delta=message;
      res.setHeader('content-type','text/event-stream');
      res.end('data: '+JSON.stringify(reply)+'\n\ndata: [DONE]\n\n');
    }else{
      reply.object='chat.completion';
      reply.choices[0].message=message;
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify(reply));
    }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {
    provider:{baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',api:'openai',key:'fixture-key'},
    close:()=>server.close(),
    async check(id,home){
      const args=id==='copilot'?['-p','Reply OK','--no-ask-user','--no-custom-instructions']:['-p','Reply OK'];
      const env={PATH:process.env.PATH,HOME:home,CI:'true',NO_COLOR:'1',NO_PROXY:'127.0.0.1,localhost',
        HTTPS_PROXY:'http://127.0.0.1:1',HTTP_PROXY:'http://127.0.0.1:1',COPILOT_AUTO_UPDATE:'false'};
      const task=promisify(execFile)(id,args,{timeout:45000,cwd:home,env});
      task.child.stdin.end();
      try{await task}catch(err){console.error(err.stderr?.slice(-700));throw Error(id+' local probe failed');}
      assert.ok(seen.some(r=>r.path==='/v1/chat/completions' && r.model==='modelcfg-test' &&
        r.auth==='Bearer fixture-key'),'No matching request at the local provider');
    }
  };
}
