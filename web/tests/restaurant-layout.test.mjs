import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// This repository runs its tests with Node's built-in runner.
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../src/utils/restaurant-layout.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
const { furnitureUsage, placementApplied, placementOptions, planFurniture } = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(outputText)}`)

const expansion = { x: 14, y: 14 }
const table = { itemId: 18010001, instanceId: 99, furnitureType: '桌椅', pos: { zoneId: 102, x: 8, y: 6, direction: 2 } }

test('桌椅旋转占两格，摆件避让，地毯允许重叠但不能越界', () => {
  const options = (furnitureType, id) => placementOptions({ furnitureType }, id, [table], expansion)
  const lamps = options('摆件', 18090003)
  assert.deepEqual(lamps[0].pos, { zoneId: 102, x: 14, y: 14, direction: 1 })
  assert.ok(!lamps.some(({ pos }) => pos.y === 6 && [8, 9].includes(pos.x)))
  const rugs = options('地毯', 18080012)
  assert.ok(rugs.some(({ pos }) => pos.x === 8 && pos.y === 6))
  assert.ok(!rugs.some(({ pos }) => pos.x === 14 && pos.y === 14))
})

test('墙饰只能放在墙面，换肤只列出现有匹配家具', () => {
  const walls = placementOptions({ furnitureType: '墙饰' }, 18100009, [table], expansion)
  assert.ok(walls.length && walls.every(({ pos }) => [105, 106].includes(pos.zoneId)))
  const skin = { furnitureType: '桌椅', isSkin: true, furnitureCfgId: 180100010009 }
  assert.equal(placementOptions(skin, 18010001, [table], expansion)[0].targetId, 99)
  assert.deepEqual(placementOptions(skin, 18010001, [{ ...table, skinId: skin.furnitureCfgId }], expansion), [])
})

test('按实际摆放和使用中的皮肤计数，保存回读核对目标实例和坐标', () => {
  const skinId = 180100010009
  const layout = { placements: [{ ...table, skinId }, { ...table, instanceId: 140 }], covers: [{ itemId: 180400010003, cellCount: 144 }] }
  assert.equal(furnitureUsage(layout, table.itemId, false), 2)
  assert.equal(furnitureUsage(layout, skinId, true), 1)
  assert.equal(furnitureUsage(layout, 180400010003, true), 1)
  assert.equal(placementApplied(layout, skinId, { targetId: 140 }), false)
  assert.equal(placementApplied(layout, skinId, { targetId: 99 }), true)
  assert.equal(placementApplied(layout, table.itemId, { pos: table.pos }, 177), false)
  assert.equal(placementApplied(layout, table.itemId, { pos: table.pos }, 99), true)
  assert.equal(placementApplied(layout, table.itemId, { pos: { ...table.pos, x: 4 } }), false)
  const options = placementOptions({ furnitureType: '桌椅' }, table.itemId, [table], expansion)
  assert.ok(options.length && options.every(o => o.pos.zoneId === 102))
})

test('有库存时逐件避让，无库存时只规划一件，换肤跳过已应用的实例', () => {
  const item = { furnitureType: '桌椅', furnitureCfgId: table.itemId }
  const layout = { placements: [table], covers: [] }
  const plan = planFurniture(item, table.itemId, layout, expansion, [177, 178, 179])
  assert.deepEqual(plan.map(p => p.instanceId), [177, 178, 179])
  assert.deepEqual(plan.map(p => p.option.pos.x), [13, 11, 9])
  assert.equal(planFurniture(item, table.itemId, layout, expansion, []).length, 1)
  const skin = { ...item, furnitureCfgId: 180100010009, isSkin: true }
  layout.placements.push({ ...table, instanceId: 141, skinId: skin.furnitureCfgId }, { ...table, instanceId: 142 })
  assert.deepEqual(planFurniture(skin, table.itemId, layout, expansion, []).map(p => p.option.targetId), [99, 142])
})
