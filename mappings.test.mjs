import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import p from 'node:path'
import c from './core.cjs'
import {dispatch,chooseFolder} from './mappings.mjs'
import {handle} from './worker.mjs'

function fixture(t){
 const dir=fs.realpathSync(fs.mkdtempSync(p.join(import.meta.dirname,'.mapping-')))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 return dir
}
test('格式白名单扩展且继续阻止脚本、快捷方式、宏扩展和可执行文件头',t=>{
 const dir=fixture(t)
 for(const ext of 'doc xls ppt docx xlsx pptx odt ods odp tsv markdown epub heic avif bmp tiff rar zip 7z tar gz xz bz2 mp3 wav flac aac m4a ogg opus mp4 mkv avi mov m4v wmv webm'.split(' ')){
  const file=p.join(dir,'示例.'+ext.toUpperCase())
  fs.writeFileSync(file,'sample')
  c.safeOpen(file,c.checked(dir,file,false))
 }
 for(const ext of ['cmd','exe','ps1','sh','lnk','url','docm','xlsm','pptm','js','bat','zip']){
  const file=p.join(dir,'安全检查.'+ext)
  fs.writeFileSync(file,ext==='zip'?'MZ':'sample')
  assert.throws(()=>c.safeOpen(file,c.checked(dir,file,false)))
 }
})
test('模拟系统选择器：中文、取消、启动失败与固定参数',async()=>{
 const folder='D:\\同步 & 本地\\项目'
 const picked=await chooseFolder('win32',async(program,args,opts)=>{
  assert.ok(program.endsWith('powershell.exe'))
  assert.ok(args.includes('-STA'))
  assert.equal(opts.shell,false)
  return {stdout:Buffer.from(folder).toString('base64')}
 },'C:/Windows')
 assert.equal(picked,folder)
 assert.equal(await chooseFolder('win32',async()=>({stdout:''}),'C:/Windows'),'')
 assert.equal(await chooseFolder('darwin',async()=>({stdout:'/Users/me/项目/\n'})),'/Users/me/项目/')
 await assert.rejects(chooseFolder('darwin',async()=>{throw Error()}),/粘贴/)
})
test('只选本机目录，跟随不同远端用户及嵌套项目，拒绝链接和越界',async t=>{
 const dir=fixture(t)
 const local=p.join(dir,'同步')
 for(const path of ['项目','子目录/项目','另一项目'])fs.mkdirSync(p.join(local,path),{recursive:true})
 const store=new Map()
 let path='/home/alice/work/子目录/项目'
 const orca={storage:{get:async k=>store.get(k),set:async(k,v)=>store.set(k,v)},
  host:{call:async m=>m==='workspace.readContext'?{workspaceId:'p::'+path}:{workspaces:[],projects:[]}}}
 const call=q=>dispatch(orca,q,handle,async()=>local)
 assert.equal((await call({op:'init'})).setup,true)
 const {folder}=await call({op:'pick'})
 assert.equal(store.size,0)
 await call({op:'saveFolder',local:folder})
 assert.deepEqual([...store.values()],[local])
 assert.equal((await call({op:'init'})).file,p.join(local,'子目录','项目'))
 path='/Users/bob/Other/另一项目'
 assert.equal((await call({op:'init'})).file,p.join(local,'另一项目'))
 fs.symlinkSync(local,p.join(dir,'link'),'junction')
 for(const bad of ['link','missing','../escape']){
  await assert.rejects(call({op:'saveFolder',local:dir+p.sep+bad}))
  assert.equal(store.get('syncFolder'),local)
 }
 store.clear()
 store.set('pathMappings',[{remote:'/unused',local}])
 assert.equal((await call({op:'init'})).file,p.join(local,'另一项目'))
})
