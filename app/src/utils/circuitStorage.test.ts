import assert from 'node:assert/strict'
import test from 'node:test'
import { exampleCircuit } from './circuitGraph.ts'
import { DEFAULT_CIRCUIT, emptyCircuitLibrary, parseCircuitLibrary } from './circuitStorage.ts'

test('first visit starts with independent components and wires', () => {
  const library = parseCircuitLibrary(null)
  assert.deepEqual(library.current, DEFAULT_CIRCUIT)
  library.current.parts[0].resistance = 100
  library.current.wires.splice(0)
  assert.equal(parseCircuitLibrary(null).current.parts[0].resistance, 10)
  assert.equal(parseCircuitLibrary(null).current.wires.length, 2)
})

test('arbitrary layouts, wire bends, and named snapshots survive a storage round trip', () => {
  const library = emptyCircuitLibrary()
  library.current = exampleCircuit('parallel')
  library.saved.push({ id: 'experiment-1', name: 'Parallel bulbs', settings: structuredClone(library.current) })
  library.current.closed = false
  library.current.parts[0].x = 600
  library.current.parts[0].rotation = 237
  const restored = parseCircuitLibrary(JSON.stringify(library))
  assert.deepEqual(restored, library)
  assert.equal(restored.saved[0].settings.closed, true)
  assert.equal(restored.saved[0].settings.parts[0].x, 440)
  assert.equal(restored.current.closed, false)
  assert.equal(restored.current.parts[0].rotation, 237)
})

test('old current circuit and named saves migrate without losing settings', () => {
  const settings = { voltage: 9, resistance: 25, seriesResistance: 30, hasResistor: true, closed: false }
  const migrated = parseCircuitLibrary(JSON.stringify({ version: 1, current: settings, saved: [{ id: 'old-save', name: 'Original', settings: { ...settings, hasResistor: false } }] }))
  assert.equal(migrated.version, 2)
  assert.equal(migrated.current.voltage, 9)
  assert.equal(migrated.current.closed, false)
  assert.equal(migrated.current.parts[0].resistance, 25)
  assert.equal(migrated.current.parts[1].kind, 'resistor')
  assert.equal(migrated.current.parts[1].resistance, 30)
  assert.equal(migrated.saved[0].id, 'old-save')
  assert.equal(migrated.saved[0].settings.parts.length, 1)
  assert.deepEqual(parseCircuitLibrary(JSON.stringify(migrated)), migrated)
})

test('corrupt, incompatible, or electrically invalid stored settings are rejected', () => {
  for (const raw of ['{', 'null', '{}', JSON.stringify({ ...emptyCircuitLibrary(), version: 3 })]) assert.throws(() => parseCircuitLibrary(raw))
  const invalid = [
    { ...exampleCircuit(), voltage: 13 },
    { ...exampleCircuit(), closed: 'yes' },
    { ...exampleCircuit(), parts: [{ ...exampleCircuit().parts[0], resistance: 0 }] },
    { ...exampleCircuit(), parts: [{ ...exampleCircuit().parts[0], rotation: -1 }] },
    { ...exampleCircuit(), parts: [{ ...exampleCircuit().parts[0], rotation: 361 }] },
    { ...exampleCircuit(), parts: [{ ...exampleCircuit().parts[0], rotation: '90' }] },
    { ...exampleCircuit(), wires: [{ id: 'broken', from: 'missing:a', to: 'supply:+' }] },
    { ...exampleCircuit(), parts: [exampleCircuit().parts[0], exampleCircuit().parts[0]] },
    { ...exampleCircuit(), wires: [{ id: 'self', from: 'supply:+', to: 'supply:+' }] },
  ]
  for (const current of invalid) assert.throws(() => parseCircuitLibrary(JSON.stringify({ ...emptyCircuitLibrary(), current })))
})

test('invalid names and duplicate save ids are rejected', () => {
  const snapshot = { id: 'one', name: 'Experiment', settings: exampleCircuit() }
  for (const saved of [[{ ...snapshot, name: '   ' }], [snapshot, snapshot]]) {
    assert.throws(() => parseCircuitLibrary(JSON.stringify({ ...emptyCircuitLibrary(), saved })))
  }
})
