import {clients,install} from './clients.mjs';
// One newline-delimited JSON request per reply. No TCP listener or shell.
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {handleApi} from '../server.js';

async function request({route,method,data}){
  if(typeof route!=='string'||!['GET','PUT','POST','DELETE'].includes(method))throw Error('Invalid request');
  if(route==='install-cli' && method==='POST')return {status:200,body:install()};
  const url=new URL('/api/'+route,'http://localhost');
  if(!url.pathname.startsWith('/api/'))throw Error('Invalid API route');
  if(method==='POST' && (url.pathname.endsWith('/switch')||url.pathname==='/api/restore') &&
     data?.dryRun!==true && !/^[a-f0-9]{64}$/.test(data?.revision||'')){
    throw Error('Review the configuration changes first.');
  }
  const req=Readable.from(data===undefined||data===null?[]:[Buffer.from(JSON.stringify(data))]);
  req.method=method;
  req.headers={'content-type':'application/json'};
  let status=500,body;
  await handleApi(req,{
    writeHead(code){status=code},
    end(text){body=JSON.parse(text)}
  },url);
  if(route==='state' && status===200)body.clients=clients();
  return {status,body};
}

const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
for await(const line of lines){
  let result;
  try{result=await request(JSON.parse(line))}
  catch(e){result={status:e.statusCode||400,body:{error:e.message}}}
  process.stdout.write(JSON.stringify(result)+'\n');
}
