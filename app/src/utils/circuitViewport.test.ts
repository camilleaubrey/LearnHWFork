import assert from 'node:assert/strict'
import test from 'node:test'
import { canvasPoint, panView, zoomView } from './circuitViewport.ts'
import { attachWire, exampleCircuit, terminalPositions } from './circuitGraph.ts'
import { emptyCircuitLibrary, parseCircuitLibrary } from './circuitStorage.ts'

function near(a: number, b: number) { assert.ok(Math.abs(a - b) < 1e-8, `${a} should equal ${b}`) }

test('pinch zoom keeps the world coordinate under the pointer fixed after panning', () => {
  const view = { x: -1200, y: 750, scale: .6 }
  const cursor = { x: 380, y: 240 }
  const before = canvasPoint(view, cursor)
  const zoomed = zoomView(view, cursor, -30)
  assert.ok(zoomed.scale > view.scale)
  near(canvasPoint(zoomed, cursor).x, before.x)
  near(canvasPoint(zoomed, cursor).y, before.y)
  const restored = zoomView(zoomed, cursor, 30)
  near(restored.scale, view.scale)
  near(restored.x, view.x)
  near(restored.y, view.y)
})

test('panning has no canvas edge in any direction and keeps the same zoom', () => {
  const view = { x: 0, y: 0, scale: 2 }
  const moved = panView(view, 100000, -100000)
  assert.deepEqual(moved, { x: -100000, y: 100000, scale: 2 })
  assert.deepEqual(panView(moved, -200000, 200000), { x: 100000, y: -100000, scale: 2 })
})

test('zoom limits stay finite and keep the same cursor anchor', () => {
  const view = { x: 10, y: 20, scale: 1 }
  const cursor = { x: 200, y: 100 }
  for (const delta of [-100000, 100000]) {
    const next = zoomView(view, cursor, delta)
    assert.ok(next.scale >= .05 && next.scale <= 8)
    near(canvasPoint(next, cursor).x, canvasPoint(view, cursor).x)
    near(canvasPoint(next, cursor).y, canvasPoint(view, cursor).y)
  }
})

test('components and free wire ends save correctly beyond the old top and left edges', () => {
  let circuit = exampleCircuit()
  circuit.parts[0].x = -1000
  circuit.parts[0].y = -1200
  circuit = attachWire(circuit, 'bulb-1:b', { x: -2000, y: -1600 })
  assert.ok(circuit.parts.some(part => part.x === -2000 && part.y === -1600))
  const library = { ...emptyCircuitLibrary(), current: circuit }
  assert.deepEqual(parseCircuitLibrary(JSON.stringify(library)), library)
})

test('a placed switch exposes two independent wire attachment points', () => {
  const circuit = exampleCircuit()
  circuit.parts.push({ id: 'switch', kind: 'switch', x: -500, y: 300, resistance: 10, closed: false })
  const terminals = terminalPositions(circuit)
  assert.deepEqual(terminals['switch:a'], { x: -560, y: 300 })
  assert.deepEqual(terminals['switch:b'], { x: -440, y: 300 })
  const wired = attachWire(attachWire(circuit, 'supply:+', 'switch:a'), 'switch:b', 'bulb-1:a')
  assert.ok(wired.wires.some(wire => wire.to === 'switch:a'))
  assert.ok(wired.wires.some(wire => wire.from === 'switch:b'))
})
