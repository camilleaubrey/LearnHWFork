import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateCircuit, connectionTarget, exampleCircuit, normalizeRotation, terminalPositions, type CircuitSettings } from './circuitGraph.ts'

function near(actual: number | null, expected: number) {
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`)
}

test('single bulb, series, and parallel examples follow Ohm’s law', () => {
  for (const [kind, current, resistance, bulbPower] of [
    ['single', .6, 10, 3.6], ['series', .3, 20, .9], ['parallel', 1.2, 5, 3.6],
  ] as const) {
    const result = calculateCircuit(exampleCircuit(kind))
    assert.equal(result.status, 'running')
    near(result.current, current)
    near(result.equivalentResistance, resistance)
    for (const reading of Object.values(result.readings)) near(reading.power, bulbPower)
  }
})

test('mixed networks share voltage and split current correctly', () => {
  const circuit = exampleCircuit('parallel')
  circuit.parts.push({ id: 'r', kind: 'resistor', resistance: 10, x: 300, y: 460 })
  circuit.wires[0].from = 'r:b'
  circuit.wires.push({ id: 'extra', from: 'supply:+', to: 'r:a' })
  const result = calculateCircuit(circuit)
  near(result.equivalentResistance, 15)
  near(result.current, .4)
  near(result.readings.r.voltage, 4)
  near(result.readings['bulb-1'].voltage, 2)
  near(result.readings['bulb-2'].current, .2)
})

test('reconnecting a wire changes the electrical topology', () => {
  const circuit = exampleCircuit('series')
  circuit.wires[1].to = 'supply:-'
  const result = calculateCircuit(circuit)
  near(result.current, .6)
  near(result.readings['bulb-1'].power, 3.6)
  near(result.readings['bulb-2'].power, 0)
})

test('wire-only supply shorts have no fabricated finite current', () => {
  const circuit = exampleCircuit()
  circuit.wires.push({ id: 'short', from: 'supply:+', to: 'supply:-' })
  const result = calculateCircuit(circuit)
  assert.equal(result.status, 'short')
  assert.equal(result.current, null)
  assert.equal(result.equivalentResistance, 0)
  circuit.closed = false
  assert.equal(calculateCircuit(circuit).status, 'switch-open')
  near(calculateCircuit(circuit).current, 0)
})

test('disconnected and floating components, switch open, and zero voltage', () => {
  const circuit = exampleCircuit()
  circuit.parts.push({ id: 'floating', kind: 'bulb', resistance: 10, x: 600, y: 400 })
  let result = calculateCircuit(circuit)
  near(result.readings.floating.power, 0)
  circuit.wires.pop()
  result = calculateCircuit(circuit)
  assert.equal(result.status, 'open')
  near(result.current, 0)
  near(result.readings['bulb-1'].power, 0)
  for (const changes of [{ closed: false }, { voltage: 0 }]) {
    result = calculateCircuit({ ...exampleCircuit(), ...changes })
    near(result.current, 0)
    near(result.readings['bulb-1'].power, 0)
  }
  result = calculateCircuit({ voltage: 6, closed: true, parts: [], wires: [] })
  assert.equal(result.status, 'open')
})

test('bypassed bulbs turn off, junctions merge branches, and layout has no electrical effect', () => {
  const circuit = exampleCircuit('series')
  circuit.parts.push({ id: 'j', kind: 'junction', resistance: 10, x: 750, y: 350 })
  circuit.wires.push({ id: 'bypass1', from: 'bulb-1:a', to: 'j:a' }, { id: 'bypass2', from: 'j:a', to: 'bulb-1:b' })
  const result = calculateCircuit(circuit)
  near(result.current, .6)
  near(result.readings['bulb-1'].power, 0)
  near(result.readings['bulb-2'].power, 3.6)
  circuit.parts[0].x += 350
  circuit.wires[0].bend = { x: 300, y: 500 }
  assert.deepEqual(calculateCircuit(circuit), result)
})

test('bridge circuit conserves power beyond simple series/parallel reductions', () => {
  const circuit: CircuitSettings = { voltage: 6, closed: true, parts: [], wires: [] }
  for (const [i, resistance] of [10, 20, 30, 40, 50].entries()) circuit.parts.push({ id: `r${i}`, kind: 'resistor', resistance, x: 200 + i * 100, y: 200 })
  const connections = [
    ['supply:+', 'r0:a'], ['r0:b', 'r1:a'], ['r1:b', 'supply:-'],
    ['supply:+', 'r2:a'], ['r2:b', 'r3:a'], ['r3:b', 'supply:-'],
    ['r4:a', 'r0:b'], ['r4:b', 'r2:b'],
  ]
  circuit.wires = connections.map(([from, to], i) => ({ id: `w${i}`, from, to }))
  const result = calculateCircuit(circuit)
  near(Object.values(result.readings).reduce((sum, reading) => sum + reading.power, 0), 6 * result.current!)
  near(result.readings.r0.current + result.readings.r2.current, result.current!)
  near(result.readings.r1.current + result.readings.r3.current, result.current!)
  assert.ok(result.readings.r4.current > 0)
})

test('many bulbs and wires work without a one-component limit', () => {
  for (const mode of ['series', 'parallel']) {
    const circuit: CircuitSettings = { voltage: 6, closed: true, parts: [], wires: [] }
    for (let i = 0; i < 80; i++) {
      circuit.parts.push({ id: `b${i}`, kind: 'bulb', resistance: 10, x: 300, y: 100 + i * 100 })
      circuit.wires.push({ id: `a${i}`, from: mode === 'parallel' || i === 0 ? 'supply:+' : `b${i - 1}:b`, to: `b${i}:a` })
      if (mode === 'parallel' || i === 79) circuit.wires.push({ id: `z${i}`, from: `b${i}:b`, to: 'supply:-' })
    }
    const result = calculateCircuit(circuit)
    near(result.equivalentResistance, mode === 'parallel' ? .125 : 800)
    near(result.current, mode === 'parallel' ? 48 : .0075)
  }
})

test('rotation moves both terminals through the full circle without changing readings', () => {
  const circuit = exampleCircuit('series')
  const original = calculateCircuit(circuit)
  const part = circuit.parts[0]
  for (let angle = 0; angle <= 360; angle++) {
    part.rotation = angle
    const positions = terminalPositions(circuit)
    near(positions['bulb-1:a'].x, part.x - 60 * Math.cos(angle * Math.PI / 180))
    near(positions['bulb-1:b'].y, part.y + 60 * Math.sin(angle * Math.PI / 180))
    near(Math.hypot(positions['bulb-1:a'].x - positions['bulb-1:b'].x, positions['bulb-1:a'].y - positions['bulb-1:b'].y), 120)
    assert.deepEqual(calculateCircuit(circuit), original)
  }
  assert.equal(normalizeRotation(-1), 359)
  assert.equal(normalizeRotation(360), 0)
  assert.equal(normalizeRotation(721), 1)
})

test('drag targets snap to terminals and rotated component bodies', () => {
  const circuit = exampleCircuit()
  const part = circuit.parts[0]
  assert.equal(connectionTarget(circuit, { x: part.x - 50, y: part.y }), 'bulb-1:a')
  assert.equal(connectionTarget(circuit, { x: part.x + 20, y: part.y }), 'bulb-1:b')
  assert.equal(connectionTarget(circuit, { x: 8, y: 500 }), null)
  assert.equal(connectionTarget(circuit, { x: 100, y: 100 }, ['supply:+']), null)
  part.rotation = 90
  assert.equal(connectionTarget(circuit, { x: part.x, y: part.y + 20 }), 'bulb-1:b')
  assert.equal(connectionTarget(circuit, { x: part.x, y: part.y - 60 }), 'bulb-1:a')
  assert.equal(connectionTarget(circuit, { x: part.x, y: part.y + 20 }, ['bulb-1:b']), 'bulb-1:a')
})
