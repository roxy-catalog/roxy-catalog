'use strict';
const status=document.getElementById('status');
const set=t=>status.textContent=t;
async function tab(){const [t]=await chrome.tabs.query({active:true,currentWindow:true});if(!t?.id)throw Error('找不到当前标签页');return t;}
async function send(type,domain){const t=await tab();if(!new URL(t.url).hostname.endsWith(domain))throw Error('请先打开 '+domain+' 的网页');return chrome.tabs.sendMessage(t.id,{type});}
document.getElementById('capture').onclick=async()=>{try{const t=await tab();const host=new URL(t.url).hostname;if(!['roxy-catalog.github.io','raw.githack.com'].includes(host))throw Error('请打开 Roxy Catalog');const r=await chrome.tabs.sendMessage(t.id,{type:'ROXY_CATALOG_STATUS'});set(JSON.stringify(r,null,2));}catch(e){set('无法读取：'+e.message)}};
document.getElementById('inspect').onclick=async()=>{try{const r=await send('ROXY_BC_INSPECT','businesscentral.dynamics.com');set(JSON.stringify(r,null,2));}catch(e){set('无法检查：'+e.message)}};
document.getElementById('copy').onclick=()=>set('请先使用 Catalog 已有的六列复制功能。本扩展尚未实现自动传输，不会声称已完成自动下单。');
