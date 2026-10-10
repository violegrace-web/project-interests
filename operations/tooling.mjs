import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';

export const directory=dirname(fileURLToPath(import.meta.url));
const project=process.env.PI_COMPOSE_PROJECT||'project-interests-prod';
if(!/^project-interests-[a-z0-9-]{1,50}$/.test(project))throw new Error('PI_COMPOSE_PROJECT must stay in the project-interests namespace');
export const composeArgs=['compose','--project-name',project,'--env-file',resolve(directory,'.env.production'),'-f',resolve(directory,'compose.yaml')];
export function command(args,{input,output,signal}={}){
  return new Promise((resolvePromise,reject)=>{
    const child=spawn('docker',args,{stdio:[input?'pipe':'ignore',output?'pipe':'pipe','pipe'],windowsHide:true,signal});
    let result='',error='';
    child.stdout.on('data',chunk=>{if(!output&&result.length<1000000)result+=chunk;});
    child.stderr.on('data',chunk=>{if(error.length<16000)error+=chunk;});
    if(output){child.stdout.pipe(output);output.on('error',cause=>{child.kill();reject(cause);});}
    if(input){input.pipe(child.stdin);input.on('error',cause=>{child.kill();reject(cause);});child.stdin.on('error',cause=>{if(cause.code!=='EPIPE')reject(cause);});}
    child.on('error',reject);
    child.on('close',code=>code===0?resolvePromise(result.trim()):reject(new Error(`Docker command failed (${code}): ${error.slice(-4000)}`)));
  });
}
export function sql(container,statement){return command(['exec',container,'psql','--no-password','-X','-v','ON_ERROR_STOP=1','-U','restore','-d','project_interests_restore','-At','-c',statement]);}
export function quoteIdentifier(value){return '"'+value.replaceAll('"','""')+'"';}
