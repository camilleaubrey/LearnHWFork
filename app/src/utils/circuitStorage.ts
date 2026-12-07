import { exampleCircuit, terminalPositions, type CircuitSettings } from './circuitGraph.ts'
export type { CircuitSettings } from './circuitGraph.ts'

export interface SavedCircuit {
  id: string
  name: string
  settings: CircuitSettings
}

export interface CircuitLibrary {
  version: 2
  current: CircuitSettings
  saved: SavedCircuit[]
}

export const CIRCUIT_STORAGE_KEY = 'learnhw.circuit-explorer.v1'
export const DEFAULT_CIRCUIT = exampleCircuit()

function isSettings(value: unknown): value is CircuitSettings {
  if (!value || typeof value !== 'object') return false
  const c = value as Record<string, unknown>
  if (typeof c.voltage !== 'number' || !Number.isFinite(c.voltage) || c.voltage < 0 || c.voltage > 12
    || typeof c.closed !== 'boolean' || !Array.isArray(c.parts) || !Array.isArray(c.wires)) return false
  const ids = new Set<string>()
  for (const part of c.parts) {
    if (!part || typeof part.id !== 'string' || !/^[\w-]+$/.test(part.id) || ids.has(part.id)
      || !['bulb', 'resistor', 'junction', 'switch'].includes(part.kind)
      || (part.closed !== undefined && typeof part.closed !== 'boolean')
      || !Number.isFinite(part.resistance) || part.resistance < 5 || part.resistance > 100
      || (part.rotation !== undefined && (!Number.isFinite(part.rotation) || part.rotation < 0 || part.rotation > 360))
      || !Number.isFinite(part.x) || !Number.isFinite(part.y)) return false
    ids.add(part.id)
  }
  const endpoints = terminalPositions(value as CircuitSettings)
  const wireIds = new Set<string>()
  for (const wire of c.wires) {
    if (!wire || typeof wire.id !== 'string' || !wire.id || wireIds.has(wire.id)
      || !Object.hasOwn(endpoints, wire.from) || !Object.hasOwn(endpoints, wire.to) || wire.from === wire.to
      || (wire.points !== undefined && (!Array.isArray(wire.points) || !wire.points.every((point: { x: number; y: number } | null) => point && Number.isFinite(point.x) && Number.isFinite(point.y))))
      || (wire.bend && (!Number.isFinite(wire.bend.x) || !Number.isFinite(wire.bend.y)))) return false
    wireIds.add(wire.id)
  }
  return true
}

export function emptyCircuitLibrary(): CircuitLibrary {
  return { version: 2, current: exampleCircuit(), saved: [] }
}

function migrateSettings(value: unknown): CircuitSettings {
  const old = value as Record<string, unknown> | null
  if (!old || typeof old.voltage !== 'number' || old.voltage < 0 || old.voltage > 12
    || typeof old.resistance !== 'number' || old.resistance < 10 || old.resistance > 100
    || typeof old.seriesResistance !== 'number' || old.seriesResistance < 5 || old.seriesResistance > 100
    || typeof old.closed !== 'boolean' || typeof old.hasResistor !== 'boolean') throw new Error('Invalid legacy circuit')
  const circuit = exampleCircuit(old.hasResistor ? 'series' : 'single')
  circuit.voltage = old.voltage
  circuit.closed = old.closed
  circuit.parts[0].resistance = old.resistance
  if (old.hasResistor) {
    circuit.parts[1].kind = 'resistor'
    circuit.parts[1].resistance = old.seriesResistance
  }
  return circuit
}

/** Reject invalid stored values before they can reach sliders or calculations. */
export function parseCircuitLibrary(raw: string | null): CircuitLibrary {
  if (raw === null) return emptyCircuitLibrary()
  let data = JSON.parse(raw)
  if (data?.version === 1 && Array.isArray(data.saved)) {
    data = { version: 2, current: migrateSettings(data.current), saved: data.saved.map((saved: SavedCircuit) => ({ ...saved, settings: migrateSettings(saved.settings) })) }
  }
  if (!data || data.version !== 2 || !isSettings(data.current) || !Array.isArray(data.saved)) {
    throw new Error('Invalid circuit library')
  }
  const ids = new Set<string>()
  for (const saved of data.saved) {
    if (!saved || typeof saved.id !== 'string' || !saved.id || ids.has(saved.id)
      || typeof saved.name !== 'string' || !saved.name.trim() || saved.name.length > 60
      || !isSettings(saved.settings)) throw new Error('Invalid saved circuit')
    ids.add(saved.id)
  }
  return data as CircuitLibrary
}
