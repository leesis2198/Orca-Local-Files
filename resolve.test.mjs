import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import p from 'node:path'
import {locate} from './resolve.mjs'

function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(p.join(import.meta.dirname,'.test-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const rules=[{local:root}]
 for(const name of ['PongBot','中文','子目录/项目'])fs.mkdirSync(p.join(root,name),{recursive:true})
 const locateWith=async({id,name,rows=[],projects=[],event,truncated=false,fail=false}={})=>{
  const orca={host:{call:async method=>{
   if(method==='workspace.readContext')return {workspaceId:id,displayName:name,terminals:[{title:'private-terminal'}]}
   if(method==='workspace.list'){
    if(fail)throw Error('private-error')
    return {workspaces:rows,truncated}
   }
   if(method==='project.list')return {projects}
   throw Error('Unexpected call')
  }}}
  return locate(orca,rules,event)
 }
 return {root,rules,locateWith}
}
test('带主机前缀的 ID 优先于内嵌路径，事件上下文优先于旧快照',async t=>{
 const {root,locateWith}=fixture(t)
 const id='repo::/r/中文'
 const result=await locateWith({id:'stale',event:{workspaceId:id,displayName:'PongBot'},rows:[{id:'runtime:mac:'+id,path:'/r/PongBot'}]})
 assert.equal(result.file,p.join(root,'PongBot'))
 assert.match(result.diagnostic,/定位方式 工作区 ID/)
})
test('列表异常或截断时从 ID 提取，非法路径不可越界',async t=>{
 const {root,locateWith}=fixture(t)
 for(const fail of [true,false]){
  const result=await locateWith({id:'repo::/r/中文',truncated:true,fail})
  assert.equal(result.file,p.join(root,'中文'))
  assert.match(result.diagnostic,/ID 内路径/)
  assert.doesNotMatch(result.diagnostic,/private-error/)
 }
 for(const id of ['repo::/r/../bad','repo:://server/share','repo::/r/CON']){
  assert.equal((await locateWith({id})).file,root)
 }
})
test('唯一工作区名、项目名或 displayName 映射到嵌套目录',async t=>{
 const {root,locateWith}=fixture(t)
 for(const source of [{rows:[{name:'别名'}]},{rows:[{project:'别名'}]},{projects:[{name:'别名'}]}]){
  Object.values(source)[0][0].path='/r/子目录/项目'
  const result=await locateWith({...source,name:'别名'})
  assert.equal(result.file,p.join(root,'子目录','项目'))
  assert.match(result.diagnostic,/唯一名称/)
 }
})
test('根外 worktree 通过 projectId 定位所属主目录',async t=>{
 const {root,locateWith}=fixture(t)
 const result=await locateWith({id:'tree',name:'branch',rows:[{id:'tree',path:'/tmp/w',projectId:'p',hostId:'runtime:mac'}],projects:[{id:'p',hostId:'runtime:mac',path:'/r/PongBot'}]})
 assert.equal(result.file,p.join(root,'PongBot'))
 assert.match(result.diagnostic,/所属项目主目录/)
})
test('本地唯一同名目录、多个映射同名和远端重名',async t=>{
 const {root,rules,locateWith}=fixture(t)
 assert.equal((await locateWith({name:'pongbot'})).file,p.join(root,'PongBot'))
 const rows=[{name:'PongBot',path:'/r/a'},{name:'PongBot',path:'/r/b'}]
 assert.match((await locateWith({name:'PongBot',rows})).message,/多个同名/)
 const second=p.join(root,'other')
 fs.mkdirSync(p.join(second,'PongBot'),{recursive:true})
 rules.push({remote:'/r2',local:second})
 assert.match((await locateWith({name:'PongBot'})).message,/多个同名/)
})
test('根目录回退区分无信息、未识别、无本地匹配、缺失、非目录和链接',async t=>{
 const {root,locateWith}=fixture(t)
 fs.writeFileSync(p.join(root,'file'),'')
 fs.symlinkSync(root,p.join(root,'link'),'junction')
 for(const [id,pattern] of [[null,/没有收到/],['xyz',/无法从工作区列表/],['p::/outside/project',/本地缺少/],['p::/r/missing',/本地缺少/],['p::/r/file',/校验未通过.*不是文件夹/],['p::/r/link',/校验未通过.*符号链接/]]){
  const result=await locateWith({id})
  assert.equal(result.file,root)
  assert.match(result.message,pattern)
  assert.ok(result.diagnostic.includes(result.message))
 }
})
test('诊断仅含当前项目信息、汇总数量和步骤',async t=>{
 const {locateWith}=fixture(t)
 const {diagnostic}=await locateWith({id:'p::/r/PongBot',name:'当前',rows:[{id:'private-id',path:'/private-path',name:'private-name'}],truncated:true})
 for(const value of ['1.0.0','workspaceId p::/r/PongBot','displayName 当前','1 条，截断 是','远程路径 /r/PongBot','本地路径','失败步骤'])assert.ok(diagnostic.includes(value))
 assert.doesNotMatch(diagnostic,/private/)
})
