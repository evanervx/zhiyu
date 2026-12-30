import test from 'node:test'
import assert from 'node:assert/strict'
import {episodeOrder} from '../src/episode-order.ts'

const channel={id:'test'}
const rows=Array.from({length:42},(_,i)=>({id:String(i+1)}))
const selection=i=>({channel,episode:rows[i-1]})

test('episode navigation crosses pages, respects both ends and defaults to manual playback',()=>{
  const order=episodeOrder(selection(20),rows,undefined,()=>true,false)
  assert.deepEqual(order.steps('20'),{previous:'19',next:'21',autoNext:false})
  assert.equal(order.adjacent('1','previous'),undefined)
  assert.equal(order.adjacent('42','next'),undefined)
  assert.equal(order.adjacent('stale','next'),undefined)
  assert.deepEqual(order.adjacent('21','previous'),selection(20))
})

test('a filtered, reordered album retains its author, ignores unrelated and duplicate posts',()=>{
  const shown=[rows[2],{id:'foreign'},rows[4],rows[1],rows[1],rows[0]]
  const order=episodeOrder(selection(2),rows,shown,ep=>ep.id!=='5',true)
  shown.reverse()
  assert.deepEqual(order.steps('2'),{previous:'3',next:'1',autoNext:true})
  assert.equal(order.item('3').channel,channel)
  assert.equal(order.item('foreign'),undefined)
  assert.equal(order.adjacent('1','next'),undefined)
})

test('downloads skip missing files and remember local-only mode',()=>{
  const order=episodeOrder(selection(2),rows,undefined,ep=>['2','4'].includes(ep.id),true,true)
  assert.equal(order.localOnly,true)
  assert.deepEqual(order.adjacent('2','next'),selection(4))
  assert.equal(order.adjacent('4','next'),undefined)
})
