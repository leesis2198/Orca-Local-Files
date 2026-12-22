import p from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import c from './core.cjs'
import {reason} from './resolve.mjs'

const key='syncFolder'
const winDialog=`
$ErrorActionPreference="Stop"
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$d=New-Object System.Windows.Forms.FolderBrowserDialog
$d.ShowNewFolderButton=$false
try {
 if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath)))
 }
} finally { $d.Dispose() }`
const macDialog='try\nreturn POSIX path of (choose folder)\non error number -128\nreturn ""\nend try'
export async function chooseFolder(platform=process.platform,run=promisify(execFile),system=process.env.SystemRoot){
 const win=platform==='win32'
 c.check(win||platform==='darwin','请手动填写本机目录')
 const program=win?p.win32.join(system,'System32/WindowsPowerShell/v1.0/powershell.exe'):'/usr/bin/osascript'
 const args=win?['-NoProfile','-NonInteractive','-STA','-Command',winDialog]:['-e',macDialog]
 try{
  const {stdout}=await run(program,args,{windowsHide:true,timeout:110000,shell:false})
  return win?Buffer.from(stdout.trim(),'base64').toString('utf8'):stdout.replace(/\n$/,'')
 }catch{throw Error('无法打开系统选择器或等待超时，请重试或粘贴本机目录')}
}
export async function dispatch(orca,q,handle,pick=chooseFolder){
 if(q.op==='pick')return {folder:await pick()}
 if(q.op==='saveFolder'){
  let local
  try{local=c.absolute(q.local,p)}catch{throw Error('请选择本机文件夹，或输入完整路径，不能使用盘符根目录和网络路径')}
  try{c.checked(local,local,true)}
  catch(e){throw Error('无法使用此文件夹（'+reason(e)+'）')}
  await orca.storage.set(key,local)
  return {}
 }
 const saved=await orca.storage.get(key)
 // Existing installations may have saved local folders in the previous settings form.
 const old=saved?null:await orca.storage.get('pathMappings')
 const local=saved||old?.[0]?.local||''
 if(!local){
  if(q.op==='init')return {setup:true}
  throw Error('请先选择本地同步文件夹')
 }
 return handle(orca,q,[{local:c.absolute(local,p)}])
}
