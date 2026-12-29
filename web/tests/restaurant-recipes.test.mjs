import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// This repository runs its tests with Node's built-in runner.
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../src/utils/restaurant-recipes.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
const { recipeState, slotAction } = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(outputText)}`)
const dish = { recipeId: 5, level: 3, type: 'main' }
const catalog = { 1: { level: 1 }, 2: { level: 3 }, 3: { level: 4 } }
function slot(slotId, dishId, kind = 1) {
  return { slotId, kind, dishId, active: !!dishId, unlocked: true, stock: 1, maxStock: 2 }
}

test('配餐达到等级即可上架，服务端锁定优先', () => {
  const side = { ...dish, type: 'side' }
  assert.equal(recipeState(side, 0, 2).mastered, false)
  assert.equal(recipeState(side, 1, 3).mastered, true)
  assert.equal(recipeState(side, 1, 3).canResearch, false)
  assert.equal(recipeState(side, 3, 5).mastered, false)
  assert.equal(recipeState(dish, 2, 2).mastered, false)
  assert.equal(recipeState(dish, 2, 3, true).mastered, false)
  assert.deepEqual([4, 1, 2, 0, 3].map(s => recipeState(dish, s, 3).rank), [0, 1, 2, 2, 3])
})

test('已上架优先补货，满库存不重复上架', () => {
  const slots = [slot(1, 0), slot(2, 5)]
  assert.equal(slotAction(dish, slots, catalog).kind, 'restock')
  slots[1].stock = 2
  assert.equal(slotAction(dish, slots, catalog).kind, 'full')
})

test('优先同类空槽，替换按等级、槽位编号排序', () => {
  const slots = [slot(1, 0, 2), slot(2, 2), slot(4, 1), slot(3, 1)]
  assert.equal(slotAction(dish, [...slots, slot(5, 0)], catalog).slot.slotId, 5)
  assert.equal(slotAction(dish, slots, catalog).slot.slotId, 3)
  assert.equal(slotAction(dish, [slot(2, 2)], catalog).kind, 'replace')
  assert.equal(slotAction({ ...dish, type: 'side' }, slots, catalog).slot.slotId, 1)
  assert.equal(slotAction(dish, [{ ...slot(1, 0), unlocked: false }, slot(2, 3), slot(3, 99)], catalog).kind, 'unavailable')
})

test('主菜按客户端配置计算熟练度，配餐无熟练度', () => {
  const { dishes } = JSON.parse(readFileSync(new URL('../src/data/restaurantCatalog.json', import.meta.url), 'utf8'))
  const mains = Object.values(dishes).filter(d => d.type === 'main')
  assert.ok(mains.every(d => d.proficiencyMax > 0))
  assert.ok(mains.some(d => d.proficiencyMax > 4))
  assert.ok(Object.values(dishes).filter(d => d.type === 'side').every(d => d.proficiencyMax === 0))
})

test('图鉴主菜的试配推荐数量正确、材料不重复且都来自对应候选列表', () => {
  const { dishes } = JSON.parse(readFileSync(new URL('../src/data/restaurantCatalog.json', import.meta.url), 'utf8'))
  const { counts, names, suggestions } = JSON.parse(readFileSync(new URL('../../core/src/config/restaurantIngredients.json', import.meta.url), 'utf8'))
  for (const [id, recipe] of Object.entries(dishes)) {
    if (recipe.type === 'side')
      continue
    assert.ok(counts[id] >= 2 && counts[id] <= 4, recipe.name)
    assert.equal(suggestions[id].length, counts[id], recipe.name)
    assert.equal(new Set(suggestions[id]).size, counts[id], recipe.name)
    assert.ok(suggestions[id].every(item => recipe.ingredients.includes(item)), recipe.name)
    assert.ok(recipe.ingredients.every(item => names[item]), recipe.name)
  }
})
