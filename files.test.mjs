import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import p from 'node:path'
import vm from 'node:vm'
import c from './core.cjs'
import {EventEmitter} from 'node:events'
import activate,{handle,launch} from './worker.mjs'

const win=p.win32
test('Windows 模拟：不同盘符、中文、分隔符及自动识别嵌套项目',()=>{
 for(const local of ['D:/Sync/','d:\\Sync','D:\\Sync\\']){
  const root=c.absolute(local,win)
  const [file]=c.candidates(root,'/Users/example/Sync/项目/文档',win)
  assert.equal(file.slice(1),':\\Sync\\项目\\文档')
  assert.ok(c.inside(root,'d:/Sync/文档',win))
  assert.ok(!c.inside(root,'D:/Sync2',win))
  assert.ok(!c.inside(root,'E:/Sync',win))
 }
})
test('拒绝越界、设备、数据流和网络目录',()=>{
 for(const path of ['/r/../x','/r/foo:bar','/r/NUL.txt','/r/a\\b','//server/x'])assert.deepEqual(c.candidates('D:/Sync',path,win),[])
 for(const path of ['D:relative','D:/','//host/share'])assert.throws(()=>c.absolute(path,win))
})
test('真实本地目录与模拟远程宿主：切换、回退、记忆、按层列出、安全校验',async t=>{
 const tmp=fs.realpathSync(fs.mkdtempSync(p.join(import.meta.dirname,'.test-')))
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
 const root=p.join(tmp,'根'),project=p.join(root,'项目')
 fs.mkdirSync(project,{recursive:true})
 const rules=[{remote:'/r',local:root}]
 let id='a',saved
 const orca={host:{call:async method=>method==='workspace.readContext'?{workspaceId:id}:{workspaces:[
  {id:'a',path:'/r/项目',hostId:'runtime:mac'},{id:'b',path:'/other'},{id:'c',path:'/r/missing'}
 ]}},storage:{get:async()=>saved,set:async(k,v)=>{saved=v}}}
 const init=()=>handle(orca,{op:'init'},rules)
 assert.equal((await init()).file,project)
 for(id of ['b','c',null,'unknown'])assert.equal((await init()).file,root)

 await handle(orca,{op:'visit',root,file:project},rules)
 assert.equal((await init()).last.file,project)
 const outside=p.join(tmp,'outside.txt')
 fs.writeFileSync(outside,'test')
 fs.symlinkSync(tmp,p.join(root,'escape'),'junction')
 fs.linkSync(outside,p.join(project,'hard.txt'))
 assert.deepEqual(c.list(root,root).map(e=>e.name),['项目'])
 for(const file of [outside,p.join(root,'escape','outside.txt'),p.join(project,'hard.txt'),root+p.sep+'..'+p.sep+'outside.txt']){
  assert.throws(()=>c.checked(root,file,false))
 }
 for(const [name,data] of [['test.cmd','echo'],['test.txt','#!'],['test.pdf','MZ']]){
  const file=p.join(project,name)
  fs.writeFileSync(file,data)
  assert.throws(()=>c.safeOpen(file,c.checked(root,file,false)))
 }
})
test('面板脚本语法、后台注册与首次设置',async()=>{
 const html=fs.readFileSync(new URL('./panel.html',import.meta.url),'utf8')
 new vm.Script(html.split('<script>')[1].split('</script>')[0])
 let request
 activate({storage:{get:async()=>null},panels:{handle:(name,fn)=>{assert.equal(name,'files');request=fn}}})
 const result=await request({op:'init'})
 assert.equal(result.setup,true)
})
test('模拟 HTML 面板：展开、刷新保留、筛选不重读、上一级、复制路径、切换、回根、重试与诊断',async()=>{
 class Element{
  value=""
  contains(){return true}
  children=[]
  append(node){this.children.push(node)}
  replaceChildren(){this.children=[]}
  get childElementCount(){return this.children.length}
  setAttribute(){}
 }
 const elements={},ops=[]
 const document={addEventListener(){},createElementNS:()=>new Element(),createElement:()=>new Element(),querySelector:s=>elements[s]??=new Element()}
 let savedRules,chosen="",folderRequest,failOpen=false
 let change,project='/root/a',pending,delayed=false,copied,received
 const orca={on:(event,cb)=>{assert.equal(event,'workspace.changed');change=cb},
  host:{call:async(method,{input})=>{
   assert.equal(method,'plugin.request')
   ops.push(input.op)
   if(input.op==='pick')return {output:{folder:chosen}}
   if(input.op==='saveFolder'){savedRules=input;return {output:{}}}
   if(['open','reveal'].includes(input.op)){
    assert.equal(input.file,'D:/项目/使用说明.MD')
    return {output:{}}
   }
   if(input.op==='folder'){
    folderRequest=input
    return {output:failOpen?{error:'资源管理器启动失败（EPERM）'}:{}}
   }
   received=input.context
   if(delayed)return {output:{root:'/root',file:'/root',roots:['/root'],retry:true,message:'没有收到当前项目信息',entries:[]}}
   const file=input.file||project
   return {output:{diagnostic:'当前项目诊断',file,root:'/root',roots:['/root'],entries:[{path:file+'/sub',name:'sub',dir:true},{path:'D:/项目/使用说明.MD',name:'使用说明.MD',dir:false}]}}
  }}}
 const html=fs.readFileSync(new URL('./panel.html',import.meta.url),'utf8')
 vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{
  document,orca,window:{scrollTo(){}},setTimeout:fn=>{pending=fn;return 1},clearTimeout:()=>{pending=null},
  navigator:{clipboard:{writeText:async text=>{copied=text}}}
 })
 const tick=()=>new Promise(resolve=>setImmediate(resolve))
 await tick()
 assert.deepEqual(ops,['init'])
 await elements.main.children[0].children[0].onclick()
 assert.deepEqual(ops,['init','list'])
 await elements['#refresh'].onclick()
 assert.deepEqual(ops,['init','list','list','list'])
 elements['#filter'].value='abc'
 elements['#filter'].oninput()
 assert.equal(elements['#count'].textContent,'0 / 2')
 elements['#filter'].value='SUB'
 elements['#filter'].oninput()
 assert.equal(elements['#count'].textContent,'1 / 2')
 assert.equal(ops.length,4)
 assert.equal(elements.main.children[1].hidden,false)
 await elements.main.children[0].children[1].onclick()
 assert.equal(elements['#path'].title,'/root/a/sub')
 assert.equal(elements['#filter'].value,'')
 await elements['#up'].onclick()
 assert.equal(elements['#path'].title,project)
 await elements['#folder'].onclick()
 assert.equal(folderRequest.file,project)
 assert.equal(folderRequest.root,'/root')
 assert.equal(elements['#actionStatus'].textContent,'')
 await elements.main.children[0].children[2].onclick()
 assert.equal(folderRequest.file,project+'/sub')
 assert.equal(elements['#actionStatus'].textContent,'')
 assert.equal(elements.main.children[2].children.length,3)
 for(const [index,op] of [[1,'open'],[2,'reveal']]){
  const action=elements.main.children[2].children[index].onclick()
  assert.equal(elements['#actionStatus'].textContent,'')
  await action
  assert.equal(ops.at(-1),op)
  assert.equal(elements['#actionStatus'].textContent,'')
 }
 await elements['#copyPath'].onclick()
 assert.equal(copied,project)
 project='/root/b'
 change({context:{workspaceId:'b'}})
 await tick()
 assert.equal(elements['#path'].title,project)
 failOpen=true
 await elements['#folder'].onclick()
 assert.equal(folderRequest.file,project)
 assert.match(elements['#actionStatus'].textContent,/EPERM/)
 await elements['#actionStatus'].children[0].onclick()
 assert.equal(copied,project)
 await elements['#root'].onclick()
 assert.equal(elements['#path'].title,'/root')
 await elements['#reload'].onclick()
 assert.equal(elements['#path'].title,project)
 delayed=true
 change({context:null})
 await tick()
 assert.equal(elements['#msg'].textContent,'没有收到当前项目信息')
 delayed=false
 project='/root/c'
 await pending()
 assert.equal(elements['#path'].title,project)
 change({context:{displayName:'新项目',terminals:[{title:'private'}]}})
 await tick()
 assert.equal(received.displayName,'新项目')
 assert.ok(!('terminals' in received))
 elements['#report'].focus=elements['#report'].select=()=>{}
 await elements['#copy'].onclick()
 assert.equal(copied,'当前项目诊断')
 elements['#morePanel'].hidden=true
 elements['#more'].onclick()
 assert.equal(elements['#morePanel'].hidden,false)
 await elements['#configure'].onclick()
 assert.equal(elements['#morePanel'].hidden,true)
 assert.equal(elements['#settings'].hidden,false)
 assert.equal(elements['#localFolder'].value,'/root')
 await elements['#chooseFolder'].onclick()
 assert.equal(savedRules,undefined)
 chosen='/new'
 await elements['#chooseFolder'].onclick()
 assert.equal(savedRules.local,chosen)
 assert.deepEqual(Object.keys(savedRules),['op','local'])
 assert.equal(ops.at(-1),'init')
 assert.equal(elements['#settings'].hidden,true)
})

