import test from 'node:test'
import assert from 'node:assert/strict'
import {platformTarget,platformOf,allowPlatform,biliAccountRequest,douyinQrStage} from '../src/platform.ts'
import {biliStats,douyinStats,cctvStats,cleanStats,dateLabel,numberLabel} from '../src/statistics.ts'
import {readPage} from '../src/uploads.ts'
import {fromBiliView} from '../src/media.ts'
import {readFileSync} from 'node:fs'
import programs from '../src/programs.json' with {type:'json'}

test('account pages only accept the provider, selected post and current chapter',()=>{
  const id='BV1ZpkfzDEwo'
  const p={site:'bili',video:id,page:3}
  const url=platformTarget(p)
  assert.equal(url,'https://www.bilibili.com/video/'+id+'/?p=3')
  assert.ok(allowPlatform(p,url+'&t=8'))
  for(const v of [url.replace('p=3','p=1'),url.replace('https','http'),url.replace('www.','user@www.'),url.replace('.com/','.com:81/'),url.replace('.com/','.com.invalid/'),url.replace('1Zpk','1Xpk'),'file:///etc/hosts'])assert.equal(allowPlatform(p,v),false,v)
  assert.ok(allowPlatform({site:'bili'},'https://passport.bilibili.com/login'))
  assert.ok(!allowPlatform({site:'bili'},'https://www.bilibili.com/video/'+id+'/'))
  assert.ok(!allowPlatform({site:'douyin'},'https://www.douyin.com.invalid/'))
  assert.ok(allowPlatform({site:'douyin'},'https://www.douyin.com/'))
  assert.equal(platformTarget({site:'douyin'}),'https://www.douyin.com/')
  assert.ok(allowPlatform({site:'douyin'},'https://www.douyin.com/jingxuan?recommend=1'))
  assert.ok(!allowPlatform({site:'douyin'},'https://www.douyin.com/jingxuan/other'))
  const d={site:'douyin',video:'7532731746203274536'}
  assert.ok(allowPlatform(d,platformTarget(d)))
  assert.ok(!allowPlatform(d,platformTarget(d)+'0'))
  for(const o of [{site:'other'},{site:'bili',video:id,page:-1},{site:'douyin',video:id},{site:'bili',video:'../login'}])assert.throws(()=>platformTarget(o))
  assert.equal(platformOf({channel:{site:'bili',source:'cctv'}}),undefined)
  assert.equal(platformOf({channel:{site:'douyin',pending:'not live'}}),undefined)
})
test('Douyin distinguishes QR creation from scan checks on first-party routes',()=>{
  const read='https://www.douyin.com/passport/web/get_qrcode/?service=web'
  assert.equal(douyinQrStage(read),'create')
  assert.equal(douyinQrStage('https://sso.douyin.com/qrcode/get'),'create')
  assert.equal(douyinQrStage(read.replace('get_qrcode','check_qrcode')),'check')
  assert.equal(douyinQrStage('https://www.douyin.com/passport/qr_code/check/'),'check')
  for (const alt of ['check_qrconnect','check_qr_connect','qrconnect/check']){
    assert.equal(douyinQrStage(read.replace('get_qrcode',alt)),'check')
    assert.equal(douyinQrStage(read.replace('get_qrcode',alt+'_log')),undefined)
    assert.equal(douyinQrStage(read.replace('get_qrcode',alt).replace('www.douyin.com','douyin.com.invalid')),undefined)
  }
  for(const value of [read.replace('.com/','.com.invalid/'),read.replace('https:','http:'),
    read.replace('www.','u@www.'),read.replace('get_qrcode','check_qrcode_log'),read.replace('get_qrcode','log'),
    'https://www.douyin.com/?next=/get_qrcode/', 'https://notdouyin.com/get_qrcode/',null])assert.equal(douyinQrStage(value),undefined)
})
test('session metadata is restricted to exact first-party view, MP4 and DASH queries',()=>{
  const origin='https://api.bilibili.com'
  const view=origin+'/x/web-interface/view?bvid=BV1ZpkfzDEwo'
  const play=origin+'/x/player/playurl?bvid=BV1ZpkfzDEwo&cid=888&qn=80&fnval=1&platform=html5'
  const dash=play.replace('1&platform=html5','16&platform=pc')
  assert.ok(biliAccountRequest(dash))
  for(const path of [view,play])assert.ok(biliAccountRequest(path))
  for(const path of [dash.replace('qn=80','qn=64'),dash.replace('platform=pc','platform=html5'),dash+'&foo=1',view+'#',view+'&callback=other',play+'&foo=1',play.replace('qn=80','qn=112'),play.replace('https','http'),view.replace('api.','evil.'),origin+'/x/web-interface/nav',null,'https://www.douyin.com/'])assert.equal(biliAccountRequest(path),false)
})
test('Bilibili counters agree across public lists and single post views, including chapters',()=>{
  const id='BV1ZpkfzDEwo'
  const stats={date:1737842400,likes:10,views:35562,comments:0}
  const row={bv_id:id,type:2,title:'节目',rights:{},upper:{mid:88},pubtime:stats.date,cnt_info:{play:35562,thumb_up:10,reply:0},pages:[{id:1,title:'一'},{id:2,title:'二'}]}
  const single={bvid:id,title:'节目',owner:{mid:88},pubdate:stats.date,stat:{view:35562,like:10,reply:0},pages:row.pages.map(p=>({cid:p.id,part:p.title}))}
  assert.deepEqual(biliStats(row),stats)
  assert.deepEqual(biliStats(single),stats)
  const listed=readPage(JSON.stringify({code:0,data:{media_list:[row],has_more:false,total_count:1}}),'88').rows
  for(const batch of [listed,fromBiliView(single)]){
    assert.deepEqual(batch.map(e=>e.id),[id,id+'_p2'])
    for(const part of batch)assert.deepEqual(cleanStats(part),stats)
  }
})
test('zero or missing Douyin view counts stay unavailable while real engagement is kept',()=>{
  const base={aweme_id:'123',create_time:1737842400,statistics:{aweme_id:'123',digg_count:13872,comment_count:1190,play_count:0}}
  assert.deepEqual(douyinStats(base),{date:1737842400,likes:13872,comments:1190})
  assert.equal(douyinStats({...base,statistics:{play_count:63980}}).views,63980)
  assert.equal(douyinStats({...base,statistics:{aweme_id:'124',play_count:1000}}).views,undefined)
  assert.deepEqual(cleanStats({likes:-1,comments:'0',views:NaN,date:0,measured:Infinity}),{})
})
test('Beijing time, date-only records, invalid inputs and Chinese count units',()=>{
  const url='2022/04/03/VIDE7qRtbkEOj7Q0M7FwKNDS220403.shtml'
  assert.equal(dateLabel(cctvStats(url,'var publishDate="20220403213809";').date,true),'2022-04-03 21:38')
  assert.equal(dateLabel(cctvStats(url,'更新时间：2022年04月03日 01:05').date,true),'2022-04-03 01:05')
  assert.equal(dateLabel(cctvStats(url).date),'2022-04-03')
  assert.equal(dateLabel(cctvStats(url.replace('04/03','02/30')).date),'')
  assert.deepEqual([0,9567,10000,131211,99999999,102445433].map(numberLabel),['0','9567','1万','13.1万','9999.9万','1亿'])
})
test('shipped statistics contain only known videos and approved numbers',()=>{
  const data=JSON.parse(readFileSync('src/video-info.json','utf8'))
  const known=new Set(Object.values(programs).flat().map(e=>e.id.split('_p')[0]))
  assert.ok(Object.keys(data).length>0)
  for(const row of Object.values(programs).flat()){
    const v=data[row.id.split('_p')[0]]
    if(row.owner){
      assert.ok(v?.date&&[v.views,v.likes,v.comments].every(Number.isSafeInteger),row.id)
    }
    if(row.link)assert.ok(v?.date||cctvStats(row.link).date,row.id)
  }
  for(const [id,row] of Object.entries(data)){
    assert.ok(known.has(id),id)
    assert.deepEqual(cleanStats(row),row,id)
    assert.ok(row.measured)
    if(/^\d+$/.test(id))assert.notEqual(row.views,0)
  }
})
