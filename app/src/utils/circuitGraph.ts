export interface CircuitPart {
  id: string
  kind: 'bulb' | 'resistor' | 'junction' | 'switch'
  resistance: number
  x: number
  y: number
  closed?: boolean
  rotation?: number
}

export interface Point { x: number; y: number }
export interface CircuitWire { id: string; from: string; to: string; bend?: Point; points?: Point[] }
export interface CircuitSettings {
  voltage: number
  closed: boolean
  parts: CircuitPart[]
  wires: CircuitWire[]
}
export interface PartReading { voltage: number; current: number; power: number }
export interface CircuitResult {
  status: 'running' | 'open' | 'off' | 'short' | 'switch-open'
  current: number | null
  equivalentResistance: number
  readings: Record<string, PartReading>
}

export function terminals(part: CircuitPart) {
  return part.kind === 'junction' ? [`${part.id}:a`] : [`${part.id}:a`, `${part.id}:b`]
}

export function terminalPositions(settings: CircuitSettings): Record<string, Point> {
  const positions: Record<string, Point> = { 'supply:+': { x: 100, y: 100 }, 'supply:-': { x: 100, y: 220 } }
  for (const part of settings.parts) {
    const angle = (part.rotation ?? 0) * Math.PI / 180
    const dx = part.kind === 'junction' ? 0 : 60 * Math.cos(angle)
    const dy = part.kind === 'junction' ? 0 : 60 * Math.sin(angle)
    positions[`${part.id}:a`] = { x: part.x - dx, y: part.y - dy }
    if (part.kind !== 'junction') positions[`${part.id}:b`] = { x: part.x + dx, y: part.y + dy }
  }
  return positions
}

export function normalizeRotation(angle: number) {
  return ((Math.round(angle) % 360) + 360) % 360
}

/** Snap to a terminal, or to the nearest terminal on a component's body. */
export function connectionTarget(settings: CircuitSettings, point: Point, excluded: string[] = []): string | null {
  const positions = terminalPositions(settings)
  const distance = (id: string) => Math.hypot(positions[id].x - point.x, positions[id].y - point.y)
  const nearest = Object.keys(positions).filter(id => !excluded.includes(id)).sort((a, b) => distance(a) - distance(b))
  if (nearest[0] && distance(nearest[0]) <= 32) return nearest[0]
  for (const part of [...settings.parts].reverse()) {
    const angle = -(part.rotation ?? 0) * Math.PI / 180
    const dx = point.x - part.x
    const dy = point.y - part.y
    const localX = dx * Math.cos(angle) - dy * Math.sin(angle)
    const localY = dx * Math.sin(angle) + dy * Math.cos(angle)
    if (Math.abs(localX) <= 54 && Math.abs(localY) <= 43) {
      const candidates = terminals(part).filter(id => !excluded.includes(id)).sort((a, b) => distance(a) - distance(b))
      if (candidates[0]) return candidates[0]
    }
  }
  return null
}

/** The exact polyline rendered by the board, shared with wire hit testing. */
export function wirePoints(settings: CircuitSettings, wire: CircuitWire): Point[] {
  const positions = terminalPositions(settings)
  const from = positions[wire.from], to = positions[wire.to]
  const bend = wire.bend ?? { x: (from.x + to.x) / 2, y: to.y }
  return [from, ...(wire.points ?? [{ x: bend.x, y: from.y }, bend, { x: to.x, y: bend.y }]), to]
}

export function wireTarget(settings: CircuitSettings, point: Point, excluded: string[] = []) {
  let best: { wire: CircuitWire; point: Point; segment: number; distance: number } | null = null
  for (const wire of settings.wires) {
    if (excluded.includes(wire.id)) continue
    const path = wirePoints(settings, wire)
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1]
      const dx = b.x - a.x, dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      const projected = { x: a.x + t * dx, y: a.y + t * dy }
      const distance = Math.hypot(projected.x - point.x, projected.y - point.y)
      if (distance <= 14 && (!best || distance < best.distance)) best = { wire, point: projected, segment: i, distance }
    }
  }
  return best
}