test('Windows 模拟：资源管理器直接接收一个完整目录参数，失败可感知',async()=>{
 const folder=win.join('D:/Sync','中文 & 测试 (A)')
 const start=(exe,args,opts)=>{
  assert.equal(exe,win.join('C:/Windows','explorer.exe'))
  assert.deepEqual(args,[folder])
  assert.equal(opts.shell,false)
  assert.equal(opts.windowsHide,false)
  const child=new EventEmitter()
  child.unref=()=>{}
  queueMicrotask(()=>child.emit('spawn'))
  return child
 }
 await launch(folder,'folder','win32',start,'C:/Windows')
 const denied=()=>{
  const child=new EventEmitter()
  queueMicrotask(()=>child.emit('error',Object.assign(Error('denied'),{code:'EPERM'})))
  return child
 }
 await assert.rejects(launch(folder,'folder','win32',denied,'C:/Windows'),{code:'EPERM'})
})

test('Markdown 正常文档通过检查，伪装脚本被拦截',t=>{
 const root=fs.realpathSync(fs.mkdtempSync(p.join(import.meta.dirname,'.test-')))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const file=p.join(root,'使用说明.MD')
 fs.writeFileSync(file,'# 项目简介')
 c.safeOpen(file,c.checked(root,file,false))
 fs.writeFileSync(file,'#!/bin/sh')
 assert.throws(()=>c.safeOpen(file,c.checked(root,file,false)),/拒绝可执行文件/)
})

