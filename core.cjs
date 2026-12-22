const fs=require('node:fs'), p=require('node:path')
const bad=/[\x00-\x1f\x7f<>:"|?*\u202a-\u202e\u2066-\u2069]|[ .]$|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/i
function check(ok,msg='路径无效或超出本地同步文件夹'){
 if(!ok) throw new Error(msg)
}
function absolute(value,api=p.posix){
 check(typeof value==='string'&&value.length<=1024&&api.isAbsolute(value))
 if(api===p.win32) check(/^[a-z]:[\\/]/i.test(value))
 else check(!value.includes('\\'))
 check(!/^[/\\]{2}/.test(value))
 const parts=value.slice(api.parse(value).root.length).split(/[\\/]/).filter(Boolean)
 check(parts.length&&parts.every(s=>!bad.test(s)))
 return api.normalize(value).replace(/[\\/]$/,'')
}
function inside(root,file,api=p){
 const rel=api.relative(root,file)
 return !api.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+api.sep)
}
function inspect(file,dir=false){
 const root=p.parse(file).root
 let part=root,stat
 for(const name of file.slice(root.length).split(p.sep)){
  part=p.join(part,name)
  stat=fs.lstatSync(part)
  check(!stat.isSymbolicLink(),'禁止符号链接或联接')
 }
 check((dir?stat.isDirectory():stat.isFile()&&stat.nlink===1),dir?'目标不是文件夹':'非普通文件或存在硬链接')
 check(p.relative(fs.realpathSync.native(file).normalize(),file.normalize())==='','真实路径不一致')
 return stat
}
function verify({root,file},dir=false){
 inspect(root,true)
 const stat=inspect(file,dir)
 check(inside(fs.realpathSync.native(root),fs.realpathSync.native(file)))
 return stat
}
function allowed(file,stat){
 if(!/\.(txt|md|markdown|pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|csv|tsv|json|log|png|jpe?g|gif|webp|bmp|tiff?|heic|avif|zip|7z|rar|tar|gz|bz2|xz|mp3|wav|flac|aac|m4a|ogg|opus|mp4|mov|mkv|avi|webm|m4v|wmv|epub)$/i.test(file))return false
 if(process.platform!=='win32'&&(stat.mode&0o111))return false
 return !/\.(app|bundle|workflow|pkg|framework|plugin)(\/|\\)/i.test(file)
}
function safeOpen(file,stat){
 check(allowed(file,stat),'此类型或权限仅允许定位')
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
 try{
  const b=Buffer.alloc(8)
  fs.readSync(fd,b,0,8,0)
  check(!/^(4d5a|2321|7f454c46|feedfa|cefaed|cffaed|cafebabe|bebafeca|cafebabf|bfbafeca)/.test(b.toString('hex')),'拒绝可执行文件')
 }finally{fs.closeSync(fd)}
}

// Match directory components only. Never enumerate a remote path or scan the tree.
function candidates(root,path,api=p){
 try{
  const remoteApi=/^[a-z]:[\\/]/i.test(path)?p.win32:p.posix
  const remote=absolute(path,remoteApi)
  const parts=remote.slice(remoteApi.parse(remote).root.length).split(remoteApi.sep)
  const anchor=parts.findLastIndex(name=>name.normalize().toLowerCase()===api.basename(root).normalize().toLowerCase())
  const tails=anchor>=0?[parts.slice(anchor+1)]:parts.map((_,i)=>parts.slice(i))
  return tails.map(tail=>api.join(root,...tail)).filter(file=>inside(root,file,api))
 }catch{return []}
}
function target(rules,path){
 for(const {local:root} of rules){
  for(const file of candidates(root,path)){
   try{checked(root,file,true);return {root,file}}
   catch(e){if(!['ENOENT','ENOTDIR','ENAMETOOLONG'].includes(e.code))return {root,file}}
  }
 }
 return null
}
function checked(root,path,dir){
 const file=absolute(path,p)
 check(inside(root,file))
 return verify({root,file},dir)
}
function list(root,file){
 checked(root,file,true)
 return fs.readdirSync(file,{withFileTypes:true})
  .filter(e=>!bad.test(e.name)&&!/[\\/]/.test(e.name)&&(e.isFile()||e.isDirectory()))
  .map(e=>({name:e.name,path:p.join(file,e.name),dir:e.isDirectory()}))
  .sort((a,b)=>Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name,'zh',{numeric:true}))
}
module.exports={absolute,candidates,target,checked,list,safeOpen,check,inside}