/** Resolve a drop into an existing terminal, an automatic wire junction, or a free end. */
export function attachWire(settings: CircuitSettings, from: string | Point, to: string | Point, reconnect?: { id: string; end: 'from' | 'to' }): CircuitSettings {
  const next = structuredClone(settings)
  const excluded = reconnect ? [reconnect.id] : []
  function node(value: string | Point): string {
    if (typeof value === 'string') return value
    const terminal = connectionTarget(next, value)
    if (terminal) return terminal
    const hit = wireTarget(next, value, excluded)
    const point = hit?.point ?? { x: value.x, y: value.y }
    const id = crypto.randomUUID()
    const terminalId = `${id}:a`
    next.parts.push({ id, kind: 'junction', resistance: 10, ...point })
    if (hit) {
      const path = wirePoints(next, hit.wire)
      next.wires = next.wires.filter(w => w.id !== hit.wire.id)
      next.wires.push(
        { id: hit.wire.id, from: hit.wire.from, to: terminalId, points: path.slice(1, hit.segment + 1) },
        { id: crypto.randomUUID(), from: terminalId, to: hit.wire.to, points: path.slice(hit.segment + 1, -1) },
      )
    }
    return terminalId
  }
  const a = node(from), b = node(to)
  if (a === b || settings.wires.some(w => w.id !== reconnect?.id && ((w.from === a && w.to === b) || (w.from === b && w.to === a)))) return settings
  if (reconnect) next.wires = next.wires.map(w => w.id === reconnect.id ? { ...w, [reconnect.end]: b } : w)
  else next.wires.push({ id: crypto.randomUUID(), from: a, to: b })
  return next
}

export function exampleCircuit(kind: 'single' | 'series' | 'parallel' = 'single'): CircuitSettings {
  const parts: CircuitPart[] = [{ id: 'bulb-1', kind: 'bulb', resistance: 10, x: 440, y: 120 }]
  if (kind !== 'single') parts.push({ id: 'bulb-2', kind: 'bulb', resistance: 10, x: 440, y: 330 })
  const wires: CircuitWire[] = [
    { id: 'wire-1', from: 'supply:+', to: 'bulb-1:a', bend: { x: 240, y: 100 } },
  ]
  if (kind === 'single') wires.push({ id: 'wire-2', from: 'bulb-1:b', to: 'supply:-', bend: { x: 650, y: 430 } })
  if (kind === 'series') wires.push(
    { id: 'wire-2', from: 'bulb-1:b', to: 'bulb-2:a', bend: { x: 650, y: 240 } },
    { id: 'wire-3', from: 'bulb-2:b', to: 'supply:-', bend: { x: 700, y: 460 } },
  )
  if (kind === 'parallel') wires.push(
    { id: 'wire-2', from: 'bulb-1:b', to: 'supply:-', bend: { x: 700, y: 460 } },
    { id: 'wire-3', from: 'bulb-1:a', to: 'bulb-2:a', bend: { x: 280, y: 330 } },
    { id: 'wire-4', from: 'bulb-2:b', to: 'bulb-1:b', bend: { x: 620, y: 120 } },
  )
  return { voltage: 6, closed: true, parts, wires }
}

/** Partial-pivot Gaussian elimination for the grounded conductance matrix. */
function solve(matrix: number[][], rhs: number[]) {
  const n = rhs.length
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row
    }
    ;[matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]]
    ;[rhs[col], rhs[pivot]] = [rhs[pivot], rhs[col]]
    for (let row = col + 1; row < n; row++) {
      const factor = matrix[row][col] / matrix[col][col]
      for (let k = col; k < n; k++) matrix[row][k] -= factor * matrix[col][k]
      rhs[row] -= factor * rhs[col]
    }
  }
  const result = Array<number>(n).fill(0)
  for (let row = n - 1; row >= 0; row--) {
    let value = rhs[row]
    for (let col = row + 1; col < n; col++) value -= matrix[row][col] * result[col]
    result[row] = value / matrix[row][row]
  }
  return result
}

