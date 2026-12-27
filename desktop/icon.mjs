// Render the same four bars as the web wordmark, at macOS icon resolution.
import {deflateSync,crc32} from 'node:zlib';
import {mkdirSync,writeFileSync} from 'node:fs';
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
function chunk(name,data){
  const body=Buffer.concat([Buffer.from(name),data]);
  return Buffer.concat([u32(data.length),body,u32(crc32(body))]);
}
const size=1024,stride=1+4*size,pixels=Buffer.alloc(stride*size);
const bars=[[281,118],[435,215],[589,176],[743,94]];
for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const d=Math.hypot(Math.max(0,Math.abs(x-512)-250),Math.max(0,Math.abs(y-512)-250));
  if(d>174)continue;
  const mark=bars.some(([cx,h])=>Math.hypot(x-cx,Math.max(0,Math.abs(y-512)-h))<44);
  const shine=Math.round(24*(1-y/size));
  pixels.set(mark?[182,249,211,255]:[12,60+shine,52+shine,255],y*stride+1+x*4);
}
mkdirSync('icons',{recursive:true});
writeFileSync('icons/icon.png',Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
  chunk('IHDR',Buffer.concat([u32(size),u32(size),Buffer.from([8,6,0,0,0])])),
  chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]));
