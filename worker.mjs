import {dispatch} from './mappings.mjs'
import {locate,reason} from './resolve.mjs'
import p from 'node:path'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import c from './core.cjs'

const run=promisify(execFile)
const key='lastFolder'
export async function launch(file,op,platform=process.platform,start=spawn,systemRoot=process.env.SystemRoot){
 const reveal=op==='reveal'
 const opts={windowsHide:true,timeout:15000}
 if(platform==='darwin')return run('/usr/bin/open',reveal?['-R',file]:[file],opts)
 c.check(platform==='win32','仅支持 macOS 和 Windows')
 const args=reveal?['/select,',file]:[file]
 return new Promise((resolve,reject)=>{
  const child=start(p.win32.join(systemRoot,'explorer.exe'),args,{stdio:'ignore',shell:false,windowsHide:false})
  child.once('error',reject)
  child.once('spawn',()=>{child.unref();resolve()})
 })
}
export async function handle(orca,q,rules){
 const roots=rules.map(r=>r.local)
 let {root,file,op}=q
 const location=op==='init'?await locate(orca,rules,q.context):null
 if(location)({root,file}=location)
 c.check(roots.includes(root))
 if(['init','visit','list'].includes(op)){
  let entries
  try{entries=c.list(root,file)}catch(e){
   if(location){
    const message='本地文件夹校验未通过（'+reason(e)+'，'+file+'）'
    location.message=message
    location.diagnostic+='\n读取目录失败 '+message
    file=root
    try{entries=c.list(root,root)}catch{entries=[]}
   }else throw e
  }
  if(op==='visit')await orca.storage.set(key,{root,file}).catch(()=>{})
  const last=op==='init'?await orca.storage.get(key).catch(()=>null):null
  return {...location,root,file,entries,roots,last:roots.includes(last?.root)?last:null}
 }
 c.check(['open','folder','reveal'].includes(op),'未知操作')
 const stat=c.checked(root,file,op==='folder')
 if(op==='open')c.safeOpen(file,stat)
 if(op==='folder')c.check(!/\.(app|bundle|workflow|pkg|framework|plugin)([\\/]|$)/i.test(file),'禁止启动应用包')
 try{await launch(file,op)}catch(e){
  const name=op==='open'?'默认应用':process.platform==='win32'?'资源管理器':'访达'
  const detail=({ENOENT:'找不到程序或目标路径',EACCES:'访问被拒绝',EPERM:'系统不允许启动'})[e.code]||'请检查应用和访问权限'
  throw Error(name+'启动失败，'+detail+(e.code?'（'+e.code+'）':''))
 }
 return {}
}
export default function activate(orca){
 orca.panels.handle('files',async q=>{
  try{return await dispatch(orca,q,handle)}
  catch(e){return {error:e.code?'无法访问该路径，请检查目录、同步状态和权限':e.message}}
 })
}
