import p from 'node:path'
import c from './core.cjs'

const field=value=>typeof value==='string'?value:''
const fold=s=>field(s).normalize().toLowerCase()
const embedded=id=>field(id).match(/::(\/.*)$/)?.[1]
function findRow(rows,id){
 if(!id)return
 const exact=rows.filter(w=>w.id===id)
 if(exact.length===1)return exact[0]
 // Host-qualified IDs may wrap the raw ID. Only accept a delimited, unique match.
 const related=rows.filter(w=>w.id&&([':', '/', '|'].some(sep=>
  w.id.endsWith(sep+id)||id.endsWith(sep+w.id))||
  (embedded(id)&&embedded(id)===w.path)))
 if(related.length===1)return related[0]
}
export function reason(e){
 return ({EPERM:'权限不足',EACCES:'权限不足',ENOTDIR:'路径中有非目录项',ELOOP:'禁止符号链接或联接',ENOENT:'目录不存在'})[e.code]||
  (e.code?'系统错误 '+e.code:e.message)
}
export async function locate(orca,rules,event){
 const failures=[]
 async function read(method){
  try{return await orca.host.call(method,{})}
  catch{failures.push(method+' 调用失败')}
 }
 // Only supplement a partial frame event with a compatible host snapshot.
 let id=field(event?.workspaceId),name=field(event?.displayName)
 if(!id||!name){
  const ctx=await read('workspace.readContext')
  if((!id||id===ctx?.workspaceId)&&(!name||name===ctx?.displayName)){
   id||=field(ctx?.workspaceId)
   name||=field(ctx?.displayName)
  }
 }
 const result=await read('workspace.list')
 const rows=result?.workspaces||[]
 const row=findRow(rows,id)
 let ownerPath=''
 let outside='',remote='',source='',match,ambiguous=false
 function attempt(path,step){
  if(!path||match)return
  match=c.target(rules,path)
  if(match){remote=path;source=step}
  else{outside||=path;failures.push(step+' 未找到对应的本地文件夹')}
 }
 if(row)attempt(row.path,'工作区 ID')
 else failures.push(id?'工作区 ID 未唯一匹配':'未收到 workspaceId')
 attempt(embedded(id),'ID 内路径')
 let projectName=field(row?.project)
 const names=new Set([projectName,name].filter(Boolean).map(fold))
 if(!match&&(row?.projectId||names.size)){
  const data=await read('project.list')
  const projects=data?.projects||[]
  const owners=projects.filter(x=>row?.projectId&&x.id===row.projectId&&(!row.hostId||!x.hostId||row.hostId===x.hostId))
  if(owners.length===1){
   ownerPath=owners[0].path
   attempt(owners[0].path,'所属项目主目录')
   projectName||=field(owners[0].name)
   if(projectName)names.add(fold(projectName))
  }
  if(!match&&names.size){
   // Multiple worktrees of the same project can refer to a single main directory.
   const paths=new Set()
   for(const x of projects)if(names.has(fold(x.name))&&x.path)paths.add(x.path)
   for(const w of rows){
    if(!names.has(fold(w.name))&&!names.has(fold(w.project)))continue
    const owner=projects.find(x=>w.projectId&&x.id===w.projectId&&(!w.hostId||x.hostId===w.hostId))
    const path=c.target(rules,w.path)?w.path:owner?.path||w.path
    if(path)paths.add(path)
   }
   ambiguous=paths.size>1
   if(ambiguous)failures.push('同名项目路径不唯一')
   else if(paths.size===1&&!result?.truncated&&!data?.truncated)attempt([...paths][0],'唯一名称')
   else failures.push(paths.size?'列表被截断，无法确认名称唯一':'列表未找到同名路径')
  }
 }
 if(!match&&!ambiguous&&names.size){
  const hits=[]
  let incomplete=false
  const wanted=fold(projectName||name)
  for(const root of new Set(rules.map(r=>r.local))){
   try{
    for(const e of c.list(root,root))if(e.dir&&fold(e.name)===wanted)hits.push({root,file:e.path})
   }catch{incomplete=true}
  }
  if(hits.length===1&&!incomplete){match=hits[0];source='本地唯一同名目录'}
  else{
   ambiguous=hits.length>1
   failures.push(incomplete?'本地根目录读取不完整':ambiguous?'多个本地同名目录':'未找到本地同名目录')
  }
 }
 const root=match?.root||rules[0]?.local
 let file=root,message=''
 if(match){
  try{c.checked(root,match.file,true);file=match.file}
  catch(e){
   message=e.code==='ENOENT'?'本地缺少该文件夹（'+match.file+'）':'本地文件夹校验未通过（'+reason(e)+'，'+match.file+'）'
  }
 }else if(ambiguous)message='有多个同名项目或文件夹，无法唯一确定当前项目'
 else if(outside)message='本地缺少对应的项目文件夹，已显示同步目录。'
 else if(!id&&!name)message='没有收到当前项目信息'
 else message='无法从工作区列表或项目名称确定当前项目路径'
 if(message)failures.push(message)
 const diagnostic=[
  '插件版本 1.0.1','workspaceId '+(id||'未收到'),'displayName '+(name||'未收到'),
  'workspace.list '+(result?rows.length+' 条，截断 '+(result.truncated?'是':'否'):'不可用'),
  '定位方式 '+(source||'回到根目录'),'远程路径 '+(remote||outside||'未取得'),
  '本地路径 '+(match?.file||'未换算'),'失败步骤 '+(failures.join('；')||'无')
 ].join('\n')
 return {root,file,message,diagnostic,remotePath:remote||ownerPath||outside,retry:!match||source==='本地唯一同名目录'}
}
