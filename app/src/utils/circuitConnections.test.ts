import assert from 'node:assert/strict'
import test from 'node:test'
import { attachWire, calculateCircuit, exampleCircuit, wirePoints, wireTarget } from './circuitGraph.ts'
import { emptyCircuitLibrary, parseCircuitLibrary } from './circuitStorage.ts'

function near(actual: number | null, expected: number) {
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`)
}

test('dropping wires on both supply wires creates a real parallel branch', () => {
  let circuit = exampleCircuit()
  circuit.parts.push({ id: 'second', kind: 'bulb', resistance: 10, x: 440, y: 330 })
  circuit = attachWire(circuit, 'second:a', { x: 240, y: 110 })
  circuit = attachWire(circuit, 'second:b', { x: 650, y: 330 })
  assert.equal(circuit.parts.filter(p => p.kind === 'junction').length, 2)
  near(calculateCircuit(circuit).current, 1.2)
  near(calculateCircuit(circuit).readings.second.current, .6)
  const dot = circuit.parts.find(p => p.kind === 'junction')!
  assert.equal(circuit.wires.filter(w => w.from === `${dot.id}:a` || w.to === `${dot.id}:a`).length, 3)
  const library = { ...emptyCircuitLibrary(), current: circuit }
  assert.deepEqual(parseCircuitLibrary(JSON.stringify(library)), library)
})

test('wire splits preserve the original routed path and hit testing uses that path', () => {
  const original = exampleCircuit()
  const wire = original.wires[1]
  const point = { x: 650, y: 300 }
  const next = attachWire(original, 'bulb-1:a', point)
  const junction = next.parts.find(p => p.kind === 'junction')!
  const first = next.wires.find(w => w.id === wire.id)!
  const second = next.wires.find(w => w.from === `${junction.id}:a`)!
  assert.deepEqual(wirePoints(next, first).at(-1), point)
  assert.deepEqual(wirePoints(next, second)[0], point)
  assert.equal(wireTarget(next, { x: 650, y: 200 })?.wire.id, first.id)
  assert.equal(wireTarget(next, { x: 400, y: 430 })?.wire.id, second.id)
  assert.equal(original.parts.length, 1)
  assert.equal(original.wires.length, 2)
})

test('free wire ends can be extended and reconnected without changing other wires', () => {
  const original = exampleCircuit()
  let circuit = attachWire(original, 'bulb-1:b', { x: 900, y: 600 })
  const free = circuit.parts.find(p => p.kind === 'junction')!
  const wire = circuit.wires.at(-1)!
  assert.equal(wire.to, `${free.id}:a`)
  circuit = attachWire(circuit, { x: free.x, y: free.y }, { x: 1200, y: 800 })
  assert.equal(circuit.wires.at(-1)!.from, `${free.id}:a`)
  circuit = attachWire(circuit, wire.from, { x: 650, y: 300 }, { id: wire.id, end: 'to' })
  assert.notEqual(circuit.wires.find(w => w.id === wire.id)!.to, `${free.id}:a`)
  near(calculateCircuit(circuit).current, .6)
})

test('a switch opens only its own parallel branch and survives saving', () => {
  const circuit = exampleCircuit('parallel')
  circuit.parts.push({ id: 'switch', kind: 'switch', resistance: 10, closed: false, x: 800, y: 330 })
  circuit.wires.find(w => w.id === 'wire-3')!.to = 'switch:a'
  circuit.wires.push({ id: 'sw', from: 'switch:b', to: 'bulb-2:a' })
  near(calculateCircuit(circuit).current, .6)
  near(calculateCircuit(circuit).readings['bulb-2'].current, 0)
  circuit.parts.at(-1)!.closed = true
  near(calculateCircuit(circuit).current, 1.2)
  near(calculateCircuit(circuit).readings['bulb-2'].current, .6)
  const library = { ...emptyCircuitLibrary(), current: circuit }
  assert.deepEqual(parseCircuitLibrary(JSON.stringify(library)), library)
})

test('switches in series open the loop; an ideal closed switch can short the source', () => {
  const circuit = exampleCircuit()
  circuit.parts.push({ id: 's', kind: 'switch', resistance: 10, x: 800, y: 300, closed: false })
  circuit.wires[0].from = 's:b'
  circuit.wires.push({ id: 'sw', from: 'supply:+', to: 's:a' })
  near(calculateCircuit(circuit).current, 0)
  circuit.parts.at(-1)!.closed = true
  near(calculateCircuit(circuit).current, .6)
  circuit.wires.push({ id: 'short', from: 's:b', to: 'supply:-' })
  assert.equal(calculateCircuit(circuit).status, 'short')
})

test('a crossing stays electrically separate until a wire is dropped onto it', () => {
  const circuit = exampleCircuit('series')
  const before = calculateCircuit(circuit)
  circuit.wires[0].bend = { x: 650, y: 430 }
  assert.deepEqual(calculateCircuit(circuit), before)
  assert.equal(attachWire(circuit, 'supply:+', 'supply:+'), circuit)
  assert.equal(attachWire(circuit, 'supply:+', 'bulb-1:a'), circuit)
})