test('Windows 模拟：Markdown 默认打开与定位分别使用独立参数',async()=>{
 const file=win.join('D:/同步目录','使用说明 & 示例.md')
 for(const op of ['open','reveal']){
  const start=(exe,args,opts)=>{
   assert.equal(exe,win.join('C:/Windows','explorer.exe'))
   assert.deepEqual(args,op==='reveal'?['/select,',file]:[file])
   assert.equal(opts.shell,false)
   assert.equal(opts.windowsHide,false)
   const child=new EventEmitter()
   child.unref=()=>{}
   queueMicrotask(()=>child.emit('spawn'))
   return child
  }
  await launch(file,op,'win32',start,'C:/Windows')
 }
})

test('目录设置在更多菜单内，Markdown、Office 及常见文件按扩展名区分图标',()=>{
 const html=fs.readFileSync(new URL('./panel.html',import.meta.url),'utf8')
 assert.match(html,/<div id="morePanel" hidden>.*id="configure">更换本地同步目录…<\/button>/)
 assert.equal(html.match(/id="configure"/g).length,1)
 const script=html.split('<script>')[1].split('</script>')[0]
 const classify=vm.runInNewContext(script.slice(script.indexOf('const paths='),script.indexOf('function icon('))+'\nitem=>[fileType(item),paths[fileType(item)]]')
 const icons=new Set()
 for(const [name,kind] of Object.entries({'readme.MD':'markdown','计划.docx':'word','数据.XLSX':'sheet','demo.ppt':'slides','图纸.pdf':'pdf','data.json':'json','a.jpg':'image','a.csv':'table','a.mp3':'audio','a.mp4':'video','a.tar.gz':'archive','index.ts':'code','a.epub':'book','LICENSE':'file'})){
  const [type,path]=classify({name})
  assert.equal(type,kind)
  assert.ok(path&&!icons.has(path))
  icons.add(path)
 }
 assert.equal(classify({name:'draft.markdown'})[0],'markdown')
 assert.equal(classify({name:'draft.md',dir:true})[0],'folder')
})