/** Merge ideal-wire nodes, then use nodal analysis for arbitrary resistive networks. */
export function calculateCircuit(settings: CircuitSettings): CircuitResult {
  const positions = terminalPositions(settings)
  const parent = new Map(Object.keys(positions).map(id => [id, id]))
  function root(id: string): string {
    const next = parent.get(id)!
    if (next === id) return id
    const result = root(next)
    parent.set(id, result)
    return result
  }
  for (const wire of settings.wires) parent.set(root(wire.from), root(wire.to))
  for (const part of settings.parts) {
    if (part.kind === 'switch' && part.closed) parent.set(root(`${part.id}:a`), root(`${part.id}:b`))
  }
  const positive = root('supply:+')
  const negative = root('supply:-')
  const readings: Record<string, PartReading> = {}
  const loads = settings.parts.filter(part => part.kind === 'bulb' || part.kind === 'resistor')
  for (const part of loads) readings[part.id] = { voltage: 0, current: 0, power: 0 }
  if (positive === negative) return {
    status: settings.closed ? 'short' : 'switch-open', current: settings.closed ? null : 0,
    equivalentResistance: 0, readings,
  }
  const edges = loads.map(part => ({ part, a: root(`${part.id}:a`), b: root(`${part.id}:b`) }))
  const adjacency = new Map<string, Set<string>>()
  for (const { a, b } of edges) {
    if (!adjacency.has(a)) adjacency.set(a, new Set())
    if (!adjacency.has(b)) adjacency.set(b, new Set())
    adjacency.get(a)!.add(b)
    adjacency.get(b)!.add(a)
  }
  function reachable(start: string) {
    const visited = new Set([start])
    const queue = [start]
    for (let i = 0; i < queue.length; i++) {
      for (const next of adjacency.get(queue[i]) ?? []) {
        if (!visited.has(next)) { visited.add(next); queue.push(next) }
      }
    }
    return visited
  }
  const fromPositive = reachable(positive)
  const fromNegative = reachable(negative)
  const connected = fromPositive.has(negative)
  // Only source-connected islands are anchored; fully floating islands carry no current.
  const nodes = [...new Set([...fromPositive, ...fromNegative])].filter(id => id !== positive && id !== negative)
  const index = new Map(nodes.map((id, i) => [id, i]))
  const matrix = nodes.map(() => Array<number>(nodes.length).fill(0))
  const rhs = nodes.map(() => 0)
  for (const { part, a, b } of edges) {
    if (a === b) continue
    const conductance = 1 / part.resistance
    for (const [node, other] of [[a, b], [b, a]]) {
      const i = index.get(node)
      if (i === undefined) continue
      matrix[i][i] += conductance
      const j = index.get(other)
      if (j !== undefined) matrix[i][j] -= conductance
      else if (other === positive) rhs[i] += conductance
    }
  }
  const potentials = solve(matrix, rhs)
  const potential = (id: string) => id === positive ? 1 : id === negative ? 0 : potentials[index.get(id) ?? -1] ?? 0
  let unitCurrent = 0
  for (const { part, a, b } of edges) {
    if (a === positive) unitCurrent += (potential(a) - potential(b)) / part.resistance
    if (b === positive) unitCurrent += (potential(b) - potential(a)) / part.resistance
    const difference = Math.abs(potential(a) - potential(b))
    const voltage = settings.closed && difference > 1e-12 ? difference * settings.voltage : 0
    readings[part.id] = { voltage, current: voltage / part.resistance, power: voltage * voltage / part.resistance }
  }
  return {
    status: !settings.closed ? 'switch-open' : !connected ? 'open' : settings.voltage === 0 ? 'off' : 'running',
    current: settings.closed && connected ? unitCurrent * settings.voltage : 0,
    equivalentResistance: connected ? 1 / unitCurrent : Infinity,
    readings,
  }
}
