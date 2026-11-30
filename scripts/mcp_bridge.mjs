// Minimal MCP stdio client. Only starts the selected server, lists tools and calls it.
import {spawn, spawnSync} from 'node:child_process';
import readline from 'node:readline';

let child = null, buffer = '', sequence = 0, diagnostics = '';
const pending = new Map();
const output = value => process.stdout.write(JSON.stringify(value) + '\n');
function kill() {
  if (!child) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide:true, stdio:'ignore'});
  else child.kill('SIGTERM');
  child = null;
}
function rpc(method, params, timeout) {
  const id = ++sequence;
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => {pending.delete(id); reject(new Error('timeout:'+method));},timeout);
    pending.set(id,{resolve,reject,timer});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
  });
}
function consume(chunk) {
  buffer += chunk.toString('utf8');
  let nl;
  while ((nl=buffer.indexOf('\n'))>=0) {
    const line=buffer.slice(0,nl).trim(); buffer=buffer.slice(nl+1);
    let message; try {message=JSON.parse(line);} catch {continue;}
    if (message.id !== undefined && pending.has(message.id)) {
      const p=pending.get(message.id); pending.delete(message.id); clearTimeout(p.timer);
      message.error ? p.reject(new Error('rpc_error:'+JSON.stringify(message.error).slice(0,500))) : p.resolve(message.result);
    } else if (message.id !== undefined && message.method) {
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Client request unsupported in one-tool pilot'}})+'\n');
    }
  }
  if(buffer.length>16_000_000) buffer='';
}
async function execute(command) {
  if(command.method==='boot') {
    const p=command.params;
    if(child) throw new Error('already_started');
    if(!['npx','bunx'].includes(p.runner)) throw new Error('unsupported_runner');
    // cmd metacharacters are forbidden; metadata cannot add shell operations.
    if(!Array.isArray(p.args)||p.args.some(a=>typeof a!=='string'||/[&|<>^%!;\r\n"`]/.test(a))) throw new Error('unsupported_launch_arguments');
    const bin=process.platform==='win32' ? (process.env.ComSpec||'cmd.exe') : p.runner;
    const args=process.platform==='win32' ? ['/d','/s','/c',p.runner,...p.args] : p.args;
    child=spawn(bin,args,{cwd:p.cwd,env:process.env,stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false});
    child.stdin.on('error',()=>{});
    child.stdout.on('data',consume);
    child.stderr.on('data',d=>{diagnostics=(diagnostics+d.toString()).slice(-2000);});
    const fail=e=>{for(const [id,p] of pending){clearTimeout(p.timer);p.reject(new Error(e));}pending.clear();};
    child.on('error',()=>fail('spawn_failed'));
    child.on('exit',code=>fail('server_exit:'+code));
    const info=await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'node-verified-pilot',version:'1.0'}},p.timeout_ms);
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const tools=[];let cursor;
    do {
      const page=await rpc('tools/list',cursor?{cursor}:{},p.timeout_ms);
      tools.push(...(page.tools||[]));cursor=page.nextCursor;
      if(tools.length>10000) throw new Error('excessive_tool_listing');
    } while(cursor);
    return {serverInfo:info.serverInfo,protocolVersion:info.protocolVersion,tools};
  }
  if(command.method==='call') {
    if(!child) throw new Error('not_started');
    return await rpc('tools/call',{name:command.params.name,arguments:command.params.arguments},command.params.timeout_ms);
  }
  throw new Error('unsupported_bridge_method');
}
const input=readline.createInterface({input:process.stdin});
for await (const line of input) {
  let command;
  try {command=JSON.parse(line);output({id:command.id,result:await execute(command)});}
  catch(e) {output({id:command?.id,error:String(e.message).slice(0,700)});}
}
kill();
process.on('exit',kill);
process.on('SIGTERM',()=>{kill();process.exit(0);});
